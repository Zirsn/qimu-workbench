import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../../src/main/runtime-service.js');

test('环境检测：解析 Java/Python 版本并规范化 JDK 路径', () => {
  assert.deepEqual(R.parseJavaVersion('javac 21.0.2'), { raw: '21.0.2', major: 21 });
  assert.deepEqual(R.parseJavaVersion('java version "26.0.2.1" 2026-01-20'), { raw: '26.0.2.1', major: 26 });
  assert.deepEqual(R.parseJavaVersion('openjdk 17.0.9'), { raw: '17.0.9', major: 17 });
  assert.deepEqual(R.parseJavaVersion('openjdk version "21.0.2" 2024-01-16'), { raw: '21.0.2', major: 21 });
  assert.deepEqual(R.parseJavaVersion('javac 1.8.0_402'), { raw: '1.8.0.402', major: 8 });
  assert.equal(R.parseJavaVersion('command not found'), null);
  assert.equal(R.parseJavaVersion(''), null);

  assert.equal(R.parsePythonVersion('Python 3.12.4'), '3.12.4');
  assert.equal(R.parsePythonVersion('Python 3.8\n'), '3.8');
  assert.equal(R.parsePythonVersion('Python 2.7.18'), '2.7.18');
  assert.equal(R.parsePythonVersion('no interpreter'), null);

  const jdkHome = `${path.sep}opt${path.sep}jdk-21`;
  assert.equal(R.normalizeJavaHome(''), '');
  assert.equal(R.normalizeJavaHome('   '), '');
  assert.equal(R.normalizeJavaHome('  ' + jdkHome + '  '), jdkHome);
  assert.equal(R.normalizeJavaHome(path.join(jdkHome, 'bin', 'javac.exe')), jdkHome);
  assert.equal(R.normalizeJavaHome(path.join(jdkHome, 'bin', 'java.exe')), jdkHome);
  assert.equal(R.normalizeJavaHome(path.join(jdkHome, 'bin', 'javac')), jdkHome);
});

test('环境检测：自定义路径缺失时给出明确提示，并引导到官方下载技能', async () => {
  const missing = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-no-runtime-'));
  try {
    const result = await R.detectRuntimes({
      runtimePaths: { javaHome: path.join(missing, 'jdk'), python: path.join(missing, 'python.exe') }
    });
    assert.equal(result.java.available, false);
    assert.equal(result.java.source, 'custom');
    assert.match(result.java.detail, /没有找到 JDK/);
    assert.match(result.java.hint, /JDK/);
    assert.equal(result.python.available, false);
    assert.equal(result.python.source, 'custom');
    assert.match(result.python.detail, /没有找到 Python/);
    assert.ok(result.python.hint.length > 0);
  } finally {
    fs.rmSync(missing, { recursive: true, force: true });
  }
});

test('环境检测：只装了 Java 运行时、没有 javac 时不会误报为完整 JDK', async () => {
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-jre-only-'));
  try {
    const bin = path.join(fake, 'jdk', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const javaExe = process.platform === 'win32' ? 'java.exe' : 'java';
    fs.writeFileSync(path.join(bin, javaExe), 'not a real launcher');
    const result = await R.detectRuntimes({
      runtimePaths: { javaHome: path.join(fake, 'jdk'), python: path.join(fake, 'missing-python') }
    });
    assert.equal(result.java.available, false);
    assert.equal(result.java.source, 'custom');
    assert.equal(result.java.version, null);
    assert.match(result.java.detail, /只找到了 Java 运行时/);
    assert.match(result.java.hint, /Java 工坊/);
  } finally {
    fs.rmSync(fake, { recursive: true, force: true });
  }
});

test('环境检测：JAVA_HOME 指向 javac.exe 时能自动上溯并检测到真实现代 JDK', async (t) => {
  const first = await R.detectRuntimes({});
  if (!first.java.available) {
    t.skip('本机未检测到 JDK，跳过真实 JDK 探测');
    return;
  }
  const viaExecutable = await R.detectRuntimes({ runtimePaths: { javaHome: path.join(first.java.home, 'bin', 'javac.exe') } });
  assert.equal(viaExecutable.java.available, true);
  assert.equal(viaExecutable.java.source, 'custom');
  assert.equal(viaExecutable.java.home, first.java.home);
  assert.equal(viaExecutable.java.version, first.java.version);
  assert.ok(Number(viaExecutable.java.version.split('.')[0]) >= 8);
});

test('环境检测：当前环境能发现 JDK 与 Python 并给出完整字段', async (t) => {
  const runtime = await R.detectRuntimes({});
  if (!runtime.java.available && !runtime.python.available) {
    t.skip('本机未安装 Java 或 Python，跳过真实环境探测');
    return;
  }
  for (const info of Object.values(runtime)) {
    assert.ok(['java', 'python'].includes(info.id));
    assert.equal(typeof info.available, 'boolean');
    assert.equal(typeof info.detail, 'string');
    assert.equal(typeof info.hint, 'string');
    if (info.available) {
      assert.ok(info.version);
      assert.equal(info.hint, '');
    } else {
      assert.match(info.hint, /工坊/);
    }
  }
  if (runtime.java.available) {
    assert.ok(fs.existsSync(runtime.java.javaPath));
    assert.ok(fs.existsSync(runtime.java.javacPath));
    assert.match(runtime.java.detail, /JDK .* 已检测到/);
  }
  if (runtime.python.available) {
    assert.ok(fs.existsSync(runtime.python.command));
    assert.match(runtime.python.detail, /Python .* 已检测到/);
  }
});
