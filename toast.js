// 紧凑型 toast: 显示在锚点附近 (按钮/选区/光标)
// 自动避让视口边缘, hover 暂停倒计时, 多个 toast 时垂直堆叠

(function () {
  'use strict';

  const AUTO_DISMISS_MS = 8000;
  const ANCHOR_OFFSET = 8;       // 距离锚点的距离
  const VIEWPORT_MARGIN = 8;     // 距离视口边缘的距离
  const STACK_GAP = 6;           // 多个 toast 之间的间距
  const TOAST_W = 320;           // 配合 CSS 的 max-width
  const STACK_RECT_KEY = '__cbrRect';

  // 跟踪当前活动 toast (用于堆叠定位)
  const activeToasts = new Set();

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * 给定锚点元素或锚点矩形, 计算 toast 应该放在哪
   * 优先级:
   *   1. 锚点正下方 (左对齐)
   *   2. 视口右下方放不下 → 翻到锚点上方
   *   3. 锚点右侧放不下 → 右对齐
   * 返回 {top, left} (fixed 定位用的视口坐标)
   */
  function computePosition(anchorRect, toastSize) {
    const { width: tw, height: th } = toastSize;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 默认放锚点下方, 与锚点左边对齐
    let top = anchorRect.bottom + ANCHOR_OFFSET;
    let left = anchorRect.left;
    let direction = 'bottom';

    // 上下方向避让
    if (top + th + VIEWPORT_MARGIN > vh) {
      // 下方放不下, 翻到上方
      const flippedTop = anchorRect.top - th - ANCHOR_OFFSET;
      if (flippedTop >= VIEWPORT_MARGIN) {
        top = flippedTop;
        direction = 'top';
      } else {
        // 上下都放不下 (锚点占满视口高度, 罕见) → 强行放下方并钉在视口底部
        top = Math.max(VIEWPORT_MARGIN, vh - th - VIEWPORT_MARGIN);
      }
    }

    // 左右方向避让
    if (left + tw + VIEWPORT_MARGIN > vw) {
      // 右边超出, 改成右对齐
      left = Math.max(VIEWPORT_MARGIN, anchorRect.right - tw);
    }
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;

    return { top, left, direction };
  }

  /**
   * 解决堆叠: 如果新 toast 跟现有 toast 重叠, 往下推
   */
  function resolveStacking(rect) {
    const candidates = Array.from(activeToasts)
      .map((t) => t[STACK_RECT_KEY])
      .filter(Boolean)
      .sort((a, b) => a.top - b.top);

    let { top, left, height, width } = rect;
    for (const r of candidates) {
      const horizOverlap = !(left + width < r.left || r.left + r.width < left);
      const vertOverlap = !(top + height < r.top || r.top + r.height < top);
      if (horizOverlap && vertOverlap) {
        top = r.top + r.height + STACK_GAP;
      }
    }
    // 如果堆叠后超过视口底部, 钉在底部 (仍然让位给最新的)
    if (top + height + VIEWPORT_MARGIN > window.innerHeight) {
      top = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
    }
    return { top, left };
  }

  /**
   * 从 anchor 信息派生一个 DOMRect
   * anchor 可以是: { type: 'element', element } | { type: 'rect', rect } |
   *                { type: 'point', x, y } | null/undefined → fallback 到右下角
   */
  function resolveAnchorRect(anchor) {
    if (anchor) {
      if (anchor.type === 'element' && anchor.element) {
        try {
          const r = anchor.element.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }
        } catch (e) { /* fallthrough */ }
      }
      if (anchor.type === 'rect' && anchor.rect) {
        return anchor.rect;
      }
      if (anchor.type === 'point') {
        return {
          top: anchor.y, bottom: anchor.y, left: anchor.x, right: anchor.x
        };
      }
    }
    // Fallback: 视口右下角
    return {
      top: window.innerHeight - 20,
      bottom: window.innerHeight - 20,
      left: window.innerWidth - 20,
      right: window.innerWidth - 20
    };
  }

  /**
   * showToast({ ruleName, matchedText, url, anchor, onOpen, onDismiss })
   *   anchor: 见 resolveAnchorRect
   */
  function showToast(opts) {
    const { ruleName, matchedText, url, onOpen, onDismiss, anchor } = opts || {};

    const toast = document.createElement('div');
    toast.className = 'cbr-toast';
    toast.style.setProperty('--cbr-duration', AUTO_DISMISS_MS + 'ms');
    toast.innerHTML = `
      <div class="cbr-toast-row1">
        <span class="cbr-toast-rule" title="${escapeHtml(ruleName || '')}">⚡ ${escapeHtml(ruleName || '匹配规则')}</span>
        <button class="cbr-toast-close" type="button" aria-label="关闭">×</button>
      </div>
      <div>
        <span class="cbr-toast-matched" title="${escapeHtml(matchedText)}">${escapeHtml(matchedText)}</span>
      </div>
      <div class="cbr-toast-url" title="${escapeHtml(url)}">${escapeHtml(url)}</div>
      <div class="cbr-toast-actions">
        <button class="cbr-toast-btn cbr-toast-btn-primary" type="button">打开 →</button>
        <button class="cbr-toast-btn cbr-toast-btn-secondary" type="button">忽略</button>
      </div>
      <div class="cbr-toast-progress"><div class="cbr-toast-progress-bar"></div></div>
    `;

    // 先放进 DOM 但保持不可见, 量出尺寸后再定位
    toast.style.visibility = 'hidden';
    toast.style.top = '0px';
    toast.style.left = '0px';
    document.body.appendChild(toast);

    const rect0 = toast.getBoundingClientRect();
    const toastSize = { width: rect0.width || TOAST_W, height: rect0.height };

    const anchorRect = resolveAnchorRect(anchor);
    const { top, left, direction } = computePosition(anchorRect, toastSize);

    // 堆叠避让
    const stacked = resolveStacking({
      top, left, width: toastSize.width, height: toastSize.height
    });

    toast.style.top = stacked.top + 'px';
    toast.style.left = stacked.left + 'px';
    toast.style.visibility = '';
    toast.classList.add('cbr-toast-anchor-' + direction);
    toast[STACK_RECT_KEY] = {
      top: stacked.top, left: stacked.left,
      width: toastSize.width, height: toastSize.height
    };
    activeToasts.add(toast);

    // 动画入场
    requestAnimationFrame(() => toast.classList.add('cbr-toast-visible'));

    // 计时器
    let dismissed = false;
    let timer = null;
    function startTimer(ms) {
      clearTimeout(timer);
      timer = setTimeout(() => dismiss('timeout'), ms);
    }
    startTimer(AUTO_DISMISS_MS);

    function dismiss(reason) {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timer);
      activeToasts.delete(toast);
      toast.classList.remove('cbr-toast-visible');
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 160);
      if (reason !== 'open' && typeof onDismiss === 'function') onDismiss();
    }

    toast.querySelector('.cbr-toast-close').addEventListener('click', () => dismiss('close'));
    toast.querySelector('.cbr-toast-btn-secondary').addEventListener('click', () => dismiss('ignore'));
    toast.querySelector('.cbr-toast-btn-primary').addEventListener('click', () => {
      if (typeof onOpen === 'function') onOpen();
      dismiss('open');
    });

    // hover 暂停, 离开后给一个短倒计时
    toast.addEventListener('mouseenter', () => clearTimeout(timer));
    toast.addEventListener('mouseleave', () => {
      if (!dismissed) startTimer(2500);
    });
  }

  window.ClipboardRulesToast = { showToast };
})();
