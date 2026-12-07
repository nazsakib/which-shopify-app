/**
 * Test Suite: Mutation Observer Timing & the 450 ms Race
 *
 * Uses the REAL DetectorEngine + MutationDetector against a stub DOM
 * (same mock-environment conventions as test/test-dedup.js).
 *
 * What is covered:
 * 1. Debounce: a mutation does not process immediately — processing is
 *    deferred ~250 ms (queueProcessing debounce).
 * 2. The 450 ms race: DetectorEngine.startFullScan() resolves after at
 *    most 450 ms. A script that arrives AFTER that window is still
 *    detected (the observer keeps running), but it is NOT in the
 *    already-resolved results snapshot — it only appears in a later
 *    getResults(). This pins the race as known behaviour.
 * 3. Late timing flag: processPendingScripts() marks detections
 *    'delayed' when they arrive more than 3000 ms after the detector
 *    started, 'early' otherwise.
 * 4. onLateDetection hook: the engine exposes engine.onLateDetection,
 *    invoked with the full getResults() results object whenever the
 *    mutation observer records a NEW app after startFullScan() has
 *    already resolved (the bridge that gets late detections to the
 *    popup, review fix TOP 2). content.js forwards that object to the
 *    background as a DETECTION_UPDATE.
 */

const fs = require('fs');
const path = require('path');
const { DetectorEngine } = require('../src/content/detector-engine.js');
const { FingerprintEngine } = require('../src/content/fingerprint-engine.js');
const { MutationDetector } = require('../src/content/mutation-detector.js');

global.FingerprintEngine = FingerprintEngine;
global.MutationDetector = MutationDetector;
global.NodeFilter = { SHOW_COMMENT: 128 };

// The real MutationDetector observes document.body; in Node the observer
// is a stub that records instances so tests can fire its callback.
const observerInstances = [];
global.MutationObserver = class {
  constructor(callback) {
    this.callback = callback;
    observerInstances.push(this);
  }
  observe() {}
  disconnect() {}
};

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

const KLAVIYO_URL = 'https://static.klaviyo.com/onsite/js/klaviyo.js?company_id=XYZ123';

