/**
 * Which Shopify App — Popup Controller (Manifest V3)
 * Two-row layout: Store Info Bar + Sidebar/Content Panel
 */

document.addEventListener('DOMContentLoaded', async () => {
  // --- Element Selectors ---
  const storeDomainEl = document.getElementById('store-domain');
  const myshopifyUrlEl = document.getElementById('myshopify-url');
  const copyMyshopifyBtn = document.getElementById('copy-myshopify');
  const quickExportBtn = document.getElementById('quick-export-btn');

  const scanProgress = document.getElementById('scan-progress');
  const themeNameEl = document.getElementById('theme-name');
  const growthStackEl = document.getElementById('growth-stack');

  const sidebarActiveCount = document.getElementById('sidebar-active-count');
  const sidebarScriptsCount = document.getElementById('sidebar-scripts-count');
  const sidebarGhostsCount = document.getElementById('sidebar-ghosts-count');
  const totalAppsCount = document.getElementById('total-apps-count');
  const panelHeaderTitle = document.getElementById('panel-header-title');

  const appSearchInput = document.getElementById('app-search');
  const clearSearchBtn = document.getElementById('clear-search');

  const listActive = document.getElementById('list-active');
  const listScripts = document.getElementById('list-scripts');
  const listGhosts = document.getElementById('list-ghosts');

  const sidebarItems = document.querySelectorAll('.sidebar-item');

  const alertsContainer = document.getElementById('store-change-alerts') || document.getElementById('spy-alerts');
  const footerStatus = document.getElementById('footer-status');
  const rescanBtn = document.getElementById('rescan-btn');
  const restrictedUi = document.getElementById('restricted-ui');
  const restrictedTitle = document.getElementById('restricted-title');
  const restrictedMessage = document.getElementById('restricted-message');
  const restrictedRetryBtn = document.getElementById('restricted-retry-btn');
  const popoutBtn = document.getElementById('popout-btn');
  const versionTagEl = document.getElementById('version-tag');
  const toastEl = document.getElementById('toast');

  // Popup version comes from the manifest at runtime (B8), never hardcoded.
  if (versionTagEl) {
    try {
      versionTagEl.textContent = `v${chrome.runtime.getManifest().version}`;
    } catch (error) {}
  }

  // --- State ---
  let rawData = null;
  let activeCategory = 'active'; // 'active' | 'scripts' | 'ghosts'
  let searchQuery = '';
  let toastTimeout = null;
  let isScanning = false;
  let lastRenderFingerprint = '';
  let backgroundRefreshInFlight = false;

  // Extension settings (chrome.storage.local key 'wsa_settings').
  // Defaults match the options page: badge on, icon fetching on.
  let settings = { badgeEnabled: true, fetchIcons: true };

  // Category labels map
  const CATEGORY_LABELS = {
    active: 'Active Apps',
    scripts: 'Apps w/ Scripts',
    ghosts: 'Residual Ghosts'
  };

  // --- Toast Notification ---
  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2200);
  }

  // --- Target Tab Resolution (Supports both extension popup and popout window) ---
  async function resolveTargetTab() {
    const urlParams = new URLSearchParams(window.location.search);
    const paramTabId = urlParams.get('tabId');
    if (paramTabId) {
      try {
        const targetTab = await chrome.tabs.get(parseInt(paramTabId, 10));
        if (targetTab) return targetTab;
      } catch (error) {}
    }
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return activeTab || null;
  }

  // --- Sidebar Navigation ---
  function switchCategory(category) {
    activeCategory = category;

    // Update sidebar active state
    sidebarItems.forEach(item => {
      const isActive = item.getAttribute('data-category') === category;
      item.classList.toggle('active', isActive);
      item.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    // Update panel header title
    if (panelHeaderTitle) {
      panelHeaderTitle.textContent = CATEGORY_LABELS[category] || 'Active Apps';
    }

    // Show/hide the correct app list
    const lists = { active: listActive, scripts: listScripts, ghosts: listGhosts };
    Object.entries(lists).forEach(([key, el]) => {
      if (el) el.style.display = key === category ? 'grid' : 'none';
    });
  }

  // Bind sidebar click events
  sidebarItems.forEach(item => {
    item.addEventListener('click', () => {
      switchCategory(item.getAttribute('data-category'));
    });
  });

  // Pages the extension cannot run on: browser UI, the Chrome Web Store,
  // PDFs and other restricted schemes. Shown distinctly from "not a Shopify store" (U2).
  function isRestrictedPage(url) {
    if (!url) return true;
    const lower = url.toLowerCase();
    const restrictedSchemes = ['chrome://', 'chrome-extension://', 'edge://', 'about:', 'view-source:', 'devtools://', 'moz-extension://'];
    if (restrictedSchemes.some(scheme => lower.startsWith(scheme))) return true;
    try {
      const parsed = new URL(url);
      if (parsed.hostname === 'chromewebstore.google.com') return true;
      if (parsed.hostname === 'chrome.google.com' && parsed.pathname.toLowerCase().startsWith('/webstore')) return true;
      if (parsed.pathname.toLowerCase().endsWith('.pdf')) return true;
    } catch (error) {}
    return false;
  }

  // A cached audit is only valid for the storefront it was recorded on (B2).
  // Tab ids get reused across navigations, so the stored domain must match
  // the current tab's hostname (normalised the same way the detector stores it).
  function isCacheForCurrentDomain(cached, hostname) {
    if (!cached || !cached.results) return false;
    const cachedDomain = (cached.storeInfo && cached.storeInfo.domain) || '';
    return cachedDomain.toLowerCase() === (hostname || '').toLowerCase();
  }

  // Stale-while-revalidate (U1): ask the content script for a fresh scan
  // without wiping the cached cards. Fresh results replace the cache when
  // they arrive; a failed refresh simply leaves the cached results on screen.
  function refreshInBackground(tab) {
    if (!tab || !tab.id || isScanning || backgroundRefreshInFlight) return;
    backgroundRefreshInFlight = true;
    chrome.tabs.sendMessage(tab.id, { type: 'SCAN_REQUEST', force: true }, (response) => {
      backgroundRefreshInFlight = false;
      if (chrome.runtime.lastError) return;
      if (response && response.results) {
        rawData = {
          results: response.results,
          storeInfo: response.storeInfo || {}
        };
        renderAll();
      }
    });
  }

  // --- Storefront Audit Lifecycle ---
  async function loadOrScanStorefront(forceRefresh = false) {
    if (isScanning) return;

    const tab = await resolveTargetTab();
    if (!tab || !tab.id || !tab.url) {
      isScanning = false;
      showRestrictedState('restricted');
      return;
    }

    // Restricted pages can never be scanned — say so, instead of "Not a Shopify Storefront".
    if (isRestrictedPage(tab.url)) {
      isScanning = false;
      showRestrictedState('restricted');
      return;
    }

    let tabHostname = '';
    try {
      const url = new URL(tab.url);
      tabHostname = url.hostname;
      if (storeDomainEl) storeDomainEl.textContent = tabHostname;
    } catch (error) {
      if (storeDomainEl) storeDomainEl.textContent = 'Storefront';
    }

    const storageKey = `results_${tab.id}`;
    const domainKey = tabHostname ? `results_${tabHostname}` : '';

    // Fast path: Return cached audit results immediately if available for this storefront
    if (!forceRefresh) {
      try {
        const cacheData = await chrome.storage.local.get([storageKey, domainKey].filter(Boolean));
        const cached = cacheData[storageKey] || (domainKey ? cacheData[domainKey] : null);
        if (isCacheForCurrentDomain(cached, tabHostname)) {
          rawData = cached;
          renderAll();
          // Stale-while-revalidate: show the cache now, refresh behind it.
          refreshInBackground(tab);
          return;
        }
      } catch (error) {}
    }

    // Trigger a fresh storefront audit when cache is absent or explicitly requested
    isScanning = true;
    setLoadingState(true);

    // Send scan request directly to the page content script
    chrome.tabs.sendMessage(tab.id, { type: 'SCAN_REQUEST', force: forceRefresh }, async (response) => {
      isScanning = false;
      setLoadingState(false);

      if (!chrome.runtime.lastError && response && response.results) {
        rawData = {
          results: response.results,
          storeInfo: response.storeInfo || {}
        };
        renderAll();
        return;
      }

      // Fallback: Check local storage for cached results if content script response was missed
      try {
        const data = await chrome.storage.local.get([storageKey, domainKey].filter(Boolean));
        const cached = data[storageKey] || (domainKey ? data[domainKey] : null);
        if (isCacheForCurrentDomain(cached, tabHostname)) {
          rawData = cached;
          renderAll();
          return;
        }
      } catch (error) {}

      // If no valid Shopify data could be retrieved, show restricted state
      showRestrictedState();
    });
  }

  // --- Render All Sections ---
  function renderAll() {
    if (!rawData || !rawData.results) return;

    const { active = [], scripts = [], ghosts = [], growthStack, isShopify } = rawData.results;
    const storeInfo = rawData.storeInfo || {};
    const changes = rawData.changes || { added: [], removed: [] };

    // Gateway Check
    if (isShopify === false) {
      showRestrictedState();
      return;
    } else {
      if (restrictedUi) restrictedUi.style.display = 'none';
    }

    // Store Info Bar
    const myshopify = storeInfo.shop || '';
    if (myshopifyUrlEl) {
      myshopifyUrlEl.textContent = myshopify || '—';
    }
    if (themeNameEl) themeNameEl.textContent = storeInfo.theme || 'Custom Theme';
    if (growthStackEl) growthStackEl.textContent = growthStack || 'Standard Stack';

    // Check previous audit results to highlight newly detected apps
    if (alertsContainer) {
      alertsContainer.innerHTML = '';
      if (changes.added && changes.added.length > 0) {
        const names = changes.added.map(addedApp => addedApp.name).join(', ');
        alertsContainer.innerHTML = `
          <div class="alert-banner">
            <span>🚀</span>
            <span><strong>New Apps Detected:</strong> ${escapeHtml(names)}</span>
          </div>`;
      }
    }

    // Filter by Search Query
    const searchFilterQuery = searchQuery.toLowerCase().trim();
    const filterFn = (app) => {
      if (!searchFilterQuery) return true;
      const nameMatch = (app.name || '').toLowerCase().includes(searchFilterQuery);
      const categoryMatch = (app.category || '').toLowerCase().includes(searchFilterQuery);
      const methodMatch = Array.isArray(app.methods) && app.methods.some(method => (method || '').toLowerCase().includes(searchFilterQuery));
      const componentMatch = Array.isArray(app.components) && app.components.some(component => (component || '').toLowerCase().includes(searchFilterQuery));
      return nameMatch || categoryMatch || methodMatch || componentMatch;
    };

    const filteredActiveApps = active.filter(filterFn);
    const filteredScriptApps = scripts.filter(filterFn);
    const filteredGhostApps = ghosts.filter(filterFn);

    const totalFiltered = filteredActiveApps.length + filteredScriptApps.length + filteredGhostApps.length;
    const totalAll = active.length + scripts.length + ghosts.length;

    // Deduplication Fingerprint (B11): counts alone are not enough —
    // a background refresh that swaps WHICH apps are detected (same
    // counts) must still re-render, so the sorted app names are part
    // of the fingerprint.
    const renderStateFingerprint = JSON.stringify({
      storeDomain: (storeInfo.domain || '').toLowerCase(),
      activeCount: filteredActiveApps.length,
      scriptCount: filteredScriptApps.length,
      ghostCount: filteredGhostApps.length,
      appNames: [...filteredActiveApps, ...filteredScriptApps, ...filteredGhostApps].map(a => a.name || '').sort().join('|'),
      activeTheme: storeInfo.theme,
      searchQuery: searchFilterQuery,
      selectedCategory: activeCategory
    });
    if (renderStateFingerprint === lastRenderFingerprint && document.querySelector('.app-card')) {
      return;
    }
    lastRenderFingerprint = renderStateFingerprint;

    // Update Sidebar Counts
    if (sidebarActiveCount) sidebarActiveCount.textContent = filteredActiveApps.length;
    if (sidebarScriptsCount) sidebarScriptsCount.textContent = filteredScriptApps.length;
    if (sidebarGhostsCount) sidebarGhostsCount.textContent = filteredGhostApps.length;
    if (totalAppsCount) totalAppsCount.textContent = totalFiltered;

    // Update Footer Status
    if (footerStatus) {
      footerStatus.textContent = searchFilterQuery
        ? `${totalFiltered} of ${totalAll} apps matching "${searchFilterQuery}"`
        : `${totalAll} apps analyzed • Detection runs locally`;
    }

    // Render Lists
    renderAppList(listActive, filteredActiveApps, 'active', changes.added || []);
    renderAppList(listScripts, filteredScriptApps, 'script', []);
    renderAppList(listGhosts, filteredGhostApps, 'ghost', []);

    // Ensure correct panel is visible
    switchCategory(activeCategory);
  }

  // --- Render Individual App List ---
  function renderAppList(container, apps, type, addedApps = []) {
    if (!container) return;

    if (!apps || apps.length === 0) {
      const emptyLabel = type === 'active' ? 'No active theme app blocks'
        : type === 'script' ? 'No background script dependencies'
        : 'Clean storefront — no residual ghost snippets';
      const emptyIcon = type === 'active' ? '📦' : type === 'script' ? '⚡' : '✨';
      container.innerHTML = `
        <li class="empty-box">
          <span class="empty-icon">${emptyIcon}</span>
          <div>${emptyLabel}</div>
        </li>`;
      return;
    }

    container.innerHTML = apps.map((app) => {
      const name = app.name || 'Unknown App';
      const initial = name.charAt(0).toUpperCase();
      const isNew = addedApps.some(addedApp => addedApp.name === name);
      const icon = app.icon || null;
      const slug = app.slug || '';

      let signalText = 'Confirmed';
      if (type === 'active') signalText = isNew ? 'NEW' : 'Confirmed';
      else if (type === 'script') signalText = 'Script / CDN';
      else signalText = 'Ghost Snippet';

      // Store Link
      const storeUrl = app.slug
        ? `https://apps.shopify.com/${encodeURIComponent(app.slug)}`
        : `https://apps.shopify.com/search?q=${encodeURIComponent(name)}`;

      // Category
      const category = app.category || 'Ecommerce';

      // Detected Components / Scripts (if any)
      const componentsHtml = (Array.isArray(app.components) && app.components.length > 0) ? `
        <div class="components-row" title="Detected Components & Scripts">
          <span class="components-label">Scripts:</span>
          ${app.components.map(componentName => `<span class="component-pill" title="${escapeHtml(componentName)}">${escapeHtml(componentName)}</span>`).join('')}
        </div>` : '';

      return `
        <li class="app-card">
          <div class="card-top">
            <div class="app-main">
              <div class="app-avatar" data-slug="${escapeHtml(slug)}" data-name="${escapeHtml(name)}">
                ${icon && settings.fetchIcons ? `
                  <img src="${escapeHtml(icon)}" class="app-logo-img" alt="${escapeHtml(name)}" loading="lazy" />
                  <span class="app-avatar-fallback" style="display:none;">${escapeHtml(initial)}</span>
                ` : `
                  <span class="app-avatar-fallback">${escapeHtml(initial)}</span>
                `}
              </div>
              <div class="app-name-wrap">
                <span class="app-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
              </div>
            </div>
            <a href="${storeUrl}" target="_blank" rel="noopener noreferrer" class="store-link-btn" title="View on Shopify App Store">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                <polyline points="15 3 21 3 21 9"/>
                <line x1="10" y1="14" x2="21" y2="3"/>
              </svg>
            </a>
          </div>

          <div class="tags-row">
            <span class="category-pill">${escapeHtml(category)}</span>
            <span class="signal-pill">${signalText}</span>
          </div>

          ${componentsHtml}
        </li>`;
    }).join('');

    // Programmatic logo error handling (TOP4): MV3 CSP blocks inline onerror
    // attributes, so the handler is attached here instead — the same pattern
    // already used in loadMissingAppIcons. A failed logo hides itself and
    // reveals the letter fallback.
    container.querySelectorAll('img.app-logo-img').forEach((logoImage) => {
      const fallbackElement = logoImage.nextElementSibling;
      logoImage.onerror = () => {
        logoImage.style.display = 'none';
        if (fallbackElement) fallbackElement.style.display = 'flex';
      };
      // The image may already have failed before this handler was attached.
      if (logoImage.complete && logoImage.naturalWidth === 0) {
        logoImage.style.display = 'none';
        if (fallbackElement) fallbackElement.style.display = 'flex';
      }
    });

    loadMissingAppIcons(container);
  }

  // --- Dynamic On-Demand Logo Loader ---
  function loadMissingAppIcons(container) {
    // Icon fetching off (S1): never create logo <img> elements — letter fallback only.
    if (!container || !settings.fetchIcons) return;
    const avatarElements = container.querySelectorAll('.app-avatar:not([data-icon-loaded])');
    avatarElements.forEach(avatarElement => {
      const appSlug = avatarElement.getAttribute('data-slug') || '';
      const appName = avatarElement.getAttribute('data-name') || '';
      if ((!appSlug && !appName) || avatarElement.querySelector('img.app-logo-img')) return;
      avatarElement.setAttribute('data-icon-loaded', 'pending');
      try {
        chrome.runtime.sendMessage({ type: 'GET_APP_ICON', slug: appSlug, name: appName }, (response) => {
          if (chrome.runtime.lastError || !response || !response.success || !response.icon) {
            avatarElement.setAttribute('data-icon-loaded', 'failed');
            return;
          }
          avatarElement.setAttribute('data-icon-loaded', 'true');
          const fallbackElement = avatarElement.querySelector('.app-avatar-fallback');
          const logoImage = document.createElement('img');
          logoImage.className = 'app-logo-img';
          logoImage.alt = appName || '';
          logoImage.loading = 'lazy';
          logoImage.src = response.icon;
          logoImage.onerror = () => {
            logoImage.style.display = 'none';
            if (fallbackElement) fallbackElement.style.display = 'flex';
          };
          if (fallbackElement) fallbackElement.style.display = 'none';
          avatarElement.prepend(logoImage);
        });
      } catch (error) {
        avatarElement.setAttribute('data-icon-loaded', 'failed');
      }
    });
  }

  // --- Loading Skeleton & Progress Bar State ---
  function setLoadingState(loading) {
    if (scanProgress) {
      scanProgress.style.display = loading ? 'block' : 'none';
    }

    if (rescanBtn) {
      if (loading) {
        rescanBtn.classList.add('spinning');
        rescanBtn.setAttribute('disabled', 'true');
      } else {
        rescanBtn.classList.remove('spinning');
        rescanBtn.removeAttribute('disabled');
      }
    }

    if (loading) {
      if (restrictedUi) restrictedUi.style.display = 'none';
      const skeletonHtml = `
        <li class="skeleton-card"></li>
        <li class="skeleton-card"></li>
        <li class="skeleton-card"></li>
        <li class="skeleton-card"></li>
        <li class="skeleton-card"></li>
        <li class="skeleton-card"></li>
      `;
      if (listActive) listActive.innerHTML = skeletonHtml;
      if (listScripts) listScripts.innerHTML = skeletonHtml;
      if (listGhosts) listGhosts.innerHTML = skeletonHtml;
      if (footerStatus) footerStatus.textContent = 'Auditing storefront signals...';
    }
  }

  // --- Restricted / Non-Shopify State ---
  // reason: 'not-shopify' (a real page that is not a Shopify storefront) or
  // 'restricted' (a page the extension cannot run on at all, U2).
  function showRestrictedState(reason = 'not-shopify') {
    setLoadingState(false);
    if (restrictedUi) restrictedUi.style.display = 'flex';
    if (restrictedTitle) {
      restrictedTitle.textContent = reason === 'restricted' ? "Can't Run on This Page" : 'Not a Shopify Storefront';
    }
    if (restrictedMessage) {
      restrictedMessage.textContent = reason === 'restricted'
        ? 'Which Shopify App can’t run on browser pages like this one — Chrome pages, the Web Store, PDFs and other restricted pages. Open a Shopify storefront to run an audit.'
        : 'Which Shopify App analyzes Shopify theme architectures, active apps, script dependencies, and residual ghost snippets. Navigate to any active Shopify store to run an instant audit.';
    }
    if (listActive) listActive.innerHTML = '';
    if (listScripts) listScripts.innerHTML = '';
    if (listGhosts) listGhosts.innerHTML = '';
    if (sidebarActiveCount) sidebarActiveCount.textContent = '0';
    if (sidebarScriptsCount) sidebarScriptsCount.textContent = '0';
    if (sidebarGhostsCount) sidebarGhostsCount.textContent = '0';
    if (totalAppsCount) totalAppsCount.textContent = '0';
    if (themeNameEl) themeNameEl.textContent = '---';
    if (growthStackEl) growthStackEl.textContent = 'Non-Shopify';
    if (footerStatus) footerStatus.textContent = 'Storefront not recognized';
  }

  // --- Copy Markdown Export Report ---
  function copyMarkdownAudit() {
    if (!rawData || !rawData.results) {
      showToast('No audit data to export');
      return;
    }

    const { active = [], scripts = [], ghosts = [], growthStack } = rawData.results;
    const storeInfo = rawData.storeInfo || {};
    const domain = storeInfo.domain || 'store';
    const shop = storeInfo.shop || 'Unknown';
    const theme = storeInfo.theme || 'Unknown';
    const now = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

    let md = `# Which Shopify App — Store Intelligence Report\n\n`;
    md += `- **Store Domain**: ${domain}\n`;
    md += `- **MyShopify Domain**: ${shop}\n`;
    md += `- **Active Theme**: ${theme}\n`;
    md += `- **Architecture**: ${growthStack || 'Standard Stack'}\n`;
    md += `- **Audit Date**: ${now}\n\n`;

    md += `## 1. Confirmed Active Apps (${active.length})\n`;
    if (active.length > 0) {
      active.forEach(activeApp => {
        const componentsText = (Array.isArray(activeApp.components) && activeApp.components.length > 0) ? ` | Scripts: ${activeApp.components.join(', ')}` : '';
        md += `- **${activeApp.name}** (${activeApp.category || 'Ecommerce'}) — Signal: ${(activeApp.methods || []).join(', ')}${componentsText}\n`;
      });
    } else {
      md += `*None detected.*\n`;
    }

    md += `\n## 2. Apps Using Scripts / CDNs (${scripts.length})\n`;
    if (scripts.length > 0) {
      scripts.forEach(scriptApp => {
        md += `- **${scriptApp.name}** (${scriptApp.category || 'Ecommerce'}) — Signal: ${(scriptApp.methods || []).join(', ')}\n`;
      });
    } else {
      md += `*None detected.*\n`;
    }

    md += `\n## 3. Residual App Code (Ghost Remnants) (${ghosts.length})\n`;
    if (ghosts.length > 0) {
      ghosts.forEach(ghostApp => {
        md += `- **${ghostApp.name}** (${ghostApp.category || 'Ecommerce'}) — Orphaned snippet or container\n`;
      });
    } else {
      md += `*No residual code found. Clean storefront!*\n`;
    }

    md += `\n---\n*Generated by [Which Shopify App](https://chromewebstore.google.com/detail/which-shopify-app)*\n`;

    navigator.clipboard.writeText(md).then(() => {
      showToast('Markdown audit copied to clipboard!');
    }).catch(() => {
      showToast('Failed to copy audit');
    });
  }

  // --- Copy MyShopify Handle ---
  if (copyMyshopifyBtn) {
    copyMyshopifyBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const text = myshopifyUrlEl ? myshopifyUrlEl.textContent : '';
      if (text && text !== '—') {
        navigator.clipboard.writeText(text).then(() => {
          showToast(`Copied ${text}`);
        });
      }
    });
  }

  // --- Search Input Handlers ---
  if (appSearchInput) {
    appSearchInput.addEventListener('input', (event) => {
      searchQuery = event.target.value;
      if (clearSearchBtn) {
        clearSearchBtn.style.display = searchQuery ? 'block' : 'none';
      }
      lastRenderFingerprint = ''; // Force re-render on search
      renderAll();
    });
  }

  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', () => {
      if (appSearchInput) {
        appSearchInput.value = '';
        searchQuery = '';
        clearSearchBtn.style.display = 'none';
        appSearchInput.focus();
        lastRenderFingerprint = '';
        renderAll();
      }
    });
  }

  // --- Action Buttons ---
  if (rescanBtn) rescanBtn.addEventListener('click', () => loadOrScanStorefront(true));
  if (restrictedRetryBtn) restrictedRetryBtn.addEventListener('click', () => loadOrScanStorefront(true));
  if (quickExportBtn) quickExportBtn.addEventListener('click', copyMarkdownAudit);

  // --- Pop Out Button (U3) ---
  if (popoutBtn) {
    // Already running as a popout window (opened with ?tabId=): no need to pop out again.
    if (new URLSearchParams(window.location.search).get('tabId')) {
      popoutBtn.style.display = 'none';
    }
    popoutBtn.addEventListener('click', async () => {
      const tab = await resolveTargetTab();
      if (!tab || !tab.id) {
        showToast('No store tab to pop out');
        return;
      }
      const popupUrl = `${chrome.runtime.getURL('src/popup/popup.html')}?tabId=${tab.id}`;
      chrome.windows.create({ url: popupUrl, type: 'popup', width: 900, height: 650 });
    });
  }

  // --- Keyboard Shortcuts ---
  document.addEventListener('keydown', (event) => {
    // Press 'R' to rescan, only when the popup body itself has focus (U4) —
    // never while focus is on a button, link or input.
    if (event.key === 'r' && document.activeElement === document.body) {
      loadOrScanStorefront(true);
    }
    // Press '/' to focus search
    if (event.key === '/' && document.activeElement !== appSearchInput) {
      event.preventDefault();
      if (appSearchInput) appSearchInput.focus();
    }
  });

  // --- Helper: Escape HTML ---
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Load saved settings first, then run the initial audit load
  // (prefers cached results if available).
  chrome.storage.local.get('wsa_settings').then((stored) => {
    if (stored.wsa_settings) settings = { ...settings, ...stored.wsa_settings };
    loadOrScanStorefront(false);
  }).catch(() => {
    loadOrScanStorefront(false);
  });

  // Re-render if settings change from the options page while the popup is open.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.wsa_settings || !changes.wsa_settings.newValue) return;
    settings = { ...settings, ...changes.wsa_settings.newValue };
    lastRenderFingerprint = '';
    renderAll();
  });
});
