// --- Shared aliases module (see contract) ---
// The background is a classic (non-module) MV3 service worker — see
// manifest.json ("service_worker" with no "type": "module") — so the shared
// module is loaded with importScripts. src/data/app-aliases.js is created by
// a parallel worker and sets globalThis.WhichShopifyAppAliases =
// { slugAliases, canonicalAliases }; if it is absent, importScripts throws
// and we fall back to the local KNOWN_SLUG_ALIASES map below.
try {
  importScripts(chrome.runtime.getURL('src/data/app-aliases.js'));
} catch (e) { /* Aliases module not present yet; local fallback applies. */ }

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DETECTION_COMPLETE' || message.type === 'DETECTION_UPDATE') {
    // P7: debounce bursts of detection updates — store + badge only once the
    // updates settle, instead of one storage write + badge update per message.
    queueDetectionUpdate(message.data, sender.tab);
    sendResponse({ success: true, queued: true });
    return false;
  }

  if (message.type === 'GET_APP_ICON') {
    handleGetAppIcon(message.slug, message.name).then(icon => {
      sendResponse({ success: true, icon });
    }).catch(err => {
      sendResponse({ success: false, error: err.toString() });
    });
    return true;
  }

  // S2: wipe all stored scan results and cached icons.
  if (message.type === 'CLEAR_HISTORY') {
    clearHistory().then(() => {
      sendResponse({ ok: true });
    }).catch(err => {
      sendResponse({ ok: false, error: err.toString() });
    });
    return true;
  }

  sendResponse({ success: false });
  return false;
});

// --- P7: trailing debounce for detection updates (per tab). ---
const DETECTION_DEBOUNCE_MS = 500;
const pendingDetectionUpdates = new Map(); // tabId -> { timer, data, tab }

function queueDetectionUpdate(data, tab) {
  if (!tab || !tab.id) return;
  const existing = pendingDetectionUpdates.get(tab.id);
  if (existing && existing.timer) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    pendingDetectionUpdates.delete(tab.id);
    handleDetectionUpdate(data, tab).catch(() => {});
  }, DETECTION_DEBOUNCE_MS);
  pendingDetectionUpdates.set(tab.id, { timer, data, tab });
}

async function handleDetectionUpdate(data, tab) {
  if (!tab || !tab.url) return;

  const domain = new URL(tab.url).hostname;
  const storageKey = `results_${tab.id}`;
  const domainKey = `results_${domain}`;

  // Compute differential between previous and current storefront scans
  const previousScanData = await chrome.storage.local.get([domainKey]);
  const previousActiveApps = previousScanData[domainKey]?.results?.active || [];
  const currentActiveApps = data.results?.active || [];

  const addedApps = currentActiveApps.filter(currentApp =>
    !previousActiveApps.some(previousApp => previousApp.name === currentApp.name)
  );
  const removedApps = previousActiveApps.filter(previousApp =>
    !currentActiveApps.some(currentApp => currentApp.name === previousApp.name)
  );

  const resultsToStore = {
    results: data.results,
    storeInfo: data.storeInfo,
    timestamp: data.timestamp,
    // S2: millisecond epoch used for the 30-day TTL and oldest-first eviction.
    storedAt: Date.now(),
    changes: { added: addedApps, removed: removedApps }
  };

  await chrome.storage.local.set({
    [storageKey]: resultsToStore,
    [domainKey]: resultsToStore
  });

  // S2: opportunistically prune expired / over-cap records on every store.
  pruneStoredResults().catch(() => {});

  // B7: badge shows confirmed ACTIVE apps only — never scripts or ghosts —
  // and no badge at all when the page is not a Shopify storefront.
  if (data.results && data.results.isShopify === false) {
    updateBadge(tab, 0);
    return;
  }
  const activeCount = Array.isArray(data.results?.active) ? data.results.active.length : 0;
  updateBadge(tab, activeCount);
}

