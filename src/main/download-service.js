'use strict';

const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const net = require('node:net');
const { AppError } = require('./skill-service');

const PROGRESS_INTERVAL_MS = 120;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'Qimu-Workbench/1.1 (+https://github.com/)';

function abortError() {
  const error = new Error('下载已取消。');
  error.name = 'AbortError';
  return error;
}

function isPrivateIpv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n > 255)) return true;
  const [a, b] = octets;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(host) {
  if (!net.isIPv6(host)) return false;
  const normalized = host.toLowerCase();
  // WHATWG URL normalizes IPv4-mapped addresses to forms such as ::ffff:7f00:1.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mapped) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    const dotted = `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
    return isPrivateIpv4(dotted);
  }
  const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
  if (mappedDotted) return isPrivateIpv4(mappedDotted[1]);
  if (normalized === '::' || normalized === '::1') return true;
  const groups = normalized.split(':');
  const firstGroup = parseInt(groups[0] || '0', 16);
  const secondGroup = parseInt(groups[1] || '0', 16);
  // Allow only global unicast. This also rejects IPv4-mapped/compatible, ULA,
  // link-local and multicast forms without needing to enumerate every prefix.
  if ((firstGroup & 0xe000) !== 0x2000) return true; // outside 2000::/3
  if (firstGroup === 0x2001 && (secondGroup === 0x0000 || secondGroup === 0x0db8)) return true; // Teredo / documentation
  if (firstGroup === 0x2002) return true; // 6to4 can embed private IPv4 destinations
  return false;
}

/**
 * Only public HTTPS endpoints are accepted for installer downloads. Redirects are
 * checked with the same rule, so a download cannot be bounced to a local address.
 */
function assertDownloadUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new AppError('UNSAFE_DOWNLOAD_URL', '下载地址格式不正确。');
  }
  if (url.protocol !== 'https:') {
    throw new AppError('UNSAFE_DOWNLOAD_URL', '安装包只允许从 HTTPS 地址下载。');
  }
  if (url.username || url.password) {
    throw new AppError('UNSAFE_DOWNLOAD_URL', '下载地址中不能包含登录信息。');
  }
  if (url.port && url.port !== '443') {
    throw new AppError('UNSAFE_DOWNLOAD_URL', '安装包只允许从标准的 HTTPS 端口下载。');
  }
  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.+$/, '');
  const isLocalName =
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || host.endsWith('.home.arpa');
  if (isLocalName || isPrivateIpv6(host) || isPrivateIpv4(host)) {
    throw new AppError('UNSAFE_DOWNLOAD_URL', '下载地址不能指向本机或局域网。');
  }
  return url;
}

function describeDownloadError(error) {
  if (error instanceof AppError) return error.message;
  if (error && (error.code === 'ENOSPC')) return '磁盘空间不足，无法保存安装包。';
  if (error && (error.code === 'EACCES' || error.code === 'EPERM')) {
    return '无法写入下载文件夹，请检查文件夹权限。';
  }
  if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return '下载连接中断，请重试。';
  }
  return '下载没有完成，请检查网络连接后重试。';
}

class DownloadService extends EventEmitter {
  constructor({
    skillService,
    downloadDir,
    fetchImpl = (...args) => globalThis.fetch(...args),
    openPath = async () => '',
    showItemInFolder = () => {},
    openExternal = async () => {}
  }) {
    super();
    if (!downloadDir) throw new Error('DownloadService requires a downloadDir');
    this.skillService = skillService;
    this.downloadDir = path.resolve(downloadDir);
    this.fetchImpl = fetchImpl;
    this.openPath = openPath;
    this.showItemInFolder = showItemInFolder;
    this.openExternal = openExternal;
    this._tasks = new Map();
    this._lastNotify = new Map();
    this._emitChains = new Map();
    this._disposed = false;
  }

  _key(skillId, downloadId) {
    return `${skillId}:${downloadId}`;
  }

