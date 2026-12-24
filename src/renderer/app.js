import {
  toast,
  openDrawer,
  closeDrawer,
  confirmDialog,
  showPackageGuide,
  friendlyError
} from './dom.js';
import { renderSidebar, renderCenter } from './views/center.js';
import { renderHome } from './views/home.js';
import { renderActivity } from './views/activity.js';
import { renderSettings } from './views/settings.js';
import { renderSkillView } from './views/skill-view.js';
import { skillDrawerHtml } from './views/skill-card.js';

const api = window.qimu;

const els = {
  sidebar: document.getElementById('sidebar'),
  view: document.getElementById('view-root'),
  drawerRoot: document.getElementById('drawer-root')
};

const ctx = {
  state: {
    app: null,
    settings: null,
    skills: [],
    catalog: { status: 'idle', lastSyncedAt: null, error: '', repository: '', totalBytes: 0 },
    activities: [],
    runtimes: { java: {}, python: {} },
    view: 'home',
    centerFilter: { category: 'all', query: '' },
    busySkill: null
  },
  activeSkill: null
};

let currentDrawerId = null;
let booting = false;
let eventsBound = false;
let runtimeBusy = false;
let catalogRefreshing = false;

/* ------------------------------- 小工具 ------------------------------- */

function findSkill(id) {
  return ctx.state.skills.find((skill) => skill.id === id) || null;
}

function skillName(id) {
  return findSkill(id)?.name || '技能';
}

function isSkillOpenable(skill) {
  return Boolean(skill && skill.installed && skill.enabled);
}

function busyGuard() {
  if (ctx.state.busySkill) {
    toast('还有一个操作正在进行，请稍候。', 'info', 1800);
    return false;
  }
  return true;
}

/* ------------------------------- 数据同步 ------------------------------- */

function applyBootstrap(data) {
  ctx.state.app = data.app;
  ctx.state.settings = data.settings;
  ctx.state.skills = data.skills || [];
  if (data.catalog) ctx.state.catalog = data.catalog;
  ctx.state.activities = data.activities || [];
  ctx.state.runtimes = data.runtimes || { java: {}, python: {} };
}

function applyCatalogSnapshot(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (Array.isArray(payload.skills)) ctx.state.skills = payload.skills;
  if (payload.catalog && typeof payload.catalog === 'object') ctx.state.catalog = payload.catalog;
}

async function refreshData() {
  const data = await api.bootstrap();
  applyBootstrap(data);
}

function initialView(data) {
  const last = data.settings?.lastView || 'home';
  const settings = data.settings || {};
  if (settings.rememberLastView) {
    if (['home', 'center', 'settings'].includes(last)) return last;
    if (last.startsWith('skill:')) {
      const id = last.slice('skill:'.length);
      if (data.skills.some((skill) => skill.id === id && skill.installed && skill.enabled)) return last;
    }
  }
  return 'home';
}

function persistedView() {
  const view = ctx.state.view;
  if (view === 'activity') return 'home';
  if (view.startsWith('skill:')) {
    const id = view.slice('skill:'.length);
    return isSkillOpenable(findSkill(id)) ? view : 'home';
  }
  return view;
}

async function persistLastView() {
  if (!ctx.state.settings?.rememberLastView) return;
  try {
    const next = await api.updateSettings({ lastView: persistedView() });
    if (next && typeof next.lastView === 'string') {
      ctx.state.settings.lastView = next.lastView;
    }
  } catch (error) {
    console.warn('[qimu] 无法记住上次位置：', error);
  }
}

/* ------------------------------- 渲染 ------------------------------- */

function leaveActiveSkill() {
  if (!ctx.activeSkill) return;
  ctx.activeSkill = null;
  delete els.view.dataset.renderedSkill;
  els.view.classList.remove('view-root--skill');
}

function ensureValidView() {
  const view = ctx.state.view;
  if (!view.startsWith('skill:')) return;
  const id = view.slice('skill:'.length);
  if (!isSkillOpenable(findSkill(id))) {
    leaveActiveSkill();
    ctx.state.view = 'center';
  }
}

