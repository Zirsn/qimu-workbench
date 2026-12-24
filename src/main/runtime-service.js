'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { execFile } = require('node:child_process');

const PROBE_TIMEOUT = 4000;

function probe(file, args, timeout = PROBE_TIMEOUT) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            message: error.message
          });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || ''), message: '' });
      }
    );
  });
}

async function fileExists(target) {
  try {
    const stat = await fsp.stat(target);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function dirExists(target) {
  try {
    const stat = await fsp.stat(target);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function locateOnPath(names) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  const found = [];
  for (const name of names) {
    const result = await probe(finder, [name], 2500);
    if (!result.ok) continue;
    for (const line of result.stdout.split(/\r?\n/)) {
      const entry = line.trim().replace(/^"|"$/g, '');
      if (entry) found.push(entry);
    }
  }
  return found;
}

function exeName(base) {
  return process.platform === 'win32' ? `${base}.exe` : base;
}

function parseJavaVersion(output) {
  // javac 直接输出 “javac 21.0.2”，java -version / openjdk -version 则带 version 与引号。
  const match = /(?:javac|openjdk|java)\s+(?:version\s+)?"?([0-9][0-9A-Za-z._+-]*)"?/i.exec(output);
  if (!match) return null;
  const raw = match[1].replace(/_/g, '.');
  const parts = raw.split('.');
  let major = Number(parts[0]);
  if (major === 1) major = Number(parts[1]);
  if (!Number.isFinite(major)) return null;
  return { raw, major };
}

function parsePythonVersion(output) {
  const match = /Python\s+(\d+\.\d+(?:\.\d+)?)/i.exec(output);
  return match ? match[1] : null;
}

function normalizeJavaHome(input) {
  let value = String(input || '').trim();
  if (!value) return '';
  // Accept a path that points directly at java.exe / javac.exe as a convenience.
  const base = path.basename(value).toLowerCase();
  if (base === 'java.exe' || base === 'javac.exe' || base === 'java' || base === 'javac') {
    value = path.dirname(path.dirname(value));
  }
  return value;
}

async function probeJavaHome(home, source) {
  const javaPath = path.join(home, 'bin', exeName('java'));
  const javacPath = path.join(home, 'bin', exeName('javac'));
  const hasJava = await fileExists(javaPath);
  const hasJavac = await fileExists(javacPath);
  if (!hasJavac) {
    if (hasJava) {
      return {
        id: 'java',
        name: 'Java',
        available: false,
        version: null,
        home,
        javaPath,
        javacPath: null,
        source,
        detail: '只找到了 Java 运行时，没有找到 JDK 工具 javac',
        hint: '如需完整的 JDK，可以打开「Java 工坊」获取安装包；安装完成后重新检测。'
      };
    }
    return null;
  }
  const versionResult = await probe(javacPath, ['-version']);
  const text = `${versionResult.stdout}\n${versionResult.stderr}`.trim();
  const parsed = parseJavaVersion(text);
  if (!versionResult.ok || !parsed) {
    return {
      id: 'java',
      name: 'Java',
      available: false,
      version: null,
      home,
      javaPath: hasJava ? javaPath : null,
      javacPath,
      source,
      detail: '找到了 javac，但无法获取版本号',
      hint: '请尝试重新选择 JDK 目录，或重新安装 JDK。'
    };
  }
  if (!hasJava) {
    return {
      id: 'java',
      name: 'Java',
      available: false,
      version: parsed.raw,
      home,
      javaPath: null,
      javacPath,
      source,
      detail: `检测到 javac ${parsed.raw}，但缺少 java 启动程序`,
      hint: 'JDK 安装似乎不完整，可以重新安装 JDK 后再检测。'
    };
  }
  return {
    id: 'java',
    name: 'Java',
    available: true,
    version: parsed.raw,
    home,
    javaPath,
    javacPath,
    source,
    detail: `JDK ${parsed.raw} · 已检测到`,
    hint: ''
  };
}

async function detectJava(settings) {
  const configured = normalizeJavaHome(settings?.runtimePaths?.javaHome);
  if (configured) {
    const direct = await probeJavaHome(configured, 'custom');
    if (direct) return direct;
    return {
      id: 'java',
      name: 'Java',
      available: false,
      version: null,
      home: configured,
      javaPath: null,
      javacPath: null,
      source: 'custom',
      detail: '指定目录下没有找到 JDK',
      hint: '请选择 JDK 的根目录（该目录的 bin 文件夹中应包含 java 与 javac）。'
    };
  }

  const homes = [];
  const pushHome = (home, source) => {
    if (!home) return;
    const resolved = path.resolve(normalizeJavaHome(home));
    if (!homes.some((item) => item.home.toLowerCase() === resolved.toLowerCase())) {
      homes.push({ home: resolved, source });
    }
  };
  pushHome(process.env.JAVA_HOME, 'JAVA_HOME');

  const [javacPaths, javaPaths] = await Promise.all([
    locateOnPath(['javac']),
    locateOnPath(['java'])
  ]);
  for (const item of javacPaths) pushHome(path.dirname(path.dirname(item)), 'PATH');
  for (const item of javaPaths) pushHome(path.dirname(path.dirname(item)), 'PATH');

  let sawJavaOnly = null;
  for (const candidate of homes) {
    const result = await probeJavaHome(candidate.home, candidate.source);
    if (result && result.available) return result;
    if (result && !sawJavaOnly) sawJavaOnly = result;
  }
  if (sawJavaOnly) return sawJavaOnly;
  return {
    id: 'java',
    name: 'Java',
    available: false,
    version: null,
    home: '',
    javaPath: null,
    javacPath: null,
    source: 'none',
    detail: '尚未检测到 JDK',
    hint: '还没有检测到 JDK。可以从「Java 工坊」获取安装包；安装完成后回到这里重新检测。'
  };
}

async function probePython(command, prefixArgs, source, displayPath = command) {
  const result = await probe(command, [...prefixArgs, '--version']);
  const text = `${result.stdout}\n${result.stderr}`.trim();
  const version = parsePythonVersion(text);
  if (!result.ok || !version) {
    return null;
  }
  const major = Number(version.split('.')[0]);
  if (major < 3) {
    return {
      id: 'python',
      name: 'Python',
      available: false,
      version,
      command,
      prefixArgs,
      path: displayPath,
      source,
      detail: `检测到 Python ${version}，需要 Python 3 或更高版本`,
      hint: '可以从「Python 工坊」获取 Python 3 安装包。'
    };
  }
  return {
    id: 'python',
    name: 'Python',
    available: true,
    version,
    command,
    prefixArgs,
    path: displayPath,
    source,
    detail: `Python ${version} · 已检测到`,
    hint: ''
  };
}

async function detectPython(settings) {
  const configured = String(settings?.runtimePaths?.python || '').trim();
  if (configured) {
    if (!(await fileExists(configured))) {
      return {
        id: 'python',
        name: 'Python',
        available: false,
        version: null,
        command: null,
        prefixArgs: [],
        path: configured,
        source: 'custom',
        detail: '指定位置没有找到 Python 解释器',
        hint: '请选择 python.exe（Windows）或 python 可执行文件；也可以在下方清空自定义路径。'
      };
    }
    const result = await probePython(configured, [], 'custom', configured);
    if (result) return result;
    return {
      id: 'python',
      name: 'Python',
      available: false,
      version: null,
      command: null,
      prefixArgs: [],
      path: configured,
      source: 'custom',
      detail: '指定的 Python 解释器无法运行',
      hint: '请确认它是一个可执行的 Python 3 解释器，或清空自定义路径后重新检测。'
    };
  }

  const candidates = [];
  const seen = new Set();
  const push = (command, prefixArgs, source, displayPath = command) => {
    const key = `${command}|${prefixArgs.join(' ')}`;
    if (!command || seen.has(key)) return;
    seen.add(key);
    candidates.push({ command, prefixArgs, source, displayPath });
  };

  const onPath = await locateOnPath(['python', 'python3']);
  for (const found of onPath) {
    const lower = found.toLowerCase();
    if (process.platform === 'win32' && lower.includes('\\windowsapps\\')) continue;
    if (!(await fileExists(found))) continue;
    push(found, [], 'PATH', found);
  }
  if (process.platform === 'win32') {
    const launchers = await locateOnPath(['py']);
    for (const launcher of launchers) {
      if (await fileExists(launcher)) {
        const test = await probe(launcher, ['-3', '--version']);
        if (parsePythonVersion(`${test.stdout}\n${test.stderr}`)) push(launcher, ['-3'], 'py launcher', launcher);
      }
    }
  }

  for (const candidate of candidates) {
    const result = await probePython(candidate.command, candidate.prefixArgs, candidate.source, candidate.displayPath);
    if (result) return result;
  }
  return {
    id: 'python',
    name: 'Python',
    available: false,
    version: null,
    command: null,
    prefixArgs: [],
    path: '',
    source: 'none',
    detail: '尚未检测到 Python',
    hint: '还没有检测到 Python。可以从「Python 工坊」获取安装包；安装时建议勾选“Add Python to PATH”，完成后回到这里重新检测。'
  };
}

async function detectRuntimes(settings) {
  const [java, python] = await Promise.all([detectJava(settings), detectPython(settings)]);
  return { java, python };
}

module.exports = {
  detectRuntimes,
  detectJava,
  detectPython,
  normalizeJavaHome,
  parseJavaVersion,
  parsePythonVersion
};
