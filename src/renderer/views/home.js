import { esc, icon, isBuiltinSkill } from '../dom.js';
import { skillCard } from './skill-card.js';

export function renderHome(root, ctx) {
  const { state } = ctx;
  const catalog = state.skills.filter((skill) => isBuiltinSkill(skill));
  const installed = state.skills.filter((skill) => skill.installed);
  const enabled = installed.filter((skill) => skill.enabled);
  const recommended = catalog.filter((skill) => !skill.installed).slice(0, 3);
  const preview = enabled.length ? enabled.slice(0, 3) : catalog.slice(0, 3);
  const downloadCount = catalog.reduce((total, skill) => total + (skill.downloads?.length || 0), 0);
  const catalogState = state.catalog || {};
  const catalogLoading = !catalog.length && ['idle', 'loading'].includes(catalogState.status);
  const catalogFailed = !catalog.length && catalogState.status === 'error';
  const catalogError = catalogState.error || '请检查网络连接后重试。';

  root.innerHTML = `
    <div class="page page--home">
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">模块工作台 · 按需生长</p>
          <h1 class="hero-title">把需要的，<br><span>装进工作台。</span></h1>
          <p class="hero-lead">栖木是一张安静、可以生长的工作台。从 GitHub 技能库按需装下需要的技能，发现顺手的工具、棋局与专注空间，也可以把 Java 与 Python 安装包下载到电脑；不需要的，随时收起。</p>
          <div class="hero-actions">
            <button type="button" class="btn btn--primary btn--lg" data-action="navigate" data-view="center">
              ${installed.length ? '打开技能中心' : '浏览技能中心'}${icon('arrow-right', 17)}
            </button>
            <button type="button" class="btn btn--ghost btn--lg" data-action="scroll-to" data-target="#home-start">看看如何开始</button>
          </div>
          <div class="hero-facts" aria-label="工作台概览">
            <div class="hero-fact"><strong>${catalogLoading ? '…' : catalog.length}</strong><span>${catalogLoading ? '正在同步技能库' : catalogFailed ? '技能库待连接' : catalogState.status === 'error' ? '个缓存技能' : '个在线技能'}</span></div>
            <div class="hero-fact"><strong>${downloadCount}</strong><span>个官方安装包</span></div>
            <div class="hero-fact"><strong>100%</strong><span>数据留在本机</span></div>
          </div>
        </div>
        <div class="hero-visual" aria-hidden="true">
          <div class="desk-glow"></div>
          <div class="desk-leaf desk-leaf--one">${icon('leaf', 22)}</div>
          <div class="desk-leaf desk-leaf--two">${icon('leaf', 16)}</div>
          <div class="desk-card">
            <div class="desk-card-top">
              <span class="desk-label">${enabled.length ? '我的工作台' : '工作台预览'}</span>
              <span class="desk-dots"><i></i><i></i><i></i></span>
            </div>
            <p class="desk-title">为今天，装几样<br>趁手的工具。</p>
            <div class="desk-modules">
              ${preview.length ? preview.map((skill) => `
                <div class="desk-module" style="--accent:${esc(skill.accent)}">
                  <span class="desk-module-icon">${icon(skill.icon, 19)}</span>
                  <span class="desk-module-text"><strong>${esc(skill.name)}</strong><small>${esc(skill.tagline)}</small></span>
                  <span class="desk-chip ${skill.installed ? 'is-on' : ''}">${skill.installed ? '已安装' : '可安装'}</span>
                </div>`).join('') : `
                <div class="desk-loading">
                  ${catalogFailed ? icon('globe', 18) : '<span class="spinner spinner--sm"></span>'}
                  <span>${catalogFailed ? '技能库暂时离线，到技能中心重试同步。' : '正在从 GitHub 同步技能库…'}</span>
                </div>`}
            </div>
            <div class="desk-card-foot">
              <span>你的工作台，由你决定装什么。</span>
              <span class="desk-seal">${icon('leaf', 15)}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="home-section" id="home-start">
        <div class="section-heading">
          <div>
            <p class="eyebrow">简单三步</p>
            <h2>从这里开始</h2>
          </div>
        </div>
        <div class="steps-grid">
          <div class="step-card">
            <span class="step-num">01</span>
            <span class="step-icon">${icon('download', 20)}</span>
            <h3>安装技能</h3>
            <p>从技能中心按需安装 GitHub 上的技能，用哪个才下载哪个。暂时不用，也可以随时停用。</p>
          </div>
          <div class="step-card">
            <span class="step-num">02</span>
            <span class="step-icon">${icon('grid', 20)}</span>
            <h3>打开模块</h3>
            <p>每个技能都是一个独立的小应用，在左侧导航里随装随用。</p>
          </div>
          <div class="step-card">
            <span class="step-num">03</span>
            <span class="step-icon">${icon('shield', 20)}</span>
            <h3>安心使用</h3>
            <p>设置、进度与本地数据都保存在这台电脑，不需要注册账号。</p>
          </div>
        </div>
      </section>

      ${enabled.length ? `
      <section class="home-section">
        <div class="section-heading">
          <div>
            <p class="eyebrow">继续使用</p>
            <h2>你的工作台</h2>
          </div>
          <button type="button" class="text-btn" data-action="navigate" data-view="center">管理全部技能${icon('chevron-right', 15)}</button>
        </div>
        <div class="module-strip">
          ${enabled.map((skill) => `
            <div class="module-tile" style="--accent:${esc(skill.accent)}">
              <span class="skill-icon">${icon(skill.icon, 22)}</span>
              <div class="module-tile-text">
                <strong>${esc(skill.name)}</strong>
                <span>${esc(skill.tagline)}</span>
              </div>
              <button type="button" class="btn btn--sm btn--secondary" data-action="open-skill" data-id="${esc(skill.id)}">打开${icon('chevron-right', 14)}</button>
            </div>`).join('')}
        </div>
      </section>` : ''}

      ${recommended.length ? `
      <section class="home-section">
        <div class="section-heading">
          <div>
            <p class="eyebrow">${installed.length ? '发现更多' : '选一个开始'}</p>
            <h2>${installed.length ? '再添一件趁手的工具' : '先装一个试试看'}</h2>
          </div>
          <button type="button" class="text-btn" data-action="navigate" data-view="center">查看全部技能${icon('chevron-right', 15)}</button>
        </div>
        <div class="skills-grid skills-grid--home">
          ${recommended.map((skill) => skillCard(skill, { busy: state.busySkill === skill.id })).join('')}
        </div>
      </section>` : catalogLoading ? `
      <section class="home-section">
        <div class="quiet-callout">
          <span class="quiet-callout-icon"><span class="spinner"></span></span>
          <div>
            <h3>正在从 GitHub 取回技能目录</h3>
            <p>技能目录很轻，导入技能和已安装的模块都不受影响。稍等片刻就能看到全部技能。</p>
          </div>
          <button type="button" class="btn btn--secondary" data-action="navigate" data-view="center">${icon('grid', 16)}打开技能中心</button>
        </div>
      </section>` : catalogFailed ? `
      <section class="home-section">
        <div class="quiet-callout">
          <span class="quiet-callout-icon">${icon('globe', 22)}</span>
          <div>
            <h3>还没有连接到 GitHub 技能库</h3>
            <p>${esc(catalogError)} 已安装的模块不受影响；也可以先导入本地技能包。</p>
          </div>
          <button type="button" class="btn btn--secondary" data-action="refresh-catalog">${icon('refresh', 16)}重新同步</button>
        </div>
      </section>` : `
      <section class="home-section">
        <div class="quiet-callout">
          <span class="quiet-callout-icon">${icon('sparkles', 22)}</span>
          <div>
            <h3>技能库里的技能都已经在你的工作台里了</h3>
            <p>想再往前一步？打包一个自己的技能，或导入别人分享的 ZIP 技能包。</p>
          </div>
          <button type="button" class="btn btn--secondary" data-action="import-skill">${icon('upload', 16)}导入技能包</button>
        </div>
      </section>`}

      <footer class="home-footer">
        <span>${icon('leaf', 14)}栖木 · 把需要的，装进工作台。</span>
        <span>版本 v${esc(state.app?.version || '1.2.2')}</span>
      </footer>
    </div>`;
}
