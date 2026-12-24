import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startCatalogServer } from '../helpers/catalog-fixture.mjs';

const require = createRequire(import.meta.url);
const { DownloadService, assertDownloadUrl } = require('../../src/main/download-service.js');
const { SkillService } = require('../../src/main/skill-service.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const skillsDir = path.join(root, 'skills');
const SERVICE_ID = 'sample-downloader';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function abortError() {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

async function waitFor(predicate, { timeout = 8000, interval = 15, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await predicate();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Build a manifest definition for a small, synthetic installer. */
function makeDefinition(payload, overrides = {}) {
  return {
    id: 'sample-installer',
    name: '示例安装包',
    version: '1.2.3',
    publisher: 'Qimu Tests',
    fileName: 'sample-installer-1.2.3.exe',
    size: payload.length,
    sha256: sha256(payload),
    url: 'https://downloads.example.org/sample-installer-1.2.3.exe',
    page: 'https://example.org/releases',
    license: 'MIT',
    note: '适合测试的安装包',
    recommended: true,
    ...overrides
  };
}

/** A manifest provider exposing only the permission surface DownloadService uses. */
function fakeSkillService(defs) {
  const manifest = { id: SERVICE_ID, permissions: ['download:file'], downloads: defs };
  return {
    async assertPermission(skillId, permission) {
      if (skillId !== SERVICE_ID) {
        throw Object.assign(new Error('技能还没有安装。'), { code: 'SKILL_NOT_INSTALLED' });
      }
      if (permission !== 'download:file' || !manifest.permissions.includes(permission)) {
        throw Object.assign(new Error('没有这项权限。'), { code: 'PERMISSION_DENIED' });
      }
      return manifest;
    }
  };
}

/** A streaming HTTP response that can be aborted like real fetch. */
function respondWith(payload, {
  chunkSize = Math.max(1, payload.length),
  delayMs = 0,
  status = 200,
  headers = {},
  declareLength = true
} = {}) {
  return async (url, options = {}) => {
    const signal = options.signal;
    let offset = 0;
    const stream = new ReadableStream({
      start(controller) {
        if (!signal) return;
        const onAbort = () => {
          try { controller.error(abortError()); } catch { /* already closed */ }
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      },
      async pull(controller) {
        if (signal?.aborted) return;
        if (delayMs) await sleep(delayMs);
        if (signal?.aborted) return;
        if (offset >= payload.length) {
          controller.close();
          return;
        }
        const end = Math.min(payload.length, offset + chunkSize);
        controller.enqueue(new Uint8Array(payload.subarray(offset, end)));
        offset = end;
      }
    });
    const responseHeaders = {
      ...(declareLength ? { 'content-length': String(payload.length) } : {}),
      ...headers
    };
    return new Response(stream, { status, headers: responseHeaders });
  };
}

function redirectTo(location, status = 302) {
  return async () => new Response(null, { status, headers: location ? { location } : {} });
}

function makeLibrary(t, definitions) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-download-test-'));
  const downloadDir = path.join(base, 'Qimu Downloads');
  const instances = [];
  t.after(async () => {
    for (const service of instances) await service.dispose();
    fs.rmSync(base, { recursive: true, force: true });
  });
  return {
    base,
    downloadDir,
    definitions,
    create(options = {}) {
      const service = new DownloadService({
        skillService: fakeSkillService(definitions),
        downloadDir,
        fetchImpl: options.fetchImpl || (async () => { throw new Error('fetch should not be called'); }),
        openPath: options.openPath || (async () => ''),
        showItemInFolder: options.showItemInFolder || (() => {}),
        openExternal: options.openExternal || (async () => {})
      });
      instances.push(service);
      return service;
    }
  };
}

async function readTask(service, downloadId = 'sample-installer') {
  const listing = await service.list(SERVICE_ID);
  return listing.tasks.find((task) => task.id === downloadId);
}

async function waitForTask(service, downloadId, predicate, label = `${downloadId} condition`) {
  return waitFor(async () => {
    const task = await readTask(service, downloadId);
    return predicate(task) ? task : null;
  }, { label });
}

function taskPaths(library, definition) {
  const dir = path.join(library.downloadDir, SERVICE_ID);
  return {
    dir,
    file: path.join(dir, definition.fileName),
    part: path.join(dir, `${definition.fileName}.qimu-part`),
    marker: path.join(dir, `${definition.fileName}.qimu-ok`)
  };
}

test('下载地址校验：只允许公共 HTTPS 地址，拒绝本机、私网与凭据', () => {
  const valid = [
    'https://downloads.example.org/sample-installer.exe',
    'https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25%2B2/tool.exe?mirror=official',
    'https://example.org:443/file',
    'https://8.8.8.8/file',
    'https://[2606:4700:4700::1111]/file'
  ];
  for (const raw of valid) {
    const parsed = assertDownloadUrl(raw);
    assert.equal(parsed.protocol, 'https:');
  }

  const invalid = [
    '', 'not a url', '/relative/file.exe', 'file:///C:/setup.exe',
    'http://downloads.example.org/file.exe', 'ftp://downloads.example.org/file.exe',
    'https://user:secret@downloads.example.org/file.exe',
    'https://example.org:8443/file.exe',
    'https://localhost/file.exe', 'https://downloads.localhost/file.exe',
    'https://printer.local/file.exe', 'https://service.internal/file.exe',
    'https://127.0.0.1/file.exe', 'https://10.1.2.3/file.exe', 'https://172.16.0.1/file.exe',
    'https://172.31.255.254/file.exe', 'https://192.168.1.1/file.exe',
    'https://169.254.169.254/latest/meta-data', 'https://100.64.0.1/file.exe',
    'https://198.18.0.1/file.exe', 'https://198.19.255.254/file.exe',
    'https://224.0.0.1/file.exe', 'https://0.0.0.0/file.exe', 'https://255.255.255.255/file.exe',
    'https://[::1]/file.exe', 'https://[fc00::1]/file.exe', 'https://[fd12::1]/file.exe',
    'https://[fe80::1]/file.exe', 'https://[ff02::1]/file.exe',
    'https://[::ffff:127.0.0.1]/file.exe', 'https://[::ffff:10.0.0.1]/file.exe',
    'https://[::ffff:192.168.1.1]/file.exe'
  ];
  for (const raw of invalid) {
    assert.throws(() => assertDownloadUrl(raw), (error) => error.code === 'UNSAFE_DOWNLOAD_URL', raw);
  }
});

test('下载清单：真实技能服务中只有声明下载权限的已启用技能才能读取清单', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-download-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = await startCatalogServer();
  t.after(() => server.close());
  const skillService = new SkillService({
    userDataDir: dir, appVersion: '1.2.0', catalogUrl: server.catalogUrl, catalogMirrors: ['']
  });
  await skillService.init();
  await skillService.refreshCatalog();
  await skillService.installFromCatalog('python-studio');
  await skillService.installFromCatalog('chinese-chess');
  const downloadDir = path.join(dir, 'Qimu Downloads');
  const service = new DownloadService({
    skillService,
    downloadDir,
    fetchImpl: async () => { throw new Error('list must not download anything'); }
  });
  t.after(() => service.dispose());

  const listing = await service.list('python-studio');
  assert.equal(listing.directory, downloadDir);
  assert.deepEqual(listing.tasks.map((task) => task.id), ['python-315', 'python-314']);
  for (const task of listing.tasks) {
    assert.equal(task.skillId, 'python-studio');
    assert.equal(task.state, 'idle');
    assert.equal(task.percent, 0);
    assert.equal(task.received, 0);
    assert.equal(task.downloaded, false);
    assert.equal(task.filePath, '');
    assert.match(task.sha256, /^[a-f0-9]{64}$/);
    assert.equal(task.error, '');
    assert.equal(task.errorCode, '');
    assert.match(task.url, /^https:\/\/www\.python\.org\//);
  }
  assert.equal(listing.tasks.filter((task) => task.recommended).length, 1);

  await assert.rejects(service.list('chinese-chess'), (error) => error.code === 'PERMISSION_DENIED');
  await assert.rejects(service.start('chinese-chess', 'anything'), (error) => error.code === 'PERMISSION_DENIED');
  await assert.rejects(service.list('not-installed'), (error) => error.code === 'SKILL_NOT_INSTALLED');
  await assert.rejects(service.start('python-studio', 'no-such-version'), (error) => error.code === 'DOWNLOAD_NOT_FOUND');
  await assert.rejects(service.start('python-studio', '../escape'), (error) => error.code === 'DOWNLOAD_NOT_FOUND');
  await assert.rejects(service.reveal('python-studio', 'python-315'), (error) => error.code === 'DOWNLOAD_NOT_READY');
  await assert.rejects(service.launch('python-studio', 'python-315'), (error) => error.code === 'DOWNLOAD_NOT_READY');
  await assert.rejects(service.start(null, 'python-315'), (error) => error.code === 'INVALID_REQUEST');
  await assert.rejects(service.cancel('python-studio', 42), (error) => error.code === 'INVALID_REQUEST');

  await skillService.setSkillEnabled('python-studio', false);
  await assert.rejects(service.list('python-studio'), (error) => error.code === 'SKILL_DISABLED');
});

test('下载：分块写入、进度事件、校验标记、打开与重新定位均由服务正确完成', async (t) => {
  const payload = crypto.randomBytes(160 * 1024 + 137);
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  const calls = [];
  const headersSeen = [];
  let opened = '';
  let shown = '';
  let external = '';
  const service = library.create({
    fetchImpl: async (url, options) => {
      calls.push(url);
      headersSeen.push(options);
      return respondWith(payload, { chunkSize: 16 * 1024 })(url, options);
    },
    openPath: async (file) => { opened = file; return ''; },
    showItemInFolder: (file) => { shown = file; },
    openExternal: async (url) => { external = url; }
  });
  const events = [];
  service.on('change', (event) => events.push(event));

  const initial = await service.list(SERVICE_ID);
  assert.equal(initial.directory, library.downloadDir);
  assert.equal(initial.tasks[0].state, 'idle');
  assert.equal(initial.tasks[0].name, '示例安装包');
  assert.equal(initial.tasks[0].downloaded, false);

  const before = await readTask(service);
  const started = await service.start(SERVICE_ID, definition.id);
  assert.equal(started.id, definition.id);
  assert.equal(started.downloaded, false);
  assert.ok(['downloading', 'completed'].includes(started.state));

  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'download completion');
  assert.equal(done.downloaded, true);
  assert.equal(done.received, payload.length);
  assert.equal(done.percent, 100);
  assert.equal(done.bytesPerSecond, 0);
  assert.equal(done.error, '');
  assert.equal(done.errorCode, '');
  assert.equal(done.size, payload.length);

  const paths = taskPaths(library, definition);
  assert.equal(done.filePath, paths.file);
  assert.ok(fs.existsSync(paths.file));
  assert.equal(fs.existsSync(paths.part), false);
  assert.deepEqual(fs.readFileSync(paths.file), payload);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.marker, 'utf8')), { sha256: definition.sha256, size: definition.size });

  assert.equal(calls.length, 1);
  assert.equal(calls[0], definition.url);
  assert.equal(headersSeen[0].method, 'GET');
  assert.equal(headersSeen[0].redirect, 'manual');
  assert.match(headersSeen[0].headers['User-Agent'], /^Qimu-Workbench\//);
  assert.equal(headersSeen[0].headers.Accept, 'application/octet-stream');
  assert.equal(headersSeen[0].headers['Accept-Encoding'], 'identity');
  assert.ok(headersSeen[0].signal instanceof AbortSignal);
  assert.equal(before.state, 'idle');

  await waitFor(() => events.some((event) => event.tasks[0].state === 'downloading'), { label: 'downloading event' });
  await waitFor(() => events.some((event) => event.tasks[0].state === 'completed'), { label: 'completed event' });
  for (const event of events) {
    assert.equal(event.skillId, SERVICE_ID);
    assert.equal(event.directory, library.downloadDir);
    assert.ok(Array.isArray(event.tasks));
    assert.equal(event.tasks.length, 1);
    assert.equal(typeof event.tasks[0].name, 'string');
    assert.equal(typeof event.tasks[0].sha256, 'string');
  }

  const startedAgain = await service.start(SERVICE_ID, definition.id);
  assert.equal(startedAgain.state, 'completed');
  assert.equal(startedAgain.downloaded, true);
  assert.equal(calls.length, 1, '已验证的文件不应重复下载');
  const cancelledAfterDone = await service.cancel(SERVICE_ID, definition.id);
  assert.equal(cancelledAfterDone.state, 'completed');
  assert.equal(cancelledAfterDone.downloaded, true);

  assert.equal(await service.reveal(SERVICE_ID, definition.id), true);
  assert.equal(shown, paths.file);
  assert.equal(await service.launch(SERVICE_ID, definition.id), true);
  assert.equal(opened, paths.file);
  assert.equal(await service.openPage(SERVICE_ID, definition.id), true);
  assert.equal(external, definition.page);

  // A brand-new process instance only trusts the verified marker + size, and never re-downloads.
  const fresh = library.create({});
  const persisted = await fresh.list(SERVICE_ID);
  assert.equal(persisted.tasks[0].state, 'completed');
  assert.equal(persisted.tasks[0].downloaded, true);
  assert.equal(persisted.tasks[0].filePath, paths.file);
  const reused = await fresh.start(SERVICE_ID, definition.id);
  assert.equal(reused.state, 'completed');
  assert.equal(reused.downloaded, true);
});

test('下载：已有同大小文件但缺少校验标记时，先做 SHA-256 校验并复用，不重复下载', async (t) => {
  const payload = crypto.randomBytes(180 * 1024 + 5);
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  const paths = taskPaths(library, definition);
  fs.mkdirSync(paths.dir, { recursive: true });
  fs.writeFileSync(paths.file, payload);

  const service = library.create({});
  const before = await readTask(service);
  assert.equal(before.state, 'idle');
  assert.equal(before.downloaded, false);
  assert.equal(before.filePath, '');

  const started = await service.start(SERVICE_ID, definition.id);
  assert.equal(started.id, definition.id);
  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'existing file verification');
  assert.equal(done.downloaded, true);
  assert.equal(done.filePath, paths.file);
  assert.equal(fs.existsSync(paths.part), false);
  assert.deepEqual(fs.readFileSync(paths.file), payload);
  assert.equal(fs.existsSync(paths.marker), true);
});