function setupMockEnvironment({ comments = [], scripts = [], elements = [] } = {}) {
  observerInstances.length = 0;
  global.window = {
    location: { hostname: 'store.myshopify.com', href: 'https://store.myshopify.com/' },
    Shopify: { shop: 'store.myshopify.com', theme: { name: 'Dawn' } }
  };
  global.performance = { getEntriesByType: (type) => (type === 'resource' ? [] : []) };
  global.document = {
    cookie: '_shopify_y=test',
    body: {},
    createNodeIterator: (root, whatToShow, filter) => {
      let idx = 0;
      return { nextNode: () => (idx < comments.length ? { nodeValue: comments[idx++] } : null) };
    },
    querySelectorAll: (selector) => {
      const s = selector.toLowerCase();
      if (s.includes('script[src]')) return scripts.filter(x => x.src);
      if (s.includes('script:not([src])')) return [];
      if (s.includes('link[rel="stylesheet"]')) return [];
      return [];
    },
    querySelector: (selector) => {
      if (selector.includes('data-shopify-section-id') || selector.includes('cdn.shopify.com')) return {};
      return null;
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
  suite('Mutation Observer Timing');

  await asyncTest('Mutations are debounced ~250 ms before processing (not immediate)', async () => {
    setupMockEnvironment();
    const detector = new MutationDetector(apps);
    const detections = [];
    detector.onDetection((d) => detections.push(d));
    detector.start(() => {}, () => {});

    // Fire a mutation: Klaviyo script node added to the page.
    assert(observerInstances.length >= 1, 'MutationDetector should have created an observer');
    observerInstances[0].callback([{ addedNodes: [{ nodeName: 'SCRIPT', src: KLAVIYO_URL }] }]);

    await sleep(100);
    assertEqual(detections.length, 0, 'Detection must not fire before the 250 ms debounce elapses');

    await sleep(300);
    assertEqual(detections.length, 1, 'Detection should fire after the debounce elapses');
    assertEqual(detections[0].appName, 'Klaviyo', 'Debounced detection should be Klaviyo');
    detector.stop();
  });

  await asyncTest('Late-script timing flag: early within 3 s, delayed after 3 s', async () => {
    setupMockEnvironment();

    const early = new MutationDetector(apps);
    const earlyDetections = [];
    early.onDetection((d) => earlyDetections.push(d));
    early.pendingMutations.add(KLAVIYO_URL);
    early.processPendingScripts();
    assertEqual(earlyDetections.length, 1, 'Early detection should fire');
    assertEqual(earlyDetections[0].data.timing, 'early', 'Detection within 3 s of start should be early');

    const late = new MutationDetector(apps);
    const lateDetections = [];
    late.onDetection((d) => lateDetections.push(d));
    late.startTime = Date.now() - 5000; // pretend the detector started 5 s ago
    late.pendingMutations.add(KLAVIYO_URL);
    late.processPendingScripts();
    assertEqual(lateDetections.length, 1, 'Late detection should fire');
    assertEqual(lateDetections[0].data.timing, 'delayed', 'Detection after 3 s should be delayed');
  });

  suite('The 450 ms Race');

  await asyncTest('A script arriving after the 450 ms window is detected but missing from the resolved results', async () => {
    setupMockEnvironment({ scripts: [] });
    const engine = new DetectorEngine();
    await engine.init(apps);
    engine.isShopify = true;

    const scanPromise = engine.startFullScan();
    const resolvedResults = await scanPromise;
    const resolvedNames = resolvedResults.active.map(a => a.name);
    assert(!resolvedNames.includes('Klaviyo'), 'Pre-condition: Klaviyo should not be in the initial scan');

    // The scan has resolved (~450 ms). NOW the Klaviyo script arrives.
    assert(observerInstances.length >= 1, 'Scan should have started a MutationObserver');
    observerInstances[0].callback([{ addedNodes: [{ nodeName: 'SCRIPT', src: KLAVIYO_URL }] }]);
    await sleep(400); // debounce (250 ms) + margin

    // The already-resolved snapshot is unchanged — the late detection
    // arrived too late for it. This is the 450 ms race, pinned as
    // known behaviour (see the onLateDetection contract test below).
    const stillResolvedNames = resolvedResults.active.map(a => a.name);
    assert(!stillResolvedNames.includes('Klaviyo'), 'Late Klaviyo must NOT appear in the already-resolved results snapshot');

    // But the engine did record it — a fresh getResults() sees it.
    // A lone 'mutation' detection is not corroborated (review fix B5:
    // Active needs >= 2 distinct methods), so it lands in 'scripts',
    // not 'active'.
    const fresh = engine.getResults();
    const freshNames = [...fresh.active, ...fresh.scripts].map(a => a.name);
    assert(freshNames.includes('Klaviyo'), 'A fresh getResults() after the late mutation should include Klaviyo (in scripts, as a lone mutation method)');
    assert(fresh.scripts.some(a => a.name === 'Klaviyo'), 'A lone late mutation should be in the scripts bucket, not active');
  });

  await asyncTest('onLateDetection hook fires for detections after the scan resolved', async () => {
    setupMockEnvironment({ scripts: [] });
    const engine = new DetectorEngine();
    await engine.init(apps);
    engine.isShopify = true;

    // Hook contract (implemented by the detector-engine worker):
    // engine.onLateDetection is invoked with the full getResults()
    // results object whenever the mutation observer records a NEW app
    // after startFullScan() has already resolved. content.js forwards
    // that object to the background as a DETECTION_UPDATE.
    const lateCalls = [];
    if (typeof engine.setOnLateDetection === 'function') {
      engine.setOnLateDetection((results) => lateCalls.push(results));
    } else {
      engine.onLateDetection = (results) => lateCalls.push(results);
    }

    const resolvedResults = await engine.startFullScan();
    assert(!resolvedResults.active.map(a => a.name).includes('Klaviyo'), 'Pre-condition: Klaviyo should not be in the initial scan');

    assert(observerInstances.length >= 1, 'Scan should have started a MutationObserver');
    observerInstances[0].callback([{ addedNodes: [{ nodeName: 'SCRIPT', src: KLAVIYO_URL }] }]);
    await sleep(400); // debounce (250 ms) + margin

    assertEqual(
      lateCalls.length, 1,
      `onLateDetection hook did not fire for the late Klaviyo detection.`
    );
    // The hook receives the full results object (not a bare detection):
    // Klaviyo appears in it — in 'scripts', since a lone 'mutation'
    // method is not corroborated (review fix B5).
    const lateResults = lateCalls[0];
    const lateNames = [...(lateResults.active || []), ...(lateResults.scripts || [])].map(a => a.name);
    assert(lateNames.includes('Klaviyo'), 'onLateDetection results should include Klaviyo');
    assert(lateResults.scripts.some(a => a.name === 'Klaviyo'), 'Klaviyo should be in the scripts bucket of the late results');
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
    console.log('\x1b[32mAll mutation timing tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
