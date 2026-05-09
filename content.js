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
  // 关键: 在 click 时就把按钮上下文 "拍快照" 存下来.
  // 不能只存 element 引用 — React 在 onClick 后可能立刻卸载按钮 (替换成 Copied! 状态),
  // 等 writeText hook 异步回到 content script 时, element 已经不在 DOM 里了.
  let lastClickSnapshot = null;
  const CLICK_TTL_MS = 1500;

  function snapshotButton(btn) {
    if (!btn) return null;
    let rect = null;
    try {
      const r = btn.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        rect = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      }
    } catch (e) { /* ignore */ }

    // 提取语义文本 (用于规则的 buttonAriaLabelMatch 匹配)
    let ctx = null;
    try {
      ctx = Engine.extractButtonContext(btn);
    } catch (e) { /* ignore */ }

    // 把 element 也存下, 给规则的 buttonSelector 检查用 (这步在 click 当下 DOM 还在)
    return {
      element: btn,           // 可能稍后已 detached, 但不影响 selector 检查 (matches/closest 不要求在 document 里)
      semanticContext: ctx,   // 已经是字符串, 不依赖 element 后续状态
      rect: rect,             // 已经是数值, 不依赖 element 后续状态
      time: Date.now()
    };
  }

  function getRecentClick() {
    if (!lastClickSnapshot) return null;
    if (Date.now() - lastClickSnapshot.time > CLICK_TTL_MS) return null;
    return lastClickSnapshot;
  }

  // 用 mousedown 而不是 click 捕获 — 因为有些 React 复制按钮在 click 阶段就同步触发 writeText 然后立刻卸载,
  // 而 mousedown 比 click 更早, 我们抢在 React 之前拍快照
  document.addEventListener('mousedown', (e) => {
    const btn = e.target && e.target.closest &&
                e.target.closest('button, [role="button"], a, [data-clipboard-text], clipboard-copy');
    if (!btn) return;  // 不要清空: 用户点空白区域不该让上一次按钮上下文失效
    lastClickSnapshot = snapshotButton(btn);
  }, true);

  // click 也保留一份, 兜底 (键盘 Enter 触发的不会有 mousedown)
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest &&
                e.target.closest('button, [role="button"], a, [data-clipboard-text], clipboard-copy');
    if (!btn) return;
    lastClickSnapshot = snapshotButton(btn);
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

    // 收集按钮上下文.
    // 优先级: 调用方传的 button > 最近点击的快照
    // 注意: 用快照里预先提取好的 semanticContext, 不依赖 element 当前是否还在 DOM
    let buttonContext = null;
    let anchorElement = null;
    let anchorRect = null;

    if (opts.button) {
      // 路径 2/4 直接传入按钮元素 (clipboard-copy 事件 / data-clipboard-text)
      buttonContext = Engine.extractButtonContext(opts.button);
      anchorElement = opts.button;
    } else {
      const snap = getRecentClick();
      if (snap) {
        // 用快照里的 semanticContext (拍快照时就提取好了)
        buttonContext = snap.semanticContext;
        // 关键: buttonContext.element 仍指向原节点 (即使 detached, selector 检查也 OK,
        // 但 anchor 定位要用快照时的 rect, 不能再去问 detached 元素)
        anchorElement = snap.element;
        anchorRect = snap.rect;
      }
    }

    const matches = Engine.findMatches(text, hostname, CONFIG.rules, buttonContext);
    if (matches.length === 0) return;

    // 决定 toast 的锚点 (优先级: 调用方指定 > 按钮快照 rect > 按钮当前 rect > 选区 > 鼠标)
    let anchor = opts.anchor;
    if (!anchor) {
      if (anchorRect) {
        // 用 click 时拍的 rect (按钮可能已经卸载, 但当时位置已知)
        anchor = { type: 'rect', rect: anchorRect };
      } else if (anchorElement && document.body.contains(anchorElement)) {
        anchor = { type: 'element', element: anchorElement };
      } else if (opts.useSelection) {
        const r = getSelectionRect();
        anchor = r ? { type: 'rect', rect: r } : { type: 'point', x: lastMouse.x, y: lastMouse.y };
      } else {
        anchor = { type: 'point', x: lastMouse.x, y: lastMouse.y };
      }
    }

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
  // 注意: 不要做 e.source !== window 检查 — content script 跑在 isolated world,
  // 它的 window 跟 page-world 的 window 是不同对象, 这个比较会误判, 把消息全过滤掉.
  // 我们靠唯一的 type 字符串识别即可.
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== '__CBR_CLIPBOARD_WRITE__') return;
    if (typeof e.data.text !== 'string') return;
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
