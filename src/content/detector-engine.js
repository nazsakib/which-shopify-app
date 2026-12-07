const GENERIC_BLOCK_NAMES = new Set([
  'assets', 'scripts', 'files', 'shop', 'storefront', 'perf', 'monorail',
  'site-declaration', 'shopify-pay', 'shopify-cloud', 'app-bridge', 'jquery',
  'analytics', 'vitals', 'embed-common', 'embed_common', 'embedcommon',
  'common', 'core', 'runtime', 'main', 'bundle', 'loader', 'vendor', 'vendors',
  'app-block', 'app-embed', 'helper', 'helpers', 'theme-extension', 'theme-app-extension',
  'theme-app-embed', 'chunk', 'chunks', 'snippet', 'snippets', 'client', 'init',
  'widget', 'widgets', 'tracking', 'tracker', 'utils', 'util', 'block', 'blocks',
  'embed', 'common-script', 'common-scripts', 'embed-script', 'section', 'sections'
]);

// Canonical-name aliases live in src/data/app-aliases.js (single source of
// truth, review fix T6). Read them via getCanonicalAliases() below; the
// FALLBACK table exists only so this file still works standalone (e.g. in
// tests) when app-aliases.js was not loaded first. It mirrors the merged
// table, not a separate authority — edit app-aliases.js, not this.
const FALLBACK_CANONICAL_ALIASES = {
  'pplr': 'Zepto Product Personalizer',
  'pplr-common': 'Zepto Product Personalizer',
  'pplrcommon': 'Zepto Product Personalizer',
  'zepto': 'Zepto Product Personalizer',
  'zeptoapps': 'Zepto Product Personalizer',
  'zepto-common': 'Zepto Product Personalizer',
  'zepto_common': 'Zepto Product Personalizer',
  'zeptocommon': 'Zepto Product Personalizer',
  'zepto-product-personalizer': 'Zepto Product Personalizer',
  'zeptoproductpersonalizer': 'Zepto Product Personalizer',
  'product-personalizer': 'Zepto Product Personalizer',
  'productpersonalizer': 'Zepto Product Personalizer',
  'cart-drawer-cart-upsell': 'Boostly',
  'cartdrawercartupsell': 'Boostly',
  'boostly': 'Boostly',
  'boostlycart': 'Boostly',
  'boostlycart-cart-drawer-upsell': 'Boostly',
  'boostlycartcartdrawerupsell': 'Boostly',
  'tinyseo': 'Tiny: SEO Image Optimizer',
  'infinseo': 'InfinSEO',
  'infinseo-seo-image-optimizer': 'InfinSEO',
  'infinseoseoimageoptimizer': 'InfinSEO',
  'avada': 'Avada',
  'popman': 'Popman',
  'popman-popups-social': 'Popman',
  'popmanpopupssocial': 'Popman',
  'blockify-fraud-filter': 'Blockify Fraud Filter',
  'seoant': 'SEO Ant',
  'sign-customizer': 'Neon Sign Customizer',
  'signcustomizer': 'Neon Sign Customizer',
  'neon-sign-customizer': 'Neon Sign Customizer',
  'neonsigncustomizer': 'Neon Sign Customizer',
  'attentive': 'Attentive',
  'attn': 'Attentive',
  'attn-tag': 'Attentive',
  'attntag': 'Attentive'
};

function getCanonicalAliases() {
  if (typeof globalThis !== 'undefined' && globalThis.WhichShopifyAppAliases &&
      globalThis.WhichShopifyAppAliases.canonicalAliases) {
    return globalThis.WhichShopifyAppAliases.canonicalAliases;
  }
  return FALLBACK_CANONICAL_ALIASES;
}

// Generic tracking/payment globals (review fix A2). These are platform-wide
// utilities, not Shopify-app installs: a generic global as the SOLE signal
// must never assert an install, and a generic global never counts as a
// corroborating detection method (see recordDetection() / getResults()).
// An app is only recorded from such a global as a weak, non-corroborating
// hint; it needs >= 2 non-generic methods to reach Active (fix B5).
const GENERIC_GLOBALS = new Set([
  'gtag', 'fbq', '_fbq', 'stripe', 'paypal', 'klarna', 'affirm', 'afterpay',
  'sezzle', 'quadpay', 'zip', 'google_tag_manager', 'gtm', 'datalayer',
  'analytics', 'segment', 'mixpanel', 'amplitude', 'heap', 'hotjar', 'hj',
  'clarity', 'optimizely', 'optimize', 'vwo', 'ga', 'mc', 'snap_pixel',
  'ttq', 'twq', 'pintrk', 'lintrk', 'hubspot', '_hsq', 'braintree'
]);

// App-database record shape (for reference; the real database is
// src/data/apps-database.json, ~27k apps). Each app record may carry:
//   name, slug, icon, category, domains, scripts, cdn_fingerprints, dom,
//   globals, proxy_paths, webhook_patterns, confidence
// and, since review fix A3, the optional boolean:
//   is_background_only — true when the app is pure-background (a tag
//   manager / tracking pixel that never renders storefront UI), even if
//   its category label is not 'Tag Management' / 'Pixels & Tracking'.
//   Default false. NOTE: the real database still needs this field
//   populated per app; until then the category check in getResults()
//   remains as a fallback.


const GENERIC_PLATFORM_DOMAINS = new Set([
  'shopify.com', 'myshopify.com', 'shopifycdn.net', 'shopifycloud.com', 'shopifysvc.com'
]);

// Maximum inline-script size scanned by scanInlineScripts() (fix P4).
const MAX_INLINE_SCRIPT_LENGTH = 500 * 1024;


class DetectorEngine {
  constructor() {
    this.detectedApps = new Map();
    this.confidenceWeights = {
      network: 0.95, cdn: 0.90, proxy: 0.85, script: 0.75,
      mutation: 0.80, webhook: 0.75, global: 0.65, dom: 0.65, appbridge: 0.70
    };
    this.detectionThreshold = 0.5; 
    this.isScanning = false;
    this.apps = [];
    this.globalsChecked = false;
    this.themeInfo = { name: 'Unknown' };
    this.shopDomain = '';
    this.isShopify = false;
    this.scriptWeight = 0;
    this.pendingComponents = [];
    // Review fix TOP2: callback invoked with fresh getResults() when the
    // mutation observer records a NEW app after the initial scan resolved.
    // Set by the content script (content.js); this engine never sends
    // messages itself. Contract: onLateDetection(results) — results is the
    // object returned by getResults() at that moment.
    this.onLateDetection = null;
    // Review fix A8: false until the mutation observation window has ended
    // (MutationDetector.stop()). DOM-only hits stay "unconfirmed" until then.
    this.mutationWindowEnded = false;
    this.hasScanned = false;
  }

  async init(appsData) {
    this.apps = Array.isArray(appsData) ? appsData : [];
    this.buildIndexes();
    this.fingerprintEngine = new FingerprintEngine(this.apps);
    this.mutationDetector = new MutationDetector(this.apps);
    // Instant initial check
    this.isShopify = this.detectIfShopify();
  }

