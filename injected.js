// Page-world hook: 拦截剪贴板写入并通过 postMessage 通知 content script
// 黄金原则: 永远不能让原始复制失败. 任何错误都吞掉, 原方法照常调用.

(function () {
  'use strict';

  if (window.__clipboardRulesInjected) return;
  window.__clipboardRulesInjected = true;

  function send(text, source) {
    if (typeof text !== 'string' || !text) return;
    try {
      window.postMessage({ type: '__CBR_CLIPBOARD_WRITE__', text, source }, '*');
    } catch (e) { /* never fail */ }
  }

  // ---------- Hook 1: navigator.clipboard.writeText ----------
  // 关键: 不能用 bind, 否则丢失内部 [[Brand]] check, 浏览器会抛 Illegal invocation.
  // 用 Reflect.apply 在调用时直接借用原 receiver.
  try {
    const proto = navigator.clipboard && Object.getPrototypeOf(navigator.clipboard);
    if (proto && typeof proto.writeText === 'function') {
      const origWriteText = proto.writeText;
      const wrapped = function writeText(text) {
        // 先尝试通知, 但绝对不能让通知失败影响原方法
        try { send(text, 'writeText'); } catch (e) { /* swallow */ }
        // 用 Reflect.apply 调原方法, 保留 this = navigator.clipboard
        return Reflect.apply(origWriteText, this, arguments);
      };
      // 直接在 instance 上覆盖 (不动 prototype, 减小副作用面)
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: wrapped,
        writable: true,
        configurable: true
      });
    }
  } catch (e) { /* ignore */ }

  // ---------- Hook 2: navigator.clipboard.write (ClipboardItem) ----------
  try {
    const proto = navigator.clipboard && Object.getPrototypeOf(navigator.clipboard);
    if (proto && typeof proto.write === 'function') {
      const origWrite = proto.write;
      const wrapped = function write(items) {
        // 先调原方法, 拿到 promise 再异步读取内容上报
        // 这样无论上报逻辑是否抛错, 都不影响复制成功
        const result = Reflect.apply(origWrite, this, arguments);
        // 异步抽取 text/plain 上报 (失败完全静默)
        Promise.resolve().then(async () => {
          try {
            if (!Array.isArray(items)) return;
            for (const item of items) {
              if (item && item.types && item.types.indexOf('text/plain') !== -1) {
                const blob = await item.getType('text/plain');
                const text = await blob.text();
                send(text, 'write');
                break;
              }
            }
          } catch (e) { /* never fail */ }
        });
        return result;
      };
      Object.defineProperty(navigator.clipboard, 'write', {
        value: wrapped,
        writable: true,
        configurable: true
      });
    }
  } catch (e) { /* ignore */ }

  // ---------- Hook 3: document.execCommand('copy' | 'cut') ----------
  // execCommand 没有 [[Brand]] 问题, 但仍坚持先调原方法再上报
  try {
    const origExec = document.execCommand;
    document.execCommand = function (cmd) {
      const result = Reflect.apply(origExec, this, arguments);
      try {
        if (cmd === 'copy' || cmd === 'cut') {
          const sel = window.getSelection && window.getSelection();
          const text = sel && sel.toString();
          if (text) send(text, 'execCommand');
        }
      } catch (e) { /* never fail */ }
      return result;
    };
  } catch (e) { /* ignore */ }
})();
