'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');

const CATEGORIES = new Set(['code', 'games', 'tools']);
const ALLOWED_PERMISSIONS = new Set(['download:file']);
const ALLOWED_ICONS = new Set([
  'coffee', 'code', 'chess', 'flag', 'grid', 'timer', 'package', 'puzzle',
  'terminal', 'book', 'pen', 'music', 'leaf', 'notes', 'calc', 'globe', 'sparkles'
]);
const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const STORAGE_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const SAFE_FILE_NAME_RE = /^[^<>:"/\\|?*\x00-\x1f]+$/;
const WINDOWS_RESERVED_FILE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_DOWNLOAD_SIZE = 4 * 1024 * 1024 * 1024;

const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 300;
const MAX_STORAGE_BYTES = 512 * 1024;

const DEFAULT_SETTINGS = Object.freeze({
  runtimePaths: { javaHome: '', python: '' },
  rememberLastView: true,
  confirmUninstall: true,
  lastView: 'home'
});

class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function compareVersions(a, b) {
  const parse = (v) => String(v).split('-')[0].split('.').map((n) => Number(n));
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function cleanText(value, field, { min = 1, max = 4096, optional = false } = {}) {
  if (optional && (value === undefined || value === null)) return '';
  if (typeof value !== 'string') {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 必须是文本。`);
  }
  const text = value.trim();
  if (text.length < min || text.length > max) {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 的长度应在 ${min}–${max} 之间。`);
  }
  return text;
}

function cleanTextList(value, field, { maxItems = 8, maxLength = 80 } = {}) {
  if (!Array.isArray(value)) {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 必须是列表。`);
  }
  if (value.length > maxItems) {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 最多 ${maxItems} 项。`);
  }
  return value.map((item, index) => cleanText(item, `${field}[${index}]`, { max: maxLength }));
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function normalizeDownloads(raw, { author }) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 12) {
    throw new AppError('INVALID_SKILL', '技能清单字段 downloads 必须是最多 12 项的列表。');
  }
  const seen = new Set();
  return raw.map((item, index) => {
    const prefix = `downloads[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix} 格式不正确。`);
    }
    const id = cleanText(item.id, `${prefix}.id`, { min: 2, max: 41 });
    if (!ID_RE.test(id) || seen.has(id)) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.id 不合法或重复。`);
    }
    seen.add(id);
    const fileName = cleanText(item.fileName, `${prefix}.fileName`, { max: 160 });
    if (
      !SAFE_FILE_NAME_RE.test(fileName) || fileName.startsWith('.') ||
      /[. ]$/.test(fileName) || WINDOWS_RESERVED_FILE_RE.test(fileName)
    ) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.fileName 不是安全的文件名。`);
    }
    const url = cleanText(item.url, `${prefix}.url`, { max: 2048 });
    if (!isHttpsUrl(url)) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.url 必须是有效的 HTTPS 地址。`);
    }
    const page = cleanText(item.page ?? '', `${prefix}.page`, { max: 2048, optional: true, min: 0 });
    if (page && !isHttpsUrl(page)) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.page 必须是有效的 HTTPS 地址。`);
    }
    const sha256 = cleanText(item.sha256, `${prefix}.sha256`, { max: 64 });
    if (!SHA256_RE.test(sha256)) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.sha256 必须是 64 位校验值。`);
    }
    const size = item.size;
    if (!Number.isInteger(size) || size < 1 || size > MAX_DOWNLOAD_SIZE) {
      throw new AppError('INVALID_SKILL', `技能清单字段 ${prefix}.size 必须是有效的字节数。`);
    }
    return {
      id,
      name: cleanText(item.name, `${prefix}.name`, { max: 80 }),
      version: cleanText(item.version, `${prefix}.version`, { max: 40 }),
      publisher: cleanText(item.publisher ?? author, `${prefix}.publisher`, { max: 60 }),
      fileName,
      size,
      sha256: sha256.toLowerCase(),
      url,
      page,
      license: cleanText(item.license ?? '', `${prefix}.license`, { max: 80, optional: true, min: 0 }),
      note: cleanText(item.note ?? '', `${prefix}.note`, { max: 120, optional: true, min: 0 }),
      recommended: item.recommended === true
    };
  });
}

function safeRelativePath(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 不能为空。`);
  }
  const normalized = value.replace(/\\/g, '/');
  if (
    normalized.startsWith('/') ||
    normalized.includes('\0') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').some((part) => part === '..' || part === '')
  ) {
    throw new AppError('INVALID_SKILL', `技能清单字段 ${field} 不是安全的相对路径。`);
  }
  return normalized;
}