test('下载：已有同大小但内容损坏的文件会被识别并重新下载正确安装包', async (t) => {
  const payload = crypto.randomBytes(96 * 1024 + 11);
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  const paths = taskPaths(library, definition);
  fs.mkdirSync(paths.dir, { recursive: true });
  const damaged = Buffer.from(payload);
  damaged[123] ^= 0xff;
  fs.writeFileSync(paths.file, damaged);

  let calls = 0;
  const service = library.create({
    fetchImpl: async (url, options) => {
      calls += 1;
      return respondWith(payload, { chunkSize: 12 * 1024 })(url, options);
    }
  });
  await service.start(SERVICE_ID, definition.id);
  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'corrected re-download');
  assert.equal(done.downloaded, true);
  assert.equal(calls, 1);
  assert.deepEqual(fs.readFileSync(paths.file), payload);
  assert.equal(fs.existsSync(paths.marker), true);
  assert.equal(fs.existsSync(paths.part), false);
});

test('下载：同大小但摘要不符时失败、清理残留文件，并可用正确内容重试成功', async (t) => {
  const payload = crypto.randomBytes(72 * 1024 + 29);
  const wrong = Buffer.from(payload);
  wrong[0] ^= 0x80;
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  let mode = 'wrong';
  let calls = 0;
  const service = library.create({
    fetchImpl: async (url, options) => {
      calls += 1;
      return respondWith(mode === 'wrong' ? wrong : payload, { chunkSize: 8 * 1024 })(url, options);
    }
  });
  const paths = taskPaths(library, definition);

  await service.start(SERVICE_ID, definition.id);
  const failed = await waitForTask(service, definition.id, (task) => task.state === 'failed', 'checksum failure');
  assert.equal(failed.downloaded, false);
  assert.equal(failed.errorCode, 'DOWNLOAD_CHECKSUM_MISMATCH');
  assert.match(failed.error, /校验未通过/);
  assert.equal(failed.bytesPerSecond, 0);
  assert.equal(failed.filePath, '');
  assert.equal(fs.existsSync(paths.file), false);
  assert.equal(fs.existsSync(paths.part), false);
  assert.equal(fs.existsSync(paths.marker), false);
  await assert.rejects(service.launch(SERVICE_ID, definition.id), (error) => error.code === 'DOWNLOAD_NOT_READY');
  assert.equal(calls, 1);
  assert.equal(fs.readdirSync(paths.dir).find((name) => name.endsWith('.qimu-part') || name.endsWith('.qimu-ok')), undefined);

  mode = 'right';
  const retried = await service.start(SERVICE_ID, definition.id);
  assert.equal(retried.id, definition.id);
  assert.equal(retried.error, '');
  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'retry success');
  assert.equal(done.downloaded, true);
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(paths.file), payload);
  assert.ok(fs.statSync(paths.file).size === payload.length);
});

