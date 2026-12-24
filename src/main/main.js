'use strict';

const { app, BrowserWindow, protocol, Menu, dialog, shell, screen, session, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

const { SkillService } = require('./skill-service');
const { DownloadService } = require('./download-service');
const { registerIpc } = require('./ipc');

const APP_SCHEME = 'qimu-app';
const SKILL_SCHEME = 'qimu-skill';
const APP_HOST = 'app';
const APP_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};
const CSP = [
  "default-src 'self'",
  `script-src 'self' ${APP_SCHEME}: ${SKILL_SCHEME}:`,
  `style-src 'self' 'unsafe-inline' ${APP_SCHEME}: ${SKILL_SCHEME}:`,
  `img-src 'self' data: blob: ${APP_SCHEME}: ${SKILL_SCHEME}:`,
  `font-src 'self' data: ${APP_SCHEME}: ${SKILL_SCHEME}:`,
  `connect-src 'self' ${APP_SCHEME}: ${SKILL_SCHEME}:`,
  "worker-src 'none'",
  "object-src 'none'",
  `frame-src ${SKILL_SCHEME}:`,
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');
const SKILL_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  },
  {
    scheme: SKILL_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
]);

const customUserData = process.env.QIMU_USER_DATA;
if (customUserData && customUserData.trim()) {
  const dataPath = path.resolve(customUserData.trim());
  fs.mkdirSync(dataPath, { recursive: true });
  app.setPath('userData', dataPath);
}

app.setName('Qimu');

let mainWindow = null;
let skillService = null;
let downloadService = null;
let windowStateSaveTimer = null;

function resolveInside(root, relative) {
  let decoded;
  try {
    decoded = decodeURIComponent(relative);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const stripped = decoded.replace(/^[/\\]+/, '');
  const target = path.resolve(root, stripped || 'index.html');
  const normalizedRoot = path.resolve(root);
  if (target !== normalizedRoot && !target.startsWith(normalizedRoot + path.sep)) return null;
  return target;
}

async function fileResponse(root, relative, { csp = false, frameCsp = false, cors = false } = {}) {
  const target = resolveInside(root, relative);
  if (!target) return new Response('Not found', { status: 404 });
  try {
    let stat = await fsp.stat(target);
    let filePath = target;
    if (stat.isDirectory()) {
      filePath = path.join(target, 'index.html');
      stat = await fsp.stat(filePath);
    }
    if (!stat.isFile()) return new Response('Not found', { status: 404 });
    const data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'content-type': MIME_TYPES[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    };
    if (csp) headers['content-security-policy'] = CSP;
    if (frameCsp && ext === '.html') headers['content-security-policy'] = SKILL_CSP;
    if (cors) headers['access-control-allow-origin'] = '*';
    return new Response(data, { status: 200, headers });
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return new Response('Not found', { status: 404 });
    }
    console.error('[protocol] 读取文件失败：', error);
    return new Response('Internal error', { status: 500 });
  }
}

function registerProtocols(rendererRoot, skillRuntimeRoot) {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== APP_HOST) return new Response('Not found', { status: 404 });
      const relative = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      return await fileResponse(rendererRoot, relative, { csp: true });
    } catch (error) {
      console.error('[protocol] qimu-app 请求失败：', error);
      return new Response('Bad request', { status: 400 });
    }
  });

  protocol.handle(SKILL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      const skillId = url.hostname;
      const skillDir = skillService.getSkillDirForProtocol(skillId);
      if (!skillDir) return new Response('Not found', { status: 404 });
      if (url.pathname.startsWith('/__qimu/')) {
        return await fileResponse(skillRuntimeRoot, url.pathname.slice('/__qimu/'.length));
      }
      return await fileResponse(skillDir, url.pathname.slice(1), { frameCsp: true });
    } catch (error) {
      console.error('[protocol] qimu-skill 请求失败：', error);
      return new Response('Bad request', { status: 400 });
    }
  });
}

function readWindowState(stateFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const result = { maximized: Boolean(raw.maximized) };
    for (const key of ['x', 'y', 'width', 'height']) {
      if (Number.isFinite(raw[key])) result[key] = Math.round(raw[key]);
    }
    return result;
  } catch {
    return null;
  }
}

function fitWindowBounds(saved) {
  const primary = screen.getPrimaryDisplay().workArea;
  const width = Math.min(Math.max(saved?.width ?? 1400, 1080), Math.max(primary.width, 1080));
  const height = Math.min(Math.max(saved?.height ?? 900, 720), Math.max(primary.height, 720));
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const rect = { x: saved.x, y: saved.y, width, height };
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea;
      const overlapX = Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x);
      const overlapY = Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y);
      return overlapX >= 160 && overlapY >= 100;
    });
    if (visible) return { ...rect, maximized: Boolean(saved.maximized) };
  }
  return {
    x: Math.round(primary.x + Math.max(0, (primary.width - width) / 2)),
    y: Math.round(primary.y + Math.max(0, (primary.height - height) / 2)),
    width,
    height,
    maximized: Boolean(saved?.maximized)
  };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const normal = win.getNormalBounds();
    const state = { ...normal, maximized: win.isMaximized() };
    const stateFile = path.join(app.getPath('userData'), 'window-state.json');
    fs.writeFileSync(stateFile, JSON.stringify(state));
  } catch (error) {
    console.warn('[window] 无法保存窗口位置：', error.message);
  }
}

function scheduleWindowStateSave(win) {
  clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = setTimeout(() => saveWindowState(win), 250);
}

