const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function icon(name, size = 18, className = '') {
  return `<svg class="icon ${esc(className)}" width="${Number(size)}" height="${Number(size)}" aria-hidden="true" focusable="false"><use href="#i-${esc(name)}"></use></svg>`;
}

export const CATEGORY_LABELS = { code: '编程工具', games: '棋牌游戏', tools: '效率工具' };

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] || '扩展模块';
}

export function isBuiltinSkill(skill) {
  return skill?.source !== 'imported';
}

export function friendlyError(error, fallback = '操作没有完成，请稍后重试。') {
  const message = error && typeof error.message === 'string' && error.message.trim();
  return message && message.length <= 180 ? message : fallback;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatRelative(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 0) return formatDateTime(iso);
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.getTime() >= startOfToday) return `今天 ${time}`;
  if (date.getTime() >= startOfToday - 86400000) return `昨天 ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return `${sameYear ? '' : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

export function toast(message, kind = 'info', duration) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const iconName = kind === 'success' ? 'check-circle' : kind === 'error' ? 'alert-circle' : kind === 'warning' ? 'warning' : 'info';
  const node = document.createElement('div');
  node.className = `toast toast--${kind}`;
  node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  node.innerHTML = `${icon(iconName, 18)}<span>${esc(message)}</span>`;
  root.appendChild(node);
  while (root.children.length > 4) root.firstElementChild.remove();
  requestAnimationFrame(() => node.classList.add('is-visible'));
  const ttl = duration ?? (kind === 'error' ? 5200 : 3200);
  setTimeout(() => {
    node.classList.remove('is-visible');
    setTimeout(() => node.remove(), 240);
  }, ttl);
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 某些环境不允许剪贴板 API，改用传统方式。
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function focusableIn(container) {
  return [...container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((el) => el.getClientRects().length > 0 && !el.hasAttribute('hidden'));
}

function trapFocus(event, container) {
  if (event.key !== 'Tab') return;
  const items = focusableIn(container);
  if (!items.length) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/* ------------------------------- 抽屉 ------------------------------- */

let drawerTimer = null;
let drawerReturnFocus = null;

function onDrawerKey(event) {
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot && modalRoot.children.length) return;
  const drawer = document.querySelector('#drawer-root .drawer');
  if (!drawer) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeDrawer();
  } else {
    trapFocus(event, drawer);
  }
}

export function openDrawer(html, { label = '详情' } = {}) {
  const root = document.getElementById('drawer-root');
  if (!root) return null;
  clearTimeout(drawerTimer);
  if (!root.children.length) drawerReturnFocus = document.activeElement;
  root.innerHTML = `
    <div class="drawer-layer">
      <div class="drawer-backdrop" data-drawer-close></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</aside>
    </div>`;
  const layer = root.querySelector('.drawer-layer');
  const drawer = root.querySelector('.drawer');
  root.querySelector('.drawer-backdrop').addEventListener('click', closeDrawer);
  requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('is-open')));
  document.removeEventListener('keydown', onDrawerKey);
  document.addEventListener('keydown', onDrawerKey);
  setTimeout(() => {
    if (!root.contains(drawer)) return;
    const target = drawer.querySelector('[data-autofocus]') || drawer;
    target.focus({ preventScroll: true });
  }, 60);
  return drawer;
}

export function closeDrawer() {
  const root = document.getElementById('drawer-root');
  if (!root || !root.children.length) return;
  document.removeEventListener('keydown', onDrawerKey);
  const layer = root.querySelector('.drawer-layer');
  if (layer) layer.classList.remove('is-open');
  clearTimeout(drawerTimer);
  drawerTimer = setTimeout(() => {
    root.innerHTML = '';
    if (drawerReturnFocus && drawerReturnFocus.isConnected) {
      drawerReturnFocus.focus({ preventScroll: true });
    }
    drawerReturnFocus = null;
  }, 200);
}

/* ------------------------------- 弹窗 ------------------------------- */

const modalStack = [];

function onModalKey(event) {
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    top.close('escape');
  } else {
    trapFocus(event, top.element);
  }
}

export function openModal(html, { label = '对话框', className = '', onClose, initialFocus } = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return null;
  const layer = document.createElement('div');
  layer.className = 'modal-layer';
  layer.innerHTML = `
    <div class="modal-backdrop" data-modal-backdrop></div>
    <div class="modal ${esc(className)}" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div>`;
  const element = layer.querySelector('.modal');
  let closed = false;
  const api = {
    element,
    close(reason = 'close') {
      if (closed) return;
      closed = true;
      const index = modalStack.indexOf(api);
      if (index >= 0) modalStack.splice(index, 1);
      layer.classList.remove('is-open');
      setTimeout(() => layer.remove(), 180);
      if (!modalStack.length) document.removeEventListener('keydown', onModalKey);
      const next = modalStack[modalStack.length - 1];
      if (next) next.element.focus({ preventScroll: true });
      if (typeof onClose === 'function') onClose(reason);
    }
  };
  root.appendChild(layer);
  const returnFocus = document.activeElement;
  layer.querySelector('[data-modal-backdrop]').addEventListener('click', () => api.close('backdrop'));
  modalStack.push(api);
  document.removeEventListener('keydown', onModalKey);
  document.addEventListener('keydown', onModalKey);
  requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('is-open')));
  setTimeout(() => {
    if (!layer.isConnected) return;
    const target = initialFocus?.() || element.querySelector('[data-modal-focus]') || element;
    target.focus({ preventScroll: true });
  }, 50);
  const originalClose = api.close;
  api.close = (reason) => {
    originalClose(reason);
    if (modalStack.length === 0 && document.getElementById('drawer-root')?.children.length === 0 && returnFocus?.isConnected) {
      returnFocus.focus({ preventScroll: true });
    }
  };
  return api;
}