function normalizeManifest(raw, { forImport = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError('INVALID_SKILL', '技能清单格式不正确。');
  }
  if (raw.schemaVersion !== 1) {
    throw new AppError('INVALID_SKILL', '仅支持 schemaVersion 为 1 的技能包。');
  }
  const id = cleanText(raw.id, 'id', { min: 2, max: 41 });
  if (!ID_RE.test(id)) {
    throw new AppError('INVALID_SKILL', '技能 ID 只能使用小写字母、数字和连字符，并以字母开头。');
  }
  const name = cleanText(raw.name, 'name', { max: 30 });
  const tagline = cleanText(raw.tagline, 'tagline', { max: 100 });
  const description = cleanText(raw.description, 'description', { max: 3000 });
  const version = cleanText(raw.version, 'version', { max: 32 });
  if (!VERSION_RE.test(version)) {
    throw new AppError('INVALID_SKILL', '版本号需使用 1.0.0 这样的语义化格式。');
  }
  const category = cleanText(raw.category, 'category', { max: 16 });
  if (!CATEGORIES.has(category)) {
    throw new AppError('INVALID_SKILL', '技能分类只能是 code、games 或 tools。');
  }
  const author = cleanText(raw.author, 'author', { max: 40 });
  const icon = typeof raw.icon === 'string' && ALLOWED_ICONS.has(raw.icon) ? raw.icon : 'puzzle';
  const accent = typeof raw.accent === 'string' && HEX_COLOR_RE.test(raw.accent) ? raw.accent : '#4E6E63';
  const tags = cleanTextList(raw.tags ?? [], 'tags', { maxItems: 6, maxLength: 18 });
  const features = cleanTextList(raw.features ?? [], 'features', { maxItems: 8, maxLength: 100 });
  const permissions = cleanTextList(raw.permissions ?? [], 'permissions', { maxItems: 8, maxLength: 40 });
  for (const permission of permissions) {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      throw new AppError('INVALID_SKILL', `技能包申请了不受支持的权限：${permission}`);
    }
  }
  const requires = [];
  if (raw.requires !== undefined) {
    if (!Array.isArray(raw.requires) || raw.requires.length > 4) {
      throw new AppError('INVALID_SKILL', '技能清单字段 requires 格式不正确。');
    }
    for (const item of raw.requires) {
      if (!item || typeof item !== 'object') {
        throw new AppError('INVALID_SKILL', '技能清单字段 requires 格式不正确。');
      }
      const runtime = cleanText(item.runtime, 'requires.runtime', { max: 24 });
      if (!['java', 'python'].includes(runtime)) {
        throw new AppError('INVALID_SKILL', `不支持的运行环境声明：${runtime}`);
      }
      requires.push({
        runtime,
        label: cleanText(item.label ?? '', 'requires.label', { max: 80, optional: true, min: 0 })
      });
    }
  }
  const entry = safeRelativePath(raw.entry ?? 'index.html', 'entry');
  const style = raw.style ? safeRelativePath(raw.style, 'style') : '';
  const downloads = normalizeDownloads(raw.downloads, { author });
  if (forImport) {
    // Imported packages are always treated as local entries, never as store cards.
  }
  return {
    schemaVersion: 1,
    id,
    name,
    tagline,
    description,
    category,
    version,
    author,
    icon,
    accent,
    tags,
    features,
    permissions,
    requires,
    downloads,
    entry,
    style,
    featured: raw.featured === true,
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 500
  };
}

async function exists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(temp, file);
}

async function dirSize(dir) {
  let total = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirSize(target);
    else if (entry.isFile()) total += (await fsp.stat(target)).size;
  }
  return total;
}

