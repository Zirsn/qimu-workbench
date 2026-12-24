'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { AppError } = require('./app-error');

const DEFAULT_REPOSITORY = 'https://github.com/Zirsn/qimu-workbench';
const DEFAULT_CATALOG_URL = 'https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json';
const DEFAULT_CATALOG_MIRRORS = [
  'https://cdn.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json',
  'https://fastly.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json'
];
const MAX_CATALOG_BYTES = 1024 * 1024;
const MAX_PACKAGE_BYTES = 25 * 1024 * 1024;
const SHA256_RE = /^[a-f0-9]{64}$/;
const PACKAGE_PATH_RE = /^[A-Za-z0-9._/-]+$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function normalizeCatalogEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new AppError('INVALID_CATALOG_URL', `技能库地址无效：${value}`);
  }
  const local = LOOPBACK_HOSTS.has(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password) {
    throw new AppError('INVALID_CATALOG_URL', '技能库地址必须使用 HTTPS（本机测试可使用回环地址）。');
  }
  return url.toString();
}

function normalizeCatalogUrls(catalogUrl, mirrors = []) {
  const primary = normalizeCatalogEndpoint(catalogUrl || DEFAULT_CATALOG_URL);
  const list = [primary];
  for (const mirror of Array.isArray(mirrors) ? mirrors : []) {
    if (typeof mirror !== 'string' || !mirror.trim()) continue;
    try {
      const normalized = normalizeCatalogEndpoint(mirror.trim());
      if (!list.includes(normalized)) list.push(normalized);
    } catch {
      console.warn('[catalog] 已忽略无效的镜像地址。');
    }
  }
  return { primary, list };
}

function normalizePackagePath(value) {
  if (typeof value !== 'string' || !value || value.length > 240 || !PACKAGE_PATH_RE.test(value)) {
    throw new AppError('INVALID_CATALOG', '技能库中的安装包路径无效。');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new AppError('INVALID_CATALOG', '技能库中的安装包路径无效。');
  }
  return value;
}

function parseCatalog(raw, normalizeManifest) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError('INVALID_CATALOG', '技能库索引格式不正确。');
  }
  if (raw.schemaVersion !== 2) {
    throw new AppError('INVALID_CATALOG', '技能库索引版本不受支持。');
  }
  if (!Array.isArray(raw.skills) || raw.skills.length > 100) {
    throw new AppError('INVALID_CATALOG', '技能库索引中的技能列表格式不正确。');
  }
  const repository = typeof raw.repository === 'string' && raw.repository.trim() && raw.repository.length <= 200
    ? raw.repository.trim()
    : DEFAULT_REPOSITORY;
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : '';
  const seen = new Set();
  const skills = [];
  for (const item of raw.skills) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !item.manifest || !item.package) {
      throw new AppError('INVALID_CATALOG', '技能库中存在格式不完整的技能条目。');
    }
    let manifest;
    try {
      manifest = normalizeManifest(item.manifest);
    } catch (error) {
      throw new AppError('INVALID_CATALOG', `技能库中的技能清单无效：${error.message}`);
    }
    if (item.id !== manifest.id) {
      throw new AppError('INVALID_CATALOG', `技能库条目与清单 ID 不一致：${String(item.id || '未知')}`);
    }
    if (seen.has(manifest.id)) {
      throw new AppError('INVALID_CATALOG', `技能库中包含重复的技能：${manifest.id}`);
    }
    const packagePath = normalizePackagePath(item.package.path ?? item.package.url);
    const sha256 = typeof item.package.sha256 === 'string' ? item.package.sha256.toLowerCase() : '';
    const size = item.package.size;
    if (!SHA256_RE.test(sha256)) {
      throw new AppError('INVALID_CATALOG', `技能 ${manifest.id} 的安装包缺少有效的 SHA-256 校验值。`);
    }
    if (!Number.isInteger(size) || size < 1 || size > MAX_PACKAGE_BYTES) {
      throw new AppError('INVALID_CATALOG', `技能 ${manifest.id} 的安装包大小无效。`);
    }
    const file = path.posix.basename(packagePath);
    seen.add(manifest.id);
    skills.push({
      id: manifest.id,
      manifest,
      package: { path: packagePath, file, size, sha256 }
    });
  }
  return { schemaVersion: 2, repository, updatedAt, skills };
}

async function fetchBuffer(fetchImpl, url, { timeoutMs, maxBytes }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'application/json, application/zip, application/octet-stream;q=0.9, */*;q=0.8',
        'user-agent': 'Qimu-Workbench'
      }
    });
    if (!response || typeof response.arrayBuffer !== 'function') throw new Error('empty response');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const declared = Number(response.headers?.get?.('content-length') || 0);
    if (declared > maxBytes) throw new Error('response too large');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error('response too large');
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

