const captureAllToggle = document.getElementById('captureAll');
const tabListContainer = document.getElementById('tabList');

// Load settings
chrome.storage.local.get(['captureAll', 'blacklist'], (res) => {
  captureAllToggle.checked = !!res.captureAll;
  renderTabs(res.blacklist || []);
});

captureAllToggle.addEventListener('change', (e) => {
  chrome.storage.local.set({ captureAll: e.target.checked });
  chrome.runtime.sendMessage({ type: 'SYNC_NOW' });
});

async function renderTabs(blacklist) {
  const tabs = await chrome.tabs.query({});
  tabListContainer.innerHTML = '';

  tabs.forEach(tab => {
    const div = document.createElement('div');
    div.className = 'tab-item';
    
    const isBlacklisted = blacklist.includes(tab.url);
    
    div.innerHTML = `
      <input type="checkbox" ${isBlacklisted ? '' : 'checked'} data-url="${tab.url}">
      <span>${tab.title}</span>
    `;

    div.querySelector('input').addEventListener('change', (e) => {
      const url = e.target.getAttribute('data-url');
      chrome.storage.local.get(['blacklist'], (res) => {
        let currentBlacklist = res.blacklist || [];
        if (e.target.checked) {
          currentBlacklist = currentBlacklist.filter(u => u !== url);
        } else {
          if (!currentBlacklist.includes(url)) currentBlacklist.push(url);
        }
        chrome.storage.local.set({ blacklist: currentBlacklist });
        chrome.runtime.sendMessage({ type: 'SYNC_NOW' });
      });
    });

    tabListContainer.appendChild(div);
  });
}
