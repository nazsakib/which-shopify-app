# Privacy Policy — Which Shopify App

_Last updated: 2026-12-07. This policy covers the **Which Shopify App** Chrome
extension (version 1.3.0). It describes what the extension does with data on
your device and what, if anything, leaves your machine._

## Short version

Detection runs locally in your browser. The extension has **no backend
server of its own, no account, and no analytics**. It does, however, make
network requests to Shopify and to third-party icon hosts when it resolves and
displays app logos, and clicking a store link takes you to the Shopify App
Store. Those requests are described honestly below.

## 1. What is processed locally (never leaves your machine)

When you open the extension on a storefront, the extension inspects the page
you are already viewing, in your own browser tab:

- the page's scripts, stylesheets and DOM (theme app blocks, app embeds,
  Liquid snippet artefacts and container elements);
- the page's performance resource entries (which scripts and assets the page
  loaded);
- page-level JavaScript variables the store itself exposes (for example
  `window.Shopify`, including the theme name and the shop's
  `myshopify.com` domain), read through a small injected bridge script;
- with Chrome DevTools open on that tab, the DevTools network panel forwards
  request URLs to the extension so late-loading app requests can be matched.

This analysis happens in the content script and service worker on your
device. Scan results are stored only in your browser's local extension
storage (`chrome.storage.local`) under keys such as `results_<tabId>` and
`results_<domain>`, so the popup can show a previous audit instantly when you
revisit a store. Nothing in this section is sent to the extension author or
to any server operated for this extension — there is none.

## 2. What leaves your machine, and to whom

### a. App Store page fetches (Shopify)

When the popup needs an app logo that is not already bundled or cached, the
background service worker fetches the app's listing page from
`https://apps.shopify.com/<app-slug>` and reads the listing-image URL from
that page. That request sends the **app slug** (for example `klaviyo`) to
Shopify, together with the network details any web request carries (your IP
address and user-agent string, as seen by Shopify). It does **not** send the
store URL you are auditing or any merchant information. The resolved icon URL
is cached locally (`app_icon_<slug>` in `chrome.storage.local`) so the lookup
is not repeated.

### b. App icon image fetches (Shopify CDN and third-party hosts)

To display an app's logo, the popup loads the logo image from the URL stored
for that app. Depending on the app, that host is one of:

- `cdn.shopify.com` (official Shopify App Store listing images);
- a third-party host used for a small number of apps, including
  `logotyp.us`, `upload.wikimedia.org`, `storage.googleapis.com`,
  `images.postaffiliatepro.com`, `www.global-e.com` and `www.heap.io`.

Each image fetch discloses the image URL — which identifies the app — plus
your IP address and user-agent string to that host. No store URL, merchant
information or browsing history is included in these requests beyond what the
image URL itself conveys.

### c. Links you click

Each app card links to its Shopify App Store page
(`https://apps.shopify.com/<app-slug>`) and the popup footer links to the
project website. These are ordinary navigations that only happen when **you**
click them; the extension does not prefetch them.

### d. What is never sent

The extension does not run analytics, tracking pixels or telemetry, and it
does not sell or share data. Your scan history, the list of stores you visit
and the apps found on them are stored only locally (see §1) and are never
uploaded anywhere by the extension.

## 3. Permissions, and why each is used

- `activeTab` — read the storefront in the tab where you open the extension.
- `storage` — keep scan results and resolved icon URLs locally on your
  device, as described in §1–§2.
- `<all_urls>` (host permission) — run the detector on any storefront you
  visit, since Shopify stores can live on any domain.

The extension does **not** request the `scripting` permission, and it does
not modify pages or inject advertising.

## 4. Retention

- Local scan results and icon cache entries persist in
  `chrome.storage.local` until you clear the extension's storage or
  uninstall the extension. The extension performs no server-side storage,
  so there is nothing to retain or delete on a server.
- Cached icon lookups are kept so repeat visits do not re-request the same
  listing pages.

## 5. Children

The extension is a general-purpose developer/store-owner tool and is not
directed at children. No personal information is knowingly collected from
anyone.

## 6. Changes to this policy

If the extension's data practices change, this file will be updated and the
new version noted at the top. Material changes will also be noted in
`CHANGELOG.md`.

## 7. Contact

Questions about this policy: please open an issue on the project repository
(the extension ships no contact email address — do not send personal
information to any address found in the store listing unless it is published
there by the author).
