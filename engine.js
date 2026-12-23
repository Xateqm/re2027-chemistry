/*
 * 苯环造物局 · 组合内核
 * 只做一件事：把苯环六个顶点的取代情况，按 D6（旋转 + 镜像）归并。
 * 顶点 0..5 按屏幕上顺时针排列：正上、右上、右下、正下、左下、左上。
 * '.' 表示 H，A/B/C… 表示彼此不同的取代基身份，不指具体元素。
 * 纯函数，无 DOM；浏览器挂到 window.BenzeneEngine，Node 可直接 require 做核验。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BenzeneEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const N = 6;
  // 图鉴只统计一至五取代：至少留下一个 H 作参照位；六取代（六个顶点全占满）整层不纳入。
  const MAX_K = 5;
  const LETTERS = 'ABCDEFGH';
  const SITE_NAMES = ['正上', '右上', '右下', '正下', '左下', '左上'];

  /** 把旧顶点 i 的标记移动到新顶点。rot: i→i+r；ref: i→s−i (mod 6)。 */
  function apply(state, g) {
    const out = new Array(N);
    for (let i = 0; i < N; i++) {
      const j = g.type === 'rot' ? (i + g.r) % N : (g.s - i + N * 4) % N;
      out[j] = state[i];
    }
    return out;
  }

  const D6 = [];
  for (let r = 0; r < N; r++) D6.push({ type: 'rot', r });
  for (let s = 0; s < N; s++) D6.push({ type: 'ref', s });

  function canonical(state) {
    let best = null;
    for (const g of D6) {
      const word = apply(state, g).join('');
      if (best === null || word < best) best = word;
    }
    return best;
  }

  function orbit(state) {
    const out = new Set();
    for (const g of D6) out.add(apply(state, g).join(''));
    return [...out].sort();
  }

  /** 所有把 a 变到 b 的对称操作；空数组表示不是同一个结构。 */
  function equivalences(a, b) {
    const target = Array.isArray(b) ? b.join('') : String(b);
    return D6.filter(g => apply(a, g).join('') === target);
  }

  function describeTransform(g, preferReflection) {
    if (!g) return '恒等';
    if (g.type === 'rot') {
      if (g.r === 0) return '位置原封不动';
      if (g.r === 3) return '把苯环转半圈（3 格）';
      return '把苯环' + (g.r <= 3 ? '顺' : '逆') + '时针转 ' + Math.min(g.r, N - g.r) + ' 格';
    }
    // s 偶数：穿过一对相对顶点；s 奇数：穿过一对相对边的中点。
    const names = ['正上', '右上', '右下', '正下', '左下', '左上'];
    if (g.s % 2 === 0) {
      const a = g.s / 2;
      return '沿「' + names[a] + '—' + names[(a + 3) % 6] + '」这条顶点轴镜像';
    }
    const a = (g.s - 1) / 2;
    return '沿「' + names[a] + names[(a + 1) % 6] + '」与「' + names[(a + 3) % 6] + names[(a + 4) % 6] + '」两条对边中点的连线镜像';
  }

  /** 从等价操作里挑一个最好讲的：优先较短旋转；只在没有非平凡旋转时讲镜像。 */
  function pickTransform(list, preferReflection) {
    if (!list || !list.length) return null;
    if (preferReflection) {
      const ref = list.find(g => g.type === 'ref');
      if (ref) return ref;
    }
    const nonId = list.filter(g => !(g.type === 'rot' && g.r === 0));
    if (!nonId.length) return list[0];
    const rots = nonId.filter(g => g.type === 'rot');
    if (rots.length) return rots.sort((a, b) => Math.min(a.r, 6 - a.r) - Math.min(b.r, 6 - b.r))[0];
    return nonId[0];
  }

  function partitions(n, maxPart) {
    if (n === 0) return [[]];
    if (maxPart === undefined || maxPart > n) maxPart = n;
    const out = [];
    for (let first = maxPart; first >= 1; first--) {
      for (const rest of partitions(n - first, first)) out.push([first, ...rest]);
    }
    return out;
  }

  function patternLabel(counts) {
    return counts.map((n, i) => LETTERS[i].repeat(n)).join('');
  }

  function patternTitle(counts) {
    return counts.map((n, i) => n + ' 个 ' + LETTERS[i]).join(' + ');
  }

  function kChinese(k) {
    return ['零', '一', '两', '三', '四', '五', '六'][k] + '取代';
  }

  function nextPermutation(a) {
    let i = a.length - 2;
    while (i >= 0 && a[i] >= a[i + 1]) i--;
    if (i < 0) return false;
    let j = a.length - 1;
    while (a[j] <= a[i]) j--;
    [a[i], a[j]] = [a[j], a[i]];
    let l = i + 1, r = a.length - 1;
    while (l < r) { [a[l], a[r]] = [a[r], a[l]]; l++; r--; }
    return true;
  }

  /** 用字典序 next_permutation 穷举固定组成的所有涂法，再以 canonical 取一条轨道。 */
  function orbitRepresentatives(counts) {
    const k = counts.reduce((a, b) => a + b, 0);
    const chars = [];
    for (let i = 0; i < N - k; i++) chars.push('.');
    counts.forEach((n, i) => { for (let j = 0; j < n; j++) chars.push(LETTERS[i]); });
    chars.sort();
    const seen = new Set();
    do {
      const word = chars.join('');
      if (!seen.has(word)) seen.add(canonical(chars));
    } while (nextPermutation(chars));
    return [...seen].sort();
  }

  const families = [];
  const byK = {};
  for (let k = 1; k <= MAX_K; k++) {
    byK[k] = [];
    for (const counts of partitions(k)) {
      const label = patternLabel(counts);
      const reps = orbitRepresentatives(counts);
      const fam = {
        id: 'k' + k + '-' + label,
        k, label, counts,
        letters: counts.map((_, i) => LETTERS[i]),
        name: kChinese(k) + ' · ' + label,
        title: patternTitle(counts),
        representatives: reps,
        total: reps.length
      };
      families.push(fam);
      byK[k].push(fam);
    }
  }

  /*
   * “同型”不是看答案碰巧一样，而是看六只位置分别由哪些角色占据。
   * A、B…之外，未取代的空位 H 也是一种角色。把各角色个数从大到小排成一列，
   * 得到的形状相同，计数的方法与结果就相同。例如 AA（2A+4H）和 AAAA（4A+2H）
   * 都是 4+2 型；AAA（3A+3H）却是 3+3 型，不能与它们混为一谈。
   * 每一型第一次出现的那一族叫“基本型”，后来的同型族记住 twinOf 指向它。
   */
  const basicByShape = new Map();
  for (const fam of families) {
    fam.roleCounts = [...fam.counts, N - fam.k].sort((a, b) => b - a);
    fam.shapeKey = fam.roleCounts.join('+');
    fam.shapeText = fam.roleCounts.join('＋');
    const basic = basicByShape.get(fam.shapeKey);
    if (basic) {
      fam.twinOf = basic.id;
    } else {
      fam.twinOf = null;
      basicByShape.set(fam.shapeKey, fam);
    }
  }
  const basicFamilies = families.filter(f => f.twinOf === null);

  const totalsByK = {};
  for (let k = 1; k <= MAX_K; k++) totalsByK[k] = byK[k].reduce((a, f) => a + f.total, 0);
  const grandTotal = families.reduce((a, f) => a + f.total, 0);

  function family(id) { return families.find(f => f.id === id) || null; }

  /** 把内部'ABCD'身份换成实际片段说明，仅用于反馈里的可读化，不参与判定。 */
  function actualName(code) {
    return code.replace(/A/g, 'CH₃').replace(/B/g, '侧链');
  }

  return {
    N, MAX_K, LETTERS, SITE_NAMES, D6, families, byK, totalsByK, grandTotal,
    basicFamilies, basicByShape,
    apply, canonical, orbit, equivalences, describeTransform, pickTransform,
    partitions, patternLabel, patternTitle, orbitRepresentatives, family, actualName
  };
});
