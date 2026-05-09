// Content script: 监听复制 + 注入 page-world hook + 弹 toast (含锚点)
(function () {
  'use strict';

  const Engine = window.RulesEngine;
  const Toast = window.ClipboardRulesToast;
  if (!Engine || !Toast) {
    console.warn('[ClipboardRules] 依赖未加载');
    return;
  }

  // ---------- 注入 page-world 脚本 ----------
  function injectPageWorldScript() {
    try {
      const url = chrome.runtime.getURL('injected.js');
      const script = document.createElement('script');
      script.src = url;
      script.async = false;
      script.onload = function () { script.remove(); };
      (document.head || document.documentElement).appendChild(script);
    } catch (e) {
      console.warn('[ClipboardRules] 注入失败:', e);
    }
  }
  injectPageWorldScript();

  // ---------- 配置 ----------
  let CONFIG = { enabled: true, rules: [] };
  function loadConfig() {
    chrome.storage.sync.get({ enabled: true, rules: [] }, (cfg) => { CONFIG = cfg; });
  }
  loadConfig();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.enabled || changes.rules)) loadConfig();
  });

  // ---------- 触发去重 ----------
  const TRIGGER_DEBOUNCE_MS = 1500;
  const lastTriggered = new Map();
  function shouldTrigger(ruleId, text) {
    const last = lastTriggered.get(ruleId);
    const now = Date.now();
    if (last && last.text === text && now - last.time < TRIGGER_DEBOUNCE_MS) return false;
    lastTriggered.set(ruleId, { text, time: now });
    return true;
  }

  // ---------- 鼠标位置 (锚点兜底) ----------
  let lastMouse = { x: window.innerWidth - 100, y: window.innerHeight - 100 };
  document.addEventListener('mousemove', (e) => {
    lastMouse = { x: e.clientX, y: e.clientY };
  }, { capture: true, passive: true });
  document.addEventListener('click', (e) => {
    lastMouse = { x: e.clientX, y: e.clientY };
  }, true);

  // ---------- 最近点击的按钮 (用于关联 writeText hook 和 click) ----------
  let lastClickedButton = null;
  let lastClickedAt = 0;
  const CLICK_BUTTON_TTL_MS = 1000;

  function getRecentClickedButton() {
    if (!lastClickedButton) return null;
    if (Date.now() - lastClickedAt > CLICK_BUTTON_TTL_MS) return null;
    // 如果元素已经从 DOM 移除, 也作废 (避免 getBoundingClientRect 返回 0)
    if (!document.body.contains(lastClickedButton)) return null;
    return lastClickedButton;
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('button, [role="button"], a, [data-clipboard-text]');
    if (!btn) {
      lastClickedButton = null;
      return;
    }
    lastClickedButton = btn;
    lastClickedAt = Date.now();
  }, true);

  // ---------- 选区矩形 (用于 Ctrl+C) ----------
  function getSelectionRect() {
    try {
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
      const range = sel.getRangeAt(0);
      const r = range.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    } catch (e) { return null; }
  }

  // ---------- 主处理 ----------
  const MAX_TEXT_LEN = 200;

  function processCopiedText(rawText, opts) {
    if (!CONFIG.enabled) return;
    if (!rawText) return;
    if (rawText.length > MAX_TEXT_LEN) return;

    const text = rawText.trim();
    const hostname = location.hostname;
    opts = opts || {};

    // 收集按钮上下文 (用于规则的 buttonAriaLabelMatch / buttonSelector 过滤)
    let buttonContext = null;
    const btnEl = opts.button || getRecentClickedButton();
    if (btnEl) {
      buttonContext = Engine.extractButtonContext(btnEl);
    }

    const matches = Engine.findMatches(text, hostname, CONFIG.rules, buttonContext);
    if (matches.length === 0) return;

    // 决定 toast 的锚点 (优先级: 调用方指定 > 按钮 > 选区 > 鼠标)
    const anchor = opts.anchor || (
      btnEl ? { type: 'element', element: btnEl }
        : opts.useSelection ? (function () {
            const r = getSelectionRect();
            return r ? { type: 'rect', rect: r } : { type: 'point', x: lastMouse.x, y: lastMouse.y };
          })()
        : { type: 'point', x: lastMouse.x, y: lastMouse.y }
    );

    for (const { rule, url } of matches) {
      if (!shouldTrigger(rule.id, text)) continue;

      if (rule.autoOpen) {
        openTab(url, rule.name);
      } else {
        Toast.showToast({
          ruleName: rule.name,
          matchedText: text,
          url,
          anchor,
          onOpen: () => openTab(url, rule.name)
        });
      }
    }
  }

  function openTab(url, ruleName) {
    chrome.runtime.sendMessage({ type: 'OPEN_RULE_TAB', url, ruleName: ruleName || '' });
  }

  // ---------- 触发路径 1: page-world clipboard hook ----------
  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    if (!e.data || e.data.type !== '__CBR_CLIPBOARD_WRITE__') return;
    if (typeof e.data.text !== 'string') return;
    // 锚点: 最近点击的按钮 (有的话)
    processCopiedText(e.data.text);
  });

  // ---------- 触发路径 2: <clipboard-copy> 事件 ----------
  document.addEventListener('clipboard-copy', (e) => {
    const el = e.target;
    if (!el) return;
    let text = el.getAttribute && el.getAttribute('value');
    if (!text) {
      const forId = el.getAttribute && el.getAttribute('for');
      if (forId) {
        const target = document.getElementById(forId);
        if (target) text = target.value || target.textContent || '';
      }
    }
    if (text) processCopiedText(text, { button: el });
    else setTimeout(tryReadClipboard, 50);
  }, true);

  // ---------- 触发路径 3: 'copy' 事件 (Ctrl/Cmd+C) ----------
  document.addEventListener('copy', (e) => {
    let text = '';
    try {
      text = (e.clipboardData || window.clipboardData).getData('text');
    } catch (err) { /* ignore */ }
    if (text) {
      processCopiedText(text, { useSelection: true });
    } else {
      setTimeout(tryReadClipboard, 50);
    }
  }, true);

  // ---------- 触发路径 4: data-clipboard-text ----------
  document.addEventListener('click', (e) => {
    const el = e.target.closest && e.target.closest('[data-clipboard-text]');
    if (!el) return;
    const directText = el.getAttribute('data-clipboard-text');
    if (directText) setTimeout(() => processCopiedText(directText, { button: el }), 10);
  }, true);

  async function tryReadClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) processCopiedText(text);
    } catch (err) { /* ignore */ }
  }
})();
