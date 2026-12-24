#!/usr/bin/env node
/**
 * 从 skills/<id>/ 生成可发布到 GitHub 的技能库：
 *   skills/catalog.json              —— 原子化索引（schemaVersion 2）
 *   skills/packages/<id>-<ver>.zip   —— 与清单中的大小、SHA-256 一一对应
 *
 * 用法：
 *   npm run catalog:build           生成 / 更新
 *   npm run catalog:check           校验仓库里的产物是否为最新（CI 使用）
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const { normalizeManifest } = require('../src/main/skill-service.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_DIR = path.join(ROOT, 'skills');
const PACKAGES_RELATIVE = 'packages';
const REPOSITORY = 'https://github.com/Zirsn/qimu-workbench';
// adm-zip 用本地时区把 Date 转成 DOS 时间；直接写 DOS 字段才能跨时区保持字节一致。
// 0x00210000 = 1980-01-01 00:00:00（ZIP 能表示的最早时间）。
const FIXED_DOS_TIME = 0x00210000;
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.gitkeep']);

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function toPosix(relative) {
  return relative.split(path.sep).join('/');
}

/** 按相对路径字典序读取目录中的普通文件；拒绝符号链接，避免把工作区外内容打进包里。 */
async function collectFiles(directory, base = directory, collected = []) {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORED_FILES.has(entry.name) || entry.name.endsWith('.tmp')) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`技能包不能包含符号链接：${toPosix(path.relative(base, absolute))}`);
    }
    if (entry.isDirectory()) {
      await collectFiles(absolute, base, collected);
    } else if (entry.isFile()) {
      collected.push({
        name: toPosix(path.relative(base, absolute)),
        data: await fsp.readFile(absolute)
      });
    }
  }
  return collected;
}

/**
 * 固定时间戳、属性，并以 STORED 方式保存文件。
 * 技能包只有几十 KB；不压缩可避开不同 Node / zlib 版本造成的压缩字节差异，
 * 让 Windows 本地和 Linux CI 打出字节级一致的 ZIP。
 */
export function makeReproducibleZip(files) {
  const zip = new AdmZip();
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const file of sorted) {
    const entry = zip.addFile(file.name, file.data);
    entry.header.method = 0; // STORED
    entry.header.timeval = FIXED_DOS_TIME;
    // `made` 的高字节标记创建主机（Windows=0x0a，Unix=0x03）；显式固定为 Unix 0x0314，
    // 否则同一份文件在 Windows 与 Linux CI 上仍会有 4 处头部字节不同。
    entry.header.made = 0x0314;
    entry.attr = 0;
  }
  return zip.toBuffer();
}

/**
 * 生成（或校验）技能库。
 * @param {{ check?: boolean, skillsDir?: string, now?: Date, log?: (message: string) => void }} options
 */
