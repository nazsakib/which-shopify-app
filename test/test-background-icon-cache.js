/**
 * Test Suite: Background Icon Resolver Cache (GET_APP_ICON)
 *
 * Drives the REAL src/background/background.js in a vm context against
 * stub chrome.* APIs and a stub fetch(). background.js is a service
 * worker (no module exports), so the tests load its source and call the
 * top-level handleGetAppIcon() it declares. Same suite/test/assert
 * conventions as test/test-dedup.js.
 *
 * What is covered:
 * 1. Static icon fast path: known apps resolve without any fetch or
 *    storage access (STATIC_APP_ICONS).
 * 2. Slug aliases resolve before the fetch (e.g. 'meta-pixel' -> the
 *    'facebook' listing page).
 * 3. First lookup fetches https://apps.shopify.com/<slug>, parses the
 *    listing icon URL, and caches it under `app_icon_<slug>`.
 * 4. Second lookup for the same app is served from the cache with no
 *    second fetch.
 * 5. A listing page with no icon URL resolves to null and caches nothing.
 * 6. A non-OK fetch resolves to null.
 * 7. Empty slug + name resolves to null without fetching.
 *
 * NOTE on TTL: the icon cache currently has NO expiry — a cached icon is
 * kept forever in chrome.storage.local. That is pinned by test 4. If a
 * TTL is ever added to the icon cache, add a test that a stale cached
 * icon is re-fetched instead of served.
 *
 * NOTE on privacy: every fetch in test 3 sends the app slug to
 * apps.shopify.com (see PRIVACY.md). These tests stub fetch, so no real
 * request is made.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BACKGROUND_SRC = fs.readFileSync(path.join(__dirname, '../src/background/background.js'), 'utf8');

const LISTING_ICON = 'https://cdn.shopify.com/app-store/listing_images/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/icon/CTESTICONDEAE=.png';

function loadBackground(fetchImpl) {
  const store = {};
  const fetchCalls = [];
  const badgeCalls = [];

  const chromeStub = {
    runtime: {
      onMessage: { addListener: () => {} },
      // background.js registers these at load; the vm sandbox needs
      // them present or the load throws.
      onStartup: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
      getURL: (p) => 'chrome-extension://fake/' + p
    },
    tabs: {
      onUpdated: { addListener: () => {} }
    },
    storage: {
      local: {
        get: async (keys) => {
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

  // background.js uses setTimeout/clearTimeout and AbortController in
  // its scrape path (5 s timeout, review fix C6), so the vm sandbox
  // needs them (vm contexts do not inherit the host's timers or
  // AbortController).
  const sandbox = {
    chrome: chromeStub,
    fetch: async (url, options) => {
      fetchCalls.push({ url, options });
      return fetchImpl(url, options);
    },
    console,
    URL,
    setTimeout,
    clearTimeout,
    AbortController
  };
  vm.createContext(sandbox);
  vm.runInContext(BACKGROUND_SRC, sandbox);

  return {
    store,
    fetchCalls,
    badgeCalls,
    handleGetAppIcon: sandbox.handleGetAppIcon,
    sandbox
  };
}

function listingPage(iconUrl) {
  return `<html><body><div data-icon-url="${iconUrl}"></div></body></html>`;
}

function okFetch(html) {
  return async () => ({ ok: true, status: 200, text: async () => html });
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
  suite('Background Icon Resolver: Static Fast Path');

  await asyncTest('Known static icons resolve without fetch or storage', async () => {
    const bg = loadBackground(okFetch(listingPage(LISTING_ICON)));

    assertEqual(await bg.handleGetAppIcon('smartlook', ''), 'https://logotyp.us/file/smartlook.svg', 'Smartlook should resolve from STATIC_APP_ICONS');
    assertEqual(await bg.handleGetAppIcon('', 'Crisp'), 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Logo_de_Crisp.svg', 'Crisp (by name) should resolve from STATIC_APP_ICONS');
    assertEqual(await bg.handleGetAppIcon('ga4', ''), 'https://upload.wikimedia.org/wikipedia/commons/7/77/GAnalytics.svg', 'GA4 should resolve from STATIC_APP_ICONS');

    assertEqual(bg.fetchCalls.length, 0, 'Static fast path must not fetch');
    assertEqual(Object.keys(bg.store).length, 0, 'Static fast path must not write to storage');
  });

  suite('Background Icon Resolver: Fetch + Cache');

  await asyncTest('Alias resolves, listing is fetched, icon is cached and reused without a second fetch', async () => {
    const bg = loadBackground(okFetch(listingPage(LISTING_ICON)));

    // 'meta-pixel' is an alias for the 'facebook' listing.
    const icon = await bg.handleGetAppIcon('meta-pixel', '');
    assertEqual(icon, LISTING_ICON, 'Should return the icon parsed from the listing page');
    assertEqual(bg.fetchCalls.length, 1, 'First lookup should fetch exactly once');
    assertEqual(bg.fetchCalls[0].url, 'https://apps.shopify.com/facebook', 'Fetch should target the aliased slug');
    assertEqual(bg.store['app_icon_facebook'], LISTING_ICON, 'Icon should be cached under app_icon_<slug>');

    const again = await bg.handleGetAppIcon('meta-pixel', '');
    assertEqual(again, LISTING_ICON, 'Second lookup should return the same icon');
    assertEqual(bg.fetchCalls.length, 1, 'Second lookup must be served from cache with no new fetch');
  });

  await asyncTest('Pre-seeded cache entry is returned without fetching', async () => {
    const bg = loadBackground(okFetch(listingPage(LISTING_ICON)));
    bg.store['app_icon_tiktok'] = LISTING_ICON;

    assertEqual(await bg.handleGetAppIcon('tiktok-pixel', ''), LISTING_ICON, 'Cached icon should be returned for the aliased slug');
    assertEqual(bg.fetchCalls.length, 0, 'Cache hit must not fetch');
  });

  await asyncTest('Name-only lookup works when no slug is given', async () => {
    const bg = loadBackground(okFetch(listingPage(LISTING_ICON)));

    assertEqual(await bg.handleGetAppIcon('', 'Smartlook'), 'https://logotyp.us/file/smartlook.svg', 'Name-only lookup should hit the static fast path');
    assertEqual(bg.fetchCalls.length, 0, 'Static name lookup must not fetch');
  });

  suite('Background Icon Resolver: Failures');

  await asyncTest('Listing page with no icon URL resolves to null and caches nothing', async () => {
    const bg = loadBackground(okFetch('<html><body>No icon here</body></html>'));

    assertEqual(await bg.handleGetAppIcon('some-unknown-app', ''), null, 'Missing icon should resolve to null');
    assertEqual(bg.fetchCalls.length, 1, 'Should still have attempted the fetch');
    assertEqual(bg.store['app_icon_some-unknown-app'], undefined, 'A miss must not be cached');
  });

  await asyncTest('Non-OK fetch resolves to null', async () => {
    const bg = loadBackground(async () => ({ ok: false, status: 404, text: async () => '' }));

    assertEqual(await bg.handleGetAppIcon('gone-app', ''), null, 'Non-OK fetch should resolve to null');
  });

  await asyncTest('Empty slug and name resolve to null without fetching', async () => {
    const bg = loadBackground(okFetch(listingPage(LISTING_ICON)));

    assertEqual(await bg.handleGetAppIcon('', ''), null, 'Empty lookup should resolve to null');
    assertEqual(await bg.handleGetAppIcon(null, null), null, 'Null lookup should resolve to null');
    assertEqual(bg.fetchCalls.length, 0, 'Empty lookup must not fetch');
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
    console.log('\x1b[32mAll background icon cache tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
