'use strict';

const { AppError } = require('./skill-service');
const { detectRuntimes, normalizeJavaHome } = require('./runtime-service');

function registerIpc({ ipcMain, dialog, shell, skillService, downloadService, broadcastCatalog, getWindow, appVersion }) {
  const handle = (channel, task) => {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        const senderUrl = event.senderFrame?.url || '';
        if (!senderUrl.startsWith('qimu-app://app/')) {
          throw new AppError('FORBIDDEN', '不允许从此页面调用工作台接口。');
        }
        const data = await task(payload ?? {});
        return { ok: true, data };
      } catch (error) {
        if (error instanceof AppError) {
          return { ok: false, error: { code: error.code, message: error.message } };
        }
        console.error(`[ipc] ${channel} 执行失败：`, error);
        return {
          ok: false,
          error: { code: 'INTERNAL', message: '操作没有完成，请稍后重试。' }
        };
      }
    });
  };

  handle('app:bootstrap', async () => {
    const boot = await skillService.getBootstrap();
    const runtimes = await detectRuntimes(boot.settings);
    return {
      ...boot,
      runtimes,
      app: {
        name: '栖木',
        version: appVersion,
        dataDir: boot.dataDir
      }
    };
  });

  handle('runtimes:refresh', async () => {
    return detectRuntimes(await skillService.getSettings());
  });

  handle('skills:install', async ({ id }) => {
    if (typeof id !== 'string') throw new AppError('INVALID_REQUEST', '缺少技能 ID。');
    await downloadService?.cancelSkill(id);
    return skillService.installFromCatalog(id);
  });

  handle('skills:refresh-catalog', async () => {
    try {
      const boot = await skillService.refreshCatalog();
      await broadcastCatalog?.();
      return boot;
    } catch (error) {
      await broadcastCatalog?.();
      throw error;
    }
  });

  handle('skills:uninstall', async ({ id }) => {
    if (typeof id !== 'string') throw new AppError('INVALID_REQUEST', '缺少技能 ID。');
    await downloadService?.cancelSkill(id);
    return skillService.uninstallSkill(id);
  });

  handle('skills:set-enabled', async ({ id, enabled }) => {
    if (typeof id !== 'string' || typeof enabled !== 'boolean') {
      throw new AppError('INVALID_REQUEST', '技能状态参数不正确。');
    }
    if (!enabled) await downloadService?.cancelSkill(id);
    return skillService.setSkillEnabled(id, enabled);
  });

  handle('skills:import', async () => {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win, {
      title: '导入技能包',
      buttonLabel: '导入',
      properties: ['openFile'],
      filters: [
        { name: '栖木技能包 (*.zip, *.qimuskill)', extensions: ['zip', 'qimuskill'] }
      ]
    });
    if (result.canceled || !result.filePaths?.length) {
      return { cancelled: true };
    }
    const imported = await skillService.importSkillFromZip(result.filePaths[0]);
    return { cancelled: false, ...imported };
  });

  handle('app:open-data-dir', async () => {
    const error = await shell.openPath(skillService.userDataDir);
    if (error) throw new AppError('OPEN_FAILED', '无法打开数据目录。');
    return true;
  });

  handle('settings:get', async () => skillService.getSettings());

  handle('settings:update', async (patch) => {
    return skillService.updateSettings(patch);
  });

  handle('settings:choose-runtime-path', async ({ runtime }) => {
    if (!['java', 'python'].includes(runtime)) {
      throw new AppError('INVALID_REQUEST', '不支持的运行环境类型。');
    }
    const win = getWindow();
    const options = runtime === 'java'
      ? {
          title: '选择 JDK 根目录',
          buttonLabel: '使用此目录',
          properties: ['openDirectory']
        }
      : {
          title: '选择 Python 解释器',
          buttonLabel: '使用此程序',
          properties: ['openFile'],
          filters: process.platform === 'win32'
            ? [{ name: 'Python 解释器 (python.exe)', extensions: ['exe'] }]
            : [{ name: '所有文件', extensions: ['*'] }]
        };
    const result = await dialog.showOpenDialog(win, options);
    const currentSettings = await skillService.getSettings();
    if (result.canceled || !result.filePaths?.length) {
      return {
        cancelled: true,
        settings: currentSettings,
        runtimes: await detectRuntimes(currentSettings)
      };
    }
    const selected = result.filePaths[0];
    const value = runtime === 'java' ? normalizeJavaHome(selected) : selected;
    const nextSettings = await skillService.updateSettings({
      runtimePaths: { [runtime === 'java' ? 'javaHome' : 'python']: value }
    });
    let runtimes;
    try {
      runtimes = await detectRuntimes(nextSettings);
    } catch (error) {
      console.error('[runtimes] 检测失败：', error);
      runtimes = {
        java: { id: 'java', available: false, hint: '运行环境检测失败，请重试。' },
        python: { id: 'python', available: false, hint: '运行环境检测失败，请重试。' }
      };
    }
    return { cancelled: false, settings: nextSettings, runtimes };
  });

  handle('skill:storage-get', async ({ skillId, key, fallback = null }) => {
    if (typeof skillId !== 'string' || typeof key !== 'string') {
      throw new AppError('INVALID_REQUEST', '存储参数不正确。');
    }
    return skillService.storageGet(skillId, key, fallback);
  });

  handle('skill:storage-set', async ({ skillId, key, value }) => {
    if (typeof skillId !== 'string' || typeof key !== 'string') {
      throw new AppError('INVALID_REQUEST', '存储参数不正确。');
    }
    return skillService.storageSet(skillId, key, value);
  });

  handle('skill:log-activity', async ({ skillId, text }) => {
    if (typeof skillId !== 'string' || typeof text !== 'string') {
      throw new AppError('INVALID_REQUEST', '动态参数不正确。');
    }
    return skillService.logActivityFromSkill(skillId, text);
  });

  const requireDownloadService = () => {
    if (!downloadService) throw new AppError('DOWNLOAD_UNAVAILABLE', '下载服务当前不可用。');
    return downloadService;
  };

  handle('downloads:list', async ({ skillId }) => {
    return requireDownloadService().list(skillId);
  });

  handle('downloads:start', async ({ skillId, downloadId }) => {
    return requireDownloadService().start(skillId, downloadId);
  });

  handle('downloads:cancel', async ({ skillId, downloadId }) => {
    return requireDownloadService().cancel(skillId, downloadId);
  });

  handle('downloads:reveal', async ({ skillId, downloadId }) => {
    return requireDownloadService().reveal(skillId, downloadId);
  });

  handle('downloads:launch', async ({ skillId, downloadId }) => {
    return requireDownloadService().launch(skillId, downloadId);
  });

  handle('downloads:open-page', async ({ skillId, downloadId }) => {
    return requireDownloadService().openPage(skillId, downloadId);
  });
}

module.exports = { registerIpc };
