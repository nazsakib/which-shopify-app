// DevTools network listener — SUPPLEMENTARY source only (review fix A10).
// It fires solely while DevTools is open on the inspected tab, so network
// detection must not depend on it: the detector engine also catches
// late-loaded scripts via performance.getEntriesByType('resource') in
// scanPerformanceResources(), which works with DevTools closed. This
// listener is kept as an extra, real-time feed while DevTools is open.
chrome.devtools.network.onRequestFinished.addListener((request) => {
  const url = request.request.url;

  // Exclude simple data URIs to reduce overhead
  if (url.startsWith('data:')) return;

  chrome.tabs.sendMessage(chrome.devtools.inspectedWindow.tabId, {
    type: 'NETWORK_REQUEST',
    url: url
  }).catch(() => {
    // Content script might not be loaded yet, ignore safely
  });
});
