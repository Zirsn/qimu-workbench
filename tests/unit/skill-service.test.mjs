import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  BUILTIN_IDS, buildCatalog, exampleFiles, exampleManifest, makeZipBuffer, startCatalogServer,
  tempDir, writeZip
} from '../helpers/catalog-fixture.mjs';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const { SkillService, DEFAULT_SETTINGS } = require('../../src/main/skill-service.js');

async function makeService(t, prefix = 'service') {
  const dir = tempDir(prefix);
  const server = await startCatalogServer();
  t.after(async () => {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const service = new SkillService({
    userDataDir: dir, appVersion: '1.2.0', catalogUrl: server.catalogUrl, catalogMirrors: [''], catalogTimeoutMs: 4000
  });
  await service.init();
  return { service, dir, server };
}

test('技能目录：首次从 GitHub 技能库同步，安装、停用、卸载与更新状态一致', async (t) => {
  const { service, dir, server } = await makeService(t, 'catalog');
  assert.deepEqual(await service.listSkills(), []);
  const boot = await service.refreshCatalog();
  assert.equal(boot.catalog.status, 'ready');
  assert.equal(boot.catalog.repository, 'https://github.com/Zirsn/qimu-workbench');
  assert.equal(boot.catalog.totalBytes, [...server.state.packages.values()].reduce((sum, buffer) => sum + buffer.length, 0));
  const listed = await service.listSkills();
  assert.deepEqual(listed.map((item) => item.id), BUILTIN_IDS);
  assert.ok(listed.every((item) => item.installed === false && item.enabled === false && item.entryUrl === null && item.source === null));
  for (const item of listed) assert.ok(item.size > 500, `${item.id} 的安装包大小有效`);
  assert.equal(server.state.catalogHits, 1);
  assert.equal(server.state.packageHits, 0, '只拉取目录时不应下载任何安装包');

  const installed = await service.installFromCatalog('java-studio');
  assert.deepEqual(installed, { id: 'java-studio', enabled: true, updated: false });
  assert.equal(server.state.packageHits, 1);
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'java-studio', 'manifest.json')));
  let item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.installed, true);
  assert.equal(item.enabled, true);
  assert.equal(item.source, 'remote');
  assert.equal(item.version, '1.1.0');
  assert.equal(item.hasUpdate, false);
  assert.match(item.entryUrl, /^qimu-skill:\/\/java-studio\/index\.html\?v=/);
  assert.equal(service.getSkillDirForProtocol('java-studio'), path.join(dir, 'skills', 'java-studio'));

  await assert.rejects(service.installFromCatalog('java-studio'), (error) => error.code === 'SKILL_INSTALLED');
  assert.equal(server.state.packageHits, 1, '已安装的同版本技能不应重复下载');
  await assert.rejects(service.installFromCatalog('does-not-exist'), (error) => error.code === 'SKILL_NOT_FOUND');

  assert.deepEqual(await service.setSkillEnabled('java-studio', false), { id: 'java-studio', enabled: false });
  assert.equal(service.getSkillDirForProtocol('java-studio'), null);
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.installed, true);
  assert.equal(item.enabled, false);
  assert.equal(item.entryUrl, null);
  await service.setSkillEnabled('java-studio', true);
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.enabled, true);
  assert.ok(item.entryUrl);

  let activities = (await service.getBootstrap()).activities;
  assert.deepEqual(activities.map((entry) => entry.type).slice(0, 3), ['enable', 'disable', 'install']);
  assert.ok(activities.every((entry) => entry.skillName === 'Java 工坊'));

  // 技能库发布新版本：目录刷新后只标出更新，不自动下载或覆盖本机模块。
  const newer = await buildCatalog({ overrides: { 'java-studio': { version: '1.2.0', tagline: '新版下载助手' } } });
  server.state.catalog = newer.catalog;
  server.state.packages = newer.packages;
  await service.refreshCatalog();
  assert.equal(server.state.packageHits, 1, '刷新目录不应下载新版安装包');
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.version, '1.2.0');
  assert.equal(item.installedVersion, '1.1.0');
  assert.equal(item.hasUpdate, true);
  assert.equal(item.tagline, '新版下载助手');

  const updated = await service.installFromCatalog('java-studio');
  assert.deepEqual(updated, { id: 'java-studio', enabled: true, updated: true });
  assert.equal(server.state.packageHits, 2);
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.version, '1.2.0');
  assert.equal(item.installedVersion, '1.2.0');
  assert.equal(item.hasUpdate, false);
  activities = (await service.getBootstrap()).activities;
  assert.equal(activities[0].type, 'update');
  assert.match(activities[0].text, /v1\.2\.0/);

  // 技能库回退到比本机更旧的版本时，不覆盖用户已经安装的新版。
  const older = await buildCatalog({ overrides: { 'java-studio': { version: '1.0.0' } } });
  server.state.catalog = older.catalog;
  server.state.packages = older.packages;
  await service.refreshCatalog();
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.hasUpdate, false);
  await assert.rejects(service.installFromCatalog('java-studio'), (error) => error.code === 'SKILL_NEWER_INSTALLED');

  await service.uninstallSkill('java-studio');
  assert.equal(fs.existsSync(path.join(dir, 'skills', 'java-studio')), false);
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.installed, false);
  assert.equal(item.source, null);
  assert.equal(service.getSkillDirForProtocol('java-studio'), null);
  await assert.rejects(service.uninstallSkill('java-studio'), (error) => error.code === 'SKILL_NOT_INSTALLED');
  await assert.rejects(service.setSkillEnabled('java-studio', true), (error) => error.code === 'SKILL_NOT_INSTALLED');

  await service.installFromCatalog('python-studio');
  const restarted = new SkillService({
    userDataDir: dir, appVersion: '1.2.0', catalogUrl: server.catalogUrl, catalogMirrors: [''], catalogTimeoutMs: 4000
  });
  await restarted.init();
  const restartedList = await restarted.listSkills();
  assert.equal(restartedList.length, 4, '重启后无需联网即可使用缓存目录');
  const afterRestart = restartedList.find((entry) => entry.id === 'python-studio');
  assert.equal(afterRestart.installed, true);
  assert.equal(afterRestart.enabled, true);
  assert.equal(afterRestart.source, 'remote');
});

