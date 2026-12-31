/* ============================================================
 * 点膛锅 (呆呆鱼) · 20 式基础招式 —— 2 人同时出招对战规则引擎
 * 规则依据：官方网页规则（点膛锅 diantangguo.app.workbuddy.host 完整规则纯文字版）
 * 与文档《呆呆鱼：多人手势对战游戏》经典 20 招版本；名称以网页版为准
 * （膛/锅/织/磋/钞 为原书 唐/郭/蜘/搓/超 的读音变化版）。
 *
 * 招式固定排列（5 列 × 4 行，沿用口诀）：
 *   蓄 防 点 膛 锅
 *   吸 放 反 织 磋
 *   斩 加 盾 钞 鲤
 *   飞 拉 高 抓 火
 *
 * 动作空间 21：0..19 = 20 式招式（「吸」默认取「夺·对方」）；
 *               20 = 「吸(守)」——只选自己为目标（仅被动吸收）。
 * 官方规则：普通状态「吸」选 1 名存活玩家；加倍/四倍状态须选 2 名不同
 * 存活玩家 —— 2 人局中即同时选对方与自己（夺招 + 守招），故加倍/四倍时
 * 动作 5 与 20 等效。
 * 同时支持 Node (require) 与浏览器 (<script> -> window.SFEngine)
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NA = 21;               // 动作数（20 招 + 吸守）
  const XI_SELF = 20;          // 「吸·守自己」动作下标
  const MAX_ROUNDS = 64;       // 训练/评测回合上限（正式规则无上限）
  const WAREHOUSE_CAP = 3;     // 初始仓库容量（格）
  const MAX_CAP = 96;          // 仓库容量上限
  const OATH_WEAVE_ROUNDS = 6; // 织网：6 回合内出「斩」
  const OATH_NOTE_ROUNDS = 4;  // 钞：4 回合内出「鲤鱼」

  // ---- 招式索引（口诀序） ------------------------------------------------
  const XU = 0, FANG = 1, DIAN = 2, TANG = 3, GUO = 4,
        XI = 5, FANG2 = 6, FAN = 7, ZHI = 8, CUO = 9,
        ZHAN = 10, JIA = 11, DUN = 12, CHAO = 13, LI = 14,
        FEI = 15, LA = 16, GAO = 17, ZHUA = 18, HUO = 19;

  const CAT_NAMES = { 辅助: '辅助型', 防御: '防御型', 攻击: '攻击型', 魔法: '魔法型' };

  // 费用（能量）
  const COSTS = [0, 0, 1, 2, 2, 1, 0, 1, 0, 1, 1, 1, 2, 1, 2, 2, 0, 3, 4, 5];
  // 占格（被「吸」入仓时的重量）：= 费用；例外：放=1（费0），拉回=2（费0）
  const WEIGHT = [0, 0, 1, 2, 2, 1, 1, 1, 0, 1, 1, 1, 2, 1, 2, 2, 2, 3, 4, 5];

  const MOVES = [
    { id: 'xu',   glyph: '蓄', name: '蓄',       alias: '',            cat: ['辅助'], cost: 0, weight: 0,
      desc: '蓄力：能量 +1（加倍 +2，四倍 +4）。无任何防御：被点/膛/飞刀/拉回/高级击破，被抓取/火山淘汰；不可被吸。' },
    { id: 'fang', glyph: '防', name: '防',       alias: '普通防',      cat: ['防御'], cost: 0, weight: 0,
      desc: '挡下点、飞刀、拉回；被膛/高级/鲤鱼击破，被锅横扫，被抓取/火山淘汰（护盾可挡部分命中）。处于加倍/四倍状态时升级为超防。' },
    { id: 'dian', glyph: '点', name: '点',       alias: '一档波',      cat: ['攻击'], cost: 1, weight: 1,
      desc: '单体攻击：击破蓄/织/斩/加倍/钞/抓取/火山/空放；被防、超防、鲤鱼挡下；与点/膛/飞刀/拉回平手；对锅/高级无效；被反弹弹回；打向吸者会被收走。' },
    { id: 'tang', glyph: '膛', name: '膛',       alias: '原书唐·中波',  cat: ['攻击'], cost: 2, weight: 2,
      desc: '单体攻击：击破蓄/防/反/斩/加倍/钞/抓取/火山/空放；被织、钞、超防、鲤鱼挡下；与点/膛/飞刀/拉回平手；对锅/高级无效；反弹挡不住膛。' },
    { id: 'guo',  glyph: '锅', name: '锅',       alias: '原书郭·锅与书', cat: ['魔法'], cost: 2, weight: 2,
      desc: '全场魔法：横扫敌方的点、膛、普通防、鲤鱼（可被护盾挡下）；与飞刀/拉回平手；被高级击破，被抓取/火山淘汰；对蓄/吸/反/织/钞/斩/加倍/盾/超防/抓取/火山无效。' },
    { id: 'xi',   glyph: '吸', name: '吸收',     alias: '吸·夺 / 吸·守', cat: ['辅助'], cost: 1, weight: 1,
      desc: '夺（目标对方）：把对方本回合的招式收进仓库使其失效（蓄/防/织/吸/空放不可吸）。守（目标自己）：不夺招，但仍被动吸收一切打向自己的单体攻击。不管是否被吸，都可被斩斩落；爆仓（总占格>容量）即淘汰。处于加倍/四倍时出吸须选 2 名不同玩家（2 人局即同时夺招与守招），仓库容量永久 ×2/×4（上限 96），且免疫抓取。' },
    { id: 'fang2', glyph: '放', name: '释放',    alias: '放',          cat: ['辅助'], cost: 0, weight: 1,
      desc: '免费释放仓库最早吸入的那张卡（先进先出），按原招式效果结算，并享受当前加倍效果。仓库为空即空放：视为没有招式。' },
    { id: 'fan',  glyph: '反', name: '反弹',     alias: '反',          cat: ['魔法'], cost: 1, weight: 1,
      desc: '将打向自己的【点】原路弹回（每击各弹一次）。与飞刀/拉回/锅平手；被膛/高级击破；被斩斩落、被抓取/火山淘汰；被吸收走则失效。' },
    { id: 'zhi',  glyph: '织', name: '织网',     alias: '原书海蜘蛛',   cat: ['防御'], cost: 0, weight: 0,
      desc: '挡下膛；被点/飞刀/拉回/高级击破，被鲤鱼击破，被抓取/火山淘汰。登记织网誓约：对方须在 6 回合内出「斩」（1 次，己方加倍时 2 次、四倍时 4 次），否则被索命淘汰。' },
    { id: 'cuo',  glyph: '磋', name: '超防',     alias: '原书超级防·搓', cat: ['防御'], cost: 1, weight: 1,
      desc: '挡下点、膛、飞刀、拉回、高级五种单体攻击，并免疫抓取。被鲤鱼击破，被火山淘汰；被吸收走则失去防御。' },
    { id: 'zhan', glyph: '斩', name: '斩',       alias: '斩',          cat: ['魔法'], cost: 1, weight: 1,
      desc: '斩落敌方正在使用【吸】【反】的玩家（无视护盾）；免疫火山；也是织网誓约的唯一解（每次有效斩抵消 1 次需求）。对其它招式没有攻击性；作为守方几乎无防御，被点/膛/飞刀/拉回/高级击破，被抓取淘汰，可被吸收走。' },
    { id: 'jia',  glyph: '加', name: '加倍',     alias: '双倍',        cat: ['辅助'], cost: 1, weight: 1,
      desc: '本回合按兵不动，下回合进入加倍状态（效果 ×2）：蓄+2、防升为超防、盾+2面、单体攻击打 2 次、飞刀/高级赠 2 张拉回、吸使仓库容量×2并免疫抓取、誓约需求 2 次。若本回合已处于加倍/四倍时再出加倍，下回合升为四倍（×4，封顶）。' },
    { id: 'dun',  glyph: '盾', name: '盾',       alias: '开盾',        cat: ['防御'], cost: 2, weight: 2,
      desc: '立即获得 1 面护盾（加倍 +2，四倍 +4），本回合即可抵挡，护盾跨回合累积永久保留。护盾可挡单体攻击（逐击消耗）、反弹回的【点】、锅的横扫、鲤鱼；不能挡抓取、火山、斩的斩落、誓约索命与爆仓。' },
    { id: 'chao', glyph: '钞', name: '钞',       alias: '原书超级海蜘蛛', cat: ['辅助'], cost: 1, weight: 1,
      desc: '挡下所有打向自己的【膛】；被点/飞刀/拉回/高级击破，被抓取/火山淘汰；被吸则失效。登记钞誓约：对方须在 4 回合内出「鲤鱼」（1 次，己方加倍时 2 次、四倍时 4 次），否则被索命淘汰。' },
    { id: 'li',   glyph: '鲤', name: '鲤鱼',     alias: '鲤',          cat: ['魔法'], cost: 2, weight: 2,
      desc: '击破敌方的普通防、超防、织网；挡下点、膛；免疫火山。被锅横扫，被飞刀/拉回/高级击破，被抓取淘汰。有效出鲤鱼可抵消 1 次钞誓约需求并豁免新钞誓约。' },
    { id: 'fei',  glyph: '飞', name: '飞刀',     alias: '飞 / 刀',     cat: ['攻击'], cost: 2, weight: 2,
      desc: '单体攻击：击破蓄/织/钞/斩/加倍/鲤鱼/抓取/火山/空放；被防、超防挡下；与点/膛/锅/反/飞刀/拉回/高级平手。有效出招后赠送 1 张【拉回】库存（加倍 2 张、四倍 4 张）。' },
    { id: 'la',   glyph: '拉', name: '拉回',     alias: '拉',          cat: ['攻击'], cost: 0, weight: 2,
      desc: '不耗能量，消耗 1 张【拉回】库存（由飞刀/高级赠送）。判定与飞刀完全相同，但不赠送拉回。' },
    { id: 'gao',  glyph: '高', name: '高级',     alias: '高',          cat: ['攻击'], cost: 3, weight: 3,
      desc: '单体攻击：击破除超防、飞刀、拉回、高级以外的一切招式（蓄/防/点/膛/锅/反/织/斩/加倍/钞/鲤/抓取/火山/空放）；被超防（磋或加倍防）挡下；与飞刀/拉回/高级平手。有效出招后赠送 1 张【拉回】。' },
    { id: 'zhua', glyph: '抓', name: '抓取',     alias: '抓',          cat: ['攻击'], cost: 4, weight: 4,
      desc: '全场攻击：淘汰敌方（无视护盾），只有正在出抓取、超防（磋或加倍防）、火山、或加倍/四倍状态下的吸能幸免。可被吸主动夺走化解。抓取使用者无防御，被单体攻击击破、被火山淘汰。' },
    { id: 'huo',  glyph: '火', name: '火山',     alias: '火山爆发',     cat: ['攻击'], cost: 5, weight: 5,
      desc: '全场攻击：淘汰敌方（无视护盾），只有正在出火山、鲤鱼、斩的玩家幸免。可被吸主动夺走化解。火山使用者无防御，被单体攻击击破、免疫抓取。' }
  ];
  MOVES.forEach(m => { m.catName = m.cat.map(c => CAT_NAMES[c]).join('/'); });

  const IDX = {};
  MOVES.forEach((m, i) => { IDX[m.id] = i; });

  const SINGLE = new Set([DIAN, TANG, FEI, LA, GAO]);          // 单体攻击
  const AOE_ORDER = [GUO, LI, ZHAN, ZHUA, HUO];                 // 全场招式结算顺序
  const NOT_ABSORBABLE = new Set([XU, FANG, ZHI, XI]);          // 免费招式与「吸」不可被吸
  function canAbsorbCard(card) { return card !== null && card !== undefined && !NOT_ABSORBABLE.has(card); }
  function weightOf(card) { return card === null || card === undefined ? 0 : WEIGHT[card]; }
  function whWeight(wh) { let t = 0; for (let i = 0; i < wh.length; i++) t += WEIGHT[wh[i]]; return t; }

  // ---- 状态 --------------------------------------------------------------
  function newPlayer() {
    return { e: 0, sh: 0, st: 0, cap: WAREHOUSE_CAP, wh: [], buff: 0, oath: 0, od: 0, ot: 0 };
  }
  function newState() {
    return { p: [newPlayer(), newPlayer()], round: 1, over: false, winner: -1 };
  }
  function cloneP(q) { return { e: q.e, sh: q.sh, st: q.st, cap: q.cap, wh: q.wh.slice(), buff: q.buff, oath: q.oath, od: q.od, ot: q.ot }; }
  function cloneState(s) {
    return { p: [cloneP(s.p[0]), cloneP(s.p[1])], round: s.round, over: s.over, winner: s.winner };
  }

  // 合法动作掩码（21 维）：能量足够、拉回需有库存；吸(守) 与吸同价
  function legalMask(s, p) {
    const q = s.p[p], mask = new Array(NA);
    for (let i = 0; i < 20; i++) mask[i] = (COSTS[i] <= q.e) && (i !== LA || q.st >= 1);
    mask[XI_SELF] = q.e >= COSTS[XI];
    return mask;
  }
  function legalMoves(s, p) {
    const q = s.p[p], out = [];
    for (let i = 0; i < 20; i++) if (COSTS[i] <= q.e && (i !== LA || q.st >= 1)) out.push(i);
    if (q.e >= COSTS[XI]) out.push(XI_SELF);
    return out;
  }

  // ---- 单体攻击对守方(有效招式)的判定 -------------------------------------
  // atk ∈ SINGLE；tm = 守方本回合有效招式（已吸收→null；防+加倍→已归一为 CUO）
  // 返回: 'break'(命中守方) 'blocked'(被挡下) 'tie'(平手) 'imm'(无效) 'reflect'(弹回给攻方)
  function singleClash(atk, tm) {
    switch (atk) {
      case DIAN:
        if (tm === FANG || tm === CUO) return 'blocked';
        if (tm === LI) return 'blocked';
        if (tm === FAN) return 'reflect';
        if (tm === GUO || tm === GAO) return 'imm';
        if (tm === DIAN || tm === TANG || tm === FEI || tm === LA) return 'tie';
        return 'break';
      case TANG:
        if (tm === ZHI || tm === CHAO || tm === CUO || tm === LI) return 'blocked';
        if (tm === GUO || tm === GAO) return 'imm';
        if (tm === DIAN || tm === TANG || tm === FEI || tm === LA) return 'tie';
        return 'break';
      case FEI: case LA:
        if (tm === FANG || tm === CUO) return 'blocked';
        if (tm === FAN || tm === GUO) return 'tie';
        if (tm === DIAN || tm === TANG || tm === FEI || tm === LA || tm === GAO) return 'tie';
        return 'break';
      case GAO:
        if (tm === CUO) return 'blocked';
        if (tm === FEI || tm === LA || tm === GAO) return 'tie';
        return 'break';
    }
    return 'break';
  }

  // ---- 回合结算 ----------------------------------------------------------
  function step(state, a0, a1) {
    if (state.over) throw new Error('game over');
    const s = cloneState(state);
    const ev = [];
    const P = s.p;
    const mv = [a0 === XI_SELF ? XI : a0, a1 === XI_SELF ? XI : a1];
    const xiSelf = [a0 === XI_SELF, a1 === XI_SELF];

    // ---- 0) 合法性、预扣、放、加倍层数 ----
    for (let p = 0; p < 2; p++) {
      const m = mv[p];
      if (m < 0 || m > 19) throw new Error('bad move');
      if (COSTS[m] > P[p].e) throw new Error('energy insufficient');
      if (m === LA && P[p].st < 1) throw new Error('no pull token');
    }
    const buff = [P[0].buff, P[1].buff];            // 本回合开始时的加倍层数(0/1/2)
    const mult = [1 << buff[0], 1 << buff[1]];      // 1 / 2 / 4
    // 本回合生效的仓库容量：处于加倍/四倍时出「吸」→ 容量永久 ×2/×4（上限 96），
    // 且该放大在吸收/爆仓判定之前即已生效
    const capNow = [P[0].cap, P[1].cap];
    for (let p = 0; p < 2; p++) {
      if (mv[p] === XI && buff[p] > 0) capNow[p] = Math.min(MAX_CAP, P[p].cap * mult[p]);
    }
    // 出招消耗
    P[0].e -= COSTS[mv[0]]; P[1].e -= COSTS[mv[1]];
    if (mv[0] === LA) P[0].st -= 1;
    if (mv[1] === LA) P[1].st -= 1;

    // 本回合的"卡"：放 → 取仓库队首；空放 → null
    const card = [null, null];
    for (let p = 0; p < 2; p++) {
      if (mv[p] === FANG2) {
        const c = P[p].wh.length ? P[p].wh.shift() : null;
        card[p] = c;
        ev.push({ t: 'release', p, card: c });
      } else {
        card[p] = mv[p];
      }
    }
    // 有效招式：防(加倍) → 超防
    const eff = [null, null];
    for (let p = 0; p < 2; p++) {
      let c = card[p];
      if (c === FANG && buff[p] > 0) c = CUO;
      eff[p] = c;
    }

    const kill = [[], []]; // 淘汰原因（字符串）

    // ---- 1) 吸收 ----
    const pending = [[], []];
    for (let p = 0; p < 2; p++) {
      if (mv[p] !== XI) continue;
      const q = 1 - p;
      // 1a 主动吸收（吸·夺）。加倍/四倍时「吸」须选 2 名不同存活玩家，
      //    2 人局中即同时选对方与自己 → 无论动作是 5(夺) 还是 20(守) 都夺招
      const claim = !xiSelf[p] || buff[p] > 0;
      if (claim && eff[q] !== null && canAbsorbCard(card[q])) {
        pending[p].push(card[q]);
        ev.push({ t: 'absorb', p, card: card[q], w: WEIGHT[card[q]], via: 'claim' });
        eff[q] = null;
      }
      // 1b 被动吸收：打向自己的单体攻击（吸·守时也会发生；吸·夺时上一步已收走）
      if (eff[q] !== null && SINGLE.has(eff[q])) {
        pending[p].push(card[q]);
        ev.push({ t: 'absorb', p, card: card[q], w: WEIGHT[card[q]], via: 'guard' });
        eff[q] = null;
      }
    }
    // 1d 入仓与爆仓
    for (let p = 0; p < 2; p++) {
      if (!pending[p].length) continue;
      for (const c of pending[p]) P[p].wh.push(c);
      const total = whWeight(P[p].wh);
      if (total > capNow[p]) {
        kill[p].push('overflow');
        ev.push({ t: 'overflow', p, total, cap: capNow[p] });
      }
    }
    // 1e 护盾入账（盾/放出的盾，未被吸走）
    for (let p = 0; p < 2; p++) {
      if (eff[p] === DUN) {
        const gain = mult[p];
        P[p].sh += gain;
        ev.push({ t: 'shield', p, gain, total: P[p].sh });
      }
    }

    // 受击：有护盾（且可挡）则消耗 1 面存活；返回 'shielded' | 'killed'
    function takeHit(victim, shieldable) {
      if (shieldable && P[victim].sh > 0) { P[victim].sh -= 1; return 'shielded'; }
      kill[victim].push('hit');
      return 'killed';
    }

    // ---- 2) 单体攻击（座位顺序：先手先结算；被淘汰者的招式仍生效）----
    for (let p = 0; p < 2; p++) {
      if (!SINGLE.has(eff[p])) continue;
      const q = 1 - p;
      const hits = mult[p];
      for (let h = 0; h < hits; h++) {
        if (kill[q].length > 0) break; // 目标已在本回合先前结算中被淘汰 → 跳过
        const r = singleClash(eff[p], eff[q]);
        if (r === 'break') {
          const out = takeHit(q, true);
          ev.push({ t: 'hit', by: p, on: q, move: eff[p], nth: h + 1, total: hits, shielded: out === 'shielded', killed: out === 'killed' });
        } else if (r === 'reflect') {
          const out = takeHit(p, true);
          ev.push({ t: 'reflect', by: q, on: p, move: eff[p], nth: h + 1, total: hits, shielded: out === 'shielded', killed: out === 'killed' });
        } else if (h === 0) {
          ev.push({ t: r, by: p, on: q, move: eff[p] }); // blocked / tie / imm
        }
      }
    }

    // ---- 3) 全场招式：锅 → 鲤鱼 → 斩 → 抓取 → 火山 ----
    for (const kind of AOE_ORDER) {
      for (let p = 0; p < 2; p++) {
        if (eff[p] !== kind) continue;
        const q = 1 - p;
        if (kill[q].length > 0) continue;
        const t = eff[q];
        if (kind === GUO) {
          if (t === DIAN || t === TANG || t === FANG || t === LI) {
            const out = takeHit(q, true);
            ev.push({ t: 'sweep', by: p, on: q, move: GUO, shielded: out === 'shielded', killed: out === 'killed' });
          } else ev.push({ t: 'noeff', by: p, on: q, move: GUO });
        } else if (kind === LI) {
          if (t === FANG || t === CUO || t === ZHI) {
            const out = takeHit(q, true);
            ev.push({ t: 'sweep', by: p, on: q, move: LI, shielded: out === 'shielded', killed: out === 'killed' });
          } else ev.push({ t: 'noeff', by: p, on: q, move: LI });
        } else if (kind === ZHAN) {
          if (t === XI || t === FAN) {
            const out = takeHit(q, false);
            ev.push({ t: 'slash', by: p, on: q, shielded: false, killed: out === 'killed' });
          } else ev.push({ t: 'noeff', by: p, on: q, move: ZHAN });
        } else if (kind === ZHUA) {
          const immune = (t === ZHUA || t === CUO || t === HUO) || (mv[q] === XI && buff[q] > 0);
          if (!immune) {
            const out = takeHit(q, false);
            ev.push({ t: 'sweep', by: p, on: q, move: ZHUA, shielded: false, killed: out === 'killed' });
          } else ev.push({ t: 'immune', by: p, on: q, move: ZHUA });
        } else if (kind === HUO) {
          const immune = (t === HUO || t === LI || t === ZHAN);
          if (!immune) {
            const out = takeHit(q, false);
            ev.push({ t: 'sweep', by: p, on: q, move: HUO, shielded: false, killed: out === 'killed' });
          } else ev.push({ t: 'immune', by: p, on: q, move: HUO });
        }
      }
    }

    // ---- 4) 能量收益：蓄 ----
    for (let p = 0; p < 2; p++) {
      if (eff[p] === XU) { P[p].e += mult[p]; ev.push({ t: 'charge', p, gain: mult[p], total: P[p].e }); }
    }
    // ---- 5) 赠送拉回：飞刀 / 高级 ----
    for (let p = 0; p < 2; p++) {
      if (eff[p] === FEI || eff[p] === GAO) { P[p].st += mult[p]; ev.push({ t: 'gift', p, n: mult[p], total: P[p].st }); }
    }
    // ---- 6) 写回：仓库容量放大、下回合加倍状态 ----
    for (let p = 0; p < 2; p++) {
      if (capNow[p] !== P[p].cap) {
        P[p].cap = capNow[p];
        ev.push({ t: 'cap', p, cap: P[p].cap });
      }
      const nb = (eff[p] === JIA) ? (buff[p] >= 1 ? 2 : 1) : 0;
      P[p].buff = nb;
      if (nb > 0) ev.push({ t: 'buff', p, to: nb });
    }

    // ---- 7) 誓约 ----
    // 7.1 先结算已有誓约：完成 → 解除；倒计时归零且未完成 → 索命（无视护盾）
    for (let p = 0; p < 2; p++) {
      if (!P[p].oath) continue;
      const type = P[p].oath; // 1 织网(须斩) 2 钞(须鲤)
      const fulfilled = (type === 1 && eff[p] === ZHAN) || (type === 2 && eff[p] === LI);
      if (fulfilled) P[p].od -= 1;
      P[p].ot -= 1;
      if (P[p].od <= 0) {
        ev.push({ t: 'oath-done', p, type });
        P[p].oath = 0; P[p].od = 0; P[p].ot = 0;
      } else if (P[p].ot <= 0) {
        ev.push({ t: 'oath-fail', p, type });
        if (kill[p].length === 0) kill[p].push('oath');
        P[p].oath = 0; P[p].od = 0; P[p].ot = 0;
      }
    }
    // 7.2 登记新誓约
    for (let p = 0; p < 2; p++) {
      const q = 1 - p;
      if (eff[p] === ZHI && P[q].oath === 0 && kill[q].length === 0 && !(eff[q] === ZHAN || eff[q] === ZHI)) {
        P[q].oath = 1; P[q].od = mult[p]; P[q].ot = OATH_WEAVE_ROUNDS;
        ev.push({ t: 'oath-new', p: q, by: p, type: 1, need: mult[p], rounds: OATH_WEAVE_ROUNDS });
      }
      if (eff[p] === CHAO && P[q].oath === 0 && kill[q].length === 0 && !(eff[q] === CHAO || eff[q] === LI)) {
        P[q].oath = 2; P[q].od = mult[p]; P[q].ot = OATH_NOTE_ROUNDS;
        ev.push({ t: 'oath-new', p: q, by: p, type: 2, need: mult[p], rounds: OATH_NOTE_ROUNDS });
      }
    }

    // ---- 8) 淘汰与胜负 ----
    const dead0 = kill[0].length > 0, dead1 = kill[1].length > 0;
    if (dead0) ev.push({ t: 'kill', victim: 0, reasons: kill[0] });
    if (dead1) ev.push({ t: 'kill', victim: 1, reasons: kill[1] });
    if (dead0 || dead1) {
      s.over = true;
      s.winner = dead0 && dead1 ? 2 : (dead0 ? 1 : 0);
      s.round += 1;
      ev.push({ t: 'end', winner: s.winner });
      return { next: s, events: ev, outcome: { winner: s.winner, reason: dead0 && dead1 ? 'both' : 'kill' } };
    }
    s.round += 1;
    if (s.round > MAX_ROUNDS) {
      s.over = true; s.winner = 2;
      ev.push({ t: 'timeout' }); ev.push({ t: 'end', winner: 2 });
      return { next: s, events: ev, outcome: { winner: 2, reason: 'timeout' } };
    }
    return { next: s, events: ev, outcome: null };
  }

  // ---- 特征编码（行动方视角，交换对称） -----------------------------------
  // 维度组成（见下方函数，FEAT_DIM 由构造时自动计算并验证）
  //   能量桶 12+12、能量标量 2、护盾 4+4、拉回库存 4+4、仓库总占格 6+6、
  //   仓库容量 4+4、仓库前两张卡 one-hot 21*4、加倍 3+3、誓约 5+5、
  //   费用阈值提示 6+6、回合数 1  → 175
  const FEAT_DIM = 175;
  function bucket(x, cap) { return x >= cap ? cap : x; } // bucket(x, cap): values 0..cap-1, cap 表示 >=cap
  function encode(s, me, out) {
    const o = out || new Float32Array(FEAT_DIM);
    let k = 0;
    const P = s.p[me], Q = s.p[1 - me];
    // 能量桶
    o[k + (P.e >= 11 ? 11 : P.e)] = 1; k += 12;
    o[k + (Q.e >= 11 ? 11 : Q.e)] = 1; k += 12;
    o[k++] = Math.min(1, P.e / 20); o[k++] = Math.min(1, Q.e / 20);
    // 护盾
    o[k + (P.sh >= 3 ? 3 : P.sh)] = 1; k += 4;
    o[k + (Q.sh >= 3 ? 3 : Q.sh)] = 1; k += 4;
    // 拉回库存
    o[k + (P.st >= 3 ? 3 : P.st)] = 1; k += 4;
    o[k + (Q.st >= 3 ? 3 : Q.st)] = 1; k += 4;
    // 仓库总占格
    o[k + bucket(whWeight(P.wh), 5)] = 1; k += 6;
    o[k + bucket(whWeight(Q.wh), 5)] = 1; k += 6;
    // 仓库容量
    const capIdx = (c) => (c === 3 ? 0 : (c === 6 ? 1 : (c === 12 ? 2 : 3)));
    o[k + capIdx(P.cap)] = 1; k += 4;
    o[k + capIdx(Q.cap)] = 1; k += 4;
    // 仓库前两张卡
    const cardIdx = (c) => (c === undefined || c === null ? 0 : c + 1);
    for (let w = 0; w < 4; w++) {
      const src = w < 2 ? P.wh : Q.wh;
      const i = w < 2 ? w : w - 2;
      o[k + cardIdx(i < src.length ? src[i] : null)] = 1; k += 21;
    }
    // 加倍
    o[k + P.buff] = 1; k += 3;
    o[k + Q.buff] = 1; k += 3;
    // 誓约
    o[k + P.oath] = 1; k += 3; o[k++] = P.od / 4; o[k++] = P.ot / 6;
    o[k + Q.oath] = 1; k += 3; o[k++] = Q.od / 4; o[k++] = Q.ot / 6;
    // 费用阈值提示：蓄/吸(1)/点(1)/膛郭(2)/拉/盾(2)/高(3)/抓(4)/火(5)
    o[k++] = P.e >= 1 ? 1 : 0; o[k++] = Q.e >= 1 ? 1 : 0;
    o[k++] = P.e >= 2 ? 1 : 0; o[k++] = Q.e >= 2 ? 1 : 0;
    o[k++] = P.e >= 3 ? 1 : 0; o[k++] = Q.e >= 3 ? 1 : 0;
    o[k++] = P.e >= 4 ? 1 : 0; o[k++] = Q.e >= 4 ? 1 : 0;
    o[k++] = P.e >= 5 ? 1 : 0; o[k++] = Q.e >= 5 ? 1 : 0;
    o[k++] = P.st >= 1 ? 1 : 0; o[k++] = Q.st >= 1 ? 1 : 0;
    // 回合数
    o[k++] = Math.min(1, s.round / 32);
    if (k !== FEAT_DIM) throw new Error('FEAT_DIM mismatch: ' + k);
    return o;
  }

  // ---- 带对手历史的特征编码（v2，263 维） ---------------------------------
  // 基础 175 维之后追加 88 维历史特征：
  //   己方上一回合动作 one-hot 21、对方上一回合 21、对方上上回合 21、
  //   对方最近 6 回合动作频率 21、标量 4（对方连续防/连续蓄/己方连续防/对方连续同招，均 /8）
  const HIST_LEN = 6;
  const FEAT_DIM_H = FEAT_DIM + 21 * 3 + 21 + 4; // 263
  function emptyHist() { return { me: [], opp: [], prof: new Float32Array(NA) }; }
  function histPush(h, myAct, oppAct) {
    h.me.unshift(myAct); if (h.me.length > HIST_LEN) h.me.length = HIST_LEN;
    h.opp.unshift(oppAct); if (h.opp.length > HIST_LEN) h.opp.length = HIST_LEN;
    if (h.prof) profPush(h.prof, oppAct);
  }
  // 由对局历史（新→旧，元素含 a0/a1）构造某座位的视角；
  // 画像 prof 从旧到新累积整段对局历史（不止最近 HIST_LEN 回合）
  function histOf(history, p, k) {
    const h = emptyHist(); const n = Math.min(history.length, k || HIST_LEN);
    for (let i = 0; i < n; i++) {
      const e = history[i];
      h.me.push(p === 0 ? e.a0 : e.a1);
      h.opp.push(p === 0 ? e.a1 : e.a0);
    }
    for (let i = history.length - 1; i >= 0; i--) {
      const e = history[i];
      profPush(h.prof, p === 0 ? e.a1 : e.a0);
    }
    return h;
  }
  function encodeH(s, me, hist, out) {
    const o = out || new Float32Array(FEAT_DIM_H);
    if (out) o.fill(0);
    encode(s, me, o);
    let k = FEAT_DIM;
    const h = hist || emptyHist();
    const my = h.me || [], op = h.opp || [];
    if (my.length) o[k + my[0]] = 1; k += 21;
    if (op.length) o[k + op[0]] = 1; k += 21;
    if (op.length > 1) o[k + op[1]] = 1; k += 21;
    const nOp = Math.min(op.length, HIST_LEN), cnt = new Float32Array(21);
    for (let i = 0; i < nOp; i++) { const a = op[i]; if (a >= 0 && a < 21) cnt[a]++; }
    const inv = nOp ? 1 / nOp : 0;
    for (let a = 0; a < 21; a++) o[k + a] = cnt[a] * inv; k += 21;
    const streak = (arr, act) => { let c = 0; while (c < arr.length && arr[c] === act) c++; return Math.min(c, 8) / 8; };
    o[k++] = streak(op, FANG);
    o[k++] = streak(op, XU);
    o[k++] = streak(my, FANG);
    o[k++] = op.length ? streak(op, op[0]) : 0;
    if (k !== FEAT_DIM_H) throw new Error('FEAT_DIM_H mismatch: ' + k);
    return o;
  }

  // ---- 跨局对手画像特征（v3，285 维） --------------------------------------
  // 在 263 维历史特征之后再追加 22 维「对手长期出招习惯」：
  //   对手动作指数滑动频率 21 维 + 置信度 1 维。
  //   每见对手出一招：prof[a] = prof[a]*PROF_DECAY（其余同理），prof[act] += 1；
  //   频率特征 = prof[a] / Σprof（归一化到和为 1，与观察次数无关：只打过一两回合也能看见
  //   「偏蓄」「蓄反各半」的倾向；未观察过对手时全 0），
  //   置信度 = min(1, Σprof * (1 - PROF_DECAY))（= 1 - 0.92^n，告诉网络该频率的可靠程度）。
  //   画像在连续对局间累积（hist.prof 由上层带入），对局内也随每回合更新。
  const PROF_DECAY = 0.92;
  const FEAT_DIM_P = FEAT_DIM_H + NA + 1; // 285
  function emptyProf() { return new Float32Array(NA); }
  function profPush(prof, act) {
    for (let i = 0; i < NA; i++) prof[i] *= PROF_DECAY;
    if (act >= 0 && act < NA) prof[act] += 1;
    return prof;
  }
  function profNext(prof, act) { return profPush(prof ? prof.slice() : emptyProf(), act); }
  function encodeHP(s, me, hist, out) {
    const o = out || new Float32Array(FEAT_DIM_P);
    if (out) o.fill(0);
    encodeH(s, me, hist, o);
    let k = FEAT_DIM_H;
    const pr = hist && hist.prof;
    if (pr) {
      const sc = 1 - PROF_DECAY;
      let mass = 0;
      for (let a = 0; a < NA; a++) mass += pr[a] || 0;
      if (mass > 0) { const inv = 1 / mass; for (let a = 0; a < NA; a++) o[k + a] = (pr[a] || 0) * inv; }
      k += NA;
      o[k++] = Math.min(1, mass * sc);
    } else k += NA + 1;
    if (k !== FEAT_DIM_P) throw new Error('FEAT_DIM_P mismatch: ' + k);
    return o;
  }

  // 进攻招式集合（进攻积极性统计与激进倾斜共用）：造伤/破防的 9 式
  const ATK_MOVES = [DIAN, TANG, GUO, LI, FEI, LA, GAO, ZHUA, HUO];
  const ATK_SET = new Set(ATK_MOVES);
  function isAtk(act) { return ATK_SET.has(act); }

  // ---- 中文叙述（供界面日志） ---------------------------------------------
  function describe(s, a0, a1, res, names) {
    const N = names || ['甲', '乙'];
    const M = (i) => MOVES[i].glyph;
    const out = [];
    const ev = res.events;
    for (const e of ev) {
      const p = e.p !== undefined ? N[e.p] : null;
      switch (e.t) {
        case 'release': out.push(p + '出【放】' + (e.card === null ? '（仓库为空，空放）' : '释放仓库中的【' + M(e.card) + '】')); break;
        case 'absorb': out.push(p + '的【吸】' + (e.via === 'claim' ? '夺走了' : '收走了打来的') + '【' + M(e.card) + '】（占 ' + e.w + ' 格）'); break;
        case 'overflow': out.push(p + '仓库总占格 ' + e.total + ' 超过容量 ' + e.cap + '，爆仓淘汰！'); break;
        case 'shield': out.push(p + '获得 ' + e.gain + ' 面护盾（共 ' + e.total + ' 面）'); break;
        case 'hit': out.push(N[e.by] + '的【' + M(e.move) + '】' + (e.total > 1 ? '第' + e.nth + '击' : '') + '命中' + N[e.on] + (e.shielded ? '，被护盾挡下' : '，' + N[e.on] + '被淘汰')); break;
        case 'reflect': out.push(N[e.by] + '的【反】弹回了' + N[e.on] + '的【' + M(e.move) + '】' + (e.shielded ? '，护盾挡下' : '，' + N[e.on] + '被淘汰')); break;
        case 'blocked': out.push(N[e.by] + '的【' + M(e.move) + '】被' + N[e.on] + '挡下'); break;
        case 'tie': out.push(N[e.by] + '的【' + M(e.move) + '】与' + N[e.on] + '平手'); break;
        case 'imm': out.push(N[e.by] + '的【' + M(e.move) + '】对' + N[e.on] + '无效'); break;
        case 'sweep': out.push(N[e.by] + '的【' + M(e.move) + '】横扫' + N[e.on] + (e.killed ? '，' + N[e.on] + '被淘汰' : (e.shielded ? '，被护盾挡下' : '，命中'))); break;
        case 'slash': out.push(N[e.by] + '的【斩】斩落了' + N[e.on]); break;
        case 'immune': out.push(N[e.on] + '免疫了' + N[e.by] + '的【' + M(e.move) + '】'); break;
        case 'noeff': out.push(N[e.by] + '的【' + M(e.move) + '】未对' + N[e.on] + '生效'); break;
        case 'charge': out.push(p + '蓄力，能量 +' + e.gain + '（现 ' + e.total + '）'); break;
        case 'gift': out.push(p + '获得 ' + e.n + ' 张【拉回】库存（共 ' + e.total + '）'); break;
        case 'cap': out.push(p + '的仓库容量永久扩大为 ' + e.cap + ' 格'); break;
        case 'buff': out.push(p + '下回合进入' + (e.to === 2 ? '四倍' : '加倍') + '状态'); break;
        case 'oath-new': out.push(N[e.p] + '被登记' + (e.type === 1 ? '织网誓约：' + e.rounds + ' 回合内须出 ' + e.need + ' 次【斩】' : '钞誓约：' + e.rounds + ' 回合内须出 ' + e.need + ' 次【鲤鱼】')); break;
        case 'oath-done': out.push(N[e.p] + '履行了' + (e.type === 1 ? '织网' : '钞') + '誓约'); break;
        case 'oath-fail': out.push(N[e.p] + '未能履行' + (e.type === 1 ? '织网' : '钞') + '誓约，被索命淘汰！'); break;
        case 'kill': out.push(N[e.victim] + '出局（' + e.reasons.map(r => ({ overflow: '爆仓', hit: '被击破', oath: '誓约索命' }[r] || r)).join('、') + '）'); break;
        case 'timeout': out.push('达到回合上限，判和'); break;
        case 'end': out.push(e.winner === 2 ? '本局平局' : N[e.winner] + '获胜'); break;
      }
    }
    return out.join('；');
  }

  return {
    NA, XI_SELF, MAX_ROUNDS, WAREHOUSE_CAP, MAX_CAP, FEAT_DIM,
    HIST_LEN, FEAT_DIM_H, FEAT_DIM_P, PROF_DECAY, emptyProf, profPush, profNext,
    emptyHist, histPush, histOf, encodeH, encodeHP, ATK_MOVES, isAtk,
    OATH_WEAVE_ROUNDS, OATH_NOTE_ROUNDS,
    MOVES, COSTS, WEIGHT, IDX,
    XU, FANG, DIAN, TANG, GUO, XI, FANG2, FAN, ZHI, CUO,
    ZHAN, JIA, DUN, CHAO, LI, FEI, LA, GAO, ZHUA, HUO,
    SINGLE, AOE_ORDER, canAbsorbCard, weightOf, whWeight, singleClash,
    newState, cloneState, legalMask, legalMoves, step, encode, describe
  };
});