function renderView() {
  const view = ctx.state.view;
  if (!view.startsWith('skill:')) {
    ctx.activeSkill = null;
    delete els.view.dataset.renderedSkill;
    els.view.classList.remove('view-root--skill');
  }

  switch (view) {
    case 'home':
      renderHome(els.view, ctx);
      break;
    case 'center':
      renderCenter(els.view, ctx);
      break;
    case 'activity':
      renderActivity(els.view, ctx);
      break;
    case 'settings':
      renderSettings(els.view, ctx);
      break;
    default:
      if (view.startsWith('skill:')) {
        renderSkillView(els.view, ctx);
      } else {
        ctx.state.view = 'home';
        renderHome(els.view, ctx);
      }
  }
  els.view.scrollTop = 0;
}

function refreshDrawer() {
  if (!currentDrawerId) return;
  const drawer = els.drawerRoot.querySelector('.drawer');
  if (!drawer) {
    currentDrawerId = null;
    return;
  }
  const skill = findSkill(currentDrawerId);
  if (!skill) return;
  const focusWasInside = drawer.contains(document.activeElement) || document.activeElement === drawer;
  const scrollTop = drawer.scrollTop;
  drawer.innerHTML = skillDrawerHtml(skill, {
    busy: ctx.state.busySkill === skill.id,
    runtimes: ctx.state.runtimes
  });
  drawer.scrollTop = scrollTop;
  if (focusWasInside) {
    const target = drawer.querySelector('[data-autofocus]') || drawer;
    target.focus({ preventScroll: true });
  }
}

function renderAll() {
  ensureValidView();
  renderSidebar(els.sidebar, ctx);
  renderView();
  refreshDrawer();
}

/* ------------------------------- 导航 ------------------------------- */

function isValidView(view) {
  if (['home', 'center', 'activity', 'settings'].includes(view)) return true;
  if (typeof view === 'string' && view.startsWith('skill:')) {
    return isSkillOpenable(findSkill(view.slice('skill:'.length)));
  }
  return false;
}

function navigate(view) {
  if (!isValidView(view)) return;
  if (ctx.state.view === view) return;
  const wasSkill = ctx.state.view.startsWith('skill:');
  if (wasSkill) leaveActiveSkill();
  currentDrawerId = null;
  closeDrawer();
  ctx.state.view = view;
  renderAll();
  persistLastView();
}

function openSkill(id) {
  const skill = findSkill(id);
  if (!isSkillOpenable(skill)) {
    toast('这个技能还没有启用，请先启用它。', 'info');
    return;
  }
  const target = `skill:${id}`;
  if (ctx.state.view === target) return;
  if (ctx.activeSkill && ctx.activeSkill.id !== id) leaveActiveSkill();
  currentDrawerId = null;
  closeDrawer();
  ctx.state.view = target;
  renderAll();
  persistLastView();
}

function reloadSkill() {
  if (!ctx.activeSkill) return;
  const id = ctx.activeSkill.id;
  if (!isSkillOpenable(findSkill(id))) return;
  ctx.activeSkill = null;
  delete els.view.dataset.renderedSkill;
  els.view.classList.remove('view-root--skill');
  renderView();
}

function openSkillDetail(id) {
  const skill = findSkill(id);
  if (!skill) return;
  currentDrawerId = id;
  openDrawer(skillDrawerHtml(skill, {
    busy: ctx.state.busySkill === id,
    runtimes: ctx.state.runtimes
  }), { label: `${skill.name} · 技能详情` });
}

function closeSkillDrawer() {
  currentDrawerId = null;
  closeDrawer();
}

/* ------------------------------- 技能操作 ------------------------------- */

async function withSkillBusy(id, task) {
  if (!busyGuard()) return;
  ctx.state.busySkill = id;
  renderAll();
  try {
    await task();
  } catch (error) {
    console.error('[qimu] 技能操作失败：', error);
    toast(friendlyError(error, '操作没有完成，请稍后重试。'), 'error');
  } finally {
    ctx.state.busySkill = null;
    renderAll();
  }
}

