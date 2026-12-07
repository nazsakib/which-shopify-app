/**
 * Which Shopify App — Options Page Controller (Manifest V3)
 *
 * Settings live under chrome.storage.local key 'wsa_settings':
 *   { badgeEnabled: boolean, fetchIcons: boolean }
 * Defaults: both true. The background worker reads badgeEnabled before
 * updating the badge; the popup reads fetchIcons before loading logos.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const badgeToggle = document.getElementById('badge-toggle');
  const iconsToggle = document.getElementById('icons-toggle');
  const clearHistoryBtn = document.getElementById('clear-history-btn');
  const clearHistoryStatus = document.getElementById('clear-history-status');
  const versionEl = document.getElementById('options-version');

  const DEFAULT_SETTINGS = { badgeEnabled: true, fetchIcons: true };

  // Version comes from the manifest at runtime, never hardcoded.
  if (versionEl) {
    try {
      versionEl.textContent = `v${chrome.runtime.getManifest().version}`;
    } catch (error) {}
  }

  // Load current settings on open.
  let settings = { ...DEFAULT_SETTINGS };
  try {
    const stored = await chrome.storage.local.get('wsa_settings');
    if (stored.wsa_settings) settings = { ...DEFAULT_SETTINGS, ...stored.wsa_settings };
  } catch (error) {}
  if (badgeToggle) badgeToggle.checked = settings.badgeEnabled;
  if (iconsToggle) iconsToggle.checked = settings.fetchIcons;

  async function saveSettings(next) {
    settings = { ...settings, ...next };
    try {
      await chrome.storage.local.set({ wsa_settings: settings });
    } catch (error) {}
  }

  if (badgeToggle) {
    badgeToggle.addEventListener('change', () => saveSettings({ badgeEnabled: badgeToggle.checked }));
  }
  if (iconsToggle) {
    iconsToggle.addEventListener('change', () => saveSettings({ fetchIcons: iconsToggle.checked }));
  }

  // Clear scan history (handled by the background worker).
  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', () => {
      if (clearHistoryStatus) clearHistoryStatus.textContent = 'Clearing…';
      chrome.runtime.sendMessage({ type: 'CLEAR_HISTORY' }, (response) => {
        if (!clearHistoryStatus) return;
        if (chrome.runtime.lastError) {
          clearHistoryStatus.textContent = `Could not clear history: ${chrome.runtime.lastError.message}`;
          return;
        }
        clearHistoryStatus.textContent = response && response.ok
          ? 'Scan history cleared.'
          : 'Could not clear history.';
      });
    });
  }
});