function resolveInside(root, relative) {
  const target = path.resolve(root, relative);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    if (rel === '') return target;
    throw new AppError('INVALID_SKILL', '技能包内包含不安全的文件路径。');
  }
  return target;
}

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function encodeEntryUrl(id, relative, stamp) {
  const suffix = relative.split('/').map(encodeURIComponent).join('/');
  return `qimu-skill://${id}/${suffix}?v=${encodeURIComponent(stamp)}`;
}

class SkillService {
  constructor({ userDataDir, resourcesSkillsDir, appVersion }) {
    this.userDataDir = userDataDir;
    this.resourcesSkillsDir = resourcesSkillsDir;
    this.appVersion = appVersion;
    this.skillsDir = path.join(userDataDir, 'skills');
    this.dataDir = path.join(userDataDir, 'skill-data');
    this.tempDir = path.join(userDataDir, 'tmp');
    this.registryFile = path.join(userDataDir, 'registry.json');
    this.settingsFile = path.join(userDataDir, 'settings.json');
    this.activityFile = path.join(userDataDir, 'activity.json');
    this.registry = { installed: {} };
    this.settings = cloneValue(DEFAULT_SETTINGS);
    this.activities = [];
    this.catalogManifests = new Map();
    this.catalogSizes = new Map();
    this._dataCache = new Map();
    this._lock = Promise.resolve();
  }

  async init() {
    await fsp.mkdir(this.skillsDir, { recursive: true });
    await fsp.mkdir(this.dataDir, { recursive: true });
    await fsp.mkdir(this.tempDir, { recursive: true });

    this.registry = await readJson(this.registryFile, { installed: {} });
    if (!this.registry || typeof this.registry.installed !== 'object' || this.registry.installed === null) {
      this.registry = { installed: {} };
    }
    this.settings = this._normalizeSettings(await readJson(this.settingsFile, {}));
    const storedActivities = await readJson(this.activityFile, []);
    this.activities = Array.isArray(storedActivities) ? storedActivities.slice(0, 40) : [];

    await this._loadCatalog();

    let registryChanged = false;
    for (const id of Object.keys(this.registry.installed)) {
      const dir = path.join(this.skillsDir, id);
      if (!ID_RE.test(id) || !(await exists(path.join(dir, 'manifest.json')))) {
        delete this.registry.installed[id];
        registryChanged = true;
      }
    }
    if (registryChanged) await writeJson(this.registryFile, this.registry);
    await this._upgradeInstalledBuiltins();
    await writeJson(this.settingsFile, this.settings);
  }