test('下载：跟随公共 HTTPS 跳转，但拒绝跳往不安全地址、循环与缺少跳转目标', async (t) => {
  const payload = crypto.randomBytes(32 * 1024 + 7);
  const definition = makeDefinition(payload);

  const goodLibrary = makeLibrary(t, [definition]);
  const visited = [];
  const followed = goodLibrary.create({
    fetchImpl: async (url, options) => {
      visited.push(url);
      if (visited.length === 1) return redirectTo('https://cdn.example.org/files/sample-installer.exe', 302)(url, options);
      if (visited.length === 2) return redirectTo('/mirror/sample-installer.exe?token=abc', 307)(url, options);
      return respondWith(payload, { chunkSize: 9 * 1024 })(url, options);
    }
  });
  await followed.start(SERVICE_ID, definition.id);
  const done = await waitForTask(followed, definition.id, (task) => task.state === 'completed', 'redirected download');
  assert.equal(done.downloaded, true);
  assert.deepEqual(visited, [
    definition.url,
    'https://cdn.example.org/files/sample-installer.exe',
    'https://cdn.example.org/mirror/sample-installer.exe?token=abc'
  ]);

  async function expectFailure(fetchImpl, expectedCode, expectedPattern) {
    const library = makeLibrary(t, [definition]);
    let calls = 0;
    const service = library.create({
      fetchImpl: async (url, options) => {
        calls += 1;
        return fetchImpl(url, options, calls);
      }
    });
    await service.start(SERVICE_ID, definition.id);
    const task = await waitForTask(service, definition.id, (item) => item.state === 'failed', `failure ${expectedCode}`);
    assert.equal(task.errorCode, expectedCode);
    assert.match(task.error, expectedPattern);
    assert.equal(task.downloaded, false);
    assert.equal(fs.existsSync(taskPaths(library, definition).file), false);
    assert.equal(fs.existsSync(taskPaths(library, definition).part), false);
    return calls;
  }

  assert.equal(await expectFailure(
    async (url, options) => redirectTo('http://downloads.example.org/insecure.exe')(url, options),
    'UNSAFE_DOWNLOAD_URL', /HTTPS/
  ), 1, '跳转到明文 HTTP 时，不应继续请求目标地址');
  assert.equal(await expectFailure(
    async (url, options) => redirectTo('https://127.0.0.1/internal.exe')(url, options),
    'UNSAFE_DOWNLOAD_URL', /本机或局域网/
  ), 1);
  assert.equal(await expectFailure(
    async (url, options) => redirectTo(definition.url)(url, options),
    'DOWNLOAD_REDIRECT_ERROR', /跳转次数过多/
  ), 6);
  assert.equal(await expectFailure(
    async (url, options) => redirectTo('', 302)(url, options),
    'DOWNLOAD_REDIRECT_ERROR', /不完整的跳转/
  ), 1);
  assert.equal(await expectFailure(
    async () => new Response('not found', { status: 404 }),
    'DOWNLOAD_HTTP_ERROR', /HTTP 404/
  ), 1);
});

