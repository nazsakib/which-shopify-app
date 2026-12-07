# Changelog

All notable changes to the **Which Shopify App** extension project are documented in this file.

This project was established on **March 8, 2026** and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.3.0] — 2026-12-07
### Fixed
- Narrowed `web_accessible_resources` to `src/content/injected.js` only; the app database, sample database and icons no longer need to be web-accessible.
- Removed the unused `scripting` permission (nothing calls `chrome.scripting`).
- Added `minimum_chrome_version` ("109") and `action.default_title` to the manifest.
- Removed the unsubstantiated "99% accuracy" claim from the manifest description and README.
- Rewrote the privacy claims in the README and added `PRIVACY.md`: icon fetches and the `apps.shopify.com` slug lookup do transmit data (app slugs / icon requests to Shopify and third-party icon hosts).
- Corrected the README wording about network detection: it works via performance resource entries and, with DevTools open, the DevTools network panel — it is not a general always-on network interceptor.
- Updated the README UI description to the shipped sidebar + single-list popup (v1.2.1), replacing the outdated 3-column diagram.
- Standardised the catalog count to **27,000+** everywhere (see the v1.2.0 note below on verification status).
- Reworded the v1.2.1 performance claims below to remove specific timings that were never benchmarked (see "Optimized").
- Tests now fall back to `test/fixtures/apps-50.json` (new 50-app synthetic fixture) and then `src/data/apps-database.sample.json` when the private production database is absent, so they run on a fresh clone.
- `scripts/enrich-database-logos.js` no longer hardcodes a machine-specific CSV path and now parses quoted CSV fields correctly; the CSV path comes from a CLI argument or `ENRICH_CSV_PATH`.
- Added `package.json` (`npm test`) and a minimal CI workflow, plus `scripts/measure-db-coverage.js` and `scripts/perf-harness.js` (run by the owner against the real database; not run here).

### Notes
- The catalog count "27,000+" is the figure the README and the verification script already agreed on. It has **not** been verified against the real production database (gitignored, not in this repository); run `node scripts/measure-db-coverage.js` against the real database to confirm the true count.

---

## [v1.2.1] — 2026-09-26
### Added
- Official Shopify App Store logos and direct slug resolutions for 20+ top ghost/script apps including GA4, Google Tag Manager, Klaviyo SMS, Stamped.io, Attentive, Meta Pixel, and TikTok Pixel.
- Two-row layout with store info header (Theme, Store URL, MyShopify handle) and sidebar category navigation.
- Verified test suite with 11 automated test suites validating subsumption, alias resolution, and logo coverage.

### Optimized
- Pre-indexed dictionary and Map-based lookups to reduce storefront scan time. *(Previously stated here as "from ~5,500 ms to ~23 ms" — those specific figures were never benchmarked; run `node scripts/perf-harness.js` against the real database to measure the actual scan time.)*
- Cache-first rendering when opening the extension popup on already-audited pages, so a cached audit shows without a fresh scan. *(Previously stated here as "sub-second instant cache-first rendering (<5 ms)" — that specific figure was never benchmarked; it is a target, not a measured result.)*

### Refactored
- Cleaned open-source architecture with human-readable variable names, removing single-letter abbreviations and prompt remnants.

---

## [v1.2.0] — 2026-09-25
### Added
- Open-source public release with MIT License.
- Pre-populated offline database catalog covering 27,000+ Shopify applications with official CDN icons. *(Count standardised to "27,000+" across the repo in the [Unreleased] fixes above. The true count has not been verified against the real production database, which is gitignored and not in this repository — the previous figure here was 24,000+.)*
- Subsumption algorithm preventing component fragmentation (e.g. Zepto Product Personalizer).
- Polaris-inspired design system with strict 100% client-side privacy guarantees. *(That privacy wording was overstated — icon fetches and the `apps.shopify.com` slug lookup do transmit data. Corrected in [Unreleased] above; see `PRIVACY.md`.)*

### Changed
- Restructured project tree into modern `src/` and `assets/` modular architecture.

---

## [v1.1.3] — 2026-03-09
### Added
- Immersive Shopify-only gateway overlay with backdrop blur for non-Shopify domains.
- Precision fingerprint rules for script tags and proxy routes.

---

## [v1.1.2] — 2026-03-09
### Added
- 3-column triage dashboard (Active Apps, Apps w/ Scripts, Residual Ghosts).
- Multi-Signal Verification engine corroborating DOM elements, script handles, and window globals.
- MyShopify domain resolution and active theme detection.

---

## [v1.1.1] — 2026-03-08
### Added
- Initial project release: Shopify App Intelligence Detector.
- Core multi-signal heuristic engine scanning storefront scripts, CDNs, and App Blocks.
- Basic popup interface with clipboard export capabilities.