export function confirmDialog({
  title,
  message,
  detail = '',
  confirmText = '确定',
  cancelText = '取消',
  tone = 'primary'
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const modal = openModal(`
      <div class="confirm">
        <div class="confirm-icon confirm-icon--${tone === 'danger' ? 'danger' : 'brand'}">
          ${icon(tone === 'danger' ? 'warning' : 'info', 22)}
        </div>
        <h2 class="confirm-title">${esc(title)}</h2>
        <p class="confirm-message">${esc(message)}</p>
        ${detail ? `<p class="confirm-detail">${esc(detail)}</p>` : ''}
        <div class="confirm-actions">
          <button type="button" class="btn btn--secondary" data-confirm-cancel>${esc(cancelText)}</button>
          <button type="button" class="btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}" data-confirm-ok>${esc(confirmText)}</button>
        </div>
      </div>`, {
      label: title,
      className: 'modal--confirm',
      initialFocus: () => modal.element.querySelector(tone === 'danger' ? '[data-confirm-cancel]' : '[data-confirm-ok]'),
      onClose: () => finish(false)
    });
    modal.element.querySelector('[data-confirm-cancel]').addEventListener('click', () => {
      finish(false);
      modal.close('cancel');
    });
    modal.element.querySelector('[data-confirm-ok]').addEventListener('click', () => {
      finish(true);
      modal.close('confirm');
    });
  });
}

export function showPackageGuide() {
  const modal = openModal(`
    <div class="guide">
      <div class="guide-head">
        <div class="guide-icon">${icon('package', 24)}</div>
        <div>
          <p class="eyebrow">技能开发</p>
          <h2>一个技能包，是一份 ZIP 文件</h2>
        </div>
        <button type="button" class="icon-btn guide-close" data-guide-close aria-label="关闭">${icon('x', 18)}</button>
      </div>
      <p class="guide-intro">技能自带界面与逻辑，栖木负责安装、隔离运行环境和安全的存储。不需要修改工作台本身，就可以增加新的模块；也可以把技能发布到 GitHub 技能目录，分享给所有栖木用户。</p>
      <div class="guide-grid">
        <div class="guide-card">
          <span class="guide-num">01</span>
          <h3>准备文件</h3>
          <p>根目录放置 <code>manifest.json</code> 与入口页面（默认为 <code>index.html</code>），需要的样式、脚本与其他资源放在同一目录。页面内不写内联脚本，请引用外部 JS 文件。</p>
        </div>
        <div class="guide-card">
          <span class="guide-num">02</span>
          <h3>描述模块</h3>
          <p>在清单中填写 <code>id</code>、名称、简介、版本、分类与图标，也可以声明 <code>downloads</code> 下载项和可选的 <code>requires</code> 环境检测。版本号使用 <code>1.0.0</code> 格式。</p>
        </div>
        <div class="guide-card">
          <span class="guide-num">03</span>
          <h3>打包与分享</h3>
          <p>把清单和资源压缩为 ZIP（最大 25 MB，解压后最大 20 MB），在技能中心点击“导入技能包”即可本地安装。若想分享，把 ZIP 放进 GitHub 技能目录的 <code>packages</code> 并更新 <code>catalog.json</code>。</p>
        </div>
      </div>
      <div class="guide-code">
        <div class="guide-code-title">manifest.json 最小示例</div>
<pre><code>{
  "schemaVersion": 1,
  "id": "my-first-skill",
  "name": "我的技能",
  "tagline": "一句话说明它能做什么",
  "description": "更完整的模块介绍……",
  "version": "1.0.0",
  "category": "tools",
  "author": "你的名字",
  "icon": "sparkles",
  "entry": "index.html",
  "features": ["一个亮点"],
  "tags": ["效率"]
}</code></pre>
      </div>
      <div class="guide-note">
        ${icon('shield', 17)}
        <span>技能在隔离的沙箱中显示，不能直接接触工作台界面或任意访问网络。引入 <code>./__qimu/qimu-skill.js</code> 即可使用 <code>QimuSkill</code> 的存储、运行反馈、本机环境检测与 <code>downloads</code> 下载接口。要在技能中提供下载，请在清单申请 <code>download:file</code> 权限并声明 <code>downloads</code>（仅 HTTPS、文件名、字节数与 SHA-256 校验值必填）。栖木负责下载、校验并保存到「下载/Qimu Downloads」，只有你点击后才会打开安装程序。若要检测本机 JDK 或 Python，可声明 <code>requires</code>，不需要执行代码的权限。完整字段与示例见项目文档「技能格式」与「发布技能」。</span>
      </div>
      <div class="guide-actions">
        <button type="button" class="btn btn--primary" data-guide-close>知道了</button>
      </div>
    </div>`, { label: '技能包说明', className: 'modal--guide' });
  modal.element.querySelectorAll('[data-guide-close]').forEach((btn) => btn.addEventListener('click', () => modal.close('close')));
}
