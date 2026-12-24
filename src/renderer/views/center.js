import { esc, icon } from '../dom.js';
import { skillCard } from './skill-card.js';

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'installed', label: '已安装' },
  { id: 'code', label: '编程' },
  { id: 'games', label: '棋牌' },
  { id: 'tools', label: '效率' }
];

function matchesFilter(skill, filter, tokens) {
  if (filter === 'installed' && !skill.installed) return false;
  if (['code', 'games', 'tools'].includes(filter) && skill.category !== filter) return false;
  if (!tokens.length) return true;
  const haystack = [
    skill.name,
    skill.tagline,
    skill.description,
    (skill.tags || []).join(' '),
    (skill.features || []).join(' '),
    skill.author,
    skill.id
  ].join(' ').toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function renderCenter(root, ctx) {
  const { state } = ctx;
  if (!state.centerFilter) state.centerFilter = { category: 'all', query: '' };
  const filter = state.centerFilter;
  if (!FILTERS.some((item) => item.id === filter.category)) filter.category = 'all';

  const counts = {
    all: state.skills.length,
    installed: state.skills.filter((skill) => skill.installed).length,
    code: state.skills.filter((skill) => skill.category === 'code').length,
    games: state.skills.filter((skill) => skill.category === 'games').length,
    tools: state.skills.filter((skill) => skill.category === 'tools').length
  };

  root.innerHTML = `
    <div class="page page--center">
      <header class="page-head">
        <div>
          <p class="eyebrow">技能中心</p>
          <h1>让工作台长出新的能力</h1>
          <p class="page-lead">挑选需要的模块，一键装进工作台。每个技能独立运行，不想要了也可以随时卸载。</p>
        </div>
        <div class="page-head-actions">
          <button type="button" class="btn btn--secondary" data-action="import-skill">${icon('upload', 17)}导入技能包</button>
        </div>
      </header>

      <div class="catalog-bar">
        <div class="filter-tabs" role="tablist" aria-label="按分类筛选技能">
          ${FILTERS.map((item) => `
            <button type="button" class="filter-tab ${filter.category === item.id ? 'is-active' : ''}" role="tab"
              aria-selected="${filter.category === item.id}" data-filter="${item.id}">
              ${esc(item.label)}<span>${counts[item.id]}</span>
            </button>`).join('')}
        </div>
        <label class="search-box">
          ${icon('search', 17)}
          <input id="skill-search" type="search" autocomplete="off" spellcheck="false"
            placeholder="搜索技能、标签或功能" aria-label="搜索技能" value="${esc(filter.query)}">
        </label>
      </div>

      <div id="catalog-grid" class="skills-grid" aria-live="polite"></div>

      <div class="catalog-note">
        <span class="catalog-note-icon">${icon('package', 21)}</span>
        <div class="catalog-note-text">
          <strong>也可以把自己的工具装进来。</strong>
          <p>技能包是一份 ZIP 文件，包含界面与逻辑。导入后，它会像内置技能一样出现在工作台里，并在沙箱中运行。</p>
        </div>
        <button type="button" class="text-btn" data-action="show-package-guide">了解技能包${icon('chevron-right', 15)}</button>
      </div>
    </div>`;

  const grid = root.querySelector('#catalog-grid');
  const searchInput = root.querySelector('#skill-search');
  const tabs = [...root.querySelectorAll('.filter-tab')];

  function updateCatalog() {
    const tokens = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const visible = state.skills.filter((skill) => matchesFilter(skill, filter.category, tokens));
    if (!visible.length) {
      grid.innerHTML = `
        <div class="empty-state empty-state--grid">
          <span class="empty-icon">${icon('search', 24)}</span>
          <h3>没有找到匹配的技能</h3>
          <p>换个关键词，或者清空筛选看看全部内置技能。</p>
          <button type="button" class="btn btn--secondary btn--sm" data-action="clear-catalog-filter">清空筛选</button>
        </div>`;
      return;
    }
    grid.innerHTML = visible.map((skill) => skillCard(skill, { busy: state.busySkill === skill.id })).join('');
  }

  function updateTabs() {
    tabs.forEach((tab) => {
      const active = tab.dataset.filter === filter.category;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      filter.category = tab.dataset.filter;
      updateTabs();
      updateCatalog();
    });
  });

  searchInput.addEventListener('input', () => {
    filter.query = searchInput.value;
    updateCatalog();
  });

  updateCatalog();
}

export function renderSidebar(sidebar, ctx) {
  const { state } = ctx;
  const enabled = state.skills.filter((skill) => skill.installed && skill.enabled);
  const installedCount = state.skills.filter((skill) => skill.installed).length;
  const catalogCount = state.skills.filter((skill) => skill.source !== 'imported').length;

  const navItem = (view, label, iconName, extra = '') => {
    const active = state.view === view;
    return `
      <button type="button" class="nav-item ${active ? 'is-active' : ''}" data-action="navigate" data-view="${view}" ${active ? 'aria-current="page"' : ''}>
        ${icon(iconName, 19)}<span class="nav-label">${esc(label)}</span>${extra}
      </button>`;
  };

  sidebar.innerHTML = `
    <div class="sidebar-brand">
      <div class="brand-row">
        <span class="brand-mark"><span class="brand-leaf"></span></span>
        <span class="brand-name">栖木</span>
        <span class="brand-en">QIMU</span>
      </div>
      <p class="brand-tagline">把需要的，装进工作台。</p>
    </div>

    <nav class="sidebar-nav" aria-label="主要导航">
      <p class="nav-heading">工作台</p>
      ${navItem('home', '首页', 'home')}
      ${navItem('center', '技能中心', 'grid', `<span class="nav-badge">${catalogCount}</span>`)}
      ${navItem('activity', '使用记录', 'clock')}
      ${navItem('settings', '偏好设置', 'sliders')}
    </nav>

    <div class="sidebar-modules">
      <p class="nav-heading">我的模块<span class="nav-heading-count">${installedCount}</span></p>
      <div class="module-nav-list">
        ${enabled.length ? enabled.map((skill) => {
          const active = state.view === `skill:${skill.id}`;
          return `
            <button type="button" class="nav-item nav-item--module ${active ? 'is-active' : ''}" data-action="navigate" data-view="skill:${esc(skill.id)}" style="--accent:${esc(skill.accent)}" ${active ? 'aria-current="page"' : ''}>
              <span class="nav-module-icon">${icon(skill.icon, 17)}</span>
              <span class="nav-label">${esc(skill.name)}</span>
              <span class="nav-dot"></span>
            </button>`;
        }).join('') : `
          <div class="module-nav-empty">
            <span class="module-nav-empty-icon">${icon('puzzle', 18)}</span>
            <p>这里还空着。<br>去技能中心安装第一个模块吧。</p>
          </div>`}
      </div>
      ${installedCount > enabled.length ? `<p class="module-nav-note">另有 ${installedCount - enabled.length} 个技能已停用，可在技能中心重新启用。</p>` : ''}
    </div>

    <div class="sidebar-foot">
      <p class="sidebar-version">栖木 v${esc(state.app?.version || '1.1.0')} · 模块工作台</p>
    </div>`;
}
