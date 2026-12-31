/* ============================================================
 * 点膛锅 · 策略网络运行时 (ai.js)
 * 纯 JavaScript 实现的小型 MLP：输入 175 维局面特征（带历史 263 维、带跨局画像 285 维），
 * 输出 NA(=21) 个动作 logits + 1 个价值
 * 既可在浏览器中加载训练好的权重（window.SFAI），也可被 Node 训练脚本 require
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.SFAI = factory(root.SFEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // ---- 随机数 ------------------------------------------------------------
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function randn(rnd) {
    let u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ---- MLP：dims = [FEAT_DIM, H1, H2, NA+1]；隐藏层 tanh，输出层线性 ----------------
  // 输出向量 out[0..NA-1] = 策略 logits，out[NA] = 价值 V(s)
  class Net {
    constructor(dims, seed) {
      this.dims = dims.slice();
      this.W = []; this.b = [];
      const rnd = mulberry32((seed || 1) >>> 0);
      for (let l = 0; l < dims.length - 1; l++) {
        const nin = dims[l], nout = dims[l + 1];
        const scale = Math.sqrt(1.5 / (nin + nout)); // Xavier 略放大，适配 tanh
        const W = new Float32Array(nin * nout);
        for (let i = 0; i < W.length; i++) W[i] = randn(rnd) * scale;
        // 输出层初始化为接近零，使初始策略接近均匀
        if (l === dims.length - 2) { for (let i = 0; i < W.length; i++) W[i] *= 0.1; }
        this.W.push(W);
        this.b.push(new Float32Array(nout));
      }
      this._m = null; this._v = null; // Adam 动量
      this._gW = null; this._gb = null;
      this._initBuffers();
    }
    _initBuffers() {
      this._gW = this.W.map(w => new Float32Array(w.length));
      this._gb = this.b.map(b => new Float32Array(b.length));
      this._m = this.W.map(w => new Float32Array(w.length)).concat(this.b.map(b => new Float32Array(b.length)));
      this._v = this.W.map(w => new Float32Array(w.length)).concat(this.b.map(b => new Float32Array(b.length)));
    }
    nParams() { let n = 0; for (const w of this.W) n += w.length; for (const b of this.b) n += b.length; return n; }

    // x: Float32Array(dims[0])；cache 可选（训练时复用缓冲）
    forward(x, cache) {
      const d = this.dims, L = d.length - 1;
      const c = cache || {};
      let a = x;
      const acts = [x];
      for (let l = 0; l < L; l++) {
        const nin = d[l], nout = d[l + 1];
        const W = this.W[l], b = this.b[l];
        const z = new Float32Array(nout);
        for (let j = 0; j < nout; j++) {
          let s = b[j];
          const off = j * nin;
          for (let i = 0; i < nin; i++) s += W[off + i] * a[i];
          z[j] = s;
        }
        if (l < L - 1) {
          const h = new Float32Array(nout);
          for (let j = 0; j < nout; j++) h[j] = Math.tanh(z[j]);
          acts.push(h); a = h;
        } else { acts.push(z); a = z; }
      }
      c.acts = acts;
      c.out = a;
      return a;
    }
    // 反向传播：gOut 为对输出的梯度（长度 21），累加到 _gW/_gb
    backward(cache, gOut) {
      const d = this.dims, L = d.length - 1, acts = cache.acts;
      let g = gOut;
      for (let l = L - 1; l >= 0; l--) {
        const nin = d[l], nout = d[l + 1];
        const a = acts[l];
        const W = this.W[l], gW = this._gW[l], gb = this._gb[l];
        const gz = new Float32Array(nout);
        if (l < L - 1) {
          // 隐藏层经过 tanh：dh = g; dz = dh * (1 - h^2)
          const h = acts[l + 1];
          for (let j = 0; j < nout; j++) gz[j] = g[j] * (1 - h[j] * h[j]);
        } else {
          for (let j = 0; j < nout; j++) gz[j] = g[j];
        }
        for (let j = 0; j < nout; j++) {
          const gj = gz[j];
          if (gj === 0) continue;
          gb[j] += gj;
          const off = j * nin;
          for (let i = 0; i < nin; i++) gW[off + i] += gj * a[i];
        }
        if (l > 0) {
          const ga = new Float32Array(nin);
          for (let j = 0; j < nout; j++) {
            const gj = gz[j];
            if (gj === 0) continue;
            const off = j * nin;
            for (let i = 0; i < nin; i++) ga[i] += W[off + i] * gj;
          }
          g = ga;
        }
      }
    }
    zeroGrad() {
      for (const g of this._gW) g.fill(0);
      for (const g of this._gb) g.fill(0);
    }
    // Adam 更新；gradClip：全局 L2 范数裁剪
    adamStep(lr, t, gradClip) {
      const b1 = 0.9, b2 = 0.999, eps = 1e-8;
      // 梯度范数
      let norm2 = 0;
      for (const g of this._gW) for (let i = 0; i < g.length; i++) norm2 += g[i] * g[i];
      for (const g of this._gb) for (let i = 0; i < g.length; i++) norm2 += g[i] * g[i];
      const norm = Math.sqrt(norm2);
      const scale = (gradClip && norm > gradClip) ? gradClip / norm : 1;
      const bc1 = 1 - Math.pow(b1, t), bc2 = 1 - Math.pow(b2, t);
      const step = lr * scale;
      let mi = 0;
      for (let l = 0; l < this.W.length; l++) {
        const W = this.W[l], g = this._gW[l], m = this._m[mi], v = this._v[mi]; mi++;
        for (let i = 0; i < W.length; i++) {
          const gi = g[i];
          m[i] = b1 * m[i] + (1 - b1) * gi;
          v[i] = b2 * v[i] + (1 - b2) * gi * gi;
          W[i] -= step * (m[i] / bc1) / (Math.sqrt(v[i] / bc2) + eps);
        }
      }
      for (let l = 0; l < this.b.length; l++) {
        const B = this.b[l], g = this._gb[l], m = this._m[mi], v = this._v[mi]; mi++;
        for (let i = 0; i < B.length; i++) {
          const gi = g[i];
          m[i] = b1 * m[i] + (1 - b1) * gi;
          v[i] = b2 * v[i] + (1 - b2) * gi * gi;
          B[i] -= step * (m[i] / bc1) / (Math.sqrt(v[i] / bc2) + eps);
        }
      }
    }
    toJSON() {
      const r = (x) => Math.round(x * 1e6) / 1e6;
      return { dims: this.dims, W: this.W.map(w => Array.from(w, r)), b: this.b.map(b => Array.from(b, r)) };
    }
    static fromJSON(obj) {
      const n = new Net(obj.dims, 1);
      for (let l = 0; l < n.W.length; l++) {
        const W = n.W[l], src = obj.W[l];
        for (let i = 0; i < W.length; i++) W[i] = src[i];
        const b = n.b[l], sb = obj.b[l];
        for (let i = 0; i < b.length; i++) b[i] = sb[i];
      }
      return n;
    }
  }

  // ---- 给定 logits 与合法性掩码做 softmax ---------------------------------
  function maskedProbs(logits, mask, out, temperature) {
    const T = temperature || 1;
    const N = E.NA;
    const o = out || new Float32Array(N);
    let mx = -Infinity;
    for (let i = 0; i < N; i++) if (mask[i]) { const v = logits[i] / T; if (v > mx) mx = v; }
    let sum = 0;
    for (let i = 0; i < N; i++) {
      if (mask[i]) { const e = Math.exp(logits[i] / T - mx); o[i] = e; sum += e; }
      else o[i] = 0;
    }
    if (sum <= 0) { // 理论上不会发生（蓄永远合法）
      for (let i = 0; i < N; i++) o[i] = i === 0 ? 1 : 0;
      return o;
    }
    for (let i = 0; i < N; i++) o[i] /= sum;
    return o;
  }
  function sampleFrom(probs, rnd) {
    let u = rnd(), c = 0;
    for (let i = 0; i < probs.length; i++) { c += probs[i]; if (u < c) return i; }
    for (let i = probs.length - 1; i >= 0; i--) if (probs[i] > 0) return i;
    return 0;
  }
  // 进攻加权：把进攻招式（E.isAtk）的概率乘以 (1+η) 后重新归一化；η=0 原样返回
  function atkTilt(probs, eta, out) {
    if (!eta) return probs;
    const o = out || new Float32Array(probs.length);
    let Z = 0;
    for (let i = 0; i < probs.length; i++) { const v = probs[i] * (i < E.NA && E.isAtk(i) ? 1 + eta : 1); o[i] = v; Z += v; }
    if (Z > 0) for (let i = 0; i < o.length; i++) o[i] /= Z;
    return o;
  }
  function argmaxLegal(logits, mask) {
    const N = E.NA;
    let best = -1, bv = -Infinity;
    for (let i = 0; i < N; i++) if (mask[i] && logits[i] > bv) { bv = logits[i]; best = i; }
    return best < 0 ? 0 : best;
  }
  // 状态 s 下行动方 p 的策略分布（带掩码）；hist 对 263 维历史模型与 285 维画像模型生效
  function encodeAt(net, s, p, hist) {
    const d0 = net.dims[0];
    if (d0 === E.FEAT_DIM_P) return E.encodeHP(s, p, hist);
    if (d0 === E.FEAT_DIM_H) return E.encodeH(s, p, hist);
    return E.encode(s, p);
  }
  function probsAt(net, s, p, temperature, out, hist) {
    const N = E.NA;
    const x = encodeAt(net, s, p, hist);
    const y = net.forward(x);
    const mask = E.legalMask(s, p);
    const logits = new Float32Array(N);
    for (let i = 0; i < N; i++) logits[i] = y[i];
    return maskedProbs(logits, mask, out, temperature);
  }
  function valueAt(net, s, p, hist) {
    const x = encodeAt(net, s, p, hist);
    return net.forward(x)[E.NA];
  }

  return { Net, mulberry32, randn, maskedProbs, sampleFrom, argmaxLegal, probsAt, valueAt, encodeAt, atkTilt };
});