function safeBadgeCall(promise) {
  if (promise && typeof promise.catch === 'function') promise.catch(() => {});
}

async function updateBadge(tab, count) {
  if (!tab || !tab.id) return;
  // Settings contract: chrome.storage.local key 'wsa_settings' =
  // { badgeEnabled, fetchIcons }; badge defaults to enabled when unset.
  try {
    const { wsa_settings } = await chrome.storage.local.get('wsa_settings');
    if (wsa_settings && wsa_settings.badgeEnabled === false) {
      safeBadgeCall(chrome.action.setBadgeText({ text: '', tabId: tab.id }));
      return;
    }
  } catch (e) {}
  safeBadgeCall(chrome.action.setBadgeText({ text: count > 0 ? count.toString() : '', tabId: tab.id }));
  safeBadgeCall(chrome.action.setBadgeBackgroundColor({ color: '#15C15D', tabId: tab.id }));
}

// Auto-scan storefront on page load completion
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url && !tab.url.startsWith('chrome://')) {
    chrome.tabs.sendMessage(tabId, { type: 'SCAN_REQUEST' }).catch(() => {});
  }
});

// --- S2: storage TTL (30 days), per-domain cap (100), history wipe. ---
const RESULTS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_STORED_DOMAINS = 100;

async function pruneStoredResults() {
  const all = await chrome.storage.local.get(null);
  const now = Date.now();
  const toRemove = [];
  const domainEntries = [];
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith('results_')) continue;
    const storedAt = value && typeof value.storedAt === 'number' ? value.storedAt : null;
    if (storedAt !== null && now - storedAt > RESULTS_TTL_MS) {
      toRemove.push(key);
      continue;
    }
    // Tab keys are results_<numeric tab id>; everything else is a domain key.
    if (!/^results_\d+$/.test(key)) {
      domainEntries.push({ key, storedAt: storedAt ?? 0 });
    }
  }
  if (domainEntries.length > MAX_STORED_DOMAINS) {
    domainEntries.sort((a, b) => a.storedAt - b.storedAt);
    for (const entry of domainEntries.slice(0, domainEntries.length - MAX_STORED_DOMAINS)) {
      toRemove.push(entry.key);
    }
  }
  if (toRemove.length > 0) await chrome.storage.local.remove(toRemove);
}

async function clearHistory() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter(k => k.startsWith('results_') || k.startsWith('app_icon_'));
  if (keys.length > 0) await chrome.storage.local.remove(keys);
}