  /**
   * Built-in manifests can gain new fields or drop old permissions between app
   * versions. Installed catalog skills are refreshed in place so an upgrade never
   * leaves an enabled old module unreadable. User-installed packages are untouched.
   */
  async _upgradeInstalledBuiltins() {
    for (const id of Object.keys(this.registry.installed)) {
      const entry = this.registry.installed[id];
      const catalog = this.catalogManifests.get(id);
      if (!entry || entry.source !== 'catalog' || !catalog) continue;
      const raw = await readJson(path.join(this.skillsDir, id, 'manifest.json'), null);
      let installedManifest = null;
      if (raw) {
        try { installedManifest = normalizeManifest(raw); } catch { /* incompatible older format */ }
      }
      if (installedManifest && compareVersions(catalog.version, installedManifest.version) <= 0) continue;

      const sourceDir = path.join(this.resourcesSkillsDir, id);
      const targetDir = path.join(this.skillsDir, id);
      const nonce = crypto.randomBytes(4).toString('hex');
      const stageDir = path.join(this.skillsDir, `.stage-upgrade-${id}-${nonce}`);
      const backupDir = path.join(this.skillsDir, `.backup-upgrade-${id}-${nonce}`);
      let movedOld = false;
      try {
        await fsp.cp(sourceDir, stageDir, { recursive: true, errorOnExist: false });
        if (await exists(targetDir)) {
          await fsp.rename(targetDir, backupDir);
          movedOld = true;
        }
        await fsp.rename(stageDir, targetDir);
      } catch (error) {
        if (movedOld && !(await exists(targetDir)) && (await exists(backupDir))) {
          await fsp.rename(backupDir, targetDir).catch(() => {});
        }
        await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
        console.warn(`[skills] 内置技能 ${id} 自动更新失败：`, error.message);
        continue;
      }
      if (movedOld) await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});
      this.registry.installed[id] = {
        ...entry,
        version: catalog.version,
        enabled: entry.enabled !== false,
        updatedAt: new Date().toISOString(),
        stamp: `${Date.now().toString(36)}-${nonce}`
      };
      await writeJson(this.registryFile, this.registry);
      await this._recordActivity({
        type: 'update',
        skillId: id,
        skillName: catalog.name,
        text: `已自动更新至 v${catalog.version}`
      });
    }
  }

  _normalizeSettings(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const runtimePaths = source.runtimePaths && typeof source.runtimePaths === 'object' ? source.runtimePaths : {};
    return {
      runtimePaths: {
        javaHome: typeof runtimePaths.javaHome === 'string' ? runtimePaths.javaHome.slice(0, 512) : '',
        python: typeof runtimePaths.python === 'string' ? runtimePaths.python.slice(0, 512) : ''
      },
      rememberLastView: source.rememberLastView !== false,
      confirmUninstall: source.confirmUninstall !== false,
      lastView: /^(home|center|settings|skill:[a-z0-9-]+)$/.test(source.lastView || '') ? source.lastView : 'home'
    };
  }

  async _loadCatalog() {
    const index = await readJson(path.join(this.resourcesSkillsDir, 'catalog.json'), { skills: [] });
    const ids = Array.isArray(index.skills) ? index.skills : [];
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      const dir = path.join(this.resourcesSkillsDir, id);
      const raw = await readJson(path.join(dir, 'manifest.json'), null);
      if (!raw) continue;
      try {
        const manifest = normalizeManifest(raw);
        if (manifest.id !== id) {
          throw new AppError('INVALID_SKILL', `目录名与技能 ID 不一致：${id}`);
        }
        const entry = resolveInside(dir, manifest.entry);
        if (!(await exists(entry))) {
          throw new AppError('INVALID_SKILL', `找不到技能入口文件：${manifest.entry}`);
        }
        if (manifest.style && !(await exists(resolveInside(dir, manifest.style)))) {
          throw new AppError('INVALID_SKILL', `找不到技能样式文件：${manifest.style}`);
        }
        this.catalogManifests.set(id, manifest);
        this.catalogSizes.set(id, await dirSize(dir));
      } catch (error) {
        console.error(`[skills] 跳过无效的内置技能 ${id}:`, error.message);
      }
    }
  }

  _exclusive(task) {
    const previous = this._lock;
    let release;
    this._lock = new Promise((resolve) => { release = resolve; });
    return (async () => {
      await previous;
      try {
        return await task();
      } finally {
        release();
      }
    })();
  }

  async _readInstalledManifest(id) {
    if (!ID_RE.test(id)) return null;
    const raw = await readJson(path.join(this.skillsDir, id, 'manifest.json'), null);
    if (!raw) return null;
    try {
      return normalizeManifest(raw);
    } catch {
      return null;
    }
  }

  _publicSkill(manifest, size, installedEntry, installedManifest) {
    const installed = Boolean(installedEntry && installedManifest);
    const enabled = Boolean(installed && installedEntry.enabled);
    const installedVersion = installed ? installedManifest.version : null;
    const stamp = installedEntry?.stamp || installedEntry?.updatedAt || '';
    return {
      ...manifest,
      size,
      installed,
      enabled,
      installedVersion,
      installedAt: installedEntry?.installedAt || null,
      updatedAt: installedEntry?.updatedAt || null,
      source: installedEntry?.source || null,
      hasUpdate: Boolean(installed && compareVersions(manifest.version, installedVersion) > 0),
      entryUrl: enabled ? encodeEntryUrl(manifest.id, installedManifest.entry, stamp) : null,
      styleUrl: enabled && installedManifest.style
        ? encodeEntryUrl(manifest.id, installedManifest.style, stamp)
        : null
    };
  }

  async listSkills() {
    const catalogIds = [...this.catalogManifests.keys()].sort((a, b) => {
      const oa = this.catalogManifests.get(a).order;
      const ob = this.catalogManifests.get(b).order;
      return oa - ob || a.localeCompare(b);
    });
    const result = [];
    const seen = new Set();
    for (const id of catalogIds) {
      const manifest = this.catalogManifests.get(id);
      const installedEntry = this.registry.installed[id];
      const installedManifest = installedEntry ? await this._readInstalledManifest(id) : null;
      result.push(this._publicSkill(manifest, this.catalogSizes.get(id) || 0, installedEntry, installedManifest));
      seen.add(id);
    }
    for (const id of Object.keys(this.registry.installed).sort()) {
      if (seen.has(id)) continue;
      const installedEntry = this.registry.installed[id];
      const installedManifest = await this._readInstalledManifest(id);
      if (!installedManifest) continue;
      const dir = path.join(this.skillsDir, id);
      result.push(this._publicSkill(installedManifest, await dirSize(dir), installedEntry, installedManifest));
    }
    return result;
  }

  async getBootstrap() {
    return {
      skills: await this.listSkills(),
      settings: cloneValue(this.settings),
      activities: cloneValue(this.activities.slice(0, 16)),
      dataDir: this.userDataDir
    };
  }

  getSkillDirForProtocol(id) {
    if (!ID_RE.test(id)) return null;
    const entry = this.registry.installed[id];
    if (!entry || !entry.enabled) return null;
    return path.join(this.skillsDir, id);
  }

  async installFromCatalog(id) {
    return this._exclusive(async () => {
      const manifest = this.catalogManifests.get(id);
      if (!manifest) throw new AppError('SKILL_NOT_FOUND', '没有找到这个技能。');
      const sourceDir = path.join(this.resourcesSkillsDir, id);
      const existing = this.registry.installed[id];
      const existingManifest = existing ? await this._readInstalledManifest(id) : null;
      if (existing && existingManifest) {
        const cmp = compareVersions(manifest.version, existingManifest.version);
        if (cmp === 0) throw new AppError('SKILL_INSTALLED', '这个技能已经安装，可以在“已安装”中启用或打开它。');
        if (cmp < 0) throw new AppError('SKILL_NEWER_INSTALLED', '已安装的版本比技能库中的版本更新。');
      } else if (existing) {
        // Broken leftover directory without a usable manifest: replace it below.
      }

      const nonce = crypto.randomBytes(4).toString('hex');
      const stageDir = path.join(this.skillsDir, `.stage-${id}-${nonce}`);
      const targetDir = path.join(this.skillsDir, id);
      const backupDir = path.join(this.skillsDir, `.backup-${id}-${nonce}`);
      await fsp.cp(sourceDir, stageDir, { recursive: true, errorOnExist: false });
      let movedOld = false;
      try {
        if (await exists(targetDir)) {
          await fsp.rename(targetDir, backupDir);
          movedOld = true;
        }
        await fsp.rename(stageDir, targetDir);
      } catch (error) {
        if (movedOld && !(await exists(targetDir)) && (await exists(backupDir))) {
          await fsp.rename(backupDir, targetDir).catch(() => {});
        }
        await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      if (movedOld) await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});

      const now = new Date().toISOString();
      this.registry.installed[id] = {
        version: manifest.version,
        enabled: existing ? existing.enabled !== false : true,
        installedAt: existing?.installedAt || now,
        updatedAt: now,
        source: 'catalog',
        stamp: `${Date.now().toString(36)}-${nonce}`
      };
      await writeJson(this.registryFile, this.registry);
      await this._recordActivity({
        type: existingManifest ? 'update' : 'install',
        skillId: id,
        skillName: manifest.name,
        text: existingManifest ? `更新至 v${manifest.version}` : '安装到工作台'
      });
      return { id, enabled: this.registry.installed[id].enabled, updated: Boolean(existingManifest) };
    });
  }

  async uninstallSkill(id) {
    return this._exclusive(async () => {
      const entry = this.registry.installed[id];
      if (!entry) throw new AppError('SKILL_NOT_INSTALLED', '这个技能尚未安装。');
      const name = (await this._readInstalledManifest(id))?.name || '技能';
      const dir = path.join(this.skillsDir, id);
      if (await exists(dir)) {
        const trash = path.join(this.tempDir, `remove-${id}-${crypto.randomBytes(4).toString('hex')}`);
        try {
          await fsp.rename(dir, trash);
          await fsp.rm(trash, { recursive: true, force: true });
        } catch {
          await fsp.rm(dir, { recursive: true, force: true });
        }
      }
      delete this.registry.installed[id];
      await writeJson(this.registryFile, this.registry);
      await fsp.rm(path.join(this.dataDir, `${id}.json`), { force: true }).catch(() => {});
      this._dataCache.delete(id);
      await this._recordActivity({ type: 'uninstall', skillId: id, skillName: name, text: '已从工作台卸载' });
      return { id };
    });
  }

  async setSkillEnabled(id, enabled) {
    return this._exclusive(async () => {
      const entry = this.registry.installed[id];
      if (!entry) throw new AppError('SKILL_NOT_INSTALLED', '这个技能尚未安装。');
      const manifest = await this._readInstalledManifest(id);
      if (!manifest) throw new AppError('SKILL_BROKEN', '技能文件不完整，请重新安装。');
      if (entry.enabled === Boolean(enabled)) return { id, enabled: entry.enabled };
      entry.enabled = Boolean(enabled);
      entry.updatedAt = new Date().toISOString();
      await writeJson(this.registryFile, this.registry);
      await this._recordActivity({
        type: enabled ? 'enable' : 'disable',
        skillId: id,
        skillName: manifest.name,
        text: enabled ? '已启用' : '已停用'
      });
      return { id, enabled: entry.enabled };
    });
  }

  async importSkillFromZip(zipPath) {
    const tempRoot = path.join(this.tempDir, `import-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const stat = await fsp.stat(zipPath);
      if (!stat.isFile()) throw new AppError('INVALID_PACKAGE', '请选择有效的技能包文件。');
      if (stat.size > MAX_ZIP_BYTES) throw new AppError('INVALID_PACKAGE', '技能包超过 25 MB 上限。');
      let zip;
      try {
        zip = new AdmZip(await fsp.readFile(zipPath));
      } catch {
        throw new AppError('INVALID_PACKAGE', '无法读取这个压缩包，请确认它是有效的 ZIP 技能包。');
      }
      const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
      if (!entries.length) throw new AppError('INVALID_PACKAGE', '技能包是空的。');
      if (zip.getEntries().length > MAX_ZIP_ENTRIES) throw new AppError('INVALID_PACKAGE', '技能包内文件数量过多。');
      let declaredTotal = 0;
      const prepared = [];
      for (const entry of entries) {
        const rawName = String(entry.entryName || '').replace(/\\/g, '/');
        if (!rawName || rawName.includes('\0') || rawName.startsWith('/') || /^[a-zA-Z]:/.test(rawName)) {
          throw new AppError('INVALID_PACKAGE', '技能包内包含不安全的文件路径。');
        }
        const normalized = path.posix.normalize(rawName);
        if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
          throw new AppError('INVALID_PACKAGE', '技能包内包含不安全的文件路径。');
        }
        const declared = Number(entry.header?.size ?? 0);
        declaredTotal += Number.isFinite(declared) ? declared : 0;
        if (declaredTotal > MAX_EXTRACTED_BYTES) {
          throw new AppError('INVALID_PACKAGE', '技能包解压后的体积超过 20 MB 上限。');
        }
        prepared.push({ entry, normalized });
      }
      await fsp.mkdir(tempRoot, { recursive: true });
      let actualTotal = 0;
      for (const { entry, normalized } of prepared) {
        const target = path.resolve(tempRoot, normalized);
        const rel = path.relative(tempRoot, target);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new AppError('INVALID_PACKAGE', '技能包内包含不安全的文件路径。');
        }
        const data = entry.getData();
        actualTotal += data.length;
        if (actualTotal > MAX_EXTRACTED_BYTES) {
          throw new AppError('INVALID_PACKAGE', '技能包解压后的体积超过 20 MB 上限。');
        }
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, data);
      }

      let packageRoot = tempRoot;
      if (!(await exists(path.join(tempRoot, 'manifest.json')))) {
        const children = (await fsp.readdir(tempRoot, { withFileTypes: true })).filter((item) => item.isDirectory());
        const candidates = [];
        for (const child of children) {
          if (await exists(path.join(tempRoot, child.name, 'manifest.json'))) {
            candidates.push(path.join(tempRoot, child.name));
          }
        }
        if (candidates.length !== 1) {
          throw new AppError('INVALID_PACKAGE', '技能包根部需要包含 manifest.json（或仅有一层同名的技能文件夹）。');
        }
        packageRoot = candidates[0];
      }

      const raw = await readJson(path.join(packageRoot, 'manifest.json'), null);
      const manifest = normalizeManifest(raw, { forImport: true });
      const entry = resolveInside(packageRoot, manifest.entry);
      if (!(await exists(entry))) throw new AppError('INVALID_PACKAGE', `技能包缺少入口文件：${manifest.entry}`);
      if (manifest.style && !(await exists(resolveInside(packageRoot, manifest.style)))) {
        throw new AppError('INVALID_PACKAGE', `技能包缺少样式文件：${manifest.style}`);
      }

      return await this._exclusive(async () => {
        const existing = this.registry.installed[manifest.id];
        const existingManifest = existing ? await this._readInstalledManifest(manifest.id) : null;
        if (existing && existingManifest) {
          const cmp = compareVersions(manifest.version, existingManifest.version);
          if (cmp <= 0) {
            throw new AppError('SKILL_EXISTS', '已安装同 ID 的技能。请先卸载，或提高技能包版本号后再导入。');
          }
        }
        const nonce = crypto.randomBytes(4).toString('hex');
        const stageDir = path.join(this.skillsDir, `.stage-${manifest.id}-${nonce}`);
        const targetDir = path.join(this.skillsDir, manifest.id);
        const backupDir = path.join(this.skillsDir, `.backup-${manifest.id}-${nonce}`);
        await fsp.cp(packageRoot, stageDir, { recursive: true });
        let movedOld = false;
        try {
          if (await exists(targetDir)) {
            await fsp.rename(targetDir, backupDir);
            movedOld = true;
          }
          await fsp.rename(stageDir, targetDir);
        } catch (error) {
          if (movedOld && !(await exists(targetDir)) && (await exists(backupDir))) {
            await fsp.rename(backupDir, targetDir).catch(() => {});
          }
          await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
          throw error;
        }
        if (movedOld) await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});
        const now = new Date().toISOString();
        this.registry.installed[manifest.id] = {
          version: manifest.version,
          enabled: existing ? existing.enabled !== false : true,
          installedAt: existing?.installedAt || now,
          updatedAt: now,
          source: 'imported',
          stamp: `${Date.now().toString(36)}-${nonce}`
        };
        await writeJson(this.registryFile, this.registry);
        await this._recordActivity({
          type: existingManifest ? 'update' : 'import',
          skillId: manifest.id,
          skillName: manifest.name,
          text: existingManifest ? `导入更新至 v${manifest.version}` : '技能包已导入'
        });
        return { id: manifest.id, name: manifest.name, updated: Boolean(existingManifest) };
      });
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  async getSettings() {
    return cloneValue(this.settings);
  }

  async updateSettings(patch) {
    if (!patch || typeof patch !== 'object') throw new AppError('INVALID_SETTINGS', '设置内容格式不正确。');
    const next = cloneValue(this.settings);
    if ('rememberLastView' in patch) {
      if (typeof patch.rememberLastView !== 'boolean') throw new AppError('INVALID_SETTINGS', '设置项 rememberLastView 必须是布尔值。');
      next.rememberLastView = patch.rememberLastView;
    }
    if ('confirmUninstall' in patch) {
      if (typeof patch.confirmUninstall !== 'boolean') throw new AppError('INVALID_SETTINGS', '设置项 confirmUninstall 必须是布尔值。');
      next.confirmUninstall = patch.confirmUninstall;
    }
    if ('lastView' in patch) {
      if (typeof patch.lastView !== 'string' || !/^(home|center|settings|skill:[a-z0-9-]+)$/.test(patch.lastView)) {
        throw new AppError('INVALID_SETTINGS', '设置项 lastView 格式不正确。');
      }
      next.lastView = patch.lastView;
    }
    if ('runtimePaths' in patch) {
      if (!patch.runtimePaths || typeof patch.runtimePaths !== 'object') throw new AppError('INVALID_SETTINGS', '运行环境路径格式不正确。');
      if ('javaHome' in patch.runtimePaths) {
        if (typeof patch.runtimePaths.javaHome !== 'string' || patch.runtimePaths.javaHome.length > 512) {
          throw new AppError('INVALID_SETTINGS', 'Java 路径格式不正确。');
        }
        next.runtimePaths.javaHome = patch.runtimePaths.javaHome;
      }
      if ('python' in patch.runtimePaths) {
        if (typeof patch.runtimePaths.python !== 'string' || patch.runtimePaths.python.length > 512) {
          throw new AppError('INVALID_SETTINGS', 'Python 路径格式不正确。');
        }
        next.runtimePaths.python = patch.runtimePaths.python;
      }
    }
    return this._exclusive(async () => {
      this.settings = next;
      await writeJson(this.settingsFile, this.settings);
      return cloneValue(this.settings);
    });
  }

  async _loadSkillData(id) {
    if (this._dataCache.has(id)) return this._dataCache.get(id);
    const data = await readJson(path.join(this.dataDir, `${id}.json`), {});
    const safe = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    this._dataCache.set(id, safe);
    return safe;
  }

  _assertInstalled(id) {
    if (!ID_RE.test(id) || !this.registry.installed[id]) {
      throw new AppError('SKILL_NOT_INSTALLED', '技能未安装，无法访问它的本地数据。');
    }
  }

  async assertPermission(id, permission) {
    if (!ID_RE.test(id) || !this.registry.installed[id]) {
      throw new AppError('SKILL_NOT_INSTALLED', '技能未安装。');
    }
    if (!this.registry.installed[id].enabled) {
      throw new AppError('SKILL_DISABLED', '技能已停用，请先启用它。');
    }
    const manifest = await this._readInstalledManifest(id);
    if (!manifest) throw new AppError('SKILL_BROKEN', '技能文件不完整，请重新安装。');
    if (!manifest.permissions.includes(permission)) {
      throw new AppError('PERMISSION_DENIED', '这个技能没有申请所需的权限。');
    }
    return manifest;
  }

  async storageGet(id, key, fallback = null) {
    this._assertInstalled(id);
    if (!STORAGE_KEY_RE.test(key)) throw new AppError('INVALID_STORAGE', '存储键名不合法。');
    const data = await this._loadSkillData(id);
    return Object.prototype.hasOwnProperty.call(data, key) ? cloneValue(data[key]) : cloneValue(fallback);
  }

  async storageSet(id, key, value) {
    return this._exclusive(async () => {
      this._assertInstalled(id);
      if (!STORAGE_KEY_RE.test(key)) throw new AppError('INVALID_STORAGE', '存储键名不合法。');
      const data = await this._loadSkillData(id);
      const candidate = { ...data, [key]: value };
      let serialized;
      try {
        serialized = JSON.stringify(candidate);
      } catch {
        throw new AppError('INVALID_STORAGE', '这份数据无法保存。');
      }
      if (serialized.length > MAX_STORAGE_BYTES) {
        throw new AppError('STORAGE_FULL', '技能本地数据已超过 512 KB 上限。');
      }
      await writeJson(path.join(this.dataDir, `${id}.json`), candidate);
      this._dataCache.set(id, JSON.parse(serialized));
      return true;
    });
  }

  async _recordActivity(entry) {
    const record = {
      id: crypto.randomUUID(),
      type: entry.type || 'skill',
      skillId: entry.skillId || null,
      skillName: entry.skillName || '工作台',
      text: String(entry.text || '').slice(0, 140),
      at: new Date().toISOString()
    };
    this.activities.unshift(record);
    if (this.activities.length > 40) this.activities.length = 40;
    await writeJson(this.activityFile, this.activities).catch((error) => {
      console.error('[activity] 写入失败：', error.message);
    });
    return record;
  }

  async logActivityFromSkill(id, text) {
    this._assertInstalled(id);
    const entry = this.registry.installed[id];
    if (!entry || !entry.enabled) throw new AppError('SKILL_DISABLED', '技能已停用。');
    const manifest = await this._readInstalledManifest(id);
    return this._recordActivity({
      type: 'skill',
      skillId: id,
      skillName: manifest?.name || '技能',
      text: String(text || '').trim().slice(0, 140)
    });
  }
}

module.exports = {
  SkillService,
  AppError,
  normalizeManifest,
  normalizeDownloads,
  compareVersions,
  DEFAULT_SETTINGS,
  ID_RE,
  ALLOWED_PERMISSIONS
};
