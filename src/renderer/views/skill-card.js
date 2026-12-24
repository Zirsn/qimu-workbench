import { esc, icon, categoryLabel, isBuiltinSkill, formatDateTime, formatBytes } from '../dom.js';

export function skillCard(skill, { busy = false } = {}) {
  const enabled = skill.installed && skill.enabled;
  const tags = (skill.tags || []).slice(0, 3);
  let actionHtml = '';
  if (busy) {
    actionHtml = `<button type="button" class="btn btn--sm btn--secondary" disabled><span class="spinner spinner--sm"></span>处理中…</button>`;
  } else if (!skill.installed) {
    actionHtml = `<button type="button" class="btn btn--sm btn--primary" data-action="install-skill" data-id="${esc(skill.id)}">${icon('download', 15)}安装</button>`;
  } else {
    const updateHtml = skill.hasUpdate
      ? `<button type="button" class="btn btn--sm btn--update" data-action="install-skill" data-id="${esc(skill.id)}">${icon('refresh', 13)}更新</button>`
      : '';
    actionHtml = enabled
      ? `${updateHtml}<button type="button" class="btn btn--sm btn--secondary" data-action="open-skill" data-id="${esc(skill.id)}">打开${icon('chevron-right', 14)}</button>`
      : `${updateHtml}<button type="button" class="btn btn--sm btn--secondary" data-action="enable-skill" data-id="${esc(skill.id)}">启用</button>`;
  }

  return `
    <article class="skill-card ${skill.installed ? 'is-installed' : ''} ${skill.installed && !skill.enabled ? 'is-disabled' : ''}" style="--accent:${esc(skill.accent)}">
      <button type="button" class="skill-card-main" data-action="skill-detail" data-id="${esc(skill.id)}" aria-label="查看 ${esc(skill.name)} 的详情">
        <div class="skill-card-top">
          <span class="skill-icon">${icon(skill.icon, 24)}</span>
          <span class="skill-version">v${esc(skill.version)}</span>
        </div>
        <h3 class="skill-card-name">${esc(skill.name)}</h3>
        <p class="skill-card-tagline">${esc(skill.tagline)}</p>
        <div class="skill-tags">
          ${tags.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}
          ${!isBuiltinSkill(skill) ? '<span class="tag tag--source">本地导入</span>' : ''}
          ${skill.hasUpdate ? '<span class="tag tag--update">可更新</span>' : ''}
        </div>
      </button>
      <footer class="skill-card-foot">
        <span class="skill-state ${enabled ? 'is-on' : ''} ${skill.installed && !enabled ? 'is-off' : ''}">
          ${skill.installed ? `<span class="state-dot"></span>${enabled ? '已安装' : '已停用'}` : categoryLabel(skill.category)}
        </span>
        <div class="skill-card-actions">${actionHtml}</div>
      </footer>
    </article>`;
}

