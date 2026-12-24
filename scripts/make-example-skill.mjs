#!/usr/bin/env node
/*
 * 把 examples/focus-timer-source/ 打包成一个可导入栖木的示例技能包。
 * 用法：node scripts/make-example-skill.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'examples', 'focus-timer-source');
const outputDir = path.join(root, 'examples');
const outputFile = path.join(outputDir, 'qimu-focus-timer.zip');
const requiredFiles = ['manifest.json', 'index.html', 'style.css', 'app.js'];

for (const name of requiredFiles) {
  if (!fs.existsSync(path.join(sourceDir, name))) {
    console.error(`缺少示例技能源文件：examples/focus-timer-source/${name}`);
    process.exit(1);
  }
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, 'manifest.json'), 'utf8'));
} catch (error) {
  console.error(`manifest.json 无法解析：${error.message}`);
  process.exit(1);
}

const zip = new AdmZip();
for (const name of requiredFiles) {
  zip.addFile(name, fs.readFileSync(path.join(sourceDir, name)));
}
zip.addFile('README.txt', Buffer.from([
  `${manifest.name} v${manifest.version}`,
  '',
  '这是栖木工作台的示例技能包。在「技能中心 → 导入技能包」选择本 ZIP 即可安装。',
  '源码位于仓库的 examples/focus-timer-source/ 。',
  '',
  '这个技能只使用 QimuSkill 的本地 storage 与 log 接口，不申请代码执行权限。',
  ''
].join('\r\n'), 'utf8'));

fs.mkdirSync(outputDir, { recursive: true });
zip.writeZip(outputFile);

const bytes = fs.statSync(outputFile).size;
console.log(`已生成示例技能包：${path.relative(root, outputFile)}`);
console.log(`技能：${manifest.name}（${manifest.id}） v${manifest.version}`);
console.log(`大小：${(bytes / 1024).toFixed(1)} KB，包含 ${requiredFiles.length + 1} 个文件`);
console.log('现在可以在栖木的「技能中心 → 导入技能包」中导入它。');
