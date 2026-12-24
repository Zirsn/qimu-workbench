/**
 * 栖木 · 真实桌面端端到端验收（Electron + Playwright，不需要启动开发服务器）。
 * 运行：npm run test:e2e
 * 验收已打包程序：设置 QIMU_E2E_EXECUTABLE 指向可执行文件（例如 dist\win-unpacked\Qimu.exe）。
 *
 * 网络说明：端到端界面验收默认替换主进程中 DownloadService 的传输方法，用确定性的状态机
 * 驱动下载、取消、重试、校验与完成，避免测试依赖外网速度或真的拉起系统安装程序。
 * 真正的 HTTPS 下载、校验与权限检查由单元测试和独立实测覆盖。
 * 所有测试数据都在系统临时目录中创建，不会读写真实栖木数据或系统下载文件夹。
 */
import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = (await import('electron')).default;
const exampleZip = path.join(root, 'examples', 'qimu-focus-timer.zip');
const packagedExecutable = process.env.QIMU_E2E_EXECUTABLE ? path.resolve(process.env.QIMU_E2E_EXECUTABLE) : '';
const shotsDir = process.env.QIMU_E2E_SHOTS
  ? path.resolve(process.env.QIMU_E2E_SHOTS)
  : path.join(root, 'test-results', packagedExecutable ? 'packaged-e2e' : 'e2e');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-e2e-'));
const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qimu-e2e-downloads-'));
const consoleIssues = [];
const steps = [];
let app = null;
let page = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.mkdirSync(shotsDir, { recursive: true });
fs.rmSync(path.join(shotsDir, 'failure.png'), { force: true });
if (!fs.existsSync(exampleZip)) throw new Error(`缺少示例技能包：${exampleZip}，请先执行 npm run make:example`);

function section(label) {
  steps.push(label);
  console.log(`\n▶ ${label}`);
}

function attachPage(nextPage) {
  nextPage.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      consoleIssues.push(`[${message.type()}] ${message.text()}`);
    }
  });
  nextPage.on('pageerror', (error) => consoleIssues.push(`[pageerror] ${error.message}`));
}

async function launch() {
  app = await electron.launch({
    executablePath: packagedExecutable || electronPath,
    args: packagedExecutable ? [] : ['.'],
    cwd: root,
    env: {
      ...process.env,
      QIMU_USER_DATA: userData,
      QIMU_DOWNLOAD_DIR: downloadDir,
      QIMU_E2E: '1'
    },
    timeout: 30000
  });
  if (process.env.QIMU_E2E_DEBUG === '1') {
    app.process().stderr?.on('data', (chunk) => process.stderr.write(`[electron] ${chunk}`));
  }
  page = await app.firstWindow({ timeout: 30000 });
  attachPage(page);
  await page.waitForSelector('#sidebar .sidebar-nav');
}

async function shot(name, { settle = 350 } = {}) {
  if (settle) await page.waitForTimeout(settle);
  await page.screenshot({ path: path.join(shotsDir, name) });
  console.log(`  · 截图 ${name}`);
}

async function waitToastsClear() {
  await page.waitForFunction(() => document.querySelectorAll('#toast-root .toast').length === 0, null, { timeout: 10000 });
}

async function currentFrame() {
  const handle = await page.locator('#skill-frame').elementHandle();
  return handle.contentFrame();
}

async function openSkill(id, readySelector) {
  await page.locator(`.sidebar-modules [data-view="skill:${id}"]`).click();
  await page.waitForSelector(`#view-root[data-rendered-skill="${id}"] #skill-frame`, { timeout: 8000 });
  await page.waitForTimeout(350);
  const frame = await currentFrame();
  await frame.waitForSelector(readySelector, { timeout: 15000 });
  return frame;
}

async function reloadSkill(readySelector) {
  await page.locator('[data-action="reload-skill"]').click();
  await page.waitForTimeout(500);
  const frame = await currentFrame();
  await frame.waitForSelector(readySelector, { timeout: 15000 });
  return frame;
}

async function openCenter() {
  await page.locator('.sidebar-nav [data-view="center"]').click();
  await page.waitForSelector('#catalog-grid .skill-card', { timeout: 8000 });
}