// S2: prune on startup / install as well as on every store.
chrome.runtime.onStartup.addListener(() => { pruneStoredResults().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { pruneStoredResults().catch(() => {}); });

const KNOWN_SLUG_ALIASES = {
  'boostly': 'boostlycart-cart-drawer-upsell',
  'boostlycart': 'boostlycart-cart-drawer-upsell',
  'cart-drawer-cart-upsell': 'boostlycart-cart-drawer-upsell',
  'cartdrawercartupsell': 'boostlycart-cart-drawer-upsell',
  'infinseo-seo-image-optimizer': 'infinseo',
  'infinseoseoimageoptimizer': 'infinseo',
  'popman': 'popman-popups-social',
  'popmanpopupssocial': 'popman-popups-social',
  'pplr': 'product-personalizer',
  'zepto': 'product-personalizer',
  'zepto-product-personalizer': 'product-personalizer',
  'sign-customizer': 'neon-sign-customizer',
  'lucky-orange': 'lucky-orange',
  'luckyorange': 'lucky-orange',
  'mailchimp': 'mailchimp',
  'perimeterx': 'perimeterx',
  'pinterest-pixel': 'pinterest',
  'pinterestpixel': 'pinterest',
  'pinterest': 'pinterest',
  'post-affiliate-pro': 'post-affiliate-pro',
  'postaffiliatepro': 'post-affiliate-pro',
  'reviews.io': 'reviews-co-uk-product-and-merchant-review-collection',
  'reviews-io': 'reviews-co-uk-product-and-merchant-review-collection',
  'reviewsio': 'reviews-co-uk-product-and-merchant-review-collection',
  'segment': 'segment-com-by-littledata',
  'sendinblue': 'sendinblue-tools',
  'snapchat-pixel': 'snapchat-ads',
  'snapchatpixel': 'snapchat-ads',
  'snapchat': 'snapchat-ads',
  'global-e': 'global-e',
  'globale': 'global-e',
  'google-optimize': 'google-optimize',
  'googleoptimize': 'google-optimize',
  'optimize': 'google-optimize',
  'heap': 'heap',
  'loyaltylion': 'loyaltylion',
  'loyalty-lion': 'loyaltylion',
  'meta-pixel': 'facebook',
  'metapixel': 'facebook',
  'meta': 'facebook',
  'tiktok-pixel': 'tiktok',
  'tiktokpixel': 'tiktok',
  'attentive': 'attentive',
  'attn': 'attentive',
  'attn-tag': 'attentive',
  'attntag': 'attentive',
  'ga4': 'google-analytics-4-ga4',
  'google-analytics-4': 'google-analytics-4-ga4',
  'google-analytics': 'google-analytics-4-ga4',
  'googleanalytics': 'google-analytics-4-ga4',
  'google-tag-manager': 'google-tag-manager-installer',
  'googletagmanager': 'google-tag-manager-installer',
  'gtm': 'google-tag-manager-installer',
  'klaviyo-sms': 'klaviyo-email-marketing',
  'klaviyosms': 'klaviyo-email-marketing',
  'stamped': 'product-reviews-addon',
  'stamped.io': 'product-reviews-addon',
  'stamped-io': 'product-reviews-addon',
  'stampedio': 'product-reviews-addon',
  'crisp': 'crisp',
  'crisp-chat': 'crisp',
  'crispchat': 'crisp',
  'mouseflow': 'mouseflow',
  'hubspot': 'hubspot-2',
  'hubspot-crm': 'hubspot-2',
  'smartlook': 'smartlook',
  'reconvert': 'reconvert-upsell-cross-sell'
};

const STATIC_APP_ICONS = {
  'reconvert': 'https://cdn.shopify.com/app-store/listing_images/66d9956edf807b697e7f539e5e9bbaf3/icon/CPzHv72IuZQDEAE=.png',
  'reconvert-upsell-cross-sell': 'https://cdn.shopify.com/app-store/listing_images/66d9956edf807b697e7f539e5e9bbaf3/icon/CPzHv72IuZQDEAE=.png',
  'smartlook': 'https://logotyp.us/file/smartlook.svg',
  'crisp': 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Logo_de_Crisp.svg',
  'crisp-chat': 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Logo_de_Crisp.svg',
  'crispchat': 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Logo_de_Crisp.svg',
  'mouseflow': 'https://cdn.shopify.com/app-store/listing_images/9aab2c8d9be0639868dc3142c4e0b8fa/icon/CM3iruCArfkCEAE=.png',
  'hubspot': 'https://cdn.shopify.com/app-store/listing_images/e4d465ef040f358f41065cc71e218071/icon/CK3a0u3Ntv8CEAE=.png',
  'hubspot-2': 'https://cdn.shopify.com/app-store/listing_images/e4d465ef040f358f41065cc71e218071/icon/CK3a0u3Ntv8CEAE=.png',
  'perimeterx': 'https://storage.googleapis.com/perimeterx-logos/primary_logo_red_cropped.png',
  'post-affiliate-pro': 'https://images.postaffiliatepro.com/images/logo.svg',
  'postaffiliatepro': 'https://images.postaffiliatepro.com/images/logo.svg',
  'global-e': 'https://www.global-e.com/wp-content/uploads/2018/06/cropped-globale-favicon-192x192.png',
  'globale': 'https://www.global-e.com/wp-content/uploads/2018/06/cropped-globale-favicon-192x192.png',
  'google-optimize': 'https://upload.wikimedia.org/wikipedia/commons/b/b3/Google_Marketing_Platform_logo.svg',
  'googleoptimize': 'https://upload.wikimedia.org/wikipedia/commons/b/b3/Google_Marketing_Platform_logo.svg',
  'optimize': 'https://upload.wikimedia.org/wikipedia/commons/b/b3/Google_Marketing_Platform_logo.svg',
  'heap': 'https://www.heap.io/favicon/apple-touch-icon.png',
  'ga4': 'https://upload.wikimedia.org/wikipedia/commons/7/77/GAnalytics.svg',
  'google-analytics-4-ga4': 'https://upload.wikimedia.org/wikipedia/commons/7/77/GAnalytics.svg'
};

// S1: icon-source preference. Official Shopify CDN icons (cdn.shopify.com,
// served for App Store listings) are preferred: they are stable and served
// for this purpose. Third-party hotlinks (logotyp.us, Wikimedia,
// postaffiliatepro, heap.io, global-e.com, storage.googleapis.com) are a
// last resort only — the host can break, rate-limit or replace the image at
// any time, and hotlinking may breach their terms. Resolver order:
// (1) pre-populated static Shopify CDN icon, (2) storage cache (normally a
// Shopify CDN URL from a previous App Store scrape), (3) pre-populated
// static third-party icon, (4) App Store scrape as a last resort.
const SHOPIFY_CDN_HOST = 'cdn.shopify.com';

function isShopifyCdnIcon(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    return new URL(url).hostname === SHOPIFY_CDN_HOST;
  } catch (e) {
    return url.includes(SHOPIFY_CDN_HOST);
  }
}