test('技能库：离线保留缓存目录，恢复后可同步新版本', async (t) => {
  const { service, dir, server } = await makeService(t, 'offline');
  await service.refreshCatalog();
  const next = await buildCatalog({ overrides: { 'chinese-chess': { version: '1.1.0' } } });
  server.state.catalog = next.catalog;
  server.state.packages = next.packages;
  server.state.failCatalog = true;
  await assert.rejects(service.refreshCatalog(), (error) => error.code === 'CATALOG_UNAVAILABLE');
  let boot = await service.getBootstrap();
  assert.equal(boot.catalog.status, 'error');
  assert.match(boot.catalog.error, /暂时无法连接 GitHub 技能库/);
  assert.deepEqual(boot.skills.map((entry) => entry.id), BUILTIN_IDS, '刷新失败时保留上次目录');
  assert.equal(boot.skills.find((entry) => entry.id === 'chinese-chess').version, '1.0.0');

  const offlineRestart = new SkillService({
    userDataDir: dir, appVersion: '1.2.0', catalogUrl: server.catalogUrl, catalogMirrors: [''], catalogTimeoutMs: 4000
  });
  await offlineRestart.init();
  const cached = await offlineRestart.getBootstrap();
  assert.equal(cached.catalog.status, 'ready', '离线重启后回退到本机目录缓存');
  assert.equal(cached.skills.length, 4);

  server.state.failCatalog = false;
  boot = await service.refreshCatalog();
  assert.equal(boot.catalog.status, 'ready');
  assert.ok(boot.catalog.lastSyncedAt);
  assert.equal(boot.skills.find((entry) => entry.id === 'chinese-chess').version, '1.1.0');

  // 从未成功同步过、也没有缓存时，不伪造技能列表。
  const fresh = new SkillService({
    userDataDir: tempDir('offline-fresh'), appVersion: '1.2.0', catalogUrl: `${server.origin}/missing/catalog.json`,
    catalogMirrors: [''], catalogTimeoutMs: 4000
  });
  t.after(() => fs.rmSync(fresh.userDataDir, { recursive: true, force: true }));
  server.state.failCatalog = true;
  await fresh.init();
  await assert.rejects(fresh.refreshCatalog(), (error) => error.code === 'CATALOG_UNAVAILABLE');
  assert.equal((await fresh.listSkills()).length, 0);
  assert.equal((await fresh.getBootstrap()).catalog.status, 'error');
  await assert.rejects(fresh.installFromCatalog('java-studio'), (error) => error.code === 'SKILL_NOT_FOUND');
});