async function installSkill(id) {
  const before = findSkill(id);
  if (!before) return;
  await withSkillBusy(id, async () => {
    const result = await api.installSkill(id);
    await refreshData();
    const after = findSkill(id);
    const name = after?.name || before.name;
    if (result?.updated || before.installed) {
      toast(`「${name}」已更新到 v${after?.version || ''}。`, 'success');
    } else {
      toast(`「${name}」已从技能库安装，可以在左侧导航或首页打开。`, 'success');
    }
  });
}

async function enableSkill(id) {
  if (!findSkill(id)?.installed) return;
  await withSkillBusy(id, async () => {
    await api.setSkillEnabled(id, true);
    await refreshData();
    toast(`「${skillName(id)}」已重新启用。`, 'success');
  });
}

async function disableSkill(id) {
  if (!findSkill(id)?.installed) return;
  await withSkillBusy(id, async () => {
    const name = skillName(id);
    await api.setSkillEnabled(id, false);
    await refreshData();
    toast(`「${name}」已停用，可以随时在技能中心重新启用。`, 'info');
  });
}

async function uninstallSkill(id) {
  const skill = findSkill(id);
  if (!skill || !skill.installed) return;
  if (!busyGuard()) return;

  if (ctx.state.settings?.confirmUninstall) {
    const confirmed = await confirmDialog({
      title: `卸载「${skill.name}」？`,
      message: '这个技能会从工作台移除，它保存的本地数据与存储内容也会一并删除。',
      detail: skill.source === 'imported'
        ? '导入的技能包不会保留副本，需要重新导入才能再次使用。'
        : '它会从工作台移除；之后可以在技能中心从 GitHub 技能库重新下载安装。已下载的安装包不会被删除。',
      confirmText: '卸载技能',
      cancelText: '保留技能',
      tone: 'danger'
    });
    if (!confirmed) return;
  }

  await withSkillBusy(id, async () => {
    await api.uninstallSkill(id);
    await refreshData();
    if (currentDrawerId === id) {
      currentDrawerId = null;
      closeDrawer();
    }
    if (ctx.state.view === `skill:${id}`) {
      ctx.state.view = 'center';
      persistLastView();
    }
    toast(`「${skill.name}」已卸载。`, 'success');
  });
}

async function importSkill() {
  if (!busyGuard()) return;
  ctx.state.busySkill = '__import__';
  renderAll();
  try {
    const result = await api.importSkill();
    if (!result || result.cancelled) return;
    await refreshData();
    if (result.updated) {
      toast(`「${result.name}」已更新到 v${findSkill(result.id)?.version || ''}。`, 'success');
    } else {
      toast(`技能包「${result.name}」已导入并对你启用。`, 'success');
    }
  } catch (error) {
    console.error('[qimu] 导入技能失败：', error);
    toast(friendlyError(error, '导入没有完成，请检查技能包后重试。'), 'error');
  } finally {
    ctx.state.busySkill = null;
    renderAll();
  }
}

/* ------------------------------- 技能库同步 ------------------------------- */

function onCatalogChanged(payload) {
  if (!payload || !Array.isArray(payload.skills) || !payload.catalog) return;
  applyCatalogSnapshot(payload);
  if (ctx.state.view.startsWith('skill:')) {
    renderSidebar(els.sidebar, ctx);
    refreshDrawer();
  } else {
    renderAll();
  }
}