export function skillDrawerHtml(skill, { busy = false, runtimes = {} } = {}) {
  const enabled = skill.installed && skill.enabled;
  const requires = skill.requires || [];
  const permissions = skill.permissions || [];
  const features = skill.features || [];

  let primaryAction = '';
  let secondaryActions = '';
  if (busy) {
    primaryAction = `<button type="button" class="btn btn--primary btn--wide" disabled><span class="spinner spinner--sm"></span>正在处理…</button>`;
  } else if (!skill.installed) {
    primaryAction = `<button type="button" class="btn btn--primary btn--wide" data-action="install-skill" data-id="${esc(skill.id)}" data-autofocus>${icon('download', 17)}${isBuiltinSkill(skill) ? '安装到工作台' : '安装技能'}</button>`;
  } else if (enabled) {
    primaryAction = `<button type="button" class="btn btn--primary btn--wide" data-action="open-skill" data-id="${esc(skill.id)}" data-autofocus>${icon('play', 16)}打开模块</button>`;
    secondaryActions = `
      <button type="button" class="btn btn--secondary" data-action="disable-skill" data-id="${esc(skill.id)}">${icon('power', 16)}停用</button>
      <button type="button" class="btn btn--ghost-danger" data-action="uninstall-skill" data-id="${esc(skill.id)}">${icon('trash', 16)}卸载</button>`;
  } else {
    primaryAction = `<button type="button" class="btn btn--primary btn--wide" data-action="enable-skill" data-id="${esc(skill.id)}" data-autofocus>${icon('power', 16)}启用技能</button>`;
    secondaryActions = `<button type="button" class="btn btn--ghost-danger" data-action="uninstall-skill" data-id="${esc(skill.id)}">${icon('trash', 16)}卸载</button>`;
  }

  return `
    <div class="drawer-head" style="--accent:${esc(skill.accent)}">
      <div class="drawer-top">
        <span class="eyebrow">${isBuiltinSkill(skill) ? '在线技能库' : '本地导入'} · ${categoryLabel(skill.category)}</span>
        <button type="button" class="icon-btn" data-action="close-drawer" aria-label="关闭详情">${icon('x', 19)}</button>
      </div>
      <div class="drawer-identity">
        <span class="skill-icon skill-icon--lg">${icon(skill.icon, 30)}</span>
        <div class="drawer-identity-text">
          <h2>${esc(skill.name)}</h2>
          <p class="drawer-tagline">${esc(skill.tagline)}</p>
        </div>
      </div>
      <div class="drawer-meta">
        <span>v${esc(skill.version)}</span>
        <span>${esc(skill.author)}</span>
        <span>${formatBytes(skill.size)}</span>
        ${skill.hasUpdate ? '<span class="tag tag--update">可更新</span>' : ''}
      </div>
    </div>
    ${skill.hasUpdate && !busy ? `
    <div class="drawer-update">
      <span class="drawer-update-icon">${icon('refresh', 17)}</span>
      <div>
        <strong>技能库里有新版本</strong>
        <p>已安装 v${esc(skill.installedVersion || '')}，可更新到 v${esc(skill.version)}。</p>
      </div>
      <button type="button" class="btn btn--sm btn--primary" data-action="install-skill" data-id="${esc(skill.id)}">${icon('download', 14)}更新</button>
    </div>` : ''}
    <div class="drawer-body">
      <section class="drawer-section">
        <h3>关于这个模块</h3>
        <p class="drawer-desc">${esc(skill.description)}</p>
      </section>
      ${features.length ? `
      <section class="drawer-section">
        <h3>它能做什么</h3>
        <ul class="feature-list">
          ${features.map((item) => `<li>${icon('check', 16)}<span>${esc(item)}</span></li>`).join('')}
        </ul>
      </section>` : ''}
      ${requires.length ? `
      <section class="drawer-section">
        <h3>本机环境（可选）</h3>
        <div class="req-list">
          ${requires.map((req) => {
            const rt = runtimes[req.runtime];
            const ok = Boolean(rt?.available);
            return `
            <div class="req-row ${ok ? 'is-ready' : ''}">
              <span class="req-status">${icon(ok ? 'check-circle' : 'alert-circle', 18)}</span>
              <div class="req-text">
                <strong>${esc(req.label || rt?.name || req.runtime)}</strong>
                <span>${ok ? `已检测到 ${esc(rt.name || req.runtime)} ${esc(rt.version || '')}` : '尚未在这台电脑上检测到，不影响下载与使用'}</span>
              </div>
              ${ok ? '<span class="pill pill--success">已检测到</span>' : '<button type="button" class="text-btn" data-action="go-runtime" data-runtime="' + esc(req.runtime) + '">去检测</button>'}
            </div>`;
          }).join('')}
        </div>
        ${requires.some((req) => !runtimes[req.runtime]?.available) ? '<p class="drawer-hint">可以先安装模块并下载安装包。装好开发环境后，到“偏好设置”重新检测，或手动指定路径即可。</p>' : ''}
      </section>` : ''}
      <section class="drawer-section">
        <h3>权限与数据</h3>
        <div class="permission-box">
          <div class="permission-row">
            <span class="permission-icon">${icon('shield', 18)}</span>
            <div>
              <strong>${permissions.includes('download:file') ? '下载安装包到本机' : '不申请额外权限'}</strong>
              <p>${permissions.includes('download:file')
                ? '允许将模块清单中列出的官方安装包下载到本机下载文件夹，并在你点击后打开安装程序或所在位置。模块本身不能直接联网，也不会自动运行安装包。'
                : '此模块的界面运行在独立沙箱中，不会直接访问工作台界面或其他模块。'}</p>
            </div>
          </div>
          <div class="permission-row">
            <span class="permission-icon">${icon('folder', 18)}</span>
            <div>
              <strong>本地数据空间</strong>
              <p>设置与进度保存在仅属于这个模块的数据文件中，最多 512 KB，卸载时会一并清理。</p>
            </div>
          </div>
        </div>
      </section>
      <section class="drawer-section drawer-section--meta">
        <h3>模块信息</h3>
        <dl class="meta-grid">
          <div><dt>版本</dt><dd>v${esc(skill.version)}</dd></div>
          <div><dt>大小</dt><dd>${formatBytes(skill.size)}</dd></div>
          <div><dt>来源</dt><dd>${isBuiltinSkill(skill) ? 'GitHub 技能库' : '本地技能包'}</dd></div>
          <div><dt>作者</dt><dd>${esc(skill.author)}</dd></div>
          ${skill.installedAt ? `<div><dt>安装于</dt><dd>${formatDateTime(skill.installedAt)}</dd></div>` : ''}
          <div><dt>技能 ID</dt><dd><code>${esc(skill.id)}</code></dd></div>
        </dl>
      </section>
    </div>
    <div class="drawer-foot">
      ${primaryAction}
      ${secondaryActions ? `<div class="drawer-foot-secondary">${secondaryActions}</div>` : ''}
    </div>`;
}