test('权限：只有声明了 download:file 的已启用技能才能申请下载', async (t) => {
  const { service } = await makeService(t, 'permissions');
  await service.refreshCatalog();
  await service.installFromCatalog('java-studio');
  await service.installFromCatalog('chinese-chess');
  const manifest = await service.assertPermission('java-studio', 'download:file');
  assert.equal(manifest.id, 'java-studio');
  assert.equal(manifest.downloads.length, 2);
  await assert.rejects(service.assertPermission('chinese-chess', 'download:file'), (error) => error.code === 'PERMISSION_DENIED');
  await service.setSkillEnabled('java-studio', false);
  await assert.rejects(service.assertPermission('java-studio', 'download:file'), (error) => error.code === 'SKILL_DISABLED');
  await assert.rejects(service.assertPermission('not-installed', 'download:file'), (error) => error.code === 'SKILL_NOT_INSTALLED');
  await assert.rejects(service.assertPermission('../../escape', 'download:file'), (error) => error.code === 'SKILL_NOT_INSTALLED');
  await assert.rejects(service.assertPermission('python-studio', 'download:file'), (error) => error.code === 'SKILL_NOT_INSTALLED');
});

test('导入：示例 ZIP 可以安装、启用、读写数据并在重启后保留', async (t) => {
  const { service, dir } = await makeService(t, 'import');
  const zipPath = writeZip(path.join(dir, 'example.zip'), exampleFiles(exampleManifest()));
  const result = await service.importSkillFromZip(zipPath);
  assert.deepEqual(result, { id: 'qimu-focus-timer', name: '片刻 · 专注计时', updated: false });

  const entry = (await service.listSkills()).find((item) => item.id === 'qimu-focus-timer');
  assert.equal(entry.installed, true);
  assert.equal(entry.enabled, true);
  assert.equal(entry.source, 'imported');
  assert.equal(entry.version, '1.0.0');
  assert.equal(entry.hasUpdate, false);
  assert.match(entry.entryUrl, /^qimu-skill:\/\/qimu-focus-timer\/index\.html\?v=/);
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'qimu-focus-timer', 'app.js')));

  assert.equal(await service.storageGet('qimu-focus-timer', 'missing', 'fallback'), 'fallback');
  assert.equal(await service.storageSet('qimu-focus-timer', 'timer-state-v1', { mode: 'focus', endAt: 42, nested: [1, 2] }), true);
  assert.deepEqual(await service.storageGet('qimu-focus-timer', 'timer-state-v1'), { mode: 'focus', endAt: 42, nested: [1, 2] });
  assert.equal(await service.storageGet('qimu-focus-timer', 'timer-state-v1.none', { ok: true }).then((v) => v.ok), true);

  for (const badKey of ['', 'has space', 'with:colon', 'x'.repeat(65), '../escape']) {
    await assert.rejects(service.storageSet('qimu-focus-timer', badKey, 1), (error) => error.code === 'INVALID_STORAGE');
  }
  await assert.rejects(service.storageSet('qimu-focus-timer', 'too-big', 'x'.repeat(512 * 1024 + 1)), (error) => error.code === 'STORAGE_FULL');
  assert.deepEqual(await service.storageGet('qimu-focus-timer', 'timer-state-v1'), { mode: 'focus', endAt: 42, nested: [1, 2] });
  await assert.rejects(service.storageGet('qimu-focus-timer', 'has:colon'), (error) => error.code === 'INVALID_STORAGE');
  await assert.rejects(service.storageSet('not-installed', 'k', 1), (error) => error.code === 'SKILL_NOT_INSTALLED');

  const restarted = new SkillService({ userDataDir: dir, appVersion: '1.2.0' });
  await restarted.init();
  assert.deepEqual(await restarted.storageGet('qimu-focus-timer', 'timer-state-v1'), { mode: 'focus', endAt: 42, nested: [1, 2] });

  await service.storageSet('qimu-focus-timer', 'other', { keep: true });
  await assert.rejects(service.importSkillFromZip(zipPath), (error) => error.code === 'SKILL_EXISTS');

  await service.uninstallSkill('qimu-focus-timer');
  assert.equal(fs.existsSync(path.join(dir, 'skill-data', 'qimu-focus-timer.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'skills', 'qimu-focus-timer')), false);
  const after = (await service.listSkills()).find((item) => item.id === 'qimu-focus-timer');
  assert.equal(after, undefined);
  await assert.rejects(service.storageGet('qimu-focus-timer', 'timer-state-v1'), (error) => error.code === 'SKILL_NOT_INSTALLED');
});

test('导入更新：高版本覆盖程序文件但保留技能数据，低版本与同版本被拒绝', async (t) => {
  const { service, dir } = await makeService(t, 'update');
  const v1 = writeZip(path.join(dir, 'v1.zip'), exampleFiles(exampleManifest()));
  await service.importSkillFromZip(v1);
  await service.storageSet('qimu-focus-timer', 'focus-stats-v1', { date: '2026-12-24', rounds: 3, minutes: 75 });

  const v11zip = path.join(dir, 'v1.1.zip');
  writeZip(v11zip, {
    ...exampleFiles(exampleManifest({ version: '1.1.0', tagline: '更新后的说明' })),
    'CHANGELOG.txt': '新增能力'
  });
  const updated = await service.importSkillFromZip(v11zip);
  assert.deepEqual(updated, { id: 'qimu-focus-timer', name: '片刻 · 专注计时', updated: true });
  const entry = (await service.listSkills()).find((item) => item.id === 'qimu-focus-timer');
  assert.equal(entry.version, '1.1.0');
  assert.equal(entry.tagline, '更新后的说明');
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'qimu-focus-timer', 'CHANGELOG.txt')));
  assert.deepEqual(await service.storageGet('qimu-focus-timer', 'focus-stats-v1'), { date: '2026-12-24', rounds: 3, minutes: 75 });
  await assert.rejects(service.importSkillFromZip(v11zip), (error) => error.code === 'SKILL_EXISTS');

  const oldZip = writeZip(path.join(dir, 'v1.0.9.zip'), exampleFiles(exampleManifest({ version: '1.0.9' })));
  await assert.rejects(service.importSkillFromZip(oldZip), (error) => error.code === 'SKILL_EXISTS');
  const still = (await service.listSkills()).find((item) => item.id === 'qimu-focus-timer');
  assert.equal(still.version, '1.1.0');

  const activities = (await service.getBootstrap()).activities;
  assert.equal(activities[0].type, 'update');
  assert.match(activities[0].text, /v1\.1\.0/);
});