  _locate(skillId, def) {
    const skillDir = path.resolve(this.downloadDir, skillId);
    const filePath = path.resolve(skillDir, def.fileName);
    if (!filePath.startsWith(skillDir + path.sep)) {
      throw new AppError('INVALID_DOWNLOAD', '安装包文件名不安全。');
    }
    return {
      skillDir,
      filePath,
      partPath: `${filePath}.qimu-part`,
      markerPath: `${filePath}.qimu-ok`
    };
  }

  async _regularFileWithSize(filePath, size) {
    try {
      const stat = await fsp.stat(filePath);
      return stat.isFile() && stat.size === size;
    } catch {
      return false;
    }
  }

  async _isVerified(skillId, def) {
    const paths = this._locate(skillId, def);
    if (!(await this._regularFileWithSize(paths.filePath, def.size))) return false;
    try {
      const marker = JSON.parse(await fsp.readFile(paths.markerPath, 'utf8'));
      return marker && marker.sha256 === def.sha256 && marker.size === def.size;
    } catch {
      return false;
    }
  }

  async _writeMarker(paths, def) {
    const temp = `${paths.markerPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(temp, JSON.stringify({ sha256: def.sha256, size: def.size }), 'utf8');
    await fsp.rename(temp, paths.markerPath);
  }

  _resolveDefinition(manifest, downloadId) {
    const def = Array.isArray(manifest.downloads)
      ? manifest.downloads.find((item) => item.id === downloadId)
      : null;
    if (!def) {
      throw new AppError('DOWNLOAD_NOT_FOUND', '这个下载项不存在，模块可能已经更新。');
    }
    return def;
  }

  async _permissionAndDefinition(skillId, downloadId) {
    if (typeof skillId !== 'string' || typeof downloadId !== 'string') {
      throw new AppError('INVALID_REQUEST', '下载参数不正确。');
    }
    const manifest = await this.skillService.assertPermission(skillId, 'download:file');
    return { manifest, def: this._resolveDefinition(manifest, downloadId) };
  }

  _taskSnapshot(skillId, def, task, downloaded) {
    const paths = this._locate(skillId, def);
    const state = task ? task.state : (downloaded ? 'completed' : 'idle');
    const received = state === 'completed' ? def.size : (task ? task.received : 0);
    const percent = state === 'completed'
      ? 100
      : Math.min(100, Math.floor((received / def.size) * 100));
    return {
      id: def.id,
      skillId,
      name: def.name,
      version: def.version,
      publisher: def.publisher,
      fileName: def.fileName,
      size: def.size,
      sha256: def.sha256,
      url: def.url,
      page: def.page,
      license: def.license,
      note: def.note,
      recommended: def.recommended,
      state,
      received,
      percent,
      bytesPerSecond: state === 'downloading' && task ? task.bytesPerSecond : 0,
      error: task ? task.error : '',
      errorCode: task ? task.errorCode : '',
      filePath: state === 'completed' ? paths.filePath : '',
      downloaded: Boolean(downloaded),
      updatedAt: task ? task.updatedAt : 0
    };
  }

  async list(skillId) {
    if (typeof skillId !== 'string') {
      throw new AppError('INVALID_REQUEST', '缺少技能 ID。');
    }
    const manifest = await this.skillService.assertPermission(skillId, 'download:file');
    const tasks = [];
    for (const def of manifest.downloads || []) {
      const task = this._tasks.get(this._key(skillId, def.id));
      let downloaded = false;
      if (task?.state === 'completed' || !task) {
        downloaded = await this._isVerified(skillId, def);
      }
      tasks.push(this._taskSnapshot(skillId, def, task, downloaded));
    }
    return { directory: this.downloadDir, tasks };
  }

  async _openResponse(task, signal) {
    let current = task.def.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      assertDownloadUrl(current);
      if (signal.aborted) throw abortError();
      let response;
      try {
        response = await this.fetchImpl(current, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/octet-stream',
            'Accept-Encoding': 'identity'
          }
        });
      } catch (error) {
        if (signal.aborted) throw abortError();
        throw error;
      }
      if (signal.aborted) {
        try { await response.body?.cancel(); } catch { /* ignore */ }
        throw abortError();
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        try { await response.body?.cancel(); } catch { /* ignore */ }
        if (!location) {
          throw new AppError('DOWNLOAD_REDIRECT_ERROR', '下载源返回了不完整的跳转信息。');
        }
        if (hop === MAX_REDIRECTS) {
          throw new AppError('DOWNLOAD_REDIRECT_ERROR', '下载地址跳转次数过多，已停止。');
        }
        try {
          current = new URL(location, current).toString();
        } catch {
          throw new AppError('DOWNLOAD_REDIRECT_ERROR', '下载源返回了无效的跳转地址。');
        }
        continue;
      }
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* ignore */ }
        throw new AppError('DOWNLOAD_HTTP_ERROR', `下载源返回异常（HTTP ${response.status}），请稍后重试。`);
      }
      return response;
    }
    throw new AppError('DOWNLOAD_REDIRECT_ERROR', '下载地址跳转次数过多，已停止。');
  }

  async _hashFile(task, signal) {
    const hash = crypto.createHash('sha256');
    let received = 0;
    const stream = fs.createReadStream(task.paths.filePath, { highWaterMark: 1024 * 1024 });
    try {
      for await (const chunk of stream) {
        if (signal.aborted) throw abortError();
        hash.update(chunk);
        received += chunk.length;
        task.received = received;
        task.updatedAt = Date.now();
        this._notify(task.skillId);
      }
    } catch (error) {
      stream.destroy();
      if (signal.aborted) throw abortError();
      throw error;
    }
    return hash.digest('hex');
  }

  async _runTask(task) {
    const { def, skillId, paths, controller } = task;
    const signal = controller.signal;
    const notify = (force = false) => this._notify(skillId, force);
    try {
      await fsp.mkdir(paths.skillDir, { recursive: true });
      if (signal.aborted) throw abortError();

      if (await this._isVerified(skillId, def)) {
        task.state = 'completed';
        task.received = def.size;
        return;
      }

      await fsp.rm(paths.markerPath, { force: true }).catch(() => {});
      if (await this._regularFileWithSize(paths.filePath, def.size)) {
        task.state = 'verifying';
        task.received = 0;
        task.updatedAt = Date.now();
        notify(true);
        const existingDigest = await this._hashFile(task, signal);
        if (signal.aborted) throw abortError();
        if (existingDigest === def.sha256) {
          await this._writeMarker(paths, def);
          task.state = 'completed';
          task.received = def.size;
          return;
        }
      }
      await fsp.rm(paths.filePath, { force: true }).catch(() => {});
      await fsp.rm(paths.partPath, { force: true }).catch(() => {});

      task.state = 'downloading';
      task.received = 0;
      task.error = '';
      task.errorCode = '';
      task.startedAt = Date.now();
      task.updatedAt = Date.now();
      task.bytesPerSecond = 0;
      notify(true);

      const response = await this._openResponse(task, signal);
      const declaredLength = response.headers.get('content-length');
      if (declaredLength !== null && Number.isFinite(Number(declaredLength)) &&
          Number(declaredLength) !== def.size) {
        try { await response.body?.cancel(); } catch { /* ignore */ }
        throw new AppError('DOWNLOAD_SIZE_MISMATCH', '下载源给出的文件大小与预期不符，已取消下载。');
      }
      if (!response.body) {
        throw new AppError('DOWNLOAD_EMPTY_BODY', '下载源没有返回文件内容。');
      }

      const reader = response.body.getReader();
      const hash = crypto.createHash('sha256');
      let received = 0;
      let handle = null;
      try {
        handle = await fsp.open(paths.partPath, 'w');
        while (true) {
          if (signal.aborted) throw abortError();
          const { done, value } = await reader.read();
          if (done) break;
          if (signal.aborted) throw abortError();
          const buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          received += buffer.length;
          if (received > def.size) {
            try { await reader.cancel(); } catch { /* ignore */ }
            throw new AppError('DOWNLOAD_SIZE_MISMATCH', '下载文件比预期更大，已停止。');
          }
          hash.update(buffer);
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset);
            if (!bytesWritten) throw new Error('无法写入安装包文件。');
            offset += bytesWritten;
          }
          task.received = received;
          task.updatedAt = Date.now();
          const elapsed = Math.max(1, task.updatedAt - task.startedAt);
          task.bytesPerSecond = Math.round((received / elapsed) * 1000);
          notify();
        }
      } finally {
        if (handle) await handle.close().catch(() => {});
      }
      if (signal.aborted) throw abortError();
      if (received !== def.size) {
        throw new AppError('DOWNLOAD_SIZE_MISMATCH', '下载文件不完整，请重新下载。');
      }

      task.state = 'verifying';
      task.updatedAt = Date.now();
      notify(true);
      const digest = hash.digest('hex');
      if (digest !== def.sha256) {
        throw new AppError('DOWNLOAD_CHECKSUM_MISMATCH', '安装包校验未通过，文件可能已损坏，请重新下载。');
      }
      await fsp.rename(paths.partPath, paths.filePath);
      await this._writeMarker(paths, def);
      task.state = 'completed';
      task.received = def.size;
      task.bytesPerSecond = 0;
    } catch (error) {
      await fsp.rm(paths.partPath, { force: true }).catch(() => {});
      if (signal.aborted) {
        task.state = 'cancelled';
        task.received = 0;
        task.bytesPerSecond = 0;
        task.error = '';
        task.errorCode = '';
      } else if (error?.code === 'DOWNLOAD_CHECKSUM_MISMATCH') {
        // A file assembled from a failed checksum must never be left behind.
        await fsp.rm(paths.filePath, { force: true }).catch(() => {});
        await fsp.rm(paths.markerPath, { force: true }).catch(() => {});
        task.state = 'failed';
        task.error = describeDownloadError(error);
        task.errorCode = error.code;
        task.bytesPerSecond = 0;
      } else {
        task.state = 'failed';
        task.error = describeDownloadError(error);
        task.errorCode = typeof error?.code === 'string' ? error.code : 'DOWNLOAD_FAILED';
        task.bytesPerSecond = 0;
      }
    } finally {
      if (task.controller === controller) task.controller = null;
      task.updatedAt = Date.now();
      notify(true);
    }
  }

  async start(skillId, downloadId) {
    if (this._disposed) throw new AppError('DOWNLOAD_UNAVAILABLE', '下载服务当前不可用。');
    const { def } = await this._permissionAndDefinition(skillId, downloadId);
    const key = this._key(skillId, downloadId);
    let task = this._tasks.get(key);
    const isActive = (candidate) => candidate &&
      (candidate.state === 'downloading' || candidate.state === 'verifying') &&
      Boolean(candidate.controller);
    if (isActive(task)) return this._taskSnapshot(skillId, def, task, false);
    if (task?.promise) await task.promise;
    task = this._tasks.get(key);
    if (isActive(task)) return this._taskSnapshot(skillId, def, task, false);
    const paths = this._locate(skillId, def);
    // A verified file may exist after an app restart (no in-memory task yet), or
    // after an earlier task failed. Treat it as completed immediately rather
    // than creating a new task that briefly reports "downloading".
    if (await this._isVerified(skillId, def)) {
      if (!task || task.state !== 'completed') {
        task = {
          skillId,
          def,
          paths,
          state: 'completed',
          received: def.size,
          error: '',
          errorCode: '',
          startedAt: 0,
          updatedAt: Date.now(),
          bytesPerSecond: 0,
          controller: null,
          promise: null
        };
        this._tasks.set(key, task);
        this._notify(skillId, true);
      }
      return this._taskSnapshot(skillId, def, task, true);
    }

    // The verification above is asynchronous; another start() may have created
    // an active or already-finished task for the same download while we waited.
    const current = this._tasks.get(key);
    if (isActive(current)) return this._taskSnapshot(skillId, def, current, false);
    if (current?.state === 'completed' && await this._isVerified(skillId, def)) {
      return this._taskSnapshot(skillId, def, current, true);
    }

    const controller = new AbortController();
    task = {
      skillId,
      def,
      paths,
      state: 'downloading',
      received: 0,
      error: '',
      errorCode: '',
      startedAt: 0,
      updatedAt: Date.now(),
      bytesPerSecond: 0,
      controller,
      promise: null
    };
    this._tasks.set(key, task);
    // _runTask performs the first await only after the task has been registered,
    // so concurrent start() calls share this task instead of writing twice.
    task.promise = this._runTask(task).finally(() => { task.promise = null; });
    this._notify(skillId, true);
    return this._taskSnapshot(skillId, def, task, false);
  }

  async _waitForTask(task) {
    if (task?.promise) await task.promise;
  }

  async cancel(skillId, downloadId) {
    const { def } = await this._permissionAndDefinition(skillId, downloadId);
    const task = this._tasks.get(this._key(skillId, downloadId));
    if (task && task.controller) task.controller.abort();
    await this._waitForTask(task);
    if (task) return this._taskSnapshot(skillId, def, task, task.state === 'completed');
    return this._taskSnapshot(skillId, def, null, await this._isVerified(skillId, def));
  }

  async cancelSkill(skillId) {
    let cancelled = 0;
    const pending = [];
    for (const [key, task] of this._tasks) {
      if (task.skillId !== skillId) continue;
      if (task.controller) {
        task.controller.abort();
        cancelled += 1;
        pending.push(this._waitForTask(task));
      }
    }
    await Promise.allSettled(pending);
    return cancelled;
  }

  async _completedPath(skillId, downloadId) {
    const { def } = await this._permissionAndDefinition(skillId, downloadId);
    const task = this._tasks.get(this._key(skillId, downloadId));
    if (task && task.state !== 'completed') {
      throw new AppError('DOWNLOAD_NOT_READY', '安装包还没有下载完成。');
    }
    const paths = this._locate(skillId, def);
    if (!(await this._isVerified(skillId, def))) {
      throw new AppError('DOWNLOAD_NOT_READY', '还没有通过校验的安装包。');
    }
    return { def, paths };
  }

  async reveal(skillId, downloadId) {
    const { paths } = await this._completedPath(skillId, downloadId);
    this.showItemInFolder(paths.filePath);
    return true;
  }

  async launch(skillId, downloadId) {
    const { paths } = await this._completedPath(skillId, downloadId);
    const problem = await this.openPath(paths.filePath);
    if (problem) {
      throw new AppError('OPEN_FAILED', '无法打开安装包，请尝试“定位文件”后手动打开。');
    }
    return true;
  }

  async openPage(skillId, downloadId) {
    const { def } = await this._permissionAndDefinition(skillId, downloadId);
    if (!def.page) throw new AppError('NO_DOWNLOAD_PAGE', '这个下载项没有提供来源网页。');
    assertDownloadUrl(def.page);
    await this.openExternal(def.page);
    return true;
  }

  _notify(skillId, force = false) {
    if (this._disposed) return;
    const now = Date.now();
    const previous = this._lastNotify.get(skillId) || 0;
    if (!force && now - previous < PROGRESS_INTERVAL_MS) return;
    this._lastNotify.set(skillId, now);
    const previousChain = this._emitChains.get(skillId) || Promise.resolve();
    const next = previousChain.then(async () => {
      if (this._disposed) return;
      try {
        const tasks = await this.list(skillId);
        if (!this._disposed) this.emit('change', { skillId, ...tasks });
      } catch {
        // The module may have been disabled or uninstalled while a task was settling.
      }
    }).catch(() => {});
    this._emitChains.set(skillId, next);
  }

  async dispose() {
    if (this._disposed) return;
    this._disposed = true;
    const pending = [];
    for (const task of this._tasks.values()) {
      if (task.controller) task.controller.abort();
      if (task.promise) pending.push(task.promise);
    }
    await Promise.allSettled(pending);
    this._emitChains.clear();
    this._lastNotify.clear();
    this.removeAllListeners();
  }
}

module.exports = {
  DownloadService,
  assertDownloadUrl,
  describeDownloadError,
  USER_AGENT
};