class SkillCatalogService {
  constructor({
    cacheFile,
    catalogUrl,
    mirrors = DEFAULT_CATALOG_MIRRORS,
    fetchImpl = globalThis.fetch,
    timeoutMs = 7000,
    normalizeManifest
  }) {
    if (typeof normalizeManifest !== 'function') throw new TypeError('normalizeManifest is required');
    this.cacheFile = cacheFile;
    const normalized = normalizeCatalogUrls(catalogUrl, mirrors);
    this.catalogUrl = normalized.primary;
    this.catalogUrls = normalized.list;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 7000;
    this.normalizeManifest = normalizeManifest;
    this.catalog = null;
    this.entries = [];
    this.sourceUrl = '';
    this.lastSyncedAt = null;
    this.status = 'idle';
    this.error = '';
    this._inflight = null;
  }

  getState() {
    return {
      status: this.status,
      lastSyncedAt: this.lastSyncedAt,
      error: this.error,
      sourceUrl: this.sourceUrl,
      catalogUrl: this.catalogUrl,
      repository: this.catalog?.repository || DEFAULT_REPOSITORY,
      totalBytes: this.entries.reduce((sum, entry) => sum + entry.package.size, 0)
    };
  }

  getSkills() {
    return this.entries;
  }

  _apply(catalog, sourceUrl, lastSyncedAt) {
    this.catalog = catalog;
    this.entries = catalog.skills;
    this.sourceUrl = sourceUrl;
    this.lastSyncedAt = lastSyncedAt;
  }

  async loadCache() {
    if (!this.cacheFile) return false;
    try {
      const cached = JSON.parse(await fsp.readFile(this.cacheFile, 'utf8'));
      if (!cached || cached.schemaVersion !== 1 || !cached.fetchedAt) return false;
      const catalog = parseCatalog(cached.catalog, this.normalizeManifest);
      const source = this.catalogUrls.includes(cached.sourceUrl) ? cached.sourceUrl : this.catalogUrl;
      this._apply(catalog, source, cached.fetchedAt);
      this.status = 'ready';
      this.error = '';
      return true;
    } catch {
      return false;
    }
  }

  async _saveCache(sourceUrl) {
    if (!this.cacheFile) return;
    const record = {
      schemaVersion: 1,
      fetchedAt: this.lastSyncedAt,
      sourceUrl,
      catalog: this.catalog
    };
    await fsp.mkdir(path.dirname(this.cacheFile), { recursive: true });
    const temp = `${this.cacheFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fsp.writeFile(temp, JSON.stringify(record, null, 2), 'utf8');
      await fsp.rename(temp, this.cacheFile);
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async refresh() {
    if (this._inflight) return this._inflight;
    this.status = 'loading';
    this.error = '';
    this._inflight = (async () => {
      let firstError = null;
      for (const url of this.catalogUrls) {
        try {
          const buffer = await fetchBuffer(this.fetchImpl, url, {
            timeoutMs: this.timeoutMs,
            maxBytes: MAX_CATALOG_BYTES
          });
          let raw;
          try {
            raw = JSON.parse(buffer.toString('utf8'));
          } catch {
            throw new AppError('INVALID_CATALOG', '技能库索引不是有效的 JSON。');
          }
          const catalog = parseCatalog(raw, this.normalizeManifest);
          const fetchedAt = new Date().toISOString();
          this._apply(catalog, url, fetchedAt);
          this.status = 'ready';
          this.error = '';
          try {
            await this._saveCache(url);
          } catch (error) {
            console.warn('[catalog] 无法保存技能库缓存：', error.message);
          }
          return catalog;
        } catch (error) {
          if (!firstError) firstError = error;
        }
      }
      this.status = 'error';
      this.error = '暂时无法连接 GitHub 技能库，请检查网络后重试。';
      throw new AppError('CATALOG_UNAVAILABLE', this.error);
    })();
    try {
      return await this._inflight;
    } finally {
      this._inflight = null;
    }
  }

  async downloadPackage(entry) {
    const pkg = entry.package;
    const bases = [...new Set([this.sourceUrl || this.catalogUrl, ...this.catalogUrls])];
    let lastError = null;
    for (const base of bases) {
      try {
        const url = new URL(pkg.path, base).toString();
        const buffer = await fetchBuffer(this.fetchImpl, url, {
          timeoutMs: Math.max(this.timeoutMs, 20000),
          maxBytes: pkg.size
        });
        if (buffer.length !== pkg.size) throw new Error('size mismatch');
        const digest = crypto.createHash('sha256').update(buffer).digest('hex');
        if (digest !== pkg.sha256) throw new Error('sha256 mismatch');
        return { buffer, url };
      } catch (error) {
        lastError = error;
      }
    }
    console.warn('[catalog] 安装包获取失败：', lastError?.message || 'unknown error');
    throw new AppError('PACKAGE_DOWNLOAD_FAILED', '安装包下载或校验失败，请检查网络后重试。');
  }
}

module.exports = {
  SkillCatalogService,
  parseCatalog,
  normalizeCatalogUrls,
  normalizeCatalogEndpoint,
  fetchBuffer,
  DEFAULT_REPOSITORY,
  DEFAULT_CATALOG_URL,
  DEFAULT_CATALOG_MIRRORS,
  MAX_CATALOG_BYTES,
  MAX_PACKAGE_BYTES
};
