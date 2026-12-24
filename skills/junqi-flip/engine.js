/*
 * 军棋 · 翻翻棋 —— 纯规则引擎（不依赖 DOM，可在浏览器与 Node 中共用）。
 * 棋盘 4 行 × 8 列：每方 16 枚暗置子，红方先手。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JunqiEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ROWS = 4;
  var COLS = 8;
  var SIZE = ROWS * COLS;
  var MAX_NOCAPTURE_PLIES = 60;
  var SIDES = ['red', 'blue'];
  var SIDE_LABEL = { red: '红方', blue: '蓝方' };

  // 轻量 4×8 翻翻棋的兵种构成：每方 16 枚。rank 越大军衔越高；特殊兵种 rank 为 0 或负数。
  var KIND_LIST = [
    { kind: 'siling', label: '司令', short: '司', rank: 9, count: 1, movable: true, value: 110 },
    { kind: 'junzhang', label: '军长', short: '军', rank: 8, count: 1, movable: true, value: 85 },
    { kind: 'shizhang', label: '师长', short: '师', rank: 7, count: 1, movable: true, value: 65 },
    { kind: 'lvzhang', label: '旅长', short: '旅', rank: 6, count: 1, movable: true, value: 50 },
    { kind: 'tuanzhang', label: '团长', short: '团', rank: 5, count: 1, movable: true, value: 38 },
    { kind: 'yingzhang', label: '营长', short: '营', rank: 4, count: 1, movable: true, value: 29 },
    { kind: 'lianzhang', label: '连长', short: '连', rank: 3, count: 2, movable: true, value: 21 },
    { kind: 'paizhang', label: '排长', short: '排', rank: 2, count: 2, movable: true, value: 14 },
    { kind: 'gongbing', label: '工兵', short: '工', rank: 1, count: 2, movable: true, value: 17 },
    { kind: 'bomb', label: '炸弹', short: '炸', rank: 0, count: 1, movable: true, value: 34 },
    { kind: 'mine', label: '地雷', short: '雷', rank: -1, count: 2, movable: false, value: 22 },
    { kind: 'flag', label: '军旗', short: '旗', rank: -2, count: 1, movable: false, value: 5000 }
  ];

  var KINDS = {};
  KIND_LIST.forEach(function (item) { KINDS[item.kind] = item; });

  var serial = 0;

  function createPiece(side, kind, revealed) {
    if (SIDES.indexOf(side) === -1) throw new Error('未知的阵营：' + side);
    var info = KINDS[kind];
    if (!info) throw new Error('未知的兵种：' + kind);
    serial += 1;
    return {
      id: side + '-' + kind + '-' + serial,
      side: side,
      kind: kind,
      label: info.label,
      rank: info.rank,
      movable: info.movable,
      revealed: revealed !== false
    };
  }

  function emptyCaptured() {
    return { red: {}, blue: {} };
  }

  function shuffle(list, rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    for (var i = list.length - 1; i > 0; i -= 1) {
      var j = Math.floor(rand() * (i + 1));
      var tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function createInitialState(rng) {
    var pieces = [];
    SIDES.forEach(function (side) {
      KIND_LIST.forEach(function (info) {
        for (var i = 0; i < info.count; i += 1) pieces.push(createPiece(side, info.kind, false));
      });
    });
    shuffle(pieces, rng);
    return {
      version: 1,
      board: pieces,
      turn: 'red',
      status: 'playing',
      winner: null,
      reason: null,
      plies: 0,
      noCapturePlies: 0,
      captured: emptyCaptured(),
      lastAction: null,
      log: [
        { type: 'system', side: null, text: '洗牌完毕，32 枚棋子已暗置。红方先行，请翻开一枚暗子。', cells: [] }
      ]
    };
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  /** 只校验存档的结构与基础一致性，不信任外部数据。 */
  function isValidState(state) {
    if (!state || typeof state !== 'object') return false;
    if (!Array.isArray(state.board) || state.board.length !== SIZE) return false;
    if (SIDES.indexOf(state.turn) === -1) return false;
    if (['playing', 'won', 'draw'].indexOf(state.status) === -1) return false;
    if (state.status === 'won' && SIDES.indexOf(state.winner) === -1) return false;
    if (!state.captured || typeof state.captured !== 'object') return false;
    if (!Array.isArray(state.log)) return false;
    var counts = { red: {}, blue: {} };
    var ids = {};
    for (var i = 0; i < SIZE; i += 1) {
      var piece = state.board[i];
      if (piece === null) continue;
      if (!piece || typeof piece !== 'object') return false;
      if (SIDES.indexOf(piece.side) === -1 || !KINDS[piece.kind]) return false;
      if (typeof piece.revealed !== 'boolean' || typeof piece.id !== 'string' || ids[piece.id]) return false;
      ids[piece.id] = true;
      counts[piece.side][piece.kind] = (counts[piece.side][piece.kind] || 0) + 1;
    }
    for (var s = 0; s < SIDES.length; s += 1) {
      var side = SIDES[s];
      var captured = state.captured[side];
      if (!captured || typeof captured !== 'object') return false;
      var kinds = Object.keys(captured).concat(Object.keys(counts[side]));
      var seen = {};
      for (var k = 0; k < kinds.length; k += 1) {
        var kind = kinds[k];
        if (seen[kind]) continue;
        seen[kind] = true;
        if (!KINDS[kind]) return false;
        var n = (captured[kind] || 0) + (counts[side][kind] || 0);
        if (n !== KINDS[kind].count) return false;
      }
    }
    return true;
  }

  function neighbors(index) {
    var r = Math.floor(index / COLS);
    var c = index % COLS;
    var list = [];
    if (r > 0) list.push(index - COLS);
    if (r < ROWS - 1) list.push(index + COLS);
    if (c > 0) list.push(index - 1);
    if (c < COLS - 1) list.push(index + 1);
    return list;
  }

  function isMovable(piece) {
    return !!(piece && KINDS[piece.kind] && KINDS[piece.kind].movable);
  }

  /**
   * 返回当前行动方所有合法动作。
   * flip 明子不可被吃；只能翻开暗子，或把已亮的己方子走一格/吃相邻已亮敌子。
   */
  function legalActions(state, side) {
    var actor = side || state.turn;
    if (state.status !== 'playing' || state.turn !== actor) return [];
    var actions = [];
    var board = state.board;
    var i;
    for (i = 0; i < SIZE; i += 1) {
      var dark = board[i];
      if (dark && !dark.revealed) actions.push({ type: 'flip', to: i });
    }
    for (i = 0; i < SIZE; i += 1) {
      var piece = board[i];
      if (!piece || !piece.revealed || piece.side !== actor || !isMovable(piece)) continue;
      var cells = neighbors(i);
      for (var n = 0; n < cells.length; n += 1) {
        var target = board[cells[n]];
        if (!target) actions.push({ type: 'move', from: i, to: cells[n] });
        else if (target.revealed && target.side !== actor) actions.push({ type: 'attack', from: i, to: cells[n] });
      }
    }
    return actions;
  }

  /**
   * 结算一次攻击（双方均为已亮子）。
   * outcome: attacker=攻方存活并占格；defender=攻方阵亡、守方留格；both=同归于尽；flag=夺旗，攻方立即获胜。
   */
  function resolveCombat(attacker, defender) {
    var a = attacker.kind;
    var d = defender.kind;
    if (!KINDS[a] || !KINDS[d]) throw new Error('未知的兵种。');
    if (!KINDS[a].movable) throw new Error('地雷与军旗不能发起攻击。');
    if (d === 'flag') {
      return { outcome: 'flag', attackerDies: a === 'bomb', defenderDies: true };
    }
    if (a === 'bomb' || d === 'bomb') {
      return { outcome: 'both', attackerDies: true, defenderDies: true };
    }
    if (d === 'mine') {
      if (a === 'gongbing') return { outcome: 'attacker', attackerDies: false, defenderDies: true };
      return { outcome: 'defender', attackerDies: true, defenderDies: false };
    }
    var ra = KINDS[a].rank;
    var rd = KINDS[d].rank;
    if (ra > rd) return { outcome: 'attacker', attackerDies: false, defenderDies: true };
    if (ra < rd) return { outcome: 'defender', attackerDies: true, defenderDies: false };
    return { outcome: 'both', attackerDies: true, defenderDies: true };
  }

  function battleText(side, attacker, defender, result) {
    var me = SIDE_LABEL[side];
    var foe = SIDE_LABEL[defender.side];
    if (result.outcome === 'flag') {
      return me + '「' + attacker.label + '」夺得' + foe + '军旗！' + me + '获胜。';
    }
    if (result.outcome === 'both') {
      return me + '「' + attacker.label + '」与' + foe + '「' + defender.label + '」同归于尽。';
    }
    if (result.outcome === 'attacker') {
      if (defender.kind === 'mine') return me + '「' + attacker.label + '」排除了' + foe + '的地雷。';
      return me + '「' + attacker.label + '」吃掉了' + foe + '「' + defender.label + '」。';
    }
    return me + '「' + attacker.label + '」不敌' + foe + '「' + defender.label + '」，' + me + '折损一子。';
  }

  function addLog(state, entry) {
    state.log.unshift(entry);
    if (state.log.length > 80) state.log.length = 80;
  }

  /** 执行一个合法动作，返回全新的状态（不修改入参）。 */
  function applyAction(state, action) {
    if (!state || state.status !== 'playing') throw new Error('对局已结束，不能继续落子。');
    if (!action || typeof action !== 'object') throw new Error('无效的动作。');
    var actor = state.turn;
    var legal = legalActions(state, actor);
    var match = null;
    for (var i = 0; i < legal.length; i += 1) {
      var a = legal[i];
      if (a.type === action.type && a.to === action.to && (a.type === 'flip' || a.from === action.from)) { match = a; break; }
    }
    if (!match) throw new Error('该动作不符合当前棋局规则。');

    var next = cloneState(state);
    var board = next.board;
    var actorLabel = SIDE_LABEL[actor];
    var entry;
    var last;

    if (match.type === 'flip') {
      var dark = board[match.to];
      dark.revealed = true;
      entry = {
        type: 'flip', side: actor, cells: [match.to],
        text: actorLabel + '翻开了' + SIDE_LABEL[dark.side] + '「' + dark.label + '」。'
      };
      last = { type: 'flip', side: actor, to: match.to, cells: [match.to], kind: dark.kind };
      next.noCapturePlies += 1;
    } else if (match.type === 'move') {
      var mover = board[match.from];
      board[match.to] = mover;
      board[match.from] = null;
      entry = { type: 'move', side: actor, cells: [match.from, match.to], text: actorLabel + '移动「' + mover.label + '」。' };
      last = { type: 'move', side: actor, from: match.from, to: match.to, cells: [match.from, match.to], kind: mover.kind };
      next.noCapturePlies += 1;
    } else {
      var attacker = board[match.from];
      var defender = board[match.to];
      var result = resolveCombat(attacker, defender);
      entry = { type: 'battle', side: actor, cells: [match.from, match.to], text: battleText(actor, attacker, defender, result) };
      last = {
        type: 'battle', side: actor, from: match.from, to: match.to, cells: [match.from, match.to],
        kind: attacker.kind, outcome: result.outcome
      };
      board[match.from] = null;
      if (result.defenderDies) {
        next.captured[defender.side][defender.kind] = (next.captured[defender.side][defender.kind] || 0) + 1;
        board[match.to] = null;
      }
      if (result.attackerDies) {
        next.captured[attacker.side][attacker.kind] = (next.captured[attacker.side][attacker.kind] || 0) + 1;
      }
      if (!result.attackerDies && result.defenderDies) board[match.to] = attacker;
      next.noCapturePlies = 0;
      if (result.outcome === 'flag') {
        next.status = 'won';
        next.winner = actor;
        next.reason = 'flag';
      }
    }

    next.plies += 1;
    next.lastAction = last;
    addLog(next, entry);

    if (next.status === 'playing') {
      next.turn = actor === 'red' ? 'blue' : 'red';
      if (legalActions(next, next.turn).length === 0) {
        next.status = 'won';
        next.winner = actor;
        next.reason = 'no-actions';
        addLog(next, {
          type: 'system', side: null, cells: [],
          text: SIDE_LABEL[next.turn] + '已无子可动，' + SIDE_LABEL[actor] + '获胜。'
        });
      } else if (next.noCapturePlies >= MAX_NOCAPTURE_PLIES) {
        next.status = 'draw';
        next.winner = null;
        next.reason = 'draw';
        addLog(next, {
          type: 'system', side: null, cells: [],
          text: '连续 ' + MAX_NOCAPTURE_PLIES + ' 个半回合未发生战斗，本局和棋。'
        });
      }
    }
    return next;
  }

  /** 双方剩余、明置与暗置数量。 */
  function remainingCounts(state) {
    var out = {};
    SIDES.forEach(function (side) {
      out[side] = { total: 0, hidden: 0, revealed: 0 };
    });
    state.board.forEach(function (piece) {
      if (!piece) return;
      out[piece.side].total += 1;
      if (piece.revealed) out[piece.side].revealed += 1;
      else out[piece.side].hidden += 1;
    });
    return out;
  }

  /**
   * 某一方尚未翻开（暗置）的兵种多重集。
   * = 初始构成 − 仍在盘面上的明子 − 已折损的子。
   * AI 只依赖这份公开可推算的信息，不查看暗置棋子的身份与位置。
   */
  function hiddenKindStats(state, side) {
    if (SIDES.indexOf(side) === -1) throw new Error('未知的阵营：' + side);
    var lists = [];
    KIND_LIST.forEach(function (info) {
      var revealedOnBoard = 0;
      var captured = state.captured[side][info.kind] || 0;
      state.board.forEach(function (piece) {
        if (piece && piece.side === side && piece.kind === info.kind && piece.revealed) revealedOnBoard += 1;
      });
      var hidden = info.count - revealedOnBoard - captured;
      if (hidden > 0) lists.push({ kind: info.kind, label: info.label, count: hidden });
    });
    return lists;
  }

  return Object.freeze({
    ROWS: ROWS,
    COLS: COLS,
    SIZE: SIZE,
    MAX_NOCAPTURE_PLIES: MAX_NOCAPTURE_PLIES,
    SIDES: SIDES,
    SIDE_LABEL: SIDE_LABEL,
    KIND_LIST: KIND_LIST,
    KINDS: KINDS,
    createPiece: createPiece,
    createInitialState: createInitialState,
    cloneState: cloneState,
    isValidState: isValidState,
    neighbors: neighbors,
    isMovable: isMovable,
    legalActions: legalActions,
    resolveCombat: resolveCombat,
    applyAction: applyAction,
    remainingCounts: remainingCounts,
    hiddenKindStats: hiddenKindStats
  });
});