// Dynamic On-Demand App Icon Resolver & Storage Cache
async function handleGetAppIcon(slug, name) {
  if (!slug && !name) return null;
  const rawTarget = (slug || name).toLowerCase().trim().replace(/[^a-z0-9_-]/g, '');
  if (!rawTarget) return null;
  // Shared aliases module when present, else the local fallback map above.
  const slugAliases = (globalThis.WhichShopifyAppAliases && globalThis.WhichShopifyAppAliases.slugAliases) || KNOWN_SLUG_ALIASES;
  const target = slugAliases[rawTarget] || rawTarget;

  // 1. Static Shopify CDN icon (pre-populated, official) — first.
  // (Verified: the original code already checked the static map first; the
  // S1 change is that a Shopify CDN entry now wins over the storage cache
  // and over third-party static entries, which used to be returned first.)
  const staticIcon = STATIC_APP_ICONS[target] || STATIC_APP_ICONS[rawTarget] || null;
  if (staticIcon && isShopifyCdnIcon(staticIcon)) {
    return staticIcon;
  }

  const cacheKey = `app_icon_${target}`;

  // 2. Check Chrome Storage local cache (usually a Shopify CDN URL from a
  // previous App Store scrape).
  try {
    const cached = await chrome.storage.local.get([cacheKey]);
    if (cached && cached[cacheKey]) {
      return cached[cacheKey];
    }
  } catch (e) {}

  // 3. Static third-party hotlink — only when no Shopify CDN icon exists.
  if (staticIcon) {
    return staticIcon;
  }

  // 4. Fetch from Shopify App Store listing — LAST resort.
  // C6: 5s timeout via AbortController, and no User-Agent header: Chrome
  // (and the fetch spec) forbids setting User-Agent, so it is silently
  // dropped — sending it only misleads readers of this code.
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://apps.shopify.com/${encodeURIComponent(target)}`, {
        signal: controller.signal
      });
      if (!res.ok) return null;
      const html = await res.text();
      const match = html.match(/data-icon-url="([^"]+)"/) || html.match(/data-app-card-icon-url-value="([^"]+)"/);
      if (match && match[1]) {
        const iconUrl = match[1];
        await chrome.storage.local.set({ [cacheKey]: iconUrl });
        return iconUrl;
      }
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (e) {}

  return null;
}
