(function () {
  'use strict';

  var sdk = window.QimuSkill;
  var isPython = document.body.getAttribute('data-theme') === 'python';
  var theme = isPython
    ? { envKey: 'python', envLabel: 'Python', missingTitle: '本机暂未检测到 Python' }
    : { envKey: 'java', envLabel: 'JDK', missingTitle: '本机暂未检测到 JDK' };

  var els = {
    page: document.getElementById('download-app'),
    versions: document.getElementById('versions'),
    panel: document.getElementById('download-panel'),
    name: document.getElementById('selected-name'),
    meta: document.getElementById('selected-meta'),
    statusText: document.getElementById('status-text'),
    progressLabel: document.getElementById('progress-label'),
    progressPercent: document.getElementById('progress-percent'),
    track: document.getElementById('progress-track'),
    fill: document.getElementById('progress-fill'),
    progressBytes: document.getElementById('progress-bytes'),
    progressSpeed: document.getElementById('progress-speed'),
    primary: document.getElementById('btn-primary'),
    primaryLabel: document.getElementById('primary-label'),
    primaryIcon: document.getElementById('primary-icon'),
    secondary: document.getElementById('btn-secondary'),
    secondaryLabel: document.getElementById('secondary-label'),
    secondaryIcon: document.getElementById('secondary-icon'),
    notice: document.getElementById('notice'),
    noticeText: document.getElementById('notice-text'),
    noticeIcon: document.getElementById('notice-icon'),
    envResult: document.getElementById('env-result'),
    refresh: document.getElementById('btn-refresh'),
    factPublisher: document.getElementById('fact-publisher'),
    factVersion: document.getElementById('fact-version'),
    factSize: document.getElementById('fact-size'),
    factLicense: document.getElementById('fact-license'),
    factSha: document.getElementById('fact-sha'),
    factDirectory: document.getElementById('fact-directory'),
    source: document.getElementById('btn-source')
  };

  var state = {
    ready: false,
    fatal: '',
    tasks: [],
    directory: '',
    selectedId: '',
    pending: '',
    actionError: '',
    info: '',
    env: null,
    envLoaded: false,
    envError: '',
    refreshing: false
  };

  var STATUS_LABELS = {
    idle: '待下载',
    downloading: '下载中',
    verifying: '校验中',
    completed: '已校验',
    failed: '未完成',
    cancelled: '已取消'
  };

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes, digits) {
    var n = Number(bytes) || 0;
    var places = typeof digits === 'number' ? digits : 1;
    if (n < 1024) return Math.round(n) + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var value = n;
    var index = -1;
    do {
      value /= 1024;
      index += 1;
    } while (value >= 1024 && index < units.length - 1);
    return value.toFixed(value >= 100 ? 0 : places) + ' ' + units[index];
  }

  function formatSpeed(bytesPerSecond) {
    var n = Number(bytesPerSecond) || 0;
    if (n <= 0) return '';
    if (n < 1024) return Math.round(n) + ' B/s';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB/s';
    return (n / (1024 * 1024)).toFixed(1) + ' MB/s';
  }

  function humanError(error, fallback) {
    var message = '';
    if (typeof error === 'string') message = error;
    else if (error && typeof error.message === 'string') message = error.message;
    message = message
      .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
      .replace(/^Error:\s*/, '')
      .trim();
    return message || fallback;
  }

  function currentTask() {
    var id = state.selectedId;
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].id === id) return state.tasks[i];
    }
    return null;
  }

  function stateOf(task) {
    if (!task) return 'idle';
    if (task.state === 'completed' && task.downloaded === false) return 'idle';
    return task.state || 'idle';
  }

  function upsertTask(task) {
    if (!task || typeof task.id !== 'string') return;
    var replaced = false;
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].id === task.id) {
        state.tasks[i] = task;
        replaced = true;
        break;
      }
    }
    if (!replaced) state.tasks.push(task);
  }

  function pickDefaultTask() {
    var recommended = null;
    for (var i = 0; i < state.tasks.length; i += 1) {
      if (state.tasks[i].recommended) {
        recommended = state.tasks[i];
        break;
      }
    }
    return recommended || state.tasks[0] || null;
  }

  function applyList(payload) {
    if (!payload || !Array.isArray(payload.tasks)) return;
    state.tasks = payload.tasks.filter(function (task) {
      return task && typeof task.id === 'string';
    });
    if (typeof payload.directory === 'string') state.directory = payload.directory;
    var stillThere = state.tasks.some(function (task) { return task.id === state.selectedId; });
    if (!stillThere) {
      var next = pickDefaultTask();
      state.selectedId = next ? next.id : '';
      state.actionError = '';
      state.info = '';
    }
  }

  /* ------------------------------ 渲染 ------------------------------ */

  function renderVersions() {
    if (!state.tasks.length) {
      if (state.fatal) {
        els.versions.innerHTML = '<div class="version-skeleton" aria-hidden="true"></div><div class="version-skeleton" aria-hidden="true"></div>';
      }
      return;
    }

    var selected = currentTask();
    var selectedState = stateOf(selected);
    var selectedActive = selectedState === 'downloading' || selectedState === 'verifying';

    els.versions.innerHTML = state.tasks.map(function (task) {
      var isSelected = task.id === state.selectedId;
      var taskState = stateOf(task);
      var disabled = selectedActive && !isSelected;
      var ready = taskState === 'completed';
      var right;
      if (ready) {
        right = '<span class="is-ready"><svg aria-hidden="true"><use href="#i-check"></use></svg>已下载</span>';
      } else if (taskState === 'downloading') {
        right = '下载中';
      } else if (taskState === 'verifying') {
        right = '校验中';
      } else if (taskState === 'failed') {
        right = '上次未完成';
      } else if (taskState === 'cancelled') {
        right = '已取消';
      } else {
        right = escapeHtml(formatBytes(task.size, 1));
      }

      return [
        '<button type="button" class="version-card' + (isSelected ? ' is-selected' : '') + '"',
        ' role="radio" aria-checked="' + (isSelected ? 'true' : 'false') + '"',
        ' data-download-id="' + escapeHtml(task.id) + '"' + (disabled ? ' disabled' : '') + '>',
        '<span class="version-top">',
        task.recommended ? '<span class="version-flag">推荐</span>' : '<span class="version-flag version-flag--plain">可供选择</span>',
        '<span class="version-radio" aria-hidden="true"></span>',
        '</span>',
        '<span class="version-name">' + escapeHtml(task.name) + '</span>',
        '<span class="version-note">' + escapeHtml(task.note || '') + '</span>',
        '<span class="version-foot"><span>' + escapeHtml(task.version || '') + '</span>' + right + '</span>',
        '</button>'
      ].join('');
    }).join('');

    var cards = els.versions.querySelectorAll('[data-download-id]');
    for (var i = 0; i < cards.length; i += 1) {
      cards[i].addEventListener('click', function (event) {
        var id = event.currentTarget.getAttribute('data-download-id');
        selectTask(id);
      });
    }
  }

  function noticeFor(task, taskState) {
    if (state.fatal) return { tone: 'error', icon: 'alert', text: state.fatal };
    if (state.actionError) return { tone: 'error', icon: 'alert', text: state.actionError };
    if (state.info) return { tone: 'ok', icon: 'check', text: state.info };
    if (!task) return null;
    if (taskState === 'downloading') {
      return { tone: 'info', icon: 'download', text: '正在从官方地址下载。可以离开本页，下载会在后台继续；回来时会显示最新进度。' };
    }
    if (taskState === 'verifying') {
      return { tone: 'info', icon: 'shield', text: '文件已接收完毕，正在核对大小与 SHA-256，请稍候。' };
    }
    if (taskState === 'completed') {
      return { tone: 'ok', icon: 'check', text: '下载完成：大小与 SHA-256 均已校验。确认来源无误后，点击“打开安装包”，由你手动完成安装。' };
    }
    if (taskState === 'failed') {
      return { tone: 'error', icon: 'alert', text: task.error ? '下载未完成：' + task.error : '下载没有完成，请检查网络连接后重试。' };
    }
    if (taskState === 'cancelled') {
      return { tone: 'muted', icon: 'x', text: '下载已取消，未完成的临时文件已清理。需要时可以重新下载。' };
    }
    return null;
  }

  function setActionButton(button, labelEl, iconEl, options) {
    button.hidden = Boolean(options.hidden);
    button.disabled = Boolean(options.disabled);
    labelEl.textContent = options.label;
    iconEl.setAttribute('href', '#i-' + options.icon);
  }

  function renderPanel() {
    var task = currentTask();
    var taskState = stateOf(task);
    els.panel.setAttribute('data-state', taskState);

    if (!task) {
      els.name.textContent = state.fatal ? '暂时无法读取下载列表' : '正在读取下载列表…';
      els.meta.textContent = state.fatal ? '请重新载入模块后再试' : '请稍候';
      els.statusText.textContent = state.fatal ? '不可用' : '准备中';
      els.progressLabel.textContent = '准备就绪后即可下载';
      els.progressPercent.textContent = '0%';
      els.fill.style.width = '0%';
      els.track.setAttribute('aria-valuenow', '0');
      els.progressBytes.textContent = '';
      els.progressSpeed.textContent = '';
      setActionButton(els.primary, els.primaryLabel, els.primaryIcon, {
        label: state.fatal ? '暂时不可用' : '正在准备…', icon: 'download', disabled: true
      });
      els.secondary.hidden = true;
    } else {
      els.name.textContent = task.name;
      els.meta.textContent = (task.version || '') + ' · ' + (task.fileName || '');
      els.statusText.textContent = STATUS_LABELS[taskState] || '待下载';

      var percent = taskState === 'completed' ? 100 : Math.max(0, Math.min(100, Number(task.percent) || 0));
      var label = '';
      var bytesText = '';
      var speedText = '';
      if (taskState === 'idle') {
        label = '准备就绪后即可下载';
        bytesText = '文件大小 ' + formatBytes(task.size, 1);
      } else if (taskState === 'downloading') {
        label = '正在从官方地址获取安装包…';
        bytesText = formatBytes(task.received, 1) + ' / ' + formatBytes(task.size, 1);
        speedText = formatSpeed(task.bytesPerSecond);
      } else if (taskState === 'verifying') {
        label = '正在核对文件大小与 SHA-256…';
        bytesText = formatBytes(task.size, 1) + ' / ' + formatBytes(task.size, 1);
      } else if (taskState === 'completed') {
        label = '已通过完整性校验，可以安装';
        bytesText = formatBytes(task.size, 1) + ' / ' + formatBytes(task.size, 1);
      } else if (taskState === 'failed') {
        label = '下载中断，可以重新下载';
        bytesText = formatBytes(task.received, 1) + ' / ' + formatBytes(task.size, 1);
      } else if (taskState === 'cancelled') {
        label = '下载已取消';
        bytesText = formatBytes(task.received, 1) + ' / ' + formatBytes(task.size, 1);
      }

      els.progressLabel.textContent = label;
      els.progressPercent.textContent = percent + '%';
      els.fill.style.width = percent + '%';
      els.track.setAttribute('aria-valuenow', String(percent));
      els.progressBytes.textContent = bytesText;
      els.progressSpeed.textContent = speedText;
      els.primary.hidden = false;

      var pending = state.pending;
      var ready = state.ready && !state.fatal;
      if (taskState === 'completed') {
        setActionButton(els.primary, els.primaryLabel, els.primaryIcon, {
          label: pending === 'launching' ? '正在打开…' : '打开安装包',
          icon: 'play',
          disabled: Boolean(pending) || !ready
        });
        setActionButton(els.secondary, els.secondaryLabel, els.secondaryIcon, {
          label: pending === 'revealing' ? '正在定位…' : '定位文件',
          icon: 'folder',
          disabled: Boolean(pending) || !ready,
          hidden: false
        });
      } else if (taskState === 'downloading') {
        setActionButton(els.primary, els.primaryLabel, els.primaryIcon, {
          label: '正在下载', icon: 'download', disabled: true
        });
        setActionButton(els.secondary, els.secondaryLabel, els.secondaryIcon, {
          label: pending === 'cancelling' ? '正在取消…' : '取消下载',
          icon: 'x',
          disabled: Boolean(pending),
          hidden: false
        });
      } else if (taskState === 'verifying') {
        setActionButton(els.primary, els.primaryLabel, els.primaryIcon, {
          label: '正在校验', icon: 'shield', disabled: true
        });
        els.secondary.hidden = true;
      } else {
        var retrying = taskState === 'failed' || taskState === 'cancelled';
        setActionButton(els.primary, els.primaryLabel, els.primaryIcon, {
          label: pending === 'starting' ? '正在连接…' : (retrying ? '重新下载' : '下载安装包'),
          icon: retrying ? 'refresh' : 'download',
          disabled: pending === 'starting' || Boolean(pending) || !ready
        });
        els.secondary.hidden = true;
      }
    }

    var notice = noticeFor(task, taskState);
    if (notice) {
      els.notice.hidden = false;
      els.notice.setAttribute('data-tone', notice.tone);
      els.noticeIcon.setAttribute('href', '#i-' + notice.icon);
      els.noticeText.textContent = notice.text;
    } else {
      els.notice.hidden = true;
      els.noticeText.textContent = '';
    }
  }

  function renderFacts() {
    var task = currentTask();
    els.factPublisher.textContent = task ? (task.publisher || '—') : '—';
    els.factVersion.textContent = task ? (task.version || '—') : '—';
    els.factSize.textContent = task ? formatBytes(task.size, 1) : '—';
    els.factLicense.textContent = task ? (task.license || '—') : '—';
    els.factSha.textContent = task ? (task.sha256 || '—') : '—';
    els.factDirectory.textContent = state.directory || '—';
    els.source.disabled = !task || !state.ready || Boolean(state.pending);
  }

  function renderEnvironment() {
    els.refresh.disabled = state.refreshing || !state.ready;
    els.refresh.classList.toggle('is-loading', state.refreshing);
    els.refresh.setAttribute('aria-busy', state.refreshing ? 'true' : 'false');

    if (state.refreshing || (!state.envLoaded && !state.envError)) {
      els.envResult.className = 'env-result is-loading';
      els.envResult.innerHTML = '<span class="spinner" aria-hidden="true"></span><div><strong>正在检测本机环境…</strong><p>只读取版本信息，不会修改系统。</p></div>';
      return;
    }

    if (state.envError) {
      els.envResult.className = 'env-result is-error';
      els.envResult.innerHTML = '<span class="env-icon" aria-hidden="true"><svg><use href="#i-alert"></use></svg></span>'
        + '<div><strong>这次没有检测成功</strong><p>' + escapeHtml(state.envError) + '</p></div>';
      return;
    }

    var info = state.env ? state.env[theme.envKey] : null;
    if (info && info.available) {
      var detail = info.detail || ((info.name || theme.envLabel) + ' ' + (info.version || '') + ' · 可以正常使用');
      els.envResult.className = 'env-result is-detected';
      els.envResult.innerHTML = '<span class="env-icon" aria-hidden="true"><svg><use href="#i-check"></use></svg></span>'
        + '<div><strong>已检测到 ' + escapeHtml(theme.envLabel) + ' ' + escapeHtml(info.version || '') + '</strong><p>' + escapeHtml(detail) + '</p></div>';
    } else {
      var hint = info && info.hint ? info.hint : '还没有在这台电脑上检测到。可以先下载安装包，安装完成后回到这里重新检测。';
      els.envResult.className = 'env-result is-missing';
      els.envResult.innerHTML = '<span class="env-icon" aria-hidden="true"><svg><use href="#i-download"></use></svg></span>'
        + '<div><strong>' + escapeHtml(theme.missingTitle) + '</strong><p>' + escapeHtml(hint) + '</p></div>';
    }
  }

  function renderAll() {
    els.page.setAttribute('data-ready', state.ready ? 'true' : 'false');
    renderVersions();
    renderPanel();
    renderFacts();
    renderEnvironment();
  }

  /* ------------------------------ 操作 ------------------------------ */

  function selectTask(id) {
    if (!id || id === state.selectedId) return;
    var exists = state.tasks.some(function (task) { return task.id === id; });
    if (!exists) return;
    var selected = currentTask();
    var selectedState = stateOf(selected);
    if ((selectedState === 'downloading' || selectedState === 'verifying') && state.selectedId) return;

    state.selectedId = id;
    state.actionError = '';
    state.info = '';
    renderAll();
    var card = els.versions.querySelector('[data-download-id="' + id + '"]');
    if (card) card.focus({ preventScroll: true });
  }

  async function refreshEnvironment() {
    if (state.refreshing || !sdk || !sdk.environment) return;
    state.refreshing = true;
    state.envError = '';
    renderEnvironment();
    try {
      var result = await sdk.environment.detect();
      state.env = result && typeof result === 'object' ? result : {};
      state.envLoaded = true;
    } catch (error) {
      state.envError = humanError(error, '未能检测本机环境，请稍后再试。');
      state.envLoaded = true;
    } finally {
      state.refreshing = false;
      renderEnvironment();
    }
  }

  async function onPrimary() {
    if (state.pending || !state.ready || state.fatal) return;
    var task = currentTask();
    if (!task) return;
    var taskState = stateOf(task);
    state.actionError = '';
    state.info = '';

    if (taskState === 'completed') {
      state.pending = 'launching';
      renderAll();
      try {
        await sdk.downloads.launch(task.id);
        state.info = '安装程序已交给系统打开。请按照向导提示完成安装，装好后回到这里点击“重新检测”。';
      } catch (error) {
        state.actionError = humanError(error, '无法打开安装程序，请尝试“定位文件”后手动打开。');
      } finally {
        state.pending = '';
        renderAll();
      }
      return;
    }

    if (taskState === 'idle' || taskState === 'failed' || taskState === 'cancelled') {
      state.pending = 'starting';
      renderAll();
      try {
        var snapshot = await sdk.downloads.start(task.id);
        if (snapshot && typeof snapshot.id === 'string') upsertTask(snapshot);
      } catch (error) {
        state.actionError = humanError(error, '无法开始下载，请稍后再试。');
      } finally {
        state.pending = '';
        renderAll();
      }
    }
  }

  async function onSecondary() {
    if (state.pending || !state.ready || state.fatal) return;
    var task = currentTask();
    if (!task) return;
    var taskState = stateOf(task);

    if (taskState === 'downloading') {
      state.actionError = '';
      state.info = '';
      state.pending = 'cancelling';
      renderAll();
      try {
        var snapshot = await sdk.downloads.cancel(task.id);
        if (snapshot && typeof snapshot.id === 'string') upsertTask(snapshot);
      } catch (error) {
        state.actionError = humanError(error, '取消下载时遇到了问题，请再试一次。');
      } finally {
        state.pending = '';
        renderAll();
      }
      return;
    }

    if (taskState === 'completed') {
      state.actionError = '';
      state.info = '';
      state.pending = 'revealing';
      renderAll();
      try {
        await sdk.downloads.reveal(task.id);
        state.info = '已在文件夹中定位到安装包，双击即可开始安装。';
      } catch (error) {
        state.actionError = humanError(error, '无法定位安装包，请检查下载文件夹。');
      } finally {
        state.pending = '';
        renderAll();
      }
    }
  }

  async function onSource() {
    if (state.pending || !state.ready || state.fatal) return;
    var task = currentTask();
    if (!task) return;
    state.actionError = '';
    state.info = '';
    state.pending = 'opening-page';
    renderAll();
    try {
      await sdk.downloads.openPage(task.id);
      state.info = '已在浏览器中打开官方发布页，你可以核对版本与发行说明。';
    } catch (error) {
      state.actionError = humanError(error, '无法打开官方发布页，请检查默认浏览器设置。');
    } finally {
      state.pending = '';
      renderAll();
    }
  }

  function bindStaticEvents() {
    els.primary.addEventListener('click', onPrimary);
    els.secondary.addEventListener('click', onSecondary);
    els.refresh.addEventListener('click', refreshEnvironment);
    els.source.addEventListener('click', onSource);
  }

  async function init() {
    bindStaticEvents();
    renderAll();

    if (!sdk || !sdk.downloads) {
      state.ready = true;
      state.fatal = '没有连接到栖木的模块接口，请关闭并重新载入这个技能。';
      renderAll();
      return;
    }

    var unsubscribe = sdk.downloads.onChanged(function (payload) {
      applyList(payload);
      renderAll();
    });
    window.addEventListener('pagehide', function () {
      try { unsubscribe(); } catch (error) { /* the frame is already going away */ }
    }, { once: true });

    try {
      await sdk.ready;
      applyList(await sdk.downloads.list());
      state.ready = true;
      renderAll();
      refreshEnvironment();
    } catch (error) {
      state.ready = true;
      state.fatal = humanError(error, '无法读取下载列表，请关闭并重新载入这个技能。');
      renderAll();
    }
  }

  init();
})();