  buildIndexes() {
    this.appsWithDomains = [];
    this.appsWithGlobals = [];
    this.appsWithDom = [];
    this.appsWithProxy = [];
    this.appsWithWebhooks = [];
    this.scriptIndex = new Map();
    // Review fix P8: O(1) Map indexes for slugs / normalised names /
    // normalised domains, used by findAppInDatabase() instead of up to
    // 5 linear scans over ~27k apps per handle. First app wins on collision.
    this.slugIndex = new Map();
    this.nameIndex = new Map();
    this.domainNormIndex = new Map();
    // Review fix P4: global -> apps index, used by scanInlineScripts()
    // instead of scanning every app's globals against every script.
    this.globalIndex = new Map();

    const apps = this.apps || [];
    for (let i = 0; i < apps.length; i++) {
      const app = apps[i];
      if (!app) continue;

      if (app.slug && typeof app.slug === 'string') {
        const slugLower = app.slug.toLowerCase();
        if (!this.slugIndex.has(slugLower)) this.slugIndex.set(slugLower, app);
      }
      if (app.name && typeof app.name === 'string') {
        const normName = app.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normName && !this.nameIndex.has(normName)) this.nameIndex.set(normName, app);
      }
      if (Array.isArray(app.domains)) {
        for (const domain of app.domains) {
          if (!domain) continue;
          const normDomain = String(domain).toLowerCase().replace(/[^a-z0-9]/g, '');
          if (normDomain && !this.domainNormIndex.has(normDomain)) this.domainNormIndex.set(normDomain, app);
        }
      }
      if (Array.isArray(app.globals)) {
        for (const globalName of app.globals) {
          if (!globalName) continue;
          if (!this.globalIndex.has(globalName)) this.globalIndex.set(globalName, []);
          this.globalIndex.get(globalName).push(app);
        }
      }

      if (Array.isArray(app.domains) && app.domains.length > 0) {
        this.appsWithDomains.push(app);
      }
      if (Array.isArray(app.globals) && app.globals.length > 0) {
        this.appsWithGlobals.push(app);
      }
      if (Array.isArray(app.dom) && app.dom.length > 0) {
        this.appsWithDom.push(app);
      }
      if (Array.isArray(app.proxy_paths) && app.proxy_paths.length > 0) {
        this.appsWithProxy.push(app);
      }
      if (Array.isArray(app.webhook_patterns) && app.webhook_patterns.length > 0) {
        this.appsWithWebhooks.push(app);
      }
      if (Array.isArray(app.scripts)) {
        for (let j = 0; j < app.scripts.length; j++) {
          const scriptPattern = app.scripts[j];
          if (scriptPattern) {
            const scriptPatternLower = scriptPattern.toLowerCase();
            if (!this.scriptIndex.has(scriptPatternLower)) {
              this.scriptIndex.set(scriptPatternLower, []);
            }
            this.scriptIndex.get(scriptPatternLower).push(app);
          }
        }
      }
    }
  }

  reset() {
    this.detectedApps.clear();
    this.pendingComponents = [];
    this.isScanning = false;
    this.hasScanned = false;
    this.globalsChecked = false;
    this.isShopify = false;
    this.mutationWindowEnded = false;
  }

  // Review fix P6: startFullScan(options) accepts { isShopify } — the
  // caller (content.js) passes the isShopify flag it derived. When the
  // caller says the page is not Shopify (options.isShopify === false) the
  // mutation observer is NEVER started; the non-Shopify early return below
  // runs instead. When options.isShopify is omitted, detectIfShopify()
  // decides, as before. The observer disconnects at the end of its
  // observation window: MutationDetector schedules stop() after
  // maxWaitTime (~10s) and stop() disconnects it (see mutation-detector.js).
  async startFullScan(options = {}) {
    // 1. Instant check (caller flag wins when explicitly false)
    this.isShopify = options.isShopify === false ? false : this.detectIfShopify();
    if (options.isShopify === true) this.isShopify = true;
    if (this.isScanning) return this.getResults();

    this.detectedApps.clear();
    this.mutationWindowEnded = false;
    if (this.latestGlobalsList && this.latestGlobalsList.length > 0) {
      this.handleGlobals(this.latestGlobalsList, this.latestShopifyObject);
    }
    if (!this.isShopify) {
      // No mutation observation window runs on non-Shopify pages, so
      // there is nothing for DOM-only hits to wait for (fix A8).
      // Review fix P2: the expensive scans are skipped entirely on
      // non-Shopify pages — content.js gates on a cheap sniff before
      // calling startFullScan at all, so this branch only re-processes
      // any globals already harvested (above) and returns.
      this.mutationWindowEnded = true;
      const results = this.getResults();
      results.isShopify = this.isShopify;
      return results;
    }

    this.isScanning = true;
    this.scanAppBlocks();
    this.scanScripts();
    this.scanInlineScripts();
    this.scanDOM();
    this.scanCDNFingerprints();
    // Review fix A10: performance-resource-entries check, wired into the
    // scan flow so late-loaded scripts are caught without DevTools open.
    this.scanPerformanceResources();
    this.calculateScriptWeight();
    this.detectTheme();

    return new Promise((resolve) => {
      try {
        this.mutationDetector.start((detection) => {
          if (detection && detection.appName) {
            // Review fix TOP2: only a NEW app (not already in results)
            // recorded AFTER the initial scan resolved triggers the
            // late-detection hook; detections during the initial scan are
            // already included in the resolved results.
            const isNewApp = !this.detectedApps.has(detection.appName);
            this.recordDetection(detection.appName, 'mutation', this.confidenceWeights.mutation, detection.data || {});
            if (isNewApp && this.hasScanned && typeof this.onLateDetection === 'function') {
              try { this.onLateDetection(this.getResults()); } catch (e) {}
            }
          }
        }, () => {
          this.mutationWindowEnded = true;
          this.isScanning = false;
          this.hasScanned = true;
          resolve(this.getResults());
        });

        setTimeout(() => {
          // Fallback so the initial scan still resolves promptly; this
          // does NOT end the mutation observation window — the observer
          // keeps running until MutationDetector.stop() disconnects it
          // at maxWaitTime, and late detections still fire onLateDetection.
          this.isScanning = false;
          this.hasScanned = true;
          resolve(this.getResults());
        }, 450);
      } catch (err) {
        this.mutationWindowEnded = true;
        this.isScanning = false;
        this.hasScanned = true;
        resolve(this.getResults());
      }
    });
  }

  // Review fix A10: catch late-loaded scripts via performance resource
  // entries (works without DevTools open). The DevTools network listener
  // in devtools.js is only a supplementary source — it fires solely while
  // DevTools is open — so network detection must not depend on it.
  scanPerformanceResources() {
    try {
      if (!this.isShopify || typeof performance === 'undefined' ||
          typeof performance.getEntriesByType !== 'function') return;
      const resources = performance.getEntriesByType('resource') || [];
      for (const entry of resources) {
        if (!entry || !entry.name) continue;
        const isScript = entry.initiatorType === 'script' ||
          String(entry.name).split('?')[0].split('#')[0].endsWith('.js');
        if (isScript) this.checkNetwork(entry.name);
      }
    } catch (e) {}
  }

  detectIfShopify() {
    try {
      // 1. Check for global identifiers
      if (this.shopDomain || (window.Shopify && window.Shopify.shop)) return true;

      // 2. Check for Shopify-specific scripts/CDNs
      const scripts = document.querySelectorAll('script[src]');
      for (const script of scripts) {
        const src = script.src.toLowerCase();
        if (src.includes('cdn.shopify.com') || 
            src.includes('cdn.shopifycdn.net') || 
            src.includes('shopifycloud') || 
            src.includes('shopifysvc.com')) return true;
      }

      // 3. Check for specific Shopify DOM markers
      if (document.querySelector('[data-shopify-section-id]') || 
          document.querySelector('link[href*="cdn.shopify.com"]') ||
          document.querySelector('script[id="shopify-features"]') ||
          document.querySelector('form[action*="/cart/add"]')) return true;

      // 4. Check for Shopify cookies
      if (document.cookie.includes('_shopify_y') || document.cookie.includes('_shopify_s')) return true;

      return false;
    } catch (e) {
      return false;
    }
  }

  // Normalise a handle WITHOUT stripping digits (fix B10): names with
  // numbers (e.g. '360', '4k') must survive. Digit-stripping is only a
  // last-resort fallback, applied in resolveCanonicalName() /
  // findAppInDatabase() after the digit-preserving lookups fail.
  _cleanHandlePreserveDigits(handle) {
    if (!handle) return '';
    return String(handle).toLowerCase().replace(/-app$/, '').replace(/[^a-z0-9-_]/g, '').replace(/[-_]+$/, '').trim();
  }

  resolveCanonicalName(handle) {
    if (!handle) return '';
    const aliases = getCanonicalAliases();
    const cleanHandle = this._cleanHandlePreserveDigits(handle);
    const searchHandle = cleanHandle.replace(/[-_.]/g, '');
    // Digit-preserving lookups first.
    if (aliases[cleanHandle] || aliases[searchHandle]) {
      return aliases[cleanHandle] || aliases[searchHandle];
    }
    // Last resort only: strip digits and retry (e.g. a handle with a
    // trailing version/instance number that is not part of the real name).
    const digitsStripped = cleanHandle.replace(/[0-9]/g, '');
    const digitsStrippedSearch = digitsStripped.replace(/[-_.]/g, '');
    return aliases[digitsStripped] || aliases[digitsStrippedSearch] || '';
  }

  // Single-clean-handle lookup, using the Map indexes built in
  // buildIndexes() (fix P8) instead of linear scans over ~27k apps.
  _findAppWithClean(clean) {
    if (!clean || clean.length < 3) return null;
    const norm = clean.replace(/[-_.]/g, '');

    // 1. Exact slug match (O(1))
    const foundBySlug = this.slugIndex ? this.slugIndex.get(clean) : undefined;
    if (foundBySlug) return foundBySlug;

    // 2. Exact normalized name match (O(1))
    const foundByNorm = this.nameIndex ? this.nameIndex.get(norm) : undefined;
    if (foundByNorm) return foundByNorm;

    // 3. Domain match (O(1))
    const foundByDomain = this.domainNormIndex ? this.domainNormIndex.get(norm) : undefined;
    if (foundByDomain) return foundByDomain;

    // 4. Prefix match if separated by hyphen (e.g. "pagefly-section")
    if (clean.includes('-')) {
      const prefix = clean.split('-')[0];
      if (prefix.length >= 4 && this.slugIndex) {
        const foundByPrefix = this.slugIndex.get(prefix);
        if (foundByPrefix) return foundByPrefix;
      }
    }

    // 5. Suffix match if separated by hyphen (e.g. "sign-customizer"
    // matching "neon-sign-customizer"). This is the one remaining scan,
    // over slug keys only, and only runs after the O(1) lookups miss.
    if (clean.includes('-') && clean.length >= 6 && this.slugIndex) {
      for (const [slug, app] of this.slugIndex) {
        if (slug.endsWith('-' + clean)) return app;
      }
    }

    return null;
  }

  findAppInDatabase(handle) {
    if (!handle || typeof handle !== 'string') return null;
    // Digit-preserving lookups first (fix B10).
    const clean = this._cleanHandlePreserveDigits(handle);
    if (clean.length < 3) return null;
    const found = this._findAppWithClean(clean);
    if (found) return found;
    // Last resort only: strip digits and retry.
    const digitsStripped = clean.replace(/[0-9]/g, '').replace(/[-_]+$/, '').trim();
    if (digitsStripped && digitsStripped !== clean && digitsStripped.length >= 3) {
      return this._findAppWithClean(digitsStripped);
    }
    return null;
  }

  isGeneratedHash(str) {
    if (!str || typeof str !== 'string') return true;
    const clean = str.toLowerCase().replace(/[^a-z]/g, '');
    if (clean.length < 3) return false;
    // 5+ consecutive consonants (e.g. "atdhxcmyotfusdhc", "atkzjzsynvozhvwu", "bbkavz")
    if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(clean)) return true;
    // Length >= 8 with no vowels
    if (clean.length >= 8 && !/[aeiouy]/.test(clean)) return true;
    // Extremely low vowel ratio on long random hashes (length >= 12 and vowel ratio < 0.2)
    if (clean.length >= 12) {
      const vowels = (clean.match(/[aeiouy]/g) || []).length;
      if (vowels / clean.length < 0.2) return true;
    }
    return false;
  }

  isGibberish(str) {
    return this.isGeneratedHash(str);
  }

  isThemeOrPlatformAsset(url = '', name = '') {
    // Theme App Extensions are 3rd-party apps, NEVER theme or platform assets
    if (url && typeof url === 'string' && url.includes('cdn.shopify.com/extensions/')) {
      return false;
    }

    const str = ((url || '') + ' ' + (name || '')).toLowerCase();
    
    // Shopify theme assets directory (standard & modern CDN paths)
    if ((str.includes('/s/files/') || str.includes('/cdn/shop/t/')) && str.includes('/assets/')) return true;
    if (str.includes('/assets/base.') || str.includes('/assets/global.') || str.includes('/assets/cart.')) return true;
    if (str.includes('/assets/constants.') || str.includes('/assets/theme.')) return true;

    // Shopify core internal platform scripts
    if (str.includes('shopify-perf-kit') ||
        str.includes('shop_events_listener') ||
        str.includes('origin_trials') ||
        str.includes('load_feature') ||
        str.includes('webmcp') ||
        str.includes('remote_product_tracking') ||
        str.includes('portable-wallets') ||
        str.includes('accelerated-checkout') ||
        str.includes('shopifycloud') ||
        str.includes('storefront') ||
        str.includes('shop-js') ||
        str.includes('loader.init-shop-cart-sync')) {
      return true;
    }

    const filename = this.extractComponentName(url || name).toLowerCase();
    const coreFilenames = new Set([
      'base.css', 'global.js', 'constants.js', 'cart.js', 'pubsub.js', 'scripts.js',
      'search-form.js', 'details-disclosure.js', 'details-modal.js', 'cart-notification.js',
      'cart-drawer.js', 'product-info.js', 'product-form.js', 'pickup-availability.js',
      'product-modal.js', 'media-gallery.js', 'selling-plans.js', 'predictive-search.js',
      'localization-form.js', 'theme.js', 'theme.css', 'storefront.js', 'storefront',
      'shopify-pay.js', 'shop.js', 'shop'
    ]);

    if (coreFilenames.has(filename)) return true;
    if (filename.startsWith('component-') || filename.startsWith('section-')) return true;

    return false;
  }

  extractComponentName(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const cleanUrl = url.split('?')[0].split('#')[0];
      const parts = cleanUrl.split('/').filter(Boolean);
      if (parts.length === 0) return '';
      const filename = parts[parts.length - 1];
      if (filename.endsWith('.js') || filename.endsWith('.css')) {
        return filename;
      }
      return parts[parts.length - 1] || '';
    } catch (e) {
      return '';
    }
  }

  extractExtensionId(url) {
    if (!url || typeof url !== 'string') return '';
    const match = url.match(/\/extensions\/([a-z0-9-]+)\//i);
    return match ? match[1] : '';
  }

  extractAppFromOS2Block(str) {
    if (!str || typeof str !== 'string') return;
    const clean = str.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const tokens = clean.split(/[_-]+/).filter(Boolean);
    if (tokens.length === 0) return;

    let matchedApp = '';
    let matchedTokensCount = 0;

    for (let len = Math.min(tokens.length, 5); len >= 1; len--) {
      const candidateHyphen = tokens.slice(0, len).join('-');
      const candidateNorm = tokens.slice(0, len).join('');
      
      const can = this.resolveCanonicalName(candidateHyphen) || this.resolveCanonicalName(candidateNorm);
      if (can) {
        matchedApp = can;
        matchedTokensCount = len;
        break;
      }

      const dbApp = this.findAppInDatabase(candidateHyphen) || this.findAppInDatabase(candidateNorm);
      if (dbApp) {
        matchedApp = dbApp.name;
        matchedTokensCount = len;
        break;
      }
    }

    if (matchedApp) {
      this.recordDetection(matchedApp, 'App Block', 0.95);
      if (tokens.length > matchedTokensCount) {
        const remaining = tokens.slice(matchedTokensCount).filter(token => token.length > 2 && !this.isGeneratedHash(token)).join('-');
        if (remaining && !GENERIC_BLOCK_NAMES.has(remaining) && !this.isThemeOrPlatformAsset('', remaining)) {
          const app = this.detectedApps.get(matchedApp);
          if (app) {
            if (!app.components) app.components = new Set();
            app.components.add(remaining);
          }
        }
      }
      this.runSubsumptionPass();
    }
  }

  attachPendingComponent(pending) {
    if (!pending) return false;
    if (this.isThemeOrPlatformAsset(pending.url, pending.handle)) return false;

    const urlLower = (pending.url || '').toLowerCase();
    const pendingExtId = this.extractExtensionId(pending.url);
    const normHandle = (pending.handle || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    for (const [appName, app] of this.detectedApps) {
      const normApp = appName.toLowerCase().replace(/[^a-z0-9]/g, '');

      let matches = false;
      if (pendingExtId && app.extensionIds && app.extensionIds.has(pendingExtId)) {
        matches = true;
      } else if (pending.parentHandle) {
        const canParent = this.resolveCanonicalName(pending.parentHandle);
        if (canParent === appName || appName.toLowerCase().includes(pending.parentHandle.toLowerCase())) {
          matches = true;
        }
      } else if (normApp.includes('zepto') && (urlLower.includes('zepto') || urlLower.includes('pplr') || normHandle.includes('pplr') || normHandle.includes('zepto') || normHandle.includes('personalizer'))) {
        matches = true;
      } else if (app.appData && Array.isArray(app.appData.domains)) {
        if (app.appData.domains.some(domain => domain && !GENERIC_PLATFORM_DOMAINS.has(domain.toLowerCase()) && urlLower.includes(domain.toLowerCase()))) {
          matches = true;
        }
      }

      if (matches) {
        if (!app.components) app.components = new Set();
        if (pending.handle && !GENERIC_BLOCK_NAMES.has(pending.handle.toLowerCase()) && !this.isGeneratedHash(pending.handle)) {
          app.components.add(pending.handle);
        }
        if (pending.url) {
          const comp = this.extractComponentName(pending.url);
          if (comp && !this.isThemeOrPlatformAsset(comp) && !this.isGeneratedHash(comp)) {
            app.components.add(comp);
          }
        }
        return true;
      }
    }
    return false;
  }

  processExtractedHandle(handle, method, url = '') {
    if (!handle) return;
    // Fix B10: do not strip digits up front — resolveCanonicalName() /
    // findAppInDatabase() only strip them as a last resort.
    let cleanHandle = this._cleanHandlePreserveDigits(handle);
    if (cleanHandle.length < 3) return;

    // Discard generated hashes or anomalous strings
    if (this.isGeneratedHash(cleanHandle)) return;

    // Never process theme or platform assets
    if (this.isThemeOrPlatformAsset(url, cleanHandle)) return;

    const normalized = cleanHandle.replace(/[-_.]/g, '');

    // Discard or defer generic platform handles as child components
    if (GENERIC_BLOCK_NAMES.has(cleanHandle) || GENERIC_BLOCK_NAMES.has(normalized)) {
      if (!this.isThemeOrPlatformAsset(url, cleanHandle)) {
        const pendingItem = { handle: cleanHandle, method, url };
        this.pendingComponents.push(pendingItem);
        this.attachPendingComponent(pendingItem);
      }
      return;
    }

    // Resolve vendor alias to canonical application name
    let finalName = this.resolveCanonicalName(cleanHandle);

    if (!finalName) {
      const found = this.findAppInDatabase(cleanHandle);
      if (found) finalName = found.name;
    }

    // Require a verified database match or registered canonical alias before recording
    if (!finalName) {
      return;
    }

    this.recordDetection(finalName, method, 0.95, { handle: cleanHandle, url });
    this.runSubsumptionPass();
  }

  scanAppBlocks() {
    try {
      const iterator = document.createNodeIterator(document, NodeFilter.SHOW_COMMENT, null, false);
      let node;
      while (node = iterator.nextNode()) {
        const comment = node.nodeValue;
        if (!comment) continue;
        const blockMatch = comment.match(/BEGIN app (?:block|snippet|embed):\s*(?:shopify:\/\/apps\/)?([a-z0-9-_.]+)(?:\/blocks\/([a-z0-9-_.]+))?/i);
        if (blockMatch && blockMatch[1]) {
          const handle = blockMatch[1].split('/')[0];
          const subBlock = blockMatch[2] ? blockMatch[2].split('/')[0] : '';
          this.processExtractedHandle(handle, 'App Block');
          if (subBlock) {
            const pendingSub = { handle: subBlock, parentHandle: handle, method: 'App Block' };
            this.pendingComponents.push(pendingSub);
            this.attachPendingComponent(pendingSub);
          }
        }
      }
    } catch (e) {}

    try {
      // In Shopify OS 2.0, app blocks use "shopify-block-<theme_id>__<app_handle>_<block_handle>"
      // Native theme blocks DO NOT have "__" (e.g. shopify-block-atdhxcmyotfusdhc)
      const elements = document.querySelectorAll('[data-shopify-app-block], [class*="shopify-app-block"], script[data-app-id], script[data-handle], [id*="shopify-block-"]');
      elements.forEach(el => {
        const blockId = el.id || '';
        if (blockId.startsWith('shopify-block-')) {
          if (blockId.includes('__')) {
            const afterDouble = blockId.split('__')[1] || '';
            if (afterDouble) this.extractAppFromOS2Block(afterDouble);
          }
          // Skip native theme blocks lacking double underscore separator
          return;
        }

        const appId = el.getAttribute('data-app-id') || el.getAttribute('data-handle') || el.getAttribute('data-shopify-app-block') || '';
        if (appId) {
          this.processExtractedHandle(appId, 'App Block');
        }
      });
    } catch (e) {}

    try {
      const assets = document.querySelectorAll('script[src], link[rel="stylesheet"][href]');
      assets.forEach(asset => {
        const url = asset.src || asset.href;
        if (!url || this.isThemeOrPlatformAsset(url)) return;

        const patterns = [
          /\/extensions\/[a-f0-9-]+\/([a-z0-9-_.]+)\//i,
          /\/apps\/([a-z0-9-_.]+)\//i,
          /cdn\.shopify\.com\/s\/files\/.*\/apps\/([a-z0-9-_.]+)/i,
          /cdn-([a-z0-9-]+)\.com/i,
          /([a-z0-9-]+)cdn\.com/i
        ];
        for (let patternIdx = 0; patternIdx < patterns.length; patternIdx++) {
          const pattern = patterns[patternIdx];
          const match = url.match(pattern);
          if (match && match[1]) {
            // Fix A6: the last two patterns are loose CDN shapes that match
            // almost any CDN-ish host. Fail closed: a loose-pattern capture
            // is only acted on if it resolves against the DB / canonical
            // aliases FIRST (processExtractedHandle also gates on this, so
            // this is defence in depth — nothing is recorded from an
            // unresolved CDN host fragment).
            if (patternIdx >= 3) {
              const candidate = match[1].split('/')[0];
              if (!this.resolveCanonicalName(candidate) && !this.findAppInDatabase(candidate)) {
                continue;
              }
            }
            const method = patternIdx === 0 ? 'App Block' : 'App CDN';
            this.processExtractedHandle(match[1].split('/')[0], method, url);
            break;
          }
        }
      });
    } catch (e) {}
  }

  checkNetwork(url) {
    if (!url || !this.isShopify) return;
    const urlLower = url.toLowerCase();
    if (!this.appsWithProxy) this.buildIndexes();

    // 1. Fast domain check (only apps with domains, ~308 apps)
    const appsWithDomains = this.appsWithDomains || this.apps;
    for (let i = 0; i < appsWithDomains.length; i++) {
      const app = appsWithDomains[i];
      for (let j = 0; j < app.domains.length; j++) {
        const domain = app.domains[j];
        if (!domain) continue;
        const domainLower = domain.toLowerCase();
        if (GENERIC_PLATFORM_DOMAINS.has(domainLower)) continue;
        if (urlLower.includes(domainLower)) {
          this.recordDetection(app.name, 'network', this.confidenceWeights.network, { url });
          return;
        }
      }
    }

    // 2. Fast proxy paths (apps with proxy)
    const appsWithProxy = this.appsWithProxy || this.apps;
    for (let i = 0; i < appsWithProxy.length; i++) {
      const app = appsWithProxy[i];
      for (let j = 0; j < app.proxy_paths.length; j++) {
        const path = app.proxy_paths[j];
        if (path && urlLower.includes(path.toLowerCase())) {
          this.recordDetection(app.name, 'network', this.confidenceWeights.proxy, { url });
          return;
        }
      }
    }

    // 3. Fast webhook patterns (apps with webhooks)
    const appsWithWebhooks = this.appsWithWebhooks || this.apps;
    for (let i = 0; i < appsWithWebhooks.length; i++) {
      const app = appsWithWebhooks[i];
      for (let j = 0; j < app.webhook_patterns.length; j++) {
        const pattern = app.webhook_patterns[j];
        if (pattern && urlLower.includes(pattern.toLowerCase())) {
          this.recordDetection(app.name, 'network', this.confidenceWeights.webhook, { url });
          return;
        }
      }
    }

    // 4. Fast script filename check via Map O(1)
    const cleanUrl = urlLower.split('?')[0].split('#')[0];
    const filename = cleanUrl.substring(cleanUrl.lastIndexOf('/') + 1);
    if (filename && this.scriptIndex && this.scriptIndex.has(filename)) {
      const matched = this.scriptIndex.get(filename);
      for (let i = 0; i < matched.length; i++) {
        this.recordDetection(matched[i].name, 'network', this.confidenceWeights.script, { url });
      }
    }
  }

  scanScripts() {
    if (!this.appsWithDomains || !this.scriptIndex) this.buildIndexes();
    const scripts = document.querySelectorAll('script[src]');
    const appsWithDomains = this.appsWithDomains || this.apps;
    const scriptIndex = this.scriptIndex;

    scripts.forEach(script => {
      const src = script.src;
      if (!src) return;
      const urlLower = src.toLowerCase();

      // 1. Fast Domain Matching (only ~308 apps instead of 27,247)
      for (let i = 0; i < appsWithDomains.length; i++) {
        const app = appsWithDomains[i];
        for (let j = 0; j < app.domains.length; j++) {
          const domain = app.domains[j];
          if (!domain) continue;
          const domainLower = domain.toLowerCase();
          if (GENERIC_PLATFORM_DOMAINS.has(domainLower)) continue;
          if (urlLower.includes(domainLower)) {
            this.recordDetection(app.name, 'script', this.confidenceWeights.script, { url: src });
            break;
          }
        }
      }

      // 2. Fast Script Filename Matching (O(1) Map lookup)
      const cleanUrl = urlLower.split('?')[0].split('#')[0];
      const filename = cleanUrl.substring(cleanUrl.lastIndexOf('/') + 1);
      if (filename && scriptIndex && scriptIndex.has(filename)) {
        const matched = scriptIndex.get(filename);
        for (let i = 0; i < matched.length; i++) {
          this.recordDetection(matched[i].name, 'script', this.confidenceWeights.script, { url: src });
        }
      }
    });
  }

  matchScript(app, url) {
    if (!url) return false;
    const urlLower = url.toLowerCase();
    if (Array.isArray(app.domains)) {
      for (const domain of app.domains) {
        if (!domain) continue;
        const domainLower = domain.toLowerCase();
        if (GENERIC_PLATFORM_DOMAINS.has(domainLower)) continue;
        if (urlLower.includes(domainLower)) return true;
      }
    }
    if (Array.isArray(app.scripts)) {
      for (const script of app.scripts) {
        if (!script) continue;
        const scriptLower = script.toLowerCase();
        if (urlLower.includes(scriptLower)) return true;
      }
    }
    return false;
  }

  scanInlineScripts() {
    if (!this.globalIndex) this.buildIndexes();
    const scripts = document.querySelectorAll('script:not([src])');
    // Fix P4: globals are indexed once in buildIndexes() (global -> apps),
    // so each script is checked against distinct globals, not every app's
    // globals against every script.
    const globalIndex = this.globalIndex || new Map();
    scripts.forEach(script => {
      const content = script.textContent;
      if (!content) return;
      // Fix P4: skip oversized inline scripts (e.g. > 500 KB) — scanning
      // them against every global is expensive and they are usually
      // bundled data, not app-identifying code.
      if (content.length > MAX_INLINE_SCRIPT_LENGTH) return;
      // Identifier tokens present in this script, computed once per script.
      const tokens = new Set(content.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || []);
      for (const [global, apps] of globalIndex) {
        if (!global) continue;
        let matched = false;
        if (global.length < 6) {
          // Fix A1: short globals ('stripe', 'lo', 'mc', 'px', ...) must
          // not match by substring — require a word boundary, i.e. the
          // exact identifier token, a window.<global> reference, or a
          // declaration of that name.
          matched = tokens.has(global) ||
            content.includes('window.' + global) ||
            new RegExp('(?:var|let|const|function)\\s+' + global.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(content);
        } else if (content.includes(global)) {
          matched = true;
        }
        if (matched) {
          for (const app of apps) {
            this.recordDetection(app.name, 'Script Code', 0.85, { variable: global });
          }
        }
      }
    });
  }

  scanDOM() {
    if (!this.appsWithDom) this.buildIndexes();
    const appsWithDom = this.appsWithDom || this.apps;
    for (let i = 0; i < appsWithDom.length; i++) {
      const app = appsWithDom[i];
      if (Array.isArray(app.dom)) {
        for (let j = 0; j < app.dom.length; j++) {
          const selector = app.dom[j];
          try {
            const elements = document.querySelectorAll(selector);
            if (elements && elements.length > 0) {
              this.recordDetection(app.name, 'dom', this.confidenceWeights.dom, { selector, count: elements.length });
            }
          } catch (e) {}
        }
      }
    }
  }

  scanCDNFingerprints() {
    document.querySelectorAll('script[src], link[rel="stylesheet"]').forEach(el => {
      const url = el.src || el.href;
      if (url && this.fingerprintEngine) {
        const matches = this.fingerprintEngine.match(url);
        if (matches) matches.forEach(match => this.recordDetection(match.app, match.type, 0.90, { url }));
      }
    });
  }

  detectTheme() {
    // Fix B9: the single source of truth for the theme is the Shopify.theme
    // object already harvested by injected.js handleGlobals(), which sets
    // this.themeInfo.name (and this.latestShopifyObject.theme). Do NOT grab
    // the first "name":"..." in any inline script mentioning Shopify.theme
    // — the wrong JSON blob could mislabel the theme.
    try {
      const harvested = this.latestShopifyObject && this.latestShopifyObject.theme;
      if (harvested && harvested.name) {
        this.themeInfo.name = String(harvested.name);
        return;
      }
      if (this.themeInfo.name && this.themeInfo.name !== 'Unknown') return;
    } catch (e) { return; }
    // FALLBACK (only when the harvested Shopify.theme object is absent,
    // e.g. injected.js has not run yet): look narrowly for a "name" inside
    // a Shopify.theme object literal, not the first "name" in the script.
    // This fallback is weaker and is marked as such; prefer the harvest.
    try {
      document.querySelectorAll('script:not([src])').forEach(script => {
        const text = script.textContent || '';
        if (!text.includes('Shopify.theme')) return;
        const match = text.match(/Shopify\.theme\s*=\s*\{[^}]*?["']?name["']?\s*:\s*["']([^"']+)["']/);
        if (match) this.themeInfo.name = match[1];
      });
    } catch (e) {}
  }

  calculateScriptWeight() {
    try {
      let totalBytes = 0;
      performance.getEntriesByType('resource').forEach(resourceEntry => {
        if (resourceEntry.initiatorType === 'script' || resourceEntry.name.endsWith('.js')) {
          totalBytes += (resourceEntry.encodedBodySize || resourceEntry.transferSize || 0);
        }
      });
      this.scriptWeight = totalBytes;
    } catch (e) {}
  }

  recordDetection(appName, method, baseConfidence, data = {}) {
    if (!appName || this.isGeneratedHash(appName)) return;
    // Fix A2: a generic tracking/payment global never counts as a
    // corroborating method. The detection is still recorded as a weak hint
    // (so a later real signal can build on it), but its method entry is
    // flagged non-corroborating and getResults() excludes it from the
    // >= 2-method Active rule (fix B5) — a generic global plus one other
    // weak signal therefore still cannot promote an app to Active.
    const isGenericGlobalSignal = (method === 'global' || method === 'Script Code') &&
      data.variable && GENERIC_GLOBALS.has(String(data.variable).toLowerCase());
    if (!this.detectedApps.has(appName)) {
      let appData = null;
      if (this.nameIndex) {
        appData = this.nameIndex.get(appName.toLowerCase().replace(/[^a-z0-9]/g, '')) || null;
      }
      if (!appData) {
        appData = this.apps.find(app => app && app.name && app.name.toLowerCase() === appName.toLowerCase()) || null;
      }
      if (!appData && data.handle) {
        appData = this.findAppInDatabase(data.handle);
      }
      this.detectedApps.set(appName, {
        name: appName,
        methods: [],
        totalScore: 0,
        components: new Set(),
        extensionIds: new Set(),
        appData
      });
    }
    const app = this.detectedApps.get(appName);
    if (!app.components) app.components = new Set();
    if (!app.extensionIds) app.extensionIds = new Set();

    if (data.handle && !GENERIC_BLOCK_NAMES.has(data.handle.toLowerCase()) && !this.isGeneratedHash(data.handle) && !this.isThemeOrPlatformAsset('', data.handle)) {
      app.components.add(data.handle);
    }
    if (data.component && !this.isGeneratedHash(data.component) && !this.isThemeOrPlatformAsset('', data.component)) {
      app.components.add(data.component);
    }
    if (data.url && !this.isThemeOrPlatformAsset(data.url)) {
      const extId = this.extractExtensionId(data.url);
      if (extId) app.extensionIds.add(extId);
      const comp = this.extractComponentName(data.url);
      if (comp && !this.isThemeOrPlatformAsset(comp) && !this.isGeneratedHash(comp)) {
        app.components.add(comp);
      }
    }
    if (data.variable && !this.isThemeOrPlatformAsset('', data.variable)) {
      app.components.add(data.variable);
    }

    if (!app.methods.find(methodEntry => methodEntry.method === method)) {
      // `generic: true` marks a non-corroborating method (fix A2/B5).
      app.methods.push({ method, confidence: baseConfidence, data, generic: isGenericGlobalSignal });
      app.totalScore += baseConfidence;
    }
  }

  shouldSubsume(nameA, nameB) {
    if (nameA === nameB) return null;

    const normalizedFirstAppName = nameA.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normalizedSecondAppName = nameB.toLowerCase().replace(/[^a-z0-9]/g, '');

    // Canonical alias check
    const canonicalFirstName = this.resolveCanonicalName(normalizedFirstAppName);
    const canonicalSecondName = this.resolveCanonicalName(normalizedSecondAppName);
    if (canonicalFirstName && canonicalFirstName === nameB) return { master: nameB, child: nameA };
    if (canonicalSecondName && canonicalSecondName === nameA) return { master: nameA, child: nameB };

    // Database-backed app priority check
    const appA = this.detectedApps.get(nameA);
    const appB = this.detectedApps.get(nameB);
    const isFirstAppInDatabase = !!(appA && appA.appData);
    const isSecondAppInDatabase = !!(appB && appB.appData);

    // Subphrase check (e.g. "Product Personalizer" inside "Zepto Product Personalizer")
    if (normalizedFirstAppName.length >= 5 && normalizedSecondAppName.length >= 5) {
      if (normalizedSecondAppName.includes(normalizedFirstAppName) && normalizedSecondAppName.length > normalizedFirstAppName.length) {
        if (isFirstAppInDatabase && !isSecondAppInDatabase) return { master: nameA, child: nameB };
        return { master: nameB, child: nameA };
      }
      if (normalizedFirstAppName.includes(normalizedSecondAppName) && normalizedFirstAppName.length > normalizedSecondAppName.length) {
        if (isSecondAppInDatabase && !isFirstAppInDatabase) return { master: nameA, child: nameB };
        return { master: nameA, child: nameB };
      }
    }

    // Brand root with generic suffix check (e.g. "Zepto Common" vs "Zepto Product Personalizer")
    const firstAppTokens = nameA.toLowerCase().split(/[\s-_]+/);
    const secondAppTokens = nameB.toLowerCase().split(/[\s-_]+/);
    const genericSuffixes = new Set([
      'common', 'core', 'embed', 'runtime', 'main', 'loader', 'widget',
      'helper', 'script', 'base', 'sdk', 'bundle', 'api', 'tools', 'app'
    ]);

    if (firstAppTokens.length >= 2 && secondAppTokens.length >= 2 && firstAppTokens[0] === secondAppTokens[0]) {
      const hasGenericSuffixFirst = firstAppTokens.slice(1).every(token => genericSuffixes.has(token));
      const hasGenericSuffixSecond = secondAppTokens.slice(1).every(token => genericSuffixes.has(token));
      if (hasGenericSuffixFirst && !hasGenericSuffixSecond) {
        return { master: nameB, child: nameA };
      }
      if (hasGenericSuffixSecond && !hasGenericSuffixFirst) {
        return { master: nameA, child: nameB };
      }
    }

    // Generic name check
    if (GENERIC_BLOCK_NAMES.has(normalizedFirstAppName) && !GENERIC_BLOCK_NAMES.has(normalizedSecondAppName)) {
      return { master: nameB, child: nameA };
    }
    if (GENERIC_BLOCK_NAMES.has(normalizedSecondAppName) && !GENERIC_BLOCK_NAMES.has(normalizedFirstAppName)) {
      return { master: nameA, child: nameB };
    }

    return null;
  }

  mergeApps(masterName, childName) {
    if (masterName === childName) return;
    const masterApp = this.detectedApps.get(masterName);
    const childApp = this.detectedApps.get(childName);
    if (!masterApp || !childApp) return;

    if (!masterApp.components) masterApp.components = new Set();
    if (!childApp.components) childApp.components = new Set();

    // Move child's name into components of master
    if (childName !== masterName) {
      masterApp.components.add(childName);
    }

    // Transfer child's components into master
    childApp.components.forEach(componentName => masterApp.components.add(componentName));

    // Transfer detection methods and confidence scores
    for (const methodEntry of childApp.methods) {
      if (!masterApp.methods.some(existing => existing.method === methodEntry.method)) {
        masterApp.methods.push(methodEntry);
      }
      if (methodEntry.data?.handle) masterApp.components.add(methodEntry.data.handle);
      if (methodEntry.data?.url) {
        const comp = this.extractComponentName(methodEntry.data.url);
        if (comp) masterApp.components.add(comp);
        const extId = this.extractExtensionId(methodEntry.data.url);
        if (extId) {
          if (!masterApp.extensionIds) masterApp.extensionIds = new Set();
          masterApp.extensionIds.add(extId);
        }
      }
    }
    masterApp.totalScore = Math.max(masterApp.totalScore, childApp.totalScore) + 0.1;

    // Inherit metadata if master is missing it
    if (!masterApp.appData && childApp.appData) {
      masterApp.appData = childApp.appData;
    }

    // Remove child entry from detected applications
    this.detectedApps.delete(childName);
  }

  runSubsumptionPass() {
    // 1. Drain pending components into matching detected apps
    if (this.pendingComponents && this.pendingComponents.length > 0) {
      for (const pending of this.pendingComponents) {
        this.attachPendingComponent(pending);
      }
    }

    // 2. Canonical mapping normalization pass for existing apps
    for (const [name, app] of Array.from(this.detectedApps.entries())) {
      const normName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
      const canonical = this.resolveCanonicalName(normName);
      if (canonical && canonical !== name) {
        if (this.detectedApps.has(canonical)) {
          this.mergeApps(canonical, name);
        } else {
          this.detectedApps.delete(name);
          app.name = canonical;
          if (!app.components) app.components = new Set();
          app.components.add(name);
          this.detectedApps.set(canonical, app);
        }
      }
    }

    // 3. Pairwise subsumption check
    let merged = true;
    let iterations = 0;
    while (merged && iterations < 10) {
      merged = false;
      iterations++;
      const currentNames = Array.from(this.detectedApps.keys());
      for (let i = 0; i < currentNames.length; i++) {
        const nameA = currentNames[i];
        if (!this.detectedApps.has(nameA)) continue;

        for (let j = 0; j < currentNames.length; j++) {
          if (i === j) continue;
          const nameB = currentNames[j];
          if (!this.detectedApps.has(nameA) || !this.detectedApps.has(nameB)) continue;

          const decision = this.shouldSubsume(nameA, nameB);
          if (decision) {
            this.mergeApps(decision.master, decision.child);
            merged = true;
            break;
          }
        }
        if (merged) break;
      }
    }
  }

  handleGlobals(globalsList, shopifyObject) {
    if (shopifyObject) {
      this.latestShopifyObject = shopifyObject;
      if (shopifyObject.theme) this.themeInfo.name = shopifyObject.theme.name || this.themeInfo.name;
      if (shopifyObject.shop) this.shopDomain = shopifyObject.shop;
    }
    if (Array.isArray(globalsList)) {
      this.latestGlobalsList = globalsList;
    }
    const currentGlobals = this.latestGlobalsList || globalsList;
    if (!Array.isArray(currentGlobals)) return;
    const globalsSet = new Set(currentGlobals);
    const commonGlobals = ['analytics', 'dataLayer', 'google_tag_manager', 'Shopify'];
    this.apps.forEach(app => {
      if (app.globals) app.globals.forEach(global => {
        const topLevel = global.split('.')[0];
        if (!commonGlobals.includes(topLevel) && globalsSet.has(topLevel)) {
          this.recordDetection(app.name, 'global', this.confidenceWeights.global, { variable: global });
        }
      });
    });
  }

  getResults() {
    this.runSubsumptionPass();

    const active = [], scripts = [], ghosts = [], unconfirmed = [];
    this.detectedApps.forEach((app, name) => {
      // Filter out anomalous hashes or reserved platform names
      if (this.isGeneratedHash(name)) return;
      const cleanName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (GENERIC_BLOCK_NAMES.has(cleanName) || GENERIC_BLOCK_NAMES.has(name.toLowerCase())) {
        return;
      }

      // Require a verified database match or registered canonical alias before recording
      const isVerified = (app.appData && app.appData.name) || this.resolveCanonicalName(cleanName) || this.resolveCanonicalName(name);
      if (!isVerified) {
        return;
      }

      const methods = app.methods.map(methodEntry => methodEntry.method);
      // Fix B5/A2: only NON-generic methods corroborate. A generic global
      // (method entry flagged generic: true in recordDetection()) never
      // counts toward the >= 2 distinct methods an app needs for Active.
      const corroboratingMethods = app.methods.filter(methodEntry => !methodEntry.generic).map(methodEntry => methodEntry.method);
      const corroboratingCount = new Set(corroboratingMethods).size;
      const components = Array.from(app.components || []).filter(componentName => {
        if (!componentName) return false;
        const componentLower = componentName.toLowerCase().trim();
        if (componentLower === name.toLowerCase()) return false;
        if (this.isGeneratedHash(componentLower)) return false;
        if (this.isThemeOrPlatformAsset('', componentLower)) return false;
        if (GENERIC_BLOCK_NAMES.has(componentLower) || GENERIC_BLOCK_NAMES.has(componentLower.replace(/[-_]/g, ''))) return false;
        // Filter out redundant name variations that match the app name
        const normalizedComponent = componentLower.replace(/[^a-z0-9]/g, '');
        const normName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalizedComponent === normName || normName === 'zepto' + normalizedComponent || normName === normalizedComponent + 'zepto') return false;
        return true;
      }).map(componentName => {
        // Fix B3: strip a trailing [-_][a-z0-9]{4,6} Shopify block-instance
        // hash ONLY when the name came from a shopify-block-style id
        // (contains 'shopify-block' or '__'). Real names such as
        // 'embed-common', 'zepto-common' and 'loox-widget' end in a
        // 4-6-char word and must be kept whole.
        if (componentName.includes('shopify-block') || componentName.includes('__')) {
          return componentName.replace(/[-_][a-z0-9]{4,6}$/i, '');
        }
        return componentName;
      }).filter((componentName, index, componentsList) => componentsList.indexOf(componentName) === index);

      const dbApp = app.appData || this.findAppInDatabase(name) || this.apps.find(appEntry => appEntry && appEntry.name && appEntry.name.toLowerCase() === name.toLowerCase());
      const res = {
        name,
        slug: dbApp?.slug || null,
        icon: dbApp?.icon || null,
        category: dbApp?.category || 'Ecommerce',
        methods,
        components
        // Fix U5: no `alternative` field — DEFAULT_APP_ALTERNATIVES and
        // getAlternative() were removed; the popup UI is removed separately.
      };
      // Evidence classification (methods below are corroborating only,
      // so a generic global can never satisfy any of these on its own).
      const hasThemeBlock = corroboratingMethods.some(m => ['App Block', 'App Snippet', 'App Config'].includes(m));
      const hasActiveScript = corroboratingMethods.some(m => ['script', 'App CDN', 'cdn'].includes(m));
      const hasRuntime = corroboratingMethods.some(m => ['global', 'network', 'proxy', 'webhook', 'mutation'].includes(m));
      const hasDom = corroboratingMethods.includes('dom');
      const hasSnippetCode = corroboratingMethods.includes('Script Code');

      // Fix A3: pure-background is driven by the per-app
      // app.is_background_only flag (default false); the category check
      // is only a fallback until the real database populates the field.
      const isPureBackgroundScript = dbApp?.is_background_only === true ||
        ['Tag Management', 'Pixels & Tracking'].includes(dbApp?.category);

      // Fix B5 — CORROBORATION RULE: an app reaches Active only with
      // >= 2 distinct (non-generic) detection methods. Globals alone, or
      // any single method alone (including a lone theme block), is not
      // enough. Confidence weights are unchanged; this rule is an
      // additional gate on top of them.
      const isCorroboratedScript = corroboratingCount >= 2 && hasActiveScript && (hasDom || hasRuntime || hasSnippetCode || !isPureBackgroundScript);
      const isRuntimeActive = corroboratingCount >= 2 && hasRuntime && (hasActiveScript || hasDom || !isPureBackgroundScript);
      const isDomActiveWithCode = corroboratingCount >= 2 && hasDom && (hasActiveScript || hasRuntime || hasSnippetCode);
      const isThemeBlockActive = corroboratingCount >= 2 && hasThemeBlock;

      if (isThemeBlockActive || isCorroboratedScript || isRuntimeActive || isDomActiveWithCode) {
        active.push(res);
      }
      // 2. Apps Using Scripts: Pure background scripts, pixels, tag managers, or network-only dependencies
      else if (hasActiveScript || hasRuntime || (hasSnippetCode && app.totalScore >= 0.8)) {
        scripts.push(res);
      }
      // 3. Residual Ghosts: ONLY orphaned DOM elements or static snippets with ZERO active script/runtime execution
      // Fix A8: a DOM-only hit is only labelled residual once the mutation
      // observation window has ended with no matching script/network
      // signal. Until then it stays in `unconfirmed` and is NOT put in
      // the Residual column. (A script/network signal arriving later
      // adds a method, so the hit stops being DOM-only anyway.)
      else if (corroboratingMethods.length === 1 && corroboratingMethods[0] === 'dom' && !this.mutationWindowEnded) {
        unconfirmed.push(res);
      } else {
        ghosts.push(res);
      }
    });
    const activeApps = active.sort((firstApp, secondApp) => firstApp.name.localeCompare(secondApp.name));
    // Fix U6: growth-stack buckets are derived from the detected Active
    // apps' categories, not from hardcoded name sets. The old
    // Klaviyo+Loox/Judge.me, Recharge/Bold and "Standard Stack" name
    // checks are removed (the B6 'bold' name match is therefore no
    // longer needed — a subscriptions app is recognised by its category).
    // Category labels come from the app database; matching is
    // case-insensitive substring matching so label variants still bucket.
    const activeCategories = activeApps.map(app => (app.category || '').toLowerCase());
    const hasCategory = (fragment) => activeCategories.some(cat => cat.includes(fragment));
    let stack = 'Standard Stack';
    if (hasCategory('subscription')) stack = 'Subscription Stack';
    if ((hasCategory('email') || hasCategory('marketing')) && hasCategory('review')) stack = 'High-Conversion Stack';
    return {
      active: activeApps,
      scripts: scripts.sort((firstApp, secondApp) => firstApp.name.localeCompare(secondApp.name)),
      ghosts: ghosts.sort((firstApp, secondApp) => firstApp.name.localeCompare(secondApp.name)),
      // Fix A8: DOM-only hits awaiting the end of the observation window.
      unconfirmed: unconfirmed.sort((firstApp, secondApp) => firstApp.name.localeCompare(secondApp.name)),
      growthStack: stack,
      isShopify: this.isShopify
    };
  }

  getStoreInfo() {
    return { domain: window.location.hostname, url: window.location.href, timestamp: new Date().toISOString(), theme: this.themeInfo.name, shop: this.shopDomain, isShopify: this.isShopify, scriptWeight: this.scriptWeight };
  }

  /**
   * Evaluates storefront script weight and returns performance advisory warnings.
   * @param {Object} results
   * @returns {Object|null}
   */
  getPerformanceWarning(results) {
    if (this.scriptWeight > 2500000) {
      return {
        level: 'warning',
        message: `High script payload detected (${Math.round(this.scriptWeight / 1024)} KB). Consider auditing unused app scripts.`
      };
    }
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DetectorEngine };
}
