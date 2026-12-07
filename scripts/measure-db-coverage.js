/**
 * measure-db-coverage.js — per-field coverage of the real app catalog.
 *
 * WRITTEN ONLY — this script is never executed by the reviewer. The owner
 * runs it against the real (private, gitignored) production database,
 * which is not in this repository, to answer: "how complete is each signal
 * in the 27,000+ app catalog?"
 *
 * Usage:
 *   node scripts/measure-db-coverage.js
 *       Uses src/data/apps-database.json (exits with a clear error if it
 *       is absent — e.g. on a fresh clone — instead of crashing).
 *
 *   node scripts/measure-db-coverage.js --db <path/to/apps-database.json>
 *       Measure a database file at another path.
 *
 *   node scripts/measure-db-coverage.js --json <path/to/coverage.json>
 *       Also write the full report as JSON to that path.
 *
 *   node scripts/measure-db-coverage.js --fixture
 *       Measure the synthetic 50-app fixture (test/fixtures/apps-50.json)
 *       instead — useful as a smoke check that the script itself works,
 *       but the fixture is synthetic and its coverage numbers say nothing
 *       about the real catalog.
 *
 * What it reports (stdout, plus JSON with --json):
 *   - total entries
 *   - for each signal field (name, slug, category, domains, scripts,
 *     globals, dom, cdn_fingerprints, proxy_paths, webhook_patterns,
 *     icon, confidence, is_background_only): how many entries have the
 *     field populated (non-empty) and the percentage of the catalog
 *   - how many entries have NO usable detection signal at all
 *     (no domains, scripts, globals, dom, cdn_fingerprints, proxy_paths
 *     or webhook_patterns) — those entries can never be detected
 *   - signal-count distribution: how many entries have 1, 2, 3, ... signal
 *     types populated
 *   - the most common missing-field combinations (top 10)
 *
 * The catalog file may be either a top-level array or an object with an
 * "apps" array, matching how the extension and the test suite load it.
 */

const fs = require('fs');
const path = require('path');

// Fields whose presence is measured. "signal" fields are the ones the
// detector can actually match on; the rest are metadata / display fields.
const SIGNAL_FIELDS = [
  'domains',
  'scripts',
  'globals',
  'dom',
  'cdn_fingerprints',
  'proxy_paths',
  'webhook_patterns'
];
const META_FIELDS = ['name', 'slug', 'category', 'icon', 'confidence', 'is_background_only'];
const ALL_FIELDS = [...META_FIELDS.slice(0, 4), ...SIGNAL_FIELDS, ...META_FIELDS.slice(4)];

function parseArgs(argv) {
  const opts = { dbPath: null, jsonOut: null, fixture: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--db' && argv[i + 1]) opts.dbPath = argv[++i];
    else if (argv[i] === '--json' && argv[i + 1]) opts.jsonOut = argv[++i];
    else if (argv[i] === '--fixture') opts.fixture = true;
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('Usage: node scripts/measure-db-coverage.js [--db <path>] [--json <out>] [--fixture]');
      process.exit(0);
    }
  }
  return opts;
}

function loadApps(dbPath) {
  if (!fs.existsSync(dbPath)) {
    console.error(`Database not found at ${dbPath}`);
    console.error('The real catalog (src/data/apps-database.json) is gitignored and not in this repository.');
    console.error('Run this script where the real database exists, pass --db <path>, or use --fixture');
    console.error('to smoke-check the script against the synthetic 50-app fixture.');
    process.exit(1);
  }
  const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const apps = Array.isArray(parsed) ? parsed : (parsed.apps || []);
  if (!Array.isArray(apps)) {
    console.error(`Could not find an app list in ${dbPath} (expected an array or {"apps": [...]}).`);
    process.exit(1);
  }
  return apps;
}

// A field counts as populated when it is a non-empty string, a non-empty
// array, or (for flags) present at all; numbers count when they are finite.
function isPopulated(app, field) {
  const value = app ? app[field] : undefined;
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.some(v => v !== undefined && v !== null && String(v).trim().length > 0);
  if (typeof value === 'number') return Number.isFinite(value);
  return true; // booleans and other present values count as populated
}

function measure(apps) {
  const total = apps.length;
  const perField = {};
  for (const field of ALL_FIELDS) {
    const count = apps.filter(app => isPopulated(app, field)).length;
    perField[field] = {
      count,
      pct: total === 0 ? 0 : +(100 * count / total).toFixed(2)
    };
  }

  let noSignal = 0;
  const signalCounts = {};
  const missingCombos = new Map();
  for (const app of apps) {
    const presentSignals = SIGNAL_FIELDS.filter(f => isPopulated(app, f));
    if (presentSignals.length === 0) noSignal++;
    signalCounts[presentSignals.length] = (signalCounts[presentSignals.length] || 0) + 1;
    const missing = SIGNAL_FIELDS.filter(f => !isPopulated(app, f));
    const key = missing.length === 0 ? '(none missing)' : missing.join(' + ');
    missingCombos.set(key, (missingCombos.get(key) || 0) + 1);
  }

  const topMissing = [...missingCombos.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([combo, count]) => ({ missing: combo, count, pct: total === 0 ? 0 : +(100 * count / total).toFixed(2) }));

  return { total, perField, noSignal, noSignalPct: total === 0 ? 0 : +(100 * noSignal / total).toFixed(2), signalCounts, topMissingCombos: topMissing };
}

function printReport(report, source) {
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\nDatabase coverage — ${source}`);
  console.log(`Total entries: ${report.total}\n`);
  console.log(`${pad('field', 20)} ${pad('populated', 10)} pct`);
  console.log('-'.repeat(40));
  for (const field of ALL_FIELDS) {
    const row = report.perField[field];
    console.log(`${pad(field, 20)} ${pad(row.count, 10)} ${row.pct}%`);
  }
  console.log('-'.repeat(40));
  console.log(`Entries with NO usable detection signal: ${report.noSignal} (${report.noSignalPct}%)`);
  console.log('\nSignal-count distribution (number of signal types populated per entry):');
  for (const n of Object.keys(report.signalCounts).sort((a, b) => a - b)) {
    console.log(`  ${n} signal type(s): ${report.signalCounts[n]}`);
  }
  console.log('\nMost common missing-signal combinations:');
  for (const combo of report.topMissingCombos) {
    console.log(`  ${combo.count} (${combo.pct}%) missing: ${combo.missing}`);
  }
  console.log('');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let dbPath = opts.dbPath;
  if (!dbPath && opts.fixture) dbPath = path.join(__dirname, '../test/fixtures/apps-50.json');
  if (!dbPath) dbPath = path.join(__dirname, '../src/data/apps-database.json');

  const apps = loadApps(dbPath);
  const report = measure(apps);
  report.source = opts.fixture ? 'synthetic fixture (test/fixtures/apps-50.json)' : dbPath;
  if (opts.fixture) {
    console.log('NOTE: measuring the SYNTHETIC fixture — these numbers describe the fixture, not the real catalog.');
  }
  printReport(report, report.source);

  if (opts.jsonOut) {
    fs.writeFileSync(opts.jsonOut, JSON.stringify(report, null, 2), 'utf8');
    console.log(`JSON report written to ${opts.jsonOut}`);
  }
}

main();
