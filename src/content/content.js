(function() {
  'use strict';

  const detectorEngine = new DetectorEngine();
  let isInitialized = false;
  let sniffPassed = false;

  // --- S3: per-page token shared with the injected MAIN-world script. ---
  // injected.js reads document.currentScript.dataset.wsaToken and echoes it as
  // data.token on every postMessage it sends, so only messages from our own
  // injected script can pass validation below. Any other page script that
  // forges a SHOPIFY_APP_GLOBALS message (spoofed globals / fake detections)
  // is dropped.
  const pageToken = (() => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  })();

  // --- TOP3: cheap Shopify sniff. Cheap signals only — no full-document
  // parse and no database access. Used to gate all expensive work. ---
  function quickShopifySniff() {
    try {
      if (window.Shopify && window.Shopify.shop) return true;

      const scripts = document.scripts;
      for (let i = 0; i < scripts.length; i++) {
        const src = (scripts[i].src || '').toLowerCase();
        if (src.includes('cdn.shopify.com') ||
            src.includes('cdn.shopifycdn.net') ||
            src.includes('myshopify.com')) return true;
      }

      if (document.querySelector('link[href*="cdn.shopify.com"], link[href*="myshopify.com"]')) return true;

      // Bounded head-markup check (first 8 KB only, never the whole document).
      const headHtml = document.head ? document.head.innerHTML.slice(0, 8192).toLowerCase() : '';
      if (headHtml.includes('shopify') || headHtml.includes('myshopify')) return true;

      if (document.cookie.includes('_shopify_y') || document.cookie.includes('_shopify_s')) return true;

      return false;
    } catch (e) {
      return false;
    }
  }

  function buildNotShopifyResults() {
    return {
      active: [],
      scripts: [],
      ghosts: [],
      growthStack: 'Standard Stack',
      isShopify: false
    };
  }

  async function init() {
    if (isInitialized) return;

    // TOP3 + P1: gate everything expensive behind the cheap sniff. On a
    // non-Shopify page we never fetch/parse apps-database.json, never inject
    // the globals script and never run the expensive scans — just report
    // "not Shopify" and stop. isInitialized stays false so a later forced
    // SCAN_REQUEST (popup rescan) can re-sniff and initialise then.
    sniffPassed = quickShopifySniff();
    if (!sniffPassed) {
      sendResults(buildNotShopifyResults());
      return;
    }
    isInitialized = true;

    try {
      let data = { apps: [] };
      try {
        const appsUrl = chrome.runtime.getURL('src/data/apps-database.json');
        const response = await fetch(appsUrl);
        if (response.ok) {
          data = await response.json();
        }
      } catch (e) {
        try {
          const sampleUrl = chrome.runtime.getURL('src/data/apps-database.sample.json');
          const sampleRes = await fetch(sampleUrl);
          if (sampleRes.ok) data = await sampleRes.json();
        } catch (err) {}
      }

      await detectorEngine.init(data.apps || []);

      // TOP2: late-detection hook — fires when the mutation detector records
      // a NEW app after the initial scan resolved. Forward it as a detection
      // update (background debounces/stores it like any other update).
      detectorEngine.onLateDetection = (results) => sendResults(results, 'DETECTION_UPDATE');

      injectGlobalsScript();

      // TOP3: pass the sniff result through. startFullScan(options) accepts
      // { isShopify } (detector-side fix P6): with isShopify: true it trusts
      // the caller's sniff instead of re-running its own detectIfShopify().
      // Passing the object is also harmless against a detector that ignores
      // the extra argument.
      const results = await detectorEngine.startFullScan({ isShopify: true });
      sendResults(results);

    } catch (error) {
      console.error('[Which Shopify App] Initialization error:', error);
    }
  }

  function injectGlobalsScript() {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('src/content/injected.js');
    // S3: hand our per-page token to the injected script (it echoes it back
    // as data.token on every postMessage). Read at execution time, before
    // onload removes the tag.
    script.dataset.wsaToken = pageToken;
    (document.head || document.documentElement).appendChild(script);
    script.onload = () => script.remove();
  }

  // --- P5: globals-message dedup + debounce state. ---
  // injected.js re-sends the same globals set up to 3 times (immediate +
  // 1200ms + 2800ms retries); without dedup each identical set re-runs
  // handleGlobals + a full sendResults round-trip.
  let lastGlobalsKey = '';
  let globalsDebounceTimer = null;
  let pendingGlobals = null;

  function globalsFingerprint(globals, shopify) {
    const sorted = Array.isArray(globals) ? globals.slice().sort() : [];
    const shop = shopify && shopify.shop ? String(shopify.shop) : '';
    return JSON.stringify({ g: sorted, s: shop });
  }

  function setupMessageListener() {
    window.addEventListener('message', function(event) {
      if (event.source !== window) return;
      const data = event.data;

      if (!data || typeof data !== "object") return;

      if (data.type === 'SHOPIFY_APP_GLOBALS') {
        // S3: only accept globals from our own injected script — same window,
        // same origin, and the exact per-page token we generated. Anything
        // else is dropped, including token-less messages.
        if (event.origin !== location.origin) return;
        if (data.token !== pageToken) return;

        if (!Array.isArray(data.globals)) data.globals = [];
        // P5: ignore a globals set identical to the last processed one.
        const key = globalsFingerprint(data.globals, data.shopify);
        if (key === lastGlobalsKey) return;
        // P5: debounce rapid successive sets; only the latest one is processed.
        pendingGlobals = { globals: data.globals, shopify: data.shopify, key };
        if (globalsDebounceTimer) clearTimeout(globalsDebounceTimer);
        globalsDebounceTimer = setTimeout(() => {
          globalsDebounceTimer = null;
          const pending = pendingGlobals;
          pendingGlobals = null;
          if (!pending) return;
          lastGlobalsKey = pending.key;
          detectorEngine.handleGlobals(pending.globals, pending.shopify);
          sendResults(detectorEngine.getResults());
        }, 150);
      }
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || typeof message !== 'object') {
        if (sendResponse) sendResponse({ success: false });
        return false;
      }

      if (message.type === 'NETWORK_REQUEST' && message.url) {
        detectorEngine.checkNetwork(message.url);
        sendResults(detectorEngine.getResults());
        if (sendResponse) sendResponse({ success: true });
        return false;
      }

      if (message.type === 'SCAN_REQUEST') {
        // Engine never initialised (sniff failed at load): re-check cheaply
        // instead of running a scan with no database behind it.
        if (!isInitialized) {
          if (!quickShopifySniff()) {
            const results = buildNotShopifyResults();
            sendResults(results);
            if (sendResponse) sendResponse({ success: true, results, storeInfo: detectorEngine.getStoreInfo() });
            return false;
          }
          // Sniff passes now (late-loading Shopify signals): initialise,
          // which runs the full scan and reports, then answer the popup.
          init().then(() => {
            if (sendResponse) sendResponse({ success: true, results: detectorEngine.getResults(), storeInfo: detectorEngine.getStoreInfo() });
          }).catch(err => {
            if (sendResponse) sendResponse({ success: false, error: err.toString() });
          });
          return true;
        }

        // Fast path: If already scanned and not forced rescan, return instantly!
        if (!message.force && detectorEngine.hasScanned) {
          const results = detectorEngine.getResults();
          if (sendResponse) sendResponse({ success: true, results, storeInfo: detectorEngine.getStoreInfo() });
          return false;
        }

        if (message.force) {
          window.postMessage({ type: 'REQUEST_SHOPIFY_GLOBALS' }, '*');
        }

        detectorEngine.startFullScan({ isShopify: true }).then(results => {
          sendResults(results);
          if (sendResponse) sendResponse({ success: true, results, storeInfo: detectorEngine.getStoreInfo() });
        }).catch(err => {
          if (sendResponse) sendResponse({ success: false, error: err.toString() });
        });
        return true;
      }

      if (sendResponse) sendResponse({ success: false });
      return false;
    });
  }

  // B12: retry a failed send instead of wiping detection state.
  const SEND_MAX_ATTEMPTS = 3;
  const SEND_RETRY_BASE_DELAY_MS = 250;

  function sendResults(results, type = 'DETECTION_UPDATE', attempt = 1) {
    if (!results || typeof results !== 'object') return;
    if (!chrome.runtime?.id) return;

    chrome.runtime.sendMessage({
      type,
      data: {
        results,
        storeInfo: detectorEngine.getStoreInfo(),
        timestamp: new Date().toISOString(),
        performanceWarning: detectorEngine.getPerformanceWarning(results)
      }
    }, (response) => {
      if (chrome.runtime.lastError) {
        // Transient failure (e.g. service worker asleep): retry a few times
        // with a short back-off. Never call detectorEngine.reset() here — a
        // failed send must not wipe detection state. After the final attempt
        // we give up quietly; results stay cached in the engine and the
        // popup can still pull them via SCAN_REQUEST.
        if (attempt < SEND_MAX_ATTEMPTS) {
          setTimeout(() => sendResults(results, type, attempt + 1), SEND_RETRY_BASE_DELAY_MS * attempt);
        }
      }
    });
  }

  // The message listener is registered unconditionally at load (not inside
  // init() behind the sniff gate): on a page where the initial sniff fails,
  // the popup's SCAN_REQUEST must still reach us so it can re-sniff and
  // initialise later. init() itself runs only once via the guard above.
  setupMessageListener();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
