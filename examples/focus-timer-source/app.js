/* 片刻 · 专注计时 — 示例技能逻辑
   仅通过 QimuSkill 读写本机技能数据，不访问网络。 */
(function () {
  'use strict';

  var root = document.getElementById('focus-root');
  var bridge = window.QimuSkill || null;
  var RING_LENGTH = 2 * Math.PI * 132;
  var STATE_KEY = 'timer-state-v1';
  var STATS_KEY = 'focus-stats-v1';

  var MODES = {
    focus: {
      label: '专注',
      phase: '专注时间',
      startLabel: '开始专注',
      minutes: 25,
      idleNote: '专注',
      statusIdle: '准备好，就从此刻开始。',
      liveIdle: '25 分钟，只做一件事。',
      liveRunning: '不必盯着数字，去做你决定要做的事。',
      liveDone: '又完成了一段专注。今日已积累 {minutes} 分钟。'
    },
    short: {
      label: '短休',
      phase: '短休片刻',
      startLabel: '开始休息',
      minutes: 5,
      idleNote: '短休',
      statusIdle: '离开屏幕，让眼睛歇一会儿。',
      liveIdle: '给自己 5 分钟，什么都不用赶。',
      liveRunning: '看看远处，慢慢呼吸。',
      liveDone: '休息好了，就以新的步调继续。'
    },
    long: {
      label: '长休',
      phase: '长休时光',
      startLabel: '开始休息',
      minutes: 15,
      idleNote: '长休',
      statusIdle: '起身走走，让身体舒展开来。',
      liveIdle: '给自己 15 分钟，什么都不用赶。',
      liveRunning: '起身走走，喝口水，看看窗外。',
      liveDone: '休息好了，就以新的步调继续。'
    }
  };

  var mode = 'focus';
  var status = 'idle';
  var remainingMs = durationOf('focus');
  var endAt = 0;
  var intervalId = null;
  var stats = freshStats();
  var lastWarning = '';

  var el = {
    modes: Array.prototype.slice.call(root.querySelectorAll('[data-mode-btn]')),
    ring: document.getElementById('timer-ring'),
    phase: document.getElementById('phase-label'),
    time: document.getElementById('time-display'),
    timeStatus: document.getElementById('time-status'),
    startBtn: document.getElementById('start-btn'),
    startLabel: document.getElementById('start-label'),
    resetBtn: document.getElementById('reset-btn'),
    liveNote: document.getElementById('live-note'),
    warning: document.getElementById('storage-warning'),
    rounds: document.getElementById('stat-rounds'),
    minutes: document.getElementById('stat-minutes'),
    statsNote: document.getElementById('stats-note')
  };

  function durationOf(name) {
    return MODES[name].minutes * 60 * 1000;
  }

  function todayKey() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, '0');
    var day = String(now.getDate()).padStart(2, '0');
    return now.getFullYear() + '-' + month + '-' + day;
  }

  function freshStats() {
    return { date: todayKey(), rounds: 0, minutes: 0 };
  }

  function ensureTodayStats() {
    if (!stats || stats.date !== todayKey()) stats = freshStats();
    if (!Number.isFinite(stats.rounds) || stats.rounds < 0) stats.rounds = 0;
    if (!Number.isFinite(stats.minutes) || stats.minutes < 0) stats.minutes = 0;
    return stats;
  }

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function formatTime(ms) {
    var totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  }

  function progress() {
    var total = durationOf(mode);
    if (status === 'done') return 1;
    return Math.min(1, Math.max(0, 1 - remainingMs / total));
  }

  function noteForState() {
    var copy = MODES[mode];
    if (status === 'running') return copy.liveRunning;
    if (status === 'paused') return '计时停在原地，等你回来。';
    if (status === 'done') {
      return copy.liveDone.replace('{minutes}', String(ensureTodayStats().minutes));
    }
    return copy.liveIdle;
  }

  function statusTextForState() {
    var copy = MODES[mode];
    if (status === 'running') return '正在计时，慢慢来。';
    if (status === 'paused') return '已暂停，随时可以继续。';
    if (status === 'done') return mode === 'focus' ? '这一轮完成了，做得很好。' : '休息结束，准备好再出发。';
    return copy.statusIdle;
  }

  function startLabelForState() {
    var copy = MODES[mode];
    if (status === 'running') return '暂停一下';
    if (status === 'paused') return mode === 'focus' ? '继续专注' : '继续休息';
    if (status === 'done') return mode === 'focus' ? '再来一轮' : '再休息一会';
    return copy.startLabel;
  }

  function render() {
    var copy = MODES[mode];
    var current = ensureTodayStats();
    root.dataset.mode = mode;
    root.dataset.status = status;

    el.modes.forEach(function (button) {
      var active = button.getAttribute('data-mode-btn') === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    setText(el.phase, copy.phase);
    setText(el.time, formatTime(remainingMs));
    setText(el.timeStatus, statusTextForState());
    setText(el.startLabel, startLabelForState());
    setText(el.liveNote, noteForState());
    setText(el.rounds, String(current.rounds));
    setText(el.minutes, String(current.minutes));
    setText(el.statsNote, current.rounds > 0
      ? '今天已经为自己留出了 ' + current.rounds + ' 段不被打扰的时间。'
      : '每一次完整的专注，都会安静地记在这里。');

    el.startBtn.setAttribute('aria-label', startLabelForState());
    el.resetBtn.disabled = status === 'idle';

    var offset = RING_LENGTH * (1 - progress());
    el.ring.setAttribute('stroke-dashoffset', offset.toFixed(2));
  }

  function showStorageWarning(message) {
    if (!el.warning) return;
    if (!message) {
      el.warning.hidden = true;
      el.warning.textContent = '';
      lastWarning = '';
      return;
    }
    if (lastWarning === message) return;
    lastWarning = message;
    el.warning.hidden = false;
    el.warning.textContent = message;
  }

  function saveState() {
    if (!bridge) return;
    var payload = {
      mode: mode,
      status: status === 'running' ? 'running' : status,
      remainingMs: status === 'running' ? Math.max(0, endAt - Date.now()) : remainingMs,
      endAt: status === 'running' ? endAt : 0
    };
    bridge.storage.set(STATE_KEY, payload).then(function (ok) {
      showStorageWarning(ok ? '' : '计时仍可继续，但这份状态只保留在当前会话中。');
    });
  }

  function saveStats() {
    if (!bridge) return;
    bridge.storage.set(STATS_KEY, ensureTodayStats()).then(function (ok) {
      if (!ok) showStorageWarning('这份专注记录只保留在当前会话中，未能写入本机。');
    });
  }

  function stopTicking() {
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
  }

  function startTicking() {
    stopTicking();
    intervalId = window.setInterval(tick, 250);
  }

  function completeRound() {
    stopTicking();
    remainingMs = 0;
    status = 'done';
    if (mode === 'focus') {
      var current = ensureTodayStats();
      current.rounds += 1;
      current.minutes += MODES.focus.minutes;
      saveStats();
      if (bridge) bridge.log('完成一轮 ' + MODES.focus.minutes + ' 分钟专注');
    }
    render();
    saveState();
  }

  function tick() {
    if (status !== 'running') return;
    var left = endAt - Date.now();
    if (left <= 0) {
      completeRound();
      return;
    }
    remainingMs = left;
    render();
  }

  function toggleTimer() {
    if (status === 'running') {
      var left = endAt - Date.now();
      if (left <= 0) {
        completeRound();
        return;
      }
      remainingMs = left;
      status = 'paused';
      stopTicking();
      render();
      saveState();
      return;
    }
    if (status === 'done' || remainingMs <= 0) {
      remainingMs = durationOf(mode);
    }
    status = 'running';
    endAt = Date.now() + remainingMs;
    startTicking();
    render();
    saveState();
  }

  function resetTimer() {
    if (status === 'idle' && remainingMs === durationOf(mode)) return;
    stopTicking();
    status = 'idle';
    endAt = 0;
    remainingMs = durationOf(mode);
    render();
    saveState();
  }

  function chooseMode(nextMode) {
    if (!Object.prototype.hasOwnProperty.call(MODES, nextMode)) return;
    if (nextMode === mode && status === 'idle') return;
    stopTicking();
    mode = nextMode;
    status = 'idle';
    endAt = 0;
    remainingMs = durationOf(mode);
    render();
    saveState();
  }

  function applyStoredState(saved) {
    if (!saved || typeof saved !== 'object') return;
    var nextMode = Object.prototype.hasOwnProperty.call(MODES, saved.mode) ? saved.mode : 'focus';
    mode = nextMode;
    var nextStatus = ['idle', 'running', 'paused', 'done'].indexOf(saved.status) >= 0 ? saved.status : 'idle';
    var total = durationOf(mode);

    if (nextStatus === 'running' && Number.isFinite(saved.endAt) && saved.endAt > 0) {
      var left = saved.endAt - Date.now();
      if (left > 0) {
        remainingMs = Math.min(total, left);
        endAt = saved.endAt;
        status = 'running';
        startTicking();
      } else {
        // 应用没有打开时，这一轮也按真实时间走到了终点。
        status = 'running';
        remainingMs = 0;
        endAt = saved.endAt;
        completeRound();
      }
      return;
    }

    endAt = 0;
    if (nextStatus === 'paused') {
      remainingMs = Math.min(total, Math.max(0, Number(saved.remainingMs) || 0));
      status = remainingMs > 0 ? 'paused' : 'idle';
      if (status === 'idle') remainingMs = total;
    } else if (nextStatus === 'done') {
      remainingMs = 0;
      status = 'done';
    } else {
      remainingMs = total;
      status = 'idle';
    }
  }

  function applyStoredStats(saved) {
    if (!saved || typeof saved !== 'object' || saved.date !== todayKey()) {
      stats = freshStats();
      return;
    }
    var rounds = Number(saved.rounds);
    var minutes = Number(saved.minutes);
    stats = {
      date: saved.date,
      rounds: Number.isFinite(rounds) && rounds >= 0 ? Math.floor(rounds) : 0,
      minutes: Number.isFinite(minutes) && minutes >= 0 ? Math.floor(minutes) : 0
    };
  }

  function bindEvents() {
    el.modes.forEach(function (button) {
      button.addEventListener('click', function () {
        chooseMode(button.getAttribute('data-mode-btn'));
      });
    });
    el.startBtn.addEventListener('click', toggleTimer);
    el.resetBtn.addEventListener('click', resetTimer);

    document.addEventListener('keydown', function (event) {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      var target = event.target;
      if (target && target.closest && target.closest('button, a, input, select, textarea, [contenteditable="true"]')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        toggleTimer();
      } else if (event.code === 'KeyR') {
        resetTimer();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) tick();
    });
  }

  function boot() {
    bindEvents();
    render();

    var ready = bridge && bridge.ready ? bridge.ready : Promise.resolve(null);
    return ready.then(function () {
      if (!bridge) {
        root.dataset.ready = 'true';
        return;
      }
      return Promise.all([
        bridge.storage.get(STATE_KEY, null),
        bridge.storage.get(STATS_KEY, null)
      ]).then(function (values) {
        applyStoredStats(values[1]);
        applyStoredState(values[0]);
        render();
        root.dataset.ready = 'true';
      });
    });
  }

  boot().catch(function (error) {
    // 即使桥接不可用，计时器本身也能独立工作。
    console.warn('[片刻] 初始化时遇到问题：', error && error.message ? error.message : error);
    ensureTodayStats();
    render();
    root.dataset.ready = 'true';
  });
})();
