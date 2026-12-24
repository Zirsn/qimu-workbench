import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { normalizeManifest, compareVersions } = require('../../src/main/skill-service.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function validManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'sample-timer',
    name: '示例计时器',
    tagline: '一段简单的说明',
    description: '用于验证技能清单校验逻辑的示例描述。',
    version: '1.0.0',
    category: 'tools',
    author: 'Qimu Tests',
    icon: 'timer',
    accent: '#4f7464',
    tags: ['专注', '计时'],
    features: ['本地计时'],
    permissions: [],
    requires: [],
    ...overrides
  };
}

function expectCode(input, code, options) {
  assert.throws(() => normalizeManifest(input, options), (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

function validDownload(overrides = {}) {
  return {
    id: 'sample-installer',
    name: '示例安装包',
    version: '1.2.3',
    publisher: 'Example Foundation',
    fileName: 'sample-installer-1.2.3-x64.exe',
    size: 12345678,
    sha256: 'A'.repeat(64),
    url: 'https://downloads.example.org/sample-installer-1.2.3-x64.exe',
    page: 'https://example.org/releases',
    license: 'MIT',
    note: '适合大多数电脑的版本',
    recommended: true,
    ...overrides
  };
}

test('规范清单：内置技能和示例技能全部可以通过校验', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'skills', 'catalog.json'), 'utf8'));
  assert.equal(catalog.schemaVersion, 2);
  assert.equal(catalog.repository, 'https://github.com/Zirsn/qimu-workbench');
  assert.deepEqual(catalog.skills.map((entry) => entry.id), ['java-studio', 'python-studio', 'chinese-chess', 'junqi-flip']);

  const manifests = new Map();
  for (const entry of catalog.skills) {
    const { id } = entry;
    const dir = path.join(root, 'skills', id);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const manifest = normalizeManifest(raw);
    manifests.set(id, manifest);
    assert.equal(manifest.id, id);
    assert.deepEqual(entry.manifest, manifest, `${id} 的技能库清单与源目录一致`);
    assert.ok(fs.existsSync(path.join(dir, manifest.entry)), `${id} 入口文件存在`);
    if (manifest.style) assert.ok(fs.existsSync(path.join(dir, manifest.style)), `${id} 样式文件存在`);
    const packageFile = path.join(root, 'skills', entry.package.path);
    assert.ok(fs.existsSync(packageFile), `${id} 的安装包已生成`);
    const buffer = fs.readFileSync(packageFile);
    assert.equal(buffer.length, entry.package.size);
    assert.equal(crypto.createHash('sha256').update(buffer).digest('hex'), entry.package.sha256);
    assert.equal(entry.package.path, `packages/${id}-${manifest.version}.zip`);
  }

  for (const id of ['java-studio', 'python-studio']) {
    const manifest = manifests.get(id);
    assert.deepEqual(manifest.permissions, ['download:file']);
    assert.equal(manifest.downloads.length, 2);
    assert.equal(manifest.downloads.filter((item) => item.recommended).length, 1);
    for (const download of manifest.downloads) {
      assert.match(download.url, /^https:\/\//);
      assert.match(download.sha256, /^[a-f0-9]{64}$/);
      assert.ok(Number.isInteger(download.size) && download.size > 10 * 1024 * 1024);
      assert.ok(download.fileName.endsWith(id === 'java-studio' ? '.msi' : '-amd64.exe'));
    }
  }
  for (const id of ['chinese-chess', 'junqi-flip']) {
    assert.deepEqual(manifests.get(id).permissions, []);
    assert.deepEqual(manifests.get(id).downloads, []);
  }

  const example = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'focus-timer-source', 'manifest.json'), 'utf8'));
  const normalized = normalizeManifest(example, { forImport: true });
  assert.equal(normalized.id, 'qimu-focus-timer');
  assert.equal(normalized.category, 'tools');
  assert.deepEqual(normalized.permissions, []);
  assert.equal(normalized.featured, false);
});

test('规范清单：默认值、裁剪与未知图标回退', () => {
  const base = validManifest();
  delete base.entry;
  delete base.style;
  delete base.featured;
  delete base.order;
  const manifest = normalizeManifest({
    ...base,
    name: '  示例  ',
    icon: 'not-an-icon',
    accent: 'coral',
    tags: ['  标签  '],
    order: '12'
  });
  assert.equal(manifest.name, '示例');
  assert.equal(manifest.entry, 'index.html');
  assert.equal(manifest.style, '');
  assert.equal(manifest.icon, 'puzzle');
  assert.equal(manifest.accent, '#4E6E63');
  assert.deepEqual(manifest.tags, ['标签']);
  assert.equal(manifest.featured, false);
  assert.equal(manifest.order, 12);
  assert.equal(normalizeManifest(validManifest({ version: '2.3.4-beta.1' })).version, '2.3.4-beta.1');
  assert.equal(normalizeManifest(validManifest({ order: 'not-a-number' })).order, 500);
});

