/* ============================================================================
 * Sound Creation v6 — 2x2 Cognitive Matrix Bus-Isolated Assembler ('v6-quadrant')
 * Pure JS (Zero external deps, file:// & Node.js compatible)
 *
 * Strict Quadrant Bus Isolation (Zero Cross-Quadrant Contamination):
 *   - Q1 Impact Bus (armor_ricochet, thin_plate, mech_landing)
 *       -> Q1 Tight Impact Reverb (tau~0.32s, peak 0.38, wet 0.20) + Q1 Light Glue Comp
 *   - Q1 UI Bus (ui_lockon)
 *       -> Strictly DRY (zero external reverb, zero compressor coloring)
 *   - Q2 Ambient BGM Bus (bgm_hangar: 4 stems w/ pre-integrated circular 4x4 Hadamard FDN)
 *       -> Strictly UNCOMPRESSED (bypasses Q1 comp & Q1 reverb)
 *   - Q3 Instrument Bus (guitar_riff, heavy_anvil)
 *       -> Studio / Workshop space preserved (bypasses Q1 impact reverb & Q2 ambient reverb)
 *   - Q4 Distant Non-real Bus (distant_battle)
 *       -> Strictly UNCOMPRESSED objective perspective (bypasses Q1 comp & Q1 reverb)
 *   -> Final Master: 20Hz DC HPF -> PreScale(0.25) -> C1 Soft-Knee WaveShaper (0.84..0.95) -> masterFade -> destinationNode
 * ============================================================================ */
