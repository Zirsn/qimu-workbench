import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildCatalog, makeReproducibleZip } from '../../scripts/build-catalog.mjs';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const root = path.resolve(import.meta.dirname, '..', '..');
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

test('目录打包：固定时间戳与排序，同一份源文件产出字节一致的 ZIP', () => {
  const files = [
    { name: 'style.css', data: Buffer.from('body{color:#333}', 'utf8') },
    { name: 'index.html', data: Buffer.from('<!doctype html><title>示例</title>', 'utf8') },
    { name: 'app.js', data: Buffer.from('console.log("hi")', 'utf8') }
  ];
  const first = makeReproducibleZip(files);
  const second = makeReproducibleZip([...files].reverse());
  assert.deepEqual(first, second);
  assert.equal(sha256(first), sha256(second));
  const zip = new AdmZip(first);
  assert.deepEqual(zip.getEntries().map((entry) => entry.entryName), ['app.js', 'index.html', 'style.css']);
  assert.equal(zip.readAsText('index.html'), '<!doctype html><title>示例</title>');
  // 直接比较 DOS 时间字段，不依赖测试进程所在时区；STORED 避开 zlib 版本差异。
  assert.equal(zip.getEntries()[0].header.timeval, 0x00210000);
  assert.equal(zip.getEntries()[0].header.method, 0);
  assert.equal(zip.getEntries()[0].header.made, 0x0314);
});

test('技能库构建：生成索引与包、更新版本时清理旧包，并能检测过期产物', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-catalog-build-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(root, 'skills', 'chinese-chess'), path.join(dir, 'chinese-chess'), { recursive: true });
  const firstTime = new Date('2026-01-02T03:04:05.000Z');
  const result = await buildCatalog({ skillsDir: dir, now: firstTime });
  assert.equal(result.changed, true);
  const catalogPath = path.join(dir, 'catalog.json');
  let catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  assert.equal(catalog.schemaVersion, 2);
  assert.equal(catalog.repository, 'https://github.com/Zirsn/qimu-workbench');
  assert.equal(catalog.updatedAt, firstTime.toISOString());
  assert.equal(catalog.skills.length, 1);
  assert.equal(catalog.skills[0].id, 'chinese-chess');
  assert.equal(catalog.skills[0].package.path, 'packages/chinese-chess-1.0.0.zip');
  const oldZip = path.join(dir, catalog.skills[0].package.path);
  assert.equal(sha256(fs.readFileSync(oldZip)), catalog.skills[0].package.sha256);
  assert.equal(fs.readFileSync(oldZip).length, catalog.skills[0].package.size);
  await buildCatalog({ skillsDir: dir, check: true });
  const stable = await buildCatalog({ skillsDir: dir, now: new Date('2026-02-01T00:00:00.000Z') });
  assert.equal(stable.changed, false);
  assert.equal(JSON.parse(fs.readFileSync(catalogPath, 'utf8')).updatedAt, firstTime.toISOString());

  // 只改源文件、不改版本：新包必须有新摘要，--check 应发现未重建。
  const appPath = path.join(dir, 'chinese-chess', 'app.js');
  fs.appendFileSync(appPath, '\n// catalog-build-test\n');
  await assert.rejects(buildCatalog({ skillsDir: dir, check: true }), /不是最新/);
  const contentUpdate = await buildCatalog({ skillsDir: dir, now: new Date('2026-02-02T00:00:00.000Z') });
  assert.equal(contentUpdate.changed, true);
  catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  assert.notEqual(catalog.skills[0].package.sha256, result.catalog.skills[0].package.sha256);
  assert.equal(catalog.updatedAt, '2026-02-02T00:00:00.000Z');

  // 升版本：清理旧的安装包，只保留新版本。
  const manifestPath = path.join(dir, 'chinese-chess', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.version = '1.0.1';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const versionUpdate = await buildCatalog({ skillsDir: dir, now: new Date('2026-02-03T00:00:00.000Z') });
  assert.equal(versionUpdate.changed, true);
  catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  assert.equal(catalog.skills[0].manifest.version, '1.0.1');
  assert.equal(catalog.skills[0].package.path, 'packages/chinese-chess-1.0.1.zip');
  assert.equal(fs.existsSync(oldZip), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'packages')), ['chinese-chess-1.0.1.zip']);
  assert.equal(fs.readFileSync(path.join(dir, catalog.skills[0].package.path)).length, catalog.skills[0].package.size);
  await buildCatalog({ skillsDir: dir, check: true });
});

test('技能库构建：拒绝目录名与 ID 不一致、缺失入口或无效清单的技能', async (t) => {
  const makeCopy = (name, mutate) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-catalog-invalid-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.cpSync(path.join(root, 'skills', 'chinese-chess'), path.join(dir, 'chinese-chess'), { recursive: true });
    const manifestPath = path.join(dir, 'chinese-chess', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    mutate(dir, manifest, manifestPath, name);
    return dir;
  };
  const wrongId = makeCopy('wrong-id', (_dir, manifest, file) => {
    manifest.id = 'another-skill';
    fs.writeFileSync(file, JSON.stringify(manifest));
  });
  await assert.rejects(buildCatalog({ skillsDir: wrongId }), /目录名.*不一致/);
  const missingEntry = makeCopy('missing-entry', (dir) => {
    fs.rmSync(path.join(dir, 'chinese-chess', 'index.html'));
  });
  await assert.rejects(buildCatalog({ skillsDir: missingEntry }), /入口文件不存在/);
  const invalidManifest = makeCopy('invalid-manifest', (_dir, manifest, file) => {
    manifest.schemaVersion = 9;
    fs.writeFileSync(file, JSON.stringify(manifest));
  });
  await assert.rejects(buildCatalog({ skillsDir: invalidManifest }), /无法通过清单规范/);
});
