'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, payload) {
  let response;
  try {
    response = await ipcRenderer.invoke(channel, payload);
  } catch (error) {
    const wrapped = new Error('与工作台服务的连接中断了，请重新载入界面。');
    wrapped.code = 'BRIDGE_UNAVAILABLE';
    throw wrapped;
  }
  if (!response || response.ok !== true) {
    const error = new Error(response?.error?.message || '操作没有完成，请稍后重试。');
    error.code = response?.error?.code || 'UNKNOWN';
    throw error;
  }
  return response.data;
}

function plainValue(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

const api = {
  bootstrap: () => call('app:bootstrap'),
  refreshRuntimes: () => call('runtimes:refresh'),
  openDataDir: () => call('app:open-data-dir'),

  installSkill: (id) => call('skills:install', { id }),
  uninstallSkill: (id) => call('skills:uninstall', { id }),
  setSkillEnabled: (id, enabled) => call('skills:set-enabled', { id, enabled: Boolean(enabled) }),
  importSkill: () => call('skills:import'),
  refreshSkillCatalog: () => call('skills:refresh-catalog'),

  getSettings: () => call('settings:get'),
  updateSettings: (patch) => call('settings:update', plainValue(patch)),
  chooseRuntimePath: (runtime) => call('settings:choose-runtime-path', { runtime }),

  listDownloads: (skillId) => call('downloads:list', { skillId }),
  startDownload: (skillId, downloadId) => call('downloads:start', { skillId, downloadId }),
  cancelDownload: (skillId, downloadId) => call('downloads:cancel', { skillId, downloadId }),
  revealDownload: (skillId, downloadId) => call('downloads:reveal', { skillId, downloadId }),
  launchDownload: (skillId, downloadId) => call('downloads:launch', { skillId, downloadId }),
  openDownloadPage: (skillId, downloadId) => call('downloads:open-page', { skillId, downloadId }),

  getSkillStorage: (skillId, key, fallback = null) =>
    call('skill:storage-get', { skillId, key, fallback: plainValue(fallback) }),
  setSkillStorage: (skillId, key, value) =>
    call('skill:storage-set', { skillId, key, value: plainValue(value) }),
  logSkillActivity: (skillId, text) => call('skill:log-activity', { skillId, text })
};

api.onDownloadsChanged = (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => {
    try { callback(payload); } catch { /* a skill frame may already be detached */ }
  };
  ipcRenderer.on('downloads:changed', listener);
  return () => ipcRenderer.removeListener('downloads:changed', listener);
};

api.onSkillCatalogChanged = (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => {
    try { callback(payload); } catch { /* the view may have been replaced while an update arrived */ }
  };
  ipcRenderer.on('catalog:changed', listener);
  return () => ipcRenderer.removeListener('catalog:changed', listener);
};

contextBridge.exposeInMainWorld('qimu', Object.freeze(api));
