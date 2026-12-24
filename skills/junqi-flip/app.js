/*
 * 军棋 · 翻翻棋 —— 界面与交互。
 * 玩家执红先行，蓝方由 AI 控制。规则与 AI 分别在 engine.js、ai.js 中。
 */
(function () {
  'use strict';

  var E = window.JunqiEngine;
  var AI = window.JunqiAI;
  var SDK = window.QimuSkill || {
    ready: Promise.resolve({}),
    storage: { get: function () { return Promise.resolve(null); }, set: function () { return Promise.resolve(true); } },
    log: function () { return Promise.resolve(true); }
  };
  if (!E || !AI) throw new Error('军棋模块加载失败：缺少规则引擎或 AI。');

  var KEYS = { match: 'match-v1', prefs: 'prefs-v1' };
  var MAX_UNDO = 8;
  var ROWS = E.ROWS;
  var COLS = E.COLS;
  var PLAYER = 'red';
  var AI_SIDE = 'blue';
  var LEVELS = ['easy', 'normal', 'hard'];
  var BACK_MARK = '<svg class="jq-back-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false">'
    + '<path d="M16 3.5 19.8 12.2 28.5 16 19.8 19.8 16 28.5 12.2 19.8 3.5 16 12.2 12.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>'
    + '<circle cx="16" cy="16" r="2.1" fill="currentColor"/>'
    + '</svg>';

  function $(id) { return document.getElementById(id); }
  function isDifficulty(value) { return LEVELS.indexOf(value) !== -1 && !!AI.DIFFICULTIES[value]; }
  function other(side) { return side === 'red' ? 'blue' : 'red'; }

  var state = E.createInitialState(Math.random);
  var undoStack = [];
  var difficulty = 'normal';
  var selected = null;
  var hint = '';
  var aiThinking = false;
  var aiTimer = null;
  var aiToken = 0;
  var resultDismissed = false;
  var ready = false;
  var toastTimer = null;
  var persistSeq = Promise.resolve();
  var els = {};

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(text) {
    if (!els.toast) return;
    els.toast.textContent = String(text || '');
    els.toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-visible');
      toastTimer = null;
    }, 2400);
  }

  /* ------------------------------ 存档 ------------------------------ */

  function persistMatch() {
    if (!ready) return;
    var payload = { version: 1, state: state, undo: undoStack, difficulty: difficulty };
    persistSeq = (persistSeq || Promise.resolve()).then(function () {
      return SDK.storage.set(KEYS.match, payload);
    }).catch(function (error) {
      console.warn('[junqi] 保存棋局失败：', error && error.message ? error.message : error);
    });
  }

  function persistPrefs() {
    if (!ready) return;
    Promise.resolve(SDK.storage.set(KEYS.prefs, { version: 1, difficulty: difficulty })).catch(function (error) {
      console.warn('[junqi] 保存偏好失败：', error && error.message ? error.message : error);
    });
  }

  /* ------------------------------ 对局控制 ------------------------------ */

  function cancelAi() {
    aiToken += 1;
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }

  function scheduleAi() {
    if (!ready || state.status !== 'playing' || state.turn !== AI_SIDE) return;
    if (aiTimer) clearTimeout(aiTimer);
    var token = ++aiToken;
    aiThinking = true;
    render();
    var delay = 520 + Math.floor(Math.random() * 360);
    aiTimer = setTimeout(function () {
      aiTimer = null;
      if (token !== aiToken || state.status !== 'playing' || state.turn !== AI_SIDE) {
        aiThinking = false;
        return;
      }
      var action = null;
      try {
        action = AI.chooseAction(state, AI_SIDE, difficulty, Math.random);
      } catch (error) {
        console.error('[junqi] AI 思考失败：', error);
      }
      if (!action) {
        var legal = E.legalActions(state, AI_SIDE);
        if (legal.length) action = legal[0];
      }
      if (action) {
        try {
          state = E.applyAction(state, action);
        } catch (error) {
          console.error('[junqi] AI 落子被规则拒绝：', error);
        }
      }
      selected = null;
      hint = '';
      resultDismissed = false;
      aiThinking = false;
      persistMatch();
      render();
    }, delay);
  }

  function commitHumanAction(action) {
    if (!ready || state.status !== 'playing' || state.turn !== PLAYER) return;
    var before;
    var next;
    try {
      before = E.cloneState(state);
      next = E.applyAction(state, action);
    } catch (error) {
      hint = error && error.message ? error.message : '这一步无法执行，请换一种走法。';
      render();
      return;
    }
    undoStack.push(before);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    state = next;
    selected = null;
    hint = '';
    resultDismissed = false;
    persistMatch();
    render();
    if (state.status === 'playing' && state.turn === AI_SIDE) scheduleAi();
  }

  function newGame(announce) {
    if (!ready) return;
    cancelAi();
    state = E.createInitialState(Math.random);
    undoStack = [];
    selected = null;
    hint = '';
    resultDismissed = false;
    persistMatch();
    render();
    if (announce !== false) showToast('已重新洗牌，32 枚棋子暗置，红方先行。');
  }

  function undo() {
    if (!ready || undoStack.length === 0) return;
    cancelAi();
    var restored = undoStack.pop();
    state = restored;
    selected = null;
    hint = '';
    resultDismissed = false;
    persistMatch();
    render();
    showToast('已悔棋，回到你上次落子之前。');
  }

  function setDifficulty(level, announce) {
    if (!isDifficulty(level)) return;
    if (difficulty === level) return;
    difficulty = level;
    persistPrefs();
    persistMatch();
    render();
    if (announce !== false) {
      showToast('蓝方棋力已切换为「' + AI.DIFFICULTY_INFO[level].label + '」。');
    }
  }

  /* ------------------------------ 玩家输入 ------------------------------ */

  function handleCellClick(index) {
    if (!ready || aiThinking) return;
    if (state.status !== 'playing' || state.turn !== PLAYER) return;
    hint = '';
    var legal = E.legalActions(state, PLAYER);
    var cell = state.board[index];

    if (selected !== null) {
      var target = null;
      for (var i = 0; i < legal.length; i += 1) {
        var a = legal[i];
        if (a.from === selected && a.to === index && (a.type === 'move' || a.type === 'attack')) { target = a; break; }
      }
      if (target) {
        commitHumanAction(target);
        return;
      }
      if (cell && cell.revealed && cell.side === PLAYER) {
        if (selected === index) {
          selected = null;
          render();
          return;
        }
        if (!E.isMovable(cell)) {
          selected = null;
          hint = '地雷与军旗翻明后不能移动，换一枚棋子试试。';
          render();
          return;
        }
        var ownMoves = legal.some(function (act) { return act.from === index; });
        if (!ownMoves) {
          selected = null;
          hint = '「' + cell.label + '」周围没有可走或可吃的格子。';
          render();
          return;
        }
        selected = index;
        render();
        return;
      }
      if (!cell || !cell.revealed) {
        selected = null;
        commitHumanAction({ type: 'flip', to: index });
        return;
      }
      // 已翻开的蓝方棋子，但不在所选棋子的合法攻击范围内。
      selected = null;
      hint = '这枚蓝方棋子不在可攻击范围内，已取消选择。';
      render();
      return;
    }

    if (!cell) return;
    if (!cell.revealed) {
      commitHumanAction({ type: 'flip', to: index });
      return;
    }
    if (cell.side === PLAYER) {
      if (!E.isMovable(cell)) {
        hint = cell.kind === 'flag' ? '军旗是胜负之本，翻明后不能移动。' : '地雷翻明后不能移动，只能被工兵排除或被炸弹炸掉。';
        render();
        return;
      }
      var moves = legal.filter(function (act) { return act.from === index; });
      if (moves.length === 0) {
        hint = '「' + cell.label + '」周围暂时没有可走或可吃的格子。';
        render();
        return;
      }
      selected = index;
      render();
      return;
    }
    hint = '这是蓝方棋子。请先选择一枚己方明子，再点击它旁边的蓝方明子发起攻击。';
    render();
  }

  /* ------------------------------ 渲染 ------------------------------ */

  function cellAriaLabel(index, cell, flags) {
    var row = Math.floor(index / COLS) + 1;
    var col = (index % COLS) + 1;
    var base = '第 ' + row + ' 行，第 ' + col + ' 列';
    if (!cell) return '空格，' + base + '。';
    if (!cell.revealed) {
      var dark = '暗子，' + base;
      if (state.status !== 'playing') return dark + '，对局已结束。';
      return dark + (state.turn === PLAYER ? '，点击翻开。' : '，等待蓝方行动。');
    }
    var label = E.SIDE_LABEL[cell.side] + '「' + cell.label + '」，' + base;
    if (flags.selected) return label + '，已选中。可移动到高亮空格，或攻击高亮敌子。';
    if (flags.captureTarget) return label + '，可攻击。';
    if (flags.moveTarget) return '可移动到这里，' + base + '。';
    if (cell.side === PLAYER) {
      if (!E.isMovable(cell)) return label + '，不可移动。';
      return label + (flags.canActNow ? '，点击选择。' : '。');
    }
    return label + '，蓝方棋子。';
  }

  function renderBoard() {
    var canActNow = ready && state.status === 'playing' && state.turn === PLAYER;
    var legal = canActNow ? E.legalActions(state, PLAYER) : [];
    var targetByIndex = {};
    if (canActNow && selected !== null) {
      legal.forEach(function (a) {
        if (a.from === selected && (a.type === 'move' || a.type === 'attack')) targetByIndex[a.to] = a.type;
      });
    }
    var lastCells = {};
    if (state.lastAction && Array.isArray(state.lastAction.cells)) {
      state.lastAction.cells.forEach(function (i) { lastCells[i] = true; });
    }
    var active = document.activeElement;
    var focusIndex = active && active.classList && active.classList.contains('jq-cell') ? active.getAttribute('data-index') : null;

    var cellsHtml = '';
    for (var i = 0; i < E.SIZE; i += 1) {
      var cell = state.board[i];
      var targetType = targetByIndex[i] || null;
      var isSelected = canActNow && selected === i;
      var isTarget = canActNow && targetType === 'move';
      var isCapture = canActNow && targetType === 'attack';
      var hasOwnAction = canActNow && cell && cell.revealed && cell.side === PLAYER && E.isMovable(cell)
        && legal.some(function (a) { return a.from === i; });
      var enabled = false;
      if (canActNow) {
        if (!cell) enabled = !!(isTarget || isCapture);
        else if (!cell.revealed) enabled = true;
        else if (cell.side === PLAYER) enabled = true;
        else enabled = isCapture;
      }
      var classes = ['jq-cell'];
      if (isSelected) classes.push('is-selected');
      if (isTarget) classes.push('is-target');
      if (isCapture) classes.push('is-target-capture');
      if (lastCells[i]) classes.push('is-last');

      var pieceHtml = '';
      if (cell) {
        if (!cell.revealed) {
          pieceHtml = '<span class="jq-piece jq-piece--back" aria-hidden="true">' + BACK_MARK + '</span>';
        } else {
          var badge = cell.rank > 0
            ? '<span class="jq-rank" aria-hidden="true">' + cell.rank + '</span>'
            : '<span class="jq-special-pip" aria-hidden="true"></span>';
          pieceHtml = '<span class="jq-piece jq-piece--' + cell.side + '">'
            + '<span class="jq-piece-label">' + cell.label + '</span>' + badge + '</span>';
        }
      } else if (isTarget) {
        pieceHtml = '<span class="jq-target-dot" aria-hidden="true"></span>';
      }

      var dataAttrs = ' data-index="' + i + '" data-revealed="' + (cell && cell.revealed ? '1' : '0') + '"'
        + ' data-kind="' + (cell && cell.revealed ? cell.kind : 'hidden') + '"'
        + (cell && cell.revealed ? ' data-side="' + cell.side + '"' : '');
      var aria = cellAriaLabel(i, cell, {
        selected: isSelected,
        moveTarget: isTarget,
        captureTarget: isCapture,
        canActNow: hasOwnAction
      });
      cellsHtml += '<button type="button" class="' + classes.join(' ') + '"' + dataAttrs
        + ' aria-label="' + escapeHtml(aria) + '"' + (isSelected ? ' aria-pressed="true"' : '')
        + (enabled ? '' : ' disabled') + '>' + pieceHtml + '</button>';
    }
    els.board.innerHTML = cellsHtml;

    if (focusIndex !== null && state.status === 'playing' && state.turn === PLAYER) {
      var nextFocus = els.board.querySelector('.jq-cell[data-index="' + focusIndex + '"]');
      if (nextFocus && !nextFocus.disabled) {
        try { nextFocus.focus({ preventScroll: true }); } catch (error) { nextFocus.focus(); }
      }
    }
  }

  function getResultInfo() {
    var redWon = state.winner === PLAYER;
    if (state.status === 'draw' || state.reason === 'draw') {
      return {
        tone: 'draw', crest: '和', kicker: '本局和棋', title: '握手言和',
        text: '连续 ' + E.MAX_NOCAPTURE_PLIES + ' 个半回合未发生战斗，本局判和。不妨再来一局，主动出击。',
        turnText: '对局结束 · 双方握手言和。'
      };
    }
    var byeFlag = state.reason === 'flag';
    if (redWon) {
      return {
        tone: 'win', crest: '胜', kicker: '红方获胜', title: '你赢了',
        text: byeFlag ? '蓝方军旗被夺，红方赢得本局。翻开的时机与取舍，都在你这一边。' : '蓝方已无子可动，红方赢得本局。你稳稳守住了最后的行动权。',
        turnText: '对局结束 · 红方获胜，恭喜你。'
      };
    }
    return {
      tone: 'lose', crest: '负', kicker: '蓝方获胜', title: '惜败一着',
      text: byeFlag ? '红方军旗被夺，蓝方赢得本局。记住这次失守的位置，下一局再扳回来。' : '红方已无子可动，蓝方赢得本局。试着更主动地翻开暗子、调整阵形。',
      turnText: '对局结束 · 蓝方获胜，本局惜败。'
    };
  }

  function renderTurn() {
    var bar = els.turnbar;
    bar.classList.toggle('is-red', state.status === 'playing' && state.turn === 'red');
    bar.classList.toggle('is-blue', state.status === 'playing' && state.turn === 'blue');
    bar.classList.toggle('is-thinking', state.status === 'playing' && state.turn === 'blue' && aiThinking);
    bar.classList.toggle('is-ended', state.status !== 'playing');
    els.movePill.textContent = state.status === 'playing' ? '已行 ' + state.plies + ' 手' : '共 ' + state.plies + ' 手';

    if (state.status !== 'playing') {
      // 用 resultInfo 的文字，避免重复维护终局原因。
      var info = getResultInfo();
      els.turnKicker.textContent = '对局结束';
      els.turnText.textContent = info.turnText;
      els.viewResult.hidden = !resultDismissed;
      return;
    }
    els.viewResult.hidden = true;
    if (state.turn === PLAYER) {
      els.turnKicker.textContent = '红方回合 · 你';
      if (hint) {
        els.turnText.textContent = hint;
      } else if (selected !== null && state.board[selected]) {
        var piece = state.board[selected];
        els.turnText.textContent = '已选择「' + piece.label + '」· 点击高亮空格移动，或点击金框敌子进攻。';
      } else {
        els.turnText.textContent = '翻开任意暗子，或点选一枚已翻开的红子。';
      }
    } else {
      els.turnKicker.textContent = '蓝方回合 · AI';
      els.turnText.textContent = '蓝方正在推演下一步……';
    }
  }

  function renderForces() {
    var counts = E.remainingCounts(state);
    ['red', 'blue'].forEach(function (side) {
      var c = counts[side];
      $('count-' + side).textContent = String(c.total);
      $('revealed-' + side).textContent = String(c.revealed);
      $('hidden-' + side).textContent = String(c.hidden);
      $('lost-' + side).textContent = String(16 - c.total);
      $('bar-' + side).value = c.total;
      $('force-' + side).classList.toggle('is-active', state.status === 'playing' && state.turn === side);
    });
  }

  function renderDifficulty() {
    var info = AI.DIFFICULTY_INFO[difficulty];
    $('difficulty-label').textContent = info.label + ' AI';
    $('difficulty-hint').textContent = info.hint;
    var buttons = els.difficultySeg.querySelectorAll('button[data-level]');
    for (var i = 0; i < buttons.length; i += 1) {
      var b = buttons[i];
      var on = b.getAttribute('data-level') === difficulty;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function renderLog() {
    var items = Array.isArray(state.log) ? state.log.slice(0, 24) : [];
    if (items.length === 0) {
      els.log.innerHTML = '<li class="jq-log-item"><span class="jq-log-dot jq-log-dot--system"></span><span class="jq-log-text">对局即将开始。</span></li>';
    } else {
      els.log.innerHTML = items.map(function (entry) {
        var side = entry && (entry.side === 'red' || entry.side === 'blue') ? entry.side : 'system';
        var text = entry && entry.text ? entry.text : '';
        return '<li class="jq-log-item"><span class="jq-log-dot jq-log-dot--' + side + '"></span><span class="jq-log-text">' + escapeHtml(text) + '</span></li>';
      }).join('');
    }
    els.log.scrollTop = 0;
    $('no-capture-info').textContent = '和棋计数 ' + Math.min(state.noCapturePlies || 0, E.MAX_NOCAPTURE_PLIES) + ' / ' + E.MAX_NOCAPTURE_PLIES;
  }

  function renderTicker() {
    var top = state.log && state.log[0];
    els.lastEvent.textContent = top && top.text ? top.text : '对局进行中。';
  }

  function renderResult() {
    var show = state.status !== 'playing' && !resultDismissed;
    if (!show) {
      els.result.hidden = true;
      return;
    }
    var info = getResultInfo();
    els.result.className = 'jq-result jq-result--' + info.tone;
    $('result-crest').textContent = info.crest;
    $('result-kicker').textContent = info.kicker;
    $('result-title').textContent = info.title;
    $('result-text').textContent = info.text;
    els.result.hidden = false;
  }

  function render() {
    if (!els.board) return;
    if (selected !== null && (!state.board[selected] || !state.board[selected].revealed || state.board[selected].side !== PLAYER)) {
      selected = null;
    }
    renderBoard();
    renderTurn();
    renderForces();
    renderDifficulty();
    renderLog();
    renderTicker();
    renderResult();
    els.undoBtn.disabled = undoStack.length === 0;
    els.app.setAttribute('data-status', state.status);
    els.app.setAttribute('data-turn', state.turn);
    els.app.setAttribute('data-thinking', aiThinking ? 'true' : 'false');
  }

  /* ------------------------------ 事件绑定与启动 ------------------------------ */

  function bindEvents() {
    els.app = $('jq-app');
    els.board = $('jq-board');
    els.turnbar = $('jq-turnbar');
    els.turnKicker = $('turn-kicker');
    els.turnText = $('turn-text');
    els.movePill = $('move-pill');
    els.viewResult = $('view-result-btn');
    els.lastEvent = $('last-event');
    els.result = $('jq-result');
    els.log = $('jq-log');
    els.undoBtn = $('undo-btn');
    els.toast = $('jq-toast');
    els.difficultySeg = $('difficulty-seg');

    els.board.addEventListener('click', function (event) {
      var button = event.target && event.target.closest ? event.target.closest('.jq-cell') : null;
      if (!button || !els.board.contains(button)) return;
      var index = Number(button.getAttribute('data-index'));
      if (Number.isInteger(index) && index >= 0 && index < E.SIZE) handleCellClick(index);
    });

    $('new-game-btn').addEventListener('click', function () { newGame(true); });
    els.undoBtn.addEventListener('click', undo);
    els.difficultySeg.addEventListener('click', function (event) {
      var button = event.target && event.target.closest ? event.target.closest('button[data-level]') : null;
      if (!button) return;
      setDifficulty(button.getAttribute('data-level'), true);
    });
    els.viewResult.addEventListener('click', function () {
      resultDismissed = false;
      render();
    });
    $('result-dismiss-btn').addEventListener('click', function () {
      resultDismissed = true;
      render();
    });
    $('result-again-btn').addEventListener('click', function () { newGame(true); });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && selected !== null && !aiThinking) {
        selected = null;
        render();
      }
    });
  }

  function restoreGame(saved) {
    if (!saved || typeof saved !== 'object') return false;
    if (!E.isValidState(saved.state)) return false;
    if (saved.state.status === 'playing' && E.legalActions(saved.state, saved.state.turn).length === 0) return false;
    if (typeof saved.state.noCapturePlies !== 'number' || typeof saved.state.plies !== 'number') return false;
    state = saved.state;
    if (Array.isArray(saved.undo)) {
      undoStack = saved.undo.filter(function (snap) {
        return E.isValidState(snap) && snap.status === 'playing' && snap.turn === PLAYER;
      }).slice(-MAX_UNDO);
    } else {
      undoStack = [];
    }
    return true;
  }

  async function boot() {
    var prefs = null;
    var saved = null;
    try {
      await SDK.ready;
      var loaded = await Promise.all([
        SDK.storage.get(KEYS.prefs, null),
        SDK.storage.get(KEYS.match, null)
      ]);
      prefs = loaded[0];
      saved = loaded[1];
    } catch (error) {
      console.warn('[junqi] 读取本机存档失败，将使用新对局：', error && error.message ? error.message : error);
    }

    if (prefs && isDifficulty(prefs.difficulty)) difficulty = prefs.difficulty;
    else if (saved && isDifficulty(saved.difficulty)) difficulty = saved.difficulty;

    var restored = restoreGame(saved);
    ready = true;
    els.app.setAttribute('data-ready', 'true');
    els.app.setAttribute('aria-busy', 'false');
    render();
    if (restored && state.status === 'playing' && state.turn === AI_SIDE) {
      scheduleAi();
    }
  }

  bindEvents();
  render();
  boot().catch(function (error) {
    console.error('[junqi] 初始化失败：', error);
    ready = true;
    if (els.app) els.app.setAttribute('data-ready', 'true');
    render();
    showToast('本机存档读取异常，已开始新对局。');
  });
})();