export async function buildCatalog({ check = false, skillsDir = SKILLS_DIR, now = new Date(), log = () => {} } = {}) {
  const dirents = await fsp.readdir(skillsDir, { withFileTypes: true });
  const skillDirs = dirents
    .filter((entry) => entry.isDirectory() && entry.name !== PACKAGES_RELATIVE && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  if (!skillDirs.length) throw new Error('skills/ 下没有可发布的技能目录。');

  const packages = new Map();
  const catalogSkills = [];
  for (const folder of skillDirs) {
    const dir = path.join(skillsDir, folder);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`技能目录缺少 manifest.json：${folder}`);
    }
    let raw;
    try {
      raw = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
    } catch (error) {
      throw new Error(`${folder}/manifest.json 不是有效的 JSON：${error.message}`);
    }
    let manifest;
    try {
      manifest = normalizeManifest(raw);
    } catch (error) {
      throw new Error(`${folder}/manifest.json 无法通过清单规范：${error.message}`);
    }
    if (manifest.id !== folder) throw new Error(`目录名 ${folder} 与清单 id ${manifest.id} 不一致。`);

    const files = await collectFiles(dir);
    const names = new Set(files.map((file) => file.name));
    if (!names.has(manifest.entry)) throw new Error(`${folder} 的入口文件不存在：${manifest.entry}`);
    if (manifest.style && !names.has(manifest.style)) throw new Error(`${folder} 的样式文件不存在：${manifest.style}`);

    const buffer = makeReproducibleZip(files);
    if (buffer.length > 25 * 1024 * 1024) throw new Error(`${folder} 打包后超过 25 MB 上限。`);
    const relative = `${PACKAGES_RELATIVE}/${manifest.id}-${manifest.version}.zip`;
    packages.set(relative, buffer);
    catalogSkills.push({
      id: manifest.id,
      manifest,
      package: { path: relative, size: buffer.length, sha256: sha256(buffer) }
    });
  }
  catalogSkills.sort((a, b) => a.manifest.order - b.manifest.order || a.id.localeCompare(b.id));

  const catalogFile = path.join(skillsDir, 'catalog.json');
  const packagesDir = path.join(skillsDir, PACKAGES_RELATIVE);
  let existing = null;
  let existingBytes = null;
  try {
    existingBytes = await fsp.readFile(catalogFile);
    existing = JSON.parse(existingBytes.toString('utf8'));
  } catch {
    existing = null;
    existingBytes = null;
  }
  const sameContent = Boolean(
    existing &&
    existing.schemaVersion === 2 &&
    existing.repository === REPOSITORY &&
    JSON.stringify(existing.skills) === JSON.stringify(catalogSkills)
  );
  const updatedAt = sameContent && typeof existing.updatedAt === 'string' && existing.updatedAt
    ? existing.updatedAt
    : now.toISOString();
  const catalog = { schemaVersion: 2, repository: REPOSITORY, updatedAt, skills: catalogSkills };
  const catalogBytes = Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, 'utf8');

  let existingPackageNames = [];
  try {
    existingPackageNames = (await fsp.readdir(packagesDir)).filter((name) => name.endsWith('.zip')).sort();
  } catch {
    existingPackageNames = [];
  }
  const expectedNames = [...packages.keys()].map((relative) => path.posix.basename(relative)).sort();
  const packagesMatch = existingPackageNames.length === expectedNames.length &&
    existingPackageNames.every((name, index) => name === expectedNames[index]);

  if (check) {
    if (!existingBytes || !existingBytes.equals(catalogBytes)) {
      throw new Error('skills/catalog.json 不是最新生成的产物，请运行 npm run catalog:build。');
    }
    if (!packagesMatch) throw new Error('skills/packages/ 的文件集合与技能库不一致，请运行 npm run catalog:build。');
    for (const [relative, buffer] of packages) {
      const absolute = path.join(skillsDir, relative);
      let saved = null;
      try {
        saved = await fsp.readFile(absolute);
      } catch {
        saved = null;
      }
      if (!saved || !saved.equals(buffer)) {
        throw new Error(`skills/${relative} 不是最新构建的安装包，请运行 npm run catalog:build。`);
      }
    }
    log(`技能库校验通过：${catalogSkills.length} 个技能，${packages.size} 个安装包。`);
    return { changed: false, catalog, packages, catalogPath: catalogFile };
  }

  await fsp.mkdir(packagesDir, { recursive: true });
  const previousPackages = new Set(existingPackageNames);
  let packagesChanged = false;
  for (const [relative, buffer] of packages) {
    const absolute = path.join(skillsDir, relative);
    let same = false;
    if (previousPackages.has(path.posix.basename(relative))) {
      try {
        same = (await fsp.readFile(absolute)).equals(buffer);
      } catch {
        same = false;
      }
    }
    if (same) continue;
    const temp = `${absolute}.${process.pid}.tmp`;
    await fsp.writeFile(temp, buffer);
    await fsp.rename(temp, absolute);
    packagesChanged = true;
  }
  let removed = 0;
  for (const name of existingPackageNames) {
    if (!expectedNames.includes(name)) {
      await fsp.rm(path.join(packagesDir, name), { force: true });
      removed += 1;
    }
  }

  let catalogChanged = false;
  if (!existingBytes || !existingBytes.equals(catalogBytes)) {
    const temp = `${catalogFile}.${process.pid}.tmp`;
    await fsp.writeFile(temp, catalogBytes);
    await fsp.rename(temp, catalogFile);
    catalogChanged = true;
  }

  const changed = catalogChanged || packagesChanged || removed > 0;
  if (changed) {
    log(`技能库已更新：${catalogSkills.length} 个技能，共 ${packages.size} 个安装包${removed ? `，移除 ${removed} 个旧版本` : ''}。`);
  } else {
    log(`技能库已是最新：${catalogSkills.length} 个技能，共 ${packages.size} 个安装包。`);
  }
  return { changed, catalog, packages, catalogPath: catalogFile };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const check = process.argv.includes('--check');
  buildCatalog({ check, log: (message) => console.log(message) }).catch((error) => {
    console.error(`[catalog] ${error.message}`);
    process.exitCode = 1;
  });
}