async function refreshCatalog({ manual = true } = {}) {
  if (catalogRefreshing) {
    if (manual) toast('技能库正在同步，请稍候。', 'info', 1800);
    return;
  }
  if (ctx.state.busySkill) {
    if (manual) toast('请先等待当前的技能操作完成。', 'info', 1800);
    return;
  }
  catalogRefreshing = true;
  const previous = ctx.state.catalog || {};
  ctx.state.catalog = { ...previous, status: 'loading', error: '' };
  renderAll();
  try {
    const result = await api.refreshSkillCatalog();
    applyCatalogSnapshot(result);
    if (manual) {
      const count = ctx.state.skills.filter((skill) => skill.source !== 'imported').length;
      toast(`技能库已同步，共 ${count} 个可用技能。`, 'success', 2200);
    }
  } catch (error) {
    console.error('[qimu] 刷新技能库失败：', error);
    try {
      await refreshData();
    } catch (refreshError) {
      console.warn('[qimu] 无法读取技能库状态：', refreshError);
    }
    if (manual) toast(friendlyError(error, '技能库同步失败，请检查网络后重试。'), 'error');
  } finally {
    catalogRefreshing = false;
    if (ctx.state.view.startsWith('skill:')) {
      renderSidebar(els.sidebar, ctx);
      refreshDrawer();
    } else {
      renderAll();
    }
  }
}

/* ------------------------------- 运行环境 ------------------------------- */

async function chooseRuntime(runtime) {
  if (runtimeBusy) return;
  runtimeBusy = true;
  try {
    const result = await api.chooseRuntimePath(runtime);
    if (!result || result.cancelled) return;
    if (result.settings) ctx.state.settings = result.settings;
    if (result.runtimes) ctx.state.runtimes = result.runtimes;
    renderAll();
    const info = result.runtimes?.[runtime];
    if (info?.available) {
      toast(`${info.name || '运行环境'} 已就绪${info.version ? `：${info.version}` : ''}。`, 'success');
    } else {
      toast('路径已保存，但还没有检测到可用的运行环境。请查看设置页里的提示。', 'warning');
    }
  } catch (error) {
    console.error('[qimu] 选择运行环境失败：', error);
    toast(friendlyError(error, '更新运行环境失败，请重试。'), 'error');
  } finally {
    runtimeBusy = false;
  }
}

async function resetRuntime(runtime) {
  if (runtimeBusy) return;
  runtimeBusy = true;
  try {
    const settings = await api.updateSettings({ runtimePaths: { [runtime]: '' } });
    if (settings) ctx.state.settings = settings;
    ctx.state.runtimes = await api.refreshRuntimes();
    renderAll();
    const info = ctx.state.runtimes?.[runtime];
    if (info?.available) {
      toast(`${info.name || '运行环境'} 已恢复为自动检测。`, 'success');
    } else {
      toast('已恢复自动检测，但当前没有在系统中找到对应的运行环境。', 'info');
    }
  } catch (error) {
    console.error('[qimu] 重置运行环境失败：', error);
    toast(friendlyError(error, '恢复自动检测失败，请重试。'), 'error');
  } finally {
    runtimeBusy = false;
  }
}

async function refreshRuntimes() {
  if (runtimeBusy) return;
  runtimeBusy = true;
  try {
    ctx.state.runtimes = await api.refreshRuntimes();
    if (ctx.state.busySkill === null) renderAll();
    toast('已重新检测本机的 Java 与 Python 环境。', 'success', 2200);
  } catch (error) {
    console.error('[qimu] 检测运行环境失败：', error);
    toast(friendlyError(error, '检测运行环境失败，请重试。'), 'error');
  } finally {
    runtimeBusy = false;
  }
}

/* ------------------------------- 偏好设置 ------------------------------- */

async function updateSetting(input) {
  const key = input.dataset.setting;
  if (!['rememberLastView', 'confirmUninstall'].includes(key)) return;
  const value = Boolean(input.checked);
  const previous = Boolean(ctx.state.settings?.[key]);
  if (value === previous) return;
  input.disabled = true;
  try {
    const saved = await api.updateSettings({ [key]: value });
    if (saved) ctx.state.settings = saved;
    if (key === 'rememberLastView' && value) persistLastView();
    toast('设置已保存。', 'success', 1800);
  } catch (error) {
    input.checked = previous;
    toast(friendlyError(error, '设置保存失败，请重试。'), 'error');
  } finally {
    input.disabled = false;
  }
}

/* ------------------------------- 技能消息桥 ------------------------------- */

