/*
 * 军棋 · 翻翻棋 —— 蓝方 AI（启发式推演）。
 * 设计原则：AI 只读取「已翻开的棋子」与可从公开信息推算的「未翻开兵种多重集」，
 * 绝不解密或查看任何暗置棋子的身份、颜色与位置。暗子格在评分中完全等价，仅按邻接关系估计风险。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'));
  else root.JunqiAI = factory(root.JunqiEngine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (E) {
  'use strict';

  var VALUE = {};
  E.KIND_LIST.forEach(function (info) { VALUE[info.kind] = info.value; });
  var WIN_BONUS = 100000;
  var FLAG_VALUE = VALUE.flag;

  var DIFFICULTY_INFO = {
    easy: { label: '轻松', hint: '蓝方偶尔随手落子，适合熟悉规则。' },
    normal: { label: '标准', hint: '蓝方会权衡得失，稳扎稳打。' },
    hard: { label: '挑战', hint: '蓝方更重视风险与反击，步步为营。' }
  };

  var DIFFICULTIES = {
    easy: { randomChance: 0.42, topK: 4, riskWeight: 0.45, noise: 15, moveBase: 0.5, centerBonus: 0.35, planBonus: 0.04, flipBase: 3.4, urgencyRelief: 0.45 },
    normal: { randomChance: 0, topK: 1, riskWeight: 0.85, noise: 6, moveBase: 0.55, centerBonus: 0.55, planBonus: 0.12, flipBase: 2.6, urgencyRelief: 0.45 },
    hard: { randomChance: 0, topK: 1, riskWeight: 0.92, noise: 4.5, moveBase: 0.45, centerBonus: 0.48, planBonus: 0.17, flipBase: 3.1, urgencyRelief: 0.75 }
  };

  function otherSide(side) {
    return side === 'red' ? 'blue' : 'red';
  }

  /** 假设格点 index 上是一枚已翻开的己方 myKind，相邻已翻开的敌子下一回合最多能造成多少净收益。 */
  function dangerFromRevealedFoes(board, index, myKind, foeSide) {
    var worst = 0;
    var cells = E.neighbors(index);
    for (var i = 0; i < cells.length; i += 1) {
      var foe = board[cells[i]];
      if (!foe || !foe.revealed || foe.side !== foeSide || !E.isMovable(foe)) continue;
      var result = E.resolveCombat(foe, { kind: myKind });
      var gain = (result.defenderDies ? VALUE[myKind] : 0) - (result.attackerDies ? VALUE[foe.kind] : 0);
      if (gain > worst) worst = gain;
    }
    return worst;
  }

  /** 己方在 from 位置（假设放着 myKind）攻击相邻的已亮敌子 target 的净收益；夺旗给巨额奖励。 */
  function attackGainAt(board, from, myKind, target, mySide) {
    if (!anyTarget(target) || !E.isMovable({ kind: myKind })) return 0;
    if (!target.revealed || target.side === mySide) return 0;
    var result = E.resolveCombat({ kind: myKind }, target);
    if (result.outcome === 'flag') return WIN_BONUS;
    var gain = (result.defenderDies ? VALUE[target.kind] : 0) - (result.attackerDies ? VALUE[myKind] : 0);
    return Math.max(0, gain);
  }
  function anyTarget(target) {
    return !!(target && typeof target === 'object' && typeof target.kind === 'string' && VALUE[target.kind] !== undefined);
  }

  /** 假设敌方 foeKind 出现在 index 并已翻开，它在下一回合立即攻击相邻己方明子能获得的最大净收益。 */
  function foeImmediateGainFromCell(board, index, foeKind, mySide) {
    if (!E.isMovable({ kind: foeKind })) return 0;
    var worst = 0;
    var cells = E.neighbors(index);
    for (var i = 0; i < cells.length; i += 1) {
      var target = board[cells[i]];
      if (!target || !target.revealed || target.side !== mySide) continue;
      var result = E.resolveCombat({ kind: foeKind }, target);
      var gain = (result.defenderDies ? (target.kind === 'flag' ? FLAG_VALUE : VALUE[target.kind]) : 0)
        - (result.attackerDies ? VALUE[foeKind] : 0);
      if (gain > worst) worst = gain;
    }
    return worst;
  }

  /**
   * 翻开 index 暗子的期望风险（只用公开信息）：
   *  - 若翻出己方子：它可能立刻被相邻已亮敌子获利吃掉；
   *  - 若翻出敌子：敌方下回合可能立刻用它对相邻己方明子发起有利攻击。
   * 权重 = 该方未翻开兵种多重集中该兵种的数量 / 全部未翻开子数。
   */
  function expectedFlipLoss(state, index, side) {
    var foeSide = otherSide(side);
    var mine = E.hiddenKindStats(state, side);
    var foes = E.hiddenKindStats(state, foeSide);
    var total = 0;
    var i;
    for (i = 0; i < mine.length; i += 1) total += mine[i].count;
    for (i = 0; i < foes.length; i += 1) total += foes[i].count;
    if (total === 0) return 0;
    var loss = 0;
    for (i = 0; i < mine.length; i += 1) {
      loss += (mine[i].count / total) * dangerFromRevealedFoes(state.board, index, mine[i].kind, foeSide);
    }
    for (i = 0; i < foes.length; i += 1) {
      loss += (foes[i].count / total) * foeImmediateGainFromCell(state.board, index, foes[i].kind, side);
    }
    return loss;
  }

  function centerScore(index) {
    var r = Math.floor(index / E.COLS);
    var c = index % E.COLS;
    var rowDistance = Math.abs(r - (E.ROWS - 1) / 2);
    var colDistance = Math.abs(c - (E.COLS - 1) / 2);
    var worst = (E.ROWS - 1) / 2 + (E.COLS - 1) / 2;
    return 1 - (rowDistance + colDistance) / worst; // 0..1，越靠中心越大
  }

  function scoreAction(state, action, side, profile, rand) {
    // 临近 60 个半回合的和棋阈值时，逐渐放下保守，鼓励制造战斗，避免无谓和棋。
    var urgency = Math.max(0, Math.min(1, (state.noCapturePlies - 30) / (E.MAX_NOCAPTURE_PLIES - 30)));
    var riskWeight = profile.riskWeight * (1 - profile.urgencyRelief * urgency);
    if (action.type === 'flip') {
      var loss = expectedFlipLoss(state, action.to, side);
      return profile.flipBase + 2.5 * urgency - riskWeight * loss + rand() * profile.noise;
    }

    var piece = state.board[action.from];
    var target = state.board[action.to];
    var score = 0;
    var result = null;
    if (action.type === 'attack') {
      result = E.resolveCombat(piece, target);
      if (result.outcome === 'flag') return WIN_BONUS - profile.riskWeight + rand() * profile.noise;
      var defenderValue = result.defenderDies ? VALUE[target.kind] : 0;
      score += defenderValue;
      // 己方阵亡的损失（攻方阵亡但吃掉对方时只损失自己的价值）。
      if (result.attackerDies) score -= VALUE[piece.kind];
    } else {
      score += profile.moveBase + profile.centerBonus * centerScore(action.to);
    }

    var after = E.applyAction(state, action);
    if (after.status === 'won' && after.winner === side) score += WIN_BONUS / 2;

    // 行动后仍留在落点上的己方明子，可能被相邻已亮敌子反吃。
    var placed = after.board[action.to];
    if (placed && placed.side === side && placed.revealed) {
      var danger = dangerFromRevealedFoes(after.board, action.to, placed.kind, otherSide(side));
      score -= riskWeight * danger;
      score += 2.4 * urgency; // 胶着时更愿意主动改变局面

      // 轻微的「下一步机会」奖励：落点旁边有己方明子下回合可以获利吃掉的敌子。
      var cells = E.neighbors(action.to);
      var bestGain = 0;
      for (var i = 0; i < cells.length; i += 1) {
        var next = after.board[cells[i]];
        if (!next || !next.revealed || next.side === side) continue;
        var gain = attackGainAt(after.board, action.to, placed.kind, next, side);
        if (gain > bestGain) bestGain = gain;
      }
      score += profile.planBonus * Math.min(bestGain, 120);
    }
    return score + rand() * profile.noise;
  }

  /** 对所有合法动作打分并从高到低排序（主要供测试与调试）。 */
  function rankedActions(state, side, difficulty, rng) {
    var actor = side || state.turn;
    var rand = typeof rng === 'function' ? rng : Math.random;
    var profile = DIFFICULTIES[difficulty] || DIFFICULTIES.normal;
    var legal = E.legalActions(state, actor);
    var scored = legal.map(function (action) {
      return { action: action, score: scoreAction(state, action, actor, profile, rand) };
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored;
  }

  /**
   * 选择一步合法动作；若对局已结束或无法行动则返回 null。
   * difficulty: 'easy' | 'normal' | 'hard'。
   */
  function chooseAction(state, side, difficulty, rng) {
    if (!state || state.status !== 'playing') return null;
    var actor = side || state.turn;
    var rand = typeof rng === 'function' ? rng : Math.random;
    var profile = DIFFICULTIES[difficulty] || DIFFICULTIES.normal;
    var legal = E.legalActions(state, actor);
    if (legal.length === 0) return null;
    if (profile.randomChance > 0 && rand() < profile.randomChance) {
      return legal[Math.floor(rand() * legal.length)];
    }
    var ranked = rankedActions(state, actor, difficulty, rand);
    var poolSize = Math.max(1, Math.min(profile.topK, ranked.length));
    var pick = ranked[Math.floor(rand() * poolSize)];
    // 落子前再检查一次合法性，保证返回给界面的永远是当前局面的合法动作。
    var check = E.legalActions(state, actor).some(function (candidate) {
      return candidate.type === pick.action.type && candidate.to === pick.action.to
        && (candidate.type === 'flip' || candidate.from === pick.action.from);
    });
    return check ? pick.action : legal[0];
  }

  return Object.freeze({
    VALUE: VALUE,
    DIFFICULTIES: DIFFICULTIES,
    DIFFICULTY_INFO: DIFFICULTY_INFO,
    expectedFlipLoss: expectedFlipLoss,
    dangerFromRevealedFoes: dangerFromRevealedFoes,
    rankedActions: rankedActions,
    chooseAction: chooseAction
  });
});