test('导入：支持 ZIP 根目录下只有一层技能文件夹', async (t) => {
  const { service, dir } = await makeService(t, 'wrapper');
  const zipPath = path.join(dir, 'wrapped.zip');
  writeZip(zipPath, exampleFiles(exampleManifest({ id: 'wrapped-timer', name: '带文件夹的技能' })), { prefix: 'wrapped-timer/' });
  const result = await service.importSkillFromZip(zipPath);
  assert.equal(result.id, 'wrapped-timer');
  const entry = (await service.listSkills()).find((item) => item.id === 'wrapped-timer');
  assert.equal(entry.installed, true);
  assert.equal(entry.name, '带文件夹的技能');
});

test('导入：拒绝路径穿越、缺失入口、错误清单和未知权限的 ZIP', async (t) => {
  const { service, dir } = await makeService(t, 'unsafe');

  const traversal = path.join(dir, 'traversal.zip');
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify(exampleManifest())));
  z.addFile('index.html', Buffer.from('<!doctype html>'));
  z.getEntries().find((entry) => entry.entryName === 'index.html').entryName = '../escaped.html';
  z.writeZip(traversal);
  await assert.rejects(service.importSkillFromZip(traversal), (error) => error.code === 'INVALID_PACKAGE');
  assert.equal(fs.existsSync(path.join(service.tempDir, 'escaped.html')), false);
  assert.equal(fs.existsSync(path.join(dir, 'escaped.html')), false);

  const noManifest = writeZip(path.join(dir, 'no-manifest.zip'), { 'index.html': '<!doctype html>' });
  await assert.rejects(service.importSkillFromZip(noManifest), (error) => error.code === 'INVALID_PACKAGE');

  const missingEntry = writeZip(path.join(dir, 'missing-entry.zip'), {
    'manifest.json': JSON.stringify(exampleManifest({ entry: 'missing.html' }))
  });
  await assert.rejects(service.importSkillFromZip(missingEntry), (error) => error.code === 'INVALID_PACKAGE');
  assert.equal((await service.listSkills()).some((item) => item.id === 'qimu-focus-timer'), false);

  const unknownRuntime = writeZip(path.join(dir, 'bad-runtime.zip'), exampleFiles(exampleManifest({ requires: [{ runtime: 'cobol' }] })));
  await assert.rejects(service.importSkillFromZip(unknownRuntime), (error) => error.code === 'INVALID_SKILL');

  const unsafeEntry = writeZip(path.join(dir, 'unsafe-entry.zip'), exampleFiles(exampleManifest({ entry: '../escape.html' })));
  await assert.rejects(service.importSkillFromZip(unsafeEntry), (error) => error.code === 'INVALID_SKILL');

  const notZip = path.join(dir, 'not-a.txt');
  fs.writeFileSync(notZip, 'plain text, not a zip');
  await assert.rejects(service.importSkillFromZip(notZip), (error) => error.code === 'INVALID_PACKAGE');
  await assert.rejects(service.importSkillFromZip(path.join(dir, 'none.zip')), (error) => error.code === 'ENOENT');

  // 失败的导入不应留下注册记录或临时目录。
  assert.equal((await service.listSkills()).some((item) => item.source === 'imported'), false);
  assert.deepEqual(fs.readdirSync(service.tempDir), []);
});

