// 规则引擎: 共享给 content script 和 options 页使用
// v2: 增加 buttonContext 匹配 (CSS selector + aria-label 正则)

(function () {
  'use strict';

  /** hostname 域名匹配 (支持子域名) */
  function matchDomain(hostname, domains, excludeDomains) {
    hostname = (hostname || '').toLowerCase().trim();
    const hit = (list) => (list || []).some((d) => {
      d = (d || '').toLowerCase().trim();
      if (!d) return false;
      return hostname === d || hostname.endsWith('.' + d);
    });
    if (hit(excludeDomains)) return false;
    if (!domains || domains.length === 0) return true;
    return hit(domains);
  }

  function compileRegex(pattern, flags) {
    try { return new RegExp(pattern, flags || ''); }
    catch (e) { return null; }
  }

  /**
   * 渲染 URL 模板. 支持 {$0}-{$9} 占位符
   * 选择性 encodeURIComponent: 保留分支名常用字符 (- _ . / 等)
   */
  function renderTemplate(template, matchResult) {
    if (!template || !matchResult) return '';
    return template.replace(/\{\$(\d)\}/g, (_, idx) => {
      const v = matchResult[Number(idx)];
      if (v == null) return '';
      return v.replace(/[#?&\s]/g, encodeURIComponent);
    });
  }

  /**
   * 检查 buttonContext 是否满足规则要求
   * - rule.buttonSelector: CSS selector, 要求按钮自身或祖先匹配
   * - rule.buttonAriaLabelMatch: 正则, 要求按钮的"语义文本"包含匹配
   * 都没填 → 通过 (不约束)
   * 没有 buttonContext (例如手动 Ctrl+C) 但规则填了要求 → 不通过
   */
  function matchButtonContext(rule, btnCtx) {
    const hasSelector = rule.buttonSelector && rule.buttonSelector.trim();
    const hasAriaMatch = rule.buttonAriaLabelMatch && rule.buttonAriaLabelMatch.trim();
    if (!hasSelector && !hasAriaMatch) return true;

    // 规则要求按钮特征但是没有按钮上下文 (比如是 Ctrl+C 选区复制) → 不通过
    if (!btnCtx) return false;

    if (hasSelector) {
      const selectors = rule.buttonSelector;
      const matchedSel = (btnCtx.matchedSelectors || []).some((s) => s === selectors)
        || tryMatchSelector(btnCtx, selectors);
      if (!matchedSel) return false;
    }

    if (hasAriaMatch) {
      const re = compileRegex(rule.buttonAriaLabelMatch, 'i');
      if (!re) return false;
      if (!re.test(btnCtx.semanticText || '')) return false;
    }
    return true;
  }

  // 尝试用 selector 在 btnCtx 上做 matches() 检查
  // btnCtx 在 content script 端会附带原始 element 引用, options 页测试时只有静态信息
  function tryMatchSelector(btnCtx, selector) {
    try {
      if (btnCtx.element && typeof btnCtx.element.matches === 'function') {
        if (btnCtx.element.matches(selector)) return true;
        // 也允许 selector 命中祖先 (例如 selector="article button")
        if (btnCtx.element.closest && btnCtx.element.closest(selector)) return true;
      }
    } catch (e) { return false; }
    return false;
  }

  /**
   * 主入口: 给定 text + hostname + (可选) buttonContext, 找出所有命中的规则
   * buttonContext = { element?, semanticText, ariaLabel, ariaLabelledByText, title }
   */
  function findMatches(text, hostname, rules, buttonContext) {
    if (!text || !rules || rules.length === 0) return [];
    const trimmed = text.trim();
    if (!trimmed) return [];

    const results = [];
    for (const rule of rules) {
      if (!rule.enabled) continue;
      if (!matchDomain(hostname, rule.domains, rule.excludeDomains)) continue;
      if (!matchButtonContext(rule, buttonContext)) continue;

      const re = compileRegex(rule.pattern, rule.flags);
      if (!re) continue;

      const m = trimmed.match(re);
      if (!m) continue;

      const url = renderTemplate(rule.urlTemplate, m);
      if (!url) continue;

      results.push({ rule, matchResult: m, url });
    }
    return results;
  }

  function validateRule(rule) {
    const errors = [];
    if (!rule.name || !rule.name.trim()) errors.push('规则名称不能为空');
    if (!rule.pattern || !rule.pattern.trim()) errors.push('正则表达式不能为空');
    else if (!compileRegex(rule.pattern, rule.flags)) errors.push('正则表达式语法错误');
    if (!rule.urlTemplate || !rule.urlTemplate.trim()) errors.push('URL 模板不能为空');
    else if (!/^https?:\/\//i.test(rule.urlTemplate)) {
      errors.push('URL 模板必须以 http:// 或 https:// 开头');
    }
    if (rule.buttonAriaLabelMatch && rule.buttonAriaLabelMatch.trim()) {
      if (!compileRegex(rule.buttonAriaLabelMatch, 'i')) {
        errors.push('按钮 aria-label 正则语法错误');
      }
    }
    // CSS selector 校验 (在没有 document 的环境跳过, 比如 node 测试)
    if (rule.buttonSelector && rule.buttonSelector.trim() && typeof document !== 'undefined') {
      try {
        document.querySelector(rule.buttonSelector);
      } catch (e) {
        errors.push('按钮 CSS selector 语法错误: ' + e.message);
      }
    }
    return errors;
  }

  /**
   * 工具: 给定一个 DOM 元素, 提取它的"语义文本"
   * 用于按钮 aria-label 匹配. 结合 aria-label / aria-labelledby / title / 父级 tooltip
   */
  function extractButtonContext(element) {
    if (!element) return null;
    const ctx = {
      element,
      ariaLabel: element.getAttribute('aria-label') || '',
      title: element.getAttribute('title') || '',
      ariaLabelledByText: '',
      semanticText: ''
    };
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const ids = labelledBy.split(/\s+/).filter(Boolean);
      const texts = ids.map((id) => {
        const el = document.getElementById(id);
        if (!el) return '';
        return el.getAttribute('aria-label') || el.textContent || '';
      });
      ctx.ariaLabelledByText = texts.join(' ').trim();
    }
    // 兜底: 按钮自身的 textContent 也算
    const ownText = (element.textContent || '').trim();
    ctx.semanticText = [
      ctx.ariaLabel,
      ctx.ariaLabelledByText,
      ctx.title,
      ownText
    ].filter(Boolean).join(' | ');
    return ctx;
  }

  const api = {
    matchDomain, compileRegex, renderTemplate, findMatches, validateRule,
    matchButtonContext, extractButtonContext
  };

  if (typeof window !== 'undefined') window.RulesEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