test('下载：声明长度不符、实际内容过短或过长都返回 DOWNLOAD_SIZE_MISMATCH', async (t) => {
  const payload = crypto.randomBytes(24 * 1024 + 3);
  const definition = makeDefinition(payload);

  async function failureFor(fetchImpl) {
    const library = makeLibrary(t, [definition]);
    const service = library.create({ fetchImpl });
    await service.start(SERVICE_ID, definition.id);
    const task = await waitForTask(service, definition.id, (item) => item.state === 'failed', 'size mismatch');
    assert.equal(task.errorCode, 'DOWNLOAD_SIZE_MISMATCH');
    assert.equal(task.downloaded, false);
    const paths = taskPaths(library, definition);
    assert.equal(fs.existsSync(paths.file), false);
    assert.equal(fs.existsSync(paths.marker), false);
    assert.equal(fs.existsSync(paths.part), false);
  }

  await failureFor(async (url, options) => respondWith(payload, { headers: { 'content-length': String(payload.length + 1) } })(url, options));
  await failureFor(async (url, options) => respondWith(payload.subarray(0, payload.length - 13), { chunkSize: 4096, declareLength: false })(url, options));
  await failureFor(async (url, options) => respondWith(Buffer.concat([payload, Buffer.from([1, 2, 3])]), { chunkSize: 4096, declareLength: false })(url, options));
});

