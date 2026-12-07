/**
 * perf-harness.js — measure real scan performance against the real database.
 *
 * WRITTEN ONLY — this script is never executed by the reviewer. The owner
 * runs it to replace the old, unbenchmarked performance claims (the
 * CHANGELOG used to state "~5,500 ms to ~23 ms" and "cache-first rendering
 * <5 ms" without any benchmark behind them; those figures have been removed
 * from CHANGELOG.md — see the [Unreleased] entry there).
 *
 * Usage:
 *   node scripts/perf-harness.js
 *       Uses src/data/apps-database.json (exits with a clear error if it
 *       is absent — e.g. on a fresh clone — instead of crashing).
 *
 *   node scripts/perf-harness.js --db <path/to/apps-database.json>
 *       Measure against a database file at another path.
 *
 *   node scripts/perf-harness.js --fixture
 *       Measure against the synthetic 50-app fixture
 *       (test/fixtures/apps-50.json) — a smoke check only; fixture numbers
 *       say nothing about the real 27,000+ catalog.
 *
 *   node scripts/perf-harness.js --iterations <n>
 *       Repeat each measurement n times (default 5) and report median/p95.
 *
 * What it measures (Node.js, synthetic storefront, real DetectorEngine):
 *   - index build: DetectorEngine.init() — building the domain/script/
 *     global/DOM/proxy/webhook indexes over the whole catalog.
 *   - synchronous scan phases: scanAppBlocks + scanScripts +
 *     scanInlineScripts + scanDOM + scanCDNFingerprints + detectTheme,
 *     timed as one block (the work a scan does before waiting).
 *   - full scan wall time: startFullScan() end-to-end. NOTE: this has a
 *     built-in ~450 ms floor — startFullScan waits up to 450 ms for the
 *     mutation observer window before resolving — so a full scan can never
 *     report below ~450 ms even if the synchronous work takes 5 ms. The
 *     old "~23 ms" claim could only ever have referred to the synchronous
 *     phases, never to a full scan; this harness reports both so the
 *     distinction is explicit.
 *   - warm scan: a second startFullScan() with indexes already built.
 *
 * The synthetic storefront is deliberately ordinary: a handful of theme
 * assets, a few app scripts (Klaviyo, Loox, Zepto extension assets), and
 * OS 2.0 app-block comments. Timings are local-machine measurements —
 * report the machine, the catalog size and the iteration count alongside
 * any number you quote from this harness.
 *
 * This harness does NOT measure popup rendering or the chrome.storage
 * cache-first path (those need the real extension popup); it measures the
 * detector engine only.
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
// is a no-op stub that never fires, so scans resolve via the 450 ms window.
global.MutationObserver = class {
  constructor() {}
  observe() {}
  disconnect() {}
};

function parseArgs(argv) {
  const opts = { dbPath: null, fixture: false, iterations: 5 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--db' && argv[i + 1]) opts.dbPath = argv[++i];
    else if (argv[i] === '--fixture') opts.fixture = true;
    else if (argv[i] === '--iterations' && argv[i + 1]) opts.iterations = Math.max(1, parseInt(argv[i + 1], 10) || 5);
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('Usage: node scripts/perf-harness.js [--db <path>] [--fixture] [--iterations <n>]');
      process.exit(0);
    }
  }
  return opts;
}

function loadCatalog(dbPath) {
  if (!fs.existsSync(dbPath)) {
    console.error(`Database not found at ${dbPath}`);
    console.error('The real catalog (src/data/apps-database.json) is gitignored and not in this repository.');
    console.error('Run this script where the real database exists, pass --db <path>, or use --fixture');
    console.error('to smoke-check the harness against the synthetic 50-app fixture.');
    process.exit(1);
  }
  const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  return Array.isArray(parsed) ? parsed : (parsed.apps || []);
}

// A small, realistic synthetic storefront: theme assets + a few app signals.
function setupMockStorefront() {
  const comments = [
    'BEGIN app embed: shopify://apps/zepto-product-personalizer/blocks/embed-common/018b7c4a-6d1e-7b49-b000-018f3a532341',
    'BEGIN app block: shopify://apps/zepto-product-personalizer/blocks/product-personalizer/018b7c4a-6d1e-7b49-b000-018f3a532341',
    'BEGIN app block: shopify://apps/pagefly/blocks/pagefly-section/98765'
  ];
  const scripts = [
    { src: 'https://cdn.shopify.com/s/files/1/0000/assets/theme.js' },
    { src: 'https://cdn.shopify.com/s/files/1/0000/assets/base.css' },
    { src: 'https://cdn.shopify.com/extensions/018b7c4a-6d1e-7b49-b000-018f3a532341/zepto-product-personalizer/assets/zepto-common.js' },
    { src: 'https://cdn.shopify.com/extensions/018b7c4a-6d1e-7b49-b000-018f3a532341/zepto-product-personalizer/assets/product-personalizer.js' },
    { src: 'https://static.klaviyo.com/onsite/js/klaviyo.js?company_id=XYZ123' },
    { src: 'https://loox.io/widget/loox.js' }
  ];
  let commentIdx = 0;

  global.window = {
    location: { hostname: 'store.myshopify.com', href: 'https://store.myshopify.com/' },
    Shopify: { shop: 'store.myshopify.com', theme: { name: 'Dawn' } }
  };
  global.performance = { getEntriesByType: (type) => (type === 'resource' ? [] : []) };
  global.document = {
    cookie: '_shopify_y=test',
    body: {},
    createNodeIterator: () => ({
      nextNode: () => (commentIdx < comments.length ? { nodeValue: comments[commentIdx++] } : null)
    }),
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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

async function timeAsync(fn) {
  const start = process.hrtime.bigint();
  const result = await fn();
  const end = process.hrtime.bigint();
  return { ms: Number(end - start) / 1e6, result };
}

function timeSync(fn) {
  const start = process.hrtime.bigint();
  fn();
  const end = process.hrtime.bigint();
  return Number(end - start) / 1e6;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let dbPath = opts.dbPath;
  if (!dbPath && opts.fixture) dbPath = path.join(__dirname, '../test/fixtures/apps-50.json');
  if (!dbPath) dbPath = path.join(__dirname, '../src/data/apps-database.json');

  const apps = loadCatalog(dbPath);
  if (opts.fixture) {
    console.log('NOTE: measuring against the SYNTHETIC 50-app fixture — numbers say nothing about the real catalog.');
  }
  console.log(`\nPerf harness — catalog: ${apps.length} apps (${dbPath}), iterations: ${opts.iterations}`);

  const initTimes = [];
  const syncTimes = [];
  const fullTimes = [];
  const warmTimes = [];
  let lastResults = null;

  for (let i = 0; i < opts.iterations; i++) {
    setupMockStorefront();
    const engine = new DetectorEngine();

    initTimes.push(timeSync(() => engine.init(apps)));
    engine.isShopify = true;

    // Synchronous phases only (no mutation wait).
    syncTimes.push(timeSync(() => {
      engine.scanAppBlocks();
      engine.scanScripts();
      engine.scanInlineScripts();
      engine.scanDOM();
      engine.scanCDNFingerprints();
      engine.calculateScriptWeight();
      engine.detectTheme();
    }));

    // Full scan (includes the ~450 ms mutation-observer window).
    const full = await timeAsync(() => engine.startFullScan());
    fullTimes.push(full.ms);
    lastResults = full.result;

    // Warm scan: indexes already built, same engine.
    const warm = await timeAsync(() => engine.startFullScan());
    warmTimes.push(warm.ms);
  }

  const fmt = (arr) => `median ${median(arr).toFixed(2)} ms, p95 ${p95(arr).toFixed(2)} ms, min ${Math.min(...arr).toFixed(2)} ms, max ${Math.max(...arr).toFixed(2)} ms`;
  console.log(`\nindex build (init):        ${fmt(initTimes)}`);
  console.log(`synchronous scan phases:   ${fmt(syncTimes)}`);
  console.log(`full scan (cold):          ${fmt(fullTimes)}  (includes the ~450 ms mutation window — see header)`);
  console.log(`full scan (warm):          ${fmt(warmTimes)}`);
  if (lastResults) {
    console.log(`\ndetected in last run: active=${lastResults.active.length}, scripts=${lastResults.scripts.length}, ghosts=${lastResults.ghosts.length}`);
  }
  console.log('\nQuote timings with the machine, catalog size and iteration count. Do not quote a full-scan');
  console.log('number below ~450 ms: startFullScan() waits up to 450 ms for late scripts by design.\n');
}

main().catch(err => {
  console.error('Perf harness failed:', err);
  process.exit(1);
});
