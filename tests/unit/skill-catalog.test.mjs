import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildCatalog, startCatalogServer, sha256 } from '../helpers/catalog-fixture.mjs';

const require = createRequire(import.meta.url);
const {
  SkillCatalogService,
  parseCatalog,
  normalizeCatalogUrls,
  normalizeCatalogEndpoint
} = require('../../src/main/skill-catalog.js');
const { normalizeManifest } = require('../../src/main/skill-service.js');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `qimu-${prefix}-`));
}

async function fixture() {
  return buildCatalog({ ids: ['java-studio', 'python-studio', 'chinese-chess', 'junqi-flip'] });
}

test('技能库地址只接受 HTTPS，本机回环地址允许 HTTP 测试', () => {
  assert.equal(
    normalizeCatalogEndpoint('https://example.com/skills/catalog.json'),
    'https://example.com/skills/catalog.json'
  );
  assert.match(normalizeCatalogEndpoint('http://127.0.0.1:8080/skills/catalog.json'), /^http:\/\/127\.0\.0\.1:8080\//);
  assert.match(normalizeCatalogEndpoint('http://localhost:3000/catalog.json'), /^http:\/\/localhost:3000\//);
  for (const bad of [
    'http://example.com/catalog.json',
    'ftp://example.com/catalog.json',
    'https://user:pass@example.com/catalog.json',
    'not a url',
    ''
  ]) {
    assert.throws(() => normalizeCatalogEndpoint(bad), (error) => error.code === 'INVALID_CATALOG_URL');
  }
});

test('技能库地址去重，并忽略不合法备用镜像', () => {
  const { primary, list } = normalizeCatalogUrls(
    'https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json',
    [
      'https://cdn.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json',
      'https://cdn.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json',
      'http://insecure.example/catalog.json',
      '',
      null,
      'https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json'
    ]
  );
  assert.equal(primary, 'https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json');
  assert.deepEqual(list, [
    primary,
    'https://cdn.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json'
  ]);
});

test('解析技能库：保留完整清单与包摘要，并统一小写校验值', async () => {
  const built = await fixture();
  built.catalog.skills[0].package.sha256 = built.catalog.skills[0].package.sha256.toUpperCase();
  const catalog = parseCatalog(built.catalog, normalizeManifest);
  assert.equal(catalog.schemaVersion, 2);
  assert.equal(catalog.repository, 'https://github.com/Zirsn/qimu-workbench');
  assert.equal(catalog.skills.length, 4);
  const entry = catalog.skills.find((item) => item.id === 'java-studio');
  assert.equal(entry.manifest.name, 'Java 工坊');
  assert.equal(entry.package.path, 'packages/java-studio-1.1.0.zip');
  assert.equal(entry.package.file, 'java-studio-1.1.0.zip');
  assert.match(entry.package.sha256, /^[a-f0-9]{64}$/);
  assert.ok(entry.package.size > 1000);
  assert.equal(catalog.skills.find((item) => item.id === 'junqi-flip').manifest.name, '军棋 · 翻翻棋');
});

test('解析技能库：拒绝版本、ID、摘要、体积与路径不合法的条目', async () => {
  const built = await fixture();
  const clone = () => JSON.parse(JSON.stringify(built.catalog));
  const invalid = (mutate, pattern) => {
    const raw = clone();
    mutate(raw);
    assert.throws(() => parseCatalog(raw, normalizeManifest), (error) => (
      error.code === 'INVALID_CATALOG' && pattern.test(error.message)
    ));
  };
  invalid((raw) => { raw.schemaVersion = 1; }, /版本/);
  invalid((raw) => { raw.schemaVersion = 3; }, /版本/);
  invalid((raw) => { raw.skills = 'not-an-array'; }, /列表/);
  invalid((raw) => { raw.skills = Array.from({ length: 101 }, () => ({})); }, /列表/);
  invalid((raw) => { raw.skills[0].id = 'other-id'; }, /ID 不一致/);
  invalid((raw) => { raw.skills[1].id = raw.skills[0].id; raw.skills[1].manifest.id = raw.skills[0].id; }, /重复/);
  invalid((raw) => { raw.skills[0].manifest.name = ''; }, /清单无效/);
  invalid((raw) => { raw.skills[0].package.sha256 = 'abc123'; }, /SHA-256/);
  invalid((raw) => { raw.skills[0].package.sha256 = '../'.padEnd(64, 'a'); }, /SHA-256/);
  invalid((raw) => { raw.skills[0].package.size = 0; }, /大小/);
  invalid((raw) => { raw.skills[0].package.size = 26 * 1024 * 1024; }, /大小/);
  invalid((raw) => { raw.skills[0].package.path = '../evil.zip'; }, /路径/);
  invalid((raw) => { raw.skills[0].package.path = '/absolute.zip'; }, /路径/);
  invalid((raw) => { raw.skills[0].package.path = 'packages\\evil.zip'; }, /路径/);
  invalid((raw) => { raw.skills[0].package.path = 'packages//evil.zip'; }, /路径/);
  invalid((raw) => { raw.skills[0].package.path = 'https://evil.example/a.zip'; }, /路径/);
});

test('技能库刷新：优先源失败时自动回退镜像，成功后写入缓存', async (t) => {
  const dir = tempDir('catalog-mirror-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const built = await fixture();
  const primary = await startCatalogServer(built);
  const mirror = await startCatalogServer(built);
  t.after(async () => { await primary.close(); await mirror.close(); });
  primary.state.failCatalog = true;
  const cacheFile = path.join(dir, 'catalog-cache.json');
  const service = new SkillCatalogService({
    cacheFile,
    catalogUrl: primary.catalogUrl,
    mirrors: [mirror.catalogUrl],
    timeoutMs: 2000,
    normalizeManifest
  });
  const catalog = await service.refresh();
  assert.equal(catalog.skills.length, 4);
  assert.equal(primary.state.catalogHits, 1);
  assert.equal(mirror.state.catalogHits, 1);
  assert.equal(service.getState().status, 'ready');
  assert.equal(service.getState().sourceUrl, mirror.catalogUrl);
  assert.deepEqual(service.getSkills().map((item) => item.id), built.catalog.skills.map((item) => item.id));
  for (const entry of service.getSkills()) {
    const expected = built.catalog.skills.find((item) => item.id === entry.id);
    assert.equal(entry.package.path, expected.package.path);
    assert.equal(entry.package.file, path.posix.basename(expected.package.path));
    assert.equal(entry.package.sha256, expected.package.sha256);
    assert.equal(entry.package.size, expected.package.size);
  }
  assert.match(service.getState().lastSyncedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(
    service.getState().totalBytes,
    built.catalog.skills.reduce((sum, item) => sum + item.package.size, 0)
  );
  const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.equal(cache.schemaVersion, 1);
  assert.equal(cache.sourceUrl, mirror.catalogUrl);
  assert.equal(cache.catalog.skills.length, 4);
});

test('技能库缓存：离线启动可用，重新联网后同步新版本', async (t) => {
  const dir = tempDir('catalog-cache-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const built = await fixture();
  const server = await startCatalogServer(built);
  t.after(() => server.close());
  const cacheFile = path.join(dir, 'catalog-cache.json');
  const options = {
    cacheFile,
    catalogUrl: server.catalogUrl,
    mirrors: [],
    timeoutMs: 2000,
    normalizeManifest
  };
  const first = new SkillCatalogService(options);
  await first.refresh();
  const offline = new SkillCatalogService(options);
  assert.equal(await offline.loadCache(), true);
  assert.equal(offline.getState().status, 'ready');
  assert.equal(offline.getSkills().length, 4);
  server.state.failCatalog = true;
  await assert.rejects(offline.refresh(), (error) => error.code === 'CATALOG_UNAVAILABLE');
  assert.equal(offline.getState().status, 'error');
  assert.match(offline.getState().error, /暂时无法连接 GitHub 技能库/);
  assert.equal(offline.getSkills().length, 4, '刷新失败时应保留已缓存的列表');
  assert.equal(offline.getSkills()[0].manifest.version, '1.1.0');
  const updated = await buildCatalog({ ids: ['java-studio'], overrides: { 'java-studio': { version: '1.3.0' } } });
  server.state.catalog = updated.catalog;
  server.state.failCatalog = false;
  await offline.refresh();
  assert.equal(offline.getState().status, 'ready');
  assert.equal(offline.getState().error, '');
  assert.equal(offline.getSkills()[0].manifest.version, '1.3.0');
  const restarted = new SkillCatalogService(options);
  assert.equal(await restarted.loadCache(), true);
  assert.equal(restarted.getSkills()[0].manifest.version, '1.3.0');
});

test('技能库缓存：损坏、未知结构或未知来源的缓存会被安全忽略', async (t) => {
  const dir = tempDir('catalog-bad-cache-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cacheFile = path.join(dir, 'catalog-cache.json');
  const options = {
    cacheFile,
    catalogUrl: 'https://example.com/skills/catalog.json',
    mirrors: [],
    timeoutMs: 500,
    normalizeManifest
  };
  fs.writeFileSync(cacheFile, '{not json');
  const service = new SkillCatalogService(options);
  assert.equal(await service.loadCache(), false);
  assert.equal(service.getState().status, 'idle');
  fs.writeFileSync(cacheFile, JSON.stringify({ schemaVersion: 1, fetchedAt: '2026-01-01T00:00:00.000Z', catalog: { schemaVersion: 1 } }));
  assert.equal(await service.loadCache(), false);
  fs.writeFileSync(cacheFile, JSON.stringify({ schemaVersion: 2, fetchedAt: '2026-01-01T00:00:00.000Z' }));
  assert.equal(await service.loadCache(), false);
});

test('技能库包下载：大小与 SHA-256 校验通过才返回，源站异常时尝试镜像', async (t) => {
  const built = await fixture();
  const primary = await startCatalogServer(built);
  const mirror = await startCatalogServer(built);
  t.after(async () => { await primary.close(); await mirror.close(); });
  const service = new SkillCatalogService({
    catalogUrl: primary.catalogUrl,
    mirrors: [mirror.catalogUrl],
    timeoutMs: 2000,
    normalizeManifest
  });
  await service.refresh();
  const entry = service.getSkills().find((item) => item.id === 'chinese-chess');
  const direct = await service.downloadPackage(entry);
  assert.equal(direct.url, `${primary.origin}/skills/${entry.package.path}`);
  assert.equal(direct.buffer.length, entry.package.size);
  assert.equal(sha256(direct.buffer), entry.package.sha256);
  primary.state.requests.length = 0;
  primary.state.failPackages = true;
  const fallback = await service.downloadPackage(entry);
  assert.equal(fallback.url, `${mirror.origin}/skills/${entry.package.path}`);
  assert.equal(fallback.buffer.length, entry.package.size);
  assert.equal(sha256(fallback.buffer), entry.package.sha256);
  assert.ok(primary.state.packageHits >= 2);
  assert.ok(mirror.state.packageHits >= 1);
});

test('技能库包下载：摘要或大小不符时拒绝并尝试所有来源后报错', async (t) => {
  const built = await fixture();
  const server = await startCatalogServer(built);
  t.after(() => server.close());
  const service = new SkillCatalogService({
    catalogUrl: server.catalogUrl,
    mirrors: [],
    timeoutMs: 2000,
    normalizeManifest
  });
  await service.refresh();
  const entry = JSON.parse(JSON.stringify(service.getSkills()[0]));
  const originalSha = entry.package.sha256;
  entry.package.sha256 = '0'.repeat(64);
  await assert.rejects(service.downloadPackage(entry), (error) => error.code === 'PACKAGE_DOWNLOAD_FAILED');
  entry.package.sha256 = originalSha;
  entry.package.size += 1;
  await assert.rejects(service.downloadPackage(entry), (error) => error.code === 'PACKAGE_DOWNLOAD_FAILED');
  server.state.failPackages = true;
  entry.package.size -= 1;
  await assert.rejects(service.downloadPackage(entry), (error) => error.code === 'PACKAGE_DOWNLOAD_FAILED');
});

test('技能库刷新：并发只请求一次，全部离线时报 CATALOG_UNAVAILABLE', async (t) => {
  const built = await fixture();
  const server = await startCatalogServer(built);
  t.after(() => server.close());
  const service = new SkillCatalogService({
    catalogUrl: server.catalogUrl,
    mirrors: [],
    timeoutMs: 2000,
    normalizeManifest
  });
  const [a, b] = await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(a, b);
  assert.equal(server.state.catalogHits, 1);
  server.state.failCatalog = true;
  await assert.rejects(service.refresh(), (error) => error.code === 'CATALOG_UNAVAILABLE');
  assert.equal(service.getState().status, 'error');
  assert.equal(server.state.catalogHits, 2);
  assert.equal(service.getState().sourceUrl, server.catalogUrl, '离线时应保留上次成功来源');
});

test('技能库索引：非 JSON、过大或无效响应均视为不可用', async () => {
  for (const fetchImpl of [
    async () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('{bad json') }),
    async () => ({ ok: true, status: 200, headers: new Headers({ 'content-length': String(2 * 1024 * 1024) }), arrayBuffer: async () => Buffer.alloc(0) }),
    async () => ({ ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => Buffer.alloc(0) }),
    async () => { throw new Error('network unreachable'); }
  ]) {
    const service = new SkillCatalogService({
      catalogUrl: 'http://127.0.0.1:9/skills/catalog.json',
      mirrors: [],
      timeoutMs: 300,
      fetchImpl,
      normalizeManifest
    });
    await assert.rejects(service.refresh(), (error) => error.code === 'CATALOG_UNAVAILABLE');
    assert.equal(service.getState().status, 'error');
    assert.equal(service.getSkills().length, 0);
  }
});
