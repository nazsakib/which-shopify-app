/**
 * Test Suite: SCAN_REQUEST Fast Path (content script)
 *
 * Drives the REAL src/content/content.js in a vm context against stub
 * chrome.* APIs and a stub DOM, using the REAL DetectorEngine (with a
 * counted startFullScan wrapper so the tests can tell a fresh scan from
 * a cache hit without relying on timing). Same suite/test/assert
 * conventions as test/test-dedup.js.
 *
 * What is covered:
 * 1. Init: content.js loads the catalog, runs the first scan, and sends
 *    a DETECTION_UPDATE to the background.
 * 2. Fast path: a SCAN_REQUEST with no `force` after a completed scan
 *    returns the cached results immediately WITHOUT running
 *    startFullScan() again.
 * 3. Forced rescan: a SCAN_REQUEST with `force: true` runs a fresh
 *    startFullScan() and re-requests the Shopify globals from the page.
 * 4. DETECTION_UPDATE shape (CONTRACT — background handling of
 *    DETECTION_UPDATE is another worker's part; this test only pins what
 *    content.js sends): { type, data: { results, storeInfo, timestamp } }.
 * 5. SHOPIFY_APP_GLOBALS from the injected bridge updates the results
 *    and sends a fresh DETECTION_UPDATE (late globals, e.g. Klaviyo).
 * 6. An unknown message gets { success: false }.
 *
 * NOTE: content.js is a browser IIFE (no module exports), so the tests
 * load its source in vm. The 450 ms mutation window inside
 * startFullScan() is real: tests wait it out rather than faking timers.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CONTENT_SRC = fs.readFileSync(path.join(__dirname, '../src/content/content.js'), 'utf8');
const { DetectorEngine } = require('../src/content/detector-engine.js');
const { FingerprintEngine } = require('../src/content/fingerprint-engine.js');
const { MutationDetector } = require('../src/content/mutation-detector.js');

// Catalog loader (same fallback order as test/test-dedup.js).
function loadCatalog() {
  const candidates = [
    path.join(__dirname, '../src/data/apps-database.json'),
    path.join(__dirname, 'fixtures/apps-50.json'),
    path.join(__dirname, '../src/data/apps-database.sample.json')
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed : (parsed.apps || []);
    }
  }
  throw new Error('No app catalog found.');
}
const apps = loadCatalog();

// Count startFullScan() calls so the fast path can be distinguished
// from a fresh scan deterministically (no timing assertions).
let startFullScanCalls = 0;
const originalStartFullScan = DetectorEngine.prototype.startFullScan;
DetectorEngine.prototype.startFullScan = function (...args) {
  startFullScanCalls++;
  return originalStartFullScan.apply(this, args);
};

const KLAVIYO_SCRIPT = { src: 'https://static.klaviyo.com/onsite/js/klaviyo.js?company_id=XYZ123' };

function loadContent() {
  startFullScanCalls = 0;
  const runtimeMessages = []; // chrome.runtime.sendMessage calls (DETECTION_UPDATE)
  const postedMessages = []; // window.postMessage calls (REQUEST_SHOPIFY_GLOBALS)
  let runtimeListener = null;
  let windowMessageListener = null;
  const createdScripts = [];

  const documentStub = {
    readyState: 'complete',
    cookie: '_shopify_y=test',
    head: { appendChild: (el) => { createdScripts.push(el); } },
    documentElement: { appendChild: (el) => { createdScripts.push(el); } },
    createElement: (tag) => ({ tagName: (tag || '').toUpperCase(), src: '', onload: null, remove: () => {}, dataset: {} }),
    addEventListener: () => {},
    createNodeIterator: () => ({ nextNode: () => null }),
    querySelectorAll: (selector) => {
      const s = selector.toLowerCase();
      if (s.includes('script[src]')) return [KLAVIYO_SCRIPT];
      if (s.includes('script:not([src])')) return [];
      if (s.includes('link[rel="stylesheet"]')) return [];
      return [];
    },
    querySelector: (selector) => {
      if (selector.includes('data-shopify-section-id') || selector.includes('cdn.shopify.com')) return {};
      return null;
    }
  };

  const windowStub = {
    location: { hostname: 'store.myshopify.com', href: 'https://store.myshopify.com/' },
    Shopify: { shop: 'store.myshopify.com', theme: { name: 'Dawn' } },
    addEventListener: (type, fn) => { if (type === 'message') windowMessageListener = fn; },
    postMessage: (data, targetOrigin) => { postedMessages.push({ data, targetOrigin }); }
  };

  const chromeStub = {
    runtime: {
      id: 'fake-extension-id',
      getURL: (p) => `chrome-extension://fake/${p}`,
      onMessage: { addListener: (fn) => { runtimeListener = fn; } },
      sendMessage: (message, cb) => {
        runtimeMessages.push(message);
        if (cb) cb({ success: true });
      },
      lastError: undefined
    }
  };

  const sandbox = {
    document: documentStub,
    window: windowStub,
    chrome: chromeStub,
    console,
    setTimeout,
    clearTimeout,
    URL,
    // content.js reads the top-level `location` (origin check, S3) and
    // calls crypto.getRandomValues at load (per-page bridge token, S3);
    // a vm context does not inherit either from the host.
    location: { origin: 'https://store.myshopify.com', hostname: 'store.myshopify.com', href: 'https://store.myshopify.com/' },
    crypto,
    DetectorEngine,
    FingerprintEngine,
    MutationDetector,
    NodeFilter: { SHOW_COMMENT: 128 },
    // The real MutationDetector observes document.body; in vm the
    // observer is a no-op stub, so scans resolve via the 450 ms window.
    MutationObserver: class {
      constructor() {}
      observe() {}
      disconnect() {}
    },
    performance: { getEntriesByType: (type) => (type === 'resource' ? [] : []) },
    fetch: async (url) => {
      if (String(url).includes('apps-database.json')) {
        return { ok: true, json: async () => ({ apps }) };
      }
      return { ok: false, json: async () => ({ apps: [] }) };
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(CONTENT_SRC, sandbox);

  return {
    sandbox,
    runtimeMessages,
    postedMessages,
    createdScripts,
    getStartFullScanCalls: () => startFullScanCalls,
    sendRuntimeMessage: (message) => new Promise((resolve) => {
      if (!runtimeListener) throw new Error('content.js did not register a runtime.onMessage listener');
      const sendResponse = (response) => resolve(response);
      const result = runtimeListener(message, {}, sendResponse);
      // Fast-path responses are synchronous; forced scans respond later.
      if (result === false) {
        // Listener already responded (or will not respond async).
      }
    }),
    dispatchWindowMessage: (data) => {
      if (!windowMessageListener) throw new Error('content.js did not register a window message listener');
      // The S3 bridge token: content.js attaches it to the injected
      // script element it creates, and the injected script echoes it
      // back in every postMessage. The listener validates event.origin
      // and the token, so the dispatched message must carry both.
      const script = createdScripts[0];
      const token = script && script.dataset ? script.dataset.wsaToken : undefined;
      windowMessageListener({ source: windowStub, origin: 'https://store.myshopify.com', data: { ...data, token } });
    }
  };
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// Test Runner utilities (same conventions as test/test-dedup.js)
const testResults = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  console.log(`\n\x1b[1m\x1b[36m=== Suite: ${name} ===\x1b[0m`);
}

function test(name, fn) {
  try {
    fn();
    console.log(`  \x1b[32m✔ [PASS]\x1b[0m ${name}`);
    testResults.push({ suite: currentSuite, name, passed: true });
  } catch (err) {
    console.log(`  \x1b[31m✖ [FAIL]\x1b[0m ${name}`);
    console.log(`    \x1b[33mError: ${err.message}\x1b[0m`);
    testResults.push({ suite: currentSuite, name, passed: false, error: err.message });
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  \x1b[32m✔ [PASS]\x1b[0m ${name}`);
    testResults.push({ suite: currentSuite, name, passed: true });
  } catch (err) {
    console.log(`  \x1b[31m✖ [FAIL]\x1b[0m ${name}`);
    console.log(`    \x1b[33mError: ${err.message}\x1b[0m`);
    testResults.push({ suite: currentSuite, name, passed: false, error: err.message });
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || 'Expected values to be equal'}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  }
}

// -------------------------------------------------------------
// Test Execution
// -------------------------------------------------------------

async function runAllTests() {
  suite('SCAN_REQUEST Fast Path');

  await asyncTest('Init runs one scan and sends DETECTION_UPDATE', async () => {
    const content = loadContent();
    await sleep(700); // init scan: 450 ms mutation window + margin

    assertEqual(content.getStartFullScanCalls(), 1, 'Init should run exactly one full scan');
    assert(content.runtimeMessages.length >= 1, 'Init should send at least one runtime message');
    const update = content.runtimeMessages.find(m => m.type === 'DETECTION_UPDATE');
    assert(update, 'Init should send a DETECTION_UPDATE message');
    assert(update.data && update.data.results, 'DETECTION_UPDATE should carry results');
    assert(update.data.storeInfo, 'DETECTION_UPDATE should carry storeInfo');
    assert(update.data.timestamp, 'DETECTION_UPDATE should carry a timestamp');
    // Klaviyo has only the 'script' signal in this minimal mock DOM,
    // so under review fix B5 (Active needs >= 2 distinct methods) it
    // lands in the 'scripts' bucket, not 'active'.
    assert(update.data.results.scripts.some(a => a.name === 'Klaviyo'), 'Initial scan should detect Klaviyo from its script (scripts bucket — a lone script signal is not corroborated)');
  });

  await asyncTest('SCAN_REQUEST without force returns cached results without a fresh scan', async () => {
    const content = loadContent();
    await sleep(700);

    const callsBefore = content.getStartFullScanCalls();
    const response = await content.sendRuntimeMessage({ type: 'SCAN_REQUEST' });

    assert(response && response.success === true, 'Fast-path SCAN_REQUEST should succeed');
    assert(response.results, 'Fast-path response should carry results');
    // Klaviyo has only the 'script' signal in this minimal mock DOM,
    // so it is in the 'scripts' bucket (review fix B5) — see test 1.
    assert(response.results.scripts.some(a => a.name === 'Klaviyo'), 'Fast-path results should include Klaviyo');
    assert(response.storeInfo, 'Fast-path response should carry storeInfo');
    assertEqual(content.getStartFullScanCalls(), callsBefore, 'Fast path must NOT run startFullScan() again');
  });

  await asyncTest('SCAN_REQUEST with force runs a fresh scan and re-requests globals', async () => {
    const content = loadContent();
    await sleep(700);

    const callsBefore = content.getStartFullScanCalls();
    const responsePromise = content.sendRuntimeMessage({ type: 'SCAN_REQUEST', force: true });
    const response = await responsePromise;

    assert(response && response.success === true, 'Forced SCAN_REQUEST should succeed');
    assert(response.results, 'Forced response should carry results');
    assertEqual(content.getStartFullScanCalls(), callsBefore + 1, 'Forced rescan must run startFullScan() once more');
    const reRequested = content.postedMessages.some(m => m.data && m.data.type === 'REQUEST_SHOPIFY_GLOBALS');
    assert(reRequested, 'Forced rescan should re-request Shopify globals via window.postMessage');
  });

  await asyncTest('SHOPIFY_APP_GLOBALS from the bridge updates results and sends a fresh DETECTION_UPDATE', async () => {
    const content = loadContent();
    await sleep(700);

    const updatesBefore = content.runtimeMessages.filter(m => m.type === 'DETECTION_UPDATE').length;
    content.dispatchWindowMessage({
      type: 'SHOPIFY_APP_GLOBALS',
      globals: ['Loox'],
      shopify: { theme: { name: 'Dawn', id: '1' }, shop: 'store.myshopify.com' }
    });
    // Globals are debounced ~150 ms (review fix P5) before the update
    // is sent — 50 ms is not enough.
    await sleep(300);

    const updatesAfter = content.runtimeMessages.filter(m => m.type === 'DETECTION_UPDATE').length;
    assert(updatesAfter > updatesBefore, 'Bridge globals should trigger a fresh DETECTION_UPDATE');
    const latest = content.runtimeMessages.filter(m => m.type === 'DETECTION_UPDATE').pop();
    // A lone 'global' from the bridge is not corroborated (review fix
    // B5: Active needs >= 2 distinct methods), so Loox lands in the
    // 'scripts' bucket, not 'active'.
    assert(latest.data.results.scripts.some(a => a.name === 'Loox'), 'Updated results should include Loox from the bridge globals (scripts bucket — a lone global is not corroborated)');
  });

  await asyncTest('Unknown message gets { success: false }', async () => {
    const content = loadContent();
    await sleep(700);

    const response = await content.sendRuntimeMessage({ type: 'BOGUS_MESSAGE' });
    assert(response && response.success === false, 'Unknown message should get { success: false }');
  });

  // -----------------------------------------------------------
  // Summary Report
  // -----------------------------------------------------------
  console.log('\n=============================================');
  console.log('              TEST SUMMARY REPORT            ');
  console.log('=============================================');
  const passedCount = testResults.filter(t => t.passed).length;
  const failedCount = testResults.filter(t => !t.passed).length;
  console.log(`Total Tests : ${testResults.length}`);
  console.log(`\x1b[32mPassed      : ${passedCount}\x1b[0m`);
  console.log(`\x1b[31mFailed      : ${failedCount}\x1b[0m`);
  console.log('=============================================\n');

  if (failedCount > 0) {
    console.log('\x1b[31mFailed Tests Details:\x1b[0m');
    testResults.filter(t => !t.passed).forEach((t, i) => {
      console.log(`${i + 1}. [${t.suite}] ${t.name}`);
      console.log(`   \x1b[33m${t.error}\x1b[0m`);
    });
    process.exit(1);
  } else {
    console.log('\x1b[32mAll SCAN_REQUEST fast-path tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
