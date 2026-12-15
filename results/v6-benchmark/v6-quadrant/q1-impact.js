/**
 * Q1 Specialist Module: Hyper-real Impact & Modern SF UI (sound-creation-v6)
 * Pure zero-dependency JS DSP (browser file:// & Node.js compatible).
 *
 * Implements:
 *  - renderArmorRicochet(sr, variant) : 80mm heavy hardened-steel / composite armor hit + Doppler ricochet
 *  - renderThinPlate(sr, variant)     : 2mm thin steel sheet shrapnel hit (24dB/oct HPF @ 200Hz contrast)
 *  - renderUiLockon(sr)               : AC6-inspired military SF FCS target acquisition & hard lock-on
 *  - renderMechLanding(sr)            : 60t combat mech concrete touchdown + PhISEM gravel + hydraulic bleed
 *  - renderTightImpactIR(sr)          : Tight industrial 1.15s IR (ER 8-68ms, tau ~0.32s, peak 0.38)
 */
(function (root) {
  'use strict';

  var TWO_PI = 2 * Math.PI;

  // =========================================================================
  // 1. Deterministic PRNG & Noise Utilities
  // =========================================================================
  function createRng(seed) {
    var s = (seed >>> 0) || 1;
    return function next() {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randSigned(rng) {
    return rng() * 2 - 1;
  }

  function randGauss(rng) {
    // Box-Muller bounded safely
    var u1 = Math.max(1e-7, rng());
    var u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
  }

  function clamp(x, lo, hi) {
    return x < lo ? lo : (x > hi ? hi : x);
  }

  // =========================================================================
  // 2. Nonlinearity: 1st-Order ADAA tanh (Parker et al., DAFx-16)
  // =========================================================================
  function adaaTanhAntideriv(x) {
    var ax = Math.abs(x);
    return ax + Math.log(1 + Math.exp(-2 * ax)) - Math.LN2;
  }

  function createAdaaTanh() {
    var x1 = 0;
    var F1 = 0;
    var initialized = false;
    return function process(x, drive) {
      var d = drive === undefined ? 1 : drive;
      var u = x * d;
      var Fu = adaaTanhAntideriv(u);
      if (!initialized) {
        initialized = true;
        x1 = u;
        F1 = Fu;
        return Math.tanh(u);
      }
      var dx = u - x1;
      var y;
      if (Math.abs(dx) < 1e-5) {
        y = Math.tanh(0.5 * (u + x1));
      } else {
        y = (Fu - F1) / dx;
      }
      x1 = u;
      F1 = Fu;
      return y;
    };
  }

  // =========================================================================
  // 3. C1 Continuous Soft-Knee Safety Limiter (SKILL.md Step 3)
  //    y = sgn(x) * (t + (c - t) * tanh((|x| - t) / (c - t))) for |x| > t
  // =========================================================================
  function softKneeC1(x, threshold, ceiling) {
    var ax = Math.abs(x);
    if (ax <= threshold) return x;
    var span = ceiling - threshold;
    if (span <= 1e-9) return x < 0 ? -ceiling : ceiling;
    var y = threshold + span * Math.tanh((ax - threshold) / span);
    return x < 0 ? -y : y;
  }

  // =========================================================================
  // 4. RBJ Biquad Filter (Audio EQ Cookbook) & Cytomic Trapezoidal SVF
  // =========================================================================
  function createBiquad(b0, b1, b2, a1, a2) {
    var z1 = 0;
    var z2 = 0;
    return function process(x) {
      var y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      return y;
    };
  }

  function makeBiquadLPF(sr, fc, Q) {
    var f = clamp(fc, 10, sr * 0.45);
    var q = Math.max(0.1, Q || 0.70710678);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = sn / (2 * q);
    var a0 = 1 + alpha;
    return createBiquad(
      ((1 - cs) * 0.5) / a0,
      (1 - cs) / a0,
      ((1 - cs) * 0.5) / a0,
      (-2 * cs) / a0,
      (1 - alpha) / a0
    );
  }

  function makeBiquadHPF(sr, fc, Q) {
    var f = clamp(fc, 10, sr * 0.45);
    var q = Math.max(0.1, Q || 0.70710678);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = sn / (2 * q);
    var a0 = 1 + alpha;
    return createBiquad(
      ((1 + cs) * 0.5) / a0,
      (-(1 + cs)) / a0,
      ((1 + cs) * 0.5) / a0,
      (-2 * cs) / a0,
      (1 - alpha) / a0
    );
  }

  function makeBiquadBPF(sr, fc, Q) {
    var f = clamp(fc, 10, sr * 0.45);
    var q = Math.max(0.1, Q || 1.0);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = sn / (2 * q);
    var a0 = 1 + alpha;
    return createBiquad(
      alpha / a0,
      0,
      -alpha / a0,
      (-2 * cs) / a0,
      (1 - alpha) / a0
    );
  }

  function makeBiquadPeak(sr, fc, Q, gainDb) {
    var f = clamp(fc, 10, sr * 0.45);
    var q = Math.max(0.1, Q || 1.0);
    var A = Math.pow(10, gainDb / 40);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = sn / (2 * q);
    var a0 = 1 + alpha / A;
    return createBiquad(
      (1 + alpha * A) / a0,
      (-2 * cs) / a0,
      (1 - alpha * A) / a0,
      (-2 * cs) / a0,
      (1 - alpha / A) / a0
    );
  }

  function makeBiquadHighShelf(sr, fc, S, gainDb) {
    var f = clamp(fc, 10, sr * 0.45);
    var slope = Math.max(0.1, S || 0.85);
    var A = Math.pow(10, gainDb / 40);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = (sn * 0.5) * Math.sqrt((A + 1 / A) * (1 / slope - 1) + 2);
    var twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    var a0 = (A + 1) - (A - 1) * cs + twoSqrtAAlpha;
    return createBiquad(
      (A * ((A + 1) + (A - 1) * cs + twoSqrtAAlpha)) / a0,
      (-2 * A * ((A - 1) + (A + 1) * cs)) / a0,
      (A * ((A + 1) + (A - 1) * cs - twoSqrtAAlpha)) / a0,
      (2 * ((A - 1) - (A + 1) * cs)) / a0,
      ((A + 1) - (A - 1) * cs - twoSqrtAAlpha) / a0
    );
  }

  function makeBiquadAPF(sr, fc, Q) {
    var f = clamp(fc, 10, sr * 0.45);
    var q = Math.max(0.1, Q || 0.70710678);
    var w0 = TWO_PI * f / sr;
    var cs = Math.cos(w0);
    var sn = Math.sin(w0);
    var alpha = sn / (2 * q);
    var a0 = 1 + alpha;
    return createBiquad(
      (1 - alpha) / a0,
      (-2 * cs) / a0,
      (1 + alpha) / a0,
      (-2 * cs) / a0,
      (1 - alpha) / a0
    );
  }

  // Cytomic Linear Trapezoidal SVF (modulation-safe)
  function createSVF(sr) {
    var ic1eq = 0;
    var ic2eq = 0;
    var maxF = sr * 0.44;
    return {
      step: function (x, fc, Q) {
        var f = clamp(fc, 15, maxF);
        var q = Math.max(0.25, Q);
        var g = Math.tan(Math.PI * f / sr);
        var k = 1 / q;
        var a1 = 1 / (1 + g * (g + k));
        var a2 = g * a1;
        var a3 = g * a2;
        var v3 = x - ic2eq;
        var v1 = a1 * ic1eq + a2 * v3;
        var v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = 2 * v1 - ic1eq;
        ic2eq = 2 * v2 - ic2eq;
        return { lp: v2, bp: v1, hp: x - k * v1 - v2 };
      }
    };
  }

  // =========================================================================
  // 5. Stereo Utilities, Bus Compressor, DC Removal & Finalization
  // =========================================================================
  function panGains(pan) {
    var p = clamp(pan, -1, 1);
    var angle = (p + 1) * (Math.PI * 0.25);
    return [Math.cos(angle), Math.sin(angle)];
  }

  function applyDcBlocker(buf, sr, fc) {
    var r = Math.exp(-TWO_PI * (fc || 12) / sr);
    var x1 = 0;
    var y1 = 0;
    for (var i = 0; i < buf.length; i++) {
      var x = buf[i];
      var y = x - x1 + r * y1;
      x1 = x;
      y1 = y;
      buf[i] = y;
    }
  }

  function removeResidualMean(buf) {
    var sum = 0;
    var n = buf.length;
    for (var i = 0; i < n; i++) sum += buf[i];
    var mean = sum / n;
    if (Math.abs(mean) > 1e-7) {
      for (var j = 0; j < n; j++) buf[j] -= mean;
    }
  }

  function applyFadeOut(buf, sr, fadeSec) {
    var n = buf.length;
    var fadeLen = Math.min(n, Math.max(16, Math.round(sr * fadeSec)));
    var start = n - fadeLen;
    for (var i = 0; i < fadeLen; i++) {
      var w = 0.5 * (1 + Math.cos(Math.PI * i / (fadeLen - 1)));
      buf[start + i] *= w;
    }
    buf[n - 1] = 0;
  }

  // Stereo-linked feedforward soft-knee compressor (Giannoulis et al., 2012)
  function applyStereoCompressor(L, R, sr, opts) {
    var threshDb = opts.thresholdDb !== undefined ? opts.thresholdDb : -8;
    var ratio = opts.ratio !== undefined ? opts.ratio : 6;
    var kneeDb = opts.kneeDb !== undefined ? opts.kneeDb : 4;
    var attackMs = opts.attackMs !== undefined ? opts.attackMs : 2.0;
    var releaseMs = opts.releaseMs !== undefined ? opts.releaseMs : 60.0;
    var makeupDb = opts.makeupDb !== undefined ? opts.makeupDb : 0;

    var alphaA = Math.exp(-1 / Math.max(1, sr * attackMs * 0.001));
    var alphaR = Math.exp(-1 / Math.max(1, sr * releaseMs * 0.001));
    var env = 0;
    var makeup = Math.pow(10, makeupDb / 20);
    var halfKnee = kneeDb * 0.5;
    var invSlope = 1 / ratio - 1;

    for (var i = 0; i < L.length; i++) {
      var det = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (det > env) {
        env = alphaA * env + (1 - alphaA) * det;
      } else {
        env = alphaR * env + (1 - alphaR) * det;
      }
      var envDb = env > 1e-9 ? 20 * Math.log10(env) : -180;
      var grDb = 0;
      var over = envDb - threshDb;
      if (over <= -halfKnee) {
        grDb = 0;
      } else if (over >= halfKnee) {
        grDb = over * invSlope;
      } else {
        var t = over + halfKnee;
        grDb = invSlope * (t * t) / (2 * kneeDb);
      }
      var g = Math.pow(10, grDb / 20) * makeup;
      L[i] *= g;
      R[i] *= g;
    }
  }

  function finalizeStereo(L, R, sr, targetPeak, opts) {
    opts = opts || {};
    var dcFc = opts.dcFc !== undefined ? opts.dcFc : 14;
    var fadeSec = opts.fadeSec !== undefined ? opts.fadeSec : 0.025;
    var kneeRatio = opts.kneeRatio !== undefined ? opts.kneeRatio : 0.72;
    var maxCrestDb = opts.maxCrestDb !== undefined ? opts.maxCrestDb : 0; // 0 = pure peak norm + light knee

    if (dcFc > 0) {
      applyDcBlocker(L, sr, dcFc);
      applyDcBlocker(R, sr, dcFc);
    }

    // Measure peak and RMS
    var peak = 0;
    var sqSum = 0;
    for (var i = 0; i < L.length; i++) {
      var al = Math.abs(L[i]);
      var ar = Math.abs(R[i]);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
      sqSum += 0.5 * (L[i] * L[i] + R[i] * R[i]);
    }
    var rms = Math.sqrt(sqSum / Math.max(1, L.length));

    if (peak > 1e-9) {
      // Determine pre-gain: if maxCrestDb is set and the raw signal has a tall 0.5ms
      // overshoot needle, drive cleanly into the C1 soft-knee limiter so the transient
      // keeps its 0.3ms snap while the body achieves dense, muscular RMS (never a thin needle).
      var preScale = (targetPeak * 1.06) / peak;
      if (maxCrestDb > 0 && rms > 1e-9) {
        var desiredRms = targetPeak / Math.pow(10, maxCrestDb / 20);
        var rmsScale = desiredRms / rms;
        // Clamp drive to prevent over-saturation / mushing
        var maxScale = (targetPeak * 3.4) / peak;
        preScale = clamp(Math.max(preScale, rmsScale), preScale, maxScale);
      }

      var t = targetPeak * kneeRatio;
      var c = Math.min(0.975, targetPeak * 1.02);
      var postPeak = 0;
      for (var j = 0; j < L.length; j++) {
        var sl = softKneeC1(L[j] * preScale, t, c);
        var srVal = softKneeC1(R[j] * preScale, t, c);
        L[j] = sl;
        R[j] = srVal;
        var a1 = Math.abs(sl);
        var a2 = Math.abs(srVal);
        if (a1 > postPeak) postPeak = a1;
        if (a2 > postPeak) postPeak = a2;
      }
      // Trim cleanly to exact targetPeak
      if (postPeak > 1e-9) {
        var trim = targetPeak / postPeak;
        for (var k = 0; k < L.length; k++) {
          L[k] *= trim;
          R[k] *= trim;
        }
      }
    }

    removeResidualMean(L);
    removeResidualMean(R);
    applyFadeOut(L, sr, fadeSec);
    applyFadeOut(R, sr, fadeSec);

    // Final safety guarantee: zero NaN/Inf, strictly below clipping
    for (var m = 0; m < L.length; m++) {
      if (!isFinite(L[m])) L[m] = 0;
      if (!isFinite(R[m])) R[m] = 0;
      L[m] = softKneeC1(L[m], 0.92, 0.985);
      R[m] = softKneeC1(R[m], 0.92, 0.985);
    }

    return { L: L, R: R, sampleRate: sr };
  }

  // =========================================================================
  // 6. renderArmorRicochet(sr, variant)
  //    80mm heavy hardened-steel / composite mech armor AP hit + Doppler flyaway
  // =========================================================================
  function renderArmorRicochet(sr, variant) {
    sr = sr || 48000;
    var v = variant ? 1 : 0;
    var dur = 0.98;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(v === 0 ? 104729 : 224737);

    var pitchMul = v === 0 ? 1.0 : 1.042;
    var dirSign = v === 0 ? 1 : -1; // v0 flies L->R, v1 flies R->L

    // Layer 1: Sharp 0.3ms crack + oblique steel gouge -> ADAA saturation
    var crackAdaaL = createAdaaTanh();
    var crackAdaaR = createAdaaTanh();
    var crackBpfL = makeBiquadBPF(sr, 2650 * pitchMul, 0.68);
    var crackBpfR = makeBiquadBPF(sr, 2880 * pitchMul, 0.68);
    var gougeSvfL = createSVF(sr);
    var gougeSvfR = createSVF(sr);
    var crackAttackSamples = Math.max(4, Math.round(sr * 0.0003)); // 0.3ms razor attack

    // Layer 2: Heavy pitch-dropping sub/chassis punch (155 -> 58 Hz) + Terhardt 2nd/3rd -> ADAA
    var subAdaa = createAdaaTanh();
    var subPhase = 0;
    var deepPhase = 0;
    var bulk1Phase = 0;
    var bulk2Phase = 0;
    var fSubStart = (v === 0 ? 156 : 163);
    var fSubEnd = (v === 0 ? 57 : 60);
    var fDeepStart = (v === 0 ? 94 : 98);
    var fDeepEnd = (v === 0 ? 44 : 47);

    // Layer 3: Crisp stiff 80mm steel modes (540-4800 Hz, tight tau 0.03-0.17s)
    // Carefully scaled modal excitation so ADAA never mushes/flattens it!
    var baseModes = [
      { f: 545,  tau: 0.168, g: 0.25, pan: -0.18 },
      { f: 688,  tau: 0.155, g: 0.24, pan:  0.22 },
      { f: 874,  tau: 0.145, g: 0.23, pan: -0.24 },
      { f: 1125, tau: 0.132, g: 0.23, pan:  0.16 },
      { f: 1380, tau: 0.120, g: 0.22, pan: -0.15 },
      { f: 1685, tau: 0.108, g: 0.21, pan:  0.26 },
      { f: 2040, tau: 0.095, g: 0.20, pan: -0.20 },
      { f: 2420, tau: 0.082, g: 0.18, pan:  0.19 },
      { f: 2860, tau: 0.068, g: 0.16, pan: -0.22 },
      { f: 3290, tau: 0.056, g: 0.14, pan:  0.24 },
      { f: 3760, tau: 0.046, g: 0.12, pan: -0.17 },
      { f: 4220, tau: 0.038, g: 0.10, pan:  0.21 },
      { f: 4720, tau: 0.032, g: 0.085, pan: -0.12 }
    ];
    var modes = [];
    for (var mi = 0; mi < baseModes.length; mi++) {
      var bm = baseModes[mi];
      var jitter = 1 + (rng() - 0.5) * 0.035;
      var mf = Math.min(sr * 0.42, bm.f * pitchMul * jitter);
      var pg = panGains(bm.pan * dirSign);
      modes.push({
        f0: mf,
        phase: rng() * TWO_PI * 0.18,
        decayMul: Math.exp(-1 / (sr * bm.tau)),
        env: bm.g,
        gL: pg[0],
        gR: pg[1]
      });
    }
    var modalNormScale = 1 / 2.25; // clean modal input level into light ADAA (~0.65 peak, zero mush)
    var modalAdaaL = createAdaaTanh();
    var modalAdaaR = createAdaaTanh();
    var presenceDipL = makeBiquadPeak(sr, 3500, 1.35, -2.0); // Q1: preserve crisp steel, -2.0dB max
    var presenceDipR = makeBiquadPeak(sr, 3500, 1.35, -2.0);

    // Layer 4: Brief air-shear deflection graze (0.012s to 0.44s — tight, zero cartoonish whine)
    var ricoPhase1 = 0;
    var ricoPhase2 = 0;
    var ricoPhase3 = 0;
    var spinPhase = 0;
    var ricoAirSvf = createSVF(sr);
    var ricoAirLpfL = makeBiquadLPF(sr, 6800, 0.707);
    var ricoAirLpfR = makeBiquadLPF(sr, 6800, 0.707);
    var ricoAdaaL = createAdaaTanh();
    var ricoAdaaR = createAdaaTanh();
    var ricoStartF = v === 0 ? 3350 : 3520;
    var ricoEndF = v === 0 ? 1480 : 1580;

    // Layer 5: Pre-schedule spark micro-ticks (0.012s to 0.65s)
    var sparks = [];
    var numSparks = 38;
    for (var si = 0; si < numSparks; si++) {
      var u = rng();
      var tSpark = 0.012 + Math.pow(u, 1.75) * 0.64;
      var sf = clamp(3200 + rng() * 7600, 3200, sr * 0.42);
      var stau = 0.0008 + rng() * 0.0024;
      var sAmp = (0.14 + rng() * 0.22) * Math.exp(-tSpark * 2.0);
      var spPan = panGains((rng() * 1.5 - 0.75) * dirSign);
      sparks.push({
        start: Math.round(tSpark * sr),
        len: Math.round(stau * 6.5 * sr),
        f: sf,
        tau: stau,
        amp: sAmp,
        gL: spPan[0],
        gR: spPan[1],
        phase: rng() * TWO_PI
      });
    }

    var invSr = 1 / sr;
    var gougeScrapePhase = 0;

    for (var i = 0; i < n; i++) {
      var t = i * invSr;
      var atk = i < crackAttackSamples ? (i / crackAttackSamples) : 1.0;

      // --- Layer 1: Sharp 0.3ms Crack + Oblique AP Gouge ---
      var crackL = 0;
      var crackR = 0;
      if (t < 0.13) {
        var nL = randSigned(rng);
        var nR = randSigned(rng);
        var snapEnv = atk * Math.exp(-t / 0.0045);
        var bodyEnv = atk * Math.exp(-t / 0.026);
        var imp = (i < 6) ? (1.0 - i / 6) * 0.65 : 0;

        var rawL = imp + crackBpfL(nL) * (1.25 * snapEnv + 0.78 * bodyEnv);
        var rawR = imp + crackBpfR(nR) * (1.25 * snapEnv + 0.78 * bodyEnv);

        // Oblique gouge shear (AP core scraping 80mm RHA steel 0-80ms)
        var gougeFc = 1250 + 3650 * Math.exp(-t / 0.022);
        gougeScrapePhase += TWO_PI * (440 + 720 * Math.exp(-t / 0.018)) * invSr;
        var scrapeCarrier = 0.55 + 0.45 * Math.sin(gougeScrapePhase);
        var gougeEnv = atk * Math.exp(-t / 0.032);
        var gL = gougeSvfL.step(nL * scrapeCarrier, gougeFc, 2.5).bp * gougeEnv * 1.35;
        var gR = gougeSvfR.step(nR * scrapeCarrier, gougeFc * 1.03, 2.5).bp * gougeEnv * 1.35;

        crackL = crackAdaaL(rawL + gL, 2.7) * 0.64;
        crackR = crackAdaaR(rawR + gR, 2.7) * 0.64;
      }

      // --- Layer 2: Pitch-Dropping Heavy Sub / Chassis Punch + Terhardt 2nd/3rd ---
      var subOut = 0;
      if (t < 0.85) {
        var fSub = fSubEnd + (fSubStart - fSubEnd) * Math.exp(-t / 0.024);
        var fDeep = fDeepEnd + (fDeepStart - fDeepEnd) * Math.exp(-t / 0.052);
        subPhase += TWO_PI * fSub * invSr;
        deepPhase += TWO_PI * fDeep * invSr;
        bulk1Phase += TWO_PI * (215 * pitchMul) * invSr;
        bulk2Phase += TWO_PI * (332 * pitchMul) * invSr;

        var subEnv = atk * (0.76 * Math.exp(-t / 0.165) + 0.36 * Math.exp(-t / 0.32));
        var deepEnv = atk * Math.exp(-t / 0.24);
        var bulkEnv = atk * Math.exp(-t / 0.115);

        // Fundamental + strong Terhardt missing-fundamental 2nd & 3rd harmonics
        var sMain = Math.sin(subPhase)
          + 0.54 * Math.sin(2 * subPhase + 0.18)
          + 0.30 * Math.sin(3 * subPhase + 0.35);
        var sDeep = Math.sin(deepPhase) * 0.60;
        var sBulk = (Math.sin(bulk1Phase) * 0.42 + Math.sin(bulk2Phase) * 0.30) * bulkEnv;

        subOut = subAdaa(sMain * subEnv * 0.62 + sDeep * deepEnv * 0.44 + sBulk, 2.35) * 0.64;
      }

      // --- Layer 3: Crisp Stiff 80mm Steel Modes (540-4800 Hz, tight tau) ---
      var modL = 0;
      var modR = 0;
      if (t < 0.90) {
        var bend = 1 + 0.042 * Math.exp(-t / 0.009);
        for (var m = 0; m < modes.length; m++) {
          var md = modes[m];
          md.phase += TWO_PI * md.f0 * bend * invSr;
          var val = Math.sin(md.phase) * md.env * atk;
          md.env *= md.decayMul;
          modL += val * md.gL;
          modR += val * md.gR;
        }
        modL *= modalNormScale;
        modR *= modalNormScale;
        // Mild ADAA polish (drive 1.25) keeps stiff steel modes crisp and un-mushed
        modL = presenceDipL(modalAdaaL(modL, 1.25)) * 0.94;
        modR = presenceDipR(modalAdaaR(modR, 1.25)) * 0.94;
      }

      // --- Layer 4: Brief Air-Shear Deflection Graze (tight tau=0.105s, zero lingering whine) ---
      var ricoL = 0;
      var ricoR = 0;
      if (t >= 0.012 && t < 0.44) {
        var tr = t - 0.012;
        var dopplerFactor = 1 / (1 + 5.2 * tr + 6.0 * tr * tr);
        var fRico = ricoEndF + (ricoStartF - ricoEndF) * dopplerFactor;
        var spinHz = 46 + 24 * Math.exp(-tr / 0.12);
        spinPhase += TWO_PI * spinHz * invSr;
        var spinSin = Math.sin(spinPhase);
        var spinAM = 0.65 + 0.35 * spinSin;

        var fmDev = 1 + 0.022 * spinSin;
        ricoPhase1 += TWO_PI * fRico * fmDev * invSr;
        ricoPhase2 += TWO_PI * Math.min(sr * 0.43, fRico * 1.58 * fmDev) * invSr;
        ricoPhase3 += TWO_PI * Math.min(sr * 0.43, fRico * 2.41 * fmDev) * invSr;

        var ricoTone = (Math.sin(ricoPhase1)
          + 0.35 * Math.sin(ricoPhase2 + 0.4 * spinSin)
          + 0.14 * Math.sin(ricoPhase3)) * spinAM;

        var airNoise = ricoAirSvf.step(randSigned(rng), clamp(fRico * 1.12, 900, 7200), 2.1).bp;
        var rAtk = Math.min(1, tr / 0.008);
        var rDec = Math.exp(-tr / 0.105) * (1 - Math.exp(-tr / 0.005));
        // Smooth window closure near 0.44s to prevent any truncation click
        var rWin = tr > 0.36 ? Math.max(0, (0.428 - tr) / 0.068) : 1.0;
        var rSig = (ricoTone * 0.16 + airNoise * 0.62) * rAtk * rDec * rWin;

        var trajProgress = 1 - Math.exp(-tr / 0.11);
        var rPan = (-0.16 + 0.96 * trajProgress) * dirSign;
        var rpg = panGains(rPan);
        ricoL = ricoAirLpfL(ricoAdaaL(rSig * rpg[0], 1.15)) * 0.22;
        ricoR = ricoAirLpfR(ricoAdaaR(rSig * rpg[1], 1.15)) * 0.22;
      }

      L[i] = crackL + subOut + modL + ricoL;
      R[i] = crackR + subOut + modR + ricoR;
    }

    // Add Layer 5: Spark Micro-Ticks
    for (var s = 0; s < sparks.length; s++) {
      var sp = sparks[s];
      var endIdx = Math.min(n, sp.start + sp.len);
      var ph = sp.phase;
      var dPh = TWO_PI * sp.f * invSr;
      for (var k = sp.start; k < endIdx; k++) {
        var dt = (k - sp.start) * invSr;
        var sEnv = Math.exp(-dt / sp.tau);
        var sTick = (Math.sin(ph) * 0.7 + randSigned(rng) * 0.35) * sEnv * sp.amp;
        ph += dPh;
        L[k] += sTick * sp.gL;
        R[k] += sTick * sp.gR;
      }
    }

    // Punchy Q1 bus compression (2ms attack preserves 0.3ms bite) + C1 peak taming for dense -16dBFS RMS
    applyStereoCompressor(L, R, sr, {
      thresholdDb: -12.0,
      ratio: 7.5,
      kneeDb: 3.5,
      attackMs: 2.0,
      releaseMs: 85.0,
      makeupDb: 4.5
    });

    return finalizeStereo(L, R, sr, 0.85, { dcFc: 14, fadeSec: 0.03, kneeRatio: 0.68, maxCrestDb: 14.8 });
  }

  // =========================================================================
  // 7. renderThinPlate(sr, variant)
  //    2mm thin steel sheet panel hit by shrapnel (strict 24dB/oct HPF @ 200Hz)
  // =========================================================================
  function renderThinPlate(sr, variant) {
    sr = sr || 48000;
    var v = variant ? 1 : 0;
    var dur = 0.95;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(v === 0 ? 314159 : 653589);

    var pitchMul = v === 0 ? 1.0 : 1.058;
    var slapAdaaL = createAdaaTanh();
    var slapAdaaR = createAdaaTanh();
    var slapBpfL = makeBiquadBPF(sr, 3550 * pitchMul, 0.85);
    var slapBpfR = makeBiquadBPF(sr, 3800 * pitchMul, 0.85);
    var slapAttackSamples = Math.max(4, Math.round(sr * 0.00035)); // 0.35ms razor-crisp slap

    // ~22 dense inharmonic sheet modes (320-4200 Hz)
    // Strong downward von Karman tension glide (~16-18% over ~25ms)
    // Tight realistic decay tau ~0.07-0.24s (NOT 0.7s bell wash!)
    var sheetFreqs = [
      332, 448, 575, 712, 865, 1015, 1185, 1345,
      1530, 1710, 1925, 2115, 2320, 2540, 2765, 2980,
      3210, 3440, 3665, 3890, 4055, 4190
    ];
    var modes = [];
    for (var mi = 0; mi < sheetFreqs.length; mi++) {
      var normIdx = mi / (sheetFreqs.length - 1);
      var jitter = 1 + (rng() - 0.5) * 0.045;
      var mf = clamp(sheetFreqs[mi] * pitchMul * jitter, 310, Math.min(4350, sr * 0.42));
      // Tight decay tau: 0.235s at lowest modes down to 0.072s at highest modes
      var mTau = (0.235 - 0.163 * Math.pow(normIdx, 0.85)) * (0.92 + rng() * 0.16);
      var bandWeight = 0.72 + 0.48 * Math.exp(-Math.pow((mf - 2100) / 1150, 2));
      var mGain = (0.15 + rng() * 0.07) * bandWeight;
      var glideAmt = 0.162 + rng() * 0.022; // 16.2% - 18.4% downward tension glide
      var glideTau = 0.022 + rng() * 0.007; // ~25ms glide time constant
      var pan = (rng() * 1.1 - 0.55) * (v === 0 ? 1 : -1);
      var pg = panGains(pan);
      modes.push({
        f0: mf,
        phase: rng() * TWO_PI * 0.25,
        decayMul: Math.exp(-1 / (sr * mTau)),
        env: mGain,
        glideAmt: glideAmt,
        glideTau: glideTau,
        wobbleRate: 11.5 + rng() * 7.5, // subtle sheet-metal flex wobble AM
        wobbleDepth: 0.16 + rng() * 0.12,
        wobblePhase: rng() * TWO_PI,
        gL: pg[0],
        gR: pg[1]
      });
    }
    var modalScale = 1 / 2.5;

    // Loose panel / rivet edge chatter (0.006s to 0.34s)
    var chatters = [];
    var numChatters = 22;
    for (var ci = 0; ci < numChatters; ci++) {
      var u = rng();
      var tc = 0.006 + Math.pow(u, 1.50) * 0.32;
      var cf = clamp(1450 + rng() * 4400, 1400, sr * 0.42);
      var ctau = 0.0024 + rng() * 0.0055;
      var cAmp = (0.14 + rng() * 0.18) * Math.exp(-tc * 4.2);
      var cpg = panGains((rng() * 1.3 - 0.65) * (v === 0 ? 1 : -1));
      chatters.push({
        start: Math.round(tc * sr),
        len: Math.round(ctau * 7 * sr),
        f: cf,
        f2: clamp(cf * (1.41 + rng() * 0.25), 1800, sr * 0.43),
        tau: ctau,
        amp: cAmp,
        gL: cpg[0],
        gR: cpg[1]
      });
    }

    var invSr = 1 / sr;
    var sheetAdaaL = createAdaaTanh();
    var sheetAdaaR = createAdaaTanh();

    for (var i = 0; i < n; i++) {
      var t = i * invSr;
      var atk = i < slapAttackSamples ? (i / slapAttackSamples) : 1.0;

      // 1. Razor-crisp 0.35ms tinny slap
      var slapL = 0;
      var slapR = 0;
      if (t < 0.05) {
        var nL = randSigned(rng);
        var nR = randSigned(rng);
        var sFast = atk * Math.exp(-t / 0.0026);
        var sMid = atk * Math.exp(-t / 0.011);
        var imp = (i < 5) ? (1 - i / 5) * 0.55 : 0;
        slapL = slapAdaaL(imp + slapBpfL(nL) * (1.45 * sFast + 0.62 * sMid), 1.9) * 0.62;
        slapR = slapAdaaR(imp + slapBpfR(nR) * (1.45 * sFast + 0.62 * sMid), 1.9) * 0.62;
      }

      // 2. 22 dense inharmonic sheet modes with von Karman downward pitch glide & wobble AM
      var mL = 0;
      var mR = 0;
      if (t < 0.92) {
        var wobbleEnv = Math.exp(-t / 0.24);
        for (var m = 0; m < modes.length; m++) {
          var md = modes[m];
          var fInst = md.f0 * (1 + md.glideAmt * Math.exp(-t / md.glideTau));
          md.phase += TWO_PI * fInst * invSr;
          var wob = 1 - md.wobbleDepth * wobbleEnv * (0.5 - 0.5 * Math.sin(md.wobblePhase + TWO_PI * md.wobbleRate * t));
          var sVal = Math.sin(md.phase) * md.env * wob * atk;
          md.env *= md.decayMul;
          mL += sVal * md.gL;
          mR += sVal * md.gR;
        }
        mL = sheetAdaaL(mL * modalScale, 1.35) * 0.94;
        mR = sheetAdaaR(mR * modalScale, 1.35) * 0.94;
      }

      L[i] = slapL + mL;
      R[i] = slapR + mR;
    }

    // 3. Add loose panel / rivet edge chatter
    for (var c = 0; c < chatters.length; c++) {
      var ch = chatters[c];
      var endIdx = Math.min(n, ch.start + ch.len);
      var ph1 = 0;
      var ph2 = 0.7;
      var d1 = TWO_PI * ch.f * invSr;
      var d2 = TWO_PI * ch.f2 * invSr;
      for (var k = ch.start; k < endIdx; k++) {
        var dt = (k - ch.start) * invSr;
        var cEnv = Math.exp(-dt / ch.tau);
        var sig = (Math.sin(ph1) * 0.55 + Math.sin(ph2) * 0.35 + randSigned(rng) * 0.22) * cEnv * ch.amp;
        ph1 += d1;
        ph2 += d2;
        L[k] += sig * ch.gL;
        R[k] += sig * ch.gR;
      }
    }

    // 4. Strict 24 dB/oct HPF at 200 Hz (two cascaded 2nd-order Butterworth stages)
    //    plus presence +3.5 dB at 2.1 kHz
    var hpf1L = makeBiquadHPF(sr, 205, 0.5411961);
    var hpf2L = makeBiquadHPF(sr, 205, 1.3065630);
    var hpf1R = makeBiquadHPF(sr, 205, 0.5411961);
    var hpf2R = makeBiquadHPF(sr, 205, 1.3065630);
    var presL = makeBiquadPeak(sr, 2100, 1.25, 3.5);
    var presR = makeBiquadPeak(sr, 2100, 1.25, 3.5);

    for (var j = 0; j < n; j++) {
      L[j] = presL(hpf2L(hpf1L(L[j])));
      R[j] = presR(hpf2R(hpf1R(R[j])));
    }

    // Crisp bus glue so thin slap & sheet clang cohere cleanly with consistent punch
    applyStereoCompressor(L, R, sr, {
      thresholdDb: -12.0,
      ratio: 5.5,
      kneeDb: 3.0,
      attackMs: 1.8,
      releaseMs: 52.0,
      makeupDb: 3.5
    });

    // Re-apply 200Hz HPF post-compressor so zero sub-bass regenerates
    var postHpfL = makeBiquadHPF(sr, 205, 0.7071);
    var postHpfR = makeBiquadHPF(sr, 205, 0.7071);
    for (var p = 0; p < n; p++) {
      L[p] = postHpfL(L[p]);
      R[p] = postHpfR(R[p]);
    }

    // Apply C1 peak taming, then one clean linear 200Hz HPF guard so soft-knee even/odd IMD never adds <200Hz rumble
    var out = finalizeStereo(L, R, sr, 0.72, { dcFc: 0, fadeSec: 0.025, kneeRatio: 0.72, maxCrestDb: 16.5 });
    var guardHpfL = makeBiquadHPF(sr, 205, 0.7071);
    var guardHpfR = makeBiquadHPF(sr, 205, 0.7071);
    var gPeak = 0;
    for (var q = 0; q < n; q++) {
      out.L[q] = guardHpfL(out.L[q]);
      out.R[q] = guardHpfR(out.R[q]);
      var ga = Math.max(Math.abs(out.L[q]), Math.abs(out.R[q]));
      if (ga > gPeak) gPeak = ga;
    }
    if (gPeak > 1e-9) {
      var gScale = 0.72 / gPeak;
      for (var r = 0; r < n; r++) {
        out.L[r] *= gScale;
        out.R[r] *= gScale;
      }
    }
    applyFadeOut(out.L, sr, 0.025);
    applyFadeOut(out.R, sr, 0.025);
    return out;
  }

  // =========================================================================
  // 8. renderUiLockon(sr)
  //    Modern military SF (AC6-inspired) FCS target acquisition & hard lock-on
  // =========================================================================
  function renderUiLockon(sr) {
    sr = sr || 48000;
    var dur = 0.32;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(884217);
    var invSr = 1 / sr;

    // Filters for optical reticle snaps (5.5-8.2 kHz crisp click, NO 7kHz LPF choke!)
    var snapBpf1 = makeBiquadBPF(sr, 6300, 1.8);
    var snapBpf2 = makeBiquadBPF(sr, 7100, 1.9);
    var snapBpf3 = makeBiquadBPF(sr, 6800, 1.6);

    var thockAdaa = createAdaaTanh();
    var thockPhase = 0;

    // FM ratio 2.414 (1 + sqrt(2)) for cold, high-tech military SF timbre
    var FM_RATIO = 2.41421356;

    // Event timings (seconds)
    var tPip1 = 0.000;
    var tPip2 = 0.056;
    var tLock = 0.112;

    // Phases
    var p1c = 0, p1m = 0;
    var p2c = 0, p2m = 0;
    var lc1 = 0, lm1 = 0;
    var lc2 = 0, lm2 = 0;
    var sh1 = 0, sh2 = 0;

    var snapAtk1 = Math.max(4, Math.round(sr * 0.00028)); // 0.28ms
    var snapAtk2 = Math.max(4, Math.round(sr * 0.00032)); // 0.32ms

    for (var i = 0; i < n; i++) {
      var t = i * invSr;
      var outL = 0;
      var outR = 0;

      // --- Stage 1: Reticle Snap #1 + Telemetry Pip #1 (0.000s - 0.052s) ---
      if (t >= tPip1 && t < tPip1 + 0.052) {
        var dt1 = t - tPip1;
        var idx1 = i;
        var atk1 = idx1 < snapAtk1 ? (idx1 / snapAtk1) : 1.0;

        var snap1 = snapBpf1(randSigned(rng)) * atk1 * Math.exp(-dt1 / 0.0019) * 0.72;
        var f1 = 1480;
        p1c += TWO_PI * f1 * invSr;
        p1m += TWO_PI * (f1 * FM_RATIO) * invSr;
        var modIdx1 = 1.25 * Math.exp(-dt1 / 0.012) + 0.15;
        var pip1 = Math.sin(p1c + modIdx1 * Math.sin(p1m)) * atk1 * Math.exp(-dt1 / 0.0155) * 0.42;

        var g1 = panGains(-0.16);
        outL += (snap1 + pip1) * g1[0];
        outR += (snap1 + pip1) * g1[1];
      }

      // --- Stage 2: Reticle Snap #2 + Ascending Telemetry Pip #2 (0.056s - 0.110s) ---
      if (t >= tPip2 && t < tPip2 + 0.054) {
        var dt2 = t - tPip2;
        var idx2 = Math.round(dt2 * sr);
        var atk2 = idx2 < snapAtk1 ? (idx2 / snapAtk1) : 1.0;

        var snap2 = snapBpf2(randSigned(rng)) * atk2 * Math.exp(-dt2 / 0.0018) * 0.78;
        var f2 = 2217.5;
        p2c += TWO_PI * f2 * invSr;
        p2m += TWO_PI * (f2 * FM_RATIO) * invSr;
        var modIdx2 = 1.15 * Math.exp(-dt2 / 0.012) + 0.14;
        var pip2 = Math.sin(p2c + modIdx2 * Math.sin(p2m)) * atk2 * Math.exp(-dt2 / 0.0165) * 0.45;

        var g2 = panGains(0.16);
        outL += (snap2 + pip2) * g2[0];
        outR += (snap2 + pip2) * g2[1];
      }

      // --- Stage 3: Hard Lock-On Confirmation (0.112s - 0.320s) ---
      if (t >= tLock) {
        var dtL = t - tLock;
        var idxL = Math.round(dtL * sr);
        var atkL = idxL < snapAtk2 ? (idxL / snapAtk2) : 1.0;

        // 3a. Crisp 0.32ms optical hard-latch snap
        var latchSnap = snapBpf3(randSigned(rng)) * atkL * Math.exp(-dtL / 0.0022) * 0.90;
        var microImp = (idxL < 4) ? (1 - idxL / 4) * 0.24 : 0;

        // 3b. Tactile cockpit confirmation thock (270 -> 185 Hz, physical switch feel!)
        var thockOut = 0;
        if (dtL < 0.055) {
          var fThock = 185 + (270 - 185) * Math.exp(-dtL / 0.0075);
          thockPhase += TWO_PI * fThock * invSr;
          var thockEnv = atkL * Math.exp(-dtL / 0.0125);
          var thockRaw = (Math.sin(thockPhase) + 0.24 * Math.sin(2 * thockPhase + 0.2)) * thockEnv;
          thockOut = thockAdaa(thockRaw, 1.55) * 0.64;
        }

        // 3c. Cold FM lock chord (ratio 2.414) + crystalline high shimmer (29 Hz digital AM)
        var fc1 = 1108.73; // C#6
        var fc2 = 1661.22; // G#6 (stark military-SF open 5th)
        lc1 += TWO_PI * fc1 * invSr;
        lm1 += TWO_PI * (fc1 * FM_RATIO) * invSr;
        lc2 += TWO_PI * fc2 * invSr;
        lm2 += TWO_PI * (fc2 * FM_RATIO) * invSr;

        var idxChord = 1.45 * Math.exp(-dtL / 0.028) + 0.18;
        var chordEnv = atkL * (0.72 * Math.exp(-dtL / 0.052) + 0.28 * Math.exp(-dtL / 0.022));
        var v1 = Math.sin(lc1 + idxChord * Math.sin(lm1)) * chordEnv * 0.42;
        var v2 = Math.sin(lc2 + idxChord * 0.85 * Math.sin(lm2)) * chordEnv * 0.36;

        // Crystalline high shimmer (3322 Hz & 4978 Hz with 29 Hz digital AM)
        sh1 += TWO_PI * 3322.4 * invSr;
        sh2 += TWO_PI * 4978.0 * invSr;
        var shimmerAM = 0.72 + 0.28 * Math.sin(TWO_PI * 29.0 * dtL);
        var shimEnv = atkL * Math.exp(-dtL / 0.048) * shimmerAM;
        var shimmer = (Math.sin(sh1) * 0.20 + Math.sin(sh2) * 0.14) * shimEnv;

        outL += latchSnap + microImp + thockOut + v1 * 0.88 + v2 * 0.68 + shimmer * 0.80;
        outR += latchSnap + microImp + thockOut + v1 * 0.68 + v2 * 0.88 + shimmer * 0.80;
      }

      L[i] = outL;
      R[i] = outR;
    }

    // Ultra-short 11ms cockpit canopy reflection (-19 dB = 0.1122), dry-contained inside buffer
    var reflDelayL = Math.round(sr * 0.0110);
    var reflDelayR = Math.round(sr * 0.0121);
    var reflGain = Math.pow(10, -19 / 20);
    var reflBpfL = makeBiquadBPF(sr, 2600, 0.55);
    var reflBpfR = makeBiquadBPF(sr, 2850, 0.55);
    var dryL = new Float32Array(L);
    var dryR = new Float32Array(R);
    for (var r = 0; r < n; r++) {
      if (r >= reflDelayL) {
        L[r] += reflBpfL(dryR[r - reflDelayL]) * reflGain;
      }
      if (r >= reflDelayR) {
        R[r] += reflBpfR(dryL[r - reflDelayR]) * reflGain;
      }
    }

    // +2.5 dB high-shelf sheen at 4.6 kHz (NO 300Hz HPF or 7kHz LPF choke!)
    var shelfL = makeBiquadHighShelf(sr, 4600, 0.85, 2.5);
    var shelfR = makeBiquadHighShelf(sr, 4600, 0.85, 2.5);
    for (var s = 0; s < n; s++) {
      L[s] = shelfL(L[s]);
      R[s] = shelfR(R[s]);
    }

    // Gentle 32Hz DC protection (keeps full 185-270Hz tactile thock intact!)
    return finalizeStereo(L, R, sr, 0.68, { dcFc: 32, fadeSec: 0.024, kneeRatio: 0.74, maxCrestDb: 14.5 });
  }

  // =========================================================================
  // 9. renderMechLanding(sr)
  //    60t combat mech concrete touchdown: seismic sub + concrete crack +
  //    steel leg frame + delayed cowling rattle + PhISEM gravel + hydraulic hiss
  // =========================================================================
  function renderMechLanding(sr) {
    sr = sr || 48000;
    var dur = 1.85;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(601207);
    var invSr = 1 / sr;

    var atkSamples = Math.max(4, Math.round(sr * 0.0004)); // 0.4ms crisp heavy strike

    // Layer 1: Pitch-dropping seismic sub (145 -> 38 Hz) + ground wave + Terhardt -> ADAA
    var subAdaa = createAdaaTanh();
    var pSub = 0;
    var pSeis = 0;

    // Layer 2: Concrete slab impact crack & secondary fractures -> ADAA
    var crackAdaaL = createAdaaTanh();
    var crackAdaaR = createAdaaTanh();
    var concBpfL = makeBiquadBPF(sr, 1750, 0.62);
    var concBpfR = makeBiquadBPF(sr, 1950, 0.62);
    var concHiL = makeBiquadBPF(sr, 3850, 1.0);
    var concHiR = makeBiquadBPF(sr, 4150, 1.0);
    var fractures = [
      { t: 0.000, amp: 1.00, tau: 0.018, pan:  0.00 },
      { t: 0.015, amp: 0.76, tau: 0.024, pan: -0.25 },
      { t: 0.036, amp: 0.62, tau: 0.028, pan:  0.28 },
      { t: 0.070, amp: 0.48, tau: 0.032, pan: -0.18 },
      { t: 0.118, amp: 0.34, tau: 0.036, pan:  0.22 }
    ];

    // Layer 3: Heavy steel leg frame structural modes (205-2420 Hz, tightly scaled)
    var legSpec = [
      { f: 205,  tau: 0.265, g: 0.26, pan: -0.14 },
      { f: 298,  tau: 0.235, g: 0.26, pan:  0.16 },
      { f: 422,  tau: 0.205, g: 0.25, pan: -0.20 },
      { f: 575,  tau: 0.178, g: 0.24, pan:  0.22 },
      { f: 755,  tau: 0.152, g: 0.22, pan: -0.18 },
      { f: 985,  tau: 0.132, g: 0.20, pan:  0.20 },
      { f: 1260, tau: 0.112, g: 0.18, pan: -0.24 },
      { f: 1590, tau: 0.095, g: 0.16, pan:  0.25 },
      { f: 1960, tau: 0.080, g: 0.14, pan: -0.19 },
      { f: 2420, tau: 0.066, g: 0.12, pan:  0.21 }
    ];
    var legModes = [];
    for (var li = 0; li < legSpec.length; li++) {
      var ls = legSpec[li];
      var lpg = panGains(ls.pan);
      legModes.push({
        f0: ls.f,
        phase: rng() * 0.2,
        decayMul: Math.exp(-1 / (sr * ls.tau)),
        env: ls.g,
        gL: lpg[0],
        gR: lpg[1]
      });
    }
    var legScale = 1 / 2.2;
    var legAdaaL = createAdaaTanh();
    var legAdaaR = createAdaaTanh();

    // Layer 4: Delayed external armor cowling & skirt rattle (0.045s - 0.65s)
    var cowlings = [];
    var cowlTimes = [0.046, 0.072, 0.110, 0.152, 0.196, 0.248, 0.305, 0.368, 0.435, 0.510];
    for (var ci = 0; ci < cowlTimes.length; ci++) {
      var ct = cowlTimes[ci] + (rng() - 0.5) * 0.008;
      var cf1 = 560 + rng() * 1450;
      var cf2 = cf1 * (1.48 + rng() * 0.32);
      var ctau = 0.022 + rng() * 0.038;
      var cAmp = (0.34 + rng() * 0.22) * Math.exp(-(ct - 0.045) * 2.8);
      var cPan = (ci % 2 === 0 ? -1 : 1) * (0.28 + rng() * 0.40);
      var cpg = panGains(cPan);
      cowlings.push({
        start: Math.round(ct * sr),
        len: Math.round(ctau * 6.5 * sr),
        f1: cf1,
        f2: Math.min(sr * 0.42, cf2),
        tau: ctau,
        amp: cAmp,
        gL: cpg[0],
        gR: cpg[1]
      });
    }

    // Layer 5: PhISEM stochastic concrete gravel & debris scatter (0.025s - 1.28s)
    var gravelGrains = [];
    var tCursor = 0.024;
    while (tCursor < 1.28 && gravelGrains.length < 220) {
      var rate = 250 * Math.exp(-tCursor / 0.26) + 16 * Math.exp(-tCursor / 0.65);
      var dtNext = -Math.log(Math.max(1e-6, rng())) / Math.max(1, rate);
      tCursor += dtNext;
      if (tCursor >= 1.28) break;
      var gf = clamp(1350 + Math.pow(rng(), 1.3) * 5200, 1300, sr * 0.42);
      var gtau = 0.0018 + rng() * 0.0048;
      var gAmp = (0.12 + rng() * 0.20) * Math.exp(-tCursor * 1.8);
      var gpg = panGains(rng() * 1.7 - 0.85);
      gravelGrains.push({
        start: Math.round(tCursor * sr),
        len: Math.round(gtau * 6.5 * sr),
        f: gf,
        tau: gtau,
        amp: gAmp,
        gL: gpg[0],
        gR: gpg[1]
      });
    }

    // Layer 6: Pressurized hydraulic damper hiss & pneumatic bleed (0.060s - 1.65s)
    var hydSvfL1 = createSVF(sr);
    var hydSvfL2 = createSVF(sr);
    var hydSvfR1 = createSVF(sr);
    var hydSvfR2 = createSVF(sr);
    var kneeLatchSample = Math.round(0.42 * sr);

    for (var i = 0; i < n; i++) {
      var t = i * invSr;
      var atk = i < atkSamples ? (i / atkSamples) : 1.0;

      // --- Layer 1: Seismic Sub + Terhardt Harmonics ---
      var subOut = 0;
      if (t < 1.25) {
        var fSub = 38 + (148 - 38) * Math.exp(-t / 0.036);
        var fSeis = 31 + (70 - 31) * Math.exp(-t / 0.088);
        pSub += TWO_PI * fSub * invSr;
        pSeis += TWO_PI * fSeis * invSr;

        var eSub = atk * (0.72 * Math.exp(-t / 0.21) + 0.34 * Math.exp(-t / 0.44));
        var eSeis = atk * Math.exp(-t / 0.35);

        var sigSub = (Math.sin(pSub)
          + 0.56 * Math.sin(2 * pSub + 0.15)
          + 0.32 * Math.sin(3 * pSub + 0.30)) * eSub * 0.60
          + Math.sin(pSeis) * eSeis * 0.44;

        subOut = subAdaa(sigSub, 2.35) * 0.52;
      }

      // --- Layer 2: Concrete Slab Crack & Secondary Fractures ---
      var concL = 0;
      var concR = 0;
      if (t < 0.45) {
        var nL = randSigned(rng);
        var nR = randSigned(rng);
        var fEnvL = 0;
        var fEnvR = 0;
        for (var fi = 0; fi < fractures.length; fi++) {
          var fr = fractures[fi];
          if (t >= fr.t) {
            var dtf = t - fr.t;
            var e = fr.amp * Math.exp(-dtf / fr.tau);
            var fpg = panGains(fr.pan);
            fEnvL += e * fpg[0];
            fEnvR += e * fpg[1];
          }
        }
        var imp = (i < 6) ? (1 - i / 6) * 0.54 : 0;
        var cRawL = imp + (concBpfL(nL) * 1.55 + concHiL(nL) * 0.95) * fEnvL * atk;
        var cRawR = imp + (concBpfR(nR) * 1.55 + concHiR(nR) * 0.95) * fEnvR * atk;
        concL = crackAdaaL(cRawL, 2.35) * 0.86;
        concR = crackAdaaR(cRawR, 2.35) * 0.86;
      }

      // --- Layer 3: Heavy Steel Leg Frame ---
      var legL = 0;
      var legR = 0;
      if (t < 1.20) {
        var loadDip = 1 - 0.045 * (1 - Math.exp(-t / 0.035));
        for (var lm = 0; lm < legModes.length; lm++) {
          var md = legModes[lm];
          md.phase += TWO_PI * md.f0 * loadDip * invSr;
          var lv = Math.sin(md.phase) * md.env * atk;
          md.env *= md.decayMul;
          legL += lv * md.gL;
          legR += lv * md.gR;
        }
        legL = legAdaaL(legL * legScale, 1.35) * 0.98;
        legR = legAdaaR(legR * legScale, 1.35) * 0.98;
      }

      // --- Layer 6: Hydraulic Damper Hiss & Bleed (L/R slightly offset legs) ---
      var hydL = 0;
      var hydR = 0;
      if (t >= 0.055 && t < 1.75) {
        var thL = t - 0.055;
        var eHL = (1 - Math.exp(-thL / 0.038)) * Math.exp(-thL / 0.42);
        var flutterL = 0.85 + 0.15 * Math.sin(TWO_PI * 17.5 * thL);
        var fcL1 = 1500 + 2250 * Math.exp(-thL / 0.36);
        var fcL2 = 2950 + 2350 * Math.exp(-thL / 0.30);
        var hnL = randSigned(rng);
        hydL = (hydSvfL1.step(hnL, fcL1, 2.2).bp * 0.72
              + hydSvfL2.step(hnL, fcL2, 1.2).bp * 0.48) * eHL * flutterL * 0.56;
      }
      if (t >= 0.068 && t < 1.77) {
        var thR = t - 0.068;
        var eHR = (1 - Math.exp(-thR / 0.042)) * Math.exp(-thR / 0.44);
        var flutterR = 0.85 + 0.15 * Math.sin(TWO_PI * 19.2 * thR + 0.9);
        var fcR1 = 1620 + 2300 * Math.exp(-thR / 0.34);
        var fcR2 = 3150 + 2450 * Math.exp(-thR / 0.28);
        var hnR = randSigned(rng);
        hydR = (hydSvfR1.step(hnR, fcR1, 2.2).bp * 0.72
              + hydSvfR2.step(hnR, fcR2, 1.2).bp * 0.48) * eHR * flutterR * 0.56;
      }

      // Subtle knee damper rest-latch metallic click around 0.42s
      var latchClick = 0;
      if (i >= kneeLatchSample && i < kneeLatchSample + Math.round(sr * 0.015)) {
        var dtl = (i - kneeLatchSample) * invSr;
        latchClick = Math.sin(TWO_PI * 1180 * dtl) * Math.exp(-dtl / 0.0028) * 0.20;
      }

      L[i] = subOut + concL + legL + hydL + latchClick;
      R[i] = subOut + concR + legR + hydR + latchClick;
    }

    // Add Layer 4: Delayed Cowling Rattle
    for (var c = 0; c < cowlings.length; c++) {
      var cw = cowlings[c];
      var endC = Math.min(n, cw.start + cw.len);
      var ph1 = 0, ph2 = 0.5;
      var d1 = TWO_PI * cw.f1 * invSr;
      var d2 = TWO_PI * cw.f2 * invSr;
      for (var k = cw.start; k < endC; k++) {
        var dt = (k - cw.start) * invSr;
        var cEnv = Math.exp(-dt / cw.tau);
        var s = (Math.sin(ph1) * 0.6 + Math.sin(ph2) * 0.35 + randSigned(rng) * 0.20) * cEnv * cw.amp;
        ph1 += d1;
        ph2 += d2;
        L[k] += s * cw.gL;
        R[k] += s * cw.gR;
      }
    }

    // Add Layer 5: PhISEM Gravel & Concrete Debris Scatter
    for (var g = 0; g < gravelGrains.length; g++) {
      var gr = gravelGrains[g];
      var endG = Math.min(n, gr.start + gr.len);
      var gp = 0;
      var dg = TWO_PI * gr.f * invSr;
      for (var m = gr.start; m < endG; m++) {
        var dtg = (m - gr.start) * invSr;
        var gEnv = Math.exp(-dtg / gr.tau);
        var gv = (Math.sin(gp) * 0.65 + randSigned(rng) * 0.35) * gEnv * gr.amp;
        gp += dg;
        L[m] += gv * gr.gL;
        R[m] += gv * gr.gR;
      }
    }

    // Gentle 3.5 kHz presence taming (-1.8 dB) for crisp concrete/gravel without harshness
    var tameL = makeBiquadPeak(sr, 3500, 1.3, -1.8);
    var tameR = makeBiquadPeak(sr, 3500, 1.3, -1.8);
    for (var ti = 0; ti < n; ti++) {
      L[ti] = tameL(L[ti]);
      R[ti] = tameR(R[ti]);
    }

    // Punchy Q1 bus compression (2ms attack preserves heavy concrete slam) + C1 peak taming
    applyStereoCompressor(L, R, sr, {
      thresholdDb: -12.0,
      ratio: 7.0,
      kneeDb: 3.5,
      attackMs: 2.0,
      releaseMs: 90.0,
      makeupDb: 4.5
    });

    return finalizeStereo(L, R, sr, 0.85, { dcFc: 13, fadeSec: 0.035, kneeRatio: 0.68, maxCrestDb: 14.8 });
  }

  // =========================================================================
  // 10. renderTightImpactIR(sr)
  //     Tight industrial 1.15s IR (ER 8-68ms, diffuse tau ~0.32s,
  //     HPF 130 Hz / LPF 6000 Hz, peak-normalized to 0.38)
  // =========================================================================
  function renderTightImpactIR(sr) {
    sr = sr || 48000;
    var dur = 1.15;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(991733);
    var invSr = 1 / sr;

    // 1. Tight industrial early reflections (8-68 ms), decorrelated L/R
    var erTaps = [
      { tL: 0.0082, tR: 0.0091, g:  0.88 },
      { tL: 0.0126, tR: 0.0114, g: -0.76 },
      { tL: 0.0173, tR: 0.0189, g:  0.68 },
      { tL: 0.0221, tR: 0.0206, g: -0.60 },
      { tL: 0.0278, tR: 0.0294, g:  0.54 },
      { tL: 0.0335, tR: 0.0318, g: -0.48 },
      { tL: 0.0394, tR: 0.0412, g:  0.42 },
      { tL: 0.0458, tR: 0.0439, g: -0.37 },
      { tL: 0.0521, tR: 0.0545, g:  0.32 },
      { tL: 0.0592, tR: 0.0574, g: -0.27 },
      { tL: 0.0658, tR: 0.0676, g:  0.22 }
    ];

    for (var ei = 0; ei < erTaps.length; ei++) {
      var tap = erTaps[ei];
      var iL = Math.round(tap.tL * sr);
      var iR = Math.round(tap.tR * sr);
      var smear = Math.max(4, Math.round(sr * 0.0012));
      for (var k = 0; k < smear; k++) {
        var w = Math.exp(-k / (smear * 0.35)) * (k === 0 ? 1.0 : (0.35 * randSigned(rng)));
        if (iL + k < n) L[iL + k] += tap.g * w;
        if (iR + k < n) R[iR + k] += (tap.g * (ei % 2 === 0 ? 1 : -1)) * w;
      }
    }

    // 2. Fast-decaying diffuse tail (tau ~0.32s overall, air-damped highs ~0.21s)
    var tailMidL = new Float32Array(n);
    var tailMidR = new Float32Array(n);
    var tailHiL = new Float32Array(n);
    var tailHiR = new Float32Array(n);
    var tailStart = 0.018;
    var tailRamp = 0.028;

    for (var i = 0; i < n; i++) {
      var t = i * invSr;
      if (t >= tailStart) {
        var td = t - tailStart;
        var onset = td < tailRamp ? (0.5 - 0.5 * Math.cos(Math.PI * td / tailRamp)) : 1.0;
        var eMid = onset * Math.exp(-td / 0.34);
        var eHi = onset * Math.exp(-td / 0.21);
        tailMidL[i] = randGauss(rng) * eMid * 0.16;
        tailMidR[i] = randGauss(rng) * eMid * 0.16;
        tailHiL[i] = randGauss(rng) * eHi * 0.11;
        tailHiR[i] = randGauss(rng) * eHi * 0.11;
      }
    }

    // Split diffuse bands & apply light allpass diffusion so tail is smooth and grain-free
    var midLpfL = makeBiquadLPF(sr, 2600, 0.707);
    var midLpfR = makeBiquadLPF(sr, 2600, 0.707);
    var hiHpfL = makeBiquadHPF(sr, 2400, 0.707);
    var hiHpfR = makeBiquadHPF(sr, 2400, 0.707);
    var apL1 = makeBiquadAPF(sr, 920, 0.707);
    var apL2 = makeBiquadAPF(sr, 2150, 0.707);
    var apR1 = makeBiquadAPF(sr, 1080, 0.707);
    var apR2 = makeBiquadAPF(sr, 2480, 0.707);

    // Master IR band-shaping: HPF 130 Hz / LPF 6000 Hz
    var hpfL1 = makeBiquadHPF(sr, 130, 0.7071);
    var hpfL2 = makeBiquadHPF(sr, 130, 0.7071);
    var hpfR1 = makeBiquadHPF(sr, 130, 0.7071);
    var hpfR2 = makeBiquadHPF(sr, 130, 0.7071);
    var lpfL1 = makeBiquadLPF(sr, 6000, 0.7071);
    var lpfL2 = makeBiquadLPF(sr, 6000, 0.7071);
    var lpfR1 = makeBiquadLPF(sr, 6000, 0.7071);
    var lpfR2 = makeBiquadLPF(sr, 6000, 0.7071);

    for (var j = 0; j < n; j++) {
      var dL = apL2(apL1(midLpfL(tailMidL[j]) + hiHpfL(tailHiL[j])));
      var dR = apR2(apR1(midLpfR(tailMidR[j]) + hiHpfR(tailHiR[j])));
      var sumL = L[j] + dL;
      var sumR = R[j] + dR;
      L[j] = lpfL2(lpfL1(hpfL2(hpfL1(sumL))));
      R[j] = lpfR2(lpfR1(hpfR2(hpfR1(sumR))));
    }

    // Peak-normalize strictly to 0.38 (linear scaling preserves exact IR dynamics)
    removeResidualMean(L);
    removeResidualMean(R);
    applyFadeOut(L, sr, 0.045);
    applyFadeOut(R, sr, 0.045);

    var peak = 0;
    for (var p = 0; p < n; p++) {
      var a1 = Math.abs(L[p]);
      var a2 = Math.abs(R[p]);
      if (a1 > peak) peak = a1;
      if (a2 > peak) peak = a2;
    }
    if (peak > 1e-9) {
      var scale = 0.38 / peak;
      for (var q = 0; q < n; q++) {
        L[q] *= scale;
        R[q] *= scale;
      }
    }

    // Final cleanliness check
    for (var z = 0; z < n; z++) {
      if (!isFinite(L[z])) L[z] = 0;
      if (!isFinite(R[z])) R[z] = 0;
    }

    return { L: L, R: R, sampleRate: sr };
  }

  // =========================================================================
  // Module Registration
  // =========================================================================
  root.__AC_V6_MODULES__ = root.__AC_V6_MODULES__ || {};
  root.__AC_V6_MODULES__.q1 = {
    renderArmorRicochet: renderArmorRicochet,
    renderThinPlate: renderThinPlate,
    renderUiLockon: renderUiLockon,
    renderMechLanding: renderMechLanding,
    renderTightImpactIR: renderTightImpactIR,
    notes: 'Q1（非実在×誇張）専門モジュール：0.3ms鋭利アタック＋ADAA非線形飽和＋ピッチ降下低域＆Terhardt倍音＋スケーリング済み高剛性モードによる装甲跳弾・メカ着地、24dB/oct 200Hz HPF＆von Kármán張力グライドによる薄鉄板対照、270→185Hz触覚サンプ＆2.414冷徹FM＆11msコクピット反射の現代SFロックオンUI、およびピーク0.38正規化・tau≈0.32sのタイトな工業用衝撃IRを純JS DSPで合成。'
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.__AC_V6_MODULES__.q1;
  }
})(typeof window !== 'undefined' ? window : globalThis);