function replyToSkill(frame, origin, id, ok, result = null, error = null) {
  try {
    frame.contentWindow?.postMessage({ source: 'qimu-host', id, ok, result, error }, origin);
  } catch (error) {
    console.warn('[qimu] 无法回复技能：', error);
  }
}

async function handleSkillRequest(method, params, active) {
  switch (method) {
    case 'ready':
      return {
        appVersion: ctx.state.app?.version || '1.2.2',
        skillId: active.id
      };
    case 'storage.get':
      if (typeof params.key !== 'string') throw new Error('读取存储时缺少键名。');
      return api.getSkillStorage(active.id, params.key, params.fallback ?? null);
    case 'storage.set':
      if (typeof params.key !== 'string') throw new Error('写入存储时缺少键名。');
      await api.setSkillStorage(active.id, params.key, params.value);
      return true;
    case 'log':
      await api.logSkillActivity(active.id, String(params.text ?? ''));
      return true;
    case 'runtime.list':
      ctx.state.runtimes = await api.refreshRuntimes();
      return ctx.state.runtimes;
    case 'downloads.list':
      return api.listDownloads(active.id);
    case 'downloads.start':
      return api.startDownload(active.id, String(params.downloadId ?? ''));
    case 'downloads.cancel':
      return api.cancelDownload(active.id, String(params.downloadId ?? ''));
    case 'downloads.reveal':
      await api.revealDownload(active.id, String(params.downloadId ?? ''));
      return true;
    case 'downloads.launch':
      await api.launchDownload(active.id, String(params.downloadId ?? ''));
      return true;
    case 'downloads.open-page':
      await api.openDownloadPage(active.id, String(params.downloadId ?? ''));
      return true;
    default: {
      const error = new Error('这个模块请求了工作台不支持的操作。');
      error.code = 'UNSUPPORTED_METHOD';
      throw error;
    }
  }
}

function forwardDownloadsEvent(payload) {
  const active = ctx.activeSkill;
  const frame = document.getElementById('skill-frame');
  if (!active || !frame || !payload || payload.skillId !== active.id) return;
  try {
    frame.contentWindow?.postMessage({
      source: 'qimu-host',
      type: 'event',
      event: 'downloads',
      data: { skillId: payload.skillId, directory: payload.directory, tasks: payload.tasks }
    }, active.origin);
  } catch (error) {
    console.warn('[qimu] 无法通知模块下载进度：', error);
  }
}

async function onSkillMessage(event) {
  const frame = document.getElementById('skill-frame');
  const active = ctx.activeSkill;
  if (!frame || !active || event.source !== frame.contentWindow) return;
  if (event.origin !== active.origin && event.origin !== `${active.origin}/`) return;
  const message = event.data;
  if (!message || typeof message !== 'object' || message.source !== 'qimu-skill') return;
  if (typeof message.id !== 'string' && typeof message.id !== 'number') return;
  if (message.skillId !== undefined && message.skillId !== active.id) return;

  const params = message.params && typeof message.params === 'object' ? message.params : {};
  try {
    const result = await handleSkillRequest(message.method, params, active);
    if (ctx.activeSkill?.token !== active.token) return;
    replyToSkill(frame, active.origin, message.id, true, result, null);
  } catch (error) {
    if (ctx.activeSkill?.token !== active.token) return;
    replyToSkill(frame, active.origin, message.id, false, null, {
      code: error?.code || 'SKILL_REQUEST_FAILED',
      message: friendlyError(error, '技能请求没有完成。')
    });
  }
}

/* ------------------------------- 启动与事件 ------------------------------- */

function showBootError(error) {
  els.view.classList.remove('view-root--skill');
  delete els.view.dataset.renderedSkill;
  els.view.innerHTML = `
    <div class="boot-screen">
      <div class="boot-card">
        <span class="boot-mark"><span class="brand-leaf"></span></span>
        <p class="eyebrow">启动没有完成</p>
        <h1>栖木暂时没能打开</h1>
        <p>${friendlyError(error, '工作台在准备数据时遇到了问题。你的技能与本地数据没有被修改。')}</p>
        <button type="button" class="btn btn--primary" data-action="retry-boot">重新尝试</button>
      </div>
    </div>`;
}

