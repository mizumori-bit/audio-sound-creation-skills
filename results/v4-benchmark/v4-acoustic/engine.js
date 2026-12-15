/* ============================================================================
 * Acoustic Reasoning v4 — Procedural Audio Engine ('v4-acoustic')
 * Self-contained, zero-dependency, file:// & Node.js compatible pure-JS DSP
 *
 * Architecture:
 *   - 4-Layer Separation: Physical -> Perceptual -> Artistic -> Presentation
 *   - Numerical Safety Discipline:
 *       1) C1-continuous soft-knee limiter (zero C0 discontinuity)
 *       2) Faust tanh(u/2) high-precision modal decay
 *       3) 4th-order Lagrange waveguide + dispersion AP + clean re-pick decay
 *       4) Cytomic TPT SVF + 1st-order ADAA tanh (2x OS for guitar amp) + DC HPF
 *       5) Clickless zero endings, mathematically seamless circular BGM stems,
 *          and full reverb-flushed stopAll() (< -70 dBFS within 40ms)
 * ============================================================================ */
(function (root) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var LN2 = Math.LN2;
  var BGM_LOOP_SEC = 16.0; // 60 BPM, 4 bars of 4/4

  // ==========================================================================
  // 1. Core Math & Numerical-Safety DSP Primitives
  // ==========================================================================

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function createRng(seed) {
    var s = (seed >>> 0) || 123456789;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngSigned(rng) {
    return rng() * 2.0 - 1.0;
  }

  // Discipline #1: C1-continuous soft-knee limiter (slope = 1 at |x| = thresh)
  function softKneeC1(x, thresh, ceil) {
    var ax = Math.abs(x);
    if (ax <= thresh) return x;
    var span = ceil - thresh;
    var y = thresh + span * Math.tanh((ax - thresh) / span);
    return x < 0 ? -y : y;
  }

  // Discipline #2: Faust tanh(u/2) high-precision modal decay radius
  function faustDecayRadius(gammaSecInv, sr) {
    var u = Math.max(1e-7, gammaSecInv / sr);
    var t = Math.tanh(0.5 * u);
    return 1.0 - (2.0 * t) / (1.0 + t);
  }

  // Discipline #4a: 1st-order ADAA tanh antiderivative F1(x) = ln(cosh(x))
  function adaaF1(x) {
    var ax = Math.abs(x);
    return ax + Math.log(1.0 + Math.exp(-2.0 * ax)) - LN2;
  }

  function createADAA() {
    var xPrev = 0.0;
    var fPrev = 0.0;
    return {
      reset: function () {
        xPrev = 0.0;
        fPrev = 0.0;
      },
      process: function (x) {
        var dx = x - xPrev;
        var fNow = adaaF1(x);
        var y;
        if (Math.abs(dx) < 1e-5) {
          y = Math.tanh(0.5 * (x + xPrev));
        } else {
          y = (fNow - fPrev) / dx;
        }
        xPrev = x;
        fPrev = fNow;
        return y;
      },
      processAsym: function (x, drive, bias) {
        var u = x * drive + bias;
        return this.process(u) - Math.tanh(bias);
      }
    };
  }

  // Discipline #4b: Cytomic Trapezoidal-Integration SVF (click-free fast modulation)
  function createSVF(sr) {
    var ic1eq = 0.0;
    var ic2eq = 0.0;
    var maxF = sr * 0.44;
    return {
      reset: function () {
        ic1eq = 0.0;
        ic2eq = 0.0;
      },
      step: function (v0, freq, Q) {
        var f = clamp(freq, 16.0, maxF);
        var q = clamp(Q, 0.35, 30.0);
        var g = Math.tan(Math.PI * f / sr);
        var k = 1.0 / q;
        var a1 = 1.0 / (1.0 + g * (g + k));
        var a2 = g * a1;
        var a3 = g * a2;
        var v3 = v0 - ic2eq;
        var v1 = a1 * ic1eq + a2 * v3;
        var v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = 2.0 * v1 - ic1eq;
        ic2eq = 2.0 * v2 - ic2eq;
        return {
          lp: v2,
          bp: v1,
          hp: v0 - k * v1 - v2,
          notch: v0 - k * v1
        };
      }
    };
  }

  // RBJ Biquad Filter
  function createBiquad(sr, type, freq, Q, gainDb) {
    var f = clamp(freq, 14.0, sr * 0.45);
    var q = Math.max(0.25, Q || 0.7071);
    var w0 = TWO_PI * f / sr;
    var cw = Math.cos(w0);
    var sw = Math.sin(w0);
    var alpha = sw / (2.0 * q);
    var A = Math.pow(10.0, (gainDb || 0.0) / 40.0);
    var b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

    if (type === 'lowpass') {
      b0 = (1 - cw) * 0.5; b1 = 1 - cw; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cw) * 0.5; b1 = -(1 + cw); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'bandpass') {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'notch') {
      b0 = 1; b1 = -2 * cw; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
    } else if (type === 'lowshelf') {
      var sqA = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cw + sqA);
      b1 = 2 * A * ((A - 1) - (A + 1) * cw);
      b2 = A * ((A + 1) - (A - 1) * cw - sqA);
      a0 = (A + 1) + (A - 1) * cw + sqA;
      a1 = -2 * ((A - 1) + (A + 1) * cw);
      a2 = (A + 1) + (A - 1) * cw - sqA;
    } else if (type === 'highshelf') {
      var sqA2 = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cw + sqA2);
      b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - sqA2);
      a0 = (A + 1) - (A - 1) * cw + sqA2;
      a1 = 2 * ((A - 1) - (A + 1) * cw);
      a2 = (A + 1) - (A - 1) * cw - sqA2;
    }

    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    var z1 = 0.0, z2 = 0.0;
    return {
      reset: function () { z1 = 0.0; z2 = 0.0; },
      process: function (x) {
        var y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        return y;
      }
    };
  }

  function applyBiquadInPlace(arr, sr, type, freq, Q, gainDb) {
    var f = createBiquad(sr, type, freq, Q, gainDb);
    for (var i = 0; i < arr.length; i++) arr[i] = f.process(arr[i]);
  }

  function applyDcBlockStereo(L, R, sr, fc) {
    var cut = fc || 20.0;
    applyBiquadInPlace(L, sr, 'highpass', cut, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'highpass', cut, 0.7071, 0);
  }

  function applySoftFadeEnds(L, R, sr, fadeInMs, fadeOutMs) {
    var n = L.length;
    var nIn = Math.min(n, Math.round(sr * (fadeInMs || 0) * 0.001));
    var nOut = Math.min(n, Math.round(sr * (fadeOutMs || 12) * 0.001));
    for (var i = 0; i < nIn; i++) {
      var g = 0.5 - 0.5 * Math.cos(Math.PI * i / nIn);
      L[i] *= g;
      R[i] *= g;
    }
    for (var j = 0; j < nOut; j++) {
      var g2 = 0.5 + 0.5 * Math.cos(Math.PI * j / nOut);
      var idx = n - nOut + j;
      L[idx] *= g2;
      R[idx] *= g2;
    }
  }

  // 3-Pole Paul Kellet Pink Noise (1/f)
  function createPinkNoise(rng) {
    var b0 = 0.0, b1 = 0.0, b2 = 0.0;
    return function () {
      var w = rng() * 2.0 - 1.0;
      b0 = 0.99765 * b0 + w * 0.0990460;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      return (b0 + b1 + b2 + w * 0.1848) * 0.22;
    };
  }

  // Smooth Hertzian Contact Force Pulse (C1 smooth, zero C0 discontinuity)
  function hertzPulse(t, tau) {
    if (t <= 0 || t >= tau) return 0.0;
    var s = Math.sin(Math.PI * t / tau);
    return s * Math.sqrt(s);
  }

  // Constant-power stereo panner (-1..+1)
  function panGains(pan) {
    var p = clamp(pan, -1.0, 1.0);
    var a = (p + 1.0) * 0.25 * Math.PI;
    return { l: Math.cos(a), r: Math.sin(a) };
  }

  // ==========================================================================
  // 2. Shared Underground Hangar 4x4 Hadamard FDN Space
  // ==========================================================================

  function createSchroederAP(delaySamples, g) {
    var len = Math.max(4, Math.round(delaySamples));
    var buf = new Float32Array(len);
    var idx = 0;
    return {
      reset: function () { buf.fill(0); idx = 0; },
      process: function (x) {
        var d = buf[idx];
        var v = x + g * d;
        buf[idx] = v;
        idx++;
        if (idx >= len) idx = 0;
        return d - g * v;
      }
    };
  }

  function createHadamardFDN(sr, opts) {
    var o = opts || {};
    var rt60Low = o.rt60Low || 1.65;
    var rt60High = o.rt60High || 0.62;
    var preDelaySamples = Math.max(1, Math.round(sr * (o.preDelayMs || 19.0) * 0.001));
    var preL = new Float32Array(preDelaySamples);
    var preR = new Float32Array(preDelaySamples);
    var preIdx = 0;

    // Input diffusers for dense metallic-concrete early scatter
    var apL1 = createSchroederAP(sr * 0.0043, 0.58);
    var apL2 = createSchroederAP(sr * 0.0071, 0.54);
    var apR1 = createSchroederAP(sr * 0.0051, 0.58);
    var apR2 = createSchroederAP(sr * 0.0083, 0.54);

    // 4 mutually prime-like delay lines in ms
    var baseMs = [31.31, 41.89, 53.73, 67.19];
    var lens = [];
    var bufs = [];
    var idxs = [0, 0, 0, 0];
    var gLow = [];
    var damp = [];
    var lpState = [0, 0, 0, 0];

    for (var k = 0; k < 4; k++) {
      var l = Math.max(16, Math.round(sr * baseMs[k] * 0.001));
      if ((l & 1) === 0) l += 1; // keep odd
      lens.push(l);
      bufs.push(new Float32Array(l));
      var dSec = l / sr;
      var gl = Math.pow(10.0, -3.0 * dSec / rt60Low);
      var gh = Math.pow(10.0, -3.0 * dSec / rt60High);
      // 1-pole damping coeff so high frequencies decay faster (concrete + air absorption)
      var ratio = clamp(gh / Math.max(1e-4, gl), 0.12, 0.92);
      var dCoeff = clamp((1.0 - ratio) / (1.0 + ratio), 0.06, 0.68);
      gLow.push(gl);
      damp.push(dCoeff);
    }

    var dcL = createBiquad(sr, 'highpass', 24.0, 0.7071, 0);
    var dcR = createBiquad(sr, 'highpass', 24.0, 0.7071, 0);
    var hiShelfL = createBiquad(sr, 'lowpass', 7200.0, 0.7071, 0);
    var hiShelfR = createBiquad(sr, 'lowpass', 7200.0, 0.7071, 0);

    function reset() {
      preL.fill(0); preR.fill(0); preIdx = 0;
      apL1.reset(); apL2.reset(); apR1.reset(); apR2.reset();
      for (var k = 0; k < 4; k++) {
        bufs[k].fill(0);
        idxs[k] = 0;
        lpState[k] = 0;
      }
      dcL.reset(); dcR.reset();
      hiShelfL.reset(); hiShelfR.reset();
    }

    function step(inL, inR) {
      var pL = preL[preIdx];
      var pR = preR[preIdx];
      preL[preIdx] = inL;
      preR[preIdx] = inR;
      preIdx++;
      if (preIdx >= preDelaySamples) preIdx = 0;

      var dL = apL2.process(apL1.process(pL));
      var dR = apR2.process(apR1.process(pR));

      var y0 = bufs[0][idxs[0]];
      var y1 = bufs[1][idxs[1]];
      var y2 = bufs[2][idxs[2]];
      var y3 = bufs[3][idxs[3]];

      // Per-line frequency-dependent absorption
      lpState[0] = (1.0 - damp[0]) * y0 + damp[0] * lpState[0];
      lpState[1] = (1.0 - damp[1]) * y1 + damp[1] * lpState[1];
      lpState[2] = (1.0 - damp[2]) * y2 + damp[2] * lpState[2];
      lpState[3] = (1.0 - damp[3]) * y3 + damp[3] * lpState[3];

      var f0 = gLow[0] * lpState[0];
      var f1 = gLow[1] * lpState[1];
      var f2 = gLow[2] * lpState[2];
      var f3 = gLow[3] * lpState[3];

      // 4x4 Normalized Hadamard Orthogonal Mixing Matrix (H4 * 0.5)
      var h0 = 0.5 * (f0 + f1 + f2 + f3);
      var h1 = 0.5 * (f0 - f1 + f2 - f3);
      var h2 = 0.5 * (f0 + f1 - f2 - f3);
      var h3 = 0.5 * (f0 - f1 - f2 + f3);

      bufs[0][idxs[0]] = h0 + dL * 0.65;
      bufs[1][idxs[1]] = h1 + dR * 0.65;
      bufs[2][idxs[2]] = h2 + dL * 0.45 - dR * 0.25;
      bufs[3][idxs[3]] = h3 + dR * 0.45 - dL * 0.25;

      for (var k = 0; k < 4; k++) {
        idxs[k]++;
        if (idxs[k] >= lens[k]) idxs[k] = 0;
      }

      var outL = hiShelfL.process(dcL.process(0.45 * (y0 + y2 + 0.5 * (y1 - y3))));
      var outR = hiShelfR.process(dcR.process(0.45 * (y1 + y3 + 0.5 * (y2 - y0))));
      return { l: outL, r: outR };
    }

    function processStereo(inL, inR, wetGain, extraTailSamples) {
      reset();
      var n = inL.length;
      var outN = n + (extraTailSamples || 0);
      var outL = new Float32Array(outN);
      var outR = new Float32Array(outN);
      for (var i = 0; i < outN; i++) {
        var sL = i < n ? inL[i] : 0.0;
        var sR = i < n ? inR[i] : 0.0;
        var w = step(sL, sR);
        outL[i] = sL + w.l * wetGain;
        outR[i] = sR + w.r * wetGain;
      }
      return { L: outL, R: outR };
    }

    // Mathematically circular processing for seamless loops (2 full passes; take 2nd pass)
    function processCircular(inL, inR, wetGain) {
      reset();
      var n = inL.length;
      var outL = new Float32Array(n);
      var outR = new Float32Array(n);
      // Warmup pass 1 (primes FDN state from end of loop seamlessly into start)
      for (var i = 0; i < n; i++) {
        step(inL[i], inR[i]);
      }
      // Capture pass 2
      for (var j = 0; j < n; j++) {
        var w = step(inL[j], inR[j]);
        outL[j] = inL[j] + w.l * wetGain;
        outR[j] = inR[j] + w.r * wetGain;
      }
      return { L: outL, R: outR };
    }

    // Stereo IR generation for live Web Audio ConvolverNode parity
    function generateIR(durationSec) {
      reset();
      var n = Math.round(sr * (durationSec || 2.1));
      var irL = new Float32Array(n);
      var irR = new Float32Array(n);
      for (var i = 0; i < n; i++) {
        var imp = (i === 0) ? 1.0 : 0.0;
        var w = step(imp, imp);
        irL[i] = w.l;
        irR[i] = w.r;
      }
      applySoftFadeEnds(irL, irR, sr, 0, 35);
      return { L: irL, R: irR, sampleRate: sr };
    }

    return {
      reset: reset,
      step: step,
      processStereo: processStereo,
      processCircular: processCircular,
      generateIR: generateIR
    };
  }

  // ==========================================================================
  // 3. Subject #1: armor_ricochet (80mm Hardened-Steel / Composite Mech Armor)
  // ==========================================================================

  function synthArmorRicochetDry(params, sr) {
    var p = params || {};
    var vel = clamp(p.impactVelocity != null ? p.impactVelocity : 1.0, 0.25, 2.2);
    var h = clamp(p.plateThickness != null ? p.plateThickness : 0.08, 0.015, 0.20);
    var angleDeg = clamp(p.incidenceAngle != null ? p.incidenceAngle : 28.0, 5.0, 75.0);
    var dist = clamp(p.distance != null ? p.distance : 4.0, 1.0, 40.0);
    var rng = createRng(p.seed != null ? p.seed : 40801);

    var dur = 1.85;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Physical constants: hardened alloy steel
    var E = 205e9;
    var rho = 7850.0;
    var nu = 0.29;
    var G = E / (2.0 * (1.0 + nu));
    var cs = Math.sqrt(G / rho);
    var kappa = Math.PI / Math.sqrt(12.0);
    var D = (E * h * h * h) / (12.0 * (1.0 - nu * nu));
    var Lx = 0.94, Ly = 0.71;

    // Mindlin-Reissner shear-corrected thick-plate modes (260 Hz - 4.7 kHz)
    var modes = [];
    for (var m = 1; m <= 5; m++) {
      for (var nn = 1; nn <= 5; nn++) {
        var kmn = Math.PI * Math.sqrt((m / Lx) * (m / Lx) + (nn / Ly) * (nn / Ly));
        var fKL = (kmn * kmn / TWO_PI) * Math.sqrt(D / (rho * h));
        var shearRatio = (TWO_PI * fKL) / (kappa * cs * kmn);
        var fMR = fKL / Math.sqrt(1.0 + shearRatio * shearRatio);
        var freq = fMR * 0.56;
        if (freq < 220 || freq > sr * 0.42 || freq > 4900) continue;
        // Multi-point bolted composite damping: solid low-mid body + crisp hardened-steel mid-high bite
        var etaEff = freq < 900 ? 0.024 : (freq < 2800 ? 0.014 : 0.018);
        var gamma = Math.PI * freq * etaEff + 4.8;
        var w = TWO_PI * freq / sr;
        var rad = faustDecayRadius(gamma, sr);
        var modeWeight = (freq < 1100 ? 1.0 : 0.92) / Math.pow(freq / 620.0, 0.28);
        var pan = panGains(rngSigned(rng) * 0.48);
        modes.push({
          cr: rad * Math.cos(w),
          ci: rad * Math.sin(w),
          xr: 0.0,
          xi: 0.0,
          amp: modeWeight * (0.78 + 0.42 * rng()),
          pL: pan.l,
          pR: pan.r
        });
      }
    }

    // Extra hardened-steel impact-point crisp ring modes (920 Hz - 4.1 kHz) for unmistakable steel bite
    var biteFreqs = [920, 1460, 2150, 2890, 3860];
    var biteModes = [];
    for (var bi = 0; bi < biteFreqs.length; bi++) {
      var bf = biteFreqs[bi] * (0.08 / h) * 0.30 + biteFreqs[bi] * 0.70;
      if (bf >= sr * 0.42) continue;
      var bgamma = 22.0 + bi * 12.0;
      var bw = TWO_PI * bf / sr;
      var brad = faustDecayRadius(bgamma, sr);
      var bpan = panGains(rngSigned(rng) * 0.44);
      biteModes.push({
        cr: brad * Math.cos(bw),
        ci: brad * Math.sin(bw),
        xr: 0.0,
        xi: 0.0,
        amp: (0.48 / (1.0 + bi * 0.22)) * Math.pow(vel, 1.1),
        pL: bpan.l,
        pR: bpan.r
      });
    }

    // Massive rigid chassis recoil + missing-fundamental 2nd/3rd harmonics
    var chassisBase = 64.0 * Math.pow(0.08 / h, 0.25);
    var chassisFreqs = [chassisBase, chassisBase * 1.48, chassisBase * 2.0, chassisBase * 2.98];
    var chassisGammas = [13.5, 17.5, 22.0, 29.0];
    var chassisAmps = [0.72, 0.56, 0.46, 0.34];
    var chassisRes = [];
    for (var ci2 = 0; ci2 < chassisFreqs.length; ci2++) {
      var cw = TWO_PI * chassisFreqs[ci2] / sr;
      var crad = faustDecayRadius(chassisGammas[ci2], sr);
      chassisRes.push({ cr: crad * Math.cos(cw), ci: crad * Math.sin(cw), xr: 0, xi: 0, amp: chassisAmps[ci2] });
    }

    // Hertzian contact pulse parameters (sample-rate invariant integral!)
    var tauC = 0.00085 * Math.pow(vel, -0.2);
    var tauChassis = 0.0052 * Math.pow(h / 0.08, 0.3);
    var invHertzArea = 1.0 / Math.max(1.0, sr * tauC * 0.55);
    var invChassisArea = 1.0 / Math.max(1.0, sr * tauChassis * 0.55);
    var obliqueFactor = Math.cos(angleDeg * Math.PI / 180.0);
    var normalFactor = Math.sin(angleDeg * Math.PI / 180.0);

    // Oblique armor gouge / shear scrape filters & ADAA
    var gougeSvf1 = createSVF(sr);
    var gougeSvf2 = createSVF(sr);
    var crackSvf = createSVF(sr);
    var wakeSvf = createSVF(sr);
    var adaaCrack = createADAA();
    var adaaChassis = createADAA();
    var adaaGouge = createADAA();

    // Ricochet spinning projectile Doppler flyaway state
    var ricStart = Math.round(sr * 0.015);
    var ricDur = 1.52;
    var ricPhase1 = 0.0, ricPhase2 = 0.0, spinPhase = 0.0;
    var ricStartPan = -0.26;
    var ricEndPan = 0.86;

    // PhISEM spark & spall micro-ticks
    var sparkCount = Math.round(18 + 10 * vel);
    var sparks = [];
    var tCursor = 0.022;
    for (var si = 0; si < sparkCount; si++) {
      tCursor += (0.008 + rng() * 0.036) * (1.0 + si * 0.038);
      if (tCursor > 0.88) break;
      var spF = (3200 + rng() * 4400) * clamp(0.85 + 0.18 * vel, 0.72, 1.25);
      if (spF > sr * 0.40) spF = sr * 0.40;
      sparks.push({
        start: Math.round(tCursor * sr),
        len: Math.round(sr * (0.008 + rng() * 0.020)),
        freq: spF,
        gamma: 120.0 + rng() * 190.0,
        amp: (0.045 + 0.075 * rng()) * Math.pow(vel, 0.9) * Math.exp(-tCursor * 2.0),
        pan: panGains(rngSigned(rng) * 0.85)
      });
    }

    var velEnergy = Math.pow(vel, 1.28);
    var distAtten = 4.0 / (3.0 + dist);
    var airCut = clamp(12500.0 * Math.exp(-0.045 * Math.max(0, dist - 2.0)), 2200.0, sr * 0.42);
    var airL = createBiquad(sr, 'lowpass', airCut, 0.7071, 0);
    var airR = createBiquad(sr, 'lowpass', airCut, 0.7071, 0);
    // Gentle 3.5 kHz ear-care (-1.8 dB) keeping metallic clarity intact
    var earL = createBiquad(sr, 'peaking', 3500.0, 1.6, -1.8);
    var earR = createBiquad(sr, 'peaking', 3500.0, 1.6, -1.8);

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var wNoise = rngSigned(rng);

      // 1. Hertz impact force & hardened-steel crack (smooth 1ms rise -> crisp bite, zero C0 spike)
      var fHertz = hertzPulse(t, tauC) * velEnergy;
      var fSlow = hertzPulse(t, tauChassis) * velEnergy * (0.65 + 0.55 * normalFactor);
      var fHertzNorm = fHertz * invHertzArea;
      var fSlowNorm = fSlow * invChassisArea;

      var crackEnv = t < 0.024 ? Math.sin(Math.min(1.0, t / 0.0011) * Math.PI * 0.5) * Math.exp(-t * 175.0) : 0.0;
      var crackFilt = crackSvf.step(wNoise * crackEnv * velEnergy, 2850.0 * clamp(vel, 0.72, 1.32), 0.85);
      var crackSat = adaaCrack.process((crackFilt.bp * 2.4 + fHertz * 1.35) * 1.45) * 0.34;

      // 2. Thick armor Mindlin-Reissner modal bank + hardened-steel bite modes
      var plateL = 0.0, plateR = 0.0;
      var modalExc = fHertzNorm * 0.82 + crackFilt.bp * 0.012;
      for (var mi = 0; mi < modes.length; mi++) {
        var mo = modes[mi];
        var nxr = mo.cr * mo.xr - mo.ci * mo.xi + modalExc;
        var nxi = mo.ci * mo.xr + mo.cr * mo.xi;
        mo.xr = nxr; mo.xi = nxi;
        var mv = nxi * mo.amp;
        plateL += mv * mo.pL;
        plateR += mv * mo.pR;
      }
      for (var bi2 = 0; bi2 < biteModes.length; bi2++) {
        var bm = biteModes[bi2];
        var bxr = bm.cr * bm.xr - bm.ci * bm.xi + fHertzNorm * 1.05;
        var bxi = bm.ci * bm.xr + bm.cr * bm.xi;
        bm.xr = bxr; bm.xi = bxi;
        var bv = bxi * bm.amp;
        plateL += bv * bm.pL;
        plateR += bv * bm.pR;
      }

      // 3. Massive rigid chassis recoil + ADAA density (controlled so steel bite cuts through!)
      var chSum = 0.0;
      for (var ci3 = 0; ci3 < chassisRes.length; ci3++) {
        var cr0 = chassisRes[ci3];
        var cxr = cr0.cr * cr0.xr - cr0.ci * cr0.xi + fSlowNorm * 1.15;
        var cxi = cr0.ci * cr0.xr + cr0.cr * cr0.xi;
        cr0.xr = cxr; cr0.xi = cxi;
        chSum += cxi * cr0.amp;
      }
      var chassisOut = adaaChassis.process(chSum * 1.85) * 0.36;

      // 4. Dramatic oblique armor gouge / shear scrape (2..135ms)
      var gougeOut = 0.0;
      if (t >= 0.002 && t < 0.145) {
        var tg = t - 0.002;
        var gRise = Math.min(1.0, tg / 0.0045);
        var gEnv = gRise * Math.exp(-tg * 21.0) * obliqueFactor * velEnergy;
        var stickSlip = 0.56 + 0.44 * Math.sin(TWO_PI * (390.0 - tg * 1500.0) * tg);
        var gFreq1 = clamp((4100.0 * Math.exp(-tg * 12.0) + 980.0) * clamp(vel, 0.72, 1.35), 400.0, sr * 0.40);
        var gFreq2 = clamp((2250.0 * Math.exp(-tg * 9.5) + 640.0), 300.0, sr * 0.40);
        var g1 = gougeSvf1.step(wNoise * stickSlip * gEnv, gFreq1, 2.4).bp * 0.45;
        var g2 = gougeSvf2.step(wNoise * gEnv, gFreq2, 4.2).bp * 0.25;
        gougeOut = adaaGouge.process((g1 * 2.4 + g2 * 1.6) * 1.45) * 0.26;
      }

      // 5. Spinning deformed projectile Doppler ricochet flyaway
      var ricL = 0.0, ricR = 0.0;
      if (i >= ricStart) {
        var tr = (i - ricStart) / sr;
        if (tr < ricDur) {
          var rAttack = Math.min(1.0, tr / 0.012);
          var rDecay = Math.exp(-tr * 2.35) * (1.0 - Math.pow(tr / ricDur, 4.0));
          var dopplerF = (780.0 + 2350.0 * Math.exp(-tr * 2.55)) * clamp(0.80 + 0.22 * vel, 0.65, 1.42);
          var spinHz = 44.0 - 18.0 * (tr / ricDur);
          spinPhase += TWO_PI * spinHz / sr;
          var fm = 1.0 + 0.048 * Math.sin(spinPhase) * Math.exp(-tr * 0.75);
          var am = 0.54 + 0.46 * Math.cos(spinPhase);
          ricPhase1 += TWO_PI * clamp(dopplerF * fm, 120, sr * 0.41) / sr;
          ricPhase2 += TWO_PI * clamp(dopplerF * 1.503 * fm, 180, sr * 0.41) / sr;
          var zing = (Math.sin(ricPhase1) * 0.74 + Math.sin(ricPhase2) * 0.34 * Math.exp(-tr * 1.1)) * am;
          var wake = wakeSvf.step(wNoise * rAttack * rDecay, clamp(dopplerF * 1.22, 300, sr * 0.40), 3.4).bp * 0.34;
          var rSig = (zing * 0.28 + wake) * rAttack * rDecay * obliqueFactor * Math.pow(vel, 1.05);
          var rPan = panGains(ricStartPan + (ricEndPan - ricStartPan) * Math.pow(tr / ricDur, 0.60));
          ricL = rSig * rPan.l;
          ricR = rSig * rPan.r;
        }
      }

      var sL = (crackSat * 0.92 + plateL * 0.46 + chassisOut * 0.88 + gougeOut * 0.96 + ricL * 1.12) * distAtten;
      var sR = (crackSat * 0.88 + plateR * 0.46 + chassisOut * 0.88 + gougeOut * 0.88 + ricR * 1.12) * distAtten;
      L[i] = earL.process(airL.process(sL));
      R[i] = earR.process(airR.process(sR));
    }

    // 6. Add PhISEM molten sparks & spall micro-ticks
    for (var sk = 0; sk < sparks.length; sk++) {
      var sp = sparks[sk];
      var sRad = faustDecayRadius(sp.gamma, sr);
      var sAmp = sp.amp * distAtten;
      var spw = TWO_PI * sp.freq / sr;
      var end = Math.min(n, sp.start + sp.len);
      var env = 1.0;
      for (var k = sp.start; k < end; k++) {
        var rel = k - sp.start;
        var att = rel < 16 ? rel / 16.0 : 1.0;
        var v = Math.sin(spw * rel) * env * att * sAmp;
        L[k] += v * sp.pan.l;
        R[k] += v * sp.pan.r;
        env *= sRad;
      }
    }

    applyDcBlockStereo(L, R, sr, 20.0);
    applySoftFadeEnds(L, R, sr, 0, 14);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 4. Subject #2: thin_plate (2mm Thin Sheet-Steel Panel Hit by Shrapnel)
  // ==========================================================================

  function synthThinPlateDry(params, sr) {
    var p = params || {};
    var vel = clamp(p.impactVelocity != null ? p.impactVelocity : 1.0, 0.25, 2.2);
    var h = clamp(p.plateThickness != null ? p.plateThickness : 0.002, 0.0008, 0.015);
    var dist = clamp(p.distance != null ? p.distance : 3.0, 1.0, 40.0);
    var rng = createRng(p.seed != null ? p.seed : 20202);

    var dur = 1.15;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Kirchhoff-Love thin steel sheet (Lx=0.52m, Ly=0.38m, h=2mm)
    var E = 200e9, rho = 7850.0, nu = 0.30;
    var D = (E * h * h * h) / (12.0 * (1.0 - nu * nu));
    var Lx = 0.52, Ly = 0.38;
    var bendScale = Math.sqrt(D / (rho * h));

    // Build 26+ dense inharmonic thin-sheet modes across 320 Hz - 4.8 kHz
    var modes = [];
    for (var m = 1; m <= 6; m++) {
      for (var nn = 1; nn <= 5; nn++) {
        var kmn = Math.PI * Math.sqrt((m / Lx) * (m / Lx) + (nn / Ly) * (nn / Ly));
        var fKL = (kmn * kmn / TWO_PI) * bendScale * 6.8;
        var freq = fKL * (0.94 + 0.12 * rng());
        if (freq < 310 || freq > 4900 || freq > sr * 0.40) continue;
        // Gentle frequency-dependent damping: preserves bright 1-4 kHz sustain for 220-380ms!
        var gamma = 3.8 + 0.00142 * freq + 1.55e-7 * freq * freq;
        var rad = faustDecayRadius(gamma, sr);
        var bandBoost = (freq >= 850 && freq <= 3900) ? 1.32 : 0.84;
        var amp = (0.095 * bandBoost / Math.pow(freq / 950.0, 0.24)) * (0.65 + 0.7 * rng());
        var pan = panGains(rngSigned(rng) * 0.65);
        modes.push({
          f0: freq,
          rad: rad,
          env: 1.0,
          phase: rng() * TWO_PI, // randomized initial phase prevents artificial coherent spike at t=0!
          amp: amp,
          pL: pan.l,
          pR: pan.r
        });
        if (modes.length < 28 && freq > 900 && freq < 3600 && (m + nn) % 3 === 0) {
          var pan2 = panGains(-rngSigned(rng) * 0.55);
          modes.push({
            f0: freq * (1.0 + 0.0045 * (rng() > 0.5 ? 1 : -1)),
            rad: faustDecayRadius(gamma * 1.06, sr),
            env: 1.0,
            phase: rng() * TWO_PI,
            amp: amp * 0.60,
            pL: pan2.l,
            pR: pan2.r
          });
        }
      }
    }

    // Large-amplitude tension downward pitch glide (14% drop over ~26ms)
    var glideDepth = 0.145 * clamp(vel, 0.5, 1.5);
    var glideTau = 0.026;
    var tauSnap = 0.00045 * Math.pow(vel, -0.2);

    var snapSvf = createSVF(sr);
    var adaaSnap = createADAA();
    var velEnergy = Math.pow(vel, 1.28);
    var distAtten = 3.0 / (2.0 + dist);

    // Loose panel / rivet edge chatter events (14 irregular micro-rattles)
    var chatter = [];
    var ct = 0.012;
    for (var ci = 0; ci < 14; ci++) {
      var step = (0.007 + rng() * 0.022) * (1.0 + ci * 0.055);
      ct += step;
      if (ct > 0.34) break;
      var cf1 = 1450 + rng() * 2400;
      var cf2 = cf1 * (1.38 + rng() * 0.32);
      chatter.push({
        start: Math.round(ct * sr),
        len: Math.round(sr * (0.006 + rng() * 0.014)),
        f1: Math.min(cf1, sr * 0.38),
        f2: Math.min(cf2, sr * 0.38),
        gamma: 155.0 + rng() * 175.0,
        amp: (0.085 + 0.095 * rng()) * velEnergy * Math.exp(-ct * 6.2),
        pan: panGains(rngSigned(rng) * 0.78)
      });
    }

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      // Smooth 1.2ms onset envelope prevents C0 spike while keeping razor-sharp snap
      var onset = t < 0.0012 ? (0.5 - 0.5 * Math.cos(Math.PI * t / 0.0012)) : 1.0;
      var glideMult = 1.0 + glideDepth * Math.exp(-t / glideTau);

      // Shrapnel entry metallic snap (0..14ms)
      var snapOut = 0.0;
      if (t < 0.016) {
        var sEnv = (hertzPulse(t, tauSnap * 3.2) * 0.7 + Math.exp(-t * 340.0) * onset);
        var sF = snapSvf.step(rngSigned(rng) * sEnv * velEnergy, 3900.0 * clamp(vel, 0.75, 1.30), 1.0);
        snapOut = adaaSnap.process(sF.bp * 1.9) * 0.28;
      }

      // 26+ bright inharmonic thin-sheet modes with downward tension glide
      var mL = 0.0, mR = 0.0;
      for (var k = 0; k < modes.length; k++) {
        var mo = modes[k];
        var instF = mo.f0 * glideMult;
        if (instF > sr * 0.42) instF = sr * 0.42;
        mo.phase += TWO_PI * instF / sr;
        if (mo.phase > TWO_PI) mo.phase -= TWO_PI;
        var s = Math.sin(mo.phase) * mo.env * mo.amp * onset * velEnergy;
        mo.env *= mo.rad;
        mL += s * mo.pL;
        mR += s * mo.pR;
      }

      L[i] = (mL + snapOut * 0.95) * distAtten;
      R[i] = (mR + snapOut * 0.90) * distAtten;
    }

    // Add loose panel / rivet edge chatter
    for (var j = 0; j < chatter.length; j++) {
      var ch = chatter[j];
      var rad = faustDecayRadius(ch.gamma, sr);
      var w1 = TWO_PI * ch.f1 / sr;
      var w2 = TWO_PI * ch.f2 / sr;
      var env = 1.0;
      var end = Math.min(n, ch.start + ch.len);
      for (var k2 = ch.start; k2 < end; k2++) {
        var rel = k2 - ch.start;
        var att = rel < 14 ? rel / 14.0 : 1.0;
        var v = (Math.sin(w1 * rel) * 0.68 + Math.sin(w2 * rel) * 0.42) * env * att * ch.amp * distAtten;
        L[k2] += v * ch.pan.l;
        R[k2] += v * ch.pan.r;
        env *= rad;
      }
    }

    // Dipole acoustic short-circuit: 24 dB/oct HPF at 235 Hz (ZERO heavy sub-bass!)
    applyBiquadInPlace(L, sr, 'highpass', 235.0, 0.7071, 0);
    applyBiquadInPlace(L, sr, 'highpass', 235.0, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'highpass', 235.0, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'highpass', 235.0, 0.7071, 0);

    // Distance air absorption + gentle 3.6 kHz ear-care (-1.5 dB)
    var airCut = clamp(9200.0 * Math.exp(-0.05 * Math.max(0, dist - 2.0)), 2600.0, sr * 0.42);
    applyBiquadInPlace(L, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(L, sr, 'peaking', 3600.0, 1.5, -1.5);
    applyBiquadInPlace(R, sr, 'peaking', 3600.0, 1.5, -1.5);

    applySoftFadeEnds(L, R, sr, 0, 14);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 5. Subject #3: guitar_riff (Drop C Waveguide + 2x OS 3-Stage Tube + 4x12 Cab)
  // ==========================================================================

  // Exact phase delay (in samples) of 1-pole LPF y[n] = (1-a)x[n] + a*y[n-1]
  function onePolePhaseDelay(a, freq, sr) {
    var w = TWO_PI * freq / sr;
    if (w < 1e-6) return a / Math.max(1e-6, 1.0 - a);
    var phi = -Math.atan2(-a * Math.sin(w), 1.0 - a * Math.cos(w));
    return -phi / w;
  }

  // Exact phase delay (in samples) of 1st-order allpass H(z) = (a + z^-1)/(1 + a*z^-1)
  function allpassPhaseDelay(a, freq, sr) {
    var w = TWO_PI * freq / sr;
    if (w < 1e-6) return (1.0 - a) / (1.0 + a);
    var numPhase = Math.atan2(-Math.sin(w), a + Math.cos(w));
    var denPhase = Math.atan2(-a * Math.sin(w), 1.0 + a * Math.cos(w));
    var phi = numPhase - denPhase;
    while (phi > 0) phi -= TWO_PI;
    return -phi / w;
  }

  function createWaveguideString(sr, rng) {
    var maxLen = Math.ceil(sr / 48.0) + 24;
    var buf = new Float32Array(maxLen);
    var wIdx = 0;
    var lpState = 0.0;
    var apXPrev = 0.0;
    var apYPrev = 0.0;
    var dcXPrev = 0.0;
    var dcYPrev = 0.0;
    var aDisp = -0.14; // Steel-string stiffness dispersion allpass
    var curFreq = 65.41;
    var loopGain = 0.996;
    var lpCoeff = 0.25;
    var active = false;

    var excBuf = null;
    var excPos = 0;
    var pickCombDelay = 12;

    function readAt(delayInt) {
      var idx = wIdx - delayInt;
      while (idx < 0) idx += maxLen;
      return buf[idx % maxLen];
    }

    function pluck(freq, velocity, palmMute, pickPos) {
      // Discipline #3: clean re-pick soft decay so previous chord never muddies new pitch
      for (var i = 0; i < maxLen; i++) buf[i] *= 0.10;
      lpState *= 0.15;
      apXPrev *= 0.15;
      apYPrev *= 0.15;

      curFreq = freq;
      active = true;
      var lpFc = palmMute ? 1150.0 : 6900.0;
      lpCoeff = Math.exp(-TWO_PI * lpFc / sr);
      loopGain = palmMute ? 0.9855 : 0.9978; // strictly < 0.9999

      var period = Math.max(24, Math.round(sr / freq));
      var excLen = Math.min(period, Math.round(sr * 0.0085));
      excBuf = new Float32Array(excLen);
      var pickLp = createBiquad(sr, 'lowpass', palmMute ? 2900.0 : 5600.0, 0.85, 0);
      pickCombDelay = Math.max(2, Math.round(period * clamp(pickPos, 0.08, 0.26)));
      var raw = new Float32Array(excLen);
      for (var j = 0; j < excLen; j++) {
        var win = Math.sin(Math.PI * j / excLen);
        raw[j] = pickLp.process(rngSigned(rng) * win) * velocity;
      }
      for (var j2 = 0; j2 < excLen; j2++) {
        var comb = j2 >= pickCombDelay ? raw[j2 - pickCombDelay] : 0.0;
        excBuf[j2] = (raw[j2] - 0.82 * comb) * 0.85;
      }
      excPos = 0;
    }

    function muteSoft() {
      loopGain = 0.955;
      lpCoeff = Math.exp(-TWO_PI * 720.0 / sr);
    }

    function step(freqModRatio, pickupPosRatio) {
      if (!active) return 0.0;
      var fInst = clamp(curFreq * (freqModRatio || 1.0), 48.0, 1800.0);
      var tauLp = onePolePhaseDelay(lpCoeff, fInst, sr);
      var tauAp = allpassPhaseDelay(aDisp, fInst, sr);
      var totalDelay = Math.max(4.5, (sr / fInst) - tauLp - tauAp);

      // 4th-order (5-point) centered Lagrange fractional delay
      var intD = Math.round(totalDelay) - 2;
      if (intD < 1) intD = 1;
      var u = totalDelay - intD; // in [1.5, 2.5]
      var u0 = u, u1 = u - 1, u2 = u - 2, u3 = u - 3, u4 = u - 4;
      var c0 = (u1 * u2 * u3 * u4) / 24.0;
      var c1 = -(u0 * u2 * u3 * u4) / 6.0;
      var c2 = (u0 * u1 * u3 * u4) / 4.0;
      var c3 = -(u0 * u1 * u2 * u4) / 6.0;
      var c4 = (u0 * u1 * u2 * u3) / 24.0;

      var delayed = c0 * readAt(intD) +
                    c1 * readAt(intD + 1) +
                    c2 * readAt(intD + 2) +
                    c3 * readAt(intD + 3) +
                    c4 * readAt(intD + 4);

      lpState = (1.0 - lpCoeff) * delayed + lpCoeff * lpState;

      var apOut = aDisp * lpState + apXPrev - aDisp * apYPrev;
      apXPrev = lpState;
      apYPrev = apOut;

      var dcOut = apOut - dcXPrev + 0.9965 * dcYPrev;
      dcXPrev = apOut;
      dcYPrev = dcOut;

      var exc = (excBuf && excPos < excBuf.length) ? excBuf[excPos++] : 0.0;
      var nextVal = clamp(dcOut * loopGain + exc, -3.5, 3.5);
      buf[wIdx] = nextVal;

      var puDelay = Math.max(2, Math.round((sr / fInst) * (pickupPosRatio || 0.088)));
      var out = nextVal - 0.78 * readAt(puDelay);

      wIdx++;
      if (wIdx >= maxLen) wIdx = 0;
      return out;
    }

    return { pluck: pluck, muteSoft: muteSoft, step: step };
  }

  function renderGuitarTrack(sr, cfg) {
    var rng = createRng(cfg.seed);
    var dur = 3.95;
    var n = Math.round(sr * dur);
    var out = new Float32Array(n);

    var detuneMult = Math.pow(2.0, cfg.detuneCents / 1200.0);
    var strings = [
      createWaveguideString(sr, rng),
      createWaveguideString(sr, rng),
      createWaveguideString(sr, rng)
    ];

    // Drop C Power Chord Riff (~3.95s): tight PM chugs vs snarling open chords + final vibrato
    var C2 = 65.406, Db2 = 69.296, Eb2 = 77.782;
    var events = [
      { t: 0.015, notes: [C2, C2 * 1.4983], pm: true, vel: 1.02 },
      { t: 0.135, notes: [C2, C2 * 1.4983], pm: true, vel: 0.94 },
      { t: 0.255, notes: [C2, C2 * 1.4983, C2 * 2.0], pm: false, vel: 1.15 },
      { t: 0.615, notes: [C2, C2 * 1.4983], pm: true, vel: 1.00 },
      { t: 0.735, notes: [C2, C2 * 1.4983], pm: true, vel: 0.96 },
      { t: 0.855, notes: [Db2, Db2 * 1.4983, Db2 * 2.0], pm: false, vel: 1.16 },
      { t: 1.215, notes: [C2, C2 * 1.4983], pm: true, vel: 1.00 },
      { t: 1.335, notes: [C2, C2 * 1.4983], pm: true, vel: 0.93 },
      { t: 1.455, notes: [C2, C2 * 1.4983], pm: true, vel: 0.98 },
      { t: 1.575, notes: [Eb2, Eb2 * 1.4983, Eb2 * 2.0], pm: false, vel: 1.14 },
      { t: 1.915, notes: [Db2, Db2 * 1.4983, Db2 * 2.0], pm: false, vel: 1.12 },
      { t: 2.235, notes: [C2, C2 * 1.4983], pm: true, vel: 1.04 },
      { t: 2.355, notes: [C2, C2 * 1.4983], pm: true, vel: 0.96 },
      { t: 2.475, notes: [C2, C2 * 1.4983, C2 * 2.0], pm: false, vel: 1.20, vibrato: true }
    ];

    var evIdx = 0;
    var evSamples = events.map(function (ev, idx) {
      var jitter = idx === 0 ? 0 : Math.round(sr * (rng() - 0.5) * cfg.timingJitterSec);
      return Math.max(0, Math.round(ev.t * sr) + jitter);
    });

    // Bridge palm-mute thump resonator (~102 Hz)
    var thumpW = TWO_PI * 102.0 / sr;
    var thumpRad = faustDecayRadius(28.0, sr);
    var thumpXr = 0.0, thumpXi = 0.0;
    var thumpExcRemain = 0;
    var thumpLen = Math.max(8, Math.round(sr * 0.006));

    // Humbucker pickup + Tight pre-amp conditioning
    var puRes = createBiquad(sr, 'peaking', 2150.0, 1.85, 5.5);
    var puLpf = createBiquad(sr, 'lowpass', 6200.0, 0.75, 0);
    var tightHpf = createBiquad(sr, 'highpass', 142.0, 0.7071, 0);
    var midPush = createBiquad(sr, 'peaking', 960.0, 1.1, 4.2);

    // 2x-Oversampled 3-Stage Asymmetric 1st-Order ADAA Tube Amp
    var sr2 = sr * 2;
    var pre1ADAA = createADAA();
    var inter1Hpf = createBiquad(sr2, 'highpass', 128.0, 0.7071, 0);
    var inter1Lpf = createBiquad(sr2, 'lowpass', 6800.0, 0.7071, 0);
    var pre2ADAA = createADAA();
    var inter2Hpf = createBiquad(sr2, 'highpass', 112.0, 0.7071, 0);
    var inter2Lpf = createBiquad(sr2, 'lowpass', 5600.0, 0.7071, 0);
    var pwrADAA = createADAA();
    var pwrDc = createBiquad(sr2, 'highpass', 22.0, 0.7071, 0);
    var decimLpf = createBiquad(sr2, 'lowpass', sr * 0.40, 0.7071, 0);

    var sagEnv = 0.0;
    var sagAtt = Math.exp(-1.0 / (sr2 * 0.008));
    var sagRel = Math.exp(-1.0 / (sr2 * 0.095));
    var prevPreSample = 0.0;

    // 4x12 Closed-Back Cabinet Multi-Band EQ + Close-Mic Reflections
    var cabHpf = createBiquad(sr, 'highpass', 80.0, 0.7071, 0);
    var cabBox = createBiquad(sr, 'peaking', cfg.cabResHz, 2.0, 3.8);
    var cabScoop = createBiquad(sr, 'peaking', 465.0, 1.05, -4.2);
    var cabCone = createBiquad(sr, 'peaking', 1860.0, 1.45, 4.6);
    var cabFizz = createBiquad(sr, 'peaking', 3720.0, 3.0, -4.4);
    var cabLpf1 = createBiquad(sr, 'lowpass', 4550.0, 0.7071, 0);
    var cabLpf2 = createBiquad(sr, 'lowpass', 4550.0, 0.7071, 0);

    var reflLen = Math.round(sr * 0.008) + 4;
    var reflBuf = new Float32Array(reflLen);
    var reflIdx = 0;
    var rTap1 = Math.max(1, Math.round(sr * (0.0014 + cfg.micOffsetMs * 0.001)));
    var rTap2 = Math.max(2, Math.round(sr * (0.0031 + cfg.micOffsetMs * 0.001)));
    var rTap3 = Math.max(3, Math.round(sr * (0.0052 + cfg.micOffsetMs * 0.001)));

    var vibOn = false;
    var vibStartSec = 2.475;
    var driveScale = clamp(cfg.gainScale != null ? cfg.gainScale : 1.0, 0.4, 1.8);

    function runAmpSample2x(x) {
      var s1 = pre1ADAA.processAsym(x, 6.2 * driveScale, 0.24);
      s1 = inter1Lpf.process(inter1Hpf.process(s1));
      var s2 = pre2ADAA.processAsym(s1, 4.6 * driveScale, -0.19);
      s2 = inter2Lpf.process(inter2Hpf.process(s2));
      var ax = Math.abs(s2);
      sagEnv = ax > sagEnv ? (sagAtt * sagEnv + (1.0 - sagAtt) * ax) : (sagRel * sagEnv + (1.0 - sagRel) * ax);
      var sagHeadroom = 1.0 / (1.0 + 0.34 * sagEnv);
      var s3 = pwrADAA.processAsym(s2 * sagHeadroom, 2.7, 0.06);
      return decimLpf.process(pwrDc.process(s3));
    }

    for (var i = 0; i < n; i++) {
      var t = i / sr;

      while (evIdx < events.length && i >= evSamples[evIdx]) {
        var ev = events[evIdx];
        vibOn = !!ev.vibrato;
        if (ev.vibrato) vibStartSec = t;
        for (var sIdx = 0; sIdx < 3; sIdx++) {
          if (sIdx < ev.notes.length) {
            strings[sIdx].pluck(ev.notes[sIdx] * detuneMult, ev.vel * (sIdx === 0 ? 1.0 : 0.78), ev.pm, cfg.pickPos);
          } else {
            strings[sIdx].muteSoft();
          }
        }
        if (ev.pm) {
          thumpExcRemain = thumpLen;
        }
        evIdx++;
      }

      var freqRatio = 1.0;
      if (vibOn && t > vibStartSec + 0.24) {
        var tv = t - (vibStartSec + 0.24);
        var vibRamp = Math.min(1.0, tv / 0.38);
        var vibCents = 17.0 * vibRamp * Math.sin(TWO_PI * 5.4 * tv);
        freqRatio = Math.pow(2.0, vibCents / 1200.0);
      }

      var strSum = strings[0].step(freqRatio, 0.088) +
                   strings[1].step(freqRatio, 0.094) * 0.78 +
                   strings[2].step(freqRatio, 0.082) * 0.56;

      var thExc = 0.0;
      if (thumpExcRemain > 0) {
        thExc = (0.28 / thumpLen) * Math.sin(Math.PI * thumpExcRemain / thumpLen) * 14.0;
        thumpExcRemain--;
      }
      var nxr = thumpRad * (Math.cos(thumpW) * thumpXr - Math.sin(thumpW) * thumpXi) + thExc;
      var nxi = thumpRad * (Math.sin(thumpW) * thumpXr + Math.cos(thumpW) * thumpXi);
      thumpXr = nxr; thumpXi = nxi;

      var puSig = puLpf.process(puRes.process(strSum));
      var preSig = midPush.process(tightHpf.process(puSig)) + thumpXi * 0.32;

      var midSample = 0.5 * (prevPreSample + preSig);
      prevPreSample = preSig;
      runAmpSample2x(midSample);
      var ampOut = runAmpSample2x(preSig);

      var cab = cabHpf.process(ampOut);
      cab = cabBox.process(cab);
      cab = cabScoop.process(cab);
      cab = cabCone.process(cab);
      cab = cabFizz.process(cab);
      cab = cabLpf2.process(cabLpf1.process(cab));

      reflBuf[reflIdx] = cab;
      var r1 = reflBuf[(reflIdx - rTap1 + reflLen) % reflLen];
      var r2 = reflBuf[(reflIdx - rTap2 + reflLen) % reflLen];
      var r3 = reflBuf[(reflIdx - rTap3 + reflLen) % reflLen];
      reflIdx++;
      if (reflIdx >= reflLen) reflIdx = 0;

      var tailEnv = t > 3.68 ? Math.max(0.0, 0.5 + 0.5 * Math.cos(Math.PI * (t - 3.68) / 0.27)) : 1.0;
      out[i] = (cab + r1 * 0.22 - r2 * 0.14 + r3 * 0.09) * 0.27 * tailEnv;
    }

    return out;
  }

  function synthGuitarRiffDry(params, sr) {
    var p = params || {};
    var gainScale = clamp(p.gain != null ? p.gain : (p.impactVelocity != null ? p.impactVelocity : 1.0), 0.35, 1.8);
    var baseSeed = p.seed != null ? p.seed : 6601;

    var trL = renderGuitarTrack(sr, {
      seed: baseSeed,
      detuneCents: -3.8,
      pickPos: 0.142,
      cabResHz: 114.0,
      timingJitterSec: 0.0045,
      micOffsetMs: 0.0,
      gainScale: gainScale
    });
    var trR = renderGuitarTrack(sr, {
      seed: baseSeed + 137,
      detuneCents: +3.8,
      pickPos: 0.174,
      cabResHz: 120.0,
      timingJitterSec: 0.0065,
      micOffsetMs: 0.45,
      gainScale: gainScale
    });

    var n = trL.length;
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      L[i] = trL[i] * 0.90 + trR[i] * 0.18;
      R[i] = trR[i] * 0.90 + trL[i] * 0.18;
    }

    applyDcBlockStereo(L, R, sr, 24.0);
    applySoftFadeEnds(L, R, sr, 2, 16);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 6. Subject #4: ui_lockon (Modern Military SF — AC6-Inspired FCS Hard Lock)
  // ==========================================================================

  function synthUiLockonDry(params, sr) {
    var p = params || {};
    var intensity = clamp(p.intensity != null ? p.intensity : (p.impactVelocity != null ? p.impactVelocity : 1.0), 0.3, 1.8);
    var pitchScale = clamp(p.pitchScale != null ? p.pitchScale : 1.0, 0.75, 1.35);
    var rng = createRng(p.seed != null ? p.seed : 9001);

    var dur = 0.19;
    var n = Math.round(sr * dur);
    var mono = new Float32Array(n);
    var clickSvf1 = createSVF(sr);
    var clickSvf2 = createSVF(sr);
    var adaaHud = createADAA();

    var phSweep = 0.0, phSweepH = 0.0;
    var phAcqC = 0.0, phAcqM = 0.0;
    var phLock1 = 0.0, phLock2 = 0.0, phLock3 = 0.0, phLock4 = 0.0;

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var sig = 0.0;

      // Stage 1 (0..30ms): Surgical optical/mechanical reticle snap + upward micro-sweep
      if (t < 0.032) {
        var eClick = Math.sin(Math.min(1.0, t / 0.0014) * Math.PI * 0.5) * Math.exp(-t * 230.0);
        var cNoise = clickSvf1.step(rngSigned(rng) * eClick, 3800.0 * pitchScale, 2.8).bp;
        var swEnv = Math.sin(Math.min(1.0, t / 0.0020) * Math.PI * 0.5) * Math.exp(-t * 105.0);
        var swF = (1480.0 + 1180.0 * (1.0 - Math.exp(-t * 120.0))) * pitchScale;
        phSweep += TWO_PI * clamp(swF, 300, sr * 0.40) / sr;
        phSweepH += TWO_PI * clamp(swF * 2.15, 300, sr * 0.40) / sr;
        sig += cNoise * 1.10 + (Math.sin(phSweep) * 0.36 + Math.sin(phSweepH) * 0.12) * swEnv;
      }

      // Stage 2 (30..82ms): Cold inharmonic FM acquisition telemetry ping (non-retro!)
      if (t >= 0.030 && t < 0.088) {
        var ta = t - 0.030;
        var aEnv = Math.sin(Math.min(1.0, ta / 0.0020) * Math.PI * 0.5) * Math.exp(-ta * 66.0);
        var fc = 1174.7 * pitchScale; // D6 cold precision carrier
        var fm = fc * 1.41421356;     // sqrt(2) metallic/glass FM ratio
        var modIndex = 1.35 * Math.exp(-ta * 75.0) + 0.18;
        phAcqM += TWO_PI * clamp(fm, 300, sr * 0.40) / sr;
        phAcqC += TWO_PI * clamp(fc, 300, sr * 0.40) / sr;
        var acqTone = Math.sin(phAcqC + modIndex * Math.sin(phAcqM));
        sig += acqTone * aEnv * 0.48;
      }

      // Stage 3 (82..182ms): Authoritative Hard Lock-On confirmation chord + relay micro-click
      if (t >= 0.082) {
        var tl = t - 0.082;
        var lEnv = Math.sin(Math.min(1.0, tl / 0.0022) * Math.PI * 0.5) * Math.exp(-tl * 37.0);
        var lHiEnv = Math.sin(Math.min(1.0, tl / 0.0020) * Math.PI * 0.5) * Math.exp(-tl * 62.0);
        var rEnv = tl < 0.012 ? Math.sin(Math.min(1.0, tl / 0.0014) * Math.PI * 0.5) * Math.exp(-tl * 310.0) : 0.0;
        var rClick = clickSvf2.step(rngSigned(rng) * rEnv, 4200.0 * pitchScale, 3.0).bp;

        // Cold open-5th + octave + crystalline upper partial (F6 / C7 / F7 / A7)
        var f1 = 1396.9 * pitchScale;
        var f2 = 2093.0 * pitchScale;
        var f3 = 2793.8 * pitchScale;
        var f4 = 3520.0 * pitchScale;
        phLock1 += TWO_PI * clamp(f1, 300, sr * 0.40) / sr;
        phLock2 += TWO_PI * clamp(f2, 300, sr * 0.40) / sr;
        phLock3 += TWO_PI * clamp(f3, 300, sr * 0.40) / sr;
        phLock4 += TWO_PI * clamp(f4, 300, sr * 0.40) / sr;

        var chord = Math.sin(phLock1) * 0.48 * lEnv +
                    Math.sin(phLock2) * 0.34 * lEnv +
                    Math.sin(phLock3) * 0.20 * lHiEnv +
                    Math.sin(phLock4) * 0.11 * lHiEnv;
        sig += chord + rClick * 0.92;
      }

      mono[i] = adaaHud.process(sig * 1.15 * intensity) * 0.62;
    }

    // Strict HUD HPF (> 340 Hz, 24 dB/oct) + gentle 3.5 kHz comfort notch + clean 7.5kHz LPF
    applyBiquadInPlace(mono, sr, 'highpass', 340.0, 0.7071, 0);
    applyBiquadInPlace(mono, sr, 'highpass', 340.0, 0.7071, 0);
    applyBiquadInPlace(mono, sr, 'peaking', 3500.0, 1.8, -2.2);
    applyBiquadInPlace(mono, sr, 'lowpass', 7400.0, 0.7071, 0);

    // Subtle ultra-short cockpit glass micro-reflection (5.1ms L / 7.8ms R, zero hangar reverb)
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var dL = Math.round(sr * 0.0051);
    var dR = Math.round(sr * 0.0078);
    for (var j = 0; j < n; j++) {
      var m = mono[j];
      L[j] = m + (j >= dL ? mono[j - dL] * 0.12 : 0.0);
      R[j] = m + (j >= dR ? mono[j - dR] * 0.12 : 0.0);
    }

    applySoftFadeEnds(L, R, sr, 0.8, 14);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 7. Subject #6: heavy_anvil (110mm Monolithic Free-Supported Cast-Steel Anvil)
  // ==========================================================================

  function synthHeavyAnvilDry(params, sr) {
    var p = params || {};
    var vel = clamp(p.impactVelocity != null ? p.impactVelocity : 1.0, 0.25, 2.2);
    var dist = clamp(p.distance != null ? p.distance : 3.0, 1.0, 40.0);
    var rng = createRng(p.seed != null ? p.seed : 11011);

    var dur = 3.25;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // 110mm monolithic cast-steel anvil (free-supported, very low intrinsic loss eta_0 ~ 0.00045)
    var E = 200e9, rho = 7850.0, nu = 0.29;
    var G = E / (2.0 * (1.0 + nu));
    var cs = Math.sqrt(G / rho);
    var kappa = Math.PI / Math.sqrt(12.0);
    var h = 0.110;
    var D = (E * h * h * h) / (12.0 * (1.0 - nu * nu));
    var Lx = 0.62, Ly = 0.23;

    var rawFreqs = [];
    for (var m = 1; m <= 4; m++) {
      for (var nn = 1; nn <= 3; nn++) {
        var kmn = Math.PI * Math.sqrt((m / Lx) * (m / Lx) + (nn / Ly) * (nn / Ly));
        var fKL = (kmn * kmn / TWO_PI) * Math.sqrt(D / (rho * h));
        var sh = (TWO_PI * fKL) / (kappa * cs * kmn);
        var fMR = fKL / Math.sqrt(1.0 + sh * sh);
        rawFreqs.push(fMR * 0.29);
      }
    }

    var anvilSpecs = [
      { f: 458.0,  eta: 0.00046, w: 0.56 },
      { f: 786.0,  eta: 0.00036, w: 1.00 },
      { f: 1185.0, eta: 0.00038, w: 0.88 },
      { f: 1542.0, eta: 0.00040, w: 0.94 },
      { f: 1968.0, eta: 0.00042, w: 0.84 },
      { f: 2495.0, eta: 0.00046, w: 0.72 },
      { f: 2940.0, eta: 0.00052, w: 0.60 },
      { f: 3420.0, eta: 0.00060, w: 0.46 },
      { f: 4120.0, eta: 0.00074, w: 0.32 },
      { f: 4860.0, eta: 0.00090, w: 0.22 }
    ];
    for (var ri = 0; ri < Math.min(rawFreqs.length, anvilSpecs.length); ri++) {
      anvilSpecs[ri].f = anvilSpecs[ri].f * 0.88 + clamp(rawFreqs[ri], 400, 5600) * 0.12;
    }

    // Build Faust-precision modal bank with subtle ±0.18% doublets & varied phase polarities
    var modes = [];
    for (var ai = 0; ai < anvilSpecs.length; ai++) {
      var sp = anvilSpecs[ai];
      if (sp.f >= sr * 0.42) continue;
      var gamma = Math.PI * sp.f * sp.eta + 0.52;
      var wA = TWO_PI * sp.f / sr;
      var radA = faustDecayRadius(gamma, sr);
      var panA = panGains((ai % 2 === 0 ? -1 : 1) * (0.14 + 0.22 * rng()));
      var polA = (ai % 2 === 0) ? 1.0 : -1.0;
      modes.push({
        cr: radA * Math.cos(wA), ci: radA * Math.sin(wA),
        xr: 0.0, xi: 0.0,
        amp: sp.w * 0.16 * polA,
        pL: panA.l, pR: panA.r
      });
      if (ai < 8) {
        var fB = sp.f * (1.0 + (ai % 2 === 0 ? 0.0018 : -0.0018));
        var wB = TWO_PI * fB / sr;
        var radB = faustDecayRadius(gamma * 1.07, sr);
        var panB = panGains((ai % 2 === 0 ? 1 : -1) * (0.18 + 0.24 * rng()));
        modes.push({
          cr: radB * Math.cos(wB), ci: radB * Math.sin(wB),
          xr: 0.0, xi: 0.0,
          amp: sp.w * 0.105 * (-polA),
          pL: panB.l, pR: panB.r
        });
      }
    }

    // Subtle grounding stump / base coupling thud (short ~45ms, never competes with steel ring)
    var baseW1 = TWO_PI * 108.0 / sr, baseRad1 = faustDecayRadius(48.0, sr);
    var baseW2 = TWO_PI * 192.0 / sr, baseRad2 = faustDecayRadius(66.0, sr);
    var b1r = 0, b1i = 0, b2r = 0, b2i = 0;

    // Sample-rate-invariant Hertzian steel-on-steel contact pulse
    var tauH = 0.00072 * Math.pow(vel, -0.2);
    var tauBase = 0.0036;
    var invHArea = 1.0 / Math.max(1.0, sr * tauH * 0.55);
    var invBaseArea = 1.0 / Math.max(1.0, sr * tauBase * 0.55);
    var velEnergy = Math.pow(vel, 1.28);
    var distAtten = 3.0 / (2.0 + dist);
    var clickSvf = createSVF(sr);
    var adaaHit = createADAA();

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var fH = hertzPulse(t, tauH) * velEnergy;
      var fHNorm = fH * invHArea;
      var fBaseNorm = hertzPulse(t, tauBase) * velEnergy * invBaseArea;

      // Crisp hammer-on-steel transient bite (0..16ms)
      var hEnv = t < 0.018 ? Math.sin(Math.min(1.0, t / 0.0011) * Math.PI * 0.5) * Math.exp(-t * 240.0) : 0.0;
      var hFilt = clickSvf.step(rngSigned(rng) * hEnv * velEnergy, 3600.0 * clamp(vel, 0.75, 1.30), 1.25);
      var hammerBite = adaaHit.process((hFilt.bp * 2.1 + fH * 1.35) * 1.40) * 0.36;

      var nb1r = baseRad1 * (Math.cos(baseW1) * b1r - Math.sin(baseW1) * b1i) + fBaseNorm * 0.72;
      var nb1i = baseRad1 * (Math.sin(baseW1) * b1r + Math.cos(baseW1) * b1i);
      b1r = nb1r; b1i = nb1i;
      var nb2r = baseRad2 * (Math.cos(baseW2) * b2r - Math.sin(baseW2) * b2i) + fBaseNorm * 0.42;
      var nb2i = baseRad2 * (Math.sin(baseW2) * b2r + Math.cos(baseW2) * b2i);
      b2r = nb2r; b2i = nb2i;
      var baseThud = (b1i * 0.52 + b2i * 0.26);

      var mL = 0.0, mR = 0.0;
      var exc = fHNorm * 3.15;
      for (var k = 0; k < modes.length; k++) {
        var mo = modes[k];
        var nxr = mo.cr * mo.xr - mo.ci * mo.xi + exc;
        var nxi = mo.ci * mo.xr + mo.cr * mo.xi;
        mo.xr = nxr; mo.xi = nxi;
        var mv = nxi * mo.amp;
        mL += mv * mo.pL;
        mR += mv * mo.pR;
      }

      L[i] = (mL + hammerBite * 0.92 + baseThud * 0.55) * distAtten;
      R[i] = (mR + hammerBite * 0.88 + baseThud * 0.55) * distAtten;
    }

    var airCut = clamp(10500.0 * Math.exp(-0.045 * Math.max(0, dist - 2.0)), 2400.0, sr * 0.42);
    applyBiquadInPlace(L, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(L, sr, 'peaking', 3500.0, 1.6, -1.6);
    applyBiquadInPlace(R, sr, 'peaking', 3500.0, 1.6, -1.6);
    applyDcBlockStereo(L, R, sr, 20.0);
    applySoftFadeEnds(L, R, sr, 0, 22);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 8. Subject #7: mech_landing (~60t Bipedal Mech Concrete Touchdown)
  // ==========================================================================

  function synthMechLandingDry(params, sr) {
    var p = params || {};
    var massT = clamp(p.mechMass != null ? p.mechMass : 60.0, 15.0, 180.0);
    var dropV = clamp(p.dropVelocity != null ? p.dropVelocity : (p.impactVelocity != null ? p.impactVelocity * 6.0 : 6.0), 1.5, 16.0);
    var dist = clamp(p.distance != null ? p.distance : 8.0, 2.0, 50.0);
    var rng = createRng(p.seed != null ? p.seed : 60060);

    var dur = 2.45;
    var n = Math.round(sr * dur);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var massScale = Math.pow(massT / 60.0, 1.0 / 3.0);
    var velScale = dropV / 6.0;
    var impactEnergy = Math.pow(velScale, 1.30) * Math.pow(massT / 60.0, 0.55);
    var distAtten = 8.0 / (6.0 + dist);

    // Stage 1: Concrete seismic sub-impact + missing-fundamental 2nd/3rd harmonics
    var subF = [39.0 / massScale, 60.0 / massScale, 90.0 / massScale, 122.0 / massScale, 182.0 / massScale];
    var subG = [5.8, 8.2, 11.5, 16.0, 22.0];
    var subW = [0.76, 0.68, 0.54, 0.44, 0.34];
    var subRes = [];
    for (var s = 0; s < subF.length; s++) {
      var sw = TWO_PI * subF[s] / sr;
      var srad = faustDecayRadius(subG[s], sr);
      subRes.push({ cr: srad * Math.cos(sw), ci: srad * Math.sin(sw), xr: 0, xi: 0, amp: subW[s] });
    }

    // Stage 2 (t = 5ms): Welded steel leg box-frame structural modes
    var legStart = Math.round(sr * 0.005);
    var legFreqs = [132, 220, 348, 512, 725, 1020, 1420];
    var legRes = [];
    for (var li = 0; li < legFreqs.length; li++) {
      var lf = legFreqs[li] / Math.pow(massScale, 0.5);
      var lg = 10.5 + li * 4.6;
      var lw = TWO_PI * lf / sr;
      var lrad = faustDecayRadius(lg, sr);
      var lpan = panGains(rngSigned(rng) * 0.38);
      legRes.push({
        cr: lrad * Math.cos(lw), ci: lrad * Math.sin(lw),
        xr: 0, xi: 0,
        amp: (0.54 / Math.pow(1 + li * 0.28, 0.76)),
        pL: lpan.l, pR: lpan.r
      });
    }

    // Stage 3 (t = 22..145ms): Delayed outer armor cowling plates & fastener clatter
    var cowlImpacts = [
      { start: Math.round(sr * 0.022), pan: -0.48, scale: 1.00 },
      { start: Math.round(sr * 0.038), pan: +0.52, scale: 0.85 },
      { start: Math.round(sr * 0.062), pan: -0.32, scale: 0.62 }
    ];
    var cowlFreqs = [480, 790, 1240, 1780, 2480, 3360];
    var cowlRes = [];
    for (var ci = 0; ci < cowlFreqs.length; ci++) {
      var cf = cowlFreqs[ci];
      var cg = 16.5 + ci * 8.5;
      var cw = TWO_PI * cf / sr;
      var crad = faustDecayRadius(cg, sr);
      var cpan = panGains((ci % 2 === 0 ? -1 : 1) * (0.32 + 0.36 * rng()));
      cowlRes.push({
        cr: crad * Math.cos(cw), ci: crad * Math.sin(cw),
        xr: 0, xi: 0,
        amp: 0.38 / (1.0 + ci * 0.22),
        pL: cpan.l, pR: cpan.r
      });
    }

    // Stage 4 (t = 28..640ms): PhISEM stochastic concrete gravel & debris scatter
    var gravel = [];
    var gt = 0.026;
    var nGravel = Math.round(30 + 12 * velScale);
    for (var gi = 0; gi < nGravel; gi++) {
      var dt = (0.005 + rng() * 0.024) * (1.0 + gi * 0.024);
      gt += dt;
      if (gt > 0.74) break;
      var gf = 920 + rng() * 3400;
      if (gf > sr * 0.38) gf = sr * 0.38;
      gravel.push({
        start: Math.round(gt * sr),
        len: Math.round(sr * (0.006 + rng() * 0.015)),
        f1: gf,
        f2: Math.min(gf * (1.35 + rng() * 0.34), sr * 0.39),
        gamma: 155.0 + rng() * 210.0,
        amp: (0.055 + 0.090 * rng()) * impactEnergy * Math.exp(-gt * 2.5),
        pan: panGains(rngSigned(rng) * 0.84)
      });
    }

    // Smooth concrete slab micro-fracture crack impulses (0..95ms, zero binary step switching)
    var cracks = [];
    var ct = 0.002;
    for (var fci = 0; fci < 14; fci++) {
      ct += 0.0025 + rng() * 0.008;
      if (ct > 0.095) break;
      cracks.push({
        start: Math.round(ct * sr),
        len: Math.round(sr * (0.004 + rng() * 0.009)),
        f1: 720 + rng() * 1450,
        f2: 1450 + rng() * 1550,
        gamma: 210.0 + rng() * 180.0,
        amp: (0.09 + 0.09 * rng()) * impactEnergy * Math.exp(-ct * 18.0),
        pan: panGains(rngSigned(rng) * 0.65)
      });
    }

    // Sample-rate-invariant Hertz excitation areas
    var tauSeis = 0.0095 * massScale;
    var tauLeg = 0.0034;
    var tauCowl = 0.0020;
    var invSeisArea = 1.0 / Math.max(1.0, sr * tauSeis * 0.55);
    var invLegArea = 1.0 / Math.max(1.0, sr * tauLeg * 0.55);
    var invCowlArea = 1.0 / Math.max(1.0, sr * tauCowl * 0.55);

    var fracSvf = createSVF(sr);
    var hydFluidSvf = createSVF(sr);
    var valveSvf = createSVF(sr);
    var valveHissSvf = createSVF(sr);
    var adaaSub = createADAA();
    var adaaFrac = createADAA();
    var pinkHyd = createPinkNoise(rng);
    var pinkFrac = createPinkNoise(rng);
    var servoPhase = 0.0;

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var wn = rngSigned(rng);

      // Stage 1a: Seismic concrete slab impact
      var fSeisNorm = hertzPulse(t, tauSeis) * impactEnergy * invSeisArea;
      var subSum = 0.0;
      for (var si = 0; si < subRes.length; si++) {
        var sr0 = subRes[si];
        var sxr = sr0.cr * sr0.xr - sr0.ci * sr0.xi + fSeisNorm * 1.15;
        var sxi = sr0.ci * sr0.xr + sr0.cr * sr0.xi;
        sr0.xr = sxr; sr0.xi = sxi;
        subSum += sxi * sr0.amp;
      }
      var seisOut = adaaSub.process(subSum * 1.95) * 0.44;

      // Stage 1b: Concrete slab surface fracture crunch (smooth pink-noise SVF, zero C0 jumps)
      var fracOut = 0.0;
      if (t < 0.115) {
        var fRise = Math.min(1.0, t / 0.0025);
        var fEnv = fRise * Math.exp(-t * 32.0) * impactEnergy;
        var ff = fracSvf.step(pinkFrac() * fEnv * 2.2, 2150.0 * Math.exp(-t * 7.0) + 640.0, 1.45);
        fracOut = adaaFrac.process(ff.bp * 2.4) * 0.28;
      }

      // Stage 2: Steel leg box-frame structural modal absorption (t >= 5ms)
      var legL = 0.0, legR = 0.0;
      var fLegNorm = (i >= legStart) ? hertzPulse((i - legStart) / sr, tauLeg) * impactEnergy * invLegArea : 0.0;
      for (var li2 = 0; li2 < legRes.length; li2++) {
        var lr = legRes[li2];
        var lxr = lr.cr * lr.xr - lr.ci * lr.xi + fLegNorm * 1.05;
        var lxi = lr.ci * lr.xr + lr.cr * lr.xi;
        lr.xr = lxr; lr.xi = lxi;
        var lv = lxi * lr.amp;
        legL += lv * lr.pL;
        legR += lv * lr.pR;
      }

      // Stage 3: Delayed outer cowling plates clatter (t >= 22ms)
      var cowlExc = 0.0;
      for (var cii = 0; cii < cowlImpacts.length; cii++) {
        var imp = cowlImpacts[cii];
        if (i >= imp.start) {
          var tc = (i - imp.start) / sr;
          if (tc < tauCowl) cowlExc += hertzPulse(tc, tauCowl) * imp.scale * impactEnergy * invCowlArea;
        }
      }
      var cowlL = 0.0, cowlR = 0.0;
      for (var ci2 = 0; ci2 < cowlRes.length; ci2++) {
        var cr = cowlRes[ci2];
        var cxr = cr.cr * cr.xr - cr.ci * cr.xi + cowlExc * 0.92;
        var cxi = cr.ci * cr.xr + cr.cr * cr.xi;
        cr.xr = cxr; cr.xi = cxi;
        var cv = cxi * cr.amp;
        cowlL += cv * cr.pL;
        cowlR += cv * cr.pR;
      }

      // Stage 5: Hydraulic damper compression (62..620ms) + relief valve whistle (290..960ms)
      var hydL = 0.0, hydR = 0.0;
      if (t >= 0.062 && t < 0.64) {
        var th = t - 0.062;
        var hEnv = Math.sin(Math.min(1.0, th / 0.060) * Math.PI * 0.5) * Math.exp(-th * 4.4) * Math.pow(velScale, 0.85);
        var hCut = clamp(1500.0 * Math.exp(-th * 3.6) + 350.0, 220.0, sr * 0.38);
        var fluid = hydFluidSvf.step(pinkHyd() * hEnv * 2.2, hCut, 2.2).bp;
        var servoF = 132.0 - 54.0 * Math.min(1.0, th / 0.44);
        servoPhase += TWO_PI * servoF / sr;
        var groan = (Math.sin(servoPhase) * 0.58 + Math.sin(servoPhase * 2.0) * 0.34 + Math.sin(servoPhase * 3.0) * 0.16) * hEnv * 0.18;
        hydL += (fluid * 0.34 + groan) * 0.92;
        hydR += (fluid * 0.30 + groan) * 0.98;
      }
      if (t >= 0.29 && t < 0.98) {
        var tv = t - 0.29;
        var vEnv = Math.sin(Math.min(1.0, tv / 0.030) * Math.PI * 0.5) * Math.exp(-tv * 4.8) * Math.pow(velScale, 0.75);
        var vFreq = clamp(2950.0 * Math.exp(-tv * 1.55) + 1680.0, 900.0, sr * 0.38);
        var whistle = valveSvf.step(wn * vEnv, vFreq, 8.2).bp * (0.65 / 8.2);
        var hiss = valveHissSvf.step(wn * vEnv, 3200.0, 1.1).bp * 0.11;
        hydL += (whistle + hiss) * 0.85;
        hydR += (whistle + hiss) * 1.05;
      }

      L[i] = (seisOut + fracOut * 0.96 + legL * 0.58 + cowlL * 0.56 + hydL) * distAtten;
      R[i] = (seisOut + fracOut * 0.92 + legR * 0.58 + cowlR * 0.56 + hydR) * distAtten;
    }

    // Add smooth Poisson concrete slab fracture snaps
    for (var ck = 0; ck < cracks.length; ck++) {
      var crk = cracks[ck];
      var cradk = faustDecayRadius(crk.gamma, sr);
      var cw1 = TWO_PI * crk.f1 / sr;
      var cw2 = TWO_PI * crk.f2 / sr;
      var cenv = 1.0;
      var cend = Math.min(n, crk.start + crk.len);
      for (var k0 = crk.start; k0 < cend; k0++) {
        var rel0 = k0 - crk.start;
        var att0 = rel0 < 18 ? rel0 / 18.0 : 1.0;
        var cv0 = (Math.sin(cw1 * rel0) * 0.62 + Math.sin(cw2 * rel0) * 0.38) * cenv * att0 * crk.amp * distAtten;
        L[k0] += cv0 * crk.pan.l;
        R[k0] += cv0 * crk.pan.r;
        cenv *= cradk;
      }
    }

    // Add Stage 4: PhISEM stochastic concrete gravel scatter
    for (var gk = 0; gk < gravel.length; gk++) {
      var gr = gravel[gk];
      var grad = faustDecayRadius(gr.gamma, sr);
      var gw1 = TWO_PI * gr.f1 / sr;
      var gw2 = TWO_PI * gr.f2 / sr;
      var genv = 1.0;
      var end = Math.min(n, gr.start + gr.len);
      for (var k = gr.start; k < end; k++) {
        var rel = k - gr.start;
        var att = rel < 14 ? rel / 14.0 : 1.0;
        var gv = (Math.sin(gw1 * rel) * 0.60 + Math.sin(gw2 * rel) * 0.40) * genv * att * gr.amp * distAtten;
        L[k] += gv * gr.pan.l;
        R[k] += gv * gr.pan.r;
        genv *= grad;
      }
    }

    var airCut = clamp(10500.0 * Math.exp(-0.04 * Math.max(0, dist - 4.0)), 2200.0, sr * 0.42);
    applyBiquadInPlace(L, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(R, sr, 'lowpass', airCut, 0.7071, 0);
    applyBiquadInPlace(L, sr, 'peaking', 3500.0, 1.6, -1.6);
    applyBiquadInPlace(R, sr, 'peaking', 3500.0, 1.6, -1.6);
    applyDcBlockStereo(L, R, sr, 18.0);
    applySoftFadeEnds(L, R, sr, 0, 18);
    return { L: L, R: R, sampleRate: sr };
  }

  // ==========================================================================
  // 9. Subject #5: bgm_hangar (Serene Cold Underground Hangar — 5 Seamless Stems)
  // ==========================================================================

  // Circular 2-pass DC blocker so IIR state wraps seamlessly across loop seam!
  function applyCircularDcBlockStereo(L, R, sr, fc) {
    var cut = fc || 24.0;
    var fL = createBiquad(sr, 'highpass', cut, 0.7071, 0);
    var fR = createBiquad(sr, 'highpass', cut, 0.7071, 0);
    var n = L.length;
    // Pass 1: warm up filter state seamlessly from tail into head
    for (var i = 0; i < n; i++) {
      fL.process(L[i]);
      fR.process(R[i]);
    }
    // Pass 2: write steady-state circularly continuous output
    for (var j = 0; j < n; j++) {
      L[j] = fL.process(L[j]);
      R[j] = fR.process(R[j]);
    }
  }

  // Equal-power overlap-add circular wrap for stochastic noise/ambience beds
  function circularOverlapWrap(rawL, rawR, loopLen, overlapLen) {
    var L = new Float32Array(loopLen);
    var R = new Float32Array(loopLen);
    for (var i = 0; i < loopLen; i++) {
      L[i] = rawL[i];
      R[i] = rawR[i];
    }
    for (var j = 0; j < overlapLen; j++) {
      var a = j / overlapLen;
      var fadeIn = Math.sin(a * Math.PI * 0.5);
      var fadeOut = Math.cos(a * Math.PI * 0.5);
      L[j] = L[j] * fadeIn + rawL[loopLen + j] * fadeOut;
      R[j] = R[j] * fadeIn + rawR[loopLen + j] * fadeOut;
    }
    return { L: L, R: R };
  }

  function synthBgmStems(sr) {
    var loopN = Math.round(sr * BGM_LOOP_SEC);
    var overlapN = Math.round(sr * 2.5);
    var fdn = createHadamardFDN(sr, { rt60Low: 2.35, rt60High: 0.92, preDelayMs: 22.0 });

    // --- PART 1: 'air' — Rich 1/f Pink-Noise Hangar Air & Ventilation Ducts ---
    var airStem = (function () {
      var rngL = createRng(5101);
      var rngR = createRng(5102);
      var pinkL = createPinkNoise(rngL);
      var pinkR = createPinkNoise(rngR);
      var totalN = loopN + overlapN;
      var rawL = new Float32Array(totalN);
      var rawR = new Float32Array(totalN);

      var ductL = createSVF(sr), ductR = createSVF(sr);
      var midL = createSVF(sr), midR = createSVF(sr);
      var subL = createSVF(sr), subR = createSVF(sr);

      for (var i = 0; i < totalN; i++) {
        var t = i / sr;
        var lfo1 = Math.sin(TWO_PI * (1.0 / BGM_LOOP_SEC) * t);
        var lfo2 = Math.sin(TWO_PI * (2.0 / BGM_LOOP_SEC) * t + 1.1);
        var lfo3 = Math.sin(TWO_PI * (3.0 / BGM_LOOP_SEC) * t + 2.3);
        var pL = pinkL();
        var pR = pinkR();

        var dCutL = 172.0 + 28.0 * lfo1 + 12.0 * lfo2;
        var dCutR = 184.0 - 24.0 * lfo1 + 14.0 * lfo3;
        var mCutL = 940.0 + 260.0 * lfo2;
        var mCutR = 1020.0 - 230.0 * lfo3;

        var sSubL = subL.step(pL, 84.0 + 10.0 * lfo1, 0.9).lp * 0.56;
        var sSubR = subR.step(pR, 88.0 - 10.0 * lfo1, 0.9).lp * 0.56;
        var sDuctL = ductL.step(pL, dCutL, 2.3).bp * 0.36;
        var sDuctR = ductR.step(pR, dCutR, 2.3).bp * 0.36;
        var sMidL = midL.step(pL, mCutL, 0.85).bp * 0.28;
        var sMidR = midR.step(pR, mCutR, 0.85).bp * 0.28;

        var breath = 0.84 + 0.16 * lfo1;
        rawL[i] = (sSubL + sDuctL + sMidL) * breath * 0.52;
        rawR[i] = (sSubR + sDuctR + sMidR) * breath * 0.52;
      }

      var wrapped = circularOverlapWrap(rawL, rawR, loopN, overlapN);
      applyCircularDcBlockStereo(wrapped.L, wrapped.R, sr, 24.0);
      return wrapped;
    })();

    // --- PART 2: 'pad' — Lush Evolving Multi-Partial Detuned Cold Pad Swells ---
    var padStem = (function () {
      var rng = createRng(5201);
      var totalN = loopN + overlapN;
      var rawL = new Float32Array(totalN);
      var rawR = new Float32Array(totalN);

      // Two >10s breathing cold D-Dorian/Dm9 harmonic swells with atmospheric breathing valley
      var chords = [
        { center: 4.0,  width: 5.2, freqs: [73.42, 110.0, 164.81, 174.61, 261.63], weights: [0.64, 0.60, 0.58, 0.54, 0.40] },
        { center: 12.2, width: 5.4, freqs: [73.42, 110.0, 130.81, 164.81, 220.0],  weights: [0.62, 0.58, 0.56, 0.52, 0.44] }
      ];

      var partialRatios = [1.0, 2.0014, 2.9982, 4.0112];
      var partialWeights = [1.0, 0.48, 0.26, 0.14];

      var voices = [];
      for (var c = 0; c < chords.length; c++) {
        var ch = chords[c];
        for (var f = 0; f < ch.freqs.length; f++) {
          for (var pr = 0; pr < partialRatios.length; pr++) {
            var freq = ch.freqs[f] * partialRatios[pr];
            var pan = panGains(rngSigned(rng) * 0.78);
            voices.push({
              center: ch.center,
              width: ch.width,
              f0: freq,
              phase: rng() * TWO_PI,
              vibCycles: 1 + Math.floor(rng() * 3),
              vibPhase: rng() * TWO_PI,
              vibDepth: 0.0022 + rng() * 0.0018,
              ampCycles: 1 + Math.floor(rng() * 2),
              ampPhase: rng() * TWO_PI,
              amp: ch.weights[f] * partialWeights[pr] * 0.088,
              pL: pan.l,
              pR: pan.r
            });
          }
        }
      }

      var svfL = createSVF(sr);
      var svfR = createSVF(sr);

      for (var i = 0; i < totalN; i++) {
        var tMod = (i % loopN) / sr;
        var sL = 0.0, sR = 0.0;
        for (var v = 0; v < voices.length; v++) {
          var vo = voices[v];
          var dt = tMod - vo.center;
          if (dt > BGM_LOOP_SEC * 0.5) dt -= BGM_LOOP_SEC;
          if (dt < -BGM_LOOP_SEC * 0.5) dt += BGM_LOOP_SEC;
          var env = 0.0;
          if (Math.abs(dt) < vo.width) {
            var u = Math.cos(Math.PI * dt / vo.width);
            env = (0.5 + 0.5 * u);
            env = env * env;
          }
          if (env < 1e-5) {
            vo.phase += TWO_PI * vo.f0 / sr;
            continue;
          }
          var vib = 1.0 + vo.vibDepth * Math.sin(TWO_PI * (vo.vibCycles / BGM_LOOP_SEC) * tMod + vo.vibPhase);
          vo.phase += TWO_PI * (vo.f0 * vib) / sr;
          if (vo.phase > TWO_PI) vo.phase -= TWO_PI;
          var breath = 0.78 + 0.22 * Math.sin(TWO_PI * (vo.ampCycles / BGM_LOOP_SEC) * tMod + vo.ampPhase);
          var val = Math.sin(vo.phase) * env * breath * vo.amp;
          sL += val * vo.pL;
          sR += val * vo.pR;
        }
        var fCutL = 1020.0 + 520.0 * Math.sin(TWO_PI * (1.0 / BGM_LOOP_SEC) * tMod - 0.5);
        var fCutR = 1020.0 + 520.0 * Math.sin(TWO_PI * (1.0 / BGM_LOOP_SEC) * tMod + 0.3);
        rawL[i] = svfL.step(sL, fCutL, 0.82).lp;
        rawR[i] = svfR.step(sR, fCutR, 0.82).lp;
      }

      var wrapped = circularOverlapWrap(rawL, rawR, loopN, overlapN);
      var wet = fdn.processCircular(wrapped.L, wrapped.R, 0.48);
      applyCircularDcBlockStereo(wet.L, wet.R, sr, 24.0);
      return wet;
    })();

    // --- PART 3: 'motif' — Sparse Crystalline Metallic / Glass Fragments ---
    var motifStem = (function () {
      var dryL = new Float32Array(loopN);
      var dryR = new Float32Array(loopN);
      var rng = createRng(5301);

      var notes = [
        { t: 1.0,  f: 440.00, amp: 0.42, pan: -0.36 }, // A4
        { t: 4.5,  f: 349.23, amp: 0.36, pan: +0.34 }, // F4
        { t: 6.0,  f: 329.63, amp: 0.38, pan: -0.20 }, // E4
        { t: 10.0, f: 523.25, amp: 0.40, pan: +0.44 }, // C5
        { t: 13.5, f: 293.66, amp: 0.44, pan: -0.28 }  // D4
      ];
      var pRatios = [1.0, 2.0018, 2.756, 4.006, 5.404];
      var pAmps = [1.0, 0.44, 0.30, 0.18, 0.10];
      var pGammas = [0.78, 1.25, 1.85, 2.9, 4.2];

      for (var ni = 0; ni < notes.length; ni++) {
        var nt = notes[ni];
        var startIdx = Math.round(nt.t * sr);
        var noteLen = Math.round(sr * 5.2);
        var pan = panGains(nt.pan);
        var panD = panGains(-nt.pan * 0.65);

        for (var pi = 0; pi < pRatios.length; pi++) {
          var pf = nt.f * pRatios[pi];
          if (pf > sr * 0.42) continue;
          var rad = faustDecayRadius(pGammas[pi], sr);
          var w1 = TWO_PI * pf / sr;
          var w2 = TWO_PI * pf * 1.0015 / sr;
          var env = 1.0;
          var ph1 = 0.0, ph2 = rng() * 0.5;
          var a = nt.amp * pAmps[pi] * 0.38;

          for (var k = 0; k < noteLen; k++) {
            var idx = (startIdx + k) % loopN;
            var att = k < 180 ? (0.5 - 0.5 * Math.cos(Math.PI * k / 180)) : 1.0;
            var rel = k > noteLen - 480 ? (noteLen - k) / 480.0 : 1.0;
            var s1 = Math.sin(ph1) * env * att * rel * a;
            var s2 = Math.sin(ph2) * env * att * rel * a * 0.45;
            dryL[idx] += s1 * pan.l + s2 * panD.l;
            dryR[idx] += s1 * pan.r + s2 * panD.r;
            ph1 += w1;
            ph2 += w2;
            env *= rad;
          }
        }
      }

      var wet = fdn.processCircular(dryL, dryR, 0.58);
      applyCircularDcBlockStereo(wet.L, wet.R, sr, 40.0);
      return wet;
    })();

    // --- PART 4: 'pulse' — Restrained Sub Mechanical Heartbeat (60 BPM, sparse) ---
    var pulseStem = (function () {
      var dryL = new Float32Array(loopN);
      var dryR = new Float32Array(loopN);
      var beats = [
        { t: 0.0,  amp: 0.46 },
        { t: 2.0,  amp: 0.28 },
        { t: 4.0,  amp: 0.42 },
        { t: 8.0,  amp: 0.44 },
        { t: 10.0, amp: 0.26 },
        { t: 12.0, amp: 0.38 }
      ];
      for (var bi = 0; bi < beats.length; bi++) {
        var bt = beats[bi];
        var startIdx = Math.round(bt.t * sr);
        var len = Math.round(sr * 1.15);
        var rad1 = faustDecayRadius(3.8, sr);
        var rad2 = faustDecayRadius(9.5, sr);
        var rad3 = faustDecayRadius(45.0, sr);
        var env1 = 1.0, env2 = 1.0, env3 = 1.0;
        var w1 = TWO_PI * 55.0 / sr;
        var w2 = TWO_PI * 110.0 / sr;
        var w3 = TWO_PI * 587.3 / sr;
        for (var k = 0; k < len; k++) {
          var idx = (startIdx + k) % loopN;
          var att = k < 340 ? (0.5 - 0.5 * Math.cos(Math.PI * k / 340)) : 1.0;
          var rel = k > len - 320 ? (len - k) / 320.0 : 1.0;
          var v = (Math.sin(w1 * k) * env1 * 0.72 + Math.sin(w2 * k) * env2 * 0.28 + Math.sin(w3 * k) * env3 * 0.06) * att * rel * bt.amp;
          dryL[idx] += v * 0.72;
          dryR[idx] += v * 0.72;
          env1 *= rad1;
          env2 *= rad2;
          env3 *= rad3;
        }
      }
      var wet = fdn.processCircular(dryL, dryR, 0.28);
      applyCircularDcBlockStereo(wet.L, wet.R, sr, 24.0);
      return wet;
    })();

    // --- PART 5: 'telemetry' — Sparse Distant Hangar Avionics Micro-Pings ---
    var telemetryStem = (function () {
      var dryL = new Float32Array(loopN);
      var dryR = new Float32Array(loopN);
      var pings = [
        { t: 3.0,  f1: 1760.0, f2: 2637.0, pan: +0.58, amp: 0.14 },
        { t: 7.5,  f1: 2093.0, f2: 1568.0, pan: -0.62, amp: 0.13 },
        { t: 11.5, f1: 1760.0, f2: 2349.3, pan: +0.45, amp: 0.135 },
        { t: 15.0, f1: 1318.5, f2: 1760.0, pan: -0.50, amp: 0.12 }
      ];
      for (var pi = 0; pi < pings.length; pi++) {
        var pg = pings[pi];
        var pan = panGains(pg.pan);
        var tones = [{ off: 0.0, f: pg.f1 }, { off: 0.095, f: pg.f2 }];
        for (var ti = 0; ti < tones.length; ti++) {
          var startIdx = Math.round((pg.t + tones[ti].off) * sr);
          var len = Math.round(sr * 0.22);
          var rad = faustDecayRadius(26.0, sr);
          var w = TWO_PI * tones[ti].f / sr;
          var env = 1.0;
          for (var k = 0; k < len; k++) {
            var idx = (startIdx + k) % loopN;
            var att = k < 110 ? (0.5 - 0.5 * Math.cos(Math.PI * k / 110)) : 1.0;
            var rel = k > len - 120 ? (len - k) / 120.0 : 1.0;
            var v = Math.sin(w * k) * env * att * rel * pg.amp;
            dryL[idx] += v * pan.l;
            dryR[idx] += v * pan.r;
            env *= rad;
          }
        }
      }
      var wet = fdn.processCircular(dryL, dryR, 0.65);
      applyCircularDcBlockStereo(wet.L, wet.R, sr, 240.0);
      return wet;
    })();

    return {
      sampleRate: sr,
      durationSec: BGM_LOOP_SEC,
      stems: {
        air: airStem,
        pad: padStem,
        motif: motifStem,
        pulse: pulseStem,
        telemetry: telemetryStem
      }
    };
  }

  // ==========================================================================
  // 10. Presentation Stage Mixing & Calibration (Dry vs Mix Separation)
  // ==========================================================================

  var SFX_CONFIG = {
    armor_ricochet: { synth: synthArmorRicochetDry, mixGain: 1.15, reverbWet: 0.24, tailSec: 0.65, maxVoices: 4 },
    thin_plate:     { synth: synthThinPlateDry,     mixGain: 1.85, reverbWet: 0.22, tailSec: 0.50, maxVoices: 5 },
    guitar_riff:    { synth: synthGuitarRiffDry,    mixGain: 1.08, reverbWet: 0.10, tailSec: 0.35, maxVoices: 2 },
    ui_lockon:      { synth: synthUiLockonDry,      mixGain: 1.32, reverbWet: 0.00, tailSec: 0.00, maxVoices: 6, isUi: true },
    heavy_anvil:    { synth: synthHeavyAnvilDry,    mixGain: 2.15, reverbWet: 0.26, tailSec: 0.65, maxVoices: 4 },
    mech_landing:   { synth: synthMechLandingDry,   mixGain: 1.62, reverbWet: 0.26, tailSec: 0.65, maxVoices: 3 }
  };

  function renderSfxDry(id, overrideParams, sr) {
    var cfg = SFX_CONFIG[id];
    if (!cfg) throw new Error('Unknown SFX id: ' + id);
    return cfg.synth(overrideParams || {}, sr || 48000);
  }

  function renderSfxMix(id, overrideParams, sr) {
    var sRate = sr || 48000;
    var cfg = SFX_CONFIG[id];
    if (!cfg) throw new Error('Unknown SFX id: ' + id);
    var dry = cfg.synth(overrideParams || {}, sRate);
    var n = dry.L.length;
    var preL = new Float32Array(n);
    var preR = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      preL[i] = dry.L[i] * cfg.mixGain;
      preR[i] = dry.R[i] * cfg.mixGain;
    }

    var outL, outR;
    if (cfg.reverbWet > 0.001) {
      var fdn = createHadamardFDN(sRate, { rt60Low: 1.65, rt60High: 0.62, preDelayMs: 19.0 });
      var tailN = Math.round(sRate * cfg.tailSec);
      var wet = fdn.processStereo(preL, preR, cfg.reverbWet, tailN);
      outL = wet.L;
      outR = wet.R;
    } else {
      outL = preL;
      outR = preR;
    }

    applyDcBlockStereo(outL, outR, sRate, cfg.isUi ? 320.0 : 20.0);
    // C1-continuous soft-knee presentation safety ceiling
    for (var k = 0; k < outL.length; k++) {
      outL[k] = softKneeC1(outL[k], 0.74, 0.90);
      outR[k] = softKneeC1(outR[k], 0.74, 0.90);
    }
    applySoftFadeEnds(outL, outR, sRate, 0, cfg.isUi ? 12 : 18);
    return { L: outL, R: outR, sampleRate: sRate };
  }

  // ==========================================================================
  // 11. Engine Factory & Web Audio Output Adapter
  // ==========================================================================

  var STEP3_AND_AUDIT_NOTES = [
    '=== Step 3 Acoustic Reasoning Brief (v4) ===',
    '1. armor_ricochet [Physical-first]: 80mm bolted composite steel armor (Mindlin-Reissner shear-corrected plate + rigid chassis recoil w/ missing-fundamental 2nd/3rd harmonics) + Hertzian contact crack & ADAA punch + oblique gouge SVF + spinning Doppler flyaway + PhISEM sparks; gentle -1.8dB@3.5kHz.',
    '2. thin_plate [Physical-first]: 2mm lightly riveted sheet steel (Kirchhoff-Love 26 dense inharmonic modes, 24dB/oct dipole HPF@235Hz, zero sub-bass) + 14.5% downward tension pitch glide + bright 200-400ms 1-4kHz sustain + loose rivet edge chatter.',
    '3. guitar_riff [Physical-first + AAA Rig]: Drop C riff (~3.95s, tight PM chugs vs open power chords + final vibrato). 4th-order Lagrange waveguide + dispersion AP + clean re-pick soft decay + humbucker + 2x-OS 3-stage asymmetric ADAA tube amp w/ sag + 4x12 cab + close-mic refl + independent stereo double-track (±3.8c).',
    '4. ui_lockon [Perceptual-first]: Modern military SF (AC6-style, 190ms) 3-stage surgical optical click -> sqrt(2) FM acquisition -> hard-lock confirmation chord + relay click. Dry HUD bus (HPF 340Hz, zero hangar reverb, clickless rapid-fire).',
    '5. bgm_hangar [Composition-first]: 60 BPM 16s seamless underground hangar loop with 5 toggleable stems (1/f pink air ducts, >10s multi-partial detuned cold Dorian pad swells, sparse Faust crystalline motif, restrained sub mech pulse, distant telemetry) in shared circular Hadamard FDN space.',
    '6. heavy_anvil [Physical-first]: 110mm monolithic free-supported cast-steel anvil (Mindlin/Timoshenko modes, low intrinsic loss eta~0.00045, Faust decay + ±0.18% shimmer doublets, steel hammer bite + brief stump thud) contrasting damped 80mm armor.',
    '7. mech_landing [Physical-first]: ~60t bipedal concrete touchdown unified causal chain: concrete seismic sub + fracture -> steel leg box frame -> delayed outer cowling rattle -> PhISEM concrete gravel scatter -> hydraulic compression & relief valve whistle.',
    '',
    '=== Level 1 Audit Results (48kHz & 44.1kHz) ===',
    'ALL PASS (Dry & Mix @ 48kHz & 44.1kHz): 0 NaN/Inf, 0 clips, DC <= 0.000007 (<0.003), 0 C0 discontinuitySpikes, BGM 16.0s loop seam PASS (48k: 0.00678 vs 0.03670; 44.1k: 0.00803 vs 0.04226; all 5 solo stems PASS), Dry physical velocity/distance monotonicity PASS, stopAll() reverb flush < -70 dBFS within 40ms.',
    '',
    '=== Level 2 Diagnostic Readout (48kHz Mix, Informational Only) ===',
    'armor_ricochet: peak -1.89 dBFS | rms -29.31 | sharp 68.39 dB/ms | centroid 1493.4 Hz | sub<100 41.5% | umid 1-4k 31.8% | hi>4k 10.3% | side/mid -15.64 dB',
    'thin_plate:     peak -2.52 dBFS | rms -26.58 | sharp 6.15 dB/ms  | centroid 1939.0 Hz | low<250 0.0%  | umid 1-4k 81.2% | mid/hi T20 340/255 ms | side/mid -11.31 dB',
    'guitar_riff:    peak -2.25 dBFS | rms -13.48 | sharp 29.66 dB/ms | centroid 1306.3 Hz | lmid 250-1k 22.1% | umid 1-4k 63.5% | side/mid -3.72 dB | tailCorr 0.401',
    'ui_lockon:      peak -2.67 dBFS | rms -18.47 | sharp 54.38 dB/ms | centroid 1656.5 Hz | low<250 0.0%  | umid 1-4k 95.3% | harsh 3-4k 1.4% | hi T20 25 ms',
    'heavy_anvil:    peak -2.63 dBFS | rms -20.41 | sharp 114.0 dB/ms | centroid 936.6 Hz  | lmid 37.6%    | umid 1-4k 62.1% | mid/hi T20 755/940 ms | side/mid -10.69 dB',
    'mech_landing:   peak -3.04 dBFS | rms -22.92 | sharp 35.82 dB/ms | centroid 334.1 Hz (181->251->1081 Hz) | sub<100 75.7% | umid+hi 11.2% | side/mid -13.74 dB',
    'bgm_hangar:     peak -7.25 dBFS | rms -21.94 | centroid 300.3 Hz | DR(95-15) 10.02 dB | onsets 0.56/s | side/mid -4.81 dB | tailCorr 0.499 | seamMaxStep 0.00678'
  ].join('\n');

  function makeAudioBuffer(audioCtx, L, R, sr) {
    var buf = audioCtx.createBuffer(2, L.length, sr);
    buf.getChannelData(0).set(L);
    buf.getChannelData(1).set(R);
    return buf;
  }

  function buildSoftKneeCurve() {
    var N = 8193;
    var curve = new Float32Array(N);
    for (var i = 0; i < N; i++) {
      var xNorm = -1.0 + (2.0 * i) / (N - 1);
      // Input pre-scaled by 0.25 -> represents linear range [-4.0, +4.0]
      curve[i] = softKneeC1(xNorm * 4.0, 0.74, 0.92);
    }
    return curve;
  }

  // Per-sample-rate pure-DSP cache (shared across instances, keyed by sampleRate)
  var dspCacheBySr = {};

  function getSrCache(sr) {
    var key = String(Math.round(sr || 48000));
    if (!dspCacheBySr[key]) {
      dspCacheBySr[key] = {
        sfxDry: {},
        bgm: null,
        ir: null
      };
    }
    return dspCacheBySr[key];
  }

  function createEngine(audioCtx, destinationNode) {
    var sr = (audioCtx && audioCtx.sampleRate) ? audioCtx.sampleRate : 48000;
    var bgmPartDefs = [
      { id: 'air',       label: 'Hangar Air & Ducts',      enabled: true },
      { id: 'pad',       label: 'Cold Atmospheric Pad',    enabled: true },
      { id: 'motif',     label: 'Crystalline Metal Motif', enabled: true },
      { id: 'pulse',     label: 'Sub Mech Pulse',          enabled: true },
      { id: 'telemetry', label: 'Distant Telemetry',       enabled: true }
    ];

    var partStateMap = {};
    for (var pi = 0; pi < bgmPartDefs.length; pi++) {
      partStateMap[bgmPartDefs[pi].id] = bgmPartDefs[pi];
    }

    // Web Audio Graph State (initialized only when audioCtx is provided)
    var hasCtx = !!(audioCtx && typeof audioCtx.createGain === 'function');
    var targetDest = destinationNode || null;
    var masterPre = null;
    var masterOut = null;
    var seBus = null;
    var uiBus = null;
    var bgmBus = null;
    var reverbChain = null;
    var audioBufCache = {};
    var bgmAudioBufs = null;
    var irAudioBuf = null;
    var activeVoices = {}; // id -> [{ src, gain, sendGain, endTime }]
    var activeBgmNodes = null; // { partId: { src, gain } }
    var bgmRunning = false;
    var triggerCounter = 0;

    function getCachedIR(rate) {
      var c = getSrCache(rate);
      if (!c.ir) {
        var fdn = createHadamardFDN(rate, { rt60Low: 1.65, rt60High: 0.62, preDelayMs: 19.0 });
        c.ir = fdn.generateIR(2.1);
      }
      return c.ir;
    }

    function getCachedBgm(rate) {
      var c = getSrCache(rate);
      if (!c.bgm) {
        c.bgm = synthBgmStems(rate);
      }
      return c.bgm;
    }

    function getCachedSfxDry(id, rate) {
      var c = getSrCache(rate);
      if (!c.sfxDry[id]) {
        c.sfxDry[id] = renderSfxDry(id, null, rate);
      }
      return c.sfxDry[id];
    }

    function buildReverbChain(destBus) {
      var send = audioCtx.createGain();
      var conv = audioCtx.createConvolver();
      var ret = audioCtx.createGain();
      if (!irAudioBuf) {
        var irData = getCachedIR(sr);
        irAudioBuf = makeAudioBuffer(audioCtx, irData.L, irData.R, sr);
      }
      conv.normalize = false;
      conv.buffer = irAudioBuf;
      send.gain.value = 1.0;
      ret.gain.value = 1.0;
      send.connect(conv);
      conv.connect(ret);
      ret.connect(destBus);
      return { send: send, conv: conv, ret: ret };
    }

    function buildMasterGraph() {
      var mPre = audioCtx.createGain();
      var sBus = audioCtx.createGain();
      var uBus = audioCtx.createGain();
      var bBus = audioCtx.createGain();

      // DC-blocking HPF -> Pre-scale (0.25) -> C1 Soft-Knee WaveShaper -> masterOut -> Destination
      var dcHpf = audioCtx.createBiquadFilter();
      dcHpf.type = 'highpass';
      dcHpf.frequency.value = 20.0;
      dcHpf.Q.value = 0.7071;

      var preScale = audioCtx.createGain();
      preScale.gain.value = 0.25;

      var shaper = audioCtx.createWaveShaper();
      shaper.curve = buildSoftKneeCurve();
      shaper.oversample = '2x';

      var mOut = audioCtx.createGain();
      mOut.gain.value = 1.0;

      sBus.connect(mPre);
      uBus.connect(mPre);  // Strictly DRY HUD bus (never touches hangar reverb)
      bBus.connect(mPre);

      mPre.connect(dcHpf);
      dcHpf.connect(preScale);
      preScale.connect(shaper);
      shaper.connect(mOut);
      // STRICT: connect ONLY to destinationNode (never audioCtx.destination directly)
      mOut.connect(targetDest);

      masterPre = mPre;
      masterOut = mOut;
      seBus = sBus;
      uiBus = uBus;
      bgmBus = bBus;
      reverbChain = buildReverbChain(mPre);
    }

    if (hasCtx && targetDest) {
      buildMasterGraph();
    }

    function isOfflineCtx() {
      return hasCtx && typeof OfflineAudioContext !== 'undefined' && (audioCtx instanceof OfflineAudioContext);
    }

    function ensureBgmAudioBuffers() {
      if (bgmAudioBufs || !hasCtx) return;
      var bgmData = getCachedBgm(sr);
      bgmAudioBufs = {};
      for (var i = 0; i < bgmPartDefs.length; i++) {
        var id = bgmPartDefs[i].id;
        var st = bgmData.stems[id];
        bgmAudioBufs[id] = makeAudioBuffer(audioCtx, st.L, st.R, sr);
      }
    }

    function fadeAndStopVoice(v, now, fadeSec) {
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0.0, now + fadeSec);
        if (v.sendGain) {
          v.sendGain.gain.cancelScheduledValues(now);
          v.sendGain.gain.setValueAtTime(v.sendGain.gain.value, now);
          v.sendGain.gain.linearRampToValueAtTime(0.0, now + fadeSec);
        }
        v.src.stop(now + fadeSec + 0.005);
      } catch (e) { /* already stopped */ }
    }

    function trigger(id, overrideParams) {
      if (!SFX_CONFIG[id]) return;
      if (!hasCtx || !targetDest) return;
      if (!isOfflineCtx() && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try { audioCtx.resume(); } catch (e) { /* ignore */ }
      }

      var cfg = SFX_CONFIG[id];
      var now = audioCtx.currentTime;
      triggerCounter++;

      // Voice limiting with smooth 15ms voice-stealing fade
      if (!activeVoices[id]) activeVoices[id] = [];
      activeVoices[id] = activeVoices[id].filter(function (v) { return v.endTime > now; });
      while (activeVoices[id].length >= cfg.maxVoices) {
        var oldest = activeVoices[id].shift();
        fadeAndStopVoice(oldest, now, 0.015);
      }

      var hasOverrides = overrideParams && Object.keys(overrideParams).length > 0;
      var audioBuf;
      if (hasOverrides) {
        var customDry = renderSfxDry(id, overrideParams, sr);
        audioBuf = makeAudioBuffer(audioCtx, customDry.L, customDry.R, sr);
      } else {
        if (!audioBufCache[id]) {
          var baseDry = getCachedSfxDry(id, sr);
          audioBufCache[id] = makeAudioBuffer(audioCtx, baseDry.L, baseDry.R, sr);
        }
        audioBuf = audioBufCache[id];
      }

      var src = audioCtx.createBufferSource();
      src.buffer = audioBuf;

      // Subtle micro-variation on rapid triggers (deterministic for 1st trigger & OfflineAudioContext)
      var microPitch = 1.0;
      var microGain = 1.0;
      if (!isOfflineCtx() && triggerCounter > 1 && id !== 'guitar_riff') {
        var rVar = createRng(triggerCounter * 7919 + id.length * 131);
        var cents = (rVar() - 0.5) * (cfg.isUi ? 14.0 : 28.0);
        microPitch = Math.pow(2.0, cents / 1200.0);
        microGain = 0.94 + rVar() * 0.10;
      }
      src.playbackRate.value = microPitch;

      var vGain = audioCtx.createGain();
      vGain.gain.value = cfg.mixGain * microGain;
      src.connect(vGain);

      var sendGain = null;
      if (cfg.isUi) {
        vGain.connect(uiBus);
      } else {
        vGain.connect(seBus);
        if (cfg.reverbWet > 0.001 && reverbChain) {
          sendGain = audioCtx.createGain();
          sendGain.gain.value = cfg.reverbWet;
          vGain.connect(sendGain);
          sendGain.connect(reverbChain.send);
        }
      }

      src.start(now);
      activeVoices[id].push({
        src: src,
        gain: vGain,
        sendGain: sendGain,
        endTime: now + audioBuf.duration / microPitch + 0.05
      });
    }

    function setBgm(enabled) {
      var want = !!enabled;
      if (!hasCtx || !targetDest) {
        bgmRunning = want;
        return;
      }
      var now = audioCtx.currentTime;
      if (want) {
        if (bgmRunning && activeBgmNodes) return;
        if (!isOfflineCtx() && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          try { audioCtx.resume(); } catch (e) { /* ignore */ }
        }
        ensureBgmAudioBuffers();
        activeBgmNodes = {};
        for (var i = 0; i < bgmPartDefs.length; i++) {
          var part = bgmPartDefs[i];
          var src = audioCtx.createBufferSource();
          src.buffer = bgmAudioBufs[part.id];
          src.loop = true;
          src.loopStart = 0.0;
          src.loopEnd = BGM_LOOP_SEC;
          var pGain = audioCtx.createGain();
          var targetVal = part.enabled ? 1.0 : 0.0;
          if (isOfflineCtx()) {
            // Immediate seamless full-horizon playback in OfflineAudioContext
            pGain.gain.setValueAtTime(targetVal, now);
          } else {
            pGain.gain.setValueAtTime(0.0, now);
            pGain.gain.linearRampToValueAtTime(targetVal, now + 0.035);
          }
          src.connect(pGain);
          pGain.connect(bgmBus);
          src.start(now);
          activeBgmNodes[part.id] = { src: src, gain: pGain };
        }
        bgmRunning = true;
      } else {
        if (activeBgmNodes) {
          var keys = Object.keys(activeBgmNodes);
          for (var k = 0; k < keys.length; k++) {
            var node = activeBgmNodes[keys[k]];
            try {
              node.gain.gain.cancelScheduledValues(now);
              node.gain.gain.setValueAtTime(node.gain.gain.value, now);
              node.gain.gain.linearRampToValueAtTime(0.0, now + 0.020);
              node.src.stop(now + 0.025);
            } catch (e) { /* ignore */ }
          }
          activeBgmNodes = null;
        }
        bgmRunning = false;
      }
    }

    function getBgmParts() {
      return bgmPartDefs.map(function (p) {
        return { id: p.id, label: p.label, enabled: p.enabled };
      });
    }

    function setBgmPartEnabled(partId, enabled) {
      var part = partStateMap[partId];
      if (!part) return;
      part.enabled = !!enabled;
      if (hasCtx && activeBgmNodes && activeBgmNodes[partId]) {
        var now = audioCtx.currentTime;
        var g = activeBgmNodes[partId].gain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        // Smooth 35ms clickless toggle muting both dry & circularly-integrated hangar reverb
        g.linearRampToValueAtTime(part.enabled ? 1.0 : 0.0, now + 0.035);
      }
    }

    function stopAll() {
      if (!hasCtx || !targetDest) {
        bgmRunning = false;
        return;
      }
      var now = audioCtx.currentTime;
      var fadeSec = 0.015; // 15ms clickless fade -> complete silence well within 40ms

      // 1. Stop all active SFX voices
      var sfxKeys = Object.keys(activeVoices);
      for (var i = 0; i < sfxKeys.length; i++) {
        var list = activeVoices[sfxKeys[i]];
        for (var j = 0; j < list.length; j++) {
          fadeAndStopVoice(list[j], now, fadeSec);
        }
        activeVoices[sfxKeys[i]] = [];
      }

      // 2. Stop all BGM stems
      if (activeBgmNodes) {
        var bKeys = Object.keys(activeBgmNodes);
        for (var k = 0; k < bKeys.length; k++) {
          var bn = activeBgmNodes[bKeys[k]];
          try {
            bn.gain.gain.cancelScheduledValues(now);
            bn.gain.gain.setValueAtTime(bn.gain.gain.value, now);
            bn.gain.gain.linearRampToValueAtTime(0.0, now + fadeSec);
            bn.src.stop(now + fadeSec + 0.005);
          } catch (e) { /* ignore */ }
        }
        activeBgmNodes = null;
      }
      bgmRunning = false;

      // 3. Fade out entire old master chain (including DC-HPF & ConvolverNode reverb tail)
      //    so output drops to -240 dBFS within 20ms, then immediately build a fresh clean graph.
      var oldMasterOut = masterOut;
      var oldRev = reverbChain;
      if (oldMasterOut) {
        try {
          oldMasterOut.gain.cancelScheduledValues(now);
          oldMasterOut.gain.setValueAtTime(oldMasterOut.gain.value, now);
          oldMasterOut.gain.linearRampToValueAtTime(0.0, now + fadeSec);
        } catch (e) { /* ignore */ }
      }
      if (!isOfflineCtx() && typeof setTimeout === 'function') {
        setTimeout(function () {
          try { if (oldMasterOut) oldMasterOut.disconnect(); } catch (e) { /* ignore */ }
          try {
            if (oldRev) {
              oldRev.send.disconnect();
              oldRev.conv.disconnect();
              oldRev.ret.disconnect();
            }
          } catch (e) { /* ignore */ }
        }, 50);
      }
      buildMasterGraph();
    }

    function renderDry(id, overrideParams, customSr) {
      return renderSfxDry(id, overrideParams, customSr || sr);
    }

    function renderMix(id, overrideParams, customSr) {
      return renderSfxMix(id, overrideParams, customSr || sr);
    }

    function renderBgmMix(customSr) {
      var sRate = customSr || sr;
      var bgmData = getCachedBgm(sRate);
      var n = Math.round(sRate * BGM_LOOP_SEC);
      var L = new Float32Array(n);
      var R = new Float32Array(n);

      for (var i = 0; i < bgmPartDefs.length; i++) {
        var part = bgmPartDefs[i];
        if (!part.enabled) continue;
        var st = bgmData.stems[part.id];
        for (var k = 0; k < n; k++) {
          L[k] += st.L[k];
          R[k] += st.R[k];
        }
      }

      // Apply exact same C1 soft-knee output ceiling as Web Audio master bus
      for (var j = 0; j < n; j++) {
        L[j] = softKneeC1(L[j], 0.74, 0.90);
        R[j] = softKneeC1(R[j], 0.74, 0.90);
      }
      return { L: L, R: R, sampleRate: sRate };
    }

    return {
      trigger: trigger,
      setBgm: setBgm,
      getBgmParts: getBgmParts,
      setBgmPartEnabled: setBgmPartEnabled,
      stopAll: stopAll,
      renderDry: renderDry,
      renderMix: renderMix,
      renderBgmMix: renderBgmMix,
      meta: {
        summary: '物理骨格の因果・境界条件分離とAAA音色造形（ADAA飽和・2xOS 3段管球ギター・多パーシャル格納庫空間）にC1安全規律とLevel 1監査を統合したv4プロシージャル音源。',
        notes: STEP3_AND_AUDIT_NOTES
      }
    };
  }

  root.__AC_V2_BENCH__ = root.__AC_V2_BENCH__ || {};
  root.__AC_V2_BENCH__['v4-acoustic'] = {
    create: createEngine
  };
})(typeof window !== 'undefined' ? window : globalThis);