async function readTimer(frame) {
  return {
    status: await frame.locator('#focus-root').getAttribute('data-status'),
    mode: await frame.locator('#focus-root').getAttribute('data-mode'),
    time: await frame.locator('#time-display').innerText(),
    start: await frame.locator('#start-label').innerText(),
    rounds: await frame.locator('#stat-rounds').innerText(),
    minutes: await frame.locator('#stat-minutes').innerText()
  };
}

/**
 * 在主进程里替换真实网络传输层，提供确定性的下载状态机。
 * 第 1 次开始 → 慢速下载（用于截图并取消）；第 2 次开始 → 快速校验并完成。
 * 其余服务方法（权限、IPC、桥接、事件通道）保持真实。
 */
async function installDownloadMock(skillId) {
  await app.evaluate(async (_electron, targetSkillId) => {
    const svc = globalThis.__qimuE2E.downloadService;
    // Each skill gets its own state machine. Methods already replaced for an
    // earlier skill are kept as the fallback, so every skill stays reachable.
    const original = {
      list: svc.list.bind(svc),
      start: svc.start.bind(svc),
      cancel: svc.cancel.bind(svc),
      reveal: svc.reveal.bind(svc),
      launch: svc.launch.bind(svc),
      openPage: svc.openPage.bind(svc)
    };
    const base = await original.list(targetSkillId);
    if (!base.tasks.length) throw new Error(`没有可模拟的下载项：${targetSkillId}`);
    const state = {
      skillId: targetSkillId,
      directory: base.directory,
      tasks: base.tasks.map((task) => ({ ...task })),
      calls: [],
      timers: new Set(),
      token: 0,
      runs: 0,
      runsToFinish: 2,
      verifyDelayMs: 900
    };
    const mocks = globalThis.__qimuDownloadMocks || (globalThis.__qimuDownloadMocks = {});
    mocks[targetSkillId] = state;
    const clone = (task) => ({ ...task });
    const find = (id) => state.tasks.find((task) => task.id === id);
    const clearTimers = () => {
      for (const handle of state.timers) clearTimeout(handle);
      state.timers.clear();
    };
    const schedule = (fn, delay) => {
      const handle = setTimeout(() => {
        state.timers.delete(handle);
        fn();
      }, delay);
      state.timers.add(handle);
    };
    const emit = () => {
      svc.emit('change', {
        skillId: targetSkillId,
        directory: state.directory,
        tasks: state.tasks.map(clone)
      });
    };
    svc.list = async (sid) => {
      if (sid !== targetSkillId) return original.list(sid);
      return { directory: state.directory, tasks: state.tasks.map(clone) };
    };
    svc.start = async (sid, id) => {
      if (sid !== targetSkillId) return original.start(sid, id);
      state.calls.push(`start:${id}`);
      const task = find(id);
      if (!task) throw new Error(`未找到下载项：${id}`);
      if (task.state === 'downloading' || task.state === 'verifying' || task.state === 'completed') return clone(task);
      clearTimers();
      state.runs += 1;
      const run = state.runs;
      const token = ++state.token;
      const finishing = run >= state.runsToFinish;
      const totalSteps = finishing ? 4 : 18;
      let step = 0;
      task.state = 'downloading';
      task.error = '';
      task.errorCode = '';
      task.downloaded = false;
      task.received = Math.floor(task.size * 0.06);
      task.percent = Math.floor((task.received / task.size) * 100);
      task.bytesPerSecond = finishing ? 4620000 : 860000;
      task.updatedAt = Date.now();
      emit();
      const advance = () => {
        if (state.token !== token || task.state !== 'downloading') return;
        step += 1;
        if (step >= totalSteps) {
          task.received = task.size;
          task.percent = 100;
          task.bytesPerSecond = 0;
          task.state = 'verifying';
          task.updatedAt = Date.now();
          emit();
          schedule(() => {
            if (state.token !== token || task.state !== 'verifying') return;
            task.state = 'completed';
            task.downloaded = true;
            task.filePath = state.directory + '/' + task.fileName;
            task.updatedAt = Date.now();
            emit();
          }, state.verifyDelayMs);
          return;
        }
        task.received = Math.floor(task.size * (step / totalSteps));
        task.percent = Math.floor((task.received / task.size) * 100);
        task.bytesPerSecond = finishing ? 4880000 + step * 190000 : 880000 + step * 27000;
        task.updatedAt = Date.now();
        emit();
        schedule(advance, finishing ? 260 : 220);
      };
      schedule(advance, 180);
      return clone(task);
    };
    svc.cancel = async (sid, id) => {
      if (sid !== targetSkillId) return original.cancel(sid, id);
      state.calls.push(`cancel:${id}`);
      const task = find(id);
      if (!task) throw new Error(`未找到下载项：${id}`);
      clearTimers();
      state.token += 1;
      if (task.state === 'downloading' || task.state === 'verifying') {
        task.state = 'cancelled';
        task.bytesPerSecond = 0;
        task.error = '';
        task.errorCode = '';
        task.downloaded = false;
        task.updatedAt = Date.now();
        emit();
      }
      return clone(task);
    };
    svc.reveal = async (sid, id) => {
      if (sid !== targetSkillId) return original.reveal(sid, id);
      state.calls.push(`reveal:${id}`);
      return { ok: true };
    };
    svc.launch = async (sid, id) => {
      if (sid !== targetSkillId) return original.launch(sid, id);
      state.calls.push(`launch:${id}`);
      return { ok: true };
    };
    svc.openPage = async (sid, id) => {
      if (sid !== targetSkillId) return original.openPage(sid, id);
      state.calls.push(`openPage:${id}`);
      return { ok: true };
    };
  }, skillId);
}

