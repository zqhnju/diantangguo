/* ============================================================
 * 点膛锅 · 启发式机器人 (bots.js)
 * 浏览器 (window.SFBots) 与 Node (require) 共用。
 * 每个机器人是一个函数 (state, player, rnd) -> 动作下标 (0..20；20 = 吸·守)
 * 包含：随机、蓄点党、刀哥、盾苟、贪攻、均衡、短视最优反应
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.SFBots = factory(root.SFEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const { COSTS, XU, FANG, DIAN, TANG, GUO, XI, XI_SELF, FANG2, FAN, ZHI, CUO, ZHAN, JIA, DUN, CHAO, LI, FEI, LA, GAO, ZHUA, HUO,
          legalMoves, step } = E;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function pick(arr, rnd) { return arr[Math.floor(rnd() * arr.length) % arr.length]; }

  // 背负誓约且能量足够时优先履行，否则返回 -1
  function oathUrgent(s, p) {
    const me = s.p[p];
    if (me.oath === 1 && me.e >= COSTS[ZHAN]) return ZHAN;
    if (me.oath === 2 && me.e >= COSTS[LI]) return LI;
    return -1;
  }

  // 随机
  function botRandom(s, p, rnd) { return pick(legalMoves(s, p), rnd); }

  // 蓄点党：有 1 点能量就出「点」，否则蓄
  function botCharge(s, p, rnd) {
    const me = s.p[p];
    const u = oathUrgent(s, p); if (u >= 0) return u;
    if (me.oath === 2) return me.e >= 2 ? LI : XU;
    if (me.e >= 1) return rnd() < 0.8 ? DIAN : FANG;
    return rnd() < 0.9 ? XU : ZHI;
  }

  // 刀哥：攒够 2 能量就飞刀，拿到「拉回」库存就拉回（不耗能量）
  function botKnife(s, p, rnd) {
    const me = s.p[p];
    const u = oathUrgent(s, p); if (u >= 0) return u;
    if (me.oath === 2) return me.e >= 2 ? LI : XU;
    if (me.e >= 2) return rnd() < 0.9 ? FEI : DIAN;
    if (me.st >= 1) return rnd() < 0.85 ? LA : XU;
    return rnd() < 0.9 ? XU : FANG;
  }

  // 盾苟：攒能量叠护盾，绝不主动出手（纯苟平流）
  function botTurtle(s, p, rnd) {
    const me = s.p[p];
    const u = oathUrgent(s, p); if (u >= 0) return u;
    if (me.oath === 2) return me.e >= 2 ? LI : XU;
    if (me.e >= 2 && me.sh < 3) return DUN;
    if (me.sh >= 1) return rnd() < 0.85 ? XU : FANG;
    return rnd() < 0.8 ? XU : FANG;
  }

  // 贪攻：能量够什么大出什么
  function botRush(s, p, rnd) {
    const me = s.p[p], e = me.e;
    const u = oathUrgent(s, p); if (u >= 0) return u;
    if (me.oath === 2) return e >= 2 ? LI : XU;
    if (e >= 5) return rnd() < 0.85 ? HUO : GAO;
    if (e >= 4) return rnd() < 0.7 ? ZHUA : GAO;
    if (e >= 3) return rnd() < 0.65 ? GAO : (rnd() < 0.5 ? FEI : TANG);
    if (e >= 2) return rnd() < 0.4 ? TANG : (rnd() < 0.55 ? FEI : (rnd() < 0.5 ? DUN : GUO));
    if (e >= 1) return rnd() < 0.75 ? DIAN : FAN;
    return rnd() < 0.85 ? XU : ZHI;
  }

  // 均衡：稳健打法——低能量时织网施压、对手攒能量时备防、有能量按性价比出招
  function botBalanced(s, p, rnd) {
    const me = s.p[p], op = s.p[1 - p], e = me.e;
    const u = oathUrgent(s, p); if (u >= 0) return u;
    if (me.oath === 2) return e >= 2 ? LI : XU;
    // 仓库有值得放的卡就放（省能量再打一次）
    if (me.wh.length > 0) {
      const c = me.wh[0];
      if ((c === FEI || c === GAO || c === DUN || c === TANG || c === DIAN) && rnd() < 0.45) return FANG2;
    }
    // 低能量时给对手挂织网誓约
    if (op.oath === 0 && e <= 1 && rnd() < 0.22) return ZHI;
    if (e >= 5) return rnd() < 0.7 ? HUO : (rnd() < 0.5 ? GAO : ZHUA);
    // 对手高能量：备防御
    if (op.e >= 4) {
      if (e >= 1 && rnd() < 0.4) return rnd() < 0.5 ? CUO : CHAO;
      if (e >= 2 && rnd() < 0.45) return LI;
      if (rnd() < 0.4) return ZHI;
    }
    if (e >= 3) return rnd() < 0.5 ? GAO : (rnd() < 0.5 ? ZHUA : TANG);
    if (e >= 2) return rnd() < 0.4 ? TANG : (rnd() < 0.5 ? FEI : (rnd() < 0.5 ? DUN : GUO));
    if (e >= 1) return rnd() < 0.4 ? DIAN : (rnd() < 0.4 ? XI : (rnd() < 0.5 ? FAN : CUO));
    return rnd() < 0.55 ? XU : (rnd() < 0.55 ? ZHI : FANG);
  }

  // 短视最优反应：假设对手在本回合所有合法动作中均匀随机，选单回合期望收益最大的动作
  // （若本回合无人出局，则按"延续价值为 0"处理）
  function botMyopic(s, p, rnd) {
    const mine = legalMoves(s, p), theirs = legalMoves(s, 1 - p);
    let best = -Infinity, bestList = [];
    for (const a of mine) {
      let sum = 0;
      for (const b of theirs) {
        const res = p === 0 ? step(s, a, b) : step(s, b, a);
        if (res.outcome) {
          const w = res.outcome.winner;
          sum += w === 2 ? 0 : (w === p ? 1 : -1);
        }
      }
      const v = sum / theirs.length;
      if (v > best + 1e-12) { best = v; bestList = [a]; }
      else if (v > best - 1e-12) bestList.push(a);
    }
    return pick(bestList, rnd);
  }

  const BOTS = {
    random:   { id: 'random',   name: '随机乱打',   fn: botRandom },
    charge:   { id: 'charge',   name: '蓄点党',     fn: botCharge },
    knife:    { id: 'knife',    name: '刀哥',       fn: botKnife },
    turtle:   { id: 'turtle',   name: '盾苟',       fn: botTurtle },
    rush:     { id: 'rush',     name: '贪攻',       fn: botRush },
    balanced: { id: 'balanced', name: '均衡',       fn: botBalanced },
    myopic:   { id: 'myopic',   name: '短视最优',   fn: botMyopic }
  };

  return { BOTS, botRandom, botCharge, botKnife, botTurtle, botRush, botBalanced, botMyopic, mulberry32 };
});