(function (root) {
  'use strict';

  var ENGINE_ID = 'v6-quadrant';

  function softKneeC1(x, thresh, ceil) {
    var ax = Math.abs(x);
    if (ax <= thresh) return x;
    var span = ceil - thresh;
    var y = thresh + span * Math.tanh((ax - thresh) / span);
    return x < 0 ? -y : y;
  }

  function createRng(seed) {
    var s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildMasterSoftKneeCurve() {
    var N = 8193;
    var curve = new Float32Array(N);
    for (var i = 0; i < N; i++) {
      var x = (-1.0 + (2.0 * i) / (N - 1)) * 4.0;
      curve[i] = softKneeC1(x, 0.84, 0.95);
    }
    return curve;
  }

  var MASTER_SOFT_KNEE_CURVE = buildMasterSoftKneeCurve();

  // Per-sample-rate pure-DSP PCM cache (zero redundant rendering across instances)
  var pcmCacheBySr = Object.create(null);

  function getModules() {
    var mods = root.__AC_V6_MODULES__ || {};
    if (!mods.q1 || !mods.q2 || !mods.q3 || !mods.q4) {
      throw new Error('v6-quadrant requires __AC_V6_MODULES__ { q1, q2, q3, q4 } to be loaded first.');
    }
    return mods;
  }

  function getSrCache(sr) {
    var key = String(Math.round(sr || 48000));
    if (!pcmCacheBySr[key]) {
      pcmCacheBySr[key] = {
        sfx: Object.create(null),
        q1Ir: null,
        q2Bgm: null
      };
    }
    return pcmCacheBySr[key];
  }

  function getSfxVariantsPcm(id, sr) {
    var c = getSrCache(sr);
    if (!c.sfx[id]) {
      var mods = getModules();
      if (id === 'armor_ricochet') {
        c.sfx[id] = [mods.q1.renderArmorRicochet(sr, 0), mods.q1.renderArmorRicochet(sr, 1)];
      } else if (id === 'thin_plate') {
        c.sfx[id] = [mods.q1.renderThinPlate(sr, 0), mods.q1.renderThinPlate(sr, 1)];
      } else if (id === 'ui_lockon') {
        c.sfx[id] = [mods.q1.renderUiLockon(sr)];
      } else if (id === 'mech_landing') {
        c.sfx[id] = [mods.q1.renderMechLanding(sr)];
      } else if (id === 'guitar_riff') {
        c.sfx[id] = [mods.q3.renderGuitarRiff(sr)];
      } else if (id === 'heavy_anvil') {
        c.sfx[id] = [mods.q3.renderHeavyAnvil(sr)];
      } else if (id === 'distant_battle') {
        c.sfx[id] = [mods.q4.renderDistantBattle(sr, 0), mods.q4.renderDistantBattle(sr, 1)];
      } else {
        return null;
      }
    }
    return c.sfx[id];
  }

  function getQ1TightIrPcm(sr) {
    var c = getSrCache(sr);
    if (!c.q1Ir) {
      c.q1Ir = getModules().q1.renderTightImpactIR(sr);
    }
    return c.q1Ir;
  }

  function getQ2BgmPcm(sr) {
    var c = getSrCache(sr);
    if (!c.q2Bgm) {
      c.q2Bgm = getModules().q2.renderBgmStems(sr);
    }
    return c.q2Bgm;
  }

  function pcmToAudioBuffer(audioCtx, pcm) {
    var buf = audioCtx.createBuffer(2, pcm.L.length, pcm.sampleRate);
    buf.getChannelData(0).set(pcm.L);
    buf.getChannelData(1).set(pcm.R);
    return buf;
  }

  // Routing profiles enforce strict quadrant isolation
  var SFX_ROUTING = {
    armor_ricochet: { quadrant: 'Q1', bus: 'q1Impact', revSend: 0.20, maxPerId: 4, rateVar: 0.016, gainVar: 0.05 },
    thin_plate:     { quadrant: 'Q1', bus: 'q1Impact', revSend: 0.16, maxPerId: 4, rateVar: 0.020, gainVar: 0.05 },
    mech_landing:   { quadrant: 'Q1', bus: 'q1Impact', revSend: 0.22, maxPerId: 2, rateVar: 0.014, gainVar: 0.04 },
    ui_lockon:      { quadrant: 'Q1', bus: 'q1Ui',     revSend: 0.00, maxPerId: 4, rateVar: 0.008, gainVar: 0.03 },
    guitar_riff:    { quadrant: 'Q3', bus: 'q3Inst',   revSend: 0.00, maxPerId: 1, rateVar: 0.000, gainVar: 0.00 },
    heavy_anvil:    { quadrant: 'Q3', bus: 'q3Inst',   revSend: 0.00, maxPerId: 3, rateVar: 0.010, gainVar: 0.04 },
    distant_battle: { quadrant: 'Q4', bus: 'q4Dist',   revSend: 0.00, maxPerId: 2, rateVar: 0.000, gainVar: 0.00 }
  };

  function createEngine(audioCtx, destinationNode) {
    var mods = getModules();
    var hasWebAudio = !!(audioCtx && typeof audioCtx.createGain === 'function' && destinationNode);
    var defaultSr = (audioCtx && audioCtx.sampleRate) ? audioCtx.sampleRate : 48000;
    var isOffline = hasWebAudio && typeof OfflineAudioContext !== 'undefined' && (audioCtx instanceof OfflineAudioContext);

    var audioBufCache = Object.create(null);

    function getSfxAudioBuffers(id) {
      var key = 'sfx:' + id + '@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        var list = getSfxVariantsPcm(id, audioCtx.sampleRate);
        if (!list) return null;
        audioBufCache[key] = list.map(function (pcm) {
          return pcmToAudioBuffer(audioCtx, pcm);
        });
      }
      return audioBufCache[key];
    }

    function getQ1IrAudioBuffer() {
      var key = 'q1ir@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        audioBufCache[key] = pcmToAudioBuffer(audioCtx, getQ1TightIrPcm(audioCtx.sampleRate));
      }
      return audioBufCache[key];
    }

    function getQ2BgmAudioBuffers() {
      var key = 'q2bgm@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        var bgmData = getQ2BgmPcm(audioCtx.sampleRate);
        var map = Object.create(null);
        var defs = mods.q2.partDefs;
        for (var i = 0; i < defs.length; i++) {
          var pid = defs[i].id;
          map[pid] = pcmToAudioBuffer(audioCtx, bgmData.stems[pid]);
        }
        audioBufCache[key] = map;
      }
      return audioBufCache[key];
    }

    // Build cleanly isolated quadrant buses -> transparent C1 master safety -> masterFade -> destinationNode
    function buildMasterGraph() {
      if (!hasWebAudio) return null;
      var now = audioCtx.currentTime;

      var masterFade = audioCtx.createGain();
      masterFade.gain.setValueAtTime(1.0, now);
      // STRICT: connect ONLY to destinationNode (never audioCtx.destination)
      masterFade.connect(destinationNode);

      var preScale = audioCtx.createGain();
      preScale.gain.setValueAtTime(0.25, now);
      var masterSafety = audioCtx.createWaveShaper();
      masterSafety.curve = MASTER_SOFT_KNEE_CURVE;
      masterSafety.oversample = '2x';
      preScale.connect(masterSafety);
      masterSafety.connect(masterFade);

      var dcFilter = audioCtx.createBiquadFilter();
      dcFilter.type = 'highpass';
      dcFilter.frequency.setValueAtTime(20, now);
      dcFilter.Q.setValueAtTime(0.7071, now);
      dcFilter.connect(preScale);

      var masterMix = audioCtx.createGain();
      masterMix.gain.setValueAtTime(1.0, now);
      masterMix.connect(dcFilter);

      // --- Q1 Impact Bus: punchy combat SE + dedicated TIGHT industrial IR (tau ~0.32s) ---
      var q1ImpactBus = audioCtx.createGain();
      q1ImpactBus.gain.setValueAtTime(0.95, now);
      var q1Comp = audioCtx.createDynamicsCompressor();
      q1Comp.threshold.setValueAtTime(-6.0, now);
      q1Comp.knee.setValueAtTime(6.0, now);
      q1Comp.ratio.setValueAtTime(6.0, now);
      q1Comp.attack.setValueAtTime(0.002, now);
      q1Comp.release.setValueAtTime(0.11, now);
      q1ImpactBus.connect(q1Comp);
      q1Comp.connect(masterMix);

      var q1RevSend = audioCtx.createGain();
      q1RevSend.gain.setValueAtTime(1.0, now);
      var q1Convolver = audioCtx.createConvolver();
      q1Convolver.normalize = false;
      q1Convolver.buffer = getQ1IrAudioBuffer();
      var q1RevReturn = audioCtx.createGain();
      q1RevReturn.gain.setValueAtTime(0.22, now);
      q1RevSend.connect(q1Convolver);
      q1Convolver.connect(q1RevReturn);
      q1RevReturn.connect(q1Comp);

      // --- Q1 UI Bus: strictly DRY, uncompressed ---
      var q1UiBus = audioCtx.createGain();
      q1UiBus.gain.setValueAtTime(0.96, now);
      q1UiBus.connect(masterMix);

      // --- Q2 Ambient BGM Bus: strictly UNCOMPRESSED, circular FDN pre-integrated per stem ---
      var q2BgmBus = audioCtx.createGain();
      q2BgmBus.gain.setValueAtTime(1.0, now);
      q2BgmBus.connect(masterMix);

      // --- Q3 Crafted Instrument Bus: studio cab / workshop space preserved directly ---
      var q3InstBus = audioCtx.createGain();
      q3InstBus.gain.setValueAtTime(0.96, now);
      q3InstBus.connect(masterMix);

      // --- Q4 Distant Non-real Bus: strictly UNCOMPRESSED objective perspective ---
      var q4DistBus = audioCtx.createGain();
      q4DistBus.gain.setValueAtTime(1.0, now);
      q4DistBus.connect(masterMix);

      return {
        masterFade: masterFade,
        masterSafety: masterSafety,
        dcFilter: dcFilter,
        masterMix: masterMix,
        q1ImpactBus: q1ImpactBus,
        q1Comp: q1Comp,
        q1RevSend: q1RevSend,
        q1Convolver: q1Convolver,
        q1RevReturn: q1RevReturn,
        q1UiBus: q1UiBus,
        q2BgmBus: q2BgmBus,
        q3InstBus: q3InstBus,
        q4DistBus: q4DistBus
      };
    }

    var graph = buildMasterGraph();

    // BGM state (Q2)
    var bgmPartDefs = mods.q2.partDefs.map(function (d) {
      return { id: d.id, label: d.label, enabled: true };
    });
    var bgmPartMap = Object.create(null);
    for (var i = 0; i < bgmPartDefs.length; i++) {
      bgmPartMap[bgmPartDefs[i].id] = bgmPartDefs[i];
    }

    var bgmRunning = false;
    var bgmActive = null; // { fadeGain, parts: { id: { src, gain } } }
    var activeVoices = [];
    var variantCursor = Object.create(null);
    var triggerCount = 0;
    var MAX_TOTAL_VOICES = 10;

    function pruneVoices(now) {
      for (var k = activeVoices.length - 1; k >= 0; k--) {
        if (activeVoices[k].endTime <= now) activeVoices.splice(k, 1);
      }
    }

    function stealVoice(v, now) {
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0.0, now + 0.015);
        v.src.stop(now + 0.018);
      } catch (e) {}
    }

    function trigger(id) {
      if (!hasWebAudio || !SFX_ROUTING[id]) return;
      if (!graph) graph = buildMasterGraph();
      if (!isOffline && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try { audioCtx.resume(); } catch (e) {}
      }

      var prof = SFX_ROUTING[id];
      var bufs = getSfxAudioBuffers(id);
      if (!bufs || !bufs.length) return;

      var now = audioCtx.currentTime;
      pruneVoices(now);

      var same = [];
      for (var si = 0; si < activeVoices.length; si++) {
        if (activeVoices[si].id === id) same.push(activeVoices[si]);
      }
      while (same.length >= prof.maxPerId) {
        var oldS = same.shift();
        stealVoice(oldS, now);
        var idxS = activeVoices.indexOf(oldS);
        if (idxS >= 0) activeVoices.splice(idxS, 1);
      }
      while (activeVoices.length >= MAX_TOTAL_VOICES) {
        stealVoice(activeVoices.shift(), now);
      }

      var cur = variantCursor[id] || 0;
      variantCursor[id] = (cur + 1) % bufs.length;
      var buf = bufs[cur];

      var src = audioCtx.createBufferSource();
      src.buffer = buf;

      var tIdx = triggerCount++;
      var rate = 1.0;
      var gain = 1.0;
      if (!isOffline && tIdx > 0 && (prof.rateVar > 0 || prof.gainVar > 0)) {
        var r = createRng(99173 + tIdx * 7919 + id.length * 131);
        if (prof.rateVar > 0) rate = 1.0 + (r() * 2 - 1) * prof.rateVar;
        if (prof.gainVar > 0) gain = 1.0 + (r() * 2 - 1) * prof.gainVar;
      }
      src.playbackRate.setValueAtTime(rate, now);

      var vGain = audioCtx.createGain();
      vGain.gain.setValueAtTime(gain, now);
      src.connect(vGain);

      if (prof.bus === 'q1Impact') {
        vGain.connect(graph.q1ImpactBus);
        if (prof.revSend > 0) {
          var send = audioCtx.createGain();
          send.gain.setValueAtTime(prof.revSend, now);
          vGain.connect(send);
          send.connect(graph.q1RevSend);
        }
      } else if (prof.bus === 'q1Ui') {
        vGain.connect(graph.q1UiBus);
      } else if (prof.bus === 'q3Inst') {
        vGain.connect(graph.q3InstBus);
      } else if (prof.bus === 'q4Dist') {
        vGain.connect(graph.q4DistBus);
      }

      src.start(now);
      var entry = { id: id, src: src, gain: vGain, endTime: now + buf.duration / rate + 0.05 };
      activeVoices.push(entry);
      src.onended = function () {
        var ix = activeVoices.indexOf(entry);
        if (ix >= 0) activeVoices.splice(ix, 1);
      };
    }

    function stopBgmNodes(now, fadeSec) {
      if (!bgmActive) return;
      var active = bgmActive;
      bgmActive = null;
      bgmRunning = false;
      try {
        var fg = active.fadeGain.gain;
        fg.cancelScheduledValues(now);
        fg.setValueAtTime(fg.value, now);
        fg.linearRampToValueAtTime(0.0, now + fadeSec);
        var stopAt = now + fadeSec + 0.005;
        for (var pid in active.parts) {
          if (Object.prototype.hasOwnProperty.call(active.parts, pid)) {
            try { active.parts[pid].src.stop(stopAt); } catch (e) {}
          }
        }
      } catch (e) {}
    }

    function setBgm(enabled) {
      var want = !!enabled;
      if (!hasWebAudio) {
        bgmRunning = want;
        return;
      }
      if (!graph) graph = buildMasterGraph();
      var now = audioCtx.currentTime;
      if (!want) {
        stopBgmNodes(now, 0.025);
        return;
      }
      if (bgmRunning && bgmActive) return;
      if (!isOffline && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try { audioCtx.resume(); } catch (e) {}
      }

      var bufs = getQ2BgmAudioBuffers();
      var fadeGain = audioCtx.createGain();
      if (isOffline) {
        fadeGain.gain.setValueAtTime(1.0, now);
      } else {
        fadeGain.gain.setValueAtTime(0.0, now);
        fadeGain.gain.linearRampToValueAtTime(1.0, now + 0.040);
      }
      fadeGain.connect(graph.q2BgmBus);

      var parts = Object.create(null);
      for (var j = 0; j < bgmPartDefs.length; j++) {
        var p = bgmPartDefs[j];
        var src = audioCtx.createBufferSource();
        src.buffer = bufs[p.id];
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = mods.q2.loopSec;

        var g = audioCtx.createGain();
        g.gain.setValueAtTime(p.enabled ? 1.0 : 0.0, now);
        src.connect(g);
        g.connect(fadeGain);
        src.start(now);
        parts[p.id] = { src: src, gain: g };
      }

      bgmActive = { fadeGain: fadeGain, parts: parts };
      bgmRunning = true;
    }

    function getBgmParts() {
      return bgmPartDefs.map(function (p) {
        return { id: p.id, label: p.label, enabled: p.enabled };
      });
    }

    function setBgmPartEnabled(partId, enabled) {
      var p = bgmPartMap[partId];
      if (!p) return;
      p.enabled = !!enabled;
      if (hasWebAudio && bgmActive && bgmActive.parts[partId]) {
        var now = audioCtx.currentTime;
        var g = bgmActive.parts[partId].gain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(p.enabled ? 1.0 : 0.0, now + 0.035);
      }
    }

    function stopAll() {
      if (!hasWebAudio) {
        bgmRunning = false;
        return;
      }
      var now = audioCtx.currentTime;
      var fadeSec = 0.018;
      var oldGraph = graph;

      if (oldGraph) {
        try {
          var mf = oldGraph.masterFade.gain;
          mf.cancelScheduledValues(now);
          mf.setValueAtTime(mf.value, now);
          mf.linearRampToValueAtTime(0.0, now + fadeSec);
        } catch (e) {}
      }

      var stopAt = now + fadeSec + 0.003;
      for (var k = 0; k < activeVoices.length; k++) {
        try { activeVoices[k].src.stop(stopAt); } catch (e) {}
      }
      activeVoices.length = 0;

      if (bgmActive) {
        for (var pid in bgmActive.parts) {
          if (Object.prototype.hasOwnProperty.call(bgmActive.parts, pid)) {
            try { bgmActive.parts[pid].src.stop(stopAt); } catch (e) {}
          }
        }
        bgmActive = null;
      }
      bgmRunning = false;

      if (oldGraph && !isOffline && typeof setTimeout === 'function') {
        setTimeout(function () {
          try { oldGraph.masterFade.disconnect(); } catch (e) {}
          try { oldGraph.q1Convolver.disconnect(); } catch (e) {}
          try { oldGraph.dcFilter.disconnect(); } catch (e) {}
        }, 50);
      }

      graph = buildMasterGraph();
    }

    function renderBgmMix(customSr) {
      var sr = customSr || defaultSr;
      var bgmData = getQ2BgmPcm(sr);
      var n = Math.round(bgmData.loopSec * sr);
      var L = new Float32Array(n);
      var R = new Float32Array(n);
      for (var i = 0; i < bgmPartDefs.length; i++) {
        if (!bgmPartDefs[i].enabled) continue;
        var st = bgmData.stems[bgmPartDefs[i].id];
        for (var k = 0; k < n; k++) {
          L[k] += st.L[k];
          R[k] += st.R[k];
        }
      }
      return { L: L, R: R, sampleRate: sr };
    }

    function renderMix(id, customSr) {
      var sr = customSr || defaultSr;
      if (id === 'bgm_hangar') return renderBgmMix(sr);
      var list = getSfxVariantsPcm(id, sr);
      if (!list || !list.length) return null;
      return {
        L: new Float32Array(list[0].L),
        R: new Float32Array(list[0].R),
        sampleRate: sr
      };
    }

    var notes = [
      '【Sound Creation v6 — 2×2 認知マトリクス・完全象限隔離アーキテクチャ】',
      '・Q1（非実在×誇張 / v1系・専用タイトIR＆コンプ・UI完全ドライ）: ' + (mods.q1.notes || ''),
      '・Q2（実在×非誇張 / v2系・無圧縮＆32s循環Hadamard FDN）: ' + (mods.q2.notes || ''),
      '・Q3（実在×誇張 / v4系・直列エネルギー連鎖＆スタジオ放射）: ' + (mods.q3.notes || ''),
      '・Q4（非実在×非誇張 / 新規補完・遠景空気吸収＆地形エコー）: ' + (mods.q4.notes || ''),
      '・象限分離バス: Q1の打撃音には専用タイトIR（tau≈0.32s）のみ使用し、Q2の深いFDN残響やコンプ設定が他象限へ混線しない構造を強制。'
    ].join('\n');

    return {
      trigger: trigger,
      setBgm: setBgm,
      getBgmParts: getBgmParts,
      setBgmPartEnabled: setBgmPartEnabled,
      stopAll: stopAll,
      renderMix: renderMix,
      renderBgmMix: renderBgmMix,
      meta: {
        summary: '「実在・日常 vs 非実在・非日常」×「誇張 vs 非誇張」の2×2認知マトリクスで4象限を完全隔離（プロファイル・空間バス・ダイナミクス分離）したv6統合音源。',
        notes: notes
      }
    };
  }

  root.__AC_V2_BENCH__ = root.__AC_V2_BENCH__ || {};
  root.__AC_V2_BENCH__[ENGINE_ID] = {
    create: createEngine
  };
})(typeof window !== 'undefined' ? window : globalThis);
