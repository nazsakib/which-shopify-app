/**
 * Test Suite: Theme Detection (Shopify.theme as the theme source)
 *
 * Uses the REAL DetectorEngine against a stub DOM (same mock-environment
 * conventions as test/test-dedup.js).
 *
 * What is covered:
 * 1. Shopify.theme is the theme source (CONTRACT — another worker owns
 *    making Shopify.theme authoritative): the theme reported by
 *    getStoreInfo() comes from the Shopify object delivered by the
 *    injected main-world bridge (handleGlobals), not from scraping
 *    inline scripts.
 * 2. The shop domain comes from the same Shopify object.
 * 3. Inline-script fallback (current behaviour): when no Shopify object
 *    is available, detectTheme() still reads the theme name from an
 *    inline script containing Shopify.theme. If the sibling worker
 *    removes this fallback (Shopify.theme-only), delete test 3.
 * 4. Precedence in the realistic order: an inline-script theme found
 *    during the scan is corrected by the Shopify object when the bridge
 *    reports it afterwards.
 * 5. Unknown theme when neither source provides one.
 *
 * NOTE: theme detection in the shipped code has two paths —
 * handleGlobals() (Shopify object from injected.js) and detectTheme()
 * (inline-script scrape). The contract is that the Shopify object is
 * the source of truth; the inline scrape is a fallback only. Test 4
 * pins the order that occurs in practice (scan first, bridge globals
 * afterwards). The reverse order (bridge first, scan scrape afterwards)
 * is order-dependent in the current code and is NOT asserted here —
 * making Shopify.theme win regardless of order is the sibling worker's
 * part.
 */

const fs = require('fs');
const path = require('path');
const { DetectorEngine } = require('../src/content/detector-engine.js');
const { FingerprintEngine } = require('../src/content/fingerprint-engine.js');

global.FingerprintEngine = FingerprintEngine;
global.MutationDetector = class {
  constructor(apps) { this.apps = apps; }
  start(onDetect, onDone) { if (onDone) onDone(); }
};
global.NodeFilter = { SHOW_COMMENT: 128 };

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

function setupMockEnvironment({ inlineScripts = [], shopDomain = 'store.myshopify.com' } = {}) {
  global.window = {
    location: { hostname: 'store.myshopify.com', href: 'https://store.myshopify.com/' },
    Shopify: { shop: shopDomain, theme: { name: 'Dawn' } }
  };
  global.performance = { getEntriesByType: (type) => (type === 'resource' ? [] : []) };
  global.document = {
    cookie: '_shopify_y=test',
    createNodeIterator: () => ({ nextNode: () => null }),
    querySelectorAll: (selector) => {
      const s = selector.toLowerCase();
      if (s.includes('script:not([src])')) return inlineScripts;
      if (s.includes('script[src]')) return [];
      return [];
    },
    querySelector: () => null
  };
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
  suite('Theme Detection: Shopify.theme as Source');

  test('Theme and shop come from the Shopify object delivered by the bridge', () => {
    setupMockEnvironment();
    const engine = new DetectorEngine();
    engine.apps = apps;

    engine.handleGlobals([], { theme: { name: 'Dawn', id: '123' }, shop: 'store.myshopify.com' });

    assertEqual(engine.themeInfo.name, 'Dawn', 'themeInfo should come from Shopify.theme');
    const info = engine.getStoreInfo();
    assertEqual(info.theme, 'Dawn', 'getStoreInfo().theme should be Dawn');
    assertEqual(info.shop, 'store.myshopify.com', 'getStoreInfo().shop should come from Shopify.shop');
  });

  test('Shopify.theme with an id still reports the theme name', () => {
    setupMockEnvironment();
    const engine = new DetectorEngine();
    engine.apps = apps;

    engine.handleGlobals([], { theme: { name: 'Craft', id: '456' }, shop: 'other.myshopify.com' });
    assertEqual(engine.getStoreInfo().theme, 'Craft', 'Theme name should be Craft');
    assertEqual(engine.getStoreInfo().shop, 'other.myshopify.com', 'Shop should follow the Shopify object');
  });

  suite('Theme Detection: Inline-Script Fallback');

  test('Inline script containing Shopify.theme provides the theme when no Shopify object is available', () => {
    setupMockEnvironment({
      inlineScripts: [{ textContent: 'Shopify.theme = {"name":"Craft","id":789}; var x = 1;' }]
    });
    const engine = new DetectorEngine();
    engine.apps = apps;

    engine.detectTheme();

    assertEqual(engine.themeInfo.name, 'Craft', 'detectTheme should read the name from the inline script');
    assertEqual(engine.getStoreInfo().theme, 'Craft', 'getStoreInfo().theme should be Craft');
  });

  test('Shopify object corrects an inline-script theme found earlier in the scan', () => {
    setupMockEnvironment({
      inlineScripts: [{ textContent: 'Shopify.theme = {"name":"Craft","id":789};' }]
    });
    const engine = new DetectorEngine();
    engine.apps = apps;

    // Realistic order: the scan scrapes the inline script first...
    engine.detectTheme();
    assertEqual(engine.themeInfo.name, 'Craft', 'Pre-condition: inline scrape should find Craft');

    // ...then the bridge reports the authoritative Shopify object.
    engine.handleGlobals([], { theme: { name: 'Dawn', id: '123' }, shop: 'store.myshopify.com' });
    assertEqual(engine.themeInfo.name, 'Dawn', 'Shopify.theme should win over the inline scrape');
    assertEqual(engine.getStoreInfo().theme, 'Dawn', 'getStoreInfo().theme should be Dawn');
  });

  suite('Theme Detection: Unknown Theme');

  test('Theme stays Unknown when neither source provides one', () => {
    setupMockEnvironment({ inlineScripts: [{ textContent: 'var x = 1;' }] });
    const engine = new DetectorEngine();
    engine.apps = apps;

    engine.detectTheme();
    assertEqual(engine.themeInfo.name, 'Unknown', 'Theme should stay Unknown with no theme signal');
    assertEqual(engine.getStoreInfo().theme, 'Unknown', 'getStoreInfo().theme should be Unknown');

    // An empty Shopify object must not invent a theme either.
    engine.handleGlobals([], {});
    assertEqual(engine.getStoreInfo().theme, 'Unknown', 'Empty Shopify object should leave the theme Unknown');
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
    console.log('\x1b[32mAll theme detection tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
