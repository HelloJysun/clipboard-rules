// Options 页逻辑

const Engine = window.RulesEngine;

// state
let state = {
  enabled: true,
  rules: []
};

// ---------- 工具 ----------
function uuid() {
  return 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function $(sel) { return document.querySelector(sel); }
function $$(sel) { return Array.from(document.querySelectorAll(sel)); }

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseList(str) {
  return (str || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------- storage ----------
function load() {
  return new Promise((resolve) => {
    chrome.storage.sync.get({ enabled: true, rules: [] }, (cfg) => {
      state = cfg;
      resolve();
    });
  });
}

function save() {
  return new Promise((resolve) => {
    chrome.storage.sync.set(state, () => resolve());
  });
}

// ---------- 渲染 ----------
function renderAll() {
  $('#global-enabled').checked = !!state.enabled;
  $('#global-status').textContent = state.enabled ? '已启用' : '已停用';
  renderRules();
  renderTest();
}

function renderRules() {
  const list = $('#rules-list');
  const empty = $('#rules-empty');
  list.innerHTML = '';

  if (!state.rules || state.rules.length === 0) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  state.rules.forEach((rule, idx) => {
    const item = document.createElement('div');
    item.className = 'rule-item' + (rule.enabled ? '' : ' disabled');
    const domains = (rule.domains && rule.domains.length) ? rule.domains.join(', ') : '<i>全站</i>';
    const exclude = (rule.excludeDomains && rule.excludeDomains.length) ? rule.excludeDomains.join(', ') : '';
    const hasBtnFilter = !!(rule.buttonSelector || rule.buttonAriaLabelMatch);
    item.innerHTML = `
      <label class="switch" title="启用/停用">
        <input type="checkbox" data-action="toggle" data-idx="${idx}" ${rule.enabled ? 'checked' : ''} />
        <span class="slider"></span>
      </label>
      <div class="rule-main">
        <div class="rule-name">
          ${escapeHtml(rule.name)}
          ${rule.autoOpen ? '<span class="rule-badge rule-badge-warn">自动打开</span>' : ''}
          ${hasBtnFilter ? '<span class="rule-badge">按钮过滤</span>' : ''}
        </div>
        <div class="rule-meta">
          <span><span class="rule-meta-label">匹配:</span> <code>${escapeHtml(rule.pattern)}${rule.flags ? '/' + escapeHtml(rule.flags) : ''}</code></span>
          <span><span class="rule-meta-label">→</span> <code>${escapeHtml(rule.urlTemplate)}</code></span>
          <span><span class="rule-meta-label">作用域:</span> ${domains}</span>
          ${exclude ? `<span><span class="rule-meta-label">排除:</span> ${escapeHtml(exclude)}</span>` : ''}
          ${rule.buttonAriaLabelMatch ? `<span><span class="rule-meta-label">按钮 aria:</span> <code>${escapeHtml(rule.buttonAriaLabelMatch)}</code></span>` : ''}
          ${rule.buttonSelector ? `<span><span class="rule-meta-label">按钮 selector:</span> <code>${escapeHtml(rule.buttonSelector)}</code></span>` : ''}
        </div>
      </div>
      <div class="rule-actions">
        <button class="btn btn-sm" data-action="edit" data-idx="${idx}">编辑</button>
        <button class="btn btn-sm btn-danger" data-action="delete" data-idx="${idx}">删除</button>
      </div>
    `;
    list.appendChild(item);
  });
}

function renderTest() {
  const text = $('#test-input').value.trim();
  const host = $('#test-host').value.trim();
  const btnAria = $('#test-btn-aria').value.trim();
  const out = $('#test-result');
  out.innerHTML = '';
  if (!text) return;

  // 构造一个仅含语义文本的 buttonContext (没有 element)
  // 这样规则里的 buttonAriaLabelMatch 能测; buttonSelector 测不了 (没真实 DOM)
  const btnCtx = btnAria ? {
    element: null,
    semanticText: btnAria,
    ariaLabel: btnAria,
    title: '',
    ariaLabelledByText: ''
  } : null;

  const matches = Engine.findMatches(text, host || '', state.rules, btnCtx);

  if (matches.length === 0) {
    out.innerHTML = `<div class="test-result-item no-match">没有规则命中。${host ? '' : '<br>(没填 hostname → 仅匹配"全站作用域"的规则)'}</div>`;
    return;
  }

  matches.forEach(({ rule, url }) => {
    const div = document.createElement('div');
    div.className = 'test-result-item';
    div.innerHTML = `
      <b>✓ ${escapeHtml(rule.name)}</b> 命中
      → <code>${escapeHtml(url)}</code>
    `;
    out.appendChild(div);
  });
}

// ---------- 列表交互 ----------
$('#rules-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const idx = Number(btn.dataset.idx);

  if (action === 'edit') {
    openEditModal(idx);
  } else if (action === 'delete') {
    if (!confirm(`确认删除规则 "${state.rules[idx].name}" ?`)) return;
    state.rules.splice(idx, 1);
    await save();
    renderRules();
    renderTest();
  } else if (action === 'toggle') {
    state.rules[idx].enabled = btn.checked;
    save().then(renderRules).then(renderTest);
  }
});

// ---------- 全局开关 ----------
$('#global-enabled').addEventListener('change', async (e) => {
  state.enabled = e.target.checked;
  await save();
  $('#global-status').textContent = state.enabled ? '已启用' : '已停用';
});

// ---------- 测试输入 ----------
$('#test-input').addEventListener('input', renderTest);
$('#test-host').addEventListener('input', renderTest);
$('#test-btn-aria').addEventListener('input', renderTest);

// ---------- 编辑/新建 modal ----------
let editingIdx = -1; // -1 = 新建

function openEditModal(idx) {
  editingIdx = idx;
  const rule = idx >= 0 ? state.rules[idx] : {
    name: '',
    pattern: '',
    flags: '',
    urlTemplate: '',
    domains: [],
    excludeDomains: [],
    autoOpen: false,
    enabled: true,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  };

  $('#modal-title').textContent = idx >= 0 ? '编辑规则' : '新建规则';
  $('#f-name').value = rule.name || '';
  $('#f-pattern').value = rule.pattern || '';
  $('#f-flags').value = rule.flags || '';
  $('#f-url').value = rule.urlTemplate || '';
  $('#f-domains').value = (rule.domains || []).join(', ');
  $('#f-exclude').value = (rule.excludeDomains || []).join(', ');
  $('#f-auto-open').checked = !!rule.autoOpen;
  $('#f-btn-selector').value = rule.buttonSelector || '';
  $('#f-btn-aria').value = rule.buttonAriaLabelMatch || '';
  // 如果有按钮特征, 默认展开高级区
  const adv = document.querySelector('.advanced-section');
  if (adv) adv.open = !!(rule.buttonSelector || rule.buttonAriaLabelMatch);
  $('#modal-error').classList.add('hidden');
  $('#modal').classList.remove('hidden');
  $('#f-name').focus();
}

function closeEditModal() {
  $('#modal').classList.add('hidden');
  editingIdx = -1;
}

$('#btn-add').addEventListener('click', () => openEditModal(-1));
$('#modal-cancel').addEventListener('click', closeEditModal);
$('#modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeEditModal();
});

$('#modal-save').addEventListener('click', async () => {
  const draft = {
    id: editingIdx >= 0 ? state.rules[editingIdx].id : uuid(),
    name: $('#f-name').value.trim(),
    pattern: $('#f-pattern').value,
    flags: $('#f-flags').value.trim(),
    urlTemplate: $('#f-url').value.trim(),
    domains: parseList($('#f-domains').value),
    excludeDomains: parseList($('#f-exclude').value),
    autoOpen: $('#f-auto-open').checked,
    enabled: editingIdx >= 0 ? state.rules[editingIdx].enabled : true,
    buttonSelector: $('#f-btn-selector').value.trim(),
    buttonAriaLabelMatch: $('#f-btn-aria').value.trim()
  };

  const errors = Engine.validateRule(draft);
  if (errors.length > 0) {
    const el = $('#modal-error');
    el.textContent = errors.join('; ');
    el.classList.remove('hidden');
    return;
  }

  if (editingIdx >= 0) {
    state.rules[editingIdx] = draft;
  } else {
    state.rules.push(draft);
  }
  await save();
  closeEditModal();
  renderRules();
  renderTest();
});

// ---------- 预设模板 ----------
$('#btn-presets').addEventListener('click', () => {
  const list = $('#preset-list');
  list.innerHTML = '';
  PRESET_TEMPLATES.forEach((tpl, i) => {
    const div = document.createElement('div');
    div.className = 'preset-item';
    div.innerHTML = `
      <div class="preset-item-info">
        <div class="preset-item-name">${escapeHtml(tpl.name)}</div>
        <div class="preset-item-tpl">${escapeHtml(tpl.pattern)} → ${escapeHtml(tpl.urlTemplate)}</div>
      </div>
      <button class="btn btn-sm btn-primary" data-tpl-idx="${i}">添加</button>
    `;
    list.appendChild(div);
  });
  $('#preset-modal').classList.remove('hidden');
});

$('#preset-close').addEventListener('click', () => {
  $('#preset-modal').classList.add('hidden');
});
$('#preset-modal').addEventListener('click', (e) => {
  if (e.target.id === 'preset-modal') $('#preset-modal').classList.add('hidden');

  const btn = e.target.closest('[data-tpl-idx]');
  if (!btn) return;
  const tpl = PRESET_TEMPLATES[Number(btn.dataset.tplIdx)];
  state.rules.push({
    id: uuid(),
    enabled: true,
    ...tpl
  });
  save().then(renderRules).then(renderTest);
  $('#preset-modal').classList.add('hidden');
});

// ---------- 导入/导出 ----------
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ rules: state.rules }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'clipboard-rules.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('#btn-import').addEventListener('click', () => $('#import-file').click());

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  try {
    const data = JSON.parse(text);
    const incoming = Array.isArray(data) ? data : data.rules;
    if (!Array.isArray(incoming)) throw new Error('JSON 格式不对, 应为 {rules: [...]}');

    // 合并: 已有同 id 的规则覆盖, 否则追加
    const existingIds = new Set(state.rules.map((r) => r.id));
    let added = 0, updated = 0;
    for (const r of incoming) {
      if (!r || typeof r !== 'object') continue;
      if (!r.id) r.id = uuid();
      if (typeof r.enabled !== 'boolean') r.enabled = true;

      const idx = state.rules.findIndex((x) => x.id === r.id);
      if (idx >= 0) { state.rules[idx] = r; updated++; }
      else { state.rules.push(r); added++; }
    }
    await save();
    renderRules();
    renderTest();
    alert(`导入完成: 新增 ${added} 条, 更新 ${updated} 条`);
  } catch (err) {
    alert('导入失败: ' + err.message);
  }
  e.target.value = '';
});

// ---------- 启动 ----------
load().then(renderAll);

// 监听 storage 变化, 比如其它窗口改了规则
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  load().then(renderAll);
});