test('规范清单：拒绝字段非法或不受支持的清单', () => {
  const cases = [
    null,
    [],
    validManifest({ schemaVersion: 2 }),
    validManifest({ id: 'Bad_ID' }),
    validManifest({ id: 'a' }),
    validManifest({ id: 'a'.repeat(42) }),
    validManifest({ name: '' }),
    validManifest({ name: 'x'.repeat(31) }),
    validManifest({ tagline: 'x'.repeat(101) }),
    validManifest({ description: 12 }),
    validManifest({ version: '1.0' }),
    validManifest({ version: 'v1.0.0' }),
    validManifest({ category: 'network' }),
    validManifest({ author: '' }),
    validManifest({ tags: 'not-a-list' }),
    validManifest({ tags: ['一', '二', '三', '四', '五', '六', '七'] }),
    validManifest({ features: ['x'.repeat(101)] }),
    validManifest({ permissions: ['code:run'] }),
    validManifest({ permissions: ['download:file', 'internet'] }),
    validManifest({ permissions: [1] }),
    validManifest({ requires: 'java' }),
    validManifest({ requires: [{ runtime: 'ruby' }] }),
    validManifest({ requires: [null] }),
    validManifest({ requires: [1, 2, 3, 4, 5].map(() => ({ runtime: 'java' })) })
  ];
  for (const input of cases) expectCode(input, 'INVALID_SKILL');
});

test('规范清单：路径必须留在技能目录内', () => {
  for (const entry of ['../index.html', '/index.html', '\\index.html', 'C:\\index.html', 'c:/index.html', 'a//b.html', 'a/../b.html', '', '   ']) {
    expectCode(validManifest({ entry }), 'INVALID_SKILL');
  }
  for (const style of ['../secret.css', '/style.css', 'C:/style.css', 'dir//style.css']) {
    expectCode(validManifest({ style }), 'INVALID_SKILL');
  }
  assert.equal(normalizeManifest(validManifest({ entry: 'pages\\main.html', style: 'assets\\theme.css' })).entry, 'pages/main.html');
  assert.equal(normalizeManifest(validManifest({ entry: 'pages\\main.html', style: 'assets\\theme.css' })).style, 'assets/theme.css');
});

test('下载清单：规范化官方安装包元数据并应用安全默认值', () => {
  const manifest = normalizeManifest(validManifest({
    permissions: ['download:file'],
    downloads: [
      validDownload(),
      validDownload({
        id: 'portable-build', fileName: 'sample-portable.zip', publisher: undefined,
        page: undefined, license: undefined, note: undefined, recommended: undefined
      })
    ]
  }));
  assert.equal(manifest.downloads.length, 2);
  const main = manifest.downloads[0];
  assert.equal(main.sha256, 'a'.repeat(64));
  assert.equal(main.publisher, 'Example Foundation');
  assert.equal(main.recommended, true);
  assert.equal(main.size, 12345678);
  assert.equal(main.page, 'https://example.org/releases');

  const fallback = manifest.downloads[1];
  assert.equal(fallback.publisher, 'Qimu Tests');
  assert.equal(fallback.page, '');
  assert.equal(fallback.license, '');
  assert.equal(fallback.note, '');
  assert.equal(fallback.recommended, false);
  assert.equal(normalizeManifest(validManifest()).downloads.length, 0);
  assert.equal(normalizeManifest(validManifest({ downloads: [validDownload({ name: '  示例安装包  ' })] })).downloads[0].name, '示例安装包');
});

test('下载清单：拒绝危险文件名、非 HTTPS 来源与错误校验值', () => {
  const invalidDownloads = [
    'not-a-list',
    [null],
    [1],
    Array.from({ length: 13 }, (_, index) => validDownload({ id: `installer-${index}` })),
    [validDownload({ id: 'x' })],
    [validDownload({ id: 'Bad_Id' })],
    [validDownload(), validDownload()],
    [validDownload({ fileName: '../escaped.exe' })],
    [validDownload({ fileName: 'nested/setup.exe' })],
    [validDownload({ fileName: 'C:\\setup.exe' })],
    [validDownload({ fileName: '.hidden.exe' })],
    [validDownload({ fileName: 'CON.exe' })],
    [validDownload({ fileName: 'setup?.exe' })],
    [validDownload({ fileName: 'setup. ' })],
    [validDownload({ url: 'http://downloads.example.org/tool.exe' })],
    [validDownload({ url: 'https://user:secret@downloads.example.org/tool.exe' })],
    [validDownload({ page: 'ftp://example.org/releases' })],
    [validDownload({ sha256: 'abc123' })],
    [validDownload({ sha256: 'z'.repeat(64) })],
    [validDownload({ size: 0 })],
    [validDownload({ size: 1.5 })],
    [validDownload({ size: '12345678' })],
    [validDownload({ size: 4 * 1024 * 1024 * 1024 + 1 })],
    [validDownload({ name: '' })],
    [validDownload({ version: '' })],
    [validDownload({ publisher: '' })]
  ];
  for (const downloads of invalidDownloads) {
    expectCode(validManifest({ downloads }), 'INVALID_SKILL');
  }
});

test('版本比较：按数值比较主次修订号', () => {
  assert.equal(compareVersions('1.2.3', '1.10.0'), -1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.10', '1.0.2'), 1);
});
