// Tokens too generic to discriminate between apps — indexing / looking
// them up would pull in thousands of candidates per URL (fix P3).
const INDEX_SKIP_TOKENS = new Set([
  'apps', 'app', 'com', 'net', 'io', 'co', 'cdn', 'www', 'http', 'https',
  'webhooks', 'webhook', 'js', 'css', 'shopify', 'shopifycdn', 'static'
]);

class FingerprintEngine {
  constructor(apps) {
    this.apps = Array.isArray(apps) ? apps : [];
    this.shopifyCDNPatterns = [
      /cdn\.shopify\.com\/s\/files\/.*\/apps\//,
      /cdn\.shopify\.com\/s\/files\/.*\/scripts\//,
      /shopifycloud\.com\/apps\//
    ];
    // Review fix P3: fingerprints are indexed once here, by substring /
    // domain token, so match() does not loop all ~27k apps per asset URL.
    this.buildIndexes();
  }

  // Index every fingerprint / proxy path / webhook pattern under each of
  // its alphanumeric tokens (>= 2 chars), plus under the app's slug and
  // normalised name. match() tokenises the URL, looks up only the
  // candidate apps sharing a token with it, and verifies each candidate
  // with the full checks below — unrelated apps are never visited.
  buildIndexes() {
    this._tokenIndex = new Map(); // token -> [{ app, kind }]
    const add = (token, app, kind) => {
      if (!token || token.length < 2) return;
      const key = token.toLowerCase();
      if (INDEX_SKIP_TOKENS.has(key)) return;
      if (!this._tokenIndex.has(key)) this._tokenIndex.set(key, []);
      this._tokenIndex.get(key).push({ app, kind });
    };
    for (const app of this.apps) {
      if (!app) continue;
      if (app.slug) add(app.slug.replace(/[^a-z0-9]/g, ''), app, 'slug');
      if (app.name) add(app.name.toLowerCase().replace(/[^a-z0-9]/g, ''), app, 'name');
      const sources = [];
      if (Array.isArray(app.cdn_fingerprints)) sources.push(...app.cdn_fingerprints);
      if (Array.isArray(app.proxy_paths)) sources.push(...app.proxy_paths);
      if (Array.isArray(app.webhook_patterns)) sources.push(...app.webhook_patterns);
      if (Array.isArray(app.domains)) sources.push(...app.domains);
      for (const source of sources) {
        if (!source) continue;
        const tokens = String(source).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 2);
        for (const token of tokens) add(token, app, 'fingerprint');
      }
    }
  }

  match(url) {
    const results = [];
    if (!url || typeof url !== 'string') return results;

    const urlLower = url.toLowerCase();
    // Candidate apps only: tokenise the URL and look each token up in the
    // index built by buildIndexes() (fix P3).
    const urlTokens = new Set(urlLower.split(/[^a-z0-9]+/).filter(t => t.length >= 2));
    const candidates = new Map(); // app name -> app
    for (const token of urlTokens) {
      const entries = this._tokenIndex ? this._tokenIndex.get(token) : undefined;
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.app && entry.app.name) candidates.set(entry.app.name, entry.app);
      }
    }
    // Verify each candidate with the full checks (substring / segment
    // rules still apply — the index only narrows the candidate set).
    for (const app of candidates.values()) {
      if (this.checkCDNFingerprint(app, urlLower)) {
        results.push({ app: app.name, type: 'cdn' });
      }

      if (this.checkProxyPath(app, urlLower)) {
        results.push({ app: app.name, type: 'proxy' });
      }

      if (this.checkWebhookPattern(app, urlLower)) {
        results.push({ app: app.name, type: 'webhook' });
      }
    }

    return results;
  }

  checkCDNFingerprint(app, urlLower) {
    if (Array.isArray(app.cdn_fingerprints)) {
      for (const fingerprint of app.cdn_fingerprints) {
        if (!fingerprint) continue;
        const fpLower = fingerprint.toLowerCase();
        if (fpLower.length <= 3) {
          if (urlLower.includes('/' + fpLower + '/') || urlLower.endsWith('/' + fpLower) || urlLower.includes('.' + fpLower + '.')) {
            return true;
          }
        } else if (urlLower.includes(fpLower)) {
          return true;
        }
      }
    }

    for (const pattern of this.shopifyCDNPatterns) {
      if (pattern.test(urlLower)) {
        const pathMatch = urlLower.match(/\/apps\/([^\/]+)/);
        if (pathMatch && Array.isArray(app.cdn_fingerprints) && app.cdn_fingerprints.some(fp => fp && urlLower.includes(fp.toLowerCase()))) {
          return true;
        }
      }
    }

    return false;
  }

  // Escape a literal string for use inside a RegExp.
  _escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // True when `value` (an app slug or normalised name) appears in the URL
  // as a full token delimited by /, ., -, _, ?, & or # — e.g. the slug
  // 'neon-sign-customizer' in '/apps/neon-sign-customizer/bundle.js'.
  // A bare substring is NOT enough (fix A5).
  _valueAsUrlToken(urlLower, value) {
    if (!value) return false;
    const pattern = new RegExp('(^|[/._\\-?&#])' + this._escapeRegExp(String(value).toLowerCase()) + '([/._\\-?&#]|$)');
    return pattern.test(urlLower);
  }

  // Second corroborating signal in the same URL (fix A5): the app's own
  // domain, or one of its CDN fingerprints, also appears in the URL.
  _hasSecondSignalInUrl(app, urlLower) {
    if (Array.isArray(app.domains)) {
      for (const domain of app.domains) {
        if (domain && urlLower.includes(String(domain).toLowerCase())) return true;
      }
    }
    if (Array.isArray(app.cdn_fingerprints)) {
      for (const fp of app.cdn_fingerprints) {
        if (fp && fp.length > 3 && urlLower.includes(String(fp).toLowerCase())) return true;
      }
    }
    return false;
  }

  checkProxyPath(app, urlLower) {
    if (Array.isArray(app.proxy_paths)) {
      for (const path of app.proxy_paths) {
        if (path && urlLower.includes(path.toLowerCase())) {
          return true;
        }
      }
    }

    // Fix A5: a bare '/apps/' / '/a/' / '/tools/' prefix plus an app-name
    // substring is too weak. Require the app slug/handle (or the name as
    // a full path segment) in the URL, or the name substring PLUS a
    // second corroborating signal in the same URL.
    if (urlLower.includes('/apps/') || urlLower.includes('/a/') || urlLower.includes('/tools/')) {
      if (app.name) {
        const appNameLower = app.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const slugLower = app.slug ? String(app.slug).toLowerCase() : '';
        if (slugLower && this._valueAsUrlToken(urlLower, slugLower)) return true;
        if (appNameLower.length > 3 && this._valueAsUrlToken(urlLower, appNameLower)) return true;
        // Full path segment check: a '/'-delimited segment equal to the
        // slug or the normalised name.
        const segments = urlLower.split('?')[0].split('#')[0].split('/').filter(Boolean);
        if (segments.some(seg => seg === slugLower || (appNameLower.length > 3 && seg === appNameLower))) return true;
        if (appNameLower.length > 3 && urlLower.includes(appNameLower) && this._hasSecondSignalInUrl(app, urlLower)) return true;
      }
    }

    return false;
  }

  checkWebhookPattern(app, urlLower) {
    if (Array.isArray(app.webhook_patterns)) {
      for (const pattern of app.webhook_patterns) {
        if (pattern && urlLower.includes(pattern.toLowerCase())) {
          return true;
        }
      }
    }
    // Fix A5: same tightening as checkProxyPath — a bare 'webhooks/'
    // prefix plus an app-name substring is too weak on its own.
    if (urlLower.includes('webhooks/') || urlLower.includes('webhook/')) {
      if (app.name) {
        const appNameLower = app.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const slugLower = app.slug ? String(app.slug).toLowerCase() : '';
        if (slugLower && this._valueAsUrlToken(urlLower, slugLower)) return true;
        if (appNameLower.length > 3 && this._valueAsUrlToken(urlLower, appNameLower)) return true;
        const segments = urlLower.split('?')[0].split('#')[0].split('/').filter(Boolean);
        if (segments.some(seg => seg === slugLower || (appNameLower.length > 3 && seg === appNameLower))) return true;
        if (appNameLower.length > 3 && urlLower.includes(appNameLower) && this._hasSecondSignalInUrl(app, urlLower)) return true;
      }
    }

    return false;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { FingerprintEngine };
}
