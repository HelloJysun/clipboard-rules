const toggle = document.getElementById('toggle');
const ruleCount = document.getElementById('rule-count');
const ruleEnabled = document.getElementById('rule-enabled');

function refresh() {
  chrome.storage.sync.get({ enabled: true, rules: [] }, (cfg) => {
    toggle.checked = !!cfg.enabled;
    ruleCount.textContent = cfg.rules.length;
    ruleEnabled.textContent = cfg.rules.filter((r) => r.enabled).length;
  });
}
refresh();

toggle.addEventListener('change', () => {
  chrome.storage.sync.set({ enabled: toggle.checked });
});

document.getElementById('open-options').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') refresh();
});
