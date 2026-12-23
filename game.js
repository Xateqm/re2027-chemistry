/*
 * 苯环造物局 · 交互与成长
 * 结构判定全部交给 engine.js（D6 轨道）；本文件只负责实验台、讲解、图鉴和奖状。
 * 无依赖、无网络请求、无构建步骤；进度只写入本机 localStorage。
 */
(function () {
  'use strict';

  const E = window.BenzeneEngine;
  if (!E) {
    document.body.innerHTML = '<p style="padding:32px;color:#fff">组合内核未能载入，请确认 engine.js 与 index.html 在同一目录。</p>';
    return;
  }

  /* 共用音效由 ../shared/audio.js 合成；默认开启，首次真实触摸、点击或按键后才出声。
     共享模块缺失、被拦截或合成失败时静默跳过，游戏的核心玩法不依赖声音。 */
  function sfx(fn) {
    const A = window.RE2027Audio;
    if (!A || typeof A[fn] !== 'function') return;
    try { A[fn](); } catch (err) { /* 音效失效不影响游戏 */ }
  }

  const KEY = 're2027-chem-benzene-v1';
  const TOTAL = E.grandTotal;
  const MAX_K = E.MAX_K;
  const FAMILIES = E.families;
  const FAMILY_BY_ID = new Map(FAMILIES.map(f => [f.id, f]));
  const REP_INFO = new Map();
  FAMILIES.forEach(f => f.representatives.forEach((rep, index) => REP_INFO.set(rep, { familyId: f.id, index })));
  const BASIC_BY_LABEL = new Map(E.basicFamilies.map(f => [f.label, f]));
  const SITE_NAMES = E.SITE_NAMES;
  const GUESS_OPTIONS = [6, 8, 9, 10, 12];
  const $ = id => document.getElementById(id);
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const VIA_LABEL = { exam: '真题入册', manual: '亲手登记', demo: '推演补全', pattern: '辨型过关' };
  /*
   * 同型辨识的四个选项：正确项就是 fam.twinOf 指向的基本型。
   * 干扰项只从十个基本型里挑，避免“拿一个回声当答案”的歧义；
   * 顺序有意交错，不能靠位置、族名长短或选项数字猜对。
   */
  const TWIN_OPTIONS = {
    'AAAA': ['AAA', 'AB', 'AA', 'A'],
    'AAAB': ['AAA', 'AB', 'AAB', 'ABC'],
    'AAAAA': ['AA', 'A', 'AB', 'AAA'],
    'AAAAB': ['AA', 'AAA', 'AAB', 'AB'],
    'AAABB': ['AAB', 'AAA', 'ABC', 'AABC'],
    'AAABC': ['ABC', 'AAB', 'AABC', 'AAA'],
    'AABBC': ['AABB', 'AABC', 'ABCD', 'AAB'],
    'AABCD': ['AABC', 'AABB', 'ABCD', 'ABC']
  };

  /* ── 真题九种：真实结构、名称、通用结构串 ─────────────────────── */
  const OH_REPS = [
    { code: 'OH-1', sites: [1, 2], tag: '2,3-二甲基', name: '2,3-二甲基-1-(1-羟乙基)苯' },
    { code: 'OH-2', sites: [1, 3], tag: '2,4-二甲基', name: '2,4-二甲基-1-(1-羟乙基)苯' },
    { code: 'OH-3', sites: [1, 4], tag: '2,5-二甲基', name: '2,5-二甲基-1-(1-羟乙基)苯' },
    { code: 'OH-4', sites: [1, 5], tag: '2,6-二甲基', name: '2,6-二甲基-1-(1-羟乙基)苯' },
    { code: 'OH-5', sites: [2, 3], tag: '3,4-二甲基', name: '3,4-二甲基-1-(1-羟乙基)苯' },
    { code: 'OH-6', sites: [2, 4], tag: '3,5-二甲基', name: '3,5-二甲基-1-(1-羟乙基)苯' }
  ];
  const OME_REPS = [
    { code: 'OMe-1', sites: [1], tag: '邻甲基', name: '邻甲基-1-(1-甲氧基乙基)苯' },
    { code: 'OMe-2', sites: [2], tag: '间甲基', name: '间甲基-1-(1-甲氧基乙基)苯' },
    { code: 'OMe-3', sites: [3], tag: '对甲基', name: '对甲基-1-(1-甲氧基乙基)苯' }
  ];
  const NMR_CORRECT = 'OMe-3';

  /** 环上放 n 个甲基 A，侧链用 B 表示；OH 型 n=2，醚型 n=1。 */
  function genericExamWord(side, sites) {
    const word = Array(6).fill('.');
    word[0] = 'B';
    for (const i of sites) word[i] = 'A';
    return word.join('');
  }
  function examCanonical(side, sites) {
    return E.canonical(genericExamWord(side, sites));
  }
  [...OH_REPS, ...OME_REPS].forEach(rep => {
    rep.side = rep.code.indexOf('OH') === 0 ? 'OH' : 'OMe';
    rep.short = rep.code + '｜' + rep.tag;
    rep.canon = examCanonical(rep.side, rep.sites);
  });
  const EXAM_BY_CANON = new Map([...OH_REPS, ...OME_REPS].map(rep => [rep.canon, rep]));
  const NMR_CHOICES = [...OH_REPS, ...OME_REPS];
  const NMR_WRONG_IDS = new Set(NMR_CHOICES.map(r => r.code).filter(id => id !== NMR_CORRECT));

  /* ── 状态与持久化 ─────────────────────────────────────────────── */
  function emptyDraft() { return ['.', '.', '.', '.', '.', '.']; }
  function freshState() {
    return {
      version: 1,
      view: 'exam',
      exam: { side: 'OH', draft: emptyDraft(), found: [], guess: null },
      explore: { family: null, brush: null, draft: emptyDraft(), found: {} },
      nmr: { solved: false, choice: null, wrong: [] },
      certificate: { name: '苯环造物师', date: null },
      flags: { examDoneShown: false, rewardShown: false }
    };
  }
  let state = freshState();
  let storageOK = true;
  const ui = {
    undoExam: [], undoExplore: [],
    confirmAction: null, pendingReward: false,
    toastTimer: 0, symTimer: 0, confettiFrame: 0,
    twinWrong: new Set()
  };

  function todayLocal() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function formatDateCN(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    return m[1] + ' 年 ' + Number(m[2]) + ' 月 ' + Number(m[3]) + ' 日';
  }
  function cleanName(value) {
    const flat = String(value == null ? '' : value).replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(flat).slice(0, 12).join('').trim();
  }
  function normalizeExamEntry(raw) {
    if (!raw || (raw.side !== 'OH' && raw.side !== 'OMe') || !Array.isArray(raw.sites)) return null;
    const need = raw.side === 'OH' ? 2 : 1;
    if (raw.sites.length !== need) return null;
    const sites = raw.sites.map(Number);
    if (new Set(sites).size !== need || sites.some(i => !Number.isInteger(i) || i < 1 || i > 5)) return null;
    const canon = examCanonical(raw.side, sites);
    const rep = EXAM_BY_CANON.get(canon);
    return rep ? { side: rep.side, sites: rep.sites.slice() } : null;
  }
  function entryRep(entry) {
    return EXAM_BY_CANON.get(examCanonical(entry.side, entry.sites)) || null;
  }
  function examCount() { return state.exam.found.length; }
  function foundCount() { return Object.keys(state.explore.found).length; }
  function hasOwn(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
  function familyFoundIn(fam, found) {
    let n = 0;
    for (const rep of fam.representatives) if (hasOwn(found, rep)) n++;
    return n;
  }
  function familyFound(fam) { return familyFoundIn(fam, state.explore.found); }
  function viaCounts() {
    const out = { exam: 0, manual: 0, demo: 0, pattern: 0 };
    for (const via of Object.values(state.explore.found)) if (hasOwn(out, via)) out[via]++;
    return out;
  }
  function firstIncomplete(excludeId) {
    return FAMILIES.find(f => f.id !== excludeId && familyFound(f) < f.total) || null;
  }
  function saveState() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      storageOK = true;
      $('storageNote').hidden = true;
    } catch (err) {
      storageOK = false;
      $('storageNote').hidden = false;
    }
  }
  function sanitizeState(raw) {
    const s = freshState();
    if (!raw || typeof raw !== 'object') return s;

    if (raw.exam && typeof raw.exam === 'object') {
      if (raw.exam.side === 'OH' || raw.exam.side === 'OMe') s.exam.side = raw.exam.side;
      if (Array.isArray(raw.exam.draft) && raw.exam.draft.length === 6) {
        s.exam.draft = raw.exam.draft.map((v, i) => i > 0 && v === 'M' ? 'M' : '.');
      }
      if (Array.isArray(raw.exam.found)) {
        for (const rawEntry of raw.exam.found) {
          const entry = normalizeExamEntry(rawEntry);
          if (!entry) continue;
          const canon = examCanonical(entry.side, entry.sites);
          if (!s.exam.found.some(e => examCanonical(e.side, e.sites) === canon)) s.exam.found.push(entry);
        }
      }
      if (raw.exam.guess === null || GUESS_OPTIONS.includes(raw.exam.guess)) s.exam.guess = raw.exam.guess;
    }

    if (raw.explore && typeof raw.explore === 'object') {
      if (typeof raw.explore.family === 'string' && FAMILY_BY_ID.has(raw.explore.family)) s.explore.family = raw.explore.family;
      if (raw.explore.found && typeof raw.explore.found === 'object' && !Array.isArray(raw.explore.found)) {
        for (const canon of Object.keys(raw.explore.found)) {
          const via = raw.explore.found[canon];
          if (!REP_INFO.has(canon) || !hasOwn(VIA_LABEL, via)) continue;
          if (via === 'exam' && !EXAM_BY_CANON.has(canon)) continue;
          s.explore.found[canon] = via;
        }
      }
    }
    // 真题九张自动归入 AB（3 种）与 AAB（6 种）。
    for (const entry of s.exam.found) {
      const rep = entryRep(entry);
      if (rep && !hasOwn(s.explore.found, rep.canon)) s.explore.found[rep.canon] = 'exam';
    }
    // 归档标记必须对应真实已登记的真题结构。
    const examCanonSet = new Set(s.exam.found.map(e => examCanonical(e.side, e.sites)));
    for (const [canon, via] of Object.entries(s.explore.found)) {
      if (via === 'exam' && !examCanonSet.has(canon)) delete s.explore.found[canon];
    }

    if (raw.certificate && typeof raw.certificate === 'object') {
      const name = cleanName(raw.certificate.name);
      if (name) s.certificate.name = name;
      if (typeof raw.certificate.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.certificate.date)) s.certificate.date = raw.certificate.date;
    }
    if (raw.flags && typeof raw.flags === 'object') {
      s.flags.examDoneShown = raw.flags.examDoneShown === true && s.exam.found.length === 9;
      // 注意：此时新状态 s 还没赋给 state，不能调用读取外层 state 的 foundCount()。
      s.flags.rewardShown = raw.flags.rewardShown === true && Object.keys(s.explore.found).length === TOTAL;
    }
    if (raw.nmr && typeof raw.nmr === 'object' && s.exam.found.length === 9) {
      if (raw.nmr.solved === true) {
        s.nmr.solved = true;
        s.nmr.choice = NMR_CORRECT;
      } else if (Array.isArray(raw.nmr.wrong)) {
        s.nmr.wrong = [...new Set(raw.nmr.wrong.filter(id => NMR_WRONG_IDS.has(id)))];
        s.nmr.choice = s.nmr.wrong.length ? s.nmr.wrong[s.nmr.wrong.length - 1] : null;
      }
    }
    if (['exam', 'explore', 'certificate'].includes(raw.view)) s.view = raw.view;
    if (s.view === 'explore' && s.exam.found.length !== 9) s.view = 'exam';
    if (Object.keys(s.explore.found).length === TOTAL && !s.certificate.date) s.certificate.date = todayLocal();
    if (!s.explore.family) {
      if (s.exam.found.length === 9) {
        // 用清理后的 s 查找下一族；旧存档若停在已删除的六取代层，也能平稳落到下一族。
        const pick = FAMILIES.find(f => familyFoundIn(f, s.explore.found) < f.total) || null;
        if (pick) s.explore.family = pick.id;
      }
    }
    return s;
  }
  function loadState() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch (err) {
      storageOK = false;
    }
    try {
      state = raw ? sanitizeState(JSON.parse(raw)) : freshState();
    } catch (err) {
      state = freshState();
    }
    if (!storageOK) $('storageNote').hidden = false;
  }

  /* ── 小工具：文本、提示、弹窗 ─────────────────────────────────── */
  function setFeedback(el, html, tone) {
    el.innerHTML = html;
    el.dataset.tone = tone || 'neutral';
  }
  function examFeedback(html, tone) { setFeedback($('examFeedback'), html, tone); }
  function exploreFeedback(html, tone) { setFeedback($('exploreFeedback'), html, tone); }
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2800);
  }
  function openDialog(el) {
    if (el && !el.open) el.showModal();
  }
  function openConfirm(opts) {
    $('confirmTitle').textContent = opts.title || '确定吗？';
    $('confirmText').innerHTML = opts.text || '';
    $('confirmOk').textContent = opts.okLabel || '确定';
    $('confirmOk').className = 'btn ' + (opts.okClass || 'danger');
    $('confirmCancel').textContent = opts.cancelLabel || '再想想';
    ui.confirmAction = opts.onOk || null;
    openDialog($('confirmDialog'));
  }
  function scrollToEl(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
  }

  /* ── SVG：苯环、通用微缩结构、真题缩略结构、NMR 答案 ──────────── */
  function n(v) { return (Math.round(v * 10) / 10).toString(); }
  function pointAt(radius, index, cx, cy) {
    const angle = (-90 + 60 * index) * Math.PI / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  }
  function polygonPoints(radius, cx, cy) {
    return Array.from({ length: 6 }, (_, i) => pointAt(radius, i, cx, cy).map(n).join(',')).join(' ');
  }
  function innerBonds(cx, cy, radius, stroke, width, opacity) {
    let out = '';
    for (const i of [0, 2, 4]) {
      const a = pointAt(radius * 0.8, i, cx, cy);
      const b = pointAt(radius * 0.8, i + 1, cx, cy);
      out += '<line x1="' + n(a[0]) + '" y1="' + n(a[1]) + '" x2="' + n(b[0]) + '" y2="' + n(b[1]) + '" stroke="' + stroke + '" stroke-width="' + width + '" stroke-linecap="round" opacity="' + opacity + '"/>';
    }
    return out;
  }
  /** 实验台大苯环：viewBox 420×420，顶点半径 112，取代基标签中心半径 148。 */
  function ringSvg(bondsFor) {
    const cx = 210, cy = 210, r = 112;
    let out = '<svg class="ring-svg" viewBox="0 0 420 420" aria-hidden="true" focusable="false">';
    out += '<circle class="ring-orbit" cx="210" cy="210" r="195"/>';
    out += '<circle class="ring-orbit-inner" cx="210" cy="210" r="166"/>';
    out += '<circle class="ring-center-glow" cx="210" cy="210" r="83"/>';
    out += '<polygon class="ring-hex" points="' + polygonPoints(r, cx, cy) + '"/>';
    out += innerBonds(cx, cy, r, '#70e9dc', 2.3, 0.7);
    for (let i = 0; i < 6; i++) {
      if (bondsFor && !bondsFor(i)) continue;
      const a = pointAt(r + 2, i, cx, cy);
      const b = pointAt(132, i, cx, cy);
      out += '<line class="ring-bond ring-out-bond" x1="' + n(a[0]) + '" y1="' + n(a[1]) + '" x2="' + n(b[0]) + '" y2="' + n(b[1]) + '"/>';
    }
    out += '<circle class="ring-center-dot" cx="210" cy="210" r="2.2"/>';
    out += '</svg>';
    return out;
  }
  function orbitStyle(index, radius) {
    const p = pointAt(radius || 148, index, 210, 210);
    return 'left:' + (p[0] / 420 * 100).toFixed(3) + '%;top:' + (p[1] / 420 * 100).toFixed(3) + '%';
  }
  const TILE = {
    A: ['#5ce0d0', '#04232a'], B: ['#ffd166', '#342206'], C: ['#b9a4ff', '#1e143d'],
    D: ['#ff94b0', '#431522'], E: ['#9fe36b', '#17330b'], F: ['#ffa65c', '#3d1e06']
  };
  /** 自由图鉴里的通用结构微缩图（A/B/C…是颜色身份）。 */
  function genericMini(rep) {
    const cx = 80, cy = 74, r = 38, outR = 60;
    let out = '<svg viewBox="0 0 160 152" aria-hidden="true" focusable="false">';
    out += '<polygon points="' + polygonPoints(r, cx, cy) + '" fill="rgba(8,37,48,.6)" stroke="#57dacc" stroke-width="2.7" stroke-linejoin="round"/>';
    out += innerBonds(cx, cy, r, '#6ee4d6', 1.8, 0.74);
    for (let i = 0; i < 6; i++) {
      const ch = rep[i];
      const a = pointAt(r, i, cx, cy), b = pointAt(outR - 12, i, cx, cy);
      if (ch === '.') {
        const h = pointAt(outR + 3, i, cx, cy);
        out += '<circle cx="' + n(h[0]) + '" cy="' + n(h[1]) + '" r="1.7" fill="rgba(150,205,210,.29)"/>';
        continue;
      }
      const c = pointAt(outR, i, cx, cy);
      const colors = TILE[ch] || ['#ffa65c', '#3d1e06'];
      out += '<line x1="' + n(a[0]) + '" y1="' + n(a[1]) + '" x2="' + n(b[0]) + '" y2="' + n(b[1]) + '" stroke="#70e9dc" stroke-width="1.8" stroke-linecap="round" opacity=".74"/>';
      out += '<circle cx="' + n(c[0]) + '" cy="' + n(c[1]) + '" r="12.2" fill="' + colors[0] + '" stroke="rgba(255,255,255,.35)" stroke-width="1"/>';
      out += '<text x="' + n(c[0]) + '" y="' + n(c[1] + 0.5) + '" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif" font-size="12.4" font-weight="800" fill="' + colors[1] + '">' + ch + '</text>';
    }
    out += '</svg>';
    return out;
  }
  function placeholderMini() {
    return '<svg viewBox="0 0 160 152" aria-hidden="true" focusable="false">' +
      '<polygon points="' + polygonPoints(37, 80, 74) + '" fill="rgba(34,74,85,.22)" stroke="#48788a" stroke-width="2" stroke-dasharray="5 5" stroke-linejoin="round"/>' +
      '<text x="80" y="75" text-anchor="middle" dominant-baseline="central" font-family="Georgia, serif" font-size="27" font-weight="700" fill="#5c8590">?</text></svg>';
  }
  /** 真题缩略结构：上端真实侧链 + 环上 CH3（不用通用字母代替真题）。 */
  function examMini(side, sites) {
    const cx = 80, cy = 74, r = 36, outR = 60;
    let out = '<svg viewBox="0 0 160 152" aria-hidden="true" focusable="false">';
    out += '<polygon points="' + polygonPoints(r, cx, cy) + '" fill="rgba(8,37,48,.64)" stroke="#57dacc" stroke-width="2.6" stroke-linejoin="round"/>';
    out += innerBonds(cx, cy, r, '#6ee4d6', 1.8, 0.72);
    // 指向侧链的键
    const vt = pointAt(r, 0, cx, cy);
    out += '<line x1="' + n(vt[0]) + '" y1="' + n(vt[1]) + '" x2="80" y2="25" stroke="#ffd078" stroke-width="2" stroke-linecap="round" opacity=".8"/>';
    const label = side === 'OH' ? 'CH(OH)CH₃' : 'CH(OCH₃)CH₃';
    out += '<rect x="' + (side === 'OH' ? 38 : 29) + '" y="3" width="' + (side === 'OH' ? 84 : 102) + '" height="22" rx="10" fill="rgba(255,208,120,.15)" stroke="rgba(255,208,120,.62)" stroke-width="1"/>';
    out += '<text x="80" y="18" text-anchor="middle" font-family="Cambria, Georgia, serif" font-size="9.4" font-weight="700" fill="#ffe2a3">' + label + '</text>';
    for (const i of sites) {
      const a = pointAt(r, i, cx, cy), c = pointAt(outR, i, cx, cy);
      out += '<line x1="' + n(a[0]) + '" y1="' + n(a[1]) + '" x2="' + n(c[0]) + '" y2="' + n(c[1] - 9) + '" stroke="#6de6d7" stroke-width="1.9" stroke-linecap="round" opacity=".8"/>';
      out += '<rect x="' + n(c[0] - 15) + '" y="' + n(c[1] - 9) + '" width="30" height="18" rx="9" fill="#61dfd2" stroke="rgba(255,255,255,.25)" stroke-width="1"/>';
      out += '<text x="' + n(c[0]) + '" y="' + n(c[1] + 0.6) + '" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif" font-size="9.3" font-weight="800" fill="#05272c">CH₃</text>';
    }
    out += '</svg>';
    return out;
  }
  function nmrMoleculeSvg() {
    const cx = 110, cy = 102, r = 44;
    let out = '<svg viewBox="0 0 220 192" role="img" aria-label="对甲基-1-(1-甲氧基乙基)苯：苯环上端连 CH(OCH3)CH3，对位连 CH3">';
    out += '<polygon points="' + polygonPoints(r, cx, cy) + '" fill="rgba(7,29,41,.58)" stroke="#5ce0d0" stroke-width="3" stroke-linejoin="round"/>';
    out += innerBonds(cx, cy, r, '#6ee4d6', 2.2, 0.78);
    out += '<line x1="110" y1="58" x2="110" y2="39" stroke="#ffd078" stroke-width="2.6" stroke-linecap="round"/>';
    out += '<text x="110" y="27" text-anchor="middle" font-family="Cambria, Georgia, serif" font-size="16" font-weight="700" fill="#ffdb91">CH(OCH₃)CH₃</text>';
    out += '<line x1="110" y1="146" x2="110" y2="163" stroke="#7aeadf" stroke-width="2.6" stroke-linecap="round"/>';
    out += '<text x="110" y="181" text-anchor="middle" font-family="Cambria, Georgia, serif" font-size="15.5" font-weight="700" fill="#a8faf1">CH₃</text>';
    out += '</svg>';
    return out;
  }

  /* ── 视图切换与导航 ───────────────────────────────────────────── */
  function renderNav() {
    const examDone = examCount() === 9;
    const total = foundCount();
    document.querySelectorAll('.journey-tab').forEach(tab => {
      const view = tab.dataset.view;
      const active = view === state.view;
      const locked = view === 'explore' && !examDone;
      tab.classList.toggle('is-active', active);
      tab.classList.toggle('is-locked', locked);
      tab.classList.toggle('is-done', (view === 'exam' && examDone) || (view === 'certificate' && total === TOTAL) || (view === 'explore' && total === TOTAL));
      tab.setAttribute('aria-disabled', locked ? 'true' : 'false');
      if (active) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    });
  }
  function showView(view, opts) {
    if (!['exam', 'explore', 'certificate'].includes(view)) view = 'exam';
    if (view === 'explore' && examCount() !== 9) {
      toast('先在真题关把 9 种结构收齐，自由探索的门就会打开。');
      view = 'exam';
    }
    const changed = state.view !== view;
    state.view = view;
    document.querySelectorAll('[data-view-panel]').forEach(panel => { panel.hidden = panel.dataset.viewPanel !== view; });
    renderAll();
    saveState();
    if (changed || (opts && opts.scroll)) window.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' });
  }

  /* ── 真题关 ───────────────────────────────────────────────────── */
  function draftSites() {
    const sites = [];
    for (let i = 1; i <= 5; i++) if (state.exam.draft[i] === 'M') sites.push(i);
    return sites;
  }
  function renderExamRing() {
    const ring = $('examRing');
    ring.classList.remove('is-symmetry');
    const side = state.exam.side;
    let html = ringSvg(i => i === 0 || state.exam.draft[i] === 'M');
    const sideText = side === 'OH' ? '–CH(OH)CH<sub>3</sub>' : '–CH(OCH<sub>3</sub>)CH<sub>3</sub>';
    const sidePlain = side === 'OH' ? '–CH(OH)CH3' : '–CH(OCH3)CH3';
    html += '<div class="ring-site is-fixed" style="' + orbitStyle(0) + '" role="img" aria-label="固定侧链 ' + sidePlain + '">' + sideText + '</div>';
    for (let i = 1; i < 6; i++) {
      const filled = state.exam.draft[i] === 'M';
      html += '<button type="button" class="ring-site site-me' + (filled ? '' : ' is-empty') + '" style="' + orbitStyle(i) + '" data-exam-site="' + i + '" aria-pressed="' + filled + '" aria-label="' + SITE_NAMES[i] + '顶点：' + (filled ? '已放甲基，点击撤下' : '空位，点击放一个环甲基') + '">' + (filled ? 'CH<sub>3</sub>' : 'H') + '</button>';
    }
    ring.innerHTML = html;
  }
  function renderExamLive() {
    const side = state.exam.side;
    const count = draftSites().length;
    const c = side === 'OH' ? 8 + count : 9 + count;
    const h = side === 'OH' ? 10 + 2 * count : 12 + 2 * count;
    $('examFormula').innerHTML = 'C<sub>' + c + '</sub>H<sub>' + h + '</sub>O';
    $('examMethylCount').textContent = String((side === 'OH' ? 1 : 2) + count);
    const check = $('examLiveCheck');
    check.innerHTML = '手性碳：有';
    check.classList.add('is-good');
    check.classList.remove('is-bad');
    $('examUndo').disabled = ui.undoExam.length === 0;
    $('examReset').disabled = count === 0;
  }
  function renderGuess() {
    const solved = examCount() === 9;
    $('guessRow').innerHTML = GUESS_OPTIONS.map(v =>
      '<button type="button" class="guess-chip' + (state.exam.guess === v ? ' is-picked' : '') + '" data-guess="' + v + '" aria-pressed="' + (state.exam.guess === v) + '"' + (solved ? ' disabled' : '') + '>' + v + ' 种</button>'
    ).join('');
    const note = $('guessNote');
    if (!solved) {
      note.textContent = state.exam.guess === null
        ? '先猜再证。选错了也不立刻揭晓，等第一空收齐再对账。'
        : '已记下你的预测。先别改答案，去实验台把 9 种逐一找出来。';
    } else if (state.exam.guess === 9) {
      note.textContent = '预测命中：第一空确实是 9 种。数字对了，也别忘了第二空的波谱推理。';
    } else if (state.exam.guess === null) {
      note.textContent = '第一空已经核对：9 种。这次没有预测也没关系，下一次先相信自己的第一直觉。';
    } else if (state.exam.guess < 9) {
      note.textContent = '你起初猜了 ' + state.exam.guess + ' 种，实际 9 种：少算了 ' + (9 - state.exam.guess) + ' 种。回看图鉴，多半藏在“位次不同但容易看漏”的相对位置里。';
    } else {
      note.textContent = '你起初猜了 ' + state.exam.guess + ' 种，实际 9 种：多算了 ' + (state.exam.guess - 9) + ' 种。它们很可能旋转或镜像以后能重合，去图鉴看哪几张是同一张。';
    }
  }
  function renderExamPaper() {
    const solved = examCount() === 9;
    const bc = $('blankCount'), bn = $('blankNmr'), result = $('examPaperResult');
    bc.textContent = solved ? '9' : '?';
    bc.classList.toggle('is-filled', solved);
    bc.setAttribute('aria-label', solved ? '第一空答案：9 种' : '第一空');
    if (solved) {
      bn.textContent = '对 CH₃–C₆H₄–CH(OCH₃)CH₃';
      bn.classList.add('is-filled', 'is-text');
      bn.setAttribute('aria-label', '第二空答案：对甲基-1-(1-甲氧基乙基)苯');
      result.hidden = false;
      result.innerHTML = '<span class="result-title">第一空已核对：9 种。</span>醇型 6 种（侧链 –CH(OH)CH₃ 自带 1 个甲基，环上再放 2 个）+ 醚型 3 种（侧链 –CH(OCH₃)CH₃ 自带 2 个甲基，环上再放 1 个）。<b>第二空结构已揭晓</b>，但为什么是它？往下完成 NMR 指纹挑战，把六个信号逐个认领。';
    } else {
      bn.textContent = '?';
      bn.classList.remove('is-filled', 'is-text');
      bn.setAttribute('aria-label', '第二空');
      result.hidden = true;
      result.innerHTML = '';
    }
  }
  function renderExamCollection(pulseCanon) {
    const col = $('examCollection');
    const hint = $('examCollectionHint');
    if (!state.exam.found.length) {
      col.innerHTML = '<div class="collection-empty"><b>还没有结构入册。</b><span>条件符合后点「交卷检验」，你的第一张结构卡才会出现在这里。</span></div>';
    } else {
      col.innerHTML = state.exam.found.map(entry => {
        const rep = entryRep(entry);
        if (!rep) return '';
        const answer = state.nmr.solved && rep.code === NMR_CORRECT;
        return '<button type="button" class="structure-card' + (answer ? ' is-nmr-answer' : '') + (pulseCanon === rep.canon ? ' is-equivalent' : '') + '" data-exam-card="' + rep.canon + '" title="' + rep.name + '" aria-label="' + rep.code + '，' + rep.name + (answer ? '，第二空答案' : '') + '；点击看解读">' +
          '<span class="struct-top"><span class="struct-id">' + rep.code + '</span><span class="struct-check">' + (answer ? '★ 目标谱' : '✓ 入册') + '</span></span>' +
          '<span class="mini-struct">' + examMini(rep.side, rep.sites) + '</span>' +
          '<span class="struct-short">' + rep.short + '</span></button>';
      }).join('');
    }
    hint.textContent = state.nmr.solved && state.exam.found.length === 9
      ? '★ 标记的是 NMR 指纹唯一对上的结构；其余八张，你能说出它们为什么不行吗？'
      : '旋转或镜像后能重合，只算同一种。';
  }

  function renderNMR() {
    if (examCount() !== 9) { $('nmrPanel').hidden = true; return; }
    $('nmrPanel').hidden = false;
    const box = $('nmrContent');
    if (state.nmr.solved) {
      box.innerHTML =
        '<div class="feedback" data-tone="success" style="margin:0 0 12px"><div><strong>指纹对上了：对甲基-1-(1-甲氧基乙基)苯。</strong>三个 3H 来自三类互不等价的甲基；两组成对的芳香 H 则来自保留取代基的那条镜面对称轴。</div></div>' +
        '<div class="nmr-solved">' +
          '<div class="nmr-answer-visual">' + nmrMoleculeSvg() + '</div>' +
          '<div><div class="nmr-answer-name">对甲基-1-(1-甲氧基乙基)苯<code>对 CH₃–C₆H₄–CH(OCH₃)CH₃</code></div>' +
          '<div class="nmr-answer-text">醚型侧链自带两个不同的甲基，环上的对位甲基是第三个；它同时保留了镜面对称，让四个芳香 H 两两等价。</div>' +
          '<div class="nmr-signals">' +
            '<span><b>3H</b> 环上的 —CH₃</span><span><b>3H</b> 侧链 —CH₃</span><span><b>3H</b> 甲氧基 —OCH₃</span>' +
            '<span><b>2H</b> 芳环上成对的一对 CH</span><span><b>2H</b> 芳环上的另一对 CH</span><span><b>1H</b> 手性中心的 —CH—</span>' +
          '</div></div>' +
          '<div class="nmr-actions"><button type="button" class="btn ghost small gold-ghost" data-nmr-review>回看九种结构</button><span class="soft-hint">积分为面积比，所以 2H 是一对等价的芳香 H，不是两个可以互换位置的甲基。</span></div>' +
        '</div>';
      return;
    }
    const wrong = state.nmr.wrong;
    const last = wrong.length ? NMR_CHOICES.find(r => r.code === wrong[wrong.length - 1]) : null;
    let html = '<p class="nmr-copy">第一空已经收齐 <b>9 种</b>。现在做第二重筛选：九张里只有一张的分子内氢环境能给出这枚指纹。<b>6 组峰</b>不是“只有 6 个氢”，而是“有 6 类等价氢”。</p>' +
      '<div class="nmr-peaks"><span class="peak-chip"><b>3H</b> × 3 组</span><span class="peak-chip"><b>2H</b> × 2 组</span><span class="peak-chip"><b>1H</b> × 1 组</span></div>' +
      '<div class="nmr-hint">读谱的两把钥匙：三个甲基的峰都是 3H，说明它们两两不等价（不能有 6H）；又要出现两组 2H，苯环上就必须有一面对称轴，把四个芳香 H 配成两对。能保持所有取代基不动、只交换 H 的镜面，藏在哪种相对位置里？</div>' +
      '<div class="nmr-choices" role="group" aria-label="从九种结构中选出 NMR 对应的结构">';
    for (const rep of NMR_CHOICES) {
      const isWrong = wrong.includes(rep.code);
      html += '<button type="button" class="nmr-choice' + (isWrong ? ' is-wrong' : '') + '" data-nmr-choice="' + rep.code + '"' + (isWrong ? ' disabled' : '') + '><span class="choice-code">' + rep.code + '</span><span>' + rep.tag + '</span></button>';
    }
    html += '</div>';
    if (last) {
      let why;
      if (last.code === 'OH-4' || last.code === 'OH-6') {
        why = '它的镜面对称把两个环上的甲基互换了，那两个 CH₃ 会合成一组 <b>6H</b>；题目没有 6H，而是三组彼此独立的 3H。';
      } else if (last.code === 'OMe-1' || last.code === 'OMe-2') {
        why = '邻位或间位时，那一个环甲基会破坏使侧链固定不动的镜面对称；四个芳香 H 不再是两对，给不出 <b>2H＋2H</b>。';
      } else if (last.code.indexOf('OH') === 0) {
        why = '醇型也能找到手性中心和三个甲基，但它的两个环甲基或芳香 H 缺少题目要求的那种镜面对称，峰数和面积比不能同时对上 6 组、3∶3∶3∶2∶2∶1。';
      } else {
        why = '再数一遍这一张的等效氢：三个甲基必须各给 3H，四个芳香 H 只允许分成 2H＋2H；还要有 1 个手性中心上的 H。';
      }
      html += '<div class="feedback nmr-wrong" data-tone="warn"><div><strong>' + last.code + ' 还不行。</strong>' + why + '</div></div>';
    }
    box.innerHTML = html;
  }

  function renderExam() {
    $('examFoundCount').textContent = String(examCount());
    document.querySelectorAll('.sidechain-card').forEach(card => {
      const on = card.dataset.sidechain === state.exam.side;
      card.classList.toggle('is-selected', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    renderExamRing();
    renderExamLive();
    renderGuess();
    renderExamPaper();
    renderExamCollection();
    renderNMR();
  }

  function examDraftMessage() {
    const side = state.exam.side;
    const req = side === 'OH' ? 2 : 1;
    const n = draftSites().length;
    if (n < req) return '环上还差 ' + (req - n) + ' 个甲基；侧链已经固定，继续点空着的顶点。';
    if (n > req) return '环上多放了 ' + (n - req) + ' 个甲基；这种侧链只需要总共 3 个甲基，点一个环甲基把它撤下。';
    return '甲基总数已配平。点「交卷检验」，让旋转和镜面来判定是不是新结构。';
  }
  function pushExamUndo() {
    ui.undoExam.push(state.exam.draft.slice());
    if (ui.undoExam.length > 60) ui.undoExam.shift();
  }
  function selectSide(side) {
    if (side !== 'OH' && side !== 'OMe') return;
    if (state.exam.side === side) return;
    state.exam.side = side;
    state.exam.draft = emptyDraft();
    ui.undoExam = [];
    saveState();
    renderExam();
    examFeedback('已换成 <strong>' + (side === 'OH' ? '羟基型' : '醚型') + '</strong>侧链。它自带 ' + (side === 'OH' ? '1' : '2') + ' 个甲基，环上还需要放 <strong>' + (side === 'OH' ? '2' : '1') + ' 个</strong>。', 'neutral');
    sfx('playSystemClick');
  }
  function submitExam() {
    const side = state.exam.side;
    const req = side === 'OH' ? 2 : 1;
    const sites = draftSites();
    const kind = side === 'OH' ? '羟基型' : '醚型';
    if (sites.length !== req) {
      examFeedback('<strong>这次还不能登记。</strong>' + kind + '侧链自带 ' + (side === 'OH' ? 1 : 2) + ' 个 CH₃，要凑够总共 3 个，环上必须正好放 <strong>' + req + ' 个</strong>；你现在放了 ' + sites.length + ' 个。', 'error');
      sfx('playSystemWarning');
      return;
    }
    const entry = normalizeExamEntry({ side, sites });
    if (!entry) { sfx('playSystemFail'); examFeedback('这个摆法没法归入 C<sub>10</sub>H<sub>14</sub>O 的条件，检查一下环上的甲基数。', 'error'); return; }
    const canon = examCanonical(entry.side, entry.sites);
    const existing = state.exam.found.some(e => examCanonical(e.side, e.sites) === canon);
    if (existing) {
      renderExamCollection(canon);
      examFeedback('<strong>这种结构已经入册了（' + entryRep(entry).code + '）。</strong>转一转、翻一翻就能和陈列室高亮的那张重合——题目不重复给名额。换一组甲基的相对位置再试。', 'info');
      sfx('playChemistryDuplicate');
      return;
    }
    const before = examCount();
    state.exam.found.push({ side: entry.side, sites: entry.sites.slice() });
    state.explore.found[canon] = 'exam';
    state.exam.draft = emptyDraft();
    ui.undoExam = [];
    saveState();
    renderAll();
    const count = examCount();
    const rep = entryRep(entry);
    let message = '<strong>新结构入册：' + rep.code + '｜' + rep.name + '。</strong>第一空进度 ' + count + ' / 9。';
    if (count < 9) message += ' 注意：若另一张只是把它旋转或镜像，仍算同一种；继续换相对位置。';
    else message += ' 九种全部收齐，第一空与第二空的筛选现在开始。';
    examFeedback(message, 'success');
    sfx('playChemistryCollect');
    if (count === 9 && before < 9) {
      // 检查点（可能需要排队到九宫格弹窗关闭之后）。
      afterExamComplete();
    } else {
      maybeShowReward();
    }
  }
  function afterExamComplete() {
    if (!state.explore.family) {
      const pick = firstIncomplete();
      if (pick) state.explore.family = pick.id;
    }
    let opening = false;
    if (!state.flags.examDoneShown) {
      state.flags.examDoneShown = true;
      opening = true;
    }
    saveState();
    renderAll();
    if (opening) {
      fillExamDoneDialog();
      openDialog($('examDoneDialog'));
      burstConfetti(1700, 95);
    }
    sfx('playSystemSuccess');
    maybeShowReward();
  }
  function fillExamDoneDialog() {
    const guess = state.exam.guess;
    let line;
    if (guess === 9) line = '<b>你起初预测 9 种，预测命中！</b>';
    else if (guess === null) line = '你收齐了全部九张结构卡。没做预测也没关系，先把这份“一种不多、一种不少”的底气记住。';
    else if (guess < 9) line = '你起初预测 ' + guess + ' 种，实际 9 种：少了 ' + (9 - guess) + ' 种。多半是漏掉了某些相对位置，回看图鉴再找一找。';
    else line = '你起初预测 ' + guess + ' 种，实际 9 种：多了 ' + (guess - 9) + ' 种。旋转或镜像后能重合的，只算一种。';
    $('examDoneSummary').innerHTML = '<b>9 种＝醇型 6 种＋醚型 3 种。</b>' + line;
  }
  function renderAtlas() {
    const total = foundCount();
    $('atlasSummary').textContent = total === TOTAL ? '全部收齐 ✓' : '还差 ' + (TOTAL - total) + ' 种';
    let html = '';
    for (let k = 1; k <= MAX_K; k++) {
      const fams = E.byK[k];
      let kFound = 0;
      fams.forEach(f => { kFound += familyFound(f); });
      html += '<div class="atlas-group"><div class="atlas-group-heading"><h3>' + k + ' 个取代基 · ' + fams.length + ' 族</h3><span>本层已收 <b>' + kFound + '</b> / ' + E.totalsByK[k] + '</span></div><div class="atlas-grid">';
      for (const fam of fams) {
        const found = familyFound(fam);
        const complete = found === fam.total;
        const active = state.explore.family === fam.id;
        const pct = fam.total ? found / fam.total * 100 : 0;
        const kindNote = fam.twinOf ? '同型于 ' + FAMILY_BY_ID.get(fam.twinOf).label : '基本型';
        html += '<button type="button" class="family-card' + (complete ? ' is-complete' : '') + (active ? ' is-active' : '') + (fam.twinOf ? ' is-twin' : ' is-basic') + '" data-family="' + fam.id + '" aria-pressed="' + active + '" aria-label="' + fam.label + '：' + fam.title + '，' + kindNote + '，已找到 ' + found + ' / ' + fam.total + ' 种">' +
          (complete ? '<span class="family-done">已收齐</span>' : '') +
          '<span class="family-code">' + fam.label + '</span><span class="family-desc">' + fam.title + '</span>' +
          '<span class="family-card-progress"><span class="mini-track"><i style="width:' + pct.toFixed(2) + '%"></i></span><span class="family-count">' + found + '/' + fam.total + '</span></span></button>';
      }
      html += '</div></div>';
    }
    $('atlas').innerHTML = html;
  }
  function renderCert() {
    const total = foundCount();
    const unlocked = total === TOTAL;
    $('certLocked').hidden = unlocked;
    $('certAward').hidden = !unlocked;
    if (!unlocked) {
      $('certLockedBar').style.width = (total / TOTAL * 100).toFixed(2) + '%';
      $('certLockedCount').textContent = String(total);
      $('certLockedFamilies').textContent = String(FAMILIES.filter(f => familyFound(f) === f.total).length);
      if (examCount() < 9) $('certLockedNext').textContent = '下一站：回到真题关，收齐 9 种结构，解锁自由探索。';
      else {
        const next = firstIncomplete();
        $('certLockedNext').textContent = next ? '下一站：自由探索的 ' + next.label + ' 族（已收 ' + familyFound(next) + ' / ' + next.total + '）。' : '下一站：自由探索。';
      }
      return;
    }
    if (!state.certificate.date) {
      state.certificate.date = todayLocal();
      saveState();
    }
    const via = viaCounts();
    // 三种走过全程的方式有不同的荣誉侧重；辨型是靠说清“为什么同型”，不是推演助手代补。
    $('certTitle').textContent = via.demo > 0 ? '苯环推演师' : via.pattern > 0 ? '苯环辨型师' : '苯环造物大师';
    const displayName = state.certificate.name.trim() || '苯环造物师';
    $('certName').textContent = displayName;
    if ($('certNameInput').value !== state.certificate.name && document.activeElement !== $('certNameInput')) $('certNameInput').value = state.certificate.name;
    $('certDate').textContent = formatDateCN(state.certificate.date);
    let rows = '';
    for (let k = 1; k <= MAX_K; k++) {
      rows += '<div class="cert-count-row"><span class="cert-count-k">' + k + ' 个取代基</span><span class="cert-count-chips">';
      rows += E.byK[k].map(fam => '<span class="count-chip">' + fam.label + '<b>' + fam.total + '</b></span>').join('');
      rows += '</span><span class="cert-count-total">' + E.totalsByK[k] + '</span></div>';
    }
    $('certCounts').innerHTML = rows;
    if (via.demo === 0 && via.pattern === 0) {
      $('certModeNote').textContent = '本局收录：亲手搭建 ' + via.manual + ' 种、真题归档 ' + via.exam + ' 种，零推演补全。每一种都来自你的手和眼。';
    } else {
      const parts = ['真题归档 ' + via.exam + ' 种', '亲手搭建 ' + via.manual + ' 种'];
      if (via.pattern > 0) parts.push('辨型过关 ' + via.pattern + ' 种');
      if (via.demo > 0) parts.push('推演补全 ' + via.demo + ' 种');
      $('certModeNote').textContent = '本局收录：' + parts.join('、') + '。' + (via.demo === 0
        ? '亲手搭建与辨型过关相加为 ' + (via.manual + via.pattern) + ' 种；图鉴里每一族都留下了你的思考。'
        : '图鉴已满，也记下你亲手推开的第一扇门。');
    }
  }
  function renderAll() {
    renderNav();
    renderExam();
    renderExplore();
    renderCert();
  }

  /* ── 自由探索 ─────────────────────────────────────────────────── */
  function ensureExploreFamily() {
    if (!state.explore.family || !FAMILY_BY_ID.has(state.explore.family)) {
      const pick = firstIncomplete() || FAMILIES[0];
      state.explore.family = pick.id;
    }
    const fam = FAMILY_BY_ID.get(state.explore.family);
    if (!state.explore.brush || !fam.letters.includes(state.explore.brush)) state.explore.brush = fam.letters[0];
    return fam;
  }
  function draftCounts(draft) {
    const out = {};
    for (const ch of draft) if (ch !== '.') out[ch] = (out[ch] || 0) + 1;
    return out;
  }
  function validExploreDraft(fam, draft) {
    if (!Array.isArray(draft) || draft.length !== 6) return false;
    const used = draftCounts(draft);
    if (Object.keys(used).some(ch => !fam.letters.includes(ch))) return false;
    return fam.letters.every((ch, i) => (used[ch] || 0) <= fam.counts[i]);
  }
  function manualCountIn(fam) {
    return fam.representatives.filter(rep => state.explore.found[rep] === 'manual').length;
  }
  function roleBreakdown(fam) {
    const roles = fam.counts.map((n, i) => fam.letters[i] + '×' + n);
    roles.push('H×' + (E.N - fam.k));
    return roles.join('、');
  }
  /*
   * 同型捷径：只出现在有基本型可对照的 8 个“回声族”。
   * 答对后只把本族还缺的轨道标为 pattern，不覆盖已经亲手登记的来源；
   * 手动搭台不隐藏、不锁住，学生完全可以不辨型，继续逐张亲手摆。
   */
  function renderTwinPanel(fam) {
    const panel = $('twinPanel');
    if (!fam.twinOf) {
      panel.hidden = true;
      return;
    }
    const anchor = FAMILY_BY_ID.get(fam.twinOf);
    const found = familyFound(fam);
    const complete = found === fam.total;
    const usedPattern = fam.representatives.some(rep => state.explore.found[rep] === 'pattern');
    panel.hidden = false;
    panel.classList.toggle('is-solved', complete);
    $('twinKicker').textContent = complete ? '同型识别 · 本族已收齐' : '同型捷径 · 可选';
    $('twinQuestion').textContent = complete
      ? fam.label + ' ↔ ' + anchor.label + '，' + (usedPattern ? '辨型过关！' : '本来就同型。')
      : fam.label + ' 的计数思路，和前面哪一族一样？';
    $('twinClue').textContent = complete
      ? '把各角色个数从大到小排：' + fam.label + ' 是「' + fam.shapeText + '」型。它和 ' + anchor.label + ' 同型（' + roleBreakdown(fam) + ' ↔ ' + roleBreakdown(anchor) + '）：名字与位置变了，数法没有变。'
      : '把空位 H 也当作一种角色，把各角色个数从大到小排，看看哪一种基本型和它同形。';
    const options = $('twinOptions');
    options.hidden = complete;
    if (complete) {
      options.innerHTML = '';
    } else {
      const labels = TWIN_OPTIONS[fam.label] || [];
      options.innerHTML = labels.map(label => {
        const basic = BASIC_BY_LABEL.get(label);
        const wrong = ui.twinWrong.has(label);
        return '<button type="button" class="twin-option' + (wrong ? ' is-wrong' : '') + '" data-twin-choice="' + label + '" aria-label="选 ' + label + '：' + basic.title + '"' + (wrong ? ' disabled' : '') + '>' +
          '<span>' + label + '</span><small>' + basic.title + '</small></button>';
      }).join('');
    }
    const status = $('twinStatus');
    let tone = 'neutral';
    let text;
    if (complete) {
      tone = 'success';
      text = usedPattern
        ? '答对整族计入：本族 ' + fam.total + ' 种中，' + (fam.representatives.filter(rep => state.explore.found[rep] === 'pattern').length) + ' 种记作「辨型过关」。手动搭台一直保留，想继续亲手摆，换一族或清除记录重来即可。'
        : '这一族已经收齐，不必再辨型。记住：它和 ' + anchor.label + ' 都是「' + fam.shapeText + '」型。';
    } else if (ui.twinWrong.size) {
      tone = 'warn';
      const last = [...ui.twinWrong].pop();
      const picked = BASIC_BY_LABEL.get(last);
      text = '「' + last + '」是「' + picked.shapeText + '」型，而 ' + fam.label + ' 是「' + fam.shapeText + '」型：' + roleBreakdown(fam) + '。再比一比谁的个数组合相同。';
    } else {
      text = '答对就把本族整族计入图鉴；答错不扣进度。不想辨型？没问题，下面仍然可以逐张亲手摆。';
    }
    status.textContent = text;
    status.dataset.tone = tone;
  }
  function answerTwinChoice(label) {
    const fam = ensureExploreFamily();
    if (!fam.twinOf || familyFound(fam) === fam.total) return;
    const anchor = FAMILY_BY_ID.get(fam.twinOf);
    if (!(TWIN_OPTIONS[fam.label] || []).includes(label) || ui.twinWrong.has(label)) return;
    if (label !== anchor.label) {
      ui.twinWrong.add(label);
      renderTwinPanel(fam);
      const next = $('twinOptions').querySelector('button:not([disabled])');
      if (next) next.focus({ preventScroll: true });
      exploreFeedback('<strong>还不是同一型。</strong>「' + label + '」和 ' + fam.label + ' 的角色个数组合不同。把 H 也算作一种角色，再比较一次；或者不管捷径，直接在下面亲手摆。', 'warn');
      sfx('playSystemFail');
      return;
    }
    let added = 0;
    for (const rep of fam.representatives) {
      if (!hasOwn(state.explore.found, rep)) { state.explore.found[rep] = 'pattern'; added++; }
    }
    state.explore.draft = emptyDraft();
    state.explore.brush = fam.letters[0];
    ui.undoExplore = [];
    ui.twinWrong.clear();
    saveState();
    renderAll();
    exploreFeedback('<strong>辨型通过！' + fam.label + ' 和 ' + anchor.label + ' 同属「' + fam.shapeText + '」型。</strong>' + roleBreakdown(fam) + ' ↔ ' + roleBreakdown(anchor) + '；换名字、换位置，数法相同。本族缺的 ' + added + ' 种已按「辨型过关」整族计入图鉴。', 'success');
    sfx('playChemistryCollect');
    burstConfetti(1100, 48);
    maybeShowReward();
  }
  function renderExplorePalette() {
    const fam = ensureExploreFamily();
    const used = draftCounts(state.explore.draft);
    $('palette').innerHTML = fam.letters.map((ch, i) => {
      const remain = fam.counts[i] - (used[ch] || 0);
      const active = state.explore.brush === ch;
      return '<button type="button" class="palette-item' + (active ? ' is-active' : '') + '" data-brush="' + ch + '" aria-pressed="' + active + '" aria-label="画笔 ' + ch + '，共需 ' + fam.counts[i] + ' 个，还剩 ' + remain + ' 个' + (remain <= 0 ? '，已放满' : '') + '"' + (remain <= 0 ? ' disabled' : '') + '>' +
        '<span class="palette-dot tile-' + ch + '" aria-hidden="true">' + ch + '</span><span class="palette-text"><b>取代基 ' + ch + '</b><small>余 ' + remain + ' / ' + fam.counts[i] + ' 个</small></span></button>';
    }).join('');
    $('explorePattern').textContent = fam.label;
    $('explorePattern').classList.toggle('long-code', fam.label.length >= 5);
    $('exploreFamilyName').textContent = fam.name + (fam.twinOf ? ' · 同型回声' : ' · 基本型');
    $('exploreFamilyTitle').textContent = fam.title;
    $('exploreFamilyTotal').textContent = String(fam.total);
  }
  function renderExploreRing() {
    const ring = $('exploreRing');
    ring.classList.remove('is-symmetry');
    ring.style.removeProperty('--sym-transform');
    let html = ringSvg();
    for (let i = 0; i < 6; i++) {
      const ch = state.explore.draft[i];
      if (ch === '.') {
        html += '<button type="button" class="ring-site explore-site is-h" style="' + orbitStyle(i) + '" data-ring-pos="' + i + '" aria-label="' + SITE_NAMES[i] + '顶点，空位（H），点击用画笔 ' + state.explore.brush + ' 放置">H</button>';
      } else {
        html += '<button type="button" class="ring-site explore-site is-atom tile-' + ch + '" style="' + orbitStyle(i) + '" data-ring-pos="' + i + '" aria-label="' + SITE_NAMES[i] + '顶点，放着取代基 ' + ch + '，点击可撤下或用当前画笔替换" aria-pressed="true">' + ch + '</button>';
      }
    }
    ring.innerHTML = html;
  }
  function exploreDraftStatus(fam) {
    const placed = state.explore.draft.filter(ch => ch !== '.').length;
    if (placed === fam.k) return { text: '已放满 ' + fam.k + ' 个取代基。点「登记结构」，让旋转和镜像来检验它是不是新的一种。', ready: true };
    return { text: '还差 ' + (fam.k - placed) + ' 个：把本族规定的取代基全部放上环，再登记。', ready: false };
  }
  function renderExploreLive() {
    const fam = ensureExploreFamily();
    const placed = state.explore.draft.filter(ch => ch !== '.').length;
    $('explorePlaced').textContent = String(placed);
    $('exploreK').textContent = String(fam.k);
    const status = exploreDraftStatus(fam);
    const el = $('exploreDraftStatus');
    el.textContent = status.text;
    el.classList.toggle('is-ready', status.ready);
    $('exploreUndo').disabled = ui.undoExplore.length === 0;
    $('exploreClear').disabled = placed === 0;
    const valid = validExploreDraft(fam, state.explore.draft) && placed === fam.k;
    $('exploreSubmit').disabled = !valid;
    $('exploreSubmit').title = valid ? '把你摆的结构登记入册' : '先把本族规定的取代基全部放好';
    const manual = manualCountIn(fam);
    $('exploreDemo').title = manual > 0 ? '让助手补全本族你还没找到的轨道（标为推演）' : '先亲手登记本族第一张，助手才会接手';
    $('exploreDemo').setAttribute('aria-disabled', manual > 0 ? 'false' : 'true');
  }
  function renderExploreGallery(pulseRep) {
    const fam = ensureExploreFamily();
    const found = familyFound(fam);
    $('galleryTitle').innerHTML = '本族陈列室 <span id="galleryBadge" class="pattern-inline">' + fam.label + '</span>';
    const gc = $('galleryCount');
    gc.textContent = found === fam.total ? '✓ 已收齐 ' + found + ' / ' + fam.total : found + ' / ' + fam.total;
    gc.classList.toggle('gold-text', found === fam.total);
    if (!found) {
      $('familyGallery').innerHTML = '<div class="rep-empty"><b>这一族还没有结构入册。</b><br>亲手摆出第一张后，这里会亮起对应的微缩结构；其余只显示待补的虚线空位。</div>';
      return;
    }
    let html = '';
    fam.representatives.forEach((rep, index) => {
      const via = state.explore.found[rep];
      if (!via) {
        html += '<div class="rep-card is-missing"><div class="rep-thumb">' + placeholderMini() + '</div><div class="rep-meta"><span>#' + (index + 1) + '</span><span class="rep-via">待发现</span></div></div>';
        return;
      }
      html += '<div class="rep-card is-' + via + (rep === pulseRep ? ' is-equivalent' : '') + '" data-rep="' + rep + '" title="' + VIA_LABEL[via] + '：' + rep.split('').map(ch => ch === '.' ? 'H' : ch).join('–') + '">' +
        '<div class="rep-thumb" role="img" aria-label="' + rep.split('').map(ch => ch === '.' ? 'H' : ch).join('，') + '">' + genericMini(rep) + '</div>' +
        '<div class="rep-meta"><span>#' + (index + 1) + '</span><span class="rep-via">' + (via === 'manual' ? '手摆' : via === 'demo' ? '推演' : via === 'pattern' ? '辨型' : '真题') + '</span></div></div>';
    });
    $('familyGallery').innerHTML = html;
  }
  function renderExploreNext(fam) {
    const btn = $('exploreNextFamily');
    const complete = familyFound(fam) === fam.total;
    if (!complete) {
      btn.hidden = true;
      delete btn.dataset.next;
      return;
    }
    const idx = FAMILIES.findIndex(f => f.id === fam.id);
    let next = null;
    for (let step = 1; step < FAMILIES.length; step++) {
      const candidate = FAMILIES[(idx + step) % FAMILIES.length];
      if (familyFound(candidate) < candidate.total) { next = candidate; break; }
    }
    btn.hidden = false;
    if (next) {
      btn.dataset.next = next.id;
      btn.textContent = '下一族 →';
      btn.setAttribute('aria-label', '去下一族：' + next.label);
    } else {
      btn.dataset.next = '__certificate';
      btn.textContent = '去领奖状 →';
      btn.setAttribute('aria-label', '全部收齐，去荣誉奖状');
    }
  }
  function renderExplore() {
    const fam = ensureExploreFamily();
    const found = familyFound(fam);
    const total = foundCount();
    $('exploreTotalFound').textContent = String(total);
    $('exploreTotalBar').style.width = (total / TOTAL * 100).toFixed(2) + '%';
    $('exploreFamiliesCount').textContent = '已收齐 ' + FAMILIES.filter(f => familyFound(f) === f.total).length + ' / ' + FAMILIES.length + ' 族';
    $('exploreFamilyFound').textContent = String(found);
    renderExplorePalette();
    renderTwinPanel(fam);
    renderExploreRing();
    renderExploreLive();
    renderExploreGallery();
    renderExploreNext(fam);
    renderAtlas();
  }
  function familyTip(fam) {
    const tips = {
      'A': '一个取代基：六个顶点转一转让它们全部重合，只有 1 种。',
      'AA': '固定一个 A 在正上方，另一个 A 可以隔 0、1、2 个顶点——邻、间、对，镜面会把左右合并，共 3 种。',
      'AB': '固定 A 在正上方，数 B 离 A 几步：相邻（1/5 等价）、隔一位（2/4 等价）、对位（3），共 3 种。',
      'AAA': '三个相同的 A：用它们之间的空位数来分——全连着、两个相邻一个隔开、彼此全隔开，共 3 种。',
      'AAB': '先只看两个 A：把它们摆成邻、间、对三种关系；每换一种关系，再把 B 放到空位，最后用镜面对称去掉重复。',
      'ABC': '三个全不同：固定 A 朝上，在其余 5 个位置里有序地放 B、C（共 5×4＝20 种）；每个摆法和它的镜像并成一份，20÷2＝10 种。',
      'ABCD': '四个全不同：固定 A 朝上，其余 B、C、D 在剩余 5 个位置里选 3 个排列；每对镜像只算一种，想一想怎么系统地“并掉”重复。',
      'ABCDE': '五个全不同：固定 A 朝上，剩下 B、C、D、E 排在其余 5 个位置，镜像两两成对，目标数是 60。'
    };
    if (tips[fam.label]) return tips[fam.label];
    if (fam.label.indexOf('A') === 0 && /^A+B/.test(fam.label)) return '先数最显眼的 B 放在哪里，再把若干个相同的 A 填入剩余位置；把 A 摆得挤一点或散一点，逐类检查，不要只盯一种间隔。';
    return '固定最有辨识度的取代基朝上，再把其余取代基按彼此间隔逐类摆放。登记前，用旋转和镜像检查是不是和已有结构重合。';
  }
  function selectFamily(id) {
    if (!FAMILY_BY_ID.has(id)) return;
    state.explore.family = id;
    state.explore.brush = FAMILY_BY_ID.get(id).letters[0];
    state.explore.draft = emptyDraft();
    ui.undoExplore = [];
    ui.twinWrong.clear();
    saveState();
    renderExplore();
    const fam = FAMILY_BY_ID.get(id);
    exploreFeedback('<strong>' + fam.label + ' 族：' + fam.title + '。</strong>彼此不同的字母代表不同取代基，空位是 H。先放满，再登记。', 'neutral');
    sfx('playSystemClick');
  }
  function setExploreBrush(letter) {
    const fam = ensureExploreFamily();
    if (!fam.letters.includes(letter)) return;
    state.explore.brush = letter;
    saveState();
    renderExplorePalette();
    renderExploreRing();
    renderExploreLive();
    exploreFeedback('已选用 <strong>' + letter + '</strong> 号画笔。点空顶点放置，点同一字母的顶点可撤下；换一支画笔点已有字母的顶点可替换。', 'neutral');
    sfx('playSystemClick');
  }
  function pushExploreUndo() {
    ui.undoExplore.push(state.explore.draft.slice());
    if (ui.undoExplore.length > 60) ui.undoExplore.shift();
  }
  function clickExplorePos(pos) {
    const fam = ensureExploreFamily();
    const draft = state.explore.draft;
    const old = draft[pos];
    const brush = state.explore.brush;
    const idx = fam.letters.indexOf(brush);
    if (idx < 0) return;
    const used = draft.filter(ch => ch === brush).length;
    const remaining = fam.counts[idx] - used;
    if (old === brush) {
      pushExploreUndo();
      draft[pos] = '.';
      sfx('playChemistryUndo');
    } else {
      if (remaining <= 0) {
        exploreFeedback('<strong>画笔 ' + brush + ' 已经用完。</strong>这一族一共只要 ' + fam.counts[idx] + ' 个 ' + brush + '。先换另一支画笔，或点已有的 ' + brush + ' 把它撤下。', 'warn');
        sfx('playSystemWarning');
        return;
      }
      pushExploreUndo();
      draft[pos] = brush;
      sfx('playChemistryConnect');
    }
    saveState();
    renderExplore();
    const status = exploreDraftStatus(fam);
    exploreFeedback(status.ready
      ? '<strong>取代基已经全部放好。</strong>点「登记结构」，看看旋转或镜像后它是否和已有结构重合。'
      : '已更新草稿：' + status.text, status.ready ? 'info' : 'neutral');
  }
  function undoExplore() {
    if (!ui.undoExplore.length) return;
    const fam = ensureExploreFamily();
    state.explore.draft = ui.undoExplore.pop();
    saveState();
    renderExplore();
    exploreFeedback('已撤销上一步。当前还差 ' + (fam.k - state.explore.draft.filter(ch => ch !== '.').length) + ' 个取代基。', 'neutral');
    sfx('playChemistryUndo');
  }
  function clearExplore() {
    const fam = ensureExploreFamily();
    if (!state.explore.draft.some(ch => ch !== '.')) return;
    pushExploreUndo();
    state.explore.draft = emptyDraft();
    saveState();
    renderExplore();
    exploreFeedback('本张已清空，画笔不变。想恢复刚才的草稿，可以按「撤销」。', 'neutral');
    sfx('playChemistryReset');
  }
  function showExploreHint() {
    const fam = ensureExploreFamily();
    const missing = fam.total - familyFound(fam);
    exploreFeedback('<strong>' + (missing ? '本族还差 ' + missing + ' 种。' : '本族已经收齐，可切换去下一族。') + '</strong>' + familyTip(fam), 'info');
    sfx('playSystemClick');
  }
  function selectNMRChoice(code) {
    if (examCount() !== 9 || state.nmr.solved) return;
    if (code === NMR_CORRECT) {
      state.nmr.solved = true;
      state.nmr.choice = code;
      state.nmr.wrong = [];
      saveState();
      renderAll();
      sfx('playSystemSuccess');
      burstConfetti(1450, 55);
      return;
    }
    if (!NMR_WRONG_IDS.has(code) || state.nmr.wrong.includes(code)) return;
    state.nmr.wrong.push(code);
    state.nmr.choice = code;
    saveState();
    renderNMR();
    sfx('playSystemFail');
  }
  function pulseSymmetry(g) {
    const ring = $('exploreRing');
    let transform = 'none';
    if (g && g.type === 'rot' && g.r !== 0) transform = 'rotate(' + (g.r * 60) + 'deg)';
    else if (g && g.type === 'ref') transform = 'rotate(' + (-90 + 30 * g.s) + 'deg) scaleX(-1) rotate(' + (90 - 30 * g.s) + 'deg)';
    ring.style.setProperty('--sym-transform', transform);
    ring.classList.remove('is-symmetry');
    void ring.offsetWidth;
    if (g && !(g.type === 'rot' && g.r === 0)) {
      ring.classList.add('is-symmetry');
      sfx('playChemistryRotate');
    }
    clearTimeout(ui.symTimer);
    ui.symTimer = setTimeout(() => {
      ring.classList.remove('is-symmetry');
      ring.style.removeProperty('--sym-transform');
    }, 1320);
  }
  function submitExplore() {
    const fam = ensureExploreFamily();
    const draft = state.explore.draft.slice();
    const placed = draft.filter(ch => ch !== '.').length;
    if (placed !== fam.k || !validExploreDraft(fam, draft)) {
      exploreFeedback('<strong>还没准备好登记。</strong>这一族必须放 ' + fam.k + ' 个取代基：' + fam.title + '。当前只放了 ' + placed + ' 个。', 'error');
      sfx('playSystemFail');
      return;
    }
    const raw = draft.join('');
    const canon = E.canonical(raw);
    const via = state.explore.found[canon];
    if (via) {
      const g = E.pickTransform(E.equivalences(raw, canon));
      renderExploreGallery(canon);
      pulseSymmetry(g);
      const intro = g && !(g.type === 'rot' && g.r === 0)
        ? E.describeTransform(g) + '以后，它和已入册的第 ' + (REP_INFO.get(canon).index + 1) + ' 张完全重合。'
        : '两个结构的位置一模一样，它就是已入册的第 ' + (REP_INFO.get(canon).index + 1) + ' 张。';
      exploreFeedback('<strong>这不是新结构——它在 ' + fam.label + ' 族里已经入册（' + VIA_LABEL[via] + '）。</strong>' + intro + '题目不考虑立体异构，对映体也不另算；再换一种相对位置。', 'info');
      sfx('playChemistryDuplicate');
      return;
    }
    state.explore.found[canon] = 'manual';
    const beforeFound = familyFound(fam) - 1;
    state.explore.draft = emptyDraft();
    state.explore.brush = fam.letters[0];
    ui.undoExplore = [];
    saveState();
    renderAll();
    const nowFound = familyFound(fam);
    const complete = nowFound === fam.total;
    let msg = '<strong>新结构入册！</strong>这是 ' + fam.label + ' 族中你亲手登记的新轨道（本族 ' + nowFound + ' / ' + fam.total + '）。';
    if (complete) msg += ' <strong>本族已收齐！</strong>可以点「下一族 →」继续；也可以先把本族陈列室看完，或打开推演解析其余结构。';
    else if (nowFound === beforeFound + 1 && manualCountIn(fam) === 1) msg += ' 你已亲手点亮本族第一张，推演助手现已可以接手剩余补全。';
    exploreFeedback(msg, 'success');
    sfx('playChemistryCollect');
    if (complete) burstConfetti(1000, 42);
    maybeShowReward();
  }
  function runExploreDemo() {
    const fam = ensureExploreFamily();
    const missing = fam.representatives.filter(rep => !hasOwn(state.explore.found, rep));
    if (!missing.length) { toast('这一族已经全部入册，没有需要补全的结构了。'); return; }
    if (manualCountIn(fam) === 0) {
      exploreFeedback('<strong>推演助手还没有接手。</strong>先在 ' + fam.label + ' 族亲手登记至少 1 张新结构；助手只负责帮你补全其余轨道，并会在陈列室标成「推演」。', 'warn');
      sfx('playSystemWarning');
      return;
    }
    openConfirm({
      title: '让助手补全 ' + fam.label + ' 族？',
      text: '本族还差 <b>' + missing.length + ' 种</b>。助手会补全你还没找到的全部轨道，它们都会如实标成「推演补全」，并写入奖状记录。之后你的亲手搭建数不会改变；想自己继续找，就点「先自己再来」。',
      okLabel: '让助手补全',
      cancelLabel: '先自己再来',
      okClass: 'gold',
      onOk: () => {
        let added = 0;
        for (const rep of missing) {
          if (!hasOwn(state.explore.found, rep)) { state.explore.found[rep] = 'demo'; added++; }
        }
        state.explore.draft = emptyDraft();
        state.explore.brush = fam.letters[0];
        ui.undoExplore = [];
        saveState();
        renderAll();
        const complete = familyFound(fam) === fam.total;
        exploreFeedback('<strong>推演助手补全了 ' + added + ' 种，本族陈列室已点亮 ' + familyFound(fam) + ' / ' + fam.total + '。</strong>' + (complete ? '这一族已经收齐，可以去下一族；想自己再练，也可以先看右侧的虚线变实线。' : '还有缺口，继续。'), 'info');
        sfx('playChemistryCollect');
        burstConfetti(900, 38);
        maybeShowReward();
      }
    });
  }

  /* ── 奖状与庆祝 ───────────────────────────────────────────────── */
  function fillRewardDialog() {
    const via = viaCounts();
    $('rewardSummary').innerHTML = '从 1 个 A 到 5 个全不同，你把 <b>18 族、218 种</b>苯环取代构造全部收入图鉴。旋转与翻转不再能藏住任何一种。';
    $('rewardMode').textContent = via.demo === 0 && via.pattern === 0
      ? '全部由你亲手搭建与真题归档完成：亲手 ' + via.manual + ' 种，零推演补全。'
      : (() => {
        const parts = ['真题归档 ' + via.exam + ' 种', '亲手搭建 ' + via.manual + ' 种'];
        if (via.pattern > 0) parts.push('辨型过关 ' + via.pattern + ' 种');
        if (via.demo > 0) parts.push('推演补全 ' + via.demo + ' 种');
        return parts.join(' · ') + '。奖状会如实记录这次探索。';
      })();
  }
  function showReward() {
    if (foundCount() !== TOTAL) return;
    fillRewardDialog();
    openDialog($('rewardDialog'));
    sfx('playChemistryComplete');
    burstConfetti(2600, 160);
  }
  function maybeShowReward() {
    if (foundCount() !== TOTAL || state.flags.rewardShown) return;
    state.flags.rewardShown = true;
    if (!state.certificate.date) state.certificate.date = todayLocal();
    saveState();
    if (document.querySelector('dialog[open]')) {
      ui.pendingReward = true;
      return;
    }
    showReward();
  }
  function flushPendingReward() {
    if (!ui.pendingReward) return;
    if (document.querySelector('dialog[open]')) return;
    ui.pendingReward = false;
    if (foundCount() === TOTAL) showReward();
  }
  function burstConfetti(duration, count) {
    if (REDUCED) return;
    const canvas = $('confetti');
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (ui.confettiFrame) cancelAnimationFrame(ui.confettiFrame);
    const W = window.innerWidth, H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.display = 'block';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#5ce0d0', '#ffd078', '#f5fff9', '#9fe36b', '#ff94b0', '#b9a4ff'];
    const parts = Array.from({ length: count }, () => ({
      x: Math.random() * W, y: -12 - Math.random() * H * 0.32,
      vx: (Math.random() - 0.5) * 2.4, vy: 1.6 + Math.random() * 3.2,
      w: 5 + Math.random() * 5, h: 7 + Math.random() * 8,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.18,
      color: colors[Math.floor(Math.random() * colors.length)],
      shape: Math.random() < 0.35
    }));
    const start = performance.now();
    function tick(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, W, H);
      const alpha = Math.max(0, 1 - elapsed / duration);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.035; p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape) { ctx.beginPath(); ctx.ellipse(0, 0, p.w * 0.62, p.h * 0.5, 0, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (elapsed < duration && parts.some(p => p.y < H + 30)) {
        ui.confettiFrame = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, W, H);
        canvas.style.display = 'none';
        ui.confettiFrame = 0;
      }
    }
    ui.confettiFrame = requestAnimationFrame(tick);
  }

  /* ── 帮助、重置与初始化 ───────────────────────────────────────── */
  function fillHelpCounts() {
    let html = '';
    for (let k = 1; k <= MAX_K; k++) {
      html += '<div class="help-count-row"><span class="hc-k">' + k + ' 个取代基</span><span class="hc-chips">' +
        E.byK[k].map(f => '<span class="hc-chip">' + f.label + '<b>' + f.total + '</b></span>').join('') +
        '</span><span class="hc-total">' + E.totalsByK[k] + '</span></div>';
    }
    $('helpCounts').innerHTML = html;
    $('helpShapes').innerHTML = E.basicFamilies.map(f =>
      '<span class="help-shape"><b>' + f.label + '</b><em>' + f.total + '</em><small>' + f.shapeText + ' 型</small></span>'
    ).join('');
  }
  function resetEverything() {
    state = freshState();
    ui.undoExam = []; ui.undoExplore = []; ui.pendingReward = false; ui.confirmAction = null;
    ui.twinWrong.clear();
    try { localStorage.removeItem(KEY); } catch (err) { /* 仅内存重置 */ }
    saveState();
    renderAll();
    showView('exam');
    examFeedback('<strong>实验记录已清空。</strong>从羟基型侧链开始，先找第一张结构卡吧。', 'neutral');
    exploreFeedback('先固定一个参考点，再想其余取代基往哪儿放。', 'neutral');
    toast('已清除全部进度，重新开始。');
    sfx('playChemistryReset');
  }
  function askResetProgress() {
    const help = $('helpDialog');
    if (help && help.open) help.close();
    openConfirm({
      title: '重置本机进度？',
      text: '会清空真题九种、自由图鉴 218 种、奖状上的名字和日期，并关闭自由探索，回到第一关。只影响当前浏览器，操作不可恢复。',
      okLabel: '确认重置',
      cancelLabel: '保留进度',
      okClass: 'danger',
      onOk: resetEverything
    });
  }
  function bindEvents() {
    $('brandHome').addEventListener('click', e => { e.preventDefault(); showView('exam'); });
    document.querySelectorAll('.journey-tab').forEach(tab => tab.addEventListener('click', () => showView(tab.dataset.view)));
    $('helpBtn').addEventListener('click', () => openDialog($('helpDialog')));
    document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => {
      const d = $(btn.dataset.close); if (d && d.open) d.close();
    }));

    document.querySelectorAll('.sidechain-card').forEach(card => card.addEventListener('click', () => selectSide(card.dataset.sidechain)));
    $('examRing').addEventListener('click', e => {
      const btn = e.target.closest('[data-exam-site]');
      if (!btn) return;
      const pos = Number(btn.dataset.examSite);
      if (pos < 1 || pos > 5) return;
      const adding = state.exam.draft[pos] !== 'M';
      pushExamUndo();
      state.exam.draft[pos] = state.exam.draft[pos] === 'M' ? '.' : 'M';
      saveState();
      renderExam();
      examFeedback(examDraftMessage(), 'neutral');
      sfx(adding ? 'playChemistryConnect' : 'playChemistryUndo');
    });
    $('examUndo').addEventListener('click', () => {
      if (!ui.undoExam.length) return;
      state.exam.draft = ui.undoExam.pop();
      saveState();
      renderExam();
      examFeedback('已撤销上一步。' + examDraftMessage(), 'neutral');
      sfx('playChemistryUndo');
    });
    $('examReset').addEventListener('click', () => {
      state.exam.draft = emptyDraft();
      ui.undoExam = [];
      saveState();
      renderExam();
      examFeedback('本张已清空，侧链保持不变。重新在环上点甲基吧。', 'neutral');
      sfx('playChemistryReset');
    });
    $('examSubmit').addEventListener('click', submitExam);
    $('guessRow').addEventListener('click', e => {
      const btn = e.target.closest('[data-guess]');
      if (!btn || examCount() === 9) return;
      state.exam.guess = Number(btn.dataset.guess);
      saveState();
      renderGuess();
      renderExamPaper();
    });
    $('examCollection').addEventListener('click', e => {
      const card = e.target.closest('[data-exam-card]');
      if (!card) return;
      const rep = EXAM_BY_CANON.get(card.dataset.examCard);
      if (!rep) return;
      if (state.nmr.solved && rep.code === NMR_CORRECT) {
        examFeedback('<strong>' + rep.code + '｜' + rep.name + '：这正是第二空的结构。</strong>三个 CH₃ 各不相同给出三组 3H，保留取代基的镜面对称轴把芳香 H 配成两组 2H，手性碳还给 1H。', 'info');
      } else {
        examFeedback('<strong>' + rep.code + '｜' + rep.name + '。</strong>已入册的手性分子。换一种甲基相对位置，看看是不是新的轨道；想核对 NMR 指纹，可以看下方 NMR 面板。', 'neutral');
      }
    });
    $('nmrContent').addEventListener('click', e => {
      const choice = e.target.closest('[data-nmr-choice]');
      if (choice) { selectNMRChoice(choice.dataset.nmrChoice); return; }
      if (e.target.closest('[data-nmr-review]')) {
        if (state.view !== 'exam') showView('exam');
        scrollToEl($('examCollection'));
      }
    });

    $('palette').addEventListener('click', e => {
      const btn = e.target.closest('[data-brush]');
      if (btn) setExploreBrush(btn.dataset.brush);
    });
    $('exploreRing').addEventListener('click', e => {
      const btn = e.target.closest('[data-ring-pos]');
      if (btn) clickExplorePos(Number(btn.dataset.ringPos));
    });
    $('exploreUndo').addEventListener('click', undoExplore);
    $('exploreClear').addEventListener('click', clearExplore);
    $('exploreHint').addEventListener('click', showExploreHint);
    $('exploreDemo').addEventListener('click', runExploreDemo);
    $('exploreSubmit').addEventListener('click', submitExplore);
    $('twinOptions').addEventListener('click', e => {
      const btn = e.target.closest('[data-twin-choice]');
      if (btn && !btn.disabled) answerTwinChoice(btn.dataset.twinChoice);
    });
    $('exploreNextFamily').addEventListener('click', () => {
      const next = $('exploreNextFamily').dataset.next;
      if (next === '__certificate') showView('certificate'); else if (next) selectFamily(next);
    });
    $('atlas').addEventListener('click', e => {
      const card = e.target.closest('[data-family]');
      if (card) selectFamily(card.dataset.family);
    });

    $('certBackExplore').addEventListener('click', () => showView(examCount() === 9 ? 'explore' : 'exam'));
    $('certBackExploreBottom').addEventListener('click', () => showView('explore'));
    $('certNameInput').addEventListener('input', e => {
      const clean = cleanName(e.target.value);
      if (e.target.value !== clean) e.target.value = clean;
      state.certificate.name = clean;
      $('certName').textContent = clean.trim() || '苯环造物师';
      saveState();
    });
    $('certNameInput').addEventListener('blur', e => {
      if (!e.target.value.trim()) {
        e.target.value = '';
        state.certificate.name = '';
        $('certName').textContent = '苯环造物师';
      } else if (e.target.value !== state.certificate.name) {
        state.certificate.name = cleanName(e.target.value);
        e.target.value = state.certificate.name;
      }
      saveState();
    });

    $('confirmOk').addEventListener('click', () => {
      const action = ui.confirmAction;
      ui.confirmAction = null;
      $('confirmDialog').close();
      if (typeof action === 'function') action();
    });
    $('confirmCancel').addEventListener('click', () => { ui.confirmAction = null; $('confirmDialog').close(); });
    $('confirmDialog').addEventListener('close', () => { ui.confirmAction = null; });

    $('resetProgressBtn').addEventListener('click', askResetProgress);
    $('resetAllBtn').addEventListener('click', askResetProgress);

    $('examDoneClose').addEventListener('click', () => $('examDoneDialog').close());
    $('examDoneExplore').addEventListener('click', () => { $('examDoneDialog').close(); showView('explore'); });
    $('examDoneNmr').addEventListener('click', () => {
      $('examDoneDialog').close();
      setTimeout(() => {
        renderNMR();
        scrollToEl($('nmrPanel'));
        const first = $('nmrContent').querySelector('[data-nmr-choice]:not([disabled])');
        if (first) first.focus({ preventScroll: true });
      }, 60);
    });
    $('rewardClaim').addEventListener('click', () => {
      $('rewardDialog').close();
      showView('certificate');
    });
    $('rewardLater').addEventListener('click', () => $('rewardDialog').close());

    document.querySelectorAll('dialog').forEach(dialog => {
      dialog.addEventListener('close', () => setTimeout(flushPendingReward, 0));
      if (dialog.id === 'helpDialog' || dialog.id === 'confirmDialog') {
        dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
      }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden && ui.confettiFrame) { /* rAF 自动暂停 */ } });
  }

  function boot() {
    loadState();
    fillHelpCounts();
    bindEvents();
    ui.undoExam = [];
    ui.undoExplore = [];
    // 若上一次退出时卡在未确认的九张集齐状态，这里补一次提示。
    if (state.view === 'explore' && examCount() !== 9) state.view = 'exam';
    renderAll();
    document.querySelectorAll('[data-view-panel]').forEach(panel => { panel.hidden = panel.dataset.viewPanel !== state.view; });
    if (examCount() === 9 && !state.flags.examDoneShown) {
      state.flags.examDoneShown = true;
      saveState();
      setTimeout(() => { fillExamDoneDialog(); openDialog($('examDoneDialog')); burstConfetti(1800, 90); maybeShowReward(); }, 280);
    } else if (foundCount() === TOTAL && !state.flags.rewardShown) {
      setTimeout(() => maybeShowReward(), 320);
    } else {
      // 锁定证书页等场景保持提示文案一致，但不在进入时打断。
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 暴露少量只读诊断，便于本地自动化核验；不用于修改游戏状态。
  window.BenzeneGame = {
    key: KEY,
    getState: () => JSON.parse(JSON.stringify(state)),
    summary: () => ({ total: foundCount(), families: FAMILIES.filter(f => familyFound(f) === f.total).length, exam: examCount(), via: viaCounts() })
  };
})();