test('下载：并发 start 共享同一个任务，只发出一个网络请求', async (t) => {
  const payload = crypto.randomBytes(64 * 1024 + 9);
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  let calls = 0;
  const service = library.create({
    fetchImpl: async (url, options) => {
      calls += 1;
      return respondWith(payload, { chunkSize: 8 * 1024, delayMs: 12 })(url, options);
    }
  });
  const [first, second, third] = await Promise.all([
    service.start(SERVICE_ID, definition.id),
    service.start(SERVICE_ID, definition.id),
    service.start(SERVICE_ID, definition.id)
  ]);
  assert.equal(first.id, definition.id);
  assert.equal(second.state, 'downloading');
  assert.equal(third.downloaded, false);
  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'shared task completion');
  assert.equal(done.downloaded, true);
  assert.equal(calls, 1);
  assert.deepEqual(fs.readFileSync(taskPaths(library, definition).file), payload);
});

test('下载：取消会中止请求、清理临时文件，之后可重新开始并完成', async (t) => {
  const payload = crypto.randomBytes(96 * 1024 + 17);
  const definition = makeDefinition(payload);
  const library = makeLibrary(t, [definition]);
  const paths = taskPaths(library, definition);
  let slow = true;
  let calls = 0;
  const service = library.create({
    fetchImpl: async (url, options) => {
      calls += 1;
      return respondWith(payload, slow ? { chunkSize: 6 * 1024, delayMs: 18 } : { chunkSize: 24 * 1024 })(url, options);
    }
  });
  const events = [];
  service.on('change', (event) => events.push(event));

  await service.start(SERVICE_ID, definition.id);
  await waitForTask(service, definition.id, (task) => task.received > 0, 'first received bytes');
  const cancelled = await service.cancel(SERVICE_ID, definition.id);
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelled.received, 0);
  assert.equal(cancelled.percent, 0);
  assert.equal(cancelled.error, '');
  assert.equal(cancelled.errorCode, '');
  assert.equal(cancelled.downloaded, false);
  assert.equal(fs.existsSync(paths.file), false);
  assert.equal(fs.existsSync(paths.part), false);
  assert.equal(fs.existsSync(paths.marker), false);
  assert.equal(calls, 1);
  await waitFor(() => events.some((event) => event.tasks[0].state === 'cancelled'), { label: 'cancelled event' });
  await assert.rejects(service.reveal(SERVICE_ID, definition.id), (error) => error.code === 'DOWNLOAD_NOT_READY');

  slow = false;
  const restarted = await service.start(SERVICE_ID, definition.id);
  assert.equal(restarted.id, definition.id);
  const done = await waitForTask(service, definition.id, (task) => task.state === 'completed', 'download after cancellation');
  assert.equal(done.downloaded, true);
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(paths.file), payload);
});