test('设置：校验并持久化偏好、环境路径与启动位置', async (t) => {
  const { service, dir, server } = await makeService(t, 'settings');
  assert.deepEqual(await service.getSettings(), DEFAULT_SETTINGS);
  assert.equal((await service.listSkills()).length, 0);
  await service.refreshCatalog();
  assert.equal((await service.listSkills()).length, 4);

  const updated = await service.updateSettings({
    rememberLastView: false,
    confirmUninstall: false,
    lastView: 'skill:qimu-focus-timer',
    runtimePaths: { javaHome: 'D:\\JDKs\\Temurin-21', python: 'C:\\Python311\\python.exe' }
  });
  assert.equal(updated.rememberLastView, false);
  assert.equal(updated.confirmUninstall, false);
  assert.equal(updated.lastView, 'skill:qimu-focus-timer');
  assert.deepEqual(updated.runtimePaths, { javaHome: 'D:\\JDKs\\Temurin-21', python: 'C:\\Python311\\python.exe' });

  for (const patch of [
    null, 'invalid',
    { rememberLastView: 'yes' },
    { confirmUninstall: 1 },
    { lastView: 'skill:../escape' },
    { lastView: 'javascript:alert(1)' },
    { runtimePaths: null },
    { runtimePaths: { javaHome: 42 } },
    { runtimePaths: { python: 'x'.repeat(513) } }
  ]) {
    await assert.rejects(service.updateSettings(patch), (error) => error.code === 'INVALID_SETTINGS');
  }
  const unchanged = await service.getSettings();
  assert.equal(unchanged.rememberLastView, false);

  const restarted = new SkillService({
    userDataDir: dir, appVersion: '1.2.0', catalogUrl: server.catalogUrl, catalogMirrors: [''], catalogTimeoutMs: 4000
  });
  await restarted.init();
  assert.deepEqual(await restarted.getSettings(), updated);
  const bootstrap = await restarted.getBootstrap();
  assert.equal(bootstrap.skills.length, 4);
  assert.equal(bootstrap.dataDir, dir);
  assert.ok(Array.isArray(bootstrap.activities));
});
