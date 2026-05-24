const SYNC_URL = 'http://127.0.0.1:13370/api/browser/state';

// Periodically sync tabs
setInterval(syncTabs, 5000);

// Listen for immediate sync requests from popup
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SYNC_NOW') syncTabs();
});

async function syncTabs() {
  try {
    const settings = await chrome.storage.local.get(['captureAll', 'blacklist']);
    const captureAll = !!settings.captureAll;
    const blacklist = settings.blacklist || [];

    const tabs = await chrome.tabs.query({});
    const devTabs = tabs
      .filter(tab => {
        if (!tab.url) return false;
        if (blacklist.includes(tab.url)) return false;
        if (captureAll) return true;
        return isDevUrl(tab.url);
      })
      .map(tab => ({
        url: tab.url,
        title: tab.title,
        id: tab.id
      }));

    if (devTabs.length > 0) {
      await fetch(SYNC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tabs: devTabs, timestamp: Date.now() })
      });
    }
  } catch (e) {
    // Server might be down, ignore
  }
}

function isDevUrl(url) {
  if (!url) return false;
  const devPatterns = [
    'localhost',
    '127.0.0.1',
    'github.com',
    'stackoverflow.com',
    'docs.',
    '.io',
    'vercel.app',
    'netlify.app'
  ];
  return devPatterns.some(pattern => url.includes(pattern));
}

// Watch for tab updates for immediate sync
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete') {
    syncTabs();
  }
});

chrome.tabs.onRemoved.addListener(() => {
  syncTabs();
});
