import { esc, icon } from '../dom.js';

const RUNTIME_COPY = {
  java: {
    icon: 'coffee',
    name: 'Java 开发环境',
    description: '用于检测本机已安装的 JDK。还没有安装？可以打开 Java 工坊获取安装包。'
  },
  python: {
    icon: 'terminal',
    name: 'Python 运行环境',
    description: '用于检测本机已安装的 Python。还没有安装？可以打开 Python 工坊获取安装包。'
  }
};

function runtimeRow(id, runtime, settings) {
  const copy = RUNTIME_COPY[id];
  const custom = Boolean(settings?.runtimePaths?.[id]);
  const path = id === 'java' ? runtime?.javaPath : runtime?.path;
  const statusDetail = runtime?.available
    ? `${runtime.version} · ${path || runtime.home || runtime.command || ''}`
    : (runtime?.detail || runtime?.hint || '尚未检测到可用环境。');

  return `
    <div class="runtime-row ${runtime?.available ? 'is-ready' : ''}">
      <span class="runtime-icon">${icon(copy.icon, 22)}</span>
      <div class="runtime-info">
        <div class="runtime-title-line">
          <h3>${copy.name}</h3>
          <span class="status-badge ${runtime?.available ? 'is-ready' : 'is-missing'}">
            <span class="status-dot"></span>${runtime?.available ? '已就绪' : '未检测到'}
          </span>
        </div>
        <p class="runtime-desc">${copy.description}</p>
        <p class="runtime-detail" title="${esc(statusDetail)}">${esc(statusDetail)}</p>
      </div>
      <div class="runtime-actions">
        <button type="button" class="btn btn--sm btn--secondary" data-action="choose-runtime" data-runtime="${id}">
          ${icon('folder', 15)}${custom ? '更换位置' : '选择路径'}
        </button>
        ${custom ? `<button type="button" class="btn btn--sm btn--ghost" data-action="reset-runtime" data-runtime="${id}">恢复自动检测</button>` : ''}
      </div>
    </div>`;
}

export function renderSettings(root, ctx) {
  const { state } = ctx;
  const settings = state.settings || {};
  const runtimes = state.runtimes || {};

  root.innerHTML = `
    <div class="page page--settings">
      <header class="page-head">
        <div>
          <p class="eyebrow">偏好设置</p>
          <h1>让工作台更合你的习惯</h1>
          <p class="page-lead">本机环境、启动方式与本地数据，都在这里安静地管理。</p>
        </div>
        <div class="page-head-actions">
          <button type="button" class="btn btn--secondary" data-action="refresh-runtimes">${icon('refresh', 16)}重新检测环境</button>
        </div>
      </header>

      <div class="settings-layout">
        <div class="settings-main">
          <section class="panel settings-card">
            <div class="panel-heading">
              <span class="panel-icon">${icon('terminal', 20)}</span>
              <div>
                <h2>本机环境</h2>
                <p>栖木只负责检测你电脑上已有的 JDK 与 Python，方便你确认环境是否安装成功。它不会静默安装，也不会替你运行代码。</p>
              </div>
            </div>
            <div class="runtime-list">
              ${runtimeRow('java', runtimes.java || {}, settings)}
              ${runtimeRow('python', runtimes.python || {}, settings)}
            </div>
            <div class="inline-tip">
              ${icon('lightbulb', 17)}
              <p>没有检测到环境不影响下载、棋牌与计时等技能。下载并安装完成后，回到这里点击“重新检测环境”即可。</p>
            </div>
          </section>

          <section class="panel settings-card">
            <div class="panel-heading">
              <span class="panel-icon">${icon('sliders', 20)}</span>
              <div>
                <h2>工作台习惯</h2>
                <p>几个小开关，让每次打开栖木都更顺手。</p>
              </div>
            </div>
            <div class="toggle-list">
              <label class="toggle-row">
                <span class="toggle-copy">
                  <strong>启动时回到上次打开的位置</strong>
                  <small>关闭后，每次启动都从首页开始。</small>
                </span>
                <input type="checkbox" class="toggle-input" data-setting="rememberLastView" ${settings.rememberLastView ? 'checked' : ''}>
                <span class="toggle-ui" aria-hidden="true"></span>
              </label>
              <label class="toggle-row">
                <span class="toggle-copy">
                  <strong>卸载前先确认</strong>
                  <small>避免误删一个正在使用或已经积累数据的模块。</small>
                </span>
                <input type="checkbox" class="toggle-input" data-setting="confirmUninstall" ${settings.confirmUninstall ? 'checked' : ''}>
                <span class="toggle-ui" aria-hidden="true"></span>
              </label>
            </div>
          </section>

          <section class="panel settings-card">
            <div class="panel-heading">
              <span class="panel-icon">${icon('folder', 20)}</span>
              <div>
                <h2>数据与存储</h2>
                <p>技能文件、偏好设置、棋局与笔记都保存在本机数据目录中，方便你随时查看或备份。</p>
              </div>
            </div>
            <div class="data-path">
              <code title="${esc(state.app?.dataDir || '')}">${esc(state.app?.dataDir || '—')}</code>
              <button type="button" class="btn btn--sm btn--secondary" data-action="open-data-dir">${icon('folder', 15)}打开数据目录</button>
            </div>
            <p class="fine-print">卸载某个技能时，它在数据目录里的文件与本地存储会一并移除；其他技能的数据不受影响。</p>
          </section>
        </div>

        <aside class="settings-aside">
          <section class="about-card">
            <span class="about-mark"><span class="brand-leaf"></span></span>
            <p class="eyebrow">栖木 QIMU</p>
            <h2>安静、克制，<br>按需生长。</h2>
            <p>一个安静、按需生长的模块工作台。默认保持简单，需要什么能力，就安装对应的技能。</p>
            <dl class="about-facts">
              <div><dt>版本</dt><dd>v${esc(state.app?.version || '1.1.0')}</dd></div>
              <div><dt>数据</dt><dd>仅保存在本机</dd></div>
              <div><dt>技能</dt><dd>${state.skills.length} 个可用</dd></div>
            </dl>
            <button type="button" class="text-btn" data-action="show-package-guide">了解技能包格式${icon('chevron-right', 15)}</button>
          </section>
        </aside>
      </div>
    </div>`;
}
