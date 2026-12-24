/* 中国象棋 · 界面与对局控制（依赖 engine.js 与 QimuSkill） */
(function () {
  'use strict';

  var E = window.XiangqiEngine;
  var SDK = window.QimuSkill;
  if (!E || !SDK) return;

  /*
   * 引擎以 90 格线性数组与数字索引工作；界面用 10 × 9 二维棋盘与 { x, y } 坐标。
   * 这里集中做一层坐标适配，让棋规与搜索保持唯一来源，也避免两套棋盘状态不同步。
   */
  function flatBoard(board) {
    return [].concat.apply([], board);
  }
  function toIndex(coord) { return coord.y * 9 + coord.x; }
  function toCoord(index) { return { x: index % 9, y: Math.floor(index / 9) }; }
  function toFlatMove(move) { return { from: toIndex(move.from), to: toIndex(move.to) }; }
  function toCoordMove(move) {
    return move ? { from: toCoord(move.from), to: toCoord(move.to) } : null;
  }
  var Rules = {
    positionKey: function (board, side) { return E.positionKey(flatBoard(board), side); },
    generateLegalMoves: function (board, side) {
      return E.generateLegalMoves(flatBoard(board), side).map(toCoordMove);
    },
    isInCheck: function (board, side) { return E.isInCheck(flatBoard(board), side); },
    notateMove: function (board, move) { return E.notateMove(flatBoard(board), toFlatMove(move)); },
    chooseMove: function (board, side, options) {
      return toCoordMove(E.chooseMove(flatBoard(board), side, options));
    },
    makeMove: function (board, move) {
      var captured = board[move.to.y][move.to.x] || '';
      board[move.to.y][move.to.x] = board[move.from.y][move.from.x];
      board[move.from.y][move.from.x] = '';
      return captured;
    },
    undoMove: function (board, move, captured) {
      board[move.from.y][move.from.x] = board[move.to.y][move.to.x];
      board[move.to.y][move.to.x] = captured || '';
    }
  };

  var LEVELS = {
    easy: { name: '入门', timeMs: 300 },
    medium: { name: '进阶', timeMs: 900 },
    hard: { name: '棋手', timeMs: 2200 }
  };
  var PIECE_CHARS = 'rnbakcpRNBAKCP';

  function byId(id) { return document.getElementById(id); }
  var el = {
    layer: byId('xq-layer'), status: byId('xq-status'),
    newBtn: byId('new-game-btn'), undoBtn: byId('undo-btn'),
    modeGroup: byId('mode-group'), levelGroup: byId('level-group'), levelRow: byId('level-row'),
    count: byId('move-count'), capRed: byId('captured-by-red'), capBlack: byId('captured-by-black'), log: byId('move-log')
  };

  var prefs = { mode: 'ai', level: 'medium' };
  var state = null;
  var selected = null;
  var aiTimer = null;
  var aiToken = 0;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function sideLabel(side) { return side === 'r' ? '红方' : '黑方'; }
  function isCoord(value) {
    return !!value && Number.isInteger(value.x) && Number.isInteger(value.y) && value.x >= 0 && value.x < 9 && value.y >= 0 && value.y < 10;
  }

  /* ---------- 对局状态 ---------- */

  function createState(mode, level) {
    // 引擎里的 INITIAL_BOARD 是 90 个格子的线性数组，界面与引擎查询都使用 10 × 9 的二维棋盘。
    var flat = E.INITIAL_BOARD;
    var board = [];
    for (var y = 0; y < 10; y += 1) board.push(flat.slice(y * 9, y * 9 + 9));
    var positions = Object.create(null);
    positions[Rules.positionKey(board, 'r')] = 1;
    return {
      board: board, turn: 'r', mode: mode, level: level,
      history: [], halfmove: 0, positions: positions, lastMove: null,
      status: 'playing', result: null, capturedBy: { r: [], b: [] }, thinking: false
    };
  }

  function persistPrefs() {
    SDK.storage.set('prefs', { mode: prefs.mode, level: prefs.level }).catch(function () {});
  }

  function persist() {
    if (!state) return;
    var data = {
      version: 1, board: state.board.map(function (row) { return row.join(''); }),
      turn: state.turn, mode: state.mode, level: state.level,
      history: state.history.map(function (h) {
        return { from: { x: h.from.x, y: h.from.y }, to: { x: h.to.x, y: h.to.y }, side: h.side, captured: h.captured, notation: h.notation, halfmoveBefore: h.halfmoveBefore };
      }),
      halfmove: state.halfmove, positions: state.positions, lastMove: state.lastMove,
      status: state.status, result: state.result
    };
    SDK.storage.set('game', data).catch(function () {});
  }

  function checkGameEnd() {
    var legal = Rules.generateLegalMoves(state.board, state.turn);
    if (!legal.length) {
      state.status = 'won';
      state.result = {
        winner: E.other(state.turn),
        reason: Rules.isInCheck(state.board, state.turn) ? '将死' : '困毙'
      };
      return;
    }
    if (state.halfmove >= 120) {
      state.status = 'draw';
      state.result = { winner: null, reason: 'sixty' };
      return;
    }
    var key = Rules.positionKey(state.board, state.turn);
    if ((state.positions[key] || 0) >= 3) {
      state.status = 'draw';
      state.result = { winner: null, reason: 'threefold' };
    }
  }

  function applyMove(move) {
    if (!state || state.status !== 'playing') return false;
    var side = state.turn;
    var legal = Rules.generateLegalMoves(state.board, side);
    var allowed = legal.some(function (m) {
      return m.from.x === move.from.x && m.from.y === move.from.y && m.to.x === move.to.x && m.to.y === move.to.y;
    });
    if (!allowed) return false;

    var from = { x: move.from.x, y: move.from.y };
    var to = { x: move.to.x, y: move.to.y };
    var notation = Rules.notateMove(state.board, { from: from, to: to });
    var movedPiece = state.board[from.y][from.x];
    var halfmoveBefore = state.halfmove;
    var captured = Rules.makeMove(state.board, { from: from, to: to });
    if (captured) state.capturedBy[side].push(captured);
    state.halfmove = (captured || String(movedPiece).toLowerCase() === 'p') ? 0 : state.halfmove + 1;
    state.history.push({
      from: from, to: to, side: side, captured: captured || '', notation: notation, halfmoveBefore: halfmoveBefore
    });
    state.lastMove = { from: from, to: to };
    state.turn = E.other(side);
    var key = Rules.positionKey(state.board, state.turn);
    state.positions[key] = (state.positions[key] || 0) + 1;
    selected = null;
    checkGameEnd();
    persist();
    render();
    scheduleAi();
    return true;
  }

  function onSquareClick(x, y) {
    if (!state || state.status !== 'playing' || state.thinking) return;
    if (state.mode === 'ai' && state.turn !== 'r') return;
    var piece = state.board[y][x];
    var mySide = state.turn;
    if (selected) {
      if (piece && E.sideOf(piece) === mySide) {
        if (selected.x === x && selected.y === y) selected = null;
        else selected = { x: x, y: y };
        render();
        return;
      }
      var from = selected;
      var legal = Rules.generateLegalMoves(state.board, mySide);
      var canMove = legal.some(function (m) {
        return m.from.x === from.x && m.from.y === from.y && m.to.x === x && m.to.y === y;
      });
      selected = null;
      if (canMove) applyMove({ from: from, to: { x: x, y: y } });
      else render();
      return;
    }
    if (piece && E.sideOf(piece) === mySide) {
      selected = { x: x, y: y };
      render();
    }
  }

  /* ---------- 电脑棋手 ---------- */

  function cancelAi() {
    aiToken += 1;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    if (state) state.thinking = false;
  }

  function scheduleAi() {
    cancelAi();
    if (!state || state.status !== 'playing' || state.mode !== 'ai' || state.turn !== 'b') return;
    var token = aiToken;
    state.thinking = true;
    render();
    aiTimer = setTimeout(function () {
      aiTimer = null;
      if (token !== aiToken || !state || state.status !== 'playing' || state.turn !== 'b' || state.mode !== 'ai') return;
      var boardCopy = state.board.map(function (row) { return row.slice(); });
      var move = null;
      try {
        move = Rules.chooseMove(boardCopy, 'b', { level: state.level, timeMs: LEVELS[state.level].timeMs });
      } catch (error) {
        console.warn('[中国象棋] 电脑思考时遇到问题：', error);
      }
      if (token !== aiToken || !state) return;
      if (!move) {
        var fallback = Rules.generateLegalMoves(state.board, 'b');
        move = fallback.length ? fallback[0] : null;
      }
      state.thinking = false;
      if (move) applyMove(move);
      else render();
    }, 260);
  }

  function startNewGame(save) {
    cancelAi();
    selected = null;
    state = createState(prefs.mode, prefs.level);
    if (save !== false) persist();
    render();
    scheduleAi();
  }

  function undoMove() {
    if (!state || !state.history.length) return;
    cancelAi();
    var pops = 1;
    if (state.mode === 'ai') {
      if (state.turn === 'r' && state.history.length >= 2) pops = 2;
      else pops = 1;
    }
    for (var i = 0; i < pops && state.history.length; i += 1) {
      var currentKey = Rules.positionKey(state.board, state.turn);
      if (state.positions[currentKey]) {
        state.positions[currentKey] -= 1;
        if (state.positions[currentKey] <= 0) delete state.positions[currentKey];
      }
      var h = state.history.pop();
      Rules.undoMove(state.board, { from: h.from, to: h.to }, h.captured || undefined);
      if (h.captured) {
        var list = state.capturedBy[h.side];
        if (list.length && list[list.length - 1] === h.captured) list.pop();
        else {
          var idx = list.lastIndexOf(h.captured);
          if (idx !== -1) list.splice(idx, 1);
        }
      }
      state.turn = h.side;
      state.halfmove = h.halfmoveBefore;
    }
    var last = state.history[state.history.length - 1];
    state.lastMove = last ? { from: { x: last.from.x, y: last.from.y }, to: { x: last.to.x, y: last.to.y } } : null;
    state.status = 'playing';
    state.result = null;
    state.thinking = false;
    selected = null;
    persist();
    render();
  }

  function onModeClick(mode) {
    if (!state || (mode !== 'ai' && mode !== 'local') || prefs.mode === mode) return;
    prefs.mode = mode;
    persistPrefs();
    startNewGame(true);
  }

  function onLevelClick(level) {
    if (!state || prefs.mode !== 'ai' || !LEVELS[level] || prefs.level === level) return;
    prefs.level = level;
    persistPrefs();
    startNewGame(true);
  }

  /* ---------- 渲染 ---------- */

  function posX(x) { return (6.6667 + 10.8333 * x).toFixed(3) + '%'; }
  function posY(y) { return (6.5 + 9.6667 * y).toFixed(3) + '%'; }

  function renderControls() {
    if (!state) return;
    Array.prototype.forEach.call(el.modeGroup.querySelectorAll('button'), function (button) {
      var active = button.getAttribute('data-mode') === state.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    Array.prototype.forEach.call(el.levelGroup.querySelectorAll('button'), function (button) {
      var active = button.getAttribute('data-level') === state.level;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    el.levelRow.hidden = state.mode !== 'ai';
    el.undoBtn.disabled = state.history.length === 0;
  }

  function renderBoard() {
    if (!state) return;
    var board = state.board;
    var fr = document.createDocumentFragment();
    var humanCanAct = state.status === 'playing' && !state.thinking && (state.mode === 'local' || state.turn === 'r');
    var targetMap = Object.create(null);
    if (selected && humanCanAct) {
      var selectedPiece = board[selected.y] && board[selected.y][selected.x];
      if (!selectedPiece || E.sideOf(selectedPiece) !== state.turn) {
        selected = null;
      } else {
        Rules.generateLegalMoves(board, state.turn).forEach(function (m) {
          if (m.from.x === selected.x && m.from.y === selected.y) targetMap[m.to.x + ',' + m.to.y] = true;
        });
      }
    }

    function addMark(x, y, cls) {
      var mark = document.createElement('span');
      mark.className = 'xq-lastmark ' + cls;
      mark.style.left = posX(x);
      mark.style.top = posY(y);
      fr.appendChild(mark);
    }
    if (state.lastMove) {
      addMark(state.lastMove.from.x, state.lastMove.from.y, 'xq-lastmark--from');
      addMark(state.lastMove.to.x, state.lastMove.to.y, 'xq-lastmark--to');
    }

    for (var y = 0; y < 10; y += 1) {
      for (var x = 0; x < 9; x += 1) {
        var piece = board[y][x];
        var key = x + ',' + y;
        if (!piece) {
          if (targetMap[key]) {
            var hit = document.createElement('button');
            hit.type = 'button';
            hit.className = 'xq-hit is-hint';
            hit.style.left = posX(x);
            hit.style.top = posY(y);
            hit.setAttribute('data-x', String(x));
            hit.setAttribute('data-y', String(y));
            hit.setAttribute('aria-label', '走到第 ' + (x + 1) + ' 路，第 ' + (y + 1) + ' 行');
            fr.appendChild(hit);
          }
          continue;
        }
        var side = E.sideOf(piece);
        var selectable = humanCanAct && side === state.turn;
        var isTarget = !!targetMap[key];
        var isSelected = !!(selected && selected.x === x && selected.y === y);
        var interactive = selectable || isTarget;
        // 每一枚棋子始终可见；只有当前可以行动的一方才是按钮，其余为静态棋徽。
        var pieceEl = document.createElement(interactive ? 'button' : 'div');
        if (interactive) {
          pieceEl.type = 'button';
          pieceEl.setAttribute('data-x', String(x));
          pieceEl.setAttribute('data-y', String(y));
          pieceEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        } else {
          pieceEl.setAttribute('role', 'img');
        }
        pieceEl.className = 'xq-piece xq-piece--' + (side === 'r' ? 'red' : 'black') + (isSelected ? ' is-selected' : '') + (isTarget ? ' is-target' : '') + (interactive ? ' is-actionable' : '');
        pieceEl.style.left = posX(x);
        pieceEl.style.top = posY(y);
        pieceEl.setAttribute('aria-label', sideLabel(side) + E.pieceName(piece) + '，第 ' + (x + 1) + ' 路，第 ' + (y + 1) + ' 行' +
          (isSelected ? '，已选中' : isTarget ? '，可吃掉' : selectable ? '，点击选中' : ''));
        pieceEl.textContent = E.pieceName(piece);
        fr.appendChild(pieceEl);
      }
    }
    el.layer.replaceChildren(fr);
  }

  function renderStatus() {
    if (!state) return;
    var ai = state.mode === 'ai';
    var redActive = state.status === 'playing' && state.turn === 'r';
    var blackActive = state.status === 'playing' && state.turn === 'b';
    var redName = ai ? '你' : '红方';
    var redSub = ai ? '红方 · 先手' : '先手';
    var blackName = ai ? '电脑' : '黑方';
    var blackSub = ai ? '黑方 · ' + LEVELS[state.level].name : '后手';
    var html = '<div class="xq-players">' +
      '<div class="xq-player' + (redActive ? ' is-active' : '') + '">' +
        '<span class="xq-mini xq-mini--red" aria-hidden="true">帅</span>' +
        '<span class="xq-player-text"><strong>' + redName + '</strong><small>' + redSub + '</small></span>' +
      '</div>' +
      '<span class="xq-versus" aria-hidden="true">对</span>' +
      '<div class="xq-player' + (blackActive ? ' is-active' : '') + '">' +
        '<span class="xq-mini xq-mini--black" aria-hidden="true">将</span>' +
        '<span class="xq-player-text"><strong>' + blackName + '</strong><small>' + blackSub + '</small></span>' +
      '</div>' +
    '</div>';

    var markClass = 'is-result';
    var title = '';
    var detail = '';
    var selectedPiece = selected && state.board[selected.y] ? state.board[selected.y][selected.x] : '';
    var selectedName = selectedPiece ? sideLabel(state.turn) + E.pieceName(selectedPiece) : '';

    if (state.status === 'won' && state.result) {
      var winner = state.result.winner;
      var winnerName = sideLabel(winner);
      var loserName = sideLabel(E.other(winner));
      var checkmate = state.result.reason === '将死';
      if (ai) {
        if (winner === 'r') {
          title = '你赢了';
          detail = checkmate ? '黑方被将死，红方拿下这一局。' : '黑方无子可动，红方困毙对手。';
        } else {
          title = '电脑胜出';
          detail = checkmate ? '红方被将死，再来一局试试看。' : '红方无子可动（困毙），再来一局试试看。';
        }
      } else {
        title = winnerName + '胜';
        detail = checkmate ? loserName + '被将死，' + winnerName + '拿下这一局。' : loserName + '无子可动，' + winnerName + '困毙对手获胜。';
      }
    } else if (state.status === 'draw') {
      title = '和棋';
      detail = state.result && state.result.reason === 'threefold'
        ? '同一局面出现三次，双方握手言和。'
        : '连续六十回合没有吃子，双方握手言和。';
    } else if (state.thinking) {
      markClass = 'is-thinking';
      title = '电脑正在思考…';
      detail = '正在推演黑方的下一步，稍等片刻。';
    } else if (redActive && ai) {
      markClass = 'is-red';
      title = '轮到你走棋';
      detail = selectedName
        ? '已选中' + selectedName + '，请点击棋盘上的高亮落点。'
        : (state.history.length === 0 ? '执红先行，点击红方棋子，再选择落点。' : '红方行棋，点击一枚红子查看可走的位置。');
    } else if (blackActive && !ai) {
      markClass = 'is-black';
      title = '黑方行棋';
      detail = selectedName
        ? '已选中' + selectedName + '，请选择一处高亮落点。'
        : (state.history.length === 0 ? '红方先行；现在请点击棋子，再选择落点。' : '轮到黑方，点击棋子查看可走的位置。');
    } else {
      markClass = 'is-red';
      title = '红方行棋';
      detail = selectedName
        ? '已选中' + selectedName + '，请选择一处高亮落点。'
        : (state.history.length === 0 ? '红方先行，点击棋子，再选择落点。' : '轮到红方，点击棋子查看可走的位置。');
    }

    html += '<div class="xq-status-main">' +
      '<span class="xq-status-mark ' + markClass + '" aria-hidden="true"></span>' +
      '<div class="xq-status-copy"><h2 class="xq-status-title">' + title + '</h2><p class="xq-status-detail">' + detail + '</p></div>' +
    '</div>';
    el.status.innerHTML = html;
  }

  function capturedHtml(list) {
    if (!list.length) return '<span class="xq-captured-empty">尚无斩获</span>';
    return list.map(function (piece) {
      var side = E.sideOf(piece);
      return '<span class="xq-trophy xq-trophy--' + (side === 'r' ? 'red' : 'black') + '" title="' + sideLabel(side) + escapeHtml(E.pieceName(piece)) + '">' + escapeHtml(E.pieceName(piece)) + '</span>';
    }).join('');
  }

  function renderRecord() {
    el.count.textContent = state.history.length + ' 步';
    el.capRed.innerHTML = capturedHtml(state.capturedBy.r);
    el.capBlack.innerHTML = capturedHtml(state.capturedBy.b);

    if (!state.history.length) {
      el.log.innerHTML = '<p class="xq-log-empty">棋谱会从第一步开始，<br>安静地记在这里。</p>';
      return;
    }
    var out = '';
    for (var i = 0; i < state.history.length; i += 2) {
      var red = state.history[i];
      var black = state.history[i + 1];
      var redLatest = i === state.history.length - 1;
      var blackLatest = i + 1 === state.history.length - 1;
      out += '<div class="xq-round">' +
        '<span class="xq-round-no">' + String(i / 2 + 1).padStart(2, '0') + '</span>' +
        '<span class="xq-move xq-move--red' + (redLatest ? ' is-latest' : '') + '">' + (red ? escapeHtml(red.notation) : '·') + '</span>' +
        '<span class="xq-move ' + (black ? 'xq-move--black' : 'xq-move--empty') + (blackLatest ? ' is-latest' : '') + '">' + (black ? escapeHtml(black.notation) : '·') + '</span>' +
      '</div>';
    }
    el.log.innerHTML = out;
    el.log.scrollTop = el.log.scrollHeight;
  }

  function render() {
    if (!state) return;
    renderControls();
    renderBoard();
    renderStatus();
    renderRecord();
  }

  /* ---------- 恢复本机存档 ---------- */

  function isValidSaved(data) {
    if (!data || typeof data !== 'object' || data.version !== 1) return false;
    if (!Array.isArray(data.board) || data.board.length !== 10) return false;
    for (var y = 0; y < 10; y += 1) {
      if (typeof data.board[y] !== 'string' || data.board[y].length !== 9) return false;
      for (var x = 0; x < 9; x += 1) {
        if (PIECE_CHARS.indexOf(data.board[y][x]) === -1) return false;
      }
    }
    var flat = data.board.join('');
    var kings = { r: 0, b: 0 };
    for (var i = 0; i < flat.length; i += 1) {
      if (flat[i] === 'K') kings.r += 1;
      if (flat[i] === 'k') kings.b += 1;
    }
    if (kings.r !== 1 || kings.b !== 1) return false;
    if (data.turn !== 'r' && data.turn !== 'b') return false;
    if (data.mode !== 'ai' && data.mode !== 'local') return false;
    if (!LEVELS[data.level]) return false;
    if (!Array.isArray(data.history) || data.history.length > 5000) return false;
    for (var h = 0; h < data.history.length; h += 1) {
      var item = data.history[h];
      if (!item || typeof item !== 'object') return false;
      if (!isCoord(item.from) || !isCoord(item.to)) return false;
      if (item.side !== (h % 2 === 0 ? 'r' : 'b')) return false;
      if (typeof item.notation !== 'string' || item.notation.length > 40) return false;
      if (typeof item.captured !== 'string' || (item.captured && (item.captured.length !== 1 || PIECE_CHARS.indexOf(item.captured) === -1))) return false;
      if (!Number.isInteger(item.halfmoveBefore) || item.halfmoveBefore < 0 || item.halfmoveBefore > 100000) return false;
    }
    if (!Number.isInteger(data.halfmove) || data.halfmove < 0 || data.halfmove > 100000) return false;
    if (!data.positions || typeof data.positions !== 'object' || Array.isArray(data.positions)) return false;
    var positionEntries = Object.entries(data.positions);
    if (positionEntries.length > 5000) return false;
    for (var p = 0; p < positionEntries.length; p += 1) {
      var key = positionEntries[p][0];
      var count = positionEntries[p][1];
      if (typeof key !== 'string' || key.length > 250 || !Number.isInteger(count) || count < 1 || count > 1000) return false;
    }
    if (data.status !== 'playing' && data.status !== 'won' && data.status !== 'draw') return false;
    if (data.status === 'playing') {
      if (data.result !== null) return false;
    } else {
      var result = data.result;
      if (!result || typeof result !== 'object') return false;
      if (result.winner !== null && result.winner !== 'r' && result.winner !== 'b') return false;
      if (typeof result.reason !== 'string' || result.reason.length > 40) return false;
    }
    if (data.lastMove !== null) {
      if (!data.lastMove || !isCoord(data.lastMove.from) || !isCoord(data.lastMove.to)) return false;
    }
    return true;
  }

  function restoreState(data) {
    var positions = Object.create(null);
    Object.keys(data.positions).forEach(function (key) { positions[key] = data.positions[key]; });
    var capturedBy = { r: [], b: [] };
    var history = data.history.map(function (h) {
      if (h.captured) capturedBy[h.side].push(h.captured);
      return {
        from: { x: h.from.x, y: h.from.y }, to: { x: h.to.x, y: h.to.y }, side: h.side,
        captured: h.captured, notation: h.notation, halfmoveBefore: h.halfmoveBefore
      };
    });
    return {
      board: data.board.map(function (row) { return row.split(''); }), turn: data.turn,
      mode: data.mode, level: data.level, history: history, halfmove: data.halfmove,
      positions: positions, lastMove: data.lastMove ? { from: { x: data.lastMove.from.x, y: data.lastMove.from.y }, to: { x: data.lastMove.to.x, y: data.lastMove.to.y } } : null,
      status: data.status, result: data.result ? { winner: data.result.winner, reason: data.result.reason } : null,
      capturedBy: capturedBy, thinking: false
    };
  }

  async function boot() {
    var savedPrefs = null;
    var savedGame = null;
    try { savedPrefs = await SDK.storage.get('prefs', null); } catch (error) { savedPrefs = null; }
    if (savedPrefs && (savedPrefs.mode === 'ai' || savedPrefs.mode === 'local') && LEVELS[savedPrefs.level]) {
      prefs.mode = savedPrefs.mode;
      prefs.level = savedPrefs.level;
    }
    try { savedGame = await SDK.storage.get('game', null); } catch (error) { savedGame = null; }
    if (savedGame && isValidSaved(savedGame)) {
      state = restoreState(savedGame);
      prefs.mode = state.mode;
      prefs.level = state.level;
      render();
      scheduleAi();
    } else {
      startNewGame(true);
    }
  }

  /* ---------- 绑定事件 ---------- */

  el.newBtn.addEventListener('click', function () { startNewGame(true); });
  el.undoBtn.addEventListener('click', undoMove);
  el.layer.addEventListener('click', function (event) {
    var target = event.target.closest ? event.target.closest('[data-x][data-y]') : null;
    if (!target) return;
    var x = Number(target.getAttribute('data-x'));
    var y = Number(target.getAttribute('data-y'));
    if (Number.isInteger(x) && Number.isInteger(y)) onSquareClick(x, y);
  });
  el.modeGroup.addEventListener('click', function (event) {
    var target = event.target.closest ? event.target.closest('[data-mode]') : null;
    if (target) onModeClick(target.getAttribute('data-mode'));
  });
  el.levelGroup.addEventListener('click', function (event) {
    var target = event.target.closest ? event.target.closest('[data-level]') : null;
    if (target) onLevelClick(target.getAttribute('data-level'));
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && selected) {
      selected = null;
      render();
    }
  });
  window.addEventListener('pagehide', function () { cancelAi(); });
  window.addEventListener('pageshow', function () {
    if (state && state.status === 'playing' && !state.thinking && state.mode === 'ai' && state.turn === 'b') scheduleAi();
  });

  boot().catch(function (error) {
    console.warn('[中国象棋] 启动时遇到问题，已开始新对局：', error);
    startNewGame(true);
  });
})();
