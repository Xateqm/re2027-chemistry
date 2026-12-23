/*!
 * PROJECT RE:2027 · shared/audio.js
 * ---------------------------------------------------------------------------
 * 三个游戏共用的 Web Audio 合成音效。不加载任何音频文件，不访问网络，
 * 不播放背景音乐；所有声音都是短促、低音量的一次性反馈。
 *
 * 用法：
 *   1. 在页面末尾、游戏脚本之前加载：<script src="../shared/audio.js"></script>
 *   2. 页面里放一个 <button id="sound" type="button">（带 #off / #on 图标均可）。
 *      模块会自动把它变成写着「开启音效 / 静音」的胶囊按钮。
 *   3. 在游戏事件里调用 window.RE2027Audio.playXxx()。
 *
 * 约定：
 *   - 每次刷新页面默认开启音效（不记忆静音状态），按钮初始显示「静音」。
 *   - 仍遵守浏览器手势限制：页面载入不创建 AudioContext；首次真实触摸、点击或
 *     按键后自动创建 / 恢复，此后所有交互音效即可正常出声。
 *   - 音效任何一步失败都只静默返回，不影响游戏本身。
 *   - 所有音效共用一套主音量、限幅与空间回声，听感统一且偏轻。
 */
(function (global) {
  'use strict';

  if (global.RE2027Audio) return;

  var doc = global.document;
  var AC = global.AudioContext || global.webkitAudioContext;
  var MASTER_LEVEL = 0.78;
  var MIN_GAIN = 0.0001;

  var ctx = null;
  var master = null;
  var spaceIn = null;
  var noiseBuffer = null;
  var enabled = true;
  var gestureArmed = false;
  var gestureUnlocked = false;
  var reduceMotion = false;
  var lastAt = Object.create(null);
  var suspendTimer = 0;

  try {
    var motionQuery = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionQuery) {
      reduceMotion = !!motionQuery.matches;
      var onMotionChange = function (event) { reduceMotion = !!event.matches; };
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange);
      else if (motionQuery.addListener) motionQuery.addListener(onMotionChange);
    }
  } catch (e) {}

  /* ---------------------------------------------------------------------- *
   *  音频图：各声部 → master → 限幅器 → 输出；可选短回声用于空间感
   * ---------------------------------------------------------------------- */

  function buildGraph() {
    master = ctx.createGain();
    master.gain.value = MASTER_LEVEL;

    var limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -20;
    limiter.knee.value = 18;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.18;
    master.connect(limiter);
    limiter.connect(ctx.destination);

    /* 很轻的单抽头反馈回声：只给带 space 参数的声部使用。 */
    var delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.185;
    var feedback = ctx.createGain();
    feedback.gain.value = 0.22;
    var damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2100;
    var wet = ctx.createGain();
    wet.gain.value = 0.3;
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    damp.connect(wet);
    wet.connect(master);
    spaceIn = delay;
  }

  /**
   * 只在已开启且页面收到过真实交互之后执行。
   * 载入期间游戏可能调用音效接口，此时静默返回，不能抢先创建 AudioContext。
   */
  function unlock() {
    if (!enabled || !gestureUnlocked) return null;
    try {
      /* iOS Safari：允许网页音效在静音拨片打开时也通过扬声器播放。
         仅在有 audioSession 的浏览器里生效；微信 WKWebView 上需真机确认。 */
      if (global.navigator && global.navigator.audioSession) {
        try { global.navigator.audioSession.type = 'playback'; } catch (e) {}
      }
      if (!ctx) {
        if (!AC) return null;
        ctx = new AC();
        buildGraph();
        /* iOS 旧版本习惯：在用户手势里播一个静音的极短 buffer。 */
        try {
          var silent = ctx.createBuffer(1, 1, 22050);
          var src = ctx.createBufferSource();
          src.buffer = silent;
          src.connect(ctx.destination);
          src.start(0);
        } catch (e) {}
      }
      if (ctx.state !== 'running') {
        var resumed = ctx.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(function () {});
      }
      return ctx;
    } catch (e) {
      return null;
    }
  }

  /**
   * 默认开启音效，但浏览器不允许在页面载入时直接出声。
   * 首次真实触摸 / 点击 / 按键时，在用户手势内提前创建并恢复 AudioContext。
   */
  function armFirstGestureUnlock() {
    if (!doc || !enabled || gestureArmed) return;
    gestureArmed = true;
    /* 触摸在结束（pointerup / touchend）时才算有效的用户激活；
       pointerdown 在移动 Chrome 上仍可能被自动播放策略拦截，所以不监听按下。 */
    var events = ['pointerup', 'touchend', 'mouseup', 'keydown'];
    var options = { capture: true, passive: true };
    function onGesture() {
      gestureUnlocked = true;
      gestureArmed = false;
      for (var i = 0; i < events.length; i++) {
        try { doc.removeEventListener(events[i], onGesture, true); } catch (e) {}
      }
      if (enabled) unlock();
    }
    for (var i = 0; i < events.length; i++) {
      try { doc.addEventListener(events[i], onGesture, options); } catch (e) {}
    }
  }

  /* ---------------------------------------------------------------------- *
   *  合成基元
   * ---------------------------------------------------------------------- */

  function now() {
    return ctx ? ctx.currentTime + 0.012 : 0;
  }

  /** 一个带指数包络的振荡器音符。f / to 单位为 Hz，dur / attack 单位为秒。 */
  function tone(c, t, o) {
    var dur = Math.max(0.02, o.dur || 0.12);
    var space = o.space || 0;
    if (reduceMotion) { if (dur > 0.3) dur = 0.3; space = 0; }
    var attack = Math.min(o.attack || 0.006, dur * 0.45);
    var vol = Math.max(MIN_GAIN * 2, o.vol || 0.02);
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    if (o.detune) osc.detune.setValueAtTime(o.detune, t);
    g.gain.setValueAtTime(MIN_GAIN, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + dur);
    osc.connect(g);
    g.connect(master);
    if (space && spaceIn) {
      var send = c.createGain();
      send.gain.value = space;
      g.connect(send);
      send.connect(spaceIn);
    }
    osc.start(t);
    osc.stop(t + dur + 0.04);
    osc.onended = function () {
      try { osc.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  /** 一段经过带通 / 低通等滤波的噪声气流，用来做「空气感」而不做持续底噪。 */
  function noise(c, t, o) {
    var dur = Math.max(0.03, o.dur || 0.2);
    var space = o.space || 0;
    if (reduceMotion) { if (dur > 0.3) dur = 0.3; space = 0; }
    var attack = Math.min(o.attack || 0.01, dur * 0.45);
    if (!noiseBuffer) {
      var len = Math.max(1, Math.floor(c.sampleRate * 1.0));
      noiseBuffer = c.createBuffer(1, len, c.sampleRate);
      var data = noiseBuffer.getChannelData(0);
      var seed = 20270601;
      for (var i = 0; i < len; i++) {
        seed = (seed * 16807) % 2147483647;
        data[i] = (seed / 2147483647) * 2 - 1;
      }
    }
    var src = c.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    var filter = c.createBiquadFilter();
    filter.type = o.type || 'bandpass';
    filter.Q.value = o.q || 1;
    filter.frequency.setValueAtTime(o.f0 || 800, t);
    if (o.f1) filter.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    var g = c.createGain();
    var vol = o.vol || 0.008;
    g.gain.setValueAtTime(MIN_GAIN, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    if (space && spaceIn) {
      var send = c.createGain();
      send.gain.value = space;
      g.connect(send);
      send.connect(spaceIn);
    }
    src.start(t);
    src.stop(t + dur + 0.04);
    src.onended = function () {
      try { src.disconnect(); filter.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  /** 清脆的玻璃质拨音：基音 + 两个很快衰减的泛音，化学模块的主色。 */
  function glass(c, t, f, vol, dur, space) {
    tone(c, t, { type: 'sine', f: f, dur: dur, vol: vol, attack: 0.003, space: space });
    tone(c, t, { type: 'triangle', f: f * 2, dur: dur * 0.5, vol: vol * 0.3, attack: 0.003, space: (space || 0) * 0.5 });
    tone(c, t, { type: 'sine', f: f * 3, dur: dur * 0.26, vol: vol * 0.12, attack: 0.002 });
  }

  /* ---------------------------------------------------------------------- *
   *  系统音色：所有游戏共用的点击、成功、失败、警告、解锁、离线
   * ---------------------------------------------------------------------- */

  function fxClick(c, t) {
    tone(c, t, { type: 'triangle', f: 920, to: 700, dur: 0.06, vol: 0.022, attack: 0.004 });
    tone(c, t, { type: 'sine', f: 1840, dur: 0.035, vol: 0.007, attack: 0.002 });
  }

  function fxSuccess(c, t) {
    var notes = [587.33, 739.99, 880, 1174.66];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.075;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'triangle', f: notes[i], dur: last ? 0.34 : 0.26, vol: 0.023, attack: 0.01, space: 0.07 });
      tone(c, at, { type: 'sine', f: notes[i] * 2, dur: last ? 0.22 : 0.16, vol: 0.006, attack: 0.008, space: 0.04 });
    }
  }

  function fxFail(c, t) {
    tone(c, t, { type: 'sine', f: 392, to: 293.66, dur: 0.2, vol: 0.028, attack: 0.014 });
    tone(c, t + 0.12, { type: 'triangle', f: 293.66, to: 246.94, dur: 0.24, vol: 0.017, attack: 0.018 });
    tone(c, t + 0.12, { type: 'sine', f: 146.83, dur: 0.22, vol: 0.015, attack: 0.024 });
  }

  function fxWarning(c, t) {
    var freqs = [698.46, 659.25];
    for (var i = 0; i < freqs.length; i++) {
      var at = t + i * 0.105;
      tone(c, at, { type: 'triangle', f: freqs[i], dur: 0.09, vol: 0.021, attack: 0.008 });
      tone(c, at, { type: 'sine', f: freqs[i] * 2, dur: 0.07, vol: 0.005, attack: 0.004 });
    }
  }

  function fxUnlock(c, t) {
    var notes = [523.25, 659.25, 783.99, 1046.5];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.075;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'triangle', f: notes[i], dur: last ? 0.52 : 0.3, vol: 0.022, attack: 0.012, space: 0.09 });
      tone(c, at, { type: 'sine', f: notes[i] * 2, dur: last ? 0.3 : 0.18, vol: 0.006, attack: 0.01, space: 0.05 });
    }
    tone(c, t + 0.26, { type: 'sine', f: 1567.98, dur: 0.4, vol: 0.007, attack: 0.03, space: 0.1 });
  }

  function fxOffline(c, t) {
    tone(c, t, { type: 'triangle', f: 392, to: 110, dur: 0.42, vol: 0.022, attack: 0.02 });
    tone(c, t + 0.04, { type: 'sine', f: 196, to: 55, dur: 0.5, vol: 0.016, attack: 0.03 });
    noise(c, t, { type: 'lowpass', f0: 1200, f1: 160, dur: 0.4, q: 0.7, vol: 0.007, attack: 0.05, space: 0.05 });
  }

  /* ---------------------------------------------------------------------- *
   *  物理：《传送带上的相对论》· 青蓝色电子音
   * ---------------------------------------------------------------------- */

  function fxPhysicsLaunch(c, t) {
    noise(c, t, { type: 'bandpass', f0: 700, f1: 3200, dur: 0.23, q: 0.9, vol: 0.009, attack: 0.03 });
    tone(c, t, { type: 'triangle', f: 196, to: 587.33, dur: 0.25, vol: 0.024, attack: 0.018 });
    tone(c, t + 0.01, { type: 'sine', f: 392, to: 1174.66, dur: 0.23, vol: 0.01, attack: 0.02 });
    tone(c, t, { type: 'sine', f: 98, to: 73.42, dur: 0.16, vol: 0.02, attack: 0.012 });
  }

  function fxPhysicsImpact(c, t) {
    tone(c, t, { type: 'sine', f: 150, to: 55, dur: 0.24, vol: 0.048, attack: 0.004 });
    tone(c, t, { type: 'triangle', f: 110, to: 73, dur: 0.15, vol: 0.019, attack: 0.004 });
    noise(c, t, { type: 'lowpass', f0: 900, f1: 240, dur: 0.08, q: 0.8, vol: 0.012, attack: 0.003 });
    tone(c, t + 0.012, { type: 'sine', f: 1318, dur: 0.04, vol: 0.006, attack: 0.002 });
  }

  function fxPhysicsAdjust(c, t) {
    tone(c, t, { type: 'triangle', f: 1320, to: 990, dur: 0.055, vol: 0.018, attack: 0.003 });
    tone(c, t, { type: 'sine', f: 2640, dur: 0.03, vol: 0.005, attack: 0.002 });
  }

  function fxPhysicsScan(c, t) {
    tone(c, t, { type: 'sine', f: 392, to: 1174.66, dur: 0.55, vol: 0.011, attack: 0.08, space: 0.12 });
    tone(c, t + 0.05, { type: 'triangle', f: 784, to: 1567.98, dur: 0.42, vol: 0.006, attack: 0.08, space: 0.08 });
    noise(c, t, { type: 'bandpass', f0: 600, f1: 2600, dur: 0.5, q: 1.4, vol: 0.006, attack: 0.1, space: 0.05 });
  }

  function fxPhysicsReveal(c, t) {
    tone(c, t, { type: 'sine', f: 1567.98, dur: 0.22, vol: 0.014, attack: 0.01, space: 0.1 });
    tone(c, t + 0.065, { type: 'sine', f: 2093, dur: 0.26, vol: 0.008, attack: 0.01, space: 0.1 });
  }

  function fxPhysicsGoal(c, t) {
    tone(c, t, { type: 'triangle', f: 880, dur: 0.16, vol: 0.018, attack: 0.008, space: 0.1 });
    tone(c, t + 0.075, { type: 'sine', f: 1318.51, dur: 0.28, vol: 0.017, attack: 0.008, space: 0.1 });
    tone(c, t + 0.075, { type: 'triangle', f: 880, dur: 0.2, vol: 0.007, attack: 0.008, space: 0.05 });
  }

  function fxPhysicsComplete(c, t) {
    var notes = [523.25, 659.25, 783.99, 987.77, 1318.51];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.078;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'triangle', f: notes[i], dur: last ? 0.55 : 0.3, vol: 0.022, attack: 0.012, space: 0.1 });
      tone(c, at, { type: 'sine', f: notes[i] * 2, dur: last ? 0.32 : 0.18, vol: 0.006, attack: 0.01, space: 0.05 });
    }
    tone(c, t + 0.38, { type: 'sine', f: 1567.98, dur: 0.4, vol: 0.008, attack: 0.03, space: 0.12 });
    tone(c, t + 0.46, { type: 'sine', f: 2093, dur: 0.35, vol: 0.005, attack: 0.03, space: 0.1 });
  }

  function fxPhysicsReset(c, t) {
    tone(c, t, { type: 'sine', f: 523.25, to: 261.63, dur: 0.16, vol: 0.02, attack: 0.01 });
    tone(c, t + 0.1, { type: 'triangle', f: 349.23, to: 261.63, dur: 0.16, vol: 0.012, attack: 0.015 });
  }

  function fxPhysicsOpen(c, t) {
    tone(c, t, { type: 'sine', f: 783.99, dur: 0.16, vol: 0.015, attack: 0.01, space: 0.07 });
    tone(c, t + 0.055, { type: 'sine', f: 1046.5, dur: 0.24, vol: 0.015, attack: 0.01, space: 0.07 });
  }

  /* ---------------------------------------------------------------------- *
   *  化学：《苯的收藏馆》· 清脆的连接与收录音
   * ---------------------------------------------------------------------- */

  function fxChemistryConnect(c, t) {
    tone(c, t, { type: 'sine', f: 523.25, dur: 0.09, vol: 0.011, attack: 0.004 });
    glass(c, t, 1046.5, 0.022, 0.13, 0.04);
  }

  function fxChemistryDuplicate(c, t) {
    glass(c, t, 587.33, 0.017, 0.2, 0.06);
    glass(c, t + 0.115, 493.88, 0.017, 0.24, 0.06);
  }

  function fxChemistryCollect(c, t) {
    var notes = [880, 1174.66, 1479.98];
    for (var i = 0; i < notes.length; i++) glass(c, t + i * 0.055, notes[i], 0.016, 0.22, 0.07);
    tone(c, t + 0.175, { type: 'sine', f: 2349.32, dur: 0.28, vol: 0.005, attack: 0.02, space: 0.08 });
  }

  function fxChemistryComplete(c, t) {
    var notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
    for (var i = 0; i < notes.length; i++) glass(c, t + i * 0.085, notes[i], 0.018, 0.34, 0.1);
    tone(c, t + 0.52, { type: 'sine', f: 2093, dur: 0.45, vol: 0.006, attack: 0.03, space: 0.12 });
  }

  function fxChemistryUndo(c, t) {
    tone(c, t, { type: 'triangle', f: 783.99, to: 523.25, dur: 0.12, vol: 0.017, attack: 0.005 });
    tone(c, t + 0.04, { type: 'sine', f: 392, dur: 0.14, vol: 0.01, attack: 0.008, space: 0.05 });
  }

  function fxChemistryReset(c, t) {
    var notes = [880, 659.25, 440];
    for (var i = 0; i < notes.length; i++) glass(c, t + i * 0.055, notes[i], 0.013, 0.16, 0.05);
    noise(c, t, { type: 'bandpass', f0: 1800, f1: 500, dur: 0.25, q: 0.8, vol: 0.005, attack: 0.03 });
  }

  function fxChemistryRotate(c, t) {
    noise(c, t, { type: 'bandpass', f0: 800, f1: 1900, dur: 0.36, q: 1, vol: 0.006, attack: 0.12, space: 0.16 });
    tone(c, t, { type: 'sine', f: 659.25, to: 880, dur: 0.32, vol: 0.007, attack: 0.1, space: 0.16 });
  }

  /* ---------------------------------------------------------------------- *
   *  地理：《晨昏线实验室》· 柔和的空间反馈音
   * ---------------------------------------------------------------------- */

  function fxGeographyInit(c, t) {
    var notes = [220, 329.63, 440, 554.37];
    for (var i = 0; i < notes.length; i++) {
      tone(c, t + i * 0.02, { type: 'sine', f: notes[i], dur: 0.62 - i * 0.04, vol: i ? 0.012 : 0.016, attack: 0.12, space: 0.2 });
    }
    tone(c, t + 0.12, { type: 'sine', f: 1318.51, dur: 0.32, vol: 0.005, attack: 0.06, space: 0.18 });
  }

  function fxGeographyRotate(c, t) {
    noise(c, t, { type: 'bandpass', f0: 320, f1: 1100, dur: 0.46, q: 0.9, vol: 0.007, attack: 0.13, space: 0.18 });
    tone(c, t, { type: 'sine', f: 196, to: 293.66, dur: 0.44, vol: 0.01, attack: 0.12, space: 0.18 });
    tone(c, t + 0.05, { type: 'sine', f: 392, to: 587.33, dur: 0.36, vol: 0.004, attack: 0.1, space: 0.18 });
  }

  function fxGeographySelect(c, t) {
    tone(c, t, { type: 'sine', f: 659.25, to: 783.99, dur: 0.11, vol: 0.018, attack: 0.006, space: 0.08 });
    tone(c, t + 0.01, { type: 'sine', f: 1318.51, dur: 0.08, vol: 0.005, attack: 0.004, space: 0.05 });
  }

  function fxGeographyCorrect(c, t) {
    var notes = [523.25, 659.25, 783.99];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.08;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'sine', f: notes[i], dur: last ? 0.45 : 0.3, vol: 0.018, attack: 0.025, space: 0.17 });
      tone(c, at, { type: 'triangle', f: notes[i] * 2, dur: last ? 0.22 : 0.14, vol: 0.004, attack: 0.02, space: 0.08 });
    }
  }

  function fxGeographyWrong(c, t) {
    tone(c, t, { type: 'triangle', f: 392, to: 311.13, dur: 0.28, vol: 0.022, attack: 0.02, space: 0.1 });
    tone(c, t + 0.13, { type: 'sine', f: 311.13, to: 246.94, dur: 0.32, vol: 0.014, attack: 0.025, space: 0.12 });
  }

  function fxGeographyUnlock(c, t) {
    var notes = [440, 554.37, 659.25, 880, 1108.73];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.078;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'sine', f: notes[i], dur: last ? 0.5 : 0.35, vol: 0.015, attack: 0.02, space: 0.2 });
      tone(c, at, { type: 'triangle', f: notes[i] * 2, dur: 0.14, vol: 0.003, attack: 0.015, space: 0.1 });
    }
    tone(c, t + 0.32, { type: 'sine', f: 1760, dur: 0.4, vol: 0.004, attack: 0.03, space: 0.18 });
  }

  function fxGeographyRestore(c, t) {
    var notes = [587.33, 739.99, 880, 1174.66, 1479.98];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.07;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'sine', f: notes[i], dur: last ? 0.55 : 0.34, vol: 0.015, attack: 0.025, space: 0.22 });
      tone(c, at, { type: 'triangle', f: notes[i], dur: 0.12, vol: 0.004, attack: 0.01, space: 0.08 });
    }
    tone(c, t + 0.26, { type: 'sine', f: 1760, dur: 0.38, vol: 0.005, attack: 0.03, space: 0.2 });
    noise(c, t + 0.18, { type: 'bandpass', f0: 1200, f1: 2800, dur: 0.35, q: 1.1, vol: 0.0035, attack: 0.08, space: 0.15 });
  }

  function fxGeographyExplore(c, t) {
    var notes = [329.63, 440, 659.25];
    for (var i = 0; i < notes.length; i++) {
      tone(c, t + i * 0.05, { type: 'sine', f: notes[i], dur: i === 2 ? 0.38 : 0.26, vol: 0.013, attack: 0.03, space: 0.18 });
    }
  }

  function fxGeographyReset(c, t) {
    var notes = [440, 329.63, 246.94];
    for (var i = 0; i < notes.length; i++) {
      tone(c, t + i * 0.075, { type: 'sine', f: notes[i], dur: 0.3, vol: 0.014, attack: 0.025, space: 0.12 });
    }
  }

  function fxGeographyComplete(c, t) {
    var notes = [261.63, 329.63, 392, 523.25, 659.25, 783.99];
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.09;
      var last = i === notes.length - 1;
      tone(c, at, { type: 'sine', f: notes[i], dur: last ? 0.9 : 0.55, vol: 0.014, attack: 0.05, space: 0.24 });
      tone(c, at, { type: 'triangle', f: notes[i] * 2, dur: last ? 0.4 : 0.24, vol: 0.003, attack: 0.03, space: 0.1 });
    }
    tone(c, t + 0.6, { type: 'sine', f: 1046.5, dur: 0.65, vol: 0.006, attack: 0.08, space: 0.22 });
    tone(c, t + 0.68, { type: 'sine', f: 1567.98, dur: 0.55, vol: 0.004, attack: 0.08, space: 0.2 });
  }

  /* ---------------------------------------------------------------------- *
   *  调度、防抖与防连点
   * ---------------------------------------------------------------------- */

  /**
   * 所有 play* 的统一入口：已静音时直接返回；任何合成异常都被吞掉。
   * 同一音效在 minGap 毫秒内重复触发会被忽略，避免连点叠成噪声。
   */
  function run(name, fx, minGap) {
    if (!enabled) return false;
    var c = unlock();
    if (!c) return false;
    try {
      var stamp = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
      if (minGap && lastAt[name] && stamp - lastAt[name] < minGap) return false;
      lastAt[name] = stamp;
      fx(c, c.currentTime + 0.012);
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------------------------------------------------------------- *
   *  界面：开启音效 / 静音按钮
   * ---------------------------------------------------------------------- */

  function styleOnce() {
    if (!doc || doc.getElementById('re2027-audio-style')) return;
    var style = doc.createElement('style');
    style.id = 're2027-audio-style';
    style.textContent = [
      '#sound.re2027-audio-toggle{display:inline-flex!important;align-items:center;justify-content:center;gap:6px;width:auto!important;height:42px;min-width:42px;padding:0 13px!important;border-radius:999px!important;white-space:nowrap;font-size:12.5px!important;line-height:1!important;box-sizing:border-box;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;}',
      '#sound.re2027-audio-toggle svg{width:18px;height:18px;flex:none;display:block;}',
      '#sound.re2027-audio-toggle .re2027-audio-label{display:inline-block;font-weight:600;letter-spacing:.02em;pointer-events:none;}',
      '#sound.re2027-audio-toggle:focus-visible{outline:2px solid currentColor;outline-offset:3px;}',
      '@media(max-width:760px){#sound.re2027-audio-toggle{height:38px;min-width:38px;padding:0 11px!important;gap:5px;font-size:11.5px!important;}}'
    ].join('\n');
    (doc.head || doc.documentElement).appendChild(style);
  }

  function syncUI() {
    if (!doc) return;
    var buttons = doc.querySelectorAll('#sound, [data-re-audio-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var label = btn.querySelector('.re2027-audio-label');
      if (label) label.textContent = enabled ? '静音' : '开启音效';
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      btn.setAttribute('aria-label', enabled ? '关闭音效' : '开启音效');
      btn.title = enabled ? '关闭音效' : '开启音效';
      btn.classList.toggle('is-audio-on', enabled);
      var use = btn.querySelector('use');
      if (use) {
        var icon = enabled ? (btn.getAttribute('data-audio-icon-on') || '#on') : (btn.getAttribute('data-audio-icon-off') || '#off');
        use.setAttribute('href', icon);
        try { use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', icon); } catch (e) {}
      }
    }
  }

  function enhanceButton(btn) {
    if (!btn || btn.getAttribute('data-re-audio-bound') === '1') return;
    btn.setAttribute('data-re-audio-bound', '1');
    btn.classList.add('re2027-audio-toggle');
    if (!btn.querySelector('.re2027-audio-label')) {
      var label = doc.createElement('span');
      label.className = 're2027-audio-label';
      label.textContent = enabled ? '静音' : '开启音效';
      label.setAttribute('aria-hidden', 'true');
      btn.appendChild(label);
    }
    btn.addEventListener('click', function (event) {
      if (event && event.preventDefault) event.preventDefault();
      toggleMute();
    });
    syncUI();
  }

  function initAudio() {
    try {
      styleOnce();
      if (!doc) return api;
      var buttons = doc.querySelectorAll('#sound, [data-re-audio-toggle]');
      for (var i = 0; i < buttons.length; i++) enhanceButton(buttons[i]);
      armFirstGestureUnlock();
      syncUI();
    } catch (e) {}
    return api;
  }

  function fadeMaster(to, seconds) {
    if (!ctx || !master) return;
    try {
      var t = ctx.currentTime;
      var g = master.gain;
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(t);
      if (typeof g.setValueAtTime === 'function') g.setValueAtTime(g.value, t);
      if (typeof g.linearRampToValueAtTime === 'function') g.linearRampToValueAtTime(to, t + seconds);
      else g.value = to;
    } catch (e) {
      try { master.gain.value = to; } catch (e2) {}
    }
  }

  /**
   * 切换静音。返回切换后的 enabled 状态。
   * 关闭时先做很短的淡出，再让 AudioContext 休眠；重新开启会立刻 resume。
   */
  function toggleMute() {
    if (enabled) {
      enabled = false;
      fadeMaster(MIN_GAIN, 0.045);
      if (suspendTimer) { try { clearTimeout(suspendTimer); } catch (e) {} }
      suspendTimer = setTimeout(function () {
        if (!enabled && ctx && ctx.state === 'running') {
          try {
            var p = ctx.suspend();
            if (p && typeof p.catch === 'function') p.catch(function () {});
          } catch (e) {}
        }
      }, 420);
      syncUI();
      return false;
    }

    enabled = true;
    if (suspendTimer) { try { clearTimeout(suspendTimer); } catch (e) {} suspendTimer = 0; }
    var c = unlock();
    if (c) {
      fadeMaster(MASTER_LEVEL, 0.05);
      /* 开启后的确认短音；此刻已在用户手势调用栈内。 */
      run('enable', fxClick, 0);
    }
    syncUI();
    return true;
  }

  /* ---------------------------------------------------------------------- *
   *  公开 API：window.RE2027Audio
   * ---------------------------------------------------------------------- */

  var api = {
    initAudio: initAudio,
    toggleMute: toggleMute,

    /* 系统 */
    playSystemClick: function () { return run('systemClick', fxClick, 28); },
    playSystemSuccess: function () { return run('systemSuccess', fxSuccess, 120); },
    playSystemFail: function () { return run('systemFail', fxFail, 120); },
    playSystemWarning: function () { return run('systemWarning', fxWarning, 150); },
    playSystemUnlock: function () { return run('systemUnlock', fxUnlock, 180); },
    playSystemOffline: function () { return run('systemOffline', fxOffline, 200); },

    /* 物理 · 青蓝色电子音 */
    playPhysicsLaunch: function () { return run('physicsLaunch', fxPhysicsLaunch, 80); },
    playPhysicsImpact: function () { return run('physicsImpact', fxPhysicsImpact, 80); },
    playPhysicsAdjust: function () { return run('physicsAdjust', fxPhysicsAdjust, 45); },
    playPhysicsScan: function () { return run('physicsScan', fxPhysicsScan, 250); },
    playPhysicsReveal: function () { return run('physicsReveal', fxPhysicsReveal, 100); },
    playPhysicsSuccess: function () { return run('physicsSuccess', fxSuccess, 120); },
    playPhysicsFail: function () { return run('physicsFail', fxFail, 120); },
    playPhysicsWarning: function () { return run('physicsWarning', fxWarning, 150); },
    playPhysicsGoal: function () { return run('physicsGoal', fxPhysicsGoal, 100); },
    playPhysicsComplete: function () { return run('physicsComplete', fxPhysicsComplete, 350); },
    playPhysicsReset: function () { return run('physicsReset', fxPhysicsReset, 120); },
    playPhysicsOpen: function () { return run('physicsOpen', fxPhysicsOpen, 80); },

    /* 化学 · 清脆的连接与收录音 */
    playChemistryConnect: function () { return run('chemistryConnect', fxChemistryConnect, 30); },
    playChemistryDuplicate: function () { return run('chemistryDuplicate', fxChemistryDuplicate, 140); },
    playChemistryCollect: function () { return run('chemistryCollect', fxChemistryCollect, 100); },
    playChemistryComplete: function () { return run('chemistryComplete', fxChemistryComplete, 350); },
    playChemistryUndo: function () { return run('chemistryUndo', fxChemistryUndo, 40); },
    playChemistryReset: function () { return run('chemistryReset', fxChemistryReset, 120); },
    playChemistryRotate: function () { return run('chemistryRotate', fxChemistryRotate, 180); },

    /* 地理 · 柔和的空间反馈音 */
    playGeographyInit: function () { return run('geographyInit', fxGeographyInit, 200); },
    playGeographyRotate: function () { return run('geographyRotate', fxGeographyRotate, 200); },
    playGeographySelect: function () { return run('geographySelect', fxGeographySelect, 40); },
    playGeographyCorrect: function () { return run('geographyCorrect', fxGeographyCorrect, 150); },
    playGeographyWrong: function () { return run('geographyWrong', fxGeographyWrong, 150); },
    playGeographyUnlock: function () { return run('geographyUnlock', fxGeographyUnlock, 220); },
    playGeographyRestore: function () { return run('geographyRestore', fxGeographyRestore, 220); },
    playGeographyExplore: function () { return run('geographyExplore', fxGeographyExplore, 120); },
    playGeographyReset: function () { return run('geographyReset', fxGeographyReset, 120); },
    playGeographyComplete: function () { return run('geographyComplete', fxGeographyComplete, 400); },

    /** 只读调试信息：不触发任何音频。 */
    getState: function () {
      return {
        enabled: enabled,
        context: ctx ? ctx.state : 'not-created',
        reducedMotion: reduceMotion
      };
    }
  };

  global.RE2027Audio = api;

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { initAudio(); });
    else initAudio();
  }
})(window);
