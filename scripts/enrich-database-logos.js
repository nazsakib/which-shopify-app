/**
 * Offline Enrichment Script: Pre-populates official Shopify App Store icons into apps-database.json
 *
 * Dataset
 * -------
 * The input is a Shopify App Store listing dataset (CSV, one app per row)
 * with the official high-resolution listing CDN images:
 *   https://cdn.shopify.com/app-store/listing_images/<id>/icon/<token>.png
 *
 * Expected columns (by position — the header row, if present, is skipped):
 *   1. app slug (e.g. "klaviyo-email-marketing")
 *   2. (any) — not used
 *   3. app display name (e.g. "Klaviyo") — may contain commas inside quotes
 *   ... plus a field somewhere in the row containing the icon URL above.
 *
 * The dataset is NOT in this repository (it is a large third-party export
 * and is not redistributed here). Supply its path explicitly:
 *
 *   node scripts/enrich-database-logos.js <path/to/shopify_apps.csv>
 *   ENRICH_CSV_PATH=<path/to/shopify_apps.csv> node scripts/enrich-database-logos.js
 *
 * The script writes the matched icons into src/data/apps-database.json
 * (the private production catalog, gitignored). It never touches the
 * sample database (src/data/apps-database.sample.json).
 *
 * CSV parsing is done by the small quoted-field parser below (no new
 * dependencies): fields may be double-quoted, quoted fields may contain
 * commas and newlines, and a doubled double-quote ("") inside a quoted
 * field is an escaped quote. The previous implementation used a naive
 * line.split(',') and broke on app names containing commas.
 */

const fs = require('fs');
const path = require('path');

// The CSV path must come from the command line or the environment — never
// from a hardcoded absolute path on a single developer's machine.
const csvPath = process.argv[2] || process.env.ENRICH_CSV_PATH;
const dbPath = path.join(__dirname, '../src/data/apps-database.json');

// Matches an official Shopify App Store listing icon URL anywhere in a row.
const ICON_URL_RE = /(https:\/\/cdn\.shopify\.com\/app-store\/listing_images\/[a-f0-9]+\/icon\/[^\s",]+)/;

/**
 * Parse CSV text into rows of fields (RFC 4180-style):
 * double-quoted fields, commas/newlines inside quotes, "" as an escaped quote.
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (c === '\r') {
      // Lone CR is a row break; CRLF is handled by the '\n' branch.
      if (text[i + 1] !== '\n') {
        row.push(field);
        field = '';
        rows.push(row);
        row = [];
      }
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function enrichDatabase() {
  if (!csvPath) {
    console.error('Usage: node scripts/enrich-database-logos.js <path/to/shopify_apps.csv>');
    console.error('   or: ENRICH_CSV_PATH=<path/to/shopify_apps.csv> node scripts/enrich-database-logos.js');
    console.error('The Shopify App Store listing CSV is not in this repository; supply its path explicitly.');
    process.exit(1);
  }

  if (!fs.existsSync(csvPath)) {
    console.error(`CSV dataset not found at ${csvPath}`);
    process.exit(1);
  }

  console.log('1. Parsing Shopify App Store CSV dataset...');
  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));

  const slugMap = new Map();
  const nameMap = new Map();

  for (const fields of rows) {
    if (!fields || fields.length === 0) continue;
    // Skip a header row, if the file has one.
    if (fields[0].trim().toLowerCase() === 'slug') continue;

    const slug = fields[0].trim().toLowerCase();
    if (!slug) continue;

    let iconUrl = null;
    for (const value of fields) {
      const iconMatch = value.match(ICON_URL_RE);
      if (iconMatch) {
        iconUrl = iconMatch[1];
        break;
      }
    }
    if (!iconUrl) continue;

    slugMap.set(slug, iconUrl);

    if (fields.length >= 3) {
      const cleanName = fields[2].trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanName) {
        nameMap.set(cleanName, { slug, icon: iconUrl });
      }
    }
  }

  console.log(`   Loaded ${slugMap.size} unique Shopify app icons.`);

  // Explicit mappings for top hand-crafted apps
  const explicitTopSlugs = {
    'klaviyo': 'klaviyo-email-marketing',
    'loox': 'loox',
    'judge.me': 'judgeme',
    'judgeme': 'judgeme',
    'yotpo': 'yotpo-social-reviews',
    'recharge': 'subscription-payments',
    'aftership': 'aftership',
    'privy': 'privy',
    'smile.io': 'smile-io',
    'smileio': 'smile-io',
    'tidio': 'tidio-chat',
    'pagefly': 'pagefly',
    'gempages': 'gempages',
    'bold subscriptions': 'bold-subscriptions',
    'boldsubscriptions': 'bold-subscriptions',
    'gorgias': 'helpdesk',
    'omnisend': 'omnisend',
    'okendo': 'okendo-reviews',
    'zepto product personalizer': 'product-personalizer',
    'zeptoproductpersonalizer': 'product-personalizer',
    'neon sign customizer': 'neon-sign-customizer',
    'neonsigncustomizer': 'neon-sign-customizer',
    'zendesk': 'zendesk',
    'tawk.to': 'tawk-to',
    'tawkto': 'tawk-to',
    'hotjar': 'hotjar',
    'postscript': 'postscript',
    'triple whale': 'triple-whale',
    'triplewhale': 'triple-whale',
    'shogun': 'shogun',
    'alireviews': 'ali-reviews',
    'dsers': 'dsers-aliexpress-dropshipping',
    'printful': 'printful',
    'spocket': 'spocket',
    'cj dropshipping': 'cjdropshipping',
    'cjdropshipping': 'cjdropshipping'
  };

  console.log('2. Reading apps-database.json...');
  const rawDb = fs.readFileSync(dbPath, 'utf8');
  const appsDb = JSON.parse(rawDb);
  const isArray = Array.isArray(appsDb);
  const apps = isArray ? appsDb : (appsDb.apps || []);

  console.log(`   Found ${apps.length} apps in database.`);

  let enrichedCount = 0;
  for (const app of apps) {
    let s = (app.slug || '').toLowerCase().trim();
    const nameLower = (app.name || '').toLowerCase().trim();
    const nameNorm = nameLower.replace(/[^a-z0-9]/g, '');

    if (explicitTopSlugs[nameLower]) {
      s = explicitTopSlugs[nameLower];
      app.slug = s;
    } else if (explicitTopSlugs[nameNorm]) {
      s = explicitTopSlugs[nameNorm];
      app.slug = s;
    }

    let icon = null;
    if (s && slugMap.has(s)) {
      icon = slugMap.get(s);
    } else if (nameMap.has(nameNorm)) {
      const match = nameMap.get(nameNorm);
      icon = match.icon;
      if (!app.slug) app.slug = match.slug;
    }

    if (icon) {
      app.icon = icon;
      enrichedCount++;
    }
  }

  console.log(`3. Writing back enriched database (${enrichedCount} apps with official icons)...`);
  const outputData = isArray ? apps : { ...appsDb, apps };
  fs.writeFileSync(dbPath, JSON.stringify(outputData, null, 2), 'utf8');

  console.log(`✔ Successfully pre-populated ${enrichedCount} app icons into apps-database.json!`);
}

enrichDatabase().catch(err => {
  console.error('Enrichment failed:', err);
  process.exit(1);
});
