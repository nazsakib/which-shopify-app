<div align="center">

# Which Shopify App 🛡️

**The definitive, multi-signal Shopify app & theme detector extension for Chrome.**

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Download-blue?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/which-shopify-app)
[![Established](https://img.shields.io/badge/Established-March%208%2C%202026-blue?style=for-the-badge&logo=git&logoColor=white)](CHANGELOG.md)
[![Shopify Apps](https://img.shields.io/badge/Catalog-27%2C000%2B%20Apps-008060?style=for-the-badge&logo=shopify&logoColor=white)](https://apps.shopify.com)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-success?style=for-the-badge&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)
[![Privacy Policy](https://img.shields.io/badge/Privacy-Policy-informational?style=for-the-badge)](PRIVACY.md)

<br/>

> **Instant Store Intelligence**: Uncover any Shopify store's active apps, background script dependencies, and orphaned residual code left behind by uninstalled apps in seconds.

</div>

---

## 📑 Table of Contents

- [Overview](#-overview)
- [Key Features](#-key-features)
- [Changelog & History](CHANGELOG.md)
- [How It Works](#-how-it-works)
- [Directory Architecture](#-directory-architecture)
- [Installation](#-installation)
- [Frequently Asked Questions](#-frequently-asked-questions)
- [Privacy & Security](#-privacy--security)
- [Privacy Policy](PRIVACY.md)
- [License](#-license)

---

## 🌟 Overview

When auditing ecommerce stores, finding out what technology powers a Shopify storefront often involves tedious manual inspection of theme files, network tabs, and messy DOM trees.

**Which Shopify App** automates this completely. Built on a multi-signal detection engine cross-referenced against a catalog of **27,000+ Shopify applications**, it analyzes live stores in real-time and presents findings in a sidebar dashboard: one category list at a time (Active Apps, Apps Using Scripts, or Residual App Code), with a store info bar on top.

```
┌────────────────────────────────────────────────────────────────────────┐
│  WHICH SHOPIFY APP  v1.2                          [Export Audit]       │
├────────────────────────────────────────────────────────────────────────┤
│  Store URL: store.com  │  MyShopify: store.myshopify.com [copy]       │
│  Theme: Dawn  │  Architecture: High-Conversion Stack                  │
├──────────────────────┬─────────────────────────────────────────────────┤
│  SIDEBAR             │  ACTIVE APPS (single list)                    │
│  ● Active Apps    12 │  ┌──────────┐ ┌──────────┐ ┌──────────┐       │
│  ● Apps w/ Scripts 5 │  │ Klaviyo  │ │ Judge.me │ │ ReCharge │       │
│  ● Residual Ghosts 3 │  │ App Block│ │ Widget   │ │ Embed    │       │
│                      │  └──────────┘ └──────────┘ └──────────┘       │
│  Total Detected: 20  │  (pick a sidebar item to switch lists)        │
├──────────────────────┴─────────────────────────────────────────────────┤
│  🔒 Client-side detection  │  Re-scan Store                          │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Key Features

### 1. 📊 Sidebar Intelligence Dashboard
The popup (800×600) has a header with the store's info bar — Store URL, MyShopify handle (1-click copy), Theme, and architecture stack — above a two-pane layout: a left sidebar for switching between the three finding categories, and a single scrollable card list showing the selected category. A search box filters the visible list, and the footer offers a Markdown export and a re-scan button.
* **Active Apps**: Verified live installations actively rendering via Shopify OS 2.0 Theme App Blocks (`shopify://apps/...`), embed blocks, or corroborated DOM components.
* **Apps Using Scripts**: Background scripts, tracking pixels, and headless third-party CDNs actively executing on the storefront.
* **Residual App Code ("Ghosts")**: Orphaned Liquid snippets, abandoned container elements, and dead script tags left behind in the merchant's theme after an app has been uninstalled.

### 2. 🔍 Multi-Signal Precision Verification
Unlike naive scrapers that perform simple string searches, the detection engine correlates multiple independent layers:
* **Shopify Theme App Extensions**: Inspects official OS 2.0 Theme App Block comments and attributes.
* **Network & CDN Fingerprints**: Matches third-party asset requests, script URLs, and proxy routes (`/apps/*`, `/a/*`) seen in the page's own resource entries — and, only while Chrome DevTools is open on the tab, requests forwarded by the DevTools network panel. The extension is not a general always-on network interceptor: it cannot see network traffic beyond what the page exposes and what DevTools forwards while open.
* **Dynamic DOM Mutation Observer**: Watches for asynchronously injected scripts and delayed widget mounts.
* **Main-World JavaScript Bridge**: Safely reads sanitized runtime variables (e.g. `window.Shopify`, `window.klaviyo`, `window.Loox`) via an isolated script bridge.
* **Inline Snippet Inspection**: Scans theme configuration blocks and Liquid snippet artifacts.

### 3. 🏪 Theme & Architecture Insights
* **Theme Name & ID**: Detects the active Shopify theme and build name.
* **MyShopify Identifier Tracker**: Instantly uncovers the original `myshopify.com` domain with 1-click clipboard copy.
* **Architecture Stack Profile**: Classifies high-conversion stacks, subscription architectures, and custom headless builds.

### 4. 📚 Comprehensive 27,000+ App Catalog
The official production extension distributed on the Chrome Web Store bundles detection signatures for the entire catalog of **27,000+ official Shopify App Store applications**, providing instant recognition for apps across all categories: Marketing, Reviews, Fulfillment, Subscriptions, SEO, and Page Builders. *(Note: The open-source repository provides `apps-database.sample.json` as a schema template for contributors).*

### 5. 🔒 Local Detection, Honest About Network Requests
* Detection and analysis run locally in your browser tab — there is no backend server and no analytics.
* **Not zero-network, though:** resolving and displaying app logos contacts Shopify (`apps.shopify.com` for the app slug, `cdn.shopify.com` for listing images) and, for a few apps, third-party icon hosts. See [PRIVACY.md](PRIVACY.md) for exactly what leaves your machine, to whom, and how long local data is kept.
* All detection and analysis happen entirely in your local browser tab.
* No data collection of merchant store data or user activity by the extension itself, and nothing is sold or shared.

---

## 🛠️ How It Works

```text
                  ┌─────────────────────────────────────────┐
                  │         Live Shopify Storefront         │
                  └────────────────────┬────────────────────┘
                                       │
        ┌───────────────────┬──────────┴──────────┬───────────────────┐
        ▼                   ▼                     ▼                   ▼
 ┌──────────────┐    ┌──────────────┐      ┌──────────────┐    ┌──────────────┐
 │  Theme & DOM │    │ Page Resource│      │   Mutation   │    │  Main-World  │
 │  App Blocks  │    │ Script Tags  │      │   Observer   │    │  JS Bridge   │
 └──────┬───────┘    └──────┬───────┘      └──────┬───────┘    └──────┬───────┘
        │                   │                     │                   │
        └───────────────────┼─────────────────────┴───────────────────┘
                            ▼
              ┌───────────────────────────┐
              │  Multi-Signal Verifier    │◄──────┐
              │  • Exact slug resolution  │       │
              │  • Signal corroboration   │       ▼
              │  • Ghost code isolation   │  ┌────────────────────────┐
              └─────────────┬─────────────┘  │ 27,000+ App Signatures │
                            │                │ Local In-Memory Index  │
                            │                └────────────────────────┘
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
┌───────────────┐   ┌───────────────┐   ┌───────────────┐
│  ACTIVE APPS  │   │ APPS W/SCRIPT │   │ RESIDUAL CODE │
│ Verified live │   │ Third-party   │   │ Dead snippets │
│ OS 2.0 blocks │   │ runtime CDNs  │   │ & ghost divs  │
└───────────────┘   └───────────────┘   └───────────────┘
```

The detection process executes across three robust stages:

1. **Signal Interception (4 Concurrent Probes)**:
   - **Theme & DOM Inspector**: Identifies official Shopify OS 2.0 Theme App Extensions (`shopify://apps/...`) and section blocks embedded in the HTML tree.
   - **Page Resources & DevTools Network**: Matches external script sources, vendor hostnames, and proxy endpoints (`/apps/*`, `/a/*`) from the page's performance resource entries. When Chrome DevTools is open on the tab, the DevTools panel additionally forwards request URLs for matching. This is not a general always-on network interceptor — without DevTools open, the extension only sees what the page itself exposes.
   - **Mutation Observer**: Monitors asynchronously injected widgets, customer portal frames, and late-loading tracking pixels.
   - **Main-World Bridge**: Reads sanitized page-level runtime variables (e.g. `window.Shopify`, app instances) via an isolated script bridge.

2. **Signature Resolution**:
   - Extracted slugs and asset paths are cross-referenced in-memory against the catalog of **27,000+ registered Shopify applications**.
   - Applies strict length-guarded canonical slug matching to prevent false positives.

3. **Multi-Signal Classification**:
   - **Active Apps**: Verified live installations with confirmed DOM blocks or active widgets.
   - **Apps Using Scripts**: Background scripts, tracking pixels, and CDN assets executing without block containers.
   - **Residual App Code**: Orphaned Liquid snippets and abandoned container tags from previously uninstalled apps.


---

## 📂 Directory Architecture

The repository adheres to Chrome Extension Manifest V3 best practices with clean modularity:

```text
which-shopify-app/
├── assets/
│   └── icons/
│       ├── app-shield.svg            # Extension action & store icon
│       └── icon.svg                  # Brand vector asset
├── src/
│   ├── background/
│   │   └── background.js             # Service worker, badge counter & tab listener
│   ├── content/
│   │   ├── content.js                # Content script orchestrator
│   │   ├── detector-engine.js        # Multi-signal verification engine
│   │   ├── fingerprint-engine.js     # CDN, proxy & webhook pattern matcher
│   │   ├── injected.js               # Main-world window globals bridge
│   │   └── mutation-detector.js      # Dynamic script injection observer
│   ├── data/
│   │   ├── apps-database.json        # Production catalog (27,000+ apps, private)
│   │   └── apps-database.sample.json # Open-source contributor schema template
│   ├── devtools/
│   │   ├── devtools.html             # DevTools panel wrapper
│   │   └── devtools.js               # Network request listener
│   └── popup/
│       ├── popup.html                # Sidebar + single-list dashboard
│       ├── popup.css                 # Standalone CSP-compliant styles
│       └── popup.js                  # UI state management & live rendering
├── scripts/
│   ├── enrich-database-logos.js      # Offline icon enrichment from a Shopify App Store CSV
│   ├── measure-db-coverage.js        # Per-field coverage of the real catalog
│   └── perf-harness.js               # Real scan timings against the real catalog
├── test/
│   ├── fixtures/
│   │   └── apps-50.json              # Synthetic 50-app fixture (tests only)
│   ├── test-dedup.js                 # Detector dedup / subsumption suites
│   └── verify_detector.py            # Cross-checks for catalog, globals, popup & classification
├── .github/
│   └── workflows/
│       └── ci.yml                    # CI: npm test on push / pull request
├── .gitignore                        # Git exclusion rules
├── LICENSE                           # MIT License
├── PRIVACY.md                        # Privacy policy (linked from the store listing)
├── manifest.json                     # Chrome Extension Manifest V3 specification
├── package.json                      # npm test script (node --check + test suites)
└── README.md                         # Project documentation
```

---

## 📥 Installation

Install **Which Shopify App** directly from the official **Chrome Web Store**:

[![Download on Chrome Web Store](https://raw.githubusercontent.com/alrra/browser-logos/master/src/chrome/chrome_48x48.png)](https://chromewebstore.google.com/detail/which-shopify-app)

👉 **[Download on Chrome Web Store](https://chromewebstore.google.com/detail/which-shopify-app)**

*(Chrome Web Store delivers automated security updates and verified sandboxing.)*

---

## ❓ Frequently Asked Questions

<details>
<summary><strong>What is "Residual App Code" (Ghost Code)?</strong></summary>
When a merchant uninstalls a Shopify app, the app's backend access is revoked, but the code snippets injected into their <code>theme.liquid</code>, templates, or snippet directories often remain behind. These orphaned scripts and CSS files continue to execute, slowing down store load times without providing any function. Which Shopify App flags these so store owners and developers can cleanly purge them.
</details>

<details>
<summary><strong>How is this different from generic tech stack detectors?</strong></summary>
Generic tech stack detectors only look for a few top apps by matching common script URLs. Which Shopify App is purpose-built for Shopify: it understands Shopify OS 2.0 Theme App Extensions, Liquid snippets, proxy paths, and correlates signals against a catalog of 27,000+ Shopify apps to distinguish between active apps and dead code.
</details>

<details>
<summary><strong>Does this extension collect or sell my data?</strong></summary>
No — it does not collect, sell, or share your data, and it has no backend server or analytics. Detection runs locally in your browser. It does make network requests to Shopify and third-party icon hosts when it resolves and displays app logos (the app slug is sent to <code>apps.shopify.com</code> for the lookup, and logo images are fetched from <code>cdn.shopify.com</code> or the app's icon host). Scan results are stored only locally on your device. See <a href="PRIVACY.md">PRIVACY.md</a> for the full picture.
</details>

---

## 🛡️ Privacy & Security

* **`activeTab`**: Used solely to analyze the DOM of the active browser tab when you click the extension.
* **`storage`**: Stores scan results and resolved icon URLs locally on your device, so revisiting a store shows its last audit instantly.
* **No `scripting` permission**: The extension does not use `chrome.scripting`. The main-world bridge (`src/content/injected.js`) is loaded as a page `<script>` via `web_accessible_resources`, which is the only entry that resource list contains.
* **No telemetry**: No analytics SDK, tracking pixels, or remote logging, and no backend server of the extension's own.
* **But not zero-network**: resolving and displaying app logos sends app slugs to `apps.shopify.com` and fetches logo images from `cdn.shopify.com` (and, for a few apps, third-party icon hosts). Full details — what leaves the machine, to whom, and retention — are in [PRIVACY.md](PRIVACY.md).

## 📊 Database Coverage

The bundled catalog is described as **27,000+** apps everywhere in this repo (see the note in `CHANGELOG.md` — the exact live count has not been verified against the private production database, which is gitignored and not in this repository).

To measure what the real database actually covers, run (with the real `src/data/apps-database.json` present):

```bash
node scripts/measure-db-coverage.js
```

It reports, per signal field (`domains`, `scripts`, `globals`, `dom`, `cdn_fingerprints`, `proxy_paths`, `webhook_patterns`, `icon`, `slug`, …), how many catalog entries have that field populated, plus how many entries have no usable signal at all. See the header comment in `scripts/measure-db-coverage.js` for options.

The catalog's icons were enriched offline by `scripts/enrich-database-logos.js`, which reads a Shopify App Store listing dataset (CSV with app slugs and official `cdn.shopify.com/app-store/listing_images/…` icon URLs) and writes the matched icons into `apps-database.json`. The dataset itself is not in this repository: pass its path explicitly — `node scripts/enrich-database-logos.js <path/to/shopify_apps.csv>` or set `ENRICH_CSV_PATH` — and see the script's header comment for the expected columns.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
