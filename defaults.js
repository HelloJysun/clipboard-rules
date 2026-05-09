// 默认规则 + 预设模板

const DEFAULT_RULES = [
  {
    id: 'preset-moego-grey',
    name: 'MoeGo grey 环境',
    enabled: true,
    pattern: '^(bugfix|feature)-(.+)$',
    flags: '',
    domains: ['github.com'],
    excludeDomains: [],
    urlTemplate: 'https://{$2}-grey-go.t2.moego.dev',
    autoOpen: false,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  }
];

const PRESET_TEMPLATES = [
  {
    name: 'MoeGo grey 环境 (任何复制)',
    pattern: '^(bugfix|feature)-(.+)$',
    flags: '',
    domains: ['github.com'],
    excludeDomains: [],
    urlTemplate: 'https://{$2}-grey-go.t2.moego.dev',
    autoOpen: false,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  },
  {
    name: 'MoeGo grey - 仅限 PR 头部分支按钮',
    pattern: '^(bugfix|feature)-(.+)$',
    flags: '',
    domains: ['github.com'],
    excludeDomains: [],
    urlTemplate: 'https://{$2}-grey-go.t2.moego.dev',
    autoOpen: true,
    buttonSelector: '',
    buttonAriaLabelMatch: 'Copy.*branch.*name.*to clipboard'
  },
  {
    name: 'Jira issue 跳转',
    pattern: '^([A-Z]+-\\d+)$',
    flags: '',
    domains: [],
    excludeDomains: [],
    urlTemplate: 'https://moego.atlassian.com/browse/{$1}',
    autoOpen: false,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  },
  {
    name: 'GitHub PR #编号',
    pattern: '^#(\\d+)$',
    flags: '',
    domains: ['github.com'],
    excludeDomains: [],
    urlTemplate: 'https://github.com/MoeGolibrary/moego/pull/{$1}',
    autoOpen: false,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  },
  {
    name: 'Git commit hash → 提交详情',
    pattern: '^([0-9a-f]{7,40})$',
    flags: 'i',
    domains: ['github.com'],
    excludeDomains: [],
    urlTemplate: 'https://github.com/MoeGolibrary/moego/commit/{$1}',
    autoOpen: false,
    buttonSelector: '',
    buttonAriaLabelMatch: ''
  }
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DEFAULT_RULES, PRESET_TEMPLATES };
}
