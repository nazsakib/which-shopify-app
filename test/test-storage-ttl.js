/**
 * Test Suite: Storage Growth & TTL (background DETECTION_UPDATE storage)
 *
 * Drives the REAL src/background/background.js in a vm context against
 * stub chrome.* APIs. background.js is a service worker (no module
 * exports), so the tests load its source, capture the registered
 * chrome.runtime.onMessage listener, and send it DETECTION_UPDATE
 * messages. Same suite/test/assert conventions as test/test-dedup.js.
 *
 * Storage keys (contract, shared with the popup and content script):
 * results are stored under BOTH `results_<tabId>` and
 * `results_<domain>` in chrome.storage.local. Icon lookups use
 * `app_icon_<slug>`.
 *
 * What is covered:
 * 1. A DETECTION_UPDATE stores the payload under both keys, with the
 *    added/removed diff, and updates the badge with the total count.
 * 2. storedAt: each stored payload carries a storedAt timestamp set
 *    at store time (review fix S2).
 * 3. Repeat stores for the same tab/domain overwrite instead of growing
 *    the key count.
 * 4. Distinct tabs/domains accumulate keys up to the 100-domain cap
 *    (review fix S2): 5 stores -> 10 keys, none evicted, because the
 *    cap is far above that.
 * 5. Stale prune: an entry whose storedAt is clearly stale (30 days
 *    old) is pruned when a new result is stored — pruning runs on the
 *    background side at store time, with a 30-day TTL (review fix S2).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BACKGROUND_SRC = fs.readFileSync(path.join(__dirname, '../src/background/background.js'), 'utf8');

function loadBackground() {
  const store = {};
  let messageListener = null;
  const badgeCalls = [];

  const chromeStub = {
    runtime: {
      onMessage: { addListener: (fn) => { messageListener = fn; } },
      // background.js registers these at load; the vm sandbox needs
      // them present or the load throws.
      onStartup: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
      getURL: (p) => 'chrome-extension://fake/' + p,
      lastError: undefined
    },
    tabs: {
      onUpdated: { addListener: () => {} }
    },
    storage: {
      local: {
        get: async (keys) => {
          if (keys === undefined || keys === null) return { ...store };
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const key of list) {
            if (key in store) out[key] = store[key];
          }
          return out;
        },
        set: async (items) => { Object.assign(store, items); },
        remove: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const key of list) delete store[key];
        }
      }
    },
    action: {
      setBadgeText: (details) => { badgeCalls.push({ kind: 'text', ...details }); },
      setBadgeBackgroundColor: (details) => { badgeCalls.push({ kind: 'color', ...details }); }
    }
  };

  // background.js uses setTimeout/clearTimeout for its debounced
  // store flush and the icon-scrape timeout, so the vm sandbox needs
  // them (vm contexts do not inherit the host's timers).
  const sandbox = { chrome: chromeStub, fetch: async () => { throw new Error('fetch must not be called in storage tests'); }, console, URL, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(BACKGROUND_SRC, sandbox);

  return {
    store,
    badgeCalls,
    getMessageListener: () => {
      if (!messageListener) throw new Error('background.js did not register a runtime.onMessage listener');
      return messageListener;
    }
  };
}

function scanData(activeNames) {
  return {
    results: {
      active: activeNames.map(name => ({ name, slug: name.toLowerCase(), methods: ['App Block'] })),
      scripts: [],
      ghosts: [],
      growthStack: 'Standard Stack',
      isShopify: true
    },
    storeInfo: { domain: 'store.example.com', shop: 'store.example.com', theme: 'Dawn' },
    timestamp: new Date().toISOString()
  };
}

async function sendDetectionUpdate(bg, data, tab) {
  const listener = bg.getMessageListener();
  const responses = [];
  const sendResponse = (response) => responses.push(response);
  const result = listener({ type: 'DETECTION_UPDATE', data }, tab, sendResponse);
  // The listener returns true (async) — wait for the sendResponse call.
  for (let i = 0; i < 50 && responses.length === 0; i++) {
    await new Promise(r => setTimeout(r, 10));
  }
  // The background debounces the actual store ~500 ms (review fix P7),
  // so the payload is not in chrome.storage.local until the flush.
  // Wait past the debounce before the caller asserts on the store —
  // and, when sending several updates in sequence, before the next one,
  // so distinct-tab stores are not coalesced by the debounce.
  await new Promise(r => setTimeout(r, 650));
  return { async: result, responses };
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
  suite('Storage: DETECTION_UPDATE Writes');

  await asyncTest('DETECTION_UPDATE stores under both keys with diff and badge', async () => {
    const bg = loadBackground();
    const tab = { id: 7, url: 'https://store.example.com/' };

    const { responses } = await sendDetectionUpdate(bg, scanData(['Klaviyo', 'Loox']), tab);
    assertEqual(responses.length, 1, 'Listener should respond once');
    assertEqual(responses[0].success, true, 'Response should report success');

    const byTab = bg.store['results_7'];
    const byDomain = bg.store['results_store.example.com'];
    assert(byTab, 'results_<tabId> should be stored');
    assert(byDomain, 'results_<domain> should be stored');
    assertEqual(JSON.stringify(byTab), JSON.stringify(byDomain), 'Both keys should hold the same payload');
    assertEqual(byTab.results.active.length, 2, 'Stored payload should carry the 2 active apps');
    assertEqual(byTab.storeInfo.theme, 'Dawn', 'Stored payload should carry store info');
    assert(byTab.changes, 'Stored payload should carry the added/removed diff');
    assertEqual(byTab.changes.added.length, 2, 'First scan should report 2 added apps');
    assertEqual(byTab.changes.removed.length, 0, 'First scan should report 0 removed apps');

    const badgeText = bg.badgeCalls.find(c => c.kind === 'text');
    assert(badgeText, 'Badge text should be set');
    assertEqual(badgeText.text, '2', 'Badge should show the total finding count');
  });

  await asyncTest('Stored payload carries a storedAt timestamp (review fix S2)', async () => {
    const bg = loadBackground();
    const before = Date.now();
    await sendDetectionUpdate(bg, scanData(['Klaviyo']), { id: 7, url: 'https://store.example.com/' });
    const after = Date.now();

    const stored = bg.store['results_7'];
    assert(stored, 'Pre-condition: payload should be stored');
    const storedAt = stored.storedAt;
    assert(
      storedAt !== undefined && storedAt !== null,
      `Stored payload has no storedAt timestamp.`
    );
    const storedMs = typeof storedAt === 'number' ? storedAt : Date.parse(storedAt);
    assert(Number.isFinite(storedMs), `storedAt should be a timestamp (number or ISO string), got ${JSON.stringify(storedAt)}`);
    assert(storedMs >= before - 1000 && storedMs <= after + 1000, 'storedAt should be the store time (within a small tolerance)');
  });

  suite('Storage: Growth');

  await asyncTest('Repeat store for the same tab/domain overwrites instead of growing keys', async () => {
    const bg = loadBackground();
    const tab = { id: 7, url: 'https://store.example.com/' };

    await sendDetectionUpdate(bg, scanData(['Klaviyo']), tab);
    assertEqual(Object.keys(bg.store).length, 2, 'First store should create exactly 2 keys');

    await sendDetectionUpdate(bg, scanData(['Klaviyo', 'Loox']), tab);
    assertEqual(Object.keys(bg.store).length, 2, 'Second store for the same tab/domain must not add keys');
    assertEqual(bg.store['results_7'].results.active.length, 2, 'Second store should overwrite with the new results');
    assertEqual(bg.store['results_7'].changes.added.length, 1, 'Second store should diff against the first (1 added: Loox)');
  });

  await asyncTest('Distinct tabs/domains accumulate keys below the 100-domain cap', async () => {
    const bg = loadBackground();

    for (let i = 1; i <= 5; i++) {
      await sendDetectionUpdate(bg, scanData(['Klaviyo']), { id: i, url: `https://store${i}.example.com/` });
    }

    // 5 tabs x 2 keys each = 10 keys, none evicted — the 100-domain cap
    // (review fix S2) is far above this, so eviction does not trigger.
    assertEqual(Object.keys(bg.store).length, 10, 'Five distinct stores should leave 10 keys (2 per store) below the cap');
  });

  suite('Storage: TTL');

  await asyncTest('A clearly stale entry is pruned when a new result is stored (review fix S2)', async () => {
    const bg = loadBackground();
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

    // Seed a stale entry: same shape as a stored payload, storedAt 30 days ago.
    bg.store['results_999'] = { results: scanData(['Loox']).results, storeInfo: {}, timestamp: new Date(thirtyDaysAgo).toISOString(), storedAt: thirtyDaysAgo, changes: { added: [], removed: [] } };
    bg.store['results_old.example.com'] = bg.store['results_999'];
    assertEqual(Object.keys(bg.store).length, 2, 'Pre-condition: 2 stale keys seeded');

    await sendDetectionUpdate(bg, scanData(['Klaviyo']), { id: 7, url: 'https://store.example.com/' });

    assertEqual(
      bg.store['results_999'], undefined,
      `Stale entry results_999 was not pruned on store.`
    );
    assertEqual(bg.store['results_old.example.com'], undefined, 'Stale entry results_old.example.com should also be pruned');
    assert(bg.store['results_7'], 'The fresh store should still be present');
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
    console.log('\x1b[32mAll storage growth/TTL tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
