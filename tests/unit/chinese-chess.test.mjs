import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XQ = require('../../skills/chinese-chess/engine.js');

function emptyBoard() {
  return Array(90).fill('');
}

test('象棋：初始局面完整，红黑双方各有 16 子、44 种合法走法', () => {
  const board = XQ.INITIAL_BOARD.slice();
  assert.equal(board.length, 90);
  assert.equal(board.filter(Boolean).length, 32);
  assert.equal(board.filter((piece) => piece && piece === piece.toUpperCase()).length, 16);
  assert.equal(board.filter((piece) => piece && piece === piece.toLowerCase()).length, 16);
  assert.equal(XQ.findKing(board, 'r'), 85);
  assert.equal(XQ.findKing(board, 'b'), 4);
  assert.equal(XQ.sideOf('K'), 'r');
  assert.equal(XQ.sideOf('k'), 'b');
  assert.equal(XQ.sideOf(''), null);
  assert.equal(XQ.pieceName('R'), '车');
  assert.equal(XQ.pieceName('n'), '马');
  assert.equal(XQ.evaluateRed(board), 0);

  const redMoves = XQ.generateLegalMoves(board.slice(), 'r');
  const blackMoves = XQ.generateLegalMoves(board.slice(), 'b');
  assert.equal(redMoves.length, 44);
  assert.equal(blackMoves.length, 44);
  assert.ok(redMoves.some((move) => move.from === 54 && move.to === 45));
  assert.ok(blackMoves.every((move) => typeof move.from === 'number' && typeof move.to === 'number' && move.from !== move.to));
  assert.equal(new Set(redMoves.map((move) => `${move.from}-${move.to}`)).size, redMoves.length);
});

test('象棋：记谱、落子与悔棋', () => {
  const board = XQ.INITIAL_BOARD.slice();
  const pawnMove = { from: 54, to: 45 };
  assert.equal(XQ.notateMove(board, pawnMove), '兵九进一');
  assert.equal(XQ.notateMove(board, { from: 7, to: 24 }), '马8进7');
  assert.equal(XQ.notateMove(board, { from: 64, to: 55 }), '炮八进一');
  assert.equal(XQ.notateMove(board, { from: 62, to: 53 }), '兵一进一');

  const snapshot = board.slice();
  const captured = XQ.makeMove(board, pawnMove);
  assert.equal(captured, '');
  assert.equal(board[54], '');
  assert.equal(board[45], 'P');
  assert.notDeepEqual(board, snapshot);
  XQ.undoMove(board, pawnMove, captured);
  assert.deepEqual(board, snapshot);

  let state = { board, captured: [] };
  for (const level of ['easy', 'medium', 'hard']) {
    const reply = XQ.chooseMove(state.board, 'r', { level });
    assert.ok(reply, `${level} 应返回走法`);
    const legal = XQ.generateLegalMoves(state.board, 'r');
    assert.ok(legal.some((move) => move.from === reply.from && move.to === reply.to), `${level} 走法必须在合法集合中`);
    assert.equal(typeof XQ.notateMove(state.board, reply), 'string');
    assert.ok(XQ.notateMove(state.board, reply).length >= 3);
  }
});

test('象棋：将帅照面属于被将军，红方只能应将', () => {
  const board = emptyBoard();
  board[4] = 'k';
  board[85] = 'K';
  assert.equal(XQ.isInCheck(board, 'r'), true);
  assert.equal(XQ.isInCheck(board, 'b'), true);
  assert.equal(XQ.isAttacked(board, 4, 9, 'b'), true);

  const legal = XQ.generateLegalMoves(board.slice(), 'r');
  assert.ok(legal.length > 0);
  for (const move of legal) {
    const testBoard = board.slice();
    XQ.makeMove(testBoard, move);
    assert.equal(XQ.isInCheck(testBoard, 'r'), false, `走法 ${JSON.stringify(move)} 后不应仍被将军`);
  }
  assert.ok(legal.every((move) => move.from === 85), '被将军时红帅必须离开照面线');
});

test('象棋：马腿被蹩住与象不过河', () => {
  const board = emptyBoard();
  board[4] = 'k';
  board[85] = 'K';
  board[58] = 'P';
  board[49] = 'N';
  board[40] = 'P';
  const blocked = XQ.generatePseudoMoves(board, 'r').filter((move) => move.from === 49).map((move) => move.to).sort((a, b) => a - b);
  assert.deepEqual(blocked, [38, 42, 56, 60], '上方马腿被占时不能走向 (3,3) 与 (5,3)');
  board[40] = '';
  const free = XQ.generatePseudoMoves(board, 'r').filter((move) => move.from === 49).map((move) => move.to);
  assert.ok(free.includes(30) && free.includes(32), '挪开马腿后应同时解锁上方两个落点');

  const elephantBoard = emptyBoard();
  elephantBoard[4] = 'k';
  elephantBoard[85] = 'K';
  elephantBoard[49] = 'B';
  elephantBoard[58] = 'P';
  const elephantMoves = XQ.generatePseudoMoves(elephantBoard, 'r').filter((move) => move.from === 49).map((move) => move.to).sort((a, b) => a - b);
  assert.deepEqual(elephantMoves, [65, 69], '红相从中线只能走到己方半场');
});

test('象棋：炮必须隔一个炮架才能吃子', () => {
  const board = emptyBoard();
  board[4] = 'k';
  board[85] = 'K';
  board[40] = 'R';
  board[81] = 'C';
  board[9] = 'r';
  board[45] = 'P';
  const withScreen = XQ.generatePseudoMoves(board, 'r').filter((move) => move.from === 81).map((move) => move.to);
  assert.ok(withScreen.includes(9), '有且只有一个炮架时可以打掉黑车');
  board[45] = '';
  const withoutScreen = XQ.generatePseudoMoves(board, 'r').filter((move) => move.from === 81).map((move) => move.to);
  assert.ok(!withoutScreen.includes(9), '没有炮架时不能直接吃子');
  assert.ok(withoutScreen.includes(18), '没有炮架时可以正常平移');
});

test('象棋：执行两回合合法对局后仍然保持有效局面', () => {
  const board = XQ.INITIAL_BOARD.slice();
  const legalRed = XQ.generateLegalMoves(board, 'r');
  const first = legalRed.find((move) => move.from === 54 && move.to === 45);
  const capturedByRed = XQ.makeMove(board, first);
  assert.deepEqual(board, XQ.INITIAL_BOARD.slice().map((piece, index) => {
    if (index === 54) return '';
    if (index === 45) return 'P';
    return piece;
  }));
  const reply = XQ.chooseMove(board, 'b', { level: 'easy' });
  assert.ok(reply);
  assert.ok(XQ.generateLegalMoves(board, 'b').some((move) => move.from === reply.from && move.to === reply.to));
  const capturedByBlack = XQ.makeMove(board, reply);
  assert.equal(board[first.from], '');
  assert.equal(board[reply.from], '');
  assert.equal(board.filter(Boolean).length, 32 - (capturedByRed ? 1 : 0) - (capturedByBlack ? 1 : 0));
  assert.equal(XQ.isInCheck(board, 'r'), false);
  XQ.undoMove(board, reply, capturedByBlack);
  XQ.undoMove(board, first, capturedByRed);
  assert.deepEqual(board, XQ.INITIAL_BOARD.slice());
});
