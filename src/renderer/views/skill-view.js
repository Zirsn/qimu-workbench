import { esc, icon } from '../dom.js';

function nonce() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 在宿主中挂载一个已安装并启用的技能。
 * 同一个技能已经挂载时保持 iframe 不重建，避免丢失技能内部状态。
 */
export function renderSkillView(root, ctx, { force = false } = {}) {
  const id = ctx.state.view.startsWith('skill:') ? ctx.state.view.slice('skill:'.length) : '';
  const skill = ctx.state.skills.find((item) => item.id === id && item.installed && item.enabled);

  if (!skill) {
    root.classList.remove('view-root--skill');
    delete root.dataset.renderedSkill;
    ctx.activeSkill = null;
    root.innerHTML = `
      <div class="page page--unavailable">
        <div class="panel panel--empty">
          <div class="empty-state">
            <span class="empty-icon">${icon('puzzle', 24)}</span>
            <h3>这个模块现在打不开</h3>
            <p>它可能已被停用或卸载。回到技能中心，可以重新启用或安装它。</p>
            <button type="button" class="btn btn--primary" data-action="navigate" data-view="center">返回技能中心${icon('arrow-right', 16)}</button>
          </div>
        </div>
      </div>`;
    return;
  }

  root.classList.add('view-root--skill');
  if (!force && root.dataset.renderedSkill === id && root.querySelector('.skill-frame')) {
    return;
  }

  ctx.activeSkill = {
    id,
    token: nonce(),
    skillName: skill.name,
    loaded: false,
    origin: `qimu-skill://${id}`
  };
  root.dataset.renderedSkill = id;

  root.innerHTML = `
    <div class="page page--skill">
      <div class="skill-toolbar">
        <div class="skill-toolbar-title">
          <span class="skill-toolbar-icon" style="--accent:${esc(skill.accent)}">${icon(skill.icon, 17)}</span>
          <strong>${esc(skill.name)}</strong>
          <span class="skill-toolbar-tag">${icon('puzzle', 13)}已安装模块</span>
        </div>
        <div class="skill-toolbar-actions">
          <span class="skill-toolbar-hint">${icon('shield', 14)}独立沙箱中打开</span>
          <button type="button" class="btn btn--xs btn--ghost" data-action="reload-skill">${icon('refresh', 14)}重新载入</button>
        </div>
      </div>
      <div class="skill-frame-wrap">
        <div class="skill-loading" id="skill-loading">
          <span class="spinner"></span>
          <p>正在打开 ${esc(skill.name)}…</p>
        </div>
        <iframe class="skill-frame" id="skill-frame"
          title="${esc(skill.name)}"
          src="${esc(skill.entryUrl)}"
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
          allow="clipboard-write; fullscreen"
          referrerpolicy="no-referrer"></iframe>
      </div>
    </div>`;

  const frame = root.querySelector('#skill-frame');
  const token = ctx.activeSkill.token;
  frame.addEventListener('load', () => {
    const loading = root.querySelector('#skill-loading');
    if (ctx.activeSkill?.token === token) ctx.activeSkill.loaded = true;
    if (loading) {
      loading.classList.add('is-hidden');
      window.setTimeout(() => loading.remove(), 280);
    }
  });
}