try {
  await launch();

  /* ------------------------------ 1. 首页与技能中心 ------------------------------ */
  section('01 首页与四个内置技能');
  await page.waitForSelector('.hero-title');
  const initial = await page.evaluate(() => window.qimu.bootstrap());
  assert.equal(initial.app.version, '1.1.0');
  assert.equal(initial.skills.length, 4);
  assert.ok(initial.skills.every((skill) => skill.installed === false && skill.enabled === false));
  assert.deepEqual(initial.skills.map((skill) => skill.id).sort(), ['chinese-chess', 'java-studio', 'junqi-flip', 'python-studio']);
  assert.ok(initial.skills.every((skill) => skill.author.startsWith('栖木')), '四个内置技能应来自栖木技能库');
  const javaSkill = initial.skills.find((skill) => skill.id === 'java-studio');
  const pythonSkill = initial.skills.find((skill) => skill.id === 'python-studio');
  assert.deepEqual(javaSkill.permissions, ['download:file']);
  assert.deepEqual(pythonSkill.permissions, ['download:file']);
  assert.equal(javaSkill.downloads.length, 2);
  assert.equal(pythonSkill.downloads.length, 2);
  assert.equal(typeof initial.runtimes, 'object');
  const sidebarText = await page.locator('#sidebar').innerText();
  assert.doesNotMatch(sidebarText, /本地优先/, '已按要求移除侧栏的“本地优先”小卡片');
  assert.match(await page.locator('#view-root').innerText(), /4\s*个官方安装包/);
  await shot('01-home.png', { settle: 700 });

  await openCenter();
  assert.equal(await page.locator('#catalog-grid .skill-card').count(), 4);
  assert.match(await page.locator('#catalog-grid').innerText(), /只负责下载|获取官方/);
  await shot('02-catalog.png', { settle: 500 });

  section('02 一键安装四个内置技能并导入外部 ZIP 技能包');
  for (const id of ['java-studio', 'python-studio', 'chinese-chess', 'junqi-flip']) {
    await page.locator(`#catalog-grid [data-action="install-skill"][data-id="${id}"]`).click();
    await page.waitForSelector(`.sidebar-modules [data-view="skill:${id}"]`, { timeout: 10000 });
    console.log(`  · 已安装 ${id}`);
  }
  assert.equal(await page.locator('.sidebar-modules [data-view^="skill:"]').count(), 4);

  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, exampleZip);
  await page.locator('#view-root [data-action="import-skill"]').first().click();
  await page.waitForSelector('.sidebar-modules [data-view="skill:qimu-focus-timer"]', { timeout: 12000 });
  assert.match(await page.locator('#toast-root').innerText(), /片刻 · 专注计时.*已导入/);
  assert.equal(await page.locator('#catalog-grid .skill-card:has-text("片刻 · 专注计时")').count(), 1);
  assert.equal(await page.locator('.sidebar-modules [data-view^="skill:"]').count(), 5);
  let state = await page.locator('#view-root').innerText();
  assert.match(state, /已安装\s*5/);
  await waitToastsClear();
  await shot('03-catalog-installed.png', { settle: 400 });

  section('03 技能详情抽屉：说明改为下载助手，权限与本地环境提示正确');
  await page.locator('#catalog-grid [data-action="skill-detail"][data-id="java-studio"]').click();
  await page.waitForSelector('#drawer-root .drawer');
  await page.waitForTimeout(400);
  const drawerText = await page.locator('#drawer-root .drawer').innerText();
  assert.match(drawerText, /Java 工坊/);
  assert.match(drawerText, /只负责下载 Java 安装包/);
  assert.match(drawerText, /Eclipse Adoptium/);
  assert.match(drawerText, /下载安装包到本机/);
  assert.match(drawerText, /本机环境（可选）/);
  assert.match(drawerText, /不自动运行|不会自动运行/);
  assert.match(drawerText, /v1\.1\.0/);
  assert.doesNotMatch(drawerText, /代码执行|code:run|编辑器/);
  await shot('04-skill-detail.png', { settle: 100 });
  await page.locator('#drawer-root .drawer [data-action="close-drawer"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#drawer-root .drawer').length === 0, null, { timeout: 5000 });

  /* ------------------------------ 2. Python 下载助手 ------------------------------ */
  section('04 Python 工坊：选择安装包、下载、取消、重试、校验与完成');
  await installDownloadMock('python-studio');
  await installDownloadMock('java-studio');
  let py = await openSkill('python-studio', '#download-app[data-ready="true"]');
  assert.equal(await py.locator('#download-panel').getAttribute('data-state'), 'idle');
  assert.match(await py.locator('#selected-name').innerText(), /Python 3\.15\.3/);
  assert.match(await py.locator('#selected-meta').innerText(), /python-3\.15\.3-amd64\.exe/);
  assert.equal(await py.locator('#fact-publisher').innerText(), 'Python Software Foundation');
  assert.equal(await py.locator('#fact-license').innerText(), 'PSF License');
  assert.equal(await py.locator('#fact-sha').innerText(), pythonSkill.downloads[0].sha256);
  assert.match(await py.locator('#fact-directory').innerText(), /qimu-e2e-downloads-/);
  assert.equal(await py.locator('#primary-label').innerText(), '下载安装包');
  await py.waitForFunction(() => {
    const el = document.querySelector('#env-result');
    return el && !el.classList.contains('is-loading');
  }, null, { timeout: 15000 });
  assert.match(await py.locator('#env-result').innerText(), /Python/);
  console.log('  · 本机环境检测：', (await py.locator('#env-result').innerText()).replace(/\s+/g, ' ').trim());

  await py.locator('[data-download-id="python-314"]').click();
  assert.equal(await py.locator('[data-download-id="python-314"]').getAttribute('aria-checked'), 'true');
  assert.match(await py.locator('#selected-name').innerText(), /Python 3\.14\.11/);
  assert.match(await py.locator('#selected-meta').innerText(), /python-3\.14\.11-amd64\.exe/);
  assert.equal(await py.locator('#fact-sha').innerText(), pythonSkill.downloads[1].sha256);
  await shot('05-python-choose.png', { settle: 200 });

  await py.locator('#btn-primary').click();
  await py.waitForSelector('#download-panel[data-state="downloading"]', { timeout: 6000 });
  await py.waitForFunction(() => parseInt(document.querySelector('#progress-percent').textContent, 10) >= 12, null, { timeout: 6000 });
  assert.equal(await py.locator('#primary-label').innerText(), '正在下载');
  assert.equal(await py.locator('#secondary-label').innerText(), '取消下载');
  assert.equal(await py.locator('#status-text').innerText(), '下载中');
  assert.match(await py.locator('#progress-bytes').innerText(), /[\d.]+\s*MB\s*\/\s*[\d.]+\s*MB/);
  assert.match(await py.locator('#notice-text').innerText(), /官方地址/);
  await shot('06-python-downloading.png', { settle: 100 });

  await py.locator('#btn-secondary').click();
  await py.waitForSelector('#download-panel[data-state="cancelled"]', { timeout: 5000 });
  assert.equal(await py.locator('#primary-label').innerText(), '重新下载');
  assert.equal(await py.locator('#status-text').innerText(), '已取消');
  assert.equal(await py.locator('#btn-secondary').isVisible(), false);
  assert.match(await py.locator('#notice-text').innerText(), /下载已取消/);
  assert.match(await py.locator('[data-download-id="python-314"]').innerText(), /已取消/);
  await shot('07-python-cancelled.png', { settle: 100 });

  await py.locator('#btn-primary').click();
  await py.waitForSelector('#download-panel[data-state="verifying"]', { timeout: 6000 });
  assert.equal(await py.locator('#status-text').innerText(), '校验中');
  assert.match(await py.locator('#progress-label').innerText(), /SHA-256/);
  await shot('08-python-verifying.png', { settle: 80 });

  await py.waitForSelector('#download-panel[data-state="completed"]', { timeout: 6000 });
  assert.equal(await py.locator('#status-text').innerText(), '已校验');
  assert.equal(await py.locator('#progress-percent').innerText(), '100%');
  assert.equal(await py.locator('#primary-label').innerText(), '打开安装包');
  assert.equal(await py.locator('#secondary-label').innerText(), '定位文件');
  assert.equal(await py.locator('#btn-secondary').isVisible(), true);
  assert.match(await py.locator('#notice-text').innerText(), /SHA-256 均已校验/);
  assert.match(await py.locator('[data-download-id="python-314"]').innerText(), /已下载/);
  await shot('09-python-completed.png', { settle: 100 });

  await py.locator('#btn-secondary').click();
  await py.waitForFunction(() => /已在文件夹中定位到安装包/.test(document.querySelector('#notice-text')?.textContent || ''), null, { timeout: 4000 });
  await py.locator('#btn-primary').click();
  await py.waitForFunction(() => /安装程序已交给系统打开/.test(document.querySelector('#notice-text')?.textContent || ''), null, { timeout: 4000 });
  await py.locator('#btn-source').click();
  await py.waitForFunction(() => /官方发布页/.test(document.querySelector('#notice-text')?.textContent || ''), null, { timeout: 4000 });
  await py.locator('#btn-refresh').click();
  await py.waitForFunction(() => {
    const el = document.querySelector('#env-result');
    return el && !el.classList.contains('is-loading') && !document.querySelector('#btn-refresh')?.disabled;
  }, null, { timeout: 15000 });
  const pythonCalls = await app.evaluate(() => globalThis.__qimuDownloadMocks['python-studio'].calls);
  assert.deepEqual(pythonCalls, [
    'start:python-314', 'cancel:python-314', 'start:python-314',
    'reveal:python-314', 'launch:python-314', 'openPage:python-314'
  ]);
  console.log('  · Python 下载交互链：', pythonCalls.join(' → '));

  /* ------------------------------ 3. Java 下载助手 ------------------------------ */
  section('05 Java 工坊：两个官方版本、鼠标交互与完整性校验');
  let java = await openSkill('java-studio', '#download-app[data-ready="true"]');
  assert.equal(await java.locator('#download-panel').getAttribute('data-state'), 'idle');
  assert.match(await java.locator('#selected-name').innerText(), /Eclipse Temurin JDK 25/);
  assert.match(await java.locator('#selected-meta').innerText(), /OpenJDK25U-jdk_x64_windows_hotspot_25\.0\.5\.1_2\.msi/);
  assert.equal(await java.locator('#fact-publisher').innerText(), 'Eclipse Adoptium');
  assert.equal(await java.locator('#fact-license').innerText(), 'GPLv2 + Classpath Exception');
  assert.equal(await java.locator('#fact-sha').innerText(), javaSkill.downloads[0].sha256);
  await java.waitForFunction(() => {
    const el = document.querySelector('#env-result');
    return el && !el.classList.contains('is-loading');
  }, null, { timeout: 15000 });
  assert.match(await java.locator('#env-result').innerText(), /JDK/);
  console.log('  · 本机环境检测：', (await java.locator('#env-result').innerText()).replace(/\s+/g, ' ').trim());

  await java.locator('[data-download-id="temurin-21"]').click();
  assert.match(await java.locator('#selected-name').innerText(), /Eclipse Temurin JDK 21/);
  assert.match(await java.locator('#selected-meta').innerText(), /OpenJDK21U-jdk_x64_windows_hotspot_21\.0\.13\.1_2\.msi/);
  assert.equal(await java.locator('#fact-version').innerText(), '21.0.13.1+2');
  assert.equal(await java.locator('#fact-sha').innerText(), javaSkill.downloads[1].sha256);
  await shot('10-java-choose.png', { settle: 300 });

  await java.locator('#btn-primary').click();
  await java.waitForSelector('#download-panel[data-state="downloading"]', { timeout: 6000 });
  await java.waitForFunction(() => parseInt(document.querySelector('#progress-percent').textContent, 10) >= 12, null, { timeout: 6000 });
  await shot('11-java-downloading.png', { settle: 100 });
  await java.locator('#btn-secondary').click();
  await java.waitForSelector('#download-panel[data-state="cancelled"]', { timeout: 5000 });
  await java.locator('#btn-primary').click();
  await java.waitForSelector('#download-panel[data-state="completed"]', { timeout: 6000 });
  assert.equal(await java.locator('#progress-percent').innerText(), '100%');
  assert.equal(await java.locator('#primary-label').innerText(), '打开安装包');
  assert.equal(await java.locator('#fact-version').innerText(), '21.0.13.1+2');
  assert.match(await java.locator('#notice-text').innerText(), /SHA-256 均已校验/);
  await shot('12-java-completed.png', { settle: 100 });
  await java.locator('#btn-primary').click();
  await java.waitForFunction(() => /安装程序已交给系统打开/.test(document.querySelector('#notice-text')?.textContent || ''), null, { timeout: 4000 });
  const javaCalls = await app.evaluate(() => globalThis.__qimuDownloadMocks['java-studio'].calls);
  assert.deepEqual(javaCalls, ['start:temurin-21', 'cancel:temurin-21', 'start:temurin-21', 'launch:temurin-21']);
  console.log('  · Java 下载交互链：', javaCalls.join(' → '));

  /* ------------------------------ 4. 第三方技能兼容性 ------------------------------ */
  section('06 导入的专注计时技能仍可独立运行');
  const timer = await openSkill('qimu-focus-timer', '#focus-root[data-ready="true"]');
  let clock = await readTimer(timer);
  assert.equal(clock.status, 'idle');
  assert.equal(clock.time, '25:00');
  await timer.locator('#start-btn').click();
  await page.waitForTimeout(1350);
  clock = await readTimer(timer);
  assert.equal(clock.status, 'running');
  assert.notEqual(clock.time, '25:00');
  await shot('13-focus-timer.png', { settle: 100 });
  await timer.locator('#start-btn').click();
  await page.waitForTimeout(250);
  const paused = await readTimer(timer);
  assert.equal(paused.status, 'paused');
  await page.waitForTimeout(850);
  assert.equal((await readTimer(timer)).time, paused.time, '暂停期间不应继续计时');
  await timer.locator('#reset-btn').click();
  await page.waitForTimeout(350);
  const reset = await readTimer(timer);
  assert.equal(reset.status, 'idle');
  assert.equal(reset.time, '25:00');
  console.log('  · 专注计时：启动、暂停冻结、重置均正常');

  /* ------------------------------ 5. 使用记录与偏好设置 ------------------------------ */
  section('07 使用记录与偏好设置');
  await page.locator('.sidebar-nav [data-view="activity"]').click();
  await page.waitForFunction(() => /Java 工坊/.test(document.querySelector('#view-root')?.innerText || ''), null, { timeout: 5000 });
  await page.waitForTimeout(300);
  const activityText = await page.locator('#view-root').innerText();
  assert.match(activityText, /Java 工坊/);
  assert.match(activityText, /Python 工坊/);
  assert.match(activityText, /片刻 · 专注计时/);
  assert.match(activityText, /技能包已导入/);
  await shot('14-activity.png', { settle: 250 });

  await page.locator('.sidebar-nav [data-view="settings"]').click();
  await page.waitForSelector('[data-setting="confirmUninstall"]', { timeout: 5000 });
  await page.waitForTimeout(400);
  const settingsText = await page.locator('#view-root').innerText();
  assert.match(settingsText, /本机环境/);
  assert.match(settingsText, /Java 开发环境/);
  assert.match(settingsText, /Python 运行环境/);
  assert.match(settingsText, /Java 工坊获取安装包/);
  assert.match(settingsText, /不会静默安装，也不会替你运行代码/);
  assert.doesNotMatch(settingsText, /本地优先/);
  assert.doesNotMatch(await page.locator('#sidebar').innerText(), /本地优先/);
  await shot('15-settings.png', { settle: 200 });

  const confirmToggle = page.locator('[data-setting="confirmUninstall"]');
  const confirmRow = page.locator('label.toggle-row:has([data-setting="confirmUninstall"])');
  assert.equal(await confirmToggle.isChecked(), true);
  await confirmRow.click();
  await page.waitForTimeout(320);
  assert.equal(await confirmToggle.isChecked(), false);
  await confirmRow.click();
  await page.waitForTimeout(320);
  assert.equal(await confirmToggle.isChecked(), true);
  await page.locator('[data-action="refresh-runtimes"]').click();
  await page.waitForTimeout(1000);
  assert.match(await page.locator('#view-root').innerText(), /Java 开发环境/);
  await page.locator('[data-action="show-package-guide"]').click();
  await page.waitForSelector('#modal-root .modal--guide');
  const guideText = await page.locator('#modal-root .modal--guide').innerText();
  assert.match(guideText, /一个技能包，是一份 ZIP 文件/);
  assert.match(guideText, /download:file/);
  assert.doesNotMatch(guideText, /code:run/);
  await waitToastsClear();
  await shot('16-package-guide.png', { settle: 300 });
  await page.locator('#modal-root [data-guide-close]').last().click();
  await page.waitForFunction(() => !document.querySelector('#modal-root .modal--guide'), null, { timeout: 5000 });

  /* ------------------------------ 6. 详情抽屉：停用 / 启用 / 卸载 ------------------------------ */
  section('08 详情抽屉：停用、重新启用、卸载前确认与卸载');
  await openCenter();
  await waitToastsClear();
  await page.locator('#catalog-grid [data-action="skill-detail"][data-id="junqi-flip"]').click();
  await page.waitForSelector('#drawer-root .drawer');
  await page.waitForTimeout(350);
  await page.locator('#drawer-root .drawer [data-action="disable-skill"]').click();
  await page.waitForFunction(() => !document.querySelector('.sidebar-modules [data-view="skill:junqi-flip"]'), null, { timeout: 10000 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#drawer-root .drawer [data-action="enable-skill"]').count(), 1);
  assert.equal(await page.locator('.sidebar-modules [data-view^="skill:"]').count(), 4);
  await page.locator('#drawer-root .drawer [data-action="enable-skill"]').click();
  await page.waitForSelector('.sidebar-modules [data-view="skill:junqi-flip"]', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.locator('#drawer-root .drawer [data-action="uninstall-skill"]').click();
  await page.waitForSelector('#modal-root [data-confirm-ok]', { timeout: 5000 });
  const confirmText = await page.locator('#modal-root .modal').innerText();
  assert.match(confirmText, /军棋/);
  assert.match(confirmText, /卸载/);
  await page.locator('#modal-root [data-confirm-cancel]').click();
  await page.waitForFunction(() => !document.querySelector('#modal-root [data-confirm-ok]'), null, { timeout: 5000 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator('.sidebar-modules [data-view="skill:junqi-flip"]').count(), 1, '取消卸载后技能应保留');
  await page.locator('#drawer-root .drawer [data-action="uninstall-skill"]').click();
  await page.waitForSelector('#modal-root [data-confirm-ok]', { timeout: 5000 });
  await page.locator('#modal-root [data-confirm-ok]').click();
  await page.waitForSelector('#catalog-grid [data-action="install-skill"][data-id="junqi-flip"]', { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('.sidebar-modules [data-view="skill:junqi-flip"]'), null, { timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('#drawer-root .drawer'), null, { timeout: 5000 });
  assert.equal(await page.locator('#drawer-root .drawer').count(), 0);
  assert.equal(await page.locator('.sidebar-modules [data-view^="skill:"]').count(), 4);
  console.log('  · 停用 / 启用 / 取消卸载 / 确认卸载全部通过');

  /* ------------------------------ 7. 重启持久化与真实服务 ────────────────────────────── */
  section('09 关闭并重启：安装状态、偏好设置保留，真实下载服务恢复就绪');
  await openCenter();
  await page.waitForTimeout(650);
  await app.close();
  app = null;
  page = null;
  await sleep(700);
  await launch();
  await page.waitForSelector('.sidebar-modules [data-view="skill:java-studio"]', { timeout: 12000 });
  await page.waitForSelector('#catalog-grid .skill-card', { timeout: 8000 });
  assert.equal(await page.locator('.sidebar-modules [data-view^="skill:"]').count(), 4);
  assert.equal(await page.locator('.sidebar-modules [data-view="skill:junqi-flip"]').count(), 0);
  for (const id of ['java-studio', 'python-studio', 'chinese-chess', 'qimu-focus-timer']) {
    assert.equal(await page.locator(`.sidebar-modules [data-view="skill:${id}"]`).count(), 1, `重启后 ${id} 应仍已安装`);
  }
  assert.match(await page.locator('#view-root').innerText(), /技能中心/);
  assert.match(await page.locator('#view-root').innerText(), /已安装\s*4/);
  assert.match(await page.locator('#sidebar').innerText(), /v1\.1\.0/);
  assert.doesNotMatch(await page.locator('#sidebar').innerText(), /本地优先/);
  await shot('17-relaunch.png', { settle: 500 });

  const afterRestart = await page.evaluate(() => window.qimu.bootstrap());
  assert.equal(afterRestart.settings.confirmUninstall, true);
  assert.equal(afterRestart.activities.some((entry) => entry.type === 'uninstall' && entry.skillId === 'junqi-flip'), true);
  assert.equal(afterRestart.activities.some((entry) => entry.type === 'import' && entry.skillId === 'qimu-focus-timer'), true);
  assert.equal(fs.existsSync(path.join(userData, 'registry.json')), true);
  assert.equal(fs.existsSync(path.join(userData, 'settings.json')), true);

  // 重启后测试替身随进程消失；真实 DownloadService 应返回数据目录与两项待下载任务。
  const realList = await page.evaluate(() => window.qimu.listDownloads('python-studio'));
  assert.equal(realList.directory, downloadDir);
  assert.equal(realList.tasks.length, 2);
  assert.ok(realList.tasks.every((task) => task.state === 'idle' && task.downloaded === false));
  py = await openSkill('python-studio', '#download-app[data-ready="true"]');
  assert.equal(await py.locator('#download-panel').getAttribute('data-state'), 'idle');
  assert.equal(await py.locator('#primary-label').innerText(), '下载安装包');
  assert.match(await py.locator('#selected-meta').innerText(), /python-3\.15\.3-amd64\.exe/);
  console.log('  · 重启后保留 4 个已启用技能、偏好与记录；真实下载服务返回就绪状态');

  assert.deepEqual(consoleIssues, [], '运行过程中不应出现未预期的控制台警告或错误');
  console.log(`\n✅ 端到端验收通过：${steps.length} 个阶段，${steps.slice().join(' / ')}`);
  console.log(`   截图目录：${path.relative(root, shotsDir)}`);
  console.log(`   测试数据：${userData}`);
} catch (error) {
  console.error('\n❌ 端到端验收失败：', error?.stack || error);
  if (app) {
    const states = await app.evaluate(() => globalThis.__qimuDownloadMocks || null).catch(() => null);
    if (states) console.error('下载测试替身状态：', JSON.stringify(states, (key, value) => (key === 'timers' ? undefined : value)));
  }
  if (page) {
    const failShot = path.join(shotsDir, 'failure.png');
    await page.screenshot({ path: failShot }).catch(() => {});
    console.error('失败截图：', failShot);
    console.error('页面文字片段：', (await page.locator('#view-root').innerText().catch(() => '')).slice(0, 1500));
  }
  if (consoleIssues.length) console.error('控制台问题：\n' + consoleIssues.join('\n'));
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  if (!process.exitCode) {
    await sleep(350);
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    fs.rmSync(downloadDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  } else {
    console.error('供排查的临时用户数据：', userData);
    console.error('供排查的临时下载目录：', downloadDir);
  }
}
