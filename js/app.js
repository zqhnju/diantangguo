/* ============================================================
 * 点膛锅 · 对战页面交互 (app.js)
 * 依赖：engine.js (SFEngine) / ai.js (SFAI) / bots.js (SFBots) / models/nn.js (SFNN)
 * 模式：人机对战(pve)、双人同机(pvp)、AI 观战(watch)
 * ============================================================ */
(function () {
  'use strict';
  const E = window.SFEngine, AI = window.SFAI, B = window.SFBots;
  const $ = (id) => document.getElementById(id);

  const SEAT = ['甲', '乙'];
  const TILE_SUB = ['蓄力', '防御', '点', '膛', '锅', '吸·夺/守', '释放', '反弹', '织网', '超防', '斩', '加倍', '盾', '钞', '鲤鱼', '飞刀', '拉回', '高级', '抓取', '火山'];
  const CAT_CLS = { '辅助': 'c-sup', '防御': 'c-def', '攻击': 'c-atk', '魔法': 'c-mag' };
  const catClass = (m) => CAT_CLS[m.cat[0]] || 'c-sup';
  const INFO_DEFAULT = '把鼠标移到招式上查看说明；「吸」需要选择目标（夺 · 对方 / 守 · 自己）。';

  // ---------- AI 名单 ----------
  const AI_DEFS = [
    { id: 'nn', name: '神经网络 · 专家迭代（跨局画像）', needNet: true },
    { id: 'balanced', name: '机器人 · 均衡' },
    { id: 'rush', name: '机器人 · 贪攻' },
    { id: 'myopic', name: '机器人 · 短视最优' },
    { id: 'charge', name: '机器人 · 蓄点党' },
    { id: 'knife', name: '机器人 · 刀哥' },
    { id: 'turtle', name: '机器人 · 盾苟' },
    { id: 'random', name: '机器人 · 随机乱打' }
  ];
  const AI_SHORT = { nn: '神经网络', balanced: '均衡', rush: '贪攻', myopic: '短视最优', charge: '蓄点党', knife: '刀哥', turtle: '盾苟', random: '随机乱打' };

  // ---------- 模型加载 ----------
  // 资源版本号（与 index.html 的 ?v= 同步）：模型/脚本更新后递增，避免浏览器沿用旧缓存。
  const ASSET_V = '20261231d';
  let net = null;
  function hasProf() { return !!(net && net.dims[0] === E.FEAT_DIM_P); }
  function setBuildNote() {
    const el = $('buildNote');
    if (!el) return;
    if (!net) { el.textContent = '模型未加载'; return; }
    el.textContent = `模型 ${net.dims.join('×')} · ${net.nParams().toLocaleString('en-US')} 参数 · 贪心解码` + (hasProf() ? ' · 跨局对手画像' : '');
  }
  function tryLoadModel() {
    const obj = window.SFNN;
    if (obj && obj.dims) {
      try { net = AI.Net.fromJSON(obj); setBuildNote(); } catch (e) { console.warn('nn.js 加载失败', e); }
    }
  }
  function fetchModel() {
    if (net || fetchTried || !window.fetch || location.protocol === 'file:') return;
    fetchTried = true;
    fetch('models/nn.json?v=' + ASSET_V).then(r => (r.ok ? r.json() : null)).then((obj) => {
      if (!obj || !obj.dims) return;
      try { net = AI.Net.fromJSON(obj); setBuildNote(); refreshSelects(); renderAll(); } catch (e) { console.warn(e); }
    }).catch(() => {});
  }

  // ---------- 选择框 ----------
  function populateSelect(sel, prefer) {
    const cur = sel.value || prefer;
    sel.innerHTML = '';
    for (const d of AI_DEFS) {
      const o = document.createElement('option');
      o.value = d.id;
      const locked = d.needNet && !net;
      o.textContent = d.name + (locked ? '（未加载）' : '');
      if (locked) o.disabled = true;
      sel.appendChild(o);
    }
    const valid = (id) => AI_DEFS.some(d => d.id === id && (!d.needNet || !!net));
    sel.value = valid(cur) ? cur : (valid(prefer) ? prefer : 'balanced');
  }
  function refreshSelects() {
    populateSelect($('selOpp'), G.opp || 'nn');
    populateSelect($('selWatchA'), G.wA || 'nn');
    populateSelect($('selWatchB'), G.wB || 'balanced');
    G.opp = $('selOpp').value; G.wA = $('selWatchA').value; G.wB = $('selWatchB').value;
  }
  function initSelects() {
    populateSelect($('selOpp'), 'nn');
    populateSelect($('selWatchA'), 'nn');
    populateSelect($('selWatchB'), 'balanced');
    G.opp = $('selOpp').value; G.wA = $('selWatchA').value; G.wB = $('selWatchB').value;
    G.speed = +$('selSpeed').value || 950;
  }

  // ---------- 游戏状态 ----------
  const G = {
    mode: 'pve',
    opp: 'nn', wA: 'nn', wB: 'balanced', speed: 950,
    s: E.newState(),
    rnd: AI.mulberry32(((Date.now() & 0x7fffffff) ^ (Math.random() * 0x7fffffff)) >>> 0),
    phase: 'pick',      // pve: pick | over；pvp: pick0 | gate | pick1 | over；watch: watch | over
    pvpPick: null,
    paused: false,
    timer: null,
    last: null,
    history: [],
    targetOpen: false,
    oppProf: E.emptyProf(),   // 人机对战：你的跨局出招习惯画像（EMA 频率，跨局保留并写入 localStorage）
    hprofN: 0,                // 已计入画像的你的出招次数（仅用于界面展示）
    wProf: [E.emptyProf(), E.emptyProf()] // AI 观战：甲 / 乙各自的跨局习惯画像（本次会话内保留）
  };

  // ---------- 跨局对手画像（localStorage 持久化） ----------
  const HP_KEY = 'sf_hprof_v1';
  function loadHProf() {
    try {
      const raw = JSON.parse(localStorage.getItem(HP_KEY) || 'null');
      if (raw && raw.p && raw.p.length === E.NA) {
        for (let i = 0; i < E.NA; i++) G.oppProf[i] = +raw.p[i] || 0;
        G.hprofN = raw.n | 0;
      }
    } catch (e) { /* 隐私模式等场景下不可用则仅内存保留 */ }
  }
  function saveHProf() {
    try { localStorage.setItem(HP_KEY, JSON.stringify({ p: Array.from(G.oppProf, v => +v.toFixed(4)), n: G.hprofN })); } catch (e) { /* ignore */ }
  }
  function resetHProf() {
    G.oppProf = E.emptyProf(); G.hprofN = 0; saveHProf(); renderHabit();
  }

  function short(id) { return AI_SHORT[id] || id; }
  function logNames() { return G.mode === 'pve' ? ['你', '对手'] : ['甲', '乙']; }
  function moveIdx(action) { return action === E.XI_SELF ? E.XI : action; }
  function glyphOf(action) { return E.MOVES[moveIdx(action)].glyph; }

  function seatName(p) {
    if (G.mode === 'pve') return p === 0 ? '你' : '对手';
    if (G.mode === 'watch') return (p === 0 ? '甲' : '乙') + '（AI）';
    return p === 0 ? '玩家甲' : '玩家乙';
  }
  function seatAiTag(p) {
    if (G.mode === 'pve') return p === 1 ? '🤖 ' + short(G.opp) : '';
    if (G.mode === 'watch') return '🤖 ' + short(p === 0 ? G.wA : G.wB);
    return '';
  }
  function actingSeat() {
    if (G.phase === 'over') return -1;
    if (G.mode === 'pve') return G.phase === 'pick' ? 0 : -1;
    if (G.mode === 'pvp') return G.phase === 'pick0' ? 0 : (G.phase === 'pick1' ? 1 : -1);
    return -1;
  }

  // ---------- AI 决策 ----------
  // 神经网络按「贪心」解码：输入携带最近 6 回合的双方出招历史与对手习惯画像
  //（285 维画像模型在人机对战读你的跨局画像 G.oppProf，AI 观战读对方座位的 G.wProf），
  // 取合法动作中概率最大者。画像使同一局面下的出招随对手长期习惯而变，贪心策略
  // 不再是固定纯策略；解码温度扫描显示对画像模型贪心明显强于任何低温采样。
  function nnHist(p) {
    const h = E.histOf(G.history, p);
    h.prof = G.mode === 'watch' ? G.wProf[1 - p] : G.oppProf;
    return h;
  }
  function aiAct(id, s, p, rnd) {
    if (id === 'nn') {
      if (!net) return B.BOTS.balanced.fn(s, p, rnd);
      const probs = AI.probsAt(net, s, p, 1, null, nnHist(p));
      let best = 0, bv = -1;
      for (let i = 0; i < E.NA; i++) if (probs[i] > bv) { bv = probs[i]; best = i; }
      return best;
    }
    const bot = B.BOTS[id] || B.BOTS.balanced;
    return bot.fn(s, p, rnd);
  }

  // ---------- 渲染：状态面板 ----------
  function panelHTML(p) {
    const q = G.s.p[p];
    const chips = q.wh.map((c) => {
      const m = E.MOVES[c];
      return `<span class="chip ${catClass(m)}" title="${m.name} · 占 ${E.WEIGHT[c]} 格">${m.glyph}<small>${E.WEIGHT[c]}</small></span>`;
    }).join('');
    const wsum = E.whWeight(q.wh);
    const buffTxt = q.buff > 0 ? '×' + (1 << q.buff) : '—';
    const buffOn = q.buff > 0 ? ' on' : '';
    let oathHTML = '<span class="oath-none">无</span>';
    if (q.oath === 1) {
      const danger = q.ot <= 2 ? ' oath-danger' : '';
      oathHTML = `<span class="oath-chip oath-weave${danger}">织网誓约：须出【斩】×${q.od} · 剩 ${q.ot} 回合</span>`;
    } else if (q.oath === 2) {
      const danger = q.ot <= 1 ? ' oath-danger' : '';
      oathHTML = `<span class="oath-chip oath-note${danger}">钞誓约：须出【鲤】×${q.od} · 剩 ${q.ot} 回合</span>`;
    }
    const aiTag = seatAiTag(p);
    return `
      <div class="panel-head">
        <span class="p-seat">${SEAT[p]}</span>
        <span class="pname">${seatName(p)}</span>
        <span class="pbadge">${p === 0 ? '先手' : '后手'}</span>
        ${aiTag ? `<span class="pai">${aiTag}</span>` : ''}
      </div>
      <div class="stats">
        <div class="stat stat-e"><small>能量</small><b>${q.e}</b></div>
        <div class="stat stat-sh"><small>护盾</small><b>${q.sh}</b></div>
        <div class="stat stat-st"><small>拉回库存</small><b>${q.st}</b></div>
        <div class="stat stat-buff${buffOn}"><small>本回合状态</small><b>${buffTxt}</b></div>
      </div>
      <div class="wh-row">
        <span class="wh-label">仓库 <b>${wsum}</b>/<b>${q.cap}</b> 格</span>
        <div class="wh-slots">${chips || '<span class="wh-empty">空</span>'}</div>
      </div>
      <div class="oath-row"><span class="oath-label">誓约</span>${oathHTML}</div>`;
  }
  function renderPanels() {
    $('panel0').innerHTML = panelHTML(0);
    $('panel1').innerHTML = panelHTML(1);
    const act = actingSeat();
    $('panel0').classList.toggle('active', act === 0);
    $('panel1').classList.toggle('active', act === 1);
    const over = G.phase === 'over';
    $('panel0').classList.toggle('dead', over && G.s.winner === 1);
    $('panel1').classList.toggle('dead', over && G.s.winner === 0);
  }

  // ---------- 渲染：亮招区 ----------
  function rvTile(action) {
    const idx = moveIdx(action);
    const m = E.MOVES[idx];
    const tag = action === E.XI_SELF ? '<em>守</em>' : (idx === E.XI ? '<em>夺</em>' : '');
    return `<span class="rv-tile ${catClass(m)}" title="${m.name}">${m.glyph}${tag}</span>`;
  }
  function renderReveal() {
    const over = G.s.over;
    $('roundChip').textContent = over ? `共 ${Math.max(0, G.s.round - 1)} 回合` : `第 ${G.s.round} 回合`;
    const e = G.last;
    if (!e) {
      $('revealRound').textContent = G.mode === 'watch' ? 'AI 自动对弈中…' : '双方出招后在此亮招';
      $('revealMoves').innerHTML = '';
      $('revealTexts').innerHTML = '';
      return;
    }
    const names = logNames();
    $('revealRound').textContent = `第 ${e.round} 回合亮招`;
    $('revealMoves').innerHTML =
      `<span class="rv-side">${names[0]}</span>${rvTile(e.a0)}<span class="rv-vs">VS</span>${rvTile(e.a1)}<span class="rv-side">${names[1]}</span>`;
    $('revealTexts').innerHTML = e.texts.map(t => `<li>${t}</li>`).join('');
  }

  // ---------- 渲染：招式盘 ----------
  function buildGrid() {
    const grid = $('moveGrid');
    grid.innerHTML = '';
    E.MOVES.forEach((m, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tile ' + catClass(m);
      btn.dataset.i = String(i);
      const cost = i === E.LA ? '库存×1' : (m.cost > 0 ? '⚡' + m.cost : '免费');
      btn.innerHTML = `<span class="tile-cost">${cost}</span><span class="tile-glyph">${m.glyph}</span><span class="tile-name">${TILE_SUB[i]}</span>`;
      btn.title = `${m.name}（${m.catName}）`;
      btn.setAttribute('aria-label', `${m.name}：${m.desc}`);
      btn.addEventListener('click', () => onTile(i));
      btn.addEventListener('mouseenter', () => showInfo(i));
      btn.addEventListener('focus', () => showInfo(i));
      btn.addEventListener('mouseleave', () => resetInfo());
      btn.addEventListener('blur', () => resetInfo());
      grid.appendChild(btn);
    });
  }
  function renderGrid() {
    const act = actingSeat();
    const mask = act >= 0 ? E.legalMask(G.s, act) : null;
    const tiles = $('moveGrid').children;
    for (let i = 0; i < tiles.length; i++) {
      const btn = tiles[i];
      const ok = !!mask && !!mask[i];
      btn.disabled = !ok;
      btn.classList.toggle('open', i === E.XI && G.targetOpen);
    }
    $('controls').classList.toggle('idle', act < 0);
    $('targetPicker').hidden = !(G.targetOpen && act >= 0);
    if (G.targetOpen && act >= 0) {
      const buff = G.s.p[act].buff;
      const note = $('tpNote');
      if (buff > 0) {
        note.hidden = false;
        note.textContent = `当前处于${buff === 2 ? '四倍' : '加倍'}状态：2 人局中「吸」须选 2 名不同玩家（对方 + 自己）→ 夺招与守招同时生效，仓库容量将永久 ×${1 << buff}（上限 96）。`;
      } else {
        note.hidden = true; note.textContent = '';
      }
    }
  }
  function showInfo(i) {
    const m = E.MOVES[i];
    const costTxt = i === E.LA ? '费 0，额外消耗 1 张拉回库存' : `费 ${m.cost}`;
    $('infoStrip').innerHTML = `<b>${m.glyph} · ${m.name}</b>（${m.catName}，${costTxt}，占 ${m.weight} 格）：${m.desc}`;
  }
  function resetInfo() { $('infoStrip').textContent = INFO_DEFAULT; }

  // ---------- 渲染：提示与记录 ----------
  function renderControls() {
    const act = actingSeat();
    const tl = $('turnLabel'), ts = $('turnSub');
    if (G.mode === 'pve') {
      if (G.phase === 'over') { tl.textContent = '本局结束'; ts.textContent = '点击「新局」或结果弹窗中的「再来一局」继续'; }
      else { tl.textContent = '轮到你出招'; ts.textContent = '你执甲（先手结算） · 对手：' + short(G.opp); }
    } else if (G.mode === 'pvp') {
      if (G.phase === 'pick0') { tl.textContent = '甲（先手）请出招'; ts.textContent = '乙请回避屏幕'; }
      else if (G.phase === 'gate') { tl.textContent = '请把设备交给乙'; ts.textContent = '点击弹窗按钮后由乙出招'; }
      else if (G.phase === 'pick1') { tl.textContent = '乙（后手）请出招'; ts.textContent = '甲已锁定本回合出招'; }
      else { tl.textContent = '本局结束'; ts.textContent = '点击「新局」继续'; }
    } else {
      if (G.phase === 'over') { tl.textContent = '观战结束'; ts.textContent = '点击「新局」再来一场'; }
      else if (G.paused) { tl.textContent = '观战已暂停'; ts.textContent = '点击「继续」恢复自动对弈'; }
      else { tl.textContent = 'AI 观战中'; ts.textContent = `${short(G.wA)} vs ${short(G.wB)} · 每回合约 ${G.speed}ms`; }
    }
  }
  function renderLog() {
    $('logList').innerHTML = G.history.map((e) => {
      const names = logNames();
      const out = e.res.outcome;
      let tag = '';
      if (out) {
        if (out.winner === 2) tag = `<span class="li-res li-draw">${out.reason === 'timeout' ? '超时 · 平局' : '平局'}</span>`;
        else tag = `<span class="li-res li-win">${names[out.winner]} 胜</span>`;
      }
      return `<li class="log-item${out ? ' final' : ''}">
        <span class="li-round">#${e.round}</span>
        <span class="li-moves">${rvTile(e.a0)}<span class="li-x">×</span>${rvTile(e.a1)}</span>
        ${tag}
      </li>`;
    }).join('');
  }
  // 人机对战设置行中的「对手习惯」提示（仅 285 维画像模型显示）
  function renderHabit() {
    const note = $('habitNote'), btn = $('btnHabitReset');
    if (!note || !btn) return;
    let mass = 0; for (let a = 0; a < E.NA; a++) mass += G.oppProf[a];
    const show = hasProf() && mass > 0.01;
    note.hidden = !show; btn.hidden = !show;
    if (!show) { note.textContent = ''; note.title = ''; return; }
    const freq = new Float64Array(20); // 「吸·守」并入「吸」展示
    for (let a = 0; a < E.NA; a++) freq[a === E.XI_SELF ? E.XI : a] += G.oppProf[a];
    const top = Array.from(freq.keys()).sort((x, y) => freq[y] - freq[x]).slice(0, 3);
    note.textContent = '已记住你的习惯：' + top.map(i => `${E.MOVES[i].glyph} ${(freq[i] / mass * 100).toFixed(0)}%`).join(' · ') + `（共观察 ${G.hprofN} 招）`;
    note.title = '神经网络跨局记住你常出的招式并调整针对策略（画像随每回合更新）；点「重置习惯」可清除。';
  }
  function renderAll() { renderPanels(); renderReveal(); renderGrid(); renderControls(); renderLog(); renderHabit(); }

  // ---------- 回合流程 ----------
  function stopWatch() { if (G.timer) { clearTimeout(G.timer); G.timer = null; } }
  function scheduleWatch(delay) {
    stopWatch();
    if (G.mode !== 'watch' || G.s.over || G.paused) return;
    G.timer = setTimeout(() => {
      G.timer = null;
      if (G.mode !== 'watch' || G.s.over || G.paused) return;
      const a0 = aiAct(G.wA, G.s, 0, G.rnd);
      const a1 = aiAct(G.wB, G.s, 1, G.rnd);
      resolveRound(a0, a1);
    }, delay !== undefined ? delay : G.speed);
  }
  function resolveRound(a0, a1) {
    const prev = G.s;
    const res = E.step(prev, a0, a1);
    const entry = { round: prev.round, a0, a1, res, texts: E.describe(prev, a0, a1, res, logNames()).split('；').filter(Boolean) };
    G.history.unshift(entry);
    if (G.history.length > 60) G.history.pop();
    // 跨局对手画像：人机对战记你的出招（持久化）；AI 观战记双方出招（会话内跨局保留）
    if (G.mode === 'pve') { E.profPush(G.oppProf, a0); G.hprofN++; saveHProf(); }
    else if (G.mode === 'watch') { E.profPush(G.wProf[0], a0); E.profPush(G.wProf[1], a1); }
    G.last = entry;
    G.s = res.next;
    G.targetOpen = false;
    if (G.s.over) {
      G.phase = 'over';
      stopWatch();
      renderAll();
      showResult(entry);
    } else {
      if (G.mode === 'watch') { G.phase = 'watch'; renderAll(); scheduleWatch(); }
      else if (G.mode === 'pvp') { G.phase = 'pick0'; renderAll(); }
      else { G.phase = 'pick'; renderAll(); }
    }
  }
  function onTile(i) {
    const act = actingSeat();
    if (act < 0) return;
    if (!E.legalMask(G.s, act)[i]) return;
    if (i === E.XI) {
      G.targetOpen = !G.targetOpen;
      renderGrid();
      return;
    }
    submitAction(i);
  }
  function submitAction(a) {
    G.targetOpen = false;
    if (G.mode === 'pve') {
      const aiA = aiAct(G.opp, G.s, 1, G.rnd);
      resolveRound(a, aiA);
    } else if (G.mode === 'pvp') {
      if (G.phase === 'pick0') {
        G.pvpPick = a; G.phase = 'gate';
        renderAll();
        $('gateModal').hidden = false;
      } else if (G.phase === 'pick1') {
        const a0 = G.pvpPick; G.pvpPick = null;
        resolveRound(a0, a);
      }
    }
  }

  // ---------- 弹窗 ----------
  function showResult(entry) {
    const out = entry.res.outcome;
    const w = out ? out.winner : 2;
    const timeout = out && out.reason === 'timeout';
    let icon = '🏆', title = '', sub = '';
    if (G.mode === 'pve') {
      if (w === 0) { icon = '🏆'; title = '你赢了！'; }
      else if (w === 1) { icon = '💥'; title = '惜败'; }
      else { icon = timeout ? '⏳' : '🤝'; title = timeout ? '超时判和' : '平局'; }
      sub = `第 ${entry.round} 回合 · 对手：${short(G.opp)}`;
    } else if (G.mode === 'pvp') {
      icon = w === 2 ? (timeout ? '⏳' : '🤝') : '🏆';
      title = w === 2 ? (timeout ? '超时判和' : '平局') : `${SEAT[w]}（${seatName(w)}）获胜！`;
      sub = `第 ${entry.round} 回合`;
    } else {
      icon = w === 2 ? (timeout ? '⏳' : '🤝') : '🏆';
      title = w === 2 ? (timeout ? '超时判和' : '平局') : `${SEAT[w]}（${short(w === 0 ? G.wA : G.wB)}）获胜！`;
      sub = `第 ${entry.round} 回合 · ${short(G.wA)} vs ${short(G.wB)}`;
    }
    $('resultIcon').textContent = icon;
    $('resultTitle').textContent = title;
    const tail = entry.texts.slice(-2).join('；');
    $('resultSub').textContent = sub + (tail ? ' · ' + tail : '');
    $('resultModal').hidden = false;
  }
  function closeResult() { $('resultModal').hidden = true; }
  function openRules() { $('rulesModal').hidden = false; }
  function closeRules() { $('rulesModal').hidden = true; }

  // ---------- 新局 / 模式 ----------
  function newGame() {
    stopWatch();
    $('resultModal').hidden = true;
    $('gateModal').hidden = true;
    G.s = E.newState();
    G.history = []; G.last = null; G.pvpPick = null; G.paused = false; G.targetOpen = false;
    G.phase = G.mode === 'watch' ? 'watch' : (G.mode === 'pvp' ? 'pick0' : 'pick');
    $('btnPause').textContent = '暂停';
    renderAll();
    if (G.mode === 'watch') scheduleWatch(650);
  }
  function setMode(mode) {
    G.mode = mode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('setupPve').hidden = mode !== 'pve';
    $('setupPvp').hidden = mode !== 'pvp';
    $('setupWatch').hidden = mode !== 'watch';
    newGame();
  }
  function togglePause() {
    if (G.mode !== 'watch' || G.phase === 'over') return;
    G.paused = !G.paused;
    $('btnPause').textContent = G.paused ? '继续' : '暂停';
    if (G.paused) stopWatch(); else scheduleWatch();
    renderControls();
  }

  // ---------- 规则弹窗：二十式表 ----------
  function fillRulesMoves() {
    const tb = $('rulesMovesBody');
    if (!tb) return;
    tb.innerHTML = E.MOVES.map((m, i) =>
      `<tr><td>${i + 1}</td><td><b>${m.glyph}</b> ${m.name}${m.alias ? '<small>（' + m.alias + '）</small>' : ''}</td><td>${m.catName}</td><td>${m.cost}</td><td>${m.weight}</td><td>${m.desc}</td></tr>`
    ).join('');
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    $('btnNew').addEventListener('click', newGame);
    $('btnRules').addEventListener('click', openRules);
    $('btnRulesClose').addEventListener('click', closeRules);
    $('rulesModal').addEventListener('click', (ev) => { if (ev.target === $('rulesModal')) closeRules(); });
    $('btnAgain').addEventListener('click', () => { closeResult(); newGame(); });
    $('btnCloseResult').addEventListener('click', closeResult);
    $('btnGateGo').addEventListener('click', () => {
      $('gateModal').hidden = true;
      if (G.mode === 'pvp' && G.phase === 'gate') { G.phase = 'pick1'; renderAll(); }
    });
    $('tpClaim').addEventListener('click', () => submitAction(E.XI));
    $('tpGuard').addEventListener('click', () => submitAction(E.XI_SELF));
    $('tpCancel').addEventListener('click', () => { G.targetOpen = false; renderGrid(); });
    $('selOpp').addEventListener('change', (ev) => { G.opp = ev.target.value; newGame(); });
    $('btnHabitReset').addEventListener('click', resetHProf);
    $('selWatchA').addEventListener('change', (ev) => { G.wA = ev.target.value; G.wProf = [E.emptyProf(), E.emptyProf()]; newGame(); });
    $('selWatchB').addEventListener('change', (ev) => { G.wB = ev.target.value; G.wProf = [E.emptyProf(), E.emptyProf()]; newGame(); });
    $('selSpeed').addEventListener('change', (ev) => { G.speed = +ev.target.value || 950; renderControls(); });
    $('btnPause').addEventListener('click', togglePause);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (!$('rulesModal').hidden) closeRules();
        else if (!$('resultModal').hidden) closeResult();
        else if (G.targetOpen) { G.targetOpen = false; renderGrid(); }
      }
    });
  }

  // ---------- 启动 ----------
  function boot() {
    if (!E || !AI || !B) return;
    tryLoadModel();
    fetchModel();
    loadHProf();
    setBuildNote();
    buildGrid();
    fillRulesMoves();
    initSelects();
    bindEvents();
    resetInfo();
    setMode('pve');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