async function boot() {
  if (booting) return;
  booting = true;
  document.documentElement.classList.remove('is-ready');
  try {
    const data = await api.bootstrap();
    applyBootstrap(data);
    ctx.state.view = initialView(data);
    ctx.state.centerFilter = { category: 'all', query: '' };
    booting = false;
    renderAll();
    document.documentElement.classList.add('is-ready');
    if (ctx.state.catalog?.status === 'idle') {
      refreshCatalog({ manual: false }).catch(() => {});
    }
  } catch (error) {
    booting = false;
    console.error('[qimu] 启动失败：', error);
    showBootError(error);
  }
}

async function handleAction(action, target) {
  switch (action) {
    case 'retry-boot':
      await boot();
      break;
    case 'navigate':
      navigate(target.dataset.view);
      break;
    case 'scroll-to': {
      const section = document.querySelector(target.dataset.target);
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    }
    case 'skill-detail':
      openSkillDetail(target.dataset.id);
      break;
    case 'close-drawer':
      closeSkillDrawer();
      break;
    case 'install-skill':
      await installSkill(target.dataset.id);
      break;
    case 'open-skill':
      openSkill(target.dataset.id);
      break;
    case 'enable-skill':
      await enableSkill(target.dataset.id);
      break;
    case 'disable-skill':
      await disableSkill(target.dataset.id);
      break;
    case 'uninstall-skill':
      await uninstallSkill(target.dataset.id);
      break;
    case 'import-skill':
      await importSkill();
      break;
    case 'refresh-catalog':
      await refreshCatalog();
      break;
    case 'show-package-guide':
      showPackageGuide();
      break;
    case 'go-runtime':
      closeSkillDrawer();
      navigate('settings');
      toast('在“本机环境”中选择 JDK 或 Python 的位置。', 'info', 2600);
      break;
    case 'clear-catalog-filter':
      ctx.state.centerFilter = { category: 'all', query: '' };
      renderAll();
      break;
    case 'choose-runtime':
      await chooseRuntime(target.dataset.runtime);
      break;
    case 'reset-runtime':
      await resetRuntime(target.dataset.runtime);
      break;
    case 'refresh-runtimes':
      await refreshRuntimes();
      break;
    case 'open-data-dir':
      try {
        await api.openDataDir();
      } catch (error) {
        toast(friendlyError(error, '无法打开数据目录。'), 'error');
      }
      break;
    case 'reload-skill':
      reloadSkill();
      break;
    default:
      console.warn('[qimu] 未处理的动作：', action);
  }
}

function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    if (!action) return;
    Promise.resolve(handleAction(action, target)).catch((error) => {
      console.error('[qimu] 动作执行失败：', action, error);
      toast(friendlyError(error, '操作没有完成，请稍后重试。'), 'error');
    });
  });

  els.view.addEventListener('change', (event) => {
    const input = event.target instanceof Element ? event.target.closest('[data-setting]') : null;
    if (!input) return;
    updateSetting(input).catch((error) => {
      console.error('[qimu] 设置更新失败：', error);
      toast(friendlyError(error, '设置保存失败，请重试。'), 'error');
    });
  });

  window.addEventListener('message', (event) => {
    onSkillMessage(event).catch((error) => console.error('[qimu] 技能消息处理失败：', error));
  });

  if (typeof api.onDownloadsChanged === 'function') {
    api.onDownloadsChanged((payload) => forwardDownloadsEvent(payload));
  }
  if (typeof api.onSkillCatalogChanged === 'function') {
    api.onSkillCatalogChanged((payload) => {
      try { onCatalogChanged(payload); } catch (error) { console.error('[qimu] 处理技能库更新失败：', error); }
    });
  }

  window.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
    if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && ctx.state.view === 'center') {
      const search = document.getElementById('skill-search');
      if (search) {
        event.preventDefault();
        search.focus();
        search.select();
      }
    }
  });
}

bindEvents();
boot();