function hardenWebContents(win, isDev) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_SCHEME}://${APP_HOST}/`)) event.preventDefault();
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    const ctrl = Boolean(input.control);
    const alt = Boolean(input.alt);
    if (key === 'f5' || (ctrl && key === 'r')) {
      if (!isDev) event.preventDefault();
      return;
    }
    if (isDev && (key === 'f12' || (ctrl && input.shift && key === 'i'))) {
      win.webContents.toggleDevTools();
      event.preventDefault();
      return;
    }
    if (key === 'f11' && !ctrl && !alt) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[window] 渲染进程退出：', details);
    if (!win.isDestroyed() && details.reason !== 'clean-exit') {
      dialog.showMessageBox(win, {
        type: 'error',
        title: '页面需要重新载入',
        message: '工作台界面意外退出了。',
        detail: '点击“重新载入”恢复界面。你保存过的技能数据不会丢失。',
        buttons: ['重新载入', '退出'],
        defaultId: 0,
        cancelId: 1
      }).then(({ response }) => {
        if (response === 0 && !win.isDestroyed()) win.reload();
        else app.quit();
      }).catch(() => {});
    }
  });
}

function createWindow() {
  const isDev = !app.isPackaged || process.env.QIMU_DEV === '1';
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  const bounds = fitWindowBounds(readWindowState(stateFile));
  const iconPath = path.join(__dirname, '..', '..', 'build', 'icon.ico');
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#F4F2EC',
    title: '栖木 · 模块工作台',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? { titleBarOverlay: { color: '#EEECE6', symbolColor: '#35443C', height: 44 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: isDev
    }
  });

  hardenWebContents(win, isDev);

  win.once('ready-to-show', () => {
    if (bounds.maximized) win.maximize();
    win.show();
  });
  win.on('resize', () => scheduleWindowStateSave(win));
  win.on('move', () => scheduleWindowStateSave(win));
  win.on('close', () => {
    clearTimeout(windowStateSaveTimer);
    saveWindowState(win);
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.loadURL(APP_URL).catch((error) => {
    console.error('[window] 页面载入失败：', error);
  });
  return win;
}

async function bootstrap() {
  const appRoot = app.getAppPath();
  const rendererRoot = path.join(appRoot, 'src', 'renderer');
  const serviceOptions = {
    userDataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    catalogFetch: (url, options) => net.fetch(url, options)
  };
  // 仅当环境变量显式存在时覆盖镜像列表，传空字符串可完全关闭备用镜像。主进程内部使用。
  if (process.env.QIMU_SKILL_CATALOG_MIRRORS !== undefined) {
    serviceOptions.catalogMirrors = process.env.QIMU_SKILL_CATALOG_MIRRORS
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean);
  }
  skillService = new SkillService(serviceOptions);
  await skillService.init();

  const broadcastCatalog = async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      const boot = await skillService.getBootstrap();
      mainWindow.webContents.send('catalog:changed', { skills: boot.skills, catalog: boot.catalog });
    } catch (error) {
      console.warn('[catalog] 无法广播技能库状态：', error.message);
    }
  };

  const downloadDir = process.env.QIMU_DOWNLOAD_DIR?.trim()
    ? path.resolve(process.env.QIMU_DOWNLOAD_DIR.trim())
    : path.join(app.getPath('downloads'), 'Qimu Downloads');
  downloadService = new DownloadService({
    skillService,
    downloadDir,
    openPath: (filePath) => shell.openPath(filePath),
    showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
    openExternal: (url) => shell.openExternal(url)
  });
  downloadService.on('change', (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('downloads:changed', payload);
    }
  });
  // Playwright drives the renderer and can replace the network-facing methods
  // on these instances with deterministic fakes. Never exposed in normal runs.
  if (process.env.QIMU_E2E === '1') {
    globalThis.__qimuE2E = { skillService, downloadService, broadcastCatalog };
  }

  Menu.setApplicationMenu(null);
  registerProtocols(rendererRoot, path.join(appRoot, 'src', 'skill-runtime'));
  registerIpc({
    ipcMain: require('electron').ipcMain,
    dialog,
    shell,
    skillService,
    downloadService,
    broadcastCatalog,
    getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    appVersion: app.getVersion()
  });

  const appSession = session.defaultSession;
  const isOwnOrigin = (origin) =>
    origin.startsWith(`${APP_SCHEME}://${APP_HOST}`) ||
    /^qimu-skill:\/\/[a-z][a-z0-9-]{1,40}\/?$/.test(origin);
  const allowedClipboardWrite = (webContents, permission, requestingOrigin) =>
    permission === 'clipboard-sanitized-write' &&
    Boolean(webContents && webContents.getURL().startsWith(`${APP_SCHEME}://${APP_HOST}/`)) &&
    (!requestingOrigin || isOwnOrigin(requestingOrigin));
  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(allowedClipboardWrite(webContents, permission, details?.requestingOrigin || details?.securityOrigin || ''));
  });
  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return allowedClipboardWrite(webContents, permission, requestingOrigin);
  });

  mainWindow = createWindow();
  mainWindow.webContents.once('did-finish-load', () => {
    skillService.refreshCatalog()
      .then(broadcastCatalog)
      .catch(async (error) => {
        console.warn('[catalog] 启动时同步技能库失败：', error.message);
        await broadcastCatalog();
      });
  });
  if (process.platform === 'darwin') {
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  }
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.qimu.workbench');
    try {
      await bootstrap();
    } catch (error) {
      console.error('[startup] 启动失败：', error);
      dialog.showErrorBox('栖木无法启动', `启动时遇到问题：\n${error?.message || String(error)}`);
      app.quit();
    }
  }).catch((error) => {
    console.error('[startup] 初始化失败：', error);
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    downloadService?.dispose();
  });
}
