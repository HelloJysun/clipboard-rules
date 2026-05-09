// Service worker

importScripts('defaults.js');

// 首次安装: 种入默认规则
chrome.runtime.onInstalled.addListener((details) => {
  chrome.storage.sync.get({ enabled: null, rules: null }, (cfg) => {
    const updates = {};
    if (cfg.enabled === null) updates.enabled = true;
    if (cfg.rules === null) updates.rules = DEFAULT_RULES;
    if (Object.keys(updates).length > 0) {
      chrome.storage.sync.set(updates);
    }
  });

  // 首次安装时打开 options 页, 让用户看到规则
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage();
  }
});

// content script 请求开 tab
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'OPEN_RULE_TAB' && msg.url) {
    chrome.tabs.create({ url: msg.url, active: true }, (tab) => {
      sendResponse({ ok: true, tabId: tab && tab.id });
    });
    return true; // async
  }
});