test('下载：停用技能会取消它名下所有正在进行的任务', async (t) => {
  const payload = crypto.randomBytes(48 * 1024 + 5);
  const first = makeDefinition(payload);
  const second = makeDefinition(payload, {
    id: 'second-installer', name: '另一个安装包', fileName: 'second-installer.exe',
    url: 'https://downloads.example.org/second-installer.exe', recommended: false
  });
  const library = makeLibrary(t, [first, second]);
  let calls = 0;
  const slowFetch = async (url, options) => {
    calls += 1;
    return respondWith(payload, { chunkSize: 4 * 1024, delayMs: 20 })(url, options);
  };
  const service = library.create({ fetchImpl: slowFetch });
  await service.start(SERVICE_ID, first.id);
  await service.start(SERVICE_ID, second.id);
  await waitForTask(service, first.id, (task) => task.received > 0, 'first task active');
  assert.equal(await service.cancelSkill(SERVICE_ID), 2);
  const listing = await service.list(SERVICE_ID);
  assert.deepEqual(listing.tasks.map((task) => task.state), ['cancelled', 'cancelled']);
  assert.equal(calls, 2);
  for (const definition of [first, second]) {
    const paths = taskPaths(library, definition);
    assert.equal(fs.existsSync(paths.file), false);
    assert.equal(fs.existsSync(paths.part), false);
  }
  assert.equal(await service.cancelSkill(SERVICE_ID), 0);
});
