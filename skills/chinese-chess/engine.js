/*
 * 栖木 · 中国象棋引擎
 * 纯本地规则与极小化极大搜索：走法生成、将军判定、悔棋辅助、入门 / 进阶 / 棋手三档电脑。
 * 棋盘为 9 列 x 10 行，索引 = y * 9 + x；红方大写棋子位于下方（y 7–9），黑方小写位于上方（y 0–2）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.XiangqiEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RED = 'r';
  const BLACK = 'b';
  const MATE = 1000000;

  const INITIAL_BOARD = Object.freeze([
    'r', 'n', 'b', 'a', 'k', 'a', 'b', 'n', 'r',
    '', '', '', '', '', '', '', '', '',
    '', 'c', '', '', '', '', '', 'c', '',
    'p', '', 'p', '', 'p', '', 'p', '', 'p',
    '', '', '', '', '', '', '', '', '',
    '', '', '', '', '', '', '', '', '',
    'P', '', 'P', '', 'P', '', 'P', '', 'P',
    '', 'C', '', '', '', '', '', 'C', '',
    '', '', '', '', '', '', '', '', '',
    'R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'
  ]);

  const VALUES = { K: 100000, R: 900, C: 450, N: 420, B: 200, A: 200, P: 100 };
  const RED_NAMES = { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' };
  const BLACK_NAMES = { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒' };
  const RED_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const KNIGHT = [[-2, -1], [-2, 1], [2, -1], [2, 1], [-1, -2], [1, -2], [-1, 2], [1, 2]];
  const ELEPHANT = [[-2, -2], [-2, 2], [2, -2], [2, 2]];

  function inside(x, y) { return x >= 0 && x < 9 && y >= 0 && y < 10; }
  function insidePalace(side, x, y) {
    return x >= 3 && x <= 5 && (side === RED ? y >= 7 && y <= 9 : y >= 0 && y <= 2);
  }
  function other(side) { return side === RED ? BLACK : RED; }
  function sideOf(piece) { return piece ? (piece === piece.toUpperCase() ? RED : BLACK) : null; }
  function pieceName(piece) {
    if (!piece) return '';
    return piece === piece.toUpperCase() ? RED_NAMES[piece] : BLACK_NAMES[piece.toUpperCase()];
  }
  function positionKey(board, side) { return board.join('') + '|' + side; }

  function findKing(board, side) {
    const target = side === RED ? 'K' : 'k';
    for (let i = 0; i < 90; i++) if (board[i] === target) return i;
    return -1;
  }

  /** 判断 (x, y) 是否被 bySide 方攻击。只检查能攻击到九宫内的兵种，速度更快。 */
  function isAttacked(board, x, y, bySide) {
    // 车、炮、将帅照面 / 贴将
    for (let d = 0; d < 4; d++) {
      const dx = ORTHO[d][0]; const dy = ORTHO[d][1];
      let cx = x + dx; let cy = y + dy; let first = '';
      let dist = 1;
      while (inside(cx, cy)) {
        const ch = board[cy * 9 + cx];
        if (ch) {
          if (!first) {
            if (sideOf(ch) === bySide) {
              const t = ch.toUpperCase();
              if (t === 'R') return true;
              if (t === 'K' && (dx === 0 || dist === 1)) return true;
            }
            first = ch;
          } else {
            if (sideOf(ch) === bySide && ch.toUpperCase() === 'C') return true;
            break;
          }
        }
        cx += dx; cy += dy; dist++;
      }
    }
    // 马（蹩腿检查）
    for (let k = 0; k < 8; k++) {
      const ox = KNIGHT[k][0]; const oy = KNIGHT[k][1];
      const hx = x + ox; const hy = y + oy;
      if (!inside(hx, hy)) continue;
      const ch = board[hy * 9 + hx];
      if (!ch || sideOf(ch) !== bySide || ch.toUpperCase() !== 'N') continue;
      const legX = Math.abs(ox) === 2 ? hx - Math.sign(ox) : hx;
      const legY = Math.abs(oy) === 2 ? hy - Math.sign(oy) : hy;
      if (!board[legY * 9 + legX]) return true;
    }
    // 兵卒：向前一步，过河后可横走
    if (bySide === RED) {
      if (inside(x, y + 1) && board[(y + 1) * 9 + x] === 'P') return true;
      if (y <= 4) {
        if (x > 0 && board[y * 9 + x - 1] === 'P') return true;
        if (x < 8 && board[y * 9 + x + 1] === 'P') return true;
      }
    } else {
      if (inside(x, y - 1) && board[(y - 1) * 9 + x] === 'p') return true;
      if (y >= 5) {
        if (x > 0 && board[y * 9 + x - 1] === 'p') return true;
        if (x < 8 && board[y * 9 + x + 1] === 'p') return true;
      }
    }
    return false;
  }

  function isInCheck(board, side) {
    const k = findKing(board, side);
    if (k < 0) return true;
    return isAttacked(board, k % 9, Math.floor(k / 9), other(side));
  }

  function generatePseudoMoves(board, side) {
    const moves = [];
    const push = (from, x, y) => {
      if (!inside(x, y)) return;
      const to = y * 9 + x;
      const target = board[to];
      if (target && sideOf(target) === side) return;
      moves.push({ from, to });
    };
    for (let from = 0; from < 90; from++) {
      const piece = board[from];
      if (!piece || sideOf(piece) !== side) continue;
      const x = from % 9; const y = Math.floor(from / 9); const type = piece.toUpperCase();
      if (type === 'K') {
        for (let d = 0; d < 4; d++) {
          const nx = x + ORTHO[d][0]; const ny = y + ORTHO[d][1];
          if (insidePalace(side, nx, ny)) push(from, nx, ny);
        }
      } else if (type === 'A') {
        for (let d = 0; d < 4; d++) {
          const nx = x + DIAG[d][0]; const ny = y + DIAG[d][1];
          if (insidePalace(side, nx, ny)) push(from, nx, ny);
        }
      } else if (type === 'B') {
        for (let d = 0; d < 4; d++) {
          const dx = ELEPHANT[d][0]; const dy = ELEPHANT[d][1];
          const nx = x + dx; const ny = y + dy;
          if (!inside(nx, ny)) continue;
          if (side === RED ? ny < 5 : ny > 4) continue; // 象不过河
          if (board[(y + dy / 2) * 9 + (x + dx / 2)]) continue; // 塞象眼
          push(from, nx, ny);
        }
      } else if (type === 'N') {
        for (let k = 0; k < 8; k++) {
          const dx = KNIGHT[k][0]; const dy = KNIGHT[k][1];
          const nx = x + dx; const ny = y + dy;
          if (!inside(nx, ny)) continue;
          const legX = Math.abs(dx) === 2 ? x + Math.sign(dx) : x;
          const legY = Math.abs(dy) === 2 ? y + Math.sign(dy) : y;
          if (board[legY * 9 + legX]) continue; // 蹩马腿
          push(from, nx, ny);
        }
      } else if (type === 'R') {
        for (let d = 0; d < 4; d++) {
          let nx = x + ORTHO[d][0]; let ny = y + ORTHO[d][1];
          while (inside(nx, ny)) {
            const to = ny * 9 + nx; const target = board[to];
            if (!target) { moves.push({ from, to }); }
            else {
              if (sideOf(target) !== side) moves.push({ from, to });
              break;
            }
            nx += ORTHO[d][0]; ny += ORTHO[d][1];
          }
        }
      } else if (type === 'C') {
        for (let d = 0; d < 4; d++) {
          let nx = x + ORTHO[d][0]; let ny = y + ORTHO[d][1]; let screened = false;
          while (inside(nx, ny)) {
            const to = ny * 9 + nx; const target = board[to];
            if (!screened) {
              if (!target) moves.push({ from, to });
              else screened = true; // 炮架（不论哪一方）
            } else if (target) {
              if (sideOf(target) !== side) moves.push({ from, to });
              break;
            }
            nx += ORTHO[d][0]; ny += ORTHO[d][1];
          }
        }
      } else if (type === 'P') {
        const forward = side === RED ? -1 : 1;
        push(from, x, y + forward);
        const crossed = side === RED ? y <= 4 : y >= 5;
        if (crossed) { push(from, x - 1, y); push(from, x + 1, y); }
      }
    }
    return moves;
  }

  function generateLegalMoves(board, side) {
    const pseudo = generatePseudoMoves(board, side);
    const legal = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      const moving = board[m.from];
      const captured = board[m.to];
      board[m.to] = moving; board[m.from] = '';
      if (!isInCheck(board, side)) legal.push(m);
      board[m.from] = moving; board[m.to] = captured;
    }
    return legal;
  }

  function makeMove(board, move) {
    const captured = board[move.to];
    board[move.to] = board[move.from];
    board[move.from] = '';
    return captured || '';
  }
  function undoMove(board, move, captured) {
    board[move.from] = board[move.to];
    board[move.to] = captured || '';
  }

  /** 从红方视角评估局面（正数对红方有利）。 */
  function evaluateRed(board) {
    let score = 0;
    for (let i = 0; i < 90; i++) {
      const p = board[i];
      if (!p) continue;
      const type = p.toUpperCase(); const red = p === p.toUpperCase();
      const x = i % 9; const y = Math.floor(i / 9);
      let value = VALUES[type];
      if (type === 'P') {
        if (red) {
          value += (9 - y) * 12 + (y <= 4 ? 36 : 0) + (x === 4 ? 12 : 0);
        } else {
          value += y * 12 + (y >= 5 ? 36 : 0) + (x === 4 ? 12 : 0);
        }
      } else if (type === 'N') {
        const center = 4 - Math.abs(x - 4);
        const advance = red ? (9 - y) : y;
        value += center * 4 + (advance >= 2 && advance <= 7 ? 10 : 0);
      } else if (type === 'R') {
        value += (x >= 2 && x <= 6 ? 8 : 0);
      } else if (type === 'C') {
        value += (x === 4 ? 12 : (centerFile(x) ? 4 : 0));
      }
      score += red ? value : -value;
    }
    return score;
  }
  function centerFile(x) { return x === 1 || x === 7 || x === 4; }
  function evaluateFor(board, side) {
    const s = evaluateRed(board);
    return side === RED ? s : -s;
  }

  function orderMoves(board, moves) {
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]; const victim = board[m.to]; const attacker = board[m.from];
      let s = 0;
      if (victim) s = 10000 + VALUES[victim.toUpperCase()] * 10 - VALUES[attacker.toUpperCase()];
      m._order = s;
    }
    moves.sort((a, b) => (b._order || 0) - (a._order || 0));
  }

  function shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = array[i]; array[i] = array[j]; array[j] = t;
    }
    return array;
  }

  function now() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()); }
  function tick(ctx) {
    if ((ctx.nodes++ & 63) === 0 && now() > ctx.deadline) ctx.aborted = true;
    return ctx.aborted;
  }

  /** 静态搜索：只延伸吃子与应将，避免 AI 在兑换中看漏。 */
  function quiesce(board, side, alpha, beta, ply, ctx) {
    if (tick(ctx)) return 0;
    if (ply >= 22) return evaluateFor(board, side);
    const inCheck = isInCheck(board, side);
    if (!inCheck) {
      const stand = evaluateFor(board, side);
      if (stand >= beta) return beta;
      if (stand > alpha) alpha = stand;
    }
    let moves = generateLegalMoves(board, side);
    if (moves.length === 0) return -MATE + ply;
    if (!inCheck) {
      moves = moves.filter((m) => board[m.to] !== '');
      if (moves.length === 0) return alpha;
    }
    orderMoves(board, moves);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const moving = board[m.from]; const captured = board[m.to];
      board[m.to] = moving; board[m.from] = '';
      const score = -quiesce(board, other(side), -beta, -alpha, ply + 1, ctx);
      board[m.from] = moving; board[m.to] = captured;
      if (ctx.aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function search(board, side, depth, alpha, beta, ply, ctx) {
    if (tick(ctx)) return 0;
    if (depth <= 0) {
      // 被将军时延伸一层，尽量不漏掉杀棋
      if (ply < 30 && isInCheck(board, side)) depth = 1;
      else return quiesce(board, side, alpha, beta, ply, ctx);
    }
    let moves = generateLegalMoves(board, side);
    if (moves.length === 0) return -MATE + ply;
    orderMoves(board, moves);
    let best = -Infinity;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const moving = board[m.from]; const captured = board[m.to];
      board[m.to] = moving; board[m.from] = '';
      const score = -search(board, other(side), depth - 1, -beta, -alpha, ply + 1, ctx);
      board[m.from] = moving; board[m.to] = captured;
      if (ctx.aborted) return 0;
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  /**
   * 为 side 选择一步棋。
   * level: easy（一步静态评估 + 少量随机）/ medium（三层搜索）/ hard（迭代加深至四层，2.2 秒预算）。
   * 返回 {from, to} 或 null。
   */
  function chooseMove(boardInput, side, options) {
    const opts = options || {};
    const level = opts.level === 'easy' || opts.level === 'hard' ? opts.level : 'medium';
    const board = boardInput.slice();
    const rootMoves = generateLegalMoves(board, side);
    if (rootMoves.length === 0) return null;
    if (rootMoves.length === 1) return rootMoves[0];

    if (level === 'easy') {
      const scored = [];
      for (let i = 0; i < rootMoves.length; i++) {
        const m = rootMoves[i];
        const moving = board[m.from]; const captured = board[m.to];
        board[m.to] = moving; board[m.from] = '';
        // 入门：只看一步静态得分并加入噪声，偶尔会错过最佳落点
        let s = evaluateFor(board, other(side)) * -1;
        if (captured) s += 8;
        board[m.from] = moving; board[m.to] = captured;
        scored.push({ move: m, score: s + (Math.random() * 44 - 22) });
      }
      scored.sort((a, b) => b.score - a.score);
      const top = scored.slice(0, Math.min(3, scored.length));
      const weights = top.length === 3 ? [0.6, 0.27, 0.13] : top.length === 2 ? [0.72, 0.28] : [1];
      let roll = Math.random();
      for (let i = 0; i < top.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return top[i].move;
      }
      return top[0].move;
    }

    shuffle(rootMoves);
    orderMoves(board, rootMoves);
    const maxDepth = level === 'hard' ? 4 : 3;
    const budget = Number.isFinite(opts.timeMs) ? opts.timeMs : (level === 'hard' ? 2200 : 4500);
    const ctx = { nodes: 0, deadline: now() + budget, aborted: false };
    let bestMove = rootMoves[0];
    let completed = 0;

    for (let depth = 1; depth <= maxDepth; depth++) {
      ctx.aborted = false;
      // 上一轮最佳着法优先搜索，提升剪枝效率
      if (depth > 1) {
        const at = rootMoves.findIndex((m) => m.from === bestMove.from && m.to === bestMove.to);
        if (at > 0) { const [bm] = rootMoves.splice(at, 1); rootMoves.unshift(bm); }
      }
      let alpha = -Infinity; let bestScore = -Infinity; let roundBest = null;
      for (let i = 0; i < rootMoves.length; i++) {
        const m = rootMoves[i];
        const moving = board[m.from]; const captured = board[m.to];
        board[m.to] = moving; board[m.from] = '';
        const score = -search(board, other(side), depth - 1, -Infinity, -alpha, 1, ctx);
        board[m.from] = moving; board[m.to] = captured;
        if (ctx.aborted) break;
        if (score > bestScore) { bestScore = score; roundBest = m; }
        if (score > alpha) alpha = score;
      }
      if (ctx.aborted || !roundBest) break;
      bestMove = roundBest; completed = depth;
      if (bestScore >= MATE - 100) break; // 已找到杀棋
      if (now() > ctx.deadline) break;
    }
    return completed > 0 ? bestMove : rootMoves[0];
  }

  /** 中文记谱：如 炮二平五、马8进7、前兵进一。 */
  function fileNumber(side, x) { return side === RED ? 9 - x : x + 1; }
  function fileLabel(side, n) { return side === RED ? RED_NUM[n] : String(n); }
  function notateMove(board, move) {
    const piece = board[move.from];
    if (!piece) return '';
    const side = sideOf(piece); const type = piece.toUpperCase();
    const fx = move.from % 9, fy = Math.floor(move.from / 9);
    const tx = move.to % 9, ty = Math.floor(move.to / 9);
    const name = pieceName(piece);
    let prefix = '';
    if (['R', 'C', 'P', 'N'].includes(type)) {
      const sameFile = [];
      for (let y = 0; y < 10; y++) if (board[y * 9 + fx] === piece) sameFile.push(y);
      if (sameFile.length >= 2) {
        sameFile.sort((a, b) => side === RED ? a - b : b - a); // 靠近对方底线者为“前”
        const index = sameFile.indexOf(fy);
        if (sameFile.length === 2) prefix = (index === 0 ? '前' : '后') + name;
        else prefix = name + (index === 0 ? '前' : index === sameFile.length - 1 ? '后' : RED_NUM[index + 1]);
      }
    }
    if (!prefix) prefix = name + fileLabel(side, fileNumber(side, fx));
    if (fy === ty) return prefix + '平' + fileLabel(side, fileNumber(side, tx));
    const forward = side === RED ? ty < fy : ty > fy;
    const action = forward ? '进' : '退';
    if (['N', 'B', 'A'].includes(type)) return prefix + action + fileLabel(side, fileNumber(side, tx));
    return prefix + action + fileLabel(side, Math.abs(ty - fy));
  }

  return {
    RED, BLACK, MATE, INITIAL_BOARD,
    inside, insidePalace, other, sideOf, pieceName, positionKey, findKing,
    isAttacked, isInCheck, generatePseudoMoves, generateLegalMoves, makeMove, undoMove,
    evaluateRed, evaluateFor, chooseMove, notateMove, fileNumber, fileLabel, shuffle
  };
});
