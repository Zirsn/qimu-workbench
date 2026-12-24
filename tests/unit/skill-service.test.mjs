import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const { SkillService, DEFAULT_SETTINGS } = require('../../src/main/skill-service.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const skillsDir = path.join(root, 'skills');
const exampleDir = path.join(root, 'examples', 'focus-timer-source');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `qimu-${prefix}-`));
}

function exampleFiles(manifest) {
  return {
    'manifest.json': JSON.stringify(manifest, null, 2),
    'index.html': fs.readFileSync(path.join(exampleDir, 'index.html')),
    'style.css': fs.readFileSync(path.join(exampleDir, 'style.css')),
    'app.js': fs.readFileSync(path.join(exampleDir, 'app.js'))
  };
}

function exampleManifest(overrides = {}) {
  return {
    ...JSON.parse(fs.readFileSync(path.join(exampleDir, 'manifest.json'), 'utf8')),
    ...overrides
  };
}

function writeZip(target, files, { prefix = '' } = {}) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(prefix + name, Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8'));
  }
  zip.writeZip(target);
  return target;
}

async function makeService(t, prefix = 'service') {
  const dir = tempDir(prefix);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const service = new SkillService({ userDataDir: dir, resourcesSkillsDir: skillsDir, appVersion: '1.0.0' });
  await service.init();
  return { service, dir };
}

test('技能目录：列出四个内置技能，安装、停用、启用与卸载状态一致', async (t) => {
  const { service, dir } = await makeService(t, 'catalog');
  const listed = await service.listSkills();
  assert.deepEqual(listed.map((item) => item.id), ['java-studio', 'python-studio', 'chinese-chess', 'junqi-flip']);
  assert.ok(listed.every((item) => item.installed === false && item.enabled === false && item.entryUrl === null));
  for (const item of listed) assert.ok(item.size > 500, `${item.id} 的大小有效`);

  const installed = await service.installFromCatalog('java-studio');
  assert.deepEqual(installed, { id: 'java-studio', enabled: true, updated: false });
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'java-studio', 'manifest.json')));
  let item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.installed, true);
  assert.equal(item.enabled, true);
  assert.match(item.entryUrl, /^qimu-skill:\/\/java-studio\/index\.html\?v=/);
  assert.equal(service.getSkillDirForProtocol('java-studio'), path.join(dir, 'skills', 'java-studio'));

  await assert.rejects(service.installFromCatalog('java-studio'), (error) => error.code === 'SKILL_INSTALLED');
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

  const activities = (await service.getBootstrap()).activities;
  assert.deepEqual(activities.map((entry) => entry.type).slice(0, 3), ['enable', 'disable', 'install']);
  assert.ok(activities.every((entry) => entry.skillName === 'Java 工坊'));

  await service.uninstallSkill('java-studio');
  assert.equal(fs.existsSync(path.join(dir, 'skills', 'java-studio')), false);
  item = (await service.listSkills()).find((entry) => entry.id === 'java-studio');
  assert.equal(item.installed, false);
  assert.equal(service.getSkillDirForProtocol('java-studio'), null);
  await assert.rejects(service.uninstallSkill('java-studio'), (error) => error.code === 'SKILL_NOT_INSTALLED');
  await assert.rejects(service.setSkillEnabled('java-studio', true), (error) => error.code === 'SKILL_NOT_INSTALLED');

  await service.installFromCatalog('python-studio');
  const restarted = new SkillService({ userDataDir: dir, resourcesSkillsDir: skillsDir, appVersion: '1.0.0' });
  await restarted.init();
  const afterRestart = (await restarted.listSkills()).find((entry) => entry.id === 'python-studio');
  assert.equal(afterRestart.installed, true);
  assert.equal(afterRestart.enabled, true);
});

test('权限：只有声明了 download:file 的已启用技能才能申请下载', async (t) => {
  const { service } = await makeService(t, 'permissions');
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

  const restarted = new SkillService({ userDataDir: dir, resourcesSkillsDir: skillsDir, appVersion: '1.0.0' });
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
  const { service, dir } = await makeService(t, 'settings');
  assert.deepEqual(await service.getSettings(), DEFAULT_SETTINGS);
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

  const restarted = new SkillService({ userDataDir: dir, resourcesSkillsDir: skillsDir, appVersion: '1.0.0' });
  await restarted.init();
  assert.deepEqual(await restarted.getSettings(), updated);
  const bootstrap = await restarted.getBootstrap();
  assert.equal(bootstrap.skills.length, 4);
  assert.equal(bootstrap.dataDir, dir);
  assert.ok(Array.isArray(bootstrap.activities));
});
