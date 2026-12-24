import { esc, icon, formatDateTime, formatRelative } from '../dom.js';

const TYPE_META = {
  install: { icon: 'download', label: '安装', tone: 'green' },
  update: { icon: 'refresh', label: '更新', tone: 'amber' },
  import: { icon: 'upload', label: '导入', tone: 'green' },
  uninstall: { icon: 'trash', label: '卸载', tone: 'muted' },
  enable: { icon: 'power', label: '启用', tone: 'green' },
  disable: { icon: 'power', label: '停用', tone: 'muted' },
  skill: { icon: 'leaf', label: '动态', tone: 'brown' }
};

export function renderActivity(root, ctx) {
  const { state } = ctx;
  const activities = state.activities || [];

  root.innerHTML = `
    <div class="page page--activity">
      <header class="page-head">
        <div>
          <p class="eyebrow">使用记录</p>
          <h1>每一次调整，都有迹可循</h1>
          <p class="page-lead">这里记录你在栖木里的安装、导入、启停与卸载。记录只保存在这台电脑。</p>
        </div>
        <div class="page-head-actions">
          <span class="record-count">${icon('clock', 16)}${activities.length ? `最近 ${activities.length} 条动态` : '暂无动态'}</span>
        </div>
      </header>

      ${activities.length ? `
        <section class="panel activity-panel">
          <ol class="activity-list">
            ${activities.map((item) => {
              const meta = TYPE_META[item.type] || TYPE_META.skill;
              return `
                <li class="activity-item">
                  <span class="activity-dot activity-dot--${meta.tone}">${icon(meta.icon, 16)}</span>
                  <div class="activity-body">
                    <p><strong class="activity-name">${esc(item.skillName || '工作台')}</strong><span class="activity-sep" aria-hidden="true">·</span>${esc(item.text || '技能动态已更新')}</p>
                    <time datetime="${esc(item.at)}" title="${esc(formatDateTime(item.at))}">${esc(formatRelative(item.at))}</time>
                  </div>
                  <span class="activity-tag">${meta.label}</span>
                </li>`;
            }).join('')}
          </ol>
        </section>` : `
        <section class="panel panel--empty">
          <div class="empty-state">
            <span class="empty-icon">${icon('clock', 24)}</span>
            <h3>还没有操作记录</h3>
            <p>安装或调整一个技能之后，它的变化会出现在这里。</p>
            <button type="button" class="btn btn--primary" data-action="navigate" data-view="center">去技能中心看看${icon('arrow-right', 16)}</button>
          </div>
        </section>`}

      <div class="catalog-note">
        <span class="catalog-note-icon">${icon('shield', 21)}</span>
        <div class="catalog-note-text">
          <strong>这是一份安静的本机日志。</strong>
          <p>它不会上传到任何服务器，也不会记录你在技能里编写的内容。卸载技能不会抹去这份工作台记录。</p>
        </div>
      </div>
    </div>`;
}
