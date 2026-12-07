/**
 * Test Suite: Popup Render Logic (sidebar + single-list dashboard, v1.2.1)
 *
 * Drives the REAL src/popup/popup.js in a vm context against a stub DOM
 * and stub chrome APIs. popup.js is a browser-only IIFE (no module
 * exports), so the tests load its source, dispatch DOMContentLoaded, and
 * assert on the stub DOM — the same suite/test/assert conventions as
 * test/test-dedup.js.
 *
 * What is covered:
 * 1. Cache-hit render: cached audit results populate the store info bar,
 *    sidebar counts, total, and the active app list.
 * 2. Sidebar switching: clicking a sidebar item shows only that
 *    category's list and updates the panel title + active state.
 * 3. Search filter narrows the visible list and the sidebar counts.
 * 4. Non-Shopify cached results show the restricted (gateway) state.
 * 5. Cache miss with no content-script response shows restricted state.
 * 6. Export Audit copies a Markdown report with the detected apps.
 *
 * NOTE: this tests the popup as shipped (src/popup/popup.html renders a
 * header + store info bar + left sidebar + single scrollable card list,
 * NOT the old 3-column layout the README used to describe). If popup.js
 * is refactored to export pure render helpers, rewrite these tests
 * against those exports instead of the stub DOM.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const POPUP_SRC = fs.readFileSync(path.join(__dirname, '../src/popup/popup.js'), 'utf8');

// --- Minimal fake DOM element ------------------------------------------------
function fakeElement(id) {
  const listeners = {};
  const attrs = {};
  const classSet = new Set();
  const el = {
    id: id || '',
    textContent: '',
    innerHTML: '',
    value: '',
    style: {},
    dataset: {},
    classList: {
      add: (t) => classSet.add(t),
      remove: (t) => classSet.delete(t),
      toggle: (t, force) => {
        if (force === undefined) {
          if (classSet.has(t)) classSet.delete(t);
          else classSet.add(t);
        } else if (force) classSet.add(t);
        else classSet.delete(t);
      },
      contains: (t) => classSet.has(t)
    },
    addEventListener: (type, fn) => {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    dispatch: (type, event) => {
      (listeners[type] || []).forEach(fn => fn(event || {}));
    },
    click: () => {
      (listeners.click || []).forEach(fn => fn({ stopPropagation: () => {} }));
    },
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    setAttribute: (name, value) => { attrs[name] = String(value); },
    removeAttribute: (name) => { delete attrs[name]; },
    querySelector: () => null,
    querySelectorAll: () => [],
    focus: () => {}
  };
  return el;
}

function fakeSidebarItem(category) {
  const el = fakeElement('');
  el.setAttribute('data-category', category);
  return el;
}

// Cached audit payload used by the cache-hit tests.
function cachedAudit() {
  return {
    results: {
      active: [
        { name: 'Klaviyo', slug: 'klaviyo-email-marketing', icon: 'https://cdn.shopify.com/app-store/listing_images/00000000000000000000000000000001/icon/CFIXTURE01DEAE=.png', category: 'Email Marketing', methods: ['App Block'], components: ['klaviyo.js'] },
        { name: 'Loox', slug: 'loox', icon: null, category: 'Reviews', methods: ['App Block'], components: [] }
      ],
      scripts: [
        { name: 'Google Tag Manager', slug: 'google-tag-manager-installer', icon: null, category: 'Tag Management', methods: ['script'], components: ['gtm.js'] }
      ],
      ghosts: [],
      growthStack: 'High-Conversion Stack',
      isShopify: true
    },
    storeInfo: { domain: 'store.myshopify.com', shop: 'store.myshopify.com', theme: 'Dawn' },
    timestamp: new Date().toISOString()
  };
}

// Build a fresh popup instance: returns { els, sidebar, chromeCalls, clipboard, dispatchDomContentLoaded }.
function loadPopup(storageData) {
  const els = {};
  const ids = [
    'store-domain', 'myshopify-url', 'copy-myshopify', 'quick-export-btn',
    'scan-progress', 'theme-name', 'growth-stack',
    'sidebar-active-count', 'sidebar-scripts-count', 'sidebar-ghosts-count',
    'total-apps-count', 'panel-header-title',
    'app-search', 'clear-search',
    'list-active', 'list-scripts', 'list-ghosts',
    'store-change-alerts', 'footer-status', 'rescan-btn',
    'restricted-ui', 'restricted-retry-btn', 'toast'
  ];
  ids.forEach(id => { els[id] = fakeElement(id); });
  const sidebar = {
    active: fakeSidebarItem('active'),
    scripts: fakeSidebarItem('scripts'),
    ghosts: fakeSidebarItem('ghosts')
  };
  sidebar.active.classList.add('active');

  const chromeCalls = { sendMessage: [] };
  const clipboard = [];
  let domContentLoadedHandler = null;
  let keydownHandler = null;

  const chromeStub = {
    tabs: {
      query: async () => [{ id: 1, url: 'https://store.myshopify.com/' }],
      get: async () => { throw new Error('no such tab'); },
      sendMessage: (tabId, message, cb) => {
        chromeCalls.sendMessage.push({ tabId, message });
        if (cb) cb(undefined); // no content-script response
      }
    },
    storage: {
      local: {
        get: async () => storageData || {}
      },
      // popup.js subscribes to storage changes at load; the stub
      // needs the namespace present or the handler throws.
      onChanged: { addListener: () => {} }
    },
    runtime: {
      lastError: undefined,
      sendMessage: (message, cb) => { if (cb) cb({ success: false }); }
    }
  };

  const documentStub = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: (selector) => {
      if (selector === '.sidebar-item') return [sidebar.active, sidebar.scripts, sidebar.ghosts];
      return [];
    },
    querySelector: () => null,
    addEventListener: (type, fn) => {
      if (type === 'DOMContentLoaded') domContentLoadedHandler = fn;
      if (type === 'keydown') keydownHandler = fn;
    },
    createElement: () => fakeElement('')
  };

  const sandbox = {
    document: documentStub,
    window: { location: { search: '' } },
    navigator: { clipboard: { writeText: (text) => { clipboard.push(text); return Promise.resolve(); } } },
    chrome: chromeStub,
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams
  };
  vm.createContext(sandbox);
  vm.runInContext(POPUP_SRC, sandbox);

  return {
    els,
    sidebar,
    chromeCalls,
    clipboard,
    keydownHandler,
    dispatchDomContentLoaded: async () => {
      if (!domContentLoadedHandler) throw new Error('popup.js did not register a DOMContentLoaded handler');
      await domContentLoadedHandler();
      await new Promise(r => setTimeout(r, 50));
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
  suite('Popup Render: Cached Audit');

  await asyncTest('Cache-hit render populates store info bar, sidebar counts and the active list', async () => {
    const audit = cachedAudit();
    const popup = loadPopup({ results_1: audit, 'results_store.myshopify.com': audit });
    await popup.dispatchDomContentLoaded();

    assertEqual(String(popup.els['store-domain'].textContent), 'store.myshopify.com', 'Store URL should render');
    assertEqual(String(popup.els['myshopify-url'].textContent), 'store.myshopify.com', 'MyShopify handle should render');
    assertEqual(String(popup.els['theme-name'].textContent), 'Dawn', 'Theme name should render');
    assertEqual(String(popup.els['growth-stack'].textContent), 'High-Conversion Stack', 'Architecture stack should render');
    assertEqual(String(popup.els['sidebar-active-count'].textContent), '2', 'Active count should be 2');
    assertEqual(String(popup.els['sidebar-scripts-count'].textContent), '1', 'Scripts count should be 1');
    assertEqual(String(popup.els['sidebar-ghosts-count'].textContent), '0', 'Ghosts count should be 0');
    assertEqual(String(popup.els['total-apps-count'].textContent), '3', 'Total should be 3');
    assert(popup.els['list-active'].innerHTML.includes('Klaviyo'), 'Active list should contain Klaviyo');
    assert(popup.els['list-active'].innerHTML.includes('Loox'), 'Active list should contain Loox');
    assertEqual(popup.els['list-active'].style.display, 'grid', 'Active list should be visible by default');
    assertEqual(popup.els['list-scripts'].style.display, 'none', 'Scripts list should be hidden by default');
  });

  await asyncTest('Sidebar click switches to the scripts list and updates title + active state', async () => {
    const audit = cachedAudit();
    const popup = loadPopup({ results_1: audit, 'results_store.myshopify.com': audit });
    await popup.dispatchDomContentLoaded();

    popup.sidebar.scripts.click();
    await sleep(10);

    assertEqual(popup.els['list-scripts'].style.display, 'grid', 'Scripts list should be visible after click');
    assertEqual(popup.els['list-active'].style.display, 'none', 'Active list should be hidden after switching');
    assertEqual(String(popup.els['panel-header-title'].textContent), 'Apps w/ Scripts', 'Panel title should follow the category');
    assert(popup.sidebar.scripts.classList.contains('active'), 'Scripts sidebar item should be active');
    assert(!popup.sidebar.active.classList.contains('active'), 'Active sidebar item should no longer be active');
    assert(popup.els['list-scripts'].innerHTML.includes('Google Tag Manager'), 'Scripts list should contain Google Tag Manager');
  });

  await asyncTest('Search filter narrows the visible list and the sidebar counts', async () => {
    const audit = cachedAudit();
    const popup = loadPopup({ results_1: audit, 'results_store.myshopify.com': audit });
    await popup.dispatchDomContentLoaded();

    popup.els['app-search'].value = 'klaviyo';
    popup.els['app-search'].dispatch('input', { target: popup.els['app-search'] });
    await sleep(10);

    assertEqual(String(popup.els['sidebar-active-count'].textContent), '1', 'Filtered active count should be 1');
    assertEqual(String(popup.els['total-apps-count'].textContent), '1', 'Filtered total should be 1');
    assert(popup.els['list-active'].innerHTML.includes('Klaviyo'), 'Filtered list should still contain Klaviyo');
    assert(!popup.els['list-active'].innerHTML.includes('Loox'), 'Filtered list should not contain Loox');
  });

  await asyncTest('Export Audit copies a Markdown report with the detected apps', async () => {
    const audit = cachedAudit();
    const popup = loadPopup({ results_1: audit, 'results_store.myshopify.com': audit });
    await popup.dispatchDomContentLoaded();

    popup.els['quick-export-btn'].click();
    await sleep(10);

    assertEqual(popup.clipboard.length, 1, 'Export should copy exactly once');
    assert(popup.clipboard[0].includes('# Which Shopify App'), 'Markdown should have the report title');
    assert(popup.clipboard[0].includes('## 1. Confirmed Active Apps (2)'), 'Markdown should list 2 active apps');
    assert(popup.clipboard[0].includes('Klaviyo'), 'Markdown should mention Klaviyo');
    assert(popup.clipboard[0].includes('Google Tag Manager'), 'Markdown should mention Google Tag Manager');
  });

  suite('Popup Render: Restricted / Empty States');

  await asyncTest('Non-Shopify cached results show the restricted gateway state', async () => {
    const audit = cachedAudit();
    audit.results.isShopify = false;
    const popup = loadPopup({ results_1: audit, 'results_store.myshopify.com': audit });
    await popup.dispatchDomContentLoaded();

    assertEqual(popup.els['restricted-ui'].style.display, 'flex', 'Restricted overlay should show for non-Shopify stores');
    assertEqual(String(popup.els['sidebar-active-count'].textContent), '0', 'Counts should reset to 0');
  });

  await asyncTest('Cache miss with no content-script response shows the restricted state', async () => {
    const popup = loadPopup({});
    await popup.dispatchDomContentLoaded();

    assert(popup.chromeCalls.sendMessage.length >= 1, 'Popup should send a SCAN_REQUEST on cache miss');
    assertEqual(popup.chromeCalls.sendMessage[0].message.type, 'SCAN_REQUEST', 'Miss should trigger SCAN_REQUEST');
    assertEqual(popup.els['restricted-ui'].style.display, 'flex', 'Restricted overlay should show when nothing is found');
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
    console.log('\x1b[32mAll popup render tests passed!\x1b[0m');
    process.exit(0);
  }
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
