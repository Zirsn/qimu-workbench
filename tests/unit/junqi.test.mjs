import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../../skills/junqi-flip/engine.js');
const A = require('../../skills/junqi-flip/ai.js');

function seeded(seed) {
  let value = seed >>> 0;
  return function next() {
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function placePiece(board, at, side, kind) {
  const from = board.findIndex((piece) => piece && piece.side === side && piece.kind === kind);
  assert.ok(from >= 0, `棋盘上应存在 ${side}/${kind}`);
  [board[at], board[from]] = [board[from], board[at]];
  board[at].revealed = true;
  return board[at];
}

function sameAction(a, b) {
  return a.type === b.type && a.to === b.to && (a.type === 'flip' || a.from === b.from);
}

test('翻翻棋：初始局面 4×8、双方各 16 枚且全部暗置', () => {
  assert.equal(E.ROWS, 4);
  assert.equal(E.COLS, 8);
  assert.equal(E.SIZE, 32);
  assert.equal(E.MAX_NOCAPTURE_PLIES, 60);
  assert.equal(E.KIND_LIST.reduce((sum, item) => sum + item.count, 0), 16, '每方兵种数量合计应为 16');

  const state = E.createInitialState(seeded(2026));
  assert.equal(state.board.length, 32);
  assert.equal(E.isValidState(state), true);
  assert.equal(state.turn, 'red');
  assert.equal(state.status, 'playing');
  assert.equal(state.plies, 0);
  assert.equal(state.noCapturePlies, 0);
  assert.deepEqual(E.remainingCounts(state), { red: { total: 16, revealed: 0, hidden: 16 }, blue: { total: 16, revealed: 0, hidden: 16 } });
  for (const side of ['red', 'blue']) {
    assert.equal(state.board.filter((piece) => piece.side === side).length, 16);
    assert.equal(state.board.filter((piece) => piece.side === side && piece.kind === 'flag').length, 1);
    assert.equal(state.board.filter((piece) => piece.side === side && piece.kind === 'mine').length, 2);
    assert.equal(state.board.filter((piece) => piece.side === side && piece.kind === 'gongbing').length, 2);
  }
  const kinds = E.hiddenKindStats(state, 'red');
  assert.equal(kinds.reduce((sum, item) => sum + item.count, 0), 16);
  assert.equal(state.log.length, 1);
  assert.match(state.log[0].text, /32 枚棋子已暗置/);

  const sameShuffle = E.createInitialState(seeded(2026));
  assert.deepEqual(sameShuffle.board.map((piece) => `${piece.side}:${piece.kind}`), state.board.map((piece) => `${piece.side}:${piece.kind}`));
  assert.notDeepEqual(E.createInitialState(seeded(7)).board.map((piece) => `${piece.side}:${piece.kind}`), state.board.map((piece) => `${piece.side}:${piece.kind}`));
});

test('翻翻棋：开局只能翻暗子，翻子切换行动方且不修改原状态', () => {
  const state = E.createInitialState(seeded(11));
  const legal = E.legalActions(state, 'red');
  assert.equal(legal.length, 32);
  assert.ok(legal.every((action) => action.type === 'flip'));
  assert.deepEqual(E.legalActions(state, 'blue'), []);
  assert.deepEqual(E.neighbors(0), [8, 1]);
  assert.deepEqual(E.neighbors(31), [23, 30]);
  assert.deepEqual(E.neighbors(10), [2, 18, 9, 11]);

  const snapshot = JSON.stringify(state);
  const flip = legal[3];
  const next = E.applyAction(state, flip);
  assert.equal(JSON.stringify(state), snapshot, 'applyAction 必须是纯函数');
  assert.equal(next.turn, 'blue');
  assert.equal(next.status, 'playing');
  assert.equal(next.plies, 1);
  assert.equal(next.noCapturePlies, 1);
  assert.equal(next.board[flip.to].revealed, true);
  assert.equal(next.lastAction.type, 'flip');
  assert.equal(next.lastAction.to, flip.to);
  assert.equal(next.lastAction.side, 'red');
  assert.equal(next.log[0].side, 'red');
  assert.match(next.log[0].text, /红方翻开了(红方|蓝方)「.+?」/);
  assert.equal(E.isValidState(next), true);
  const after = E.remainingCounts(next);
  assert.equal(after.red.total + after.blue.total, 32);
  assert.equal(after.red.revealed + after.blue.revealed, 1);
  const hiddenRed = E.hiddenKindStats(next, 'red').reduce((sum, item) => sum + item.count, 0);
  const hiddenBlue = E.hiddenKindStats(next, 'blue').reduce((sum, item) => sum + item.count, 0);
  assert.equal(hiddenRed + hiddenBlue, 31);
  assert.throws(() => E.applyAction(state, { type: 'move', from: 0, to: 1 }), /不符合当前棋局规则/);
});

test('翻翻棋：存档校验拒绝坏数据', () => {
  const state = E.createInitialState(seeded(5));
  assert.equal(E.isValidState(null), false);
  assert.equal(E.isValidState({}), false);
  assert.equal(E.isValidState({ ...state, board: state.board.slice(1) }), false);
  assert.equal(E.isValidState({ ...state, turn: 'green' }), false);
  assert.equal(E.isValidState({ ...state, status: 'paused' }), false);
  assert.equal(E.isValidState({ ...state, status: 'won', winner: null }), false);
  assert.equal(E.isValidState({ ...state, captured: null }), false);

  const invalidPiece = E.cloneState(state);
  invalidPiece.board[0].kind = 'unknown';
  assert.equal(E.isValidState(invalidPiece), false);
  const duplicateId = E.cloneState(state);
  duplicateId.board[1].id = duplicateId.board[0].id;
  assert.equal(E.isValidState(duplicateId), false);
  const wrongCount = E.cloneState(state);
  wrongCount.captured.red.flag = 1;
  assert.equal(E.isValidState(wrongCount), false, '场上的军旗和已损军旗合计必须正好 1 枚');
  assert.equal(E.isValidState(E.applyAction(state, E.legalActions(state, 'red')[0])), true);
});

test('翻翻棋：大吃小、同级同归于尽、炸弹对子、工兵排雷、地雷不可移动', () => {
  const piece = E.createPiece;
  const check = (a, d, outcome, attackerDies, defenderDies) => {
    const result = E.resolveCombat(piece('red', a), piece('blue', d));
    assert.deepEqual(result, { outcome, attackerDies, defenderDies }, `${a} 攻击 ${d}`);
  };
  check('siling', 'junzhang', 'attacker', false, true);
  check('lvzhang', 'junzhang', 'defender', true, false);
  check('paizhang', 'paizhang', 'both', true, true);
  check('bomb', 'siling', 'both', true, true);
  check('siling', 'bomb', 'both', true, true);
  check('bomb', 'mine', 'both', true, true);
  check('gongbing', 'mine', 'attacker', false, true);
  check('siling', 'mine', 'defender', true, false);
  check('gongbing', 'flag', 'flag', false, true);
  check('siling', 'flag', 'flag', false, true);
  check('bomb', 'flag', 'flag', true, true);
  assert.throws(() => E.resolveCombat(piece('red', 'mine'), piece('blue', 'siling')), /地雷与军旗不能发起攻击/);
  assert.throws(() => E.resolveCombat(piece('red', 'flag'), piece('blue', 'siling')), /地雷与军旗不能发起攻击/);
  assert.throws(() => E.resolveCombat(piece('red', 'kat'), piece('blue', 'siling')), /未知的兵种/);
  assert.equal(E.isMovable(piece('red', 'mine')), false);
  assert.equal(E.isMovable(piece('red', 'flag')), false);
  assert.equal(E.isMovable(piece('red', 'gongbing')), true);
});

test('翻翻棋：移动和战斗会更新棋盘与战损，原状态保持不变', () => {
  const initial = E.createInitialState(seeded(31));
  initial.board = initial.board.map((piece) => ({ ...piece, revealed: true }));
  assert.equal(E.isValidState(initial), true);

  // 把红工兵放在 0 号格，周围清空；用一个己方相邻棋子测试移动。
  const from = initial.board.findIndex((piece) => piece.side === 'red' && piece.kind === 'gongbing');
  const empty = E.cloneState(initial);
  empty.board[0] = empty.board[from];
  empty.board[from] = null;
  for (const index of [1, 8]) empty.board[index] = null;
  const before = JSON.stringify(empty);
  const moved = E.applyAction(empty, { type: 'move', from: 0, to: 1 });
  assert.equal(JSON.stringify(empty), before);
  assert.equal(moved.board[0], null);
  assert.equal(moved.board[1].kind, 'gongbing');
  assert.equal(moved.plies, 1);
  assert.equal(moved.turn, 'blue');
  assert.equal(moved.lastAction.type, 'move');
  assert.match(moved.log[0].text, /红方移动「工兵」/);

  // 用完整初始局面重新摆位，验证吃子与同归于尽后的计数、日志和行动方。
  const battle = E.createInitialState(seeded(41));
  const redSiling = placePiece(battle.board, 0, 'red', 'siling');
  const bluePaizhang = placePiece(battle.board, 1, 'blue', 'paizhang');
  battle.board[8] = null;
  assert.equal(E.isValidState(battle), false, '清空 8 号格后总兵种数不完整（仅用于动作结算验证）');
  const won = E.applyAction(battle, { type: 'attack', from: 0, to: 1 });
  assert.equal(won.turn, 'blue');
  assert.equal(won.noCapturePlies, 0);
  assert.equal(won.board[0], null);
  assert.equal(won.board[1].id, redSiling.id);
  assert.equal(won.captured.blue.paizhang, 1);
  assert.equal(won.lastAction.outcome, 'attacker');
  assert.equal(won.log[0].type, 'battle');
  assert.match(won.log[0].text, /红方「司令」吃掉了蓝方「排长」/);
  assert.equal(battle.board[1].id, bluePaizhang.id, '入参不应被修改');

  // 工兵排雷：攻方占格、地雷进入对方战损。
  const mine = E.createInitialState(seeded(43));
  const engineer = placePiece(mine.board, 0, 'red', 'gongbing');
  placePiece(mine.board, 1, 'blue', 'mine');
  mine.board[8] = null;
  const cleared = E.applyAction(mine, { type: 'attack', from: 0, to: 1 });
  assert.equal(cleared.board[1].id, engineer.id);
  assert.equal(cleared.captured.blue.mine, 1);
  assert.equal(cleared.lastAction.outcome, 'attacker');
  assert.match(cleared.log[0].text, /红方「工兵」排除了蓝方的地雷/);

  // 普通棋子踩雷阵亡，地雷留在原格。
  const wrongMine = E.createInitialState(seeded(47));
  placePiece(wrongMine.board, 0, 'red', 'siling');
  placePiece(wrongMine.board, 1, 'blue', 'mine');
  wrongMine.board[8] = null;
  const lost = E.applyAction(wrongMine, { type: 'attack', from: 0, to: 1 });
  assert.equal(lost.board[0], null);
  assert.equal(lost.board[1].kind, 'mine');
  assert.equal(lost.captured.red.siling, 1);
  assert.equal(lost.lastAction.outcome, 'defender');
});

test('翻翻棋：夺旗立即获胜；炸弹夺旗仍判攻方获胜', () => {
  const state = E.createInitialState(seeded(51));
  placePiece(state.board, 0, 'red', 'siling');
  placePiece(state.board, 1, 'blue', 'flag');
  state.board[8] = null;
  const win = E.applyAction(state, { type: 'attack', from: 0, to: 1 });
  assert.equal(win.status, 'won');
  assert.equal(win.winner, 'red');
  assert.equal(win.reason, 'flag');
  assert.equal(win.captured.blue.flag, 1);
  assert.equal(win.board[1].kind, 'siling');
  assert.match(win.log[0].text, /夺得蓝方军旗！红方获胜/);
  assert.deepEqual(E.legalActions(win, 'blue'), []);
  assert.throws(() => E.applyAction(win, { type: 'flip', to: 2 }), /对局已结束/);

  const bombState = E.createInitialState(seeded(52));
  placePiece(bombState.board, 0, 'red', 'bomb');
  placePiece(bombState.board, 1, 'blue', 'flag');
  bombState.board[8] = null;
  const bombWin = E.applyAction(bombState, { type: 'attack', from: 0, to: 1 });
  assert.equal(bombWin.status, 'won');
  assert.equal(bombWin.winner, 'red');
  assert.equal(bombWin.board[1], null);
  assert.equal(bombWin.captured.blue.flag, 1);
  assert.equal(bombWin.captured.red.bomb, 1);
  assert.equal(bombWin.log[0].text.includes('夺得蓝方军旗'), true);
});

test('翻翻棋：无战斗 60 个半回合后判和', () => {
  const state = E.createInitialState(seeded(61));
  state.board = state.board.map((piece) => ({ ...piece, revealed: true }));
  state.board[0].revealed = false;
  state.noCapturePlies = E.MAX_NOCAPTURE_PLIES - 1;
  assert.equal(E.isValidState(state), true);
  const legal = E.legalActions(state, 'red');
  const flip = legal.find((action) => action.type === 'flip' && action.to === 0);
  assert.ok(flip, '应能翻开唯一留下的暗子');
  const atThreshold = E.applyAction(state, flip);
  assert.equal(atThreshold.noCapturePlies, 60);
  assert.equal(atThreshold.status, 'draw');
  assert.equal(atThreshold.reason, 'draw');
  assert.equal(atThreshold.winner, null);
  assert.match(atThreshold.log[0].text, /连续 60 个半回合未发生战斗，本局和棋/);
});

test('翻翻棋：三档电脑只返回合法动作，且不修改传入状态', () => {
  const state = E.createInitialState(seeded(71));
  const before = JSON.stringify(state);
  const seen = new Set();
  for (const level of ['easy', 'normal', 'hard']) {
    for (let round = 0; round < 3; round += 1) {
      const rand = seeded(100 + round);
      const action = A.chooseAction(state, 'red', level, rand);
      assert.ok(action, `${level} 应返回动作`);
      assert.ok(E.legalActions(state, 'red').some((legal) => sameAction(legal, action)), `${level} 返回的必须是合法动作`);
      assert.equal(E.isValidState(E.applyAction(state, action)), true);
      seen.add(action.to);
    }
  }
  assert.equal(JSON.stringify(state), before, '电脑思考不应改动棋局');
  assert.equal(A.chooseAction({ ...state, status: 'won', winner: 'red' }, 'blue', 'normal', seeded(1)), null);
  assert.ok(A.DIFFICULTY_INFO.easy && A.DIFFICULTY_INFO.normal && A.DIFFICULTY_INFO.hard);
  assert.ok(A.rankedActions(state, 'red', 'normal', seeded(5)).length > 0);
});
