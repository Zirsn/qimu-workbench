/*
 * 栖木技能桥 · 在技能页面中加载。
 * 技能运行在 qimu-skill://<skill-id>/ 的独立沙箱里，只能通过 postMessage 请求工作台
 * 提供存储、日志、本机环境检测与安装包下载等能力。此文件不依赖任何外部资源。
 */
(function () {
  'use strict';

  var locationRef = window.location;
  var skillId = locationRef.hostname;
  var parentWindow = window.parent;
  var pending = new Map();
  var seq = 0;
  var memoryStore = new Map();
  var eventListeners = new Map();

  function emit(eventName, data) {
    var listeners = eventListeners.get(eventName);
    if (!listeners) return;
    var snapshot = Array.from(listeners);
    snapshot.forEach(function (handler) {
      try { handler(data); } catch (error) { console.error('[QimuSkill] 事件处理器出错：', error); }
    });
  }

  function on(eventName, handler) {
    if (typeof handler !== 'function') throw new TypeError('事件处理器必须是函数。');
    if (!eventListeners.has(eventName)) eventListeners.set(eventName, new Set());
    var listeners = eventListeners.get(eventName);
    listeners.add(handler);
    return function off() { listeners.delete(handler); };
  }

  function call(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var id = skillId + ':' + Date.now().toString(36) + ':' + (++seq);
      var timer = window.setTimeout(function () {
        if (!pending.has(id)) return;
        pending.delete(id);
        var timeoutError = new Error('工作台没有响应，请稍后再试一次。');
        timeoutError.code = 'TIMEOUT';
        reject(timeoutError);
      }, timeoutMs || 12000);
      pending.set(id, { resolve: resolve, reject: reject, timer: timer });
      try {
        parentWindow.postMessage({
          source: 'qimu-skill',
          skillId: skillId,
          id: id,
          method: method,
          params: params || {}
        }, '*');
      } catch (error) {
        window.clearTimeout(timer);
        pending.delete(id);
        reject(new Error('无法连接到栖木工作台。'));
      }
    });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow) return;
    var message = event.data;
    if (!message || typeof message !== 'object' || message.source !== 'qimu-host') return;
    if (message.type === 'event') {
      if (typeof message.event === 'string') emit(message.event, message.data);
      return;
    }
    var item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    window.clearTimeout(item.timer);
    if (message.ok) {
      item.resolve(message.result);
    } else {
      var error = new Error((message.error && message.error.message) || '操作没有完成。');
      error.code = (message.error && message.error.code) || 'SKILL_REQUEST_FAILED';
      item.reject(error);
    }
  });

  var sdk = {
    skillId: skillId,
    ready: call('ready', {}, 12000).catch(function (error) {
      return { appVersion: '', skillId: skillId, error: error.message };
    }),
    storage: {
      get: async function (key, fallback) {
        try {
          var value = await call('storage.get', { key: String(key), fallback: fallback === undefined ? null : fallback });
          memoryStore.set(String(key), value);
          return value;
        } catch (error) {
          if (memoryStore.has(String(key))) return memoryStore.get(String(key));
          return fallback === undefined ? null : fallback;
        }
      },
      set: async function (key, value) {
        memoryStore.set(String(key), value);
        try {
          await call('storage.set', { key: String(key), value: value });
          return true;
        } catch (error) {
          console.warn('[QimuSkill] 本次改动只保留在当前会话：', error.message);
          return false;
        }
      }
    },
    log: async function (text) {
      try {
        await call('log', { text: String(text) });
        return true;
      } catch (error) {
        return false;
      }
    },
    environment: {
      detect: function () {
        return call('runtime.list', {}, 15000);
      }
    },
    downloads: {
      list: function () {
        return call('downloads.list', {}, 12000);
      },
      start: function (downloadId) {
        return call('downloads.start', { downloadId: String(downloadId) }, 15000);
      },
      cancel: function (downloadId) {
        return call('downloads.cancel', { downloadId: String(downloadId) }, 15000);
      },
      reveal: function (downloadId) {
        return call('downloads.reveal', { downloadId: String(downloadId) }, 12000);
      },
      launch: function (downloadId) {
        return call('downloads.launch', { downloadId: String(downloadId) }, 30000);
      },
      openPage: function (downloadId) {
        return call('downloads.open-page', { downloadId: String(downloadId) }, 12000);
      },
      onChanged: function (handler) {
        return on('downloads', handler);
      }
    }
  };

  Object.defineProperty(window, 'QimuSkill', { value: Object.freeze(sdk), writable: false, configurable: false });
})();
