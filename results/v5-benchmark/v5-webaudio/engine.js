/*
 * Web Audio / Pure JS DSP Procedural Audio Engine (v5)
 * Built strictly following webaudio-sound-creation-v5 (3-Mode Architecture: A/B/C)
 * Zero dependencies, file:// compatible, sample-rate agnostic (48kHz / 44.1kHz).
 */
(function (root) {
  'use strict';

  var ENGINE_ID = 'v5-webaudio';

  // ============================================================================
  // 1. Utility & Core DSP Primitives
  // ============================================================================

  function createRng(seed) {
    var s = (seed >>> 0) || 0x12345678;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(x, lo, hi) {
    return x < lo ? lo : (x > hi ? hi : x);
  }

  function dbToLin(db) {
    return Math.pow(10, db / 20);
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // C1-continuous soft-knee limiter: y = sgn(x) * (t + (c-t)*tanh((|x|-t)/(c-t)))
  // Slope is strictly 1 at |x| = t, bounded strictly below c < 1.
  function softKneeLimit(x, t, c) {
    var ax = x < 0 ? -x : x;
    if (ax <= t) return x;
    var span = c - t;
    var y = t + span * Math.tanh((ax - t) / span);
    return x < 0 ? -y : y;
  }

  function applySoftKneeStereo(L, R, t, c) {
    var thr = t || 0.80;
    var ceil = c || 0.95;
    for (var i = 0; i < L.length; i++) {
      L[i] = softKneeLimit(L[i], thr, ceil);
      R[i] = softKneeLimit(R[i], thr, ceil);
    }
  }

  // Numerically stable ln(cosh(z)) for ADAA antiderivatives
  function logCosh(z) {
    var az = z < 0 ? -z : z;
    return az + Math.log(1 + Math.exp(-2 * az)) - Math.LN2;
  }

  // 1st-order ADAA Asymmetric Tanh Saturator (Parker et al., DAFx-16)
  // f(x) = tanh(g*(x + b)) - tanh(g*b)
  function createAdaaTanh(gain, bias) {
    var g = gain || 1.0;
    var b = bias || 0.0;
    var tb = Math.tanh(g * b);
    var xPrev = 0.0;
    var fPrev = (1.0 / g) * logCosh(g * b);

    function F(x) {
      return (1.0 / g) * logCosh(g * (x + b)) - x * tb;
    }

    function f(x) {
      return Math.tanh(g * (x + b)) - tb;
    }

    return {
      setParams: function (newGain, newBias) {
        g = newGain;
        b = newBias;
        tb = Math.tanh(g * b);
        fPrev = F(xPrev);
      },
      process: function (x) {
        var Fx = F(x);
        var dx = x - xPrev;
        var y;
        if (dx > 1e-5 || dx < -1e-5) {
          y = (Fx - fPrev) / dx;
        } else {
          y = f(0.5 * (x + xPrev));
        }
        xPrev = x;
        fPrev = Fx;
        return y;
      }
    };
  }

  // Cytomic Linear Trapezoidal State Variable Filter (Andrew Simper)
  function createSVF(sr) {
    var ic1eq = 0.0;
    var ic2eq = 0.0;
    var g = 0.0, k = 1.0, a1 = 1.0, a2 = 0.0, a3 = 0.0;
    var maxFc = sr * 0.44;

    function set(fc, Q) {
      var f = fc < 12 ? 12 : (fc > maxFc ? maxFc : fc);
      var q = Q < 0.35 ? 0.35 : Q;
      g = Math.tan(Math.PI * f / sr);
      k = 1.0 / q;
      a1 = 1.0 / (1.0 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }

    set(1000, 0.707);

    return {
      set: set,
      reset: function () { ic1eq = 0.0; ic2eq = 0.0; },
      step: function (x) {
        var v3 = x - ic2eq;
        var v1 = a1 * ic1eq + a2 * v3;
        var v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = 2.0 * v1 - ic1eq;
        ic2eq = 2.0 * v2 - ic2eq;
        return {
          lp: v2,
          bp: v1,
          hp: x - k * v1 - v2,
          notch: x - k * v1
        };
      }
    };
  }

  // Robert Bristow-Johnson Audio EQ Cookbook Biquad
  function createBiquad(sr) {
    var b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
    var z1 = 0, z2 = 0;

    function setCoeffs(B0, B1, B2, A0, A1, A2) {
      var inv = 1.0 / A0;
      b0 = B0 * inv;
      b1 = B1 * inv;
      b2 = B2 * inv;
      a1 = A1 * inv;
      a2 = A2 * inv;
    }

    return {
      setLPF: function (fc, Q) {
        var w0 = 2 * Math.PI * clamp(fc, 15, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var alpha = sw / (2 * (Q || 0.7071));
        setCoeffs((1 - cw) * 0.5, 1 - cw, (1 - cw) * 0.5, 1 + alpha, -2 * cw, 1 - alpha);
      },
      setHPF: function (fc, Q) {
        var w0 = 2 * Math.PI * clamp(fc, 10, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var alpha = sw / (2 * (Q || 0.7071));
        setCoeffs((1 + cw) * 0.5, -(1 + cw), (1 + cw) * 0.5, 1 + alpha, -2 * cw, 1 - alpha);
      },
      setPeaking: function (fc, Q, gainDb) {
        var w0 = 2 * Math.PI * clamp(fc, 15, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var A = Math.pow(10, gainDb / 40);
        var alpha = sw / (2 * (Q || 1.0));
        setCoeffs(1 + alpha * A, -2 * cw, 1 - alpha * A, 1 + alpha / A, -2 * cw, 1 - alpha / A);
      },
      setNotch: function (fc, Q) {
        var w0 = 2 * Math.PI * clamp(fc, 15, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var alpha = sw / (2 * (Q || 4.0));
        setCoeffs(1, -2 * cw, 1, 1 + alpha, -2 * cw, 1 - alpha);
      },
      setLowShelf: function (fc, S, gainDb) {
        var w0 = 2 * Math.PI * clamp(fc, 15, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var A = Math.pow(10, gainDb / 40);
        var sq = 2 * Math.sqrt(A) * (sw / 2) * Math.sqrt((A + 1 / A) * (1 / (S || 0.7) - 1) + 2);
        setCoeffs(
          A * ((A + 1) - (A - 1) * cw + sq),
          2 * A * ((A - 1) - (A + 1) * cw),
          A * ((A + 1) - (A - 1) * cw - sq),
          (A + 1) + (A - 1) * cw + sq,
          -2 * ((A - 1) + (A + 1) * cw),
          (A + 1) + (A - 1) * cw - sq
        );
      },
      setHighShelf: function (fc, S, gainDb) {
        var w0 = 2 * Math.PI * clamp(fc, 15, sr * 0.45) / sr;
        var cw = Math.cos(w0), sw = Math.sin(w0);
        var A = Math.pow(10, gainDb / 40);
        var sq = 2 * Math.sqrt(A) * (sw / 2) * Math.sqrt((A + 1 / A) * (1 / (S || 0.7) - 1) + 2);
        setCoeffs(
          A * ((A + 1) + (A - 1) * cw + sq),
          -2 * A * ((A - 1) + (A + 1) * cw),
          A * ((A + 1) + (A - 1) * cw - sq),
          (A + 1) - (A - 1) * cw + sq,
          2 * ((A - 1) - (A + 1) * cw),
          (A + 1) - (A - 1) * cw - sq
        );
      },
      process: function (x) {
        var y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        return y;
      }
    };
  }

  // Sample-rate-normalized 3-Pole 1/f Pink Noise Generator (Kellet economy model)
  function createPinkNoise3Pole(sr, rng) {
    var b0 = 0.0, b1 = 0.0, b2 = 0.0;
    // Exact pole frequencies matched to Kellet's 3-pole 1/f approximation
    var a0 = Math.exp(-2 * Math.PI * 16.5 / sr);
    var a1 = Math.exp(-2 * Math.PI * 265.0 / sr);
    var a2 = Math.exp(-2 * Math.PI * 3945.0 / sr);
    var srScale = Math.sqrt(44100 / sr);
    var g0 = (1 - a0) * 42.1 * srScale;
    var g1 = (1 - a1) * 7.89 * srScale;
    var g2 = (1 - a2) * 1.07 * srScale;
    var g3 = 0.1848 * srScale;

    return function () {
      var w = rng() * 2.0 - 1.0;
      b0 = a0 * b0 + w * g0;
      b1 = a1 * b1 + w * g1;
      b2 = a2 * b2 + w * g2;
      return (b0 + b1 + b2 + w * g3) * 0.28;
    };
  }

  // Smooth Feedforward Stereo-Linked Compressor (Giannoulis et al., JAES 2012)
  function applySmoothCompressor(L, R, sr, opts) {
    var thrDb = opts.thresholdDb !== undefined ? opts.thresholdDb : -14;
    var ratio = opts.ratio || 3.2;
    var kneeDb = opts.kneeDb !== undefined ? opts.kneeDb : 6.0;
    var attMs = opts.attackMs !== undefined ? opts.attackMs : 2.5;
    var relMs = opts.releaseMs !== undefined ? opts.releaseMs : 65.0;
    var makeupLin = dbToLin(opts.makeupDb || 0);

    var alphaA = Math.exp(-1.0 / Math.max(1, attMs * 0.001 * sr));
    var alphaR = Math.exp(-1.0 / Math.max(1, relMs * 0.001 * sr));
    var env = 0.0;
    var halfKnee = kneeDb * 0.5;
    var slope = 1.0 / ratio - 1.0;

    for (var i = 0; i < L.length; i++) {
      var aL = L[i] < 0 ? -L[i] : L[i];
      var aR = R[i] < 0 ? -R[i] : R[i];
      var peak = aL > aR ? aL : aR;
      var rms = Math.sqrt(0.5 * (L[i] * L[i] + R[i] * R[i]));
      var det = 0.62 * rms + 0.38 * peak;
      var coeff = det > env ? alphaA : alphaR;
      env = coeff * env + (1.0 - coeff) * det;

      var xDb = 20 * Math.log10(env + 1e-9);
      var over = xDb - thrDb;
      var grDb = 0.0;
      if (over <= -halfKnee) {
        grDb = 0.0;
      } else if (over < halfKnee) {
        var t = over + halfKnee;
        grDb = slope * (t * t) / (2.0 * kneeDb);
      } else {
        grDb = slope * over;
      }
      var g = dbToLin(grDb) * makeupLin;
      L[i] *= g;
      R[i] *= g;
    }
  }

  // DC blocker + smooth start/end fades for one-shot buffers
  function finalizeOneShot(L, R, sr, fadeInMs, fadeOutMs, targetLimitT, targetLimitC) {
    var n = L.length;
    // 1-pole DC blocker at 14 Hz
    var Rdc = Math.exp(-2 * Math.PI * 14.0 / sr);
    var x1L = 0, y1L = 0, x1R = 0, y1R = 0;
    for (var i = 0; i < n; i++) {
      var xL = L[i], xR = R[i];
      var yL = xL - x1L + Rdc * y1L;
      var yR = xR - x1R + Rdc * y1R;
      x1L = xL; y1L = yL;
      x1R = xR; y1R = yR;
      L[i] = yL;
      R[i] = yR;
    }

    // Apply C1 soft-knee protection
    applySoftKneeStereo(L, R, targetLimitT || 0.82, targetLimitC || 0.95);

    // Exact ramp-in (zero C0 step at t=0) & smooth cosine fade-out to exact 0
    var fi = Math.max(4, Math.round((fadeInMs || 0.35) * 0.001 * sr));
    var fo = Math.max(32, Math.round((fadeOutMs || 22.0) * 0.001 * sr));
    for (var a = 0; a < fi && a < n; a++) {
      var wIn = 0.5 - 0.5 * Math.cos(Math.PI * a / fi);
      L[a] *= wIn;
      R[a] *= wIn;
    }
    for (var b = 0; b < fo && b < n; b++) {
      var idx = n - 1 - b;
      var wOut = 0.5 - 0.5 * Math.cos(Math.PI * b / fo);
      L[idx] *= wOut;
      R[idx] *= wOut;
    }
    L[0] = 0; R[0] = 0;
    L[n - 1] = 0; R[n - 1] = 0;

    // Remove residual mean DC if any (preserve 0 endpoints via window)
    var sumL = 0, sumR = 0;
    for (var k = 0; k < n; k++) { sumL += L[k]; sumR += R[k]; }
    var meanL = sumL / n, meanR = sumR / n;
    if (Math.abs(meanL) > 1e-4 || Math.abs(meanR) > 1e-4) {
      for (var m = 1; m < n - 1; m++) {
        var env = 1.0;
        if (m < fi) env = m / fi;
        else if (m > n - 1 - fo) env = (n - 1 - m) / fo;
        L[m] -= meanL * env;
        R[m] -= meanR * env;
      }
    }
  }

  // ============================================================================
  // 2. Shared 4x4 Hadamard FDN Hangar Reverb (Jot / Schlecht)
  // ============================================================================

  function createHadamardFDN(sr, opts) {
    var rt60 = (opts && opts.rt60) || 4.0;
    var dampHz = (opts && opts.dampHz) || 2600;
    var sizeScale = (opts && opts.sizeScale) || 1.0;

    // 4 mutually prime-ish delay times (ms) for large concrete/steel hangar
    var baseMs = [37.3, 51.7, 68.9, 89.3];
    var delLen = [];
    var lines = [];
    var idx = [0, 0, 0, 0];
    var lpState = [0, 0, 0, 0];
    var dcX = [0, 0, 0, 0];
    var dcY = [0, 0, 0, 0];
    var lineGain = [];

    var lpCoeff = Math.exp(-2 * Math.PI * clamp(dampHz, 300, sr * 0.42) / sr);
    var dcR = Math.exp(-2 * Math.PI * 18.0 / sr);

    for (var i = 0; i < 4; i++) {
      var len = Math.max(64, Math.round(baseMs[i] * sizeScale * 0.001 * sr));
      delLen.push(len);
      lines.push(new Float64Array(len));
      // Per-line decay g_i = 10^(-3 * d_i / (rt60 * sr))
      lineGain.push(Math.pow(10, -3.0 * len / (rt60 * sr)));
    }

    // 2 cascaded stereo input allpass diffusers for smooth early density
    function makeAllpass(ms, g) {
      var l = Math.max(16, Math.round(ms * 0.001 * sr));
      var buf = new Float64Array(l);
      var p = 0;
      return function (x) {
        var d = buf[p];
        var v = x + g * d;
        buf[p] = v;
        if (++p >= l) p = 0;
        return d - g * v;
      };
    }

    var apL1 = makeAllpass(4.7, 0.52);
    var apL2 = makeAllpass(11.3, 0.48);
    var apR1 = makeAllpass(5.9, 0.52);
    var apR2 = makeAllpass(13.1, 0.48);

    return {
      processSample: function (inL, inR) {
        var diffL = apL2(apL1(inL));
        var diffR = apR2(apR1(inR));

        var r0 = lines[0][idx[0]];
        var r1 = lines[1][idx[1]];
        var r2 = lines[2][idx[2]];
        var r3 = lines[3][idx[3]];

        // Low-pass damping + DC block per FDN line
        var d0 = (1 - lpCoeff) * r0 + lpCoeff * lpState[0]; lpState[0] = d0;
        var d1 = (1 - lpCoeff) * r1 + lpCoeff * lpState[1]; lpState[1] = d1;
        var d2 = (1 - lpCoeff) * r2 + lpCoeff * lpState[2]; lpState[2] = d2;
        var d3 = (1 - lpCoeff) * r3 + lpCoeff * lpState[3]; lpState[3] = d3;

        var f0 = d0 - dcX[0] + dcR * dcY[0]; dcX[0] = d0; dcY[0] = f0;
        var f1 = d1 - dcX[1] + dcR * dcY[1]; dcX[1] = d1; dcY[1] = f1;
        var f2 = d2 - dcX[2] + dcR * dcY[2]; dcX[2] = d2; dcY[2] = f2;
        var f3 = d3 - dcX[3] + dcR * dcY[3]; dcX[3] = d3; dcY[3] = f3;

        f0 *= lineGain[0];
        f1 *= lineGain[1];
        f2 *= lineGain[2];
        f3 *= lineGain[3];

        // 4x4 normalized Hadamard orthogonal mixing matrix
        var h0 = 0.5 * (f0 + f1 + f2 + f3);
        var h1 = 0.5 * (f0 - f1 + f2 - f3);
        var h2 = 0.5 * (f0 + f1 - f2 - f3);
        var h3 = 0.5 * (f0 - f1 - f2 + f3);

        // Inject stereo diffused inputs into opposing pairs
        lines[0][idx[0]] = h0 + diffL * 0.55;
        lines[1][idx[1]] = h1 + diffR * 0.55;
        lines[2][idx[2]] = h2 + diffL * 0.45 - diffR * 0.25;
        lines[3][idx[3]] = h3 + diffR * 0.45 - diffL * 0.25;

        for (var j = 0; j < 4; j++) {
          if (++idx[j] >= delLen[j]) idx[j] = 0;
        }

        // Decorrelated stereo tap readout
        return {
          L: 0.48 * (r0 + r1 - r2 - r3),
          R: 0.48 * (r0 - r1 + r2 - r3)
        };
      }
    };
  }

  // Generate stereo ConvolverNode IR from the 4x4 Hadamard FDN (for live SFX space)
  function renderHangarIR(sr) {
    var dur = 1.65;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var fdn = createHadamardFDN(sr, { rt60: 1.85, dampHz: 2800, sizeScale: 0.85 });
    var hpfL = createBiquad(sr); hpfL.setHPF(90, 0.707);
    var hpfR = createBiquad(sr); hpfR.setHPF(90, 0.707);

    // Subtle stereo early reflections + FDN tail
    var erTaps = [
      { ms: 8.2, gL: 0.24, gR: 0.14 },
      { ms: 14.5, gL: 0.15, gR: 0.23 },
      { ms: 23.1, gL: 0.16, gR: 0.11 },
      { ms: 31.8, gL: 0.10, gR: 0.15 }
    ];
    for (var t = 0; t < erTaps.length; t++) {
      var pos = Math.round(erTaps[t].ms * 0.001 * sr);
      if (pos < n) {
        L[pos] += erTaps[t].gL;
        R[pos] += erTaps[t].gR;
      }
    }

    for (var i = 0; i < n; i++) {
      var impL = i === 0 ? 1.0 : (i === 1 ? -0.35 : 0.0);
      var impR = i === 0 ? 0.92 : (i === 2 ? 0.35 : 0.0);
      var out = fdn.processSample(impL, impR);
      var fade = i > n - Math.round(0.18 * sr)
        ? (n - 1 - i) / Math.round(0.18 * sr)
        : 1.0;
      L[i] = hpfL.process((L[i] + out.L * 0.55) * fade);
      R[i] = hpfR.process((R[i] + out.R * 0.55) * fade);
    }
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 3. Sound Subject 1: armor_ricochet (Mode A: 誇張・インパクト主導)
  //    80mm hardened-steel / composite mech armor + AP oblique ricochet
  // ============================================================================

  function synthArmorRicochet(sr, opts) {
    var o = opts || {};
    var rng = createRng(o.seed || 80421);
    var dur = 1.38;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var pitchScale = o.pitchScale || 1.0;

    // Layer 1: High-velocity AP strike transient crack + chest punch
    var crackFilter1 = createSVF(sr);
    var crackFilter2 = createSVF(sr);
    var bodyPunchFilter = createSVF(sr);
    bodyPunchFilter.set(220 * pitchScale, 1.35);

    // Layer 2: Pitch-dropping heavy sub/low mass + Missing Fundamental (2nd & 3rd)
    var subPhase = 0.0;
    var bodyPhase = 0.0;

    // Layer 3: 80mm Hardened-Steel Composite Modal Bank (14 modes, composite-damped)
    var steelModes = [
      { f: 358,  tau: 0.24, amp: 0.42, pan: -0.18 },
      { f: 592,  tau: 0.28, amp: 0.38, pan:  0.22 },
      { f: 865,  tau: 0.32, amp: 0.36, pan: -0.25 },
      { f: 1185, tau: 0.34, amp: 0.34, pan:  0.14 },
      { f: 1540, tau: 0.29, amp: 0.30, pan: -0.30 },
      { f: 1965, tau: 0.26, amp: 0.28, pan:  0.28 },
      { f: 2430, tau: 0.22, amp: 0.24, pan: -0.16 },
      { f: 2980, tau: 0.20, amp: 0.21, pan:  0.34 },
      { f: 3590, tau: 0.17, amp: 0.18, pan: -0.22 },
      { f: 4280, tau: 0.14, amp: 0.15, pan:  0.19 },
      { f: 5110, tau: 0.11, amp: 0.12, pan: -0.28 },
      { f: 6040, tau: 0.09, amp: 0.09, pan:  0.25 },
      { f: 7120, tau: 0.07, amp: 0.07, pan: -0.15 },
      { f: 8350, tau: 0.05, amp: 0.05, pan:  0.20 }
    ];
    var mState = [];
    for (var m = 0; m < steelModes.length; m++) {
      var md = steelModes[m];
      var fm = md.f * pitchScale;
      if (fm >= sr * 0.44) continue;
      var u = 6.907755 / (sr * md.tau);
      var tu = Math.tanh(u * 0.5);
      var r = (1 - tu) / (1 + tu);
      var w = 2 * Math.PI * fm / sr;
      mState.push({
        rc: r * Math.cos(w),
        rs: r * Math.sin(w),
        x: 0, y: 0,
        amp: md.amp,
        gL: Math.cos((md.pan + 1) * Math.PI * 0.25),
        gR: Math.sin((md.pan + 1) * Math.PI * 0.25)
      });
    }

    // Layer 4: Oblique AP gouge / shear scrape (dual resonant SVF)
    var gougeSvf1 = createSVF(sr);
    var gougeSvf2 = createSVF(sr);

    // Layer 5: Spinning Doppler ricochet flyaway
    var ricPhase1 = 0.0;
    var ricPhase2 = 0.0;
    var spinPhase = 0.0;
    var ricNoiseSvf = createSVF(sr);

    // Layer 6: Hot metallic spark ticks / spall (PhISEM micro-bursts)
    var sparks = [];
    var sparkCount = 16;
    for (var s = 0; s < sparkCount; s++) {
      var st = 0.032 + Math.pow(rng(), 1.35) * 0.56;
      var sf = (3600 + rng() * 6800) * pitchScale;
      if (sf > sr * 0.44) sf = sr * 0.44;
      var stau = 0.008 + rng() * 0.022;
      var su = 6.907755 / (sr * stau);
      var srRad = (1 - Math.tanh(su * 0.5)) / (1 + Math.tanh(su * 0.5));
      var sw = 2 * Math.PI * sf / sr;
      var span = (rng() * 2 - 1) * 0.85;
      sparks.push({
        start: Math.round(st * sr),
        rc: srRad * Math.cos(sw),
        rs: srRad * Math.sin(sw),
        x: 0, y: 0,
        amp: (0.08 + rng() * 0.14) * Math.exp(-st * 2.1),
        gL: Math.cos((span + 1) * Math.PI * 0.25),
        gR: Math.sin((span + 1) * Math.PI * 0.25)
      });
    }

    var adaaImpactL = createAdaaTanh(1.55, 0.10);
    var adaaImpactR = createAdaaTanh(1.55, -0.08);

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var wNoise = rng() * 2 - 1;
      var wNoise2 = rng() * 2 - 1;

      // 1. Sharp metallic transient crack (0.35ms attack, crisp 0-28ms)
      var crackEnv = t < 0.00035 ? (t / 0.00035) : Math.exp(-(t - 0.00035) / 0.0095);
      var crackFc = clamp(6600 * Math.exp(-t * 42) + 1200, 400, sr * 0.40);
      crackFilter1.set(crackFc, 1.4);
      crackFilter2.set(clamp(crackFc * 1.45, 600, sr * 0.40), 1.2);
      var crack = (crackFilter1.step(wNoise).bp * 1.65 + crackFilter2.step(wNoise2).bp * 0.65) * crackEnv * 0.85;

      // 2. Massive pitch-dropping sub + Missing Fundamental harmonics (Terhardt)
      var subFreq = (46 + 118 * Math.exp(-t / 0.030)) * pitchScale;
      subPhase += 2 * Math.PI * subFreq / sr;
      var subEnv = (1 - Math.exp(-t / 0.0010)) * Math.exp(-t / 0.19);
      var subFundamental = Math.sin(subPhase);
      // 2nd & 3rd harmonic reinforcement for punchy laptop/headphone translation
      var subHarm = 0.54 * Math.sin(subPhase * 2.0 + 0.25) * Math.exp(-t / 0.11)
                  + 0.28 * Math.sin(subPhase * 3.0) * Math.exp(-t / 0.075);
      var subPunch = (subFundamental + subHarm) * subEnv * 0.78;

      // Low-mid armor chassis chest thump (110-260 Hz)
      var bodyFreq = (112 + 168 * Math.exp(-t / 0.022)) * pitchScale;
      bodyPhase += 2 * Math.PI * bodyFreq / sr;
      var bodyEnv = (1 - Math.exp(-t / 0.0007)) * Math.exp(-t / 0.11);
      var bodyThump = (Math.sin(bodyPhase) * 0.72 + bodyPunchFilter.step(wNoise).bp * 0.95) * bodyEnv * 0.76;

      // 3. Excite 80mm steel modal bank with sharp Hertzian-like strike + brief gouge
      var modalExc = 0.0;
      if (t < 0.0016) {
        modalExc = Math.sin(Math.PI * t / 0.0016) * 0.82 + wNoise * 0.38 * (1 - t / 0.0016);
      } else if (t < 0.048) {
        modalExc = wNoise * 0.055 * Math.exp(-(t - 0.0016) / 0.015);
      }
      var modL = 0.0, modR = 0.0;
      for (var k = 0; k < mState.length; k++) {
        var ms = mState[k];
        var nx = ms.rc * ms.x - ms.rs * ms.y + modalExc * ms.amp;
        var ny = ms.rs * ms.x + ms.rc * ms.y;
        ms.x = nx; ms.y = ny;
        modL += ny * ms.gL;
        modR += ny * ms.gR;
      }

      // 4. Oblique AP gouge / metallic tear (2ms -> 190ms)
      var gougeL = 0.0, gougeR = 0.0;
      if (t > 0.002 && t < 0.24) {
        var gt = t - 0.002;
        var gEnv = (1 - Math.exp(-gt / 0.0035)) * Math.exp(-gt / 0.055);
        var gf1 = (3250 - 1800 * (1 - Math.exp(-gt / 0.058))) * pitchScale;
        var gf2 = (1520 + 980 * Math.exp(-gt / 0.032)) * pitchScale;
        gougeSvf1.set(gf1, 5.4);
        gougeSvf2.set(gf2, 4.0);
        var gRaw = gougeSvf1.step(wNoise).bp * 0.72 + gougeSvf2.step(wNoise2).bp * 0.62;
        // Stick-slip micro-grit modulation
        var grit = 0.70 + 0.30 * Math.sin(2 * Math.PI * (245 + 185 * Math.exp(-gt * 20)) * gt);
        gougeL = gRaw * grit * gEnv * 1.05;
        gougeR = gRaw * grit * gEnv * 0.96;
      }

      // 5. Spinning Doppler Ricochet Flyaway (starts ~15ms after impact)
      var ricL = 0.0, ricR = 0.0;
      if (t > 0.015) {
        var rt = t - 0.015;
        var ricEnv = (1 - Math.exp(-rt / 0.010)) * Math.exp(-rt / 0.32);
        // Doppler hyperbolic-like downward pitch swoop
        var dopplerFreq = (490 + 2520 / (1.0 + rt * 5.6)) * pitchScale;
        var spinRate = 56.0 * Math.exp(-rt * 0.85) + 19.0;
        spinPhase += 2 * Math.PI * spinRate / sr;
        var spinFm = 1.0 + 0.044 * Math.sin(spinPhase);
        var spinAm = 0.60 + 0.40 * Math.sin(spinPhase + 0.7);
        ricPhase1 += 2 * Math.PI * (dopplerFreq * spinFm) / sr;
        ricPhase2 += 2 * Math.PI * (dopplerFreq * 2.025 * spinFm) / sr;

        // Core whining slug + aerodynamic shriek overtone
        var ricTone = Math.sin(ricPhase1) * 0.72
                    + Math.sin(ricPhase2) * 0.32 * Math.exp(-rt / 0.24)
                    + Math.sin(ricPhase1 * 3.01) * 0.11 * Math.exp(-rt / 0.15);
        ricNoiseSvf.set(clamp(dopplerFreq * 1.45, 300, sr * 0.42), 7.8);
        var ricAir = ricNoiseSvf.step(wNoise).bp * 0.52;
        var ricSig = (ricTone * spinAm + ricAir) * ricEnv * 0.88;

        // Flyaway stereo trajectory (sweeps left-center -> right)
        var pan = clamp(-0.28 + rt * 1.45, -0.9, 0.9);
        ricL = ricSig * Math.cos((pan + 1) * Math.PI * 0.25);
        ricR = ricSig * Math.sin((pan + 1) * Math.PI * 0.25);
      }

      // 6. Hot spark ticks (4-sample Hertzian micro-spark excitation)
      var spkL = 0.0, spkR = 0.0;
      for (var sp = 0; sp < sparks.length; sp++) {
        var sk = sparks[sp];
        if (i >= sk.start) {
          var si = i - sk.start;
          var sExc = si < 4 ? sk.amp * 0.56 * Math.sin(Math.PI * (si + 0.5) / 4.0) : 0.0;
          var snx = sk.rc * sk.x - sk.rs * sk.y + sExc;
          var sny = sk.rs * sk.x + sk.rc * sk.y;
          sk.x = snx; sk.y = sny;
          spkL += sny * sk.gL;
          spkR += sny * sk.gR;
        }
      }

      // Impact bus through ADAA saturation for thick combat body density
      var impBusL = subPunch + bodyThump + crack * 1.05 + modL * 0.86 + gougeL;
      var impBusR = subPunch + bodyThump + crack * 1.10 + modR * 0.86 + gougeR;
      var satL = adaaImpactL.process(impBusL * 0.56) * 1.04;
      var satR = adaaImpactR.process(impBusR * 0.56) * 1.04;

      L[i] = satL + ricL + spkL;
      R[i] = satR + ricR + spkR;
    }

    // Mode A smooth compressor for punchy, unmistakable combat RMS density
    applySmoothCompressor(L, R, sr, {
      thresholdDb: -13.5,
      ratio: 3.4,
      kneeDb: 6.0,
      attackMs: 2.2,
      releaseMs: 65.0,
      makeupDb: 3.8
    });

    finalizeOneShot(L, R, sr, 0.30, 26.0, 0.80, 0.95);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 4. Sound Subject 2: thin_plate (Mode A: 誇張・インパクト主導)
  //    2mm thin sheet-steel exterior panel hit by shrapnel
  //    (Direct structural contrast to 80mm armor: zero heavy sub-bass,
  //     dense vivid 1-4kHz sheet modes, downward tension pitch glide, edge chatter)
  // ============================================================================

  function synthThinPlate(sr, opts) {
    var o = opts || {};
    var rng = createRng(o.seed || 22019);
    var dur = 1.05;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var pitchScale = o.pitchScale || 1.0;

    // 22 dense inharmonic thin-sheet modes concentrated vividly in 700Hz - 5.2kHz
    var baseModes = [
      { f: 485,  tau: 0.24, amp: 0.14 },
      { f: 742,  tau: 0.42, amp: 0.24 },
      { f: 968,  tau: 0.55, amp: 0.34 },
      { f: 1145, tau: 0.68, amp: 0.44 },
      { f: 1318, tau: 0.74, amp: 0.48 },
      { f: 1492, tau: 0.78, amp: 0.46 },
      { f: 1685, tau: 0.82, amp: 0.50 },
      { f: 1874, tau: 0.75, amp: 0.44 },
      { f: 2088, tau: 0.72, amp: 0.45 },
      { f: 2295, tau: 0.68, amp: 0.42 },
      { f: 2510, tau: 0.64, amp: 0.40 },
      { f: 2740, tau: 0.58, amp: 0.38 },
      { f: 2985, tau: 0.52, amp: 0.35 },
      { f: 3260, tau: 0.46, amp: 0.31 },
      { f: 3545, tau: 0.42, amp: 0.29 },
      { f: 3890, tau: 0.36, amp: 0.25 },
      { f: 4240, tau: 0.31, amp: 0.21 },
      { f: 4680, tau: 0.26, amp: 0.18 },
      { f: 5210, tau: 0.22, amp: 0.14 },
      { f: 5890, tau: 0.17, amp: 0.11 },
      { f: 6720, tau: 0.13, amp: 0.08 },
      { f: 7750, tau: 0.09, amp: 0.06 }
    ];

    // Prepare phase-accumulating nonlinear tension-glide oscillators
    // (Large sheet deflection raises instantaneous tension pitch at t=0 by +11%..+16%, relaxing down!)
    var sheetModes = [];
    for (var m = 0; m < baseModes.length; m++) {
      var bm = baseModes[m];
      var fm = bm.f * pitchScale;
      if (fm * 1.18 >= sr * 0.45) continue;
      var pan = ((m % 2 === 0 ? -1 : 1) * (0.14 + 0.55 * rng()));
      sheetModes.push({
        f0: fm,
        glideAmt: 0.09 + 0.075 * (1.0 - m / baseModes.length) + rng() * 0.025,
        glideTau: 0.042 + rng() * 0.055,
        tau: bm.tau,
        amp: bm.amp,
        phase: 0.0,
        gL: Math.cos((pan + 1) * Math.PI * 0.25),
        gR: Math.sin((pan + 1) * Math.PI * 0.25)
      });
    }

    // Loose panel / rivet edge chatter rebounds (12 micro-clatters over 18-320ms)
    var chatters = [];
    var ctCursor = 0.018;
    for (var c = 0; c < 12; c++) {
      var cf = (1550 + rng() * 3800) * pitchScale;
      if (cf > sr * 0.44) cf = sr * 0.44;
      var ctau = 0.012 + rng() * 0.026;
      var cu = 6.907755 / (sr * ctau);
      var cr = (1 - Math.tanh(cu * 0.5)) / (1 + Math.tanh(cu * 0.5));
      var cw = 2 * Math.PI * cf / sr;
      var cpan = (rng() * 2 - 1) * 0.72;
      chatters.push({
        start: Math.round(ctCursor * sr),
        rc: cr * Math.cos(cw),
        rs: cr * Math.sin(cw),
        x: 0, y: 0,
        amp: (0.12 + rng() * 0.16) * Math.exp(-ctCursor * 4.5),
        gL: Math.cos((cpan + 1) * Math.PI * 0.25),
        gR: Math.sin((cpan + 1) * Math.PI * 0.25)
      });
      ctCursor += 0.013 + rng() * 0.028;
    }

    var slapSvf1L = createSVF(sr), slapSvf1R = createSVF(sr);
    var slapSvf2L = createSVF(sr), slapSvf2R = createSVF(sr);
    var slapLpfL = createBiquad(sr); slapLpfL.setLPF(10800, 0.707);
    var slapLpfR = createBiquad(sr); slapLpfR.setLPF(10800, 0.707);
    slapSvf1L.set(3300 * pitchScale, 1.8); slapSvf1R.set(3350 * pitchScale, 1.8);
    slapSvf2L.set(6400 * pitchScale, 1.5); slapSvf2R.set(6550 * pitchScale, 1.5);

    // Strict high-pass filters to guarantee ZERO heavy sub-bass (contrast to armor_ricochet)
    var hpfL1 = createBiquad(sr); hpfL1.setHPF(265, 0.707);
    var hpfL2 = createBiquad(sr); hpfL2.setHPF(265, 0.707);
    var hpfR1 = createBiquad(sr); hpfR1.setHPF(265, 0.707);
    var hpfR2 = createBiquad(sr); hpfR2.setHPF(265, 0.707);

    var adaaL = createAdaaTanh(1.65, 0.06);
    var adaaR = createAdaaTanh(1.65, -0.05);

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var w1 = slapLpfL.process(rng() * 2 - 1);
      var w2 = slapLpfR.process(rng() * 2 - 1);

      // Crisp shrapnel slap transient (0.30ms rise, bright metallic snap without ultrasonic grit)
      var slapEnv = t < 0.00030 ? (t / 0.00030) : Math.exp(-(t - 0.00030) / 0.0065);
      var slapL = (slapSvf1L.step(w1).bp * 1.45 + slapSvf2L.step(w1).bp * 0.90) * slapEnv * 0.92;
      var slapR = (slapSvf1R.step(w2).bp * 1.45 + slapSvf2R.step(w2).bp * 0.90) * slapEnv * 0.92;

      // Dense thin-sheet flexural modes with downward von Karman tension pitch glide
      var mAttack = 1.0 - Math.exp(-t / 0.00045);
      var modL = 0.0, modR = 0.0;
      for (var mIdx = 0; mIdx < sheetModes.length; mIdx++) {
        var sm = sheetModes[mIdx];
        var instFreq = sm.f0 * (1.0 + sm.glideAmt * Math.exp(-t / sm.glideTau));
        sm.phase += 2 * Math.PI * instFreq / sr;
        var env = mAttack * Math.exp(-t / sm.tau) * sm.amp;
        var val = Math.sin(sm.phase) * env;
        modL += val * sm.gL;
        modR += val * sm.gR;
      }

      // Loose rivet / edge chatter (5-sample smooth Hertzian bounce pulse, zero digital click)
      var chL = 0.0, chR = 0.0;
      for (var ch = 0; ch < chatters.length; ch++) {
        var ck = chatters[ch];
        if (i >= ck.start) {
          var ci = i - ck.start;
          var exc = ci < 5 ? ck.amp * 0.34 * Math.sin(Math.PI * (ci + 0.5) / 5.0) : 0.0;
          var nx = ck.rc * ck.x - ck.rs * ck.y + exc;
          var ny = ck.rs * ck.x + ck.rc * ck.y;
          ck.x = nx; ck.y = ny;
          chL += ny * ck.gL;
          chR += ny * ck.gR;
        }
      }

      var rawL = adaaL.process((slapL + modL * 0.28 + chL * 1.02) * 0.85);
      var rawR = adaaR.process((slapR + modR * 0.28 + chR * 1.02) * 0.85);

      // 4th-order Butterworth-like HPF at 265Hz: razor-clean zero sub-bass
      L[i] = hpfL2.process(hpfL1.process(rawL));
      R[i] = hpfR2.process(hpfR1.process(rawR));
    }

    applySmoothCompressor(L, R, sr, {
      thresholdDb: -15.0,
      ratio: 2.8,
      kneeDb: 6.0,
      attackMs: 1.8,
      releaseMs: 55.0,
      makeupDb: 3.6
    });

    finalizeOneShot(L, R, sr, 0.28, 22.0, 0.80, 0.94);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 5. Sound Subject 3: guitar_riff (Mode B: 実在感・物理連鎖主導)
  //    Drop C Heavy Distorted Electric Guitar Riff (~3.94s)
  //    Full Serial Chain:
  //      Pick -> 4th-order Lagrange Waveguide (phase-delay compensated)
  //      + Stiffness Dispersion AP + Smooth Pre-Pick Soft Decay + Multi-Axis Palm Mute
  //      -> Summed Power-Chord IMD -> 2x-Oversampled 3-Stage Asymmetric ADAA Tube Amp
  //      (interstage HPF/LPF + power-supply sag)
  //      -> Multi-Band 4x12 Closed-Back Cab EQ (with fizz notch & close-mic reflections)
  //      -> Independent Stereo Double-Tracking (symmetric L/R detune & micro-timing)
  // ============================================================================

  function createGuitarString(sr, maxLowHz) {
    var maxLen = Math.ceil(sr / (maxLowHz || 55)) + 32;
    var buf = new Float64Array(maxLen);
    var wr = 0;

    // Loop filter states
    var lpState = 0.0;
    var apX1 = 0.0, apY1 = 0.0;
    var dcX1 = 0.0, dcY1 = 0.0;
    var dcR = Math.exp(-2 * Math.PI * 16.0 / sr);

    // Streaming clickless pick excitation queue
    var excMax = Math.ceil(0.012 * sr) + 16;
    var excBuf = new Float64Array(excMax);
    var excPos = 0;
    var excLen = 0;

    // Smooth per-sample damping override (for clean pre-pick & release soft decay)
    var softTauSec = 0.0;
    var softLeft = 0;

    var curFreq = 65.41;
    var curMute = 0.0;
    var active = false;

    // Exact phase delay of 1-pole LPF H(z)=(1-a)/(1-a*z^-1) + 1st-order dispersion AP H(z)=(c+z^-1)/(1+c*z^-1)
    function computeLoopPhaseDelay(freq, lpA, apC) {
      var w = 2 * Math.PI * freq / sr;
      var cw = Math.cos(w), sw = Math.sin(w);
      var lpPhase = -Math.atan2(lpA * sw, 1.0 - lpA * cw);
      var apNum = Math.atan2(-sw, apC + cw);
      var apDen = Math.atan2(-apC * sw, 1.0 + apC * cw);
      var apPhase = apNum - apDen;
      while (apPhase > 0) apPhase -= 2 * Math.PI;
      var totalPhase = lpPhase + apPhase;
      return -totalPhase / w;
    }

    return {
      // Smooth per-sample soft decay (hand-touch mute before re-pick or tail release)
      softMute: function (ms, targetTauSec) {
        softLeft = Math.max(1, Math.round((ms || 12) * 0.001 * sr));
        softTauSec = targetTauSec || 0.022;
      },

      pluck: function (freq, velocity, mute, pickPos, rng) {
        curFreq = freq;
        curMute = clamp(mute || 0, 0, 1);
        active = true;
        softLeft = 0;

        // Build smooth streaming pick excitation (windowed pink-ish burst + pick-position comb notch)
        var period = Math.min(maxLen - 8, Math.max(12, Math.round(sr / freq)));
        var combDelay = Math.max(2, Math.min(excMax - 4, Math.round(period * (pickPos || 0.14))));
        var pLen = Math.min(excMax - 2, Math.max(24, Math.round(sr * (0.0048 - 0.0016 * curMute))));
        var tmp = new Float64Array(pLen);
        var exLp = 0.0;
        var exAlpha = 0.28 + 0.42 * curMute;

        for (var i = 0; i < pLen; i++) {
          var env = Math.sin(Math.PI * i / pLen);
          // Smoothly rising plectrum strike + fibrous pick edge
          var raw = (rng() * 2 - 1) * 0.85 + Math.sin(Math.PI * i / (pLen * 0.35)) * (i < pLen * 0.35 ? 0.55 : 0.0);
          exLp = (1 - exAlpha) * raw + exAlpha * exLp;
          tmp[i] = exLp * env;
        }
        // Apply pick-position comb filter (sin(pi * f * tau_pick))
        for (var j = 0; j < pLen; j++) {
          var del = j >= combDelay ? tmp[j - combDelay] : 0.0;
          excBuf[j] = (tmp[j] - 0.68 * del) * velocity * 0.58;
        }
        excPos = 0;
        excLen = pLen;
      },

      step: function (vibratoRatio) {
        if (!active) return 0.0;
        var f = curFreq * (vibratoRatio || 1.0);

        // Exact physical per-period T60 damping:
        // Open power chord rings ~2.4s; tight palm-muted chug damps crisply in ~0.16s!
        var tau60 = curMute > 0.05
          ? (2.2 * Math.pow(0.068, curMute)) // mute=0.9 -> ~0.19s razor-tight chug!
          : 2.45;
        if (softLeft > 0) {
          tau60 = Math.min(tau60, softTauSec);
          softLeft--;
        }

        // Convert target T60 to exact per-period waveguide loop gain (strictly < 0.9999)
        var loopGain = Math.pow(10, -3.0 / Math.max(0.012, f * tau60));
        loopGain = clamp(loopGain, 0.12, 0.9992);

        // Multi-axis palm mute: frequency-dependent HF damping LPF + stiffness dispersion AP
        var lpA = clamp(0.12 + 0.56 * curMute + 0.03 * (48000 / sr - 1), 0.08, 0.76);
        var apC = -0.18;

        // Exact phase-delay compensation for LPF + dispersion AP
        var loopPd = computeLoopPhaseDelay(f, lpA, apC);
        var totalDelay = sr / f;
        var fracDelay = Math.max(3.0, totalDelay - loopPd);

        // 4th-order Lagrange interpolation centered around d in [1.5, 2.5]
        var intDelay = Math.floor(fracDelay - 1.5);
        var d = fracDelay - intDelay;
        var d0 = d, d1 = d - 1, d2 = d - 2, d3 = d - 3, d4 = d - 4;
        var w0 = (d1 * d2 * d3 * d4) / 24.0;
        var w1 = -(d0 * d2 * d3 * d4) / 6.0;
        var w2 = (d0 * d1 * d3 * d4) / 4.0;
        var w3 = -(d0 * d1 * d2 * d4) / 6.0;
        var w4 = (d0 * d1 * d2 * d3) / 24.0;

        var i0 = (wr - intDelay + maxLen * 2) % maxLen;
        var i1 = (i0 - 1 + maxLen) % maxLen;
        var i2 = (i0 - 2 + maxLen) % maxLen;
        var i3 = (i0 - 3 + maxLen) % maxLen;
        var i4 = (i0 - 4 + maxLen) % maxLen;

        var y = w0 * buf[i0] + w1 * buf[i1] + w2 * buf[i2] + w3 * buf[i3] + w4 * buf[i4];

        // 1-pole damping LPF
        lpState = (1.0 - lpA) * y + lpA * lpState;
        // Stiffness dispersion allpass
        var apOut = apC * lpState + apX1 - apC * apY1;
        apX1 = lpState;
        apY1 = apOut;
        // Loop DC blocker
        var dcOut = apOut - dcX1 + dcR * dcY1;
        dcX1 = apOut;
        dcY1 = dcOut;

        // Streaming clickless excitation injection
        var exc = 0.0;
        if (excPos < excLen) {
          exc = excBuf[excPos++];
        }

        var nextVal = dcOut * loopGain + exc;
        buf[wr] = nextVal;
        if (++wr >= maxLen) wr = 0;

        return nextVal;
      }
    };
  }

  // 2x-Oversampled 3-Stage Asymmetric ADAA Tube Amp + Power-Supply Sag
  function createTubeAmp2x(sr) {
    var sr2 = sr * 2;
    // Pre-amp tight HPF + Tube Screamer style mid push
    var preHpf = createBiquad(sr2); preHpf.setHPF(122, 0.72);
    var preMid = createBiquad(sr2); preMid.setPeaking(860, 1.15, 5.2);

    // Stage 1: warm asymmetric triode
    var s1Adaa = createAdaaTanh(3.2, 0.14);
    var s1Hpf = createBiquad(sr2); s1Hpf.setHPF(135, 0.707);
    var s1Lpf = createBiquad(sr2); s1Lpf.setLPF(6000, 0.707);

    // Stage 2: aggressive high-gain crunch triode
    var s2Adaa = createAdaaTanh(4.2, -0.18);
    var s2Hpf = createBiquad(sr2); s2Hpf.setHPF(155, 0.707);
    var s2Lpf = createBiquad(sr2); s2Lpf.setLPF(5200, 0.707);

    // Stage 3: power tube push-pull with dynamic power-supply sag
    var s3Adaa = createAdaaTanh(2.3, 0.07);
    var s3Hpf = createBiquad(sr2); s3Hpf.setHPF(74, 0.707);

    // Anti-aliasing 2x downsampling filter (4th-order LPF at 0.41*sr)
    var aa1 = createBiquad(sr2); aa1.setLPF(sr * 0.41, 0.541);
    var aa2 = createBiquad(sr2); aa2.setLPF(sr * 0.41, 1.307);

    var sagEnv = 0.0;
    var sagAtt = Math.exp(-1.0 / (0.008 * sr2));
    var sagRel = Math.exp(-1.0 / (0.095 * sr2));
    var prevIn = 0.0;

    function runStage(x, muteAmt) {
      // Multi-axis drive coupling: palm mute tightens gain slightly for crisp articulation
      var p = preMid.process(preHpf.process(x * (1.0 - 0.18 * muteAmt)));

      // Stage 1
      var y1 = s1Adaa.process(p * 1.18);
      y1 = s1Lpf.process(s1Hpf.process(y1));

      // Stage 2
      var y2 = s2Adaa.process(y1 * 1.55);
      y2 = s2Lpf.process(s2Hpf.process(y2));

      // Power-supply sag envelope follower
      var ax = y2 < 0 ? -y2 : y2;
      var sc = ax > sagEnv ? sagAtt : sagRel;
      sagEnv = sc * sagEnv + (1 - sc) * ax;
      var sagScale = 1.0 / (1.0 + 0.36 * sagEnv);

      // Stage 3 power section with dynamic sag bloom & natural release
      var y3 = s3Adaa.process(y2 * 1.12 * sagScale) * (0.84 + 0.16 * sagScale);
      y3 = s3Hpf.process(y3);

      return aa2.process(aa1.process(y3));
    }

    return {
      process: function (x, muteAmt) {
        var mid = 0.5 * (prevIn + x);
        prevIn = x;
        runStage(mid, muteAmt);
        return runStage(x, muteAmt);
      }
    };
  }

  // Multi-Band 4x12 Closed-Back Cabinet EQ + Fizz Notch + Close-Mic Reflections
  function createCab4x12(sr, micOffset) {
    var mo = micOffset || 1.0;
    var hpf = createBiquad(sr);       hpf.setHPF(78 * mo, 0.85);
    var thump = createBiquad(sr);     thump.setPeaking(108 * mo, 1.85, 4.6);    // 4x12 closed-back thump
    var mudCut = createBiquad(sr);    mudCut.setPeaking(365 * mo, 1.35, -4.4);  // boxiness scoop
    var bark = createBiquad(sr);      bark.setPeaking(1850 * mo, 1.25, 5.0);    // Celestion V30 upper-mid bark
    var presence = createBiquad(sr);  presence.setPeaking(2950 * mo, 1.6, 2.0); // pick attack edge
    var fizzNotch = createBiquad(sr); fizzNotch.setNotch(4180 * mo, 5.5);       // classic fizz notch
    var lpf1 = createBiquad(sr);      lpf1.setLPF(5300 * mo, 0.78);             // steep speaker cone rolloff
    var lpf2 = createBiquad(sr);      lpf2.setLPF(6000 * mo, 0.707);

    // Close-mic baffle & cab floor early reflections (0.65ms, 1.42ms, 2.65ms, 4.1ms)
    var erMax = Math.ceil(0.008 * sr) + 8;
    var erBuf = new Float64Array(erMax);
    var erWr = 0;
    var t1 = Math.max(2, Math.round(0.00065 * sr * mo));
    var t2 = Math.max(4, Math.round(0.00142 * sr / mo));
    var t3 = Math.max(6, Math.round(0.00265 * sr * mo));
    var t4 = Math.max(8, Math.round(0.00410 * sr));

    return {
      process: function (x) {
        var y = hpf.process(x);
        y = thump.process(y);
        y = mudCut.process(y);
        y = bark.process(y);
        y = presence.process(y);
        y = fizzNotch.process(y);
        y = lpf2.process(lpf1.process(y));

        erBuf[erWr] = y;
        var r1 = erBuf[(erWr - t1 + erMax) % erMax];
        var r2 = erBuf[(erWr - t2 + erMax) % erMax];
        var r3 = erBuf[(erWr - t3 + erMax) % erMax];
        var r4 = erBuf[(erWr - t4 + erMax) % erMax];
        if (++erWr >= erMax) erWr = 0;

        return y * 0.84 - r1 * 0.14 + r2 * 0.11 - r3 * 0.08 + r4 * 0.05;
      }
    };
  }

  function renderGuitarTake(sr, detuneCents, seed, micOffset, timingJitterMs) {
    var rng = createRng(seed);
    var dur = 3.94;
    var n = Math.round(dur * sr);
    var out = new Float32Array(n);

    var detuneMul = Math.pow(2, detuneCents / 1200);
    // 3 power-chord strings (Drop C: C2=36, G2=43, C3=48)
    var str1 = createGuitarString(sr, 55);
    var str2 = createGuitarString(sr, 80);
    var str3 = createGuitarString(sr, 105);
    var amp = createTubeAmp2x(sr);
    var cab = createCab4x12(sr, micOffset);

    // Bridge palm-mute low thump resonator (multi-axis articulation)
    var thumpSvf = createSVF(sr);
    thumpSvf.set(128 * micOffset, 2.5);

    // Drop C Heavy Industrial/Mecha Riff (~3.94s, ~125 BPM -> 16th = 0.120s)
    // Contrasts tight palm-muted chugs, snarling open power chords, dark Phrygian b2 (Db5),
    // and a massive sustained final C5 chord with expressive vibrato + natural release.
    var events = [
      { t: 0.025, root: 36, mute: 0.90, vel: 1.05, open: false }, // PM C chug
      { t: 0.165, root: 36, mute: 0.92, vel: 0.94, open: false }, // PM C chug
      { t: 0.305, root: 36, mute: 0.88, vel: 1.10, open: false }, // PM C chug
      { t: 0.485, root: 36, mute: 0.00, vel: 1.25, open: true  }, // OPEN C5 snarl!
      { t: 0.820, root: 36, mute: 0.92, vel: 1.02, open: false }, // PM C chug
      { t: 0.960, root: 36, mute: 0.92, vel: 0.96, open: false }, // PM C chug
      { t: 1.110, root: 39, mute: 0.02, vel: 1.18, open: true  }, // OPEN Eb5
      { t: 1.430, root: 41, mute: 0.02, vel: 1.22, open: true  }, // OPEN F5
      { t: 1.720, root: 36, mute: 0.92, vel: 1.06, open: false }, // PM C chug
      { t: 1.860, root: 36, mute: 0.92, vel: 0.98, open: false }, // PM C chug
      { t: 2.005, root: 37, mute: 0.00, vel: 1.24, open: true  }, // OPEN Db5 (dark Phrygian b2!)
      { t: 2.330, root: 36, mute: 0.90, vel: 1.04, open: false }, // PM C chug
      { t: 2.480, root: 36, mute: 0.00, vel: 1.30, open: true, vib: true } // SUSTAINED FINAL C5 + vibrato!
    ];

    // Apply independent per-take human micro-timing jitter (double-tracking authenticity)
    var evSamples = [];
    var preDampLead = Math.round(0.009 * sr); // 9ms smooth pre-pick hand touch before each stroke
    for (var e = 0; e < events.length; e++) {
      var jitter = (rng() * 2 - 1) * (timingJitterMs || 4.2) * 0.001;
      var tEv = Math.max(0.012, events[e].t + jitter);
      var idx = Math.round(tEv * sr);
      evSamples.push({
        idx: idx,
        preIdx: Math.max(0, idx - preDampLead),
        preDone: false,
        ev: events[e],
        tSec: tEv
      });
    }

    var nextEv = 0;
    var activeMute = 0.90;
    var thumpEnv = 0.0;
    var thumpPhase = 0.0;
    var vibStartSec = 999;
    var vibActive = false;
    var pickPosBase = 0.13 + (detuneCents > 0 ? 0.018 : -0.012);

    var scrapeSvf = createSVF(sr);
    scrapeSvf.set(2750 * micOffset, 2.2);
    var scrapeEnv = 0.0;
    var releaseIdx = Math.round(3.38 * sr);

    for (var i = 0; i < n; i++) {
      var t = i / sr;

      // Smooth pre-pick soft decay right before next note to clear harmonic mud without any C0 click!
      if (nextEv < evSamples.length && !evSamples[nextEv].preDone && i >= evSamples[nextEv].preIdx) {
        evSamples[nextEv].preDone = true;
        if (nextEv > 0) {
          str1.softMute(9, 0.018);
          str2.softMute(9, 0.016);
          str3.softMute(9, 0.014);
        }
      }

      if (nextEv < evSamples.length && i === evSamples[nextEv].idx) {
        var ev = evSamples[nextEv].ev;
        activeMute = ev.mute;
        var fRoot = midiToFreq(ev.root) * detuneMul;
        var fFifth = midiToFreq(ev.root + 7) * detuneMul;
        var fOct = midiToFreq(ev.root + 12) * detuneMul;
        var pPos = pickPosBase + (rng() - 0.5) * 0.024;

        str1.pluck(fRoot, ev.vel * 0.92, ev.mute, pPos, rng);
        str2.pluck(fFifth, ev.vel * (ev.open ? 0.80 : 0.55), ev.mute, pPos * 1.05, rng);
        if (ev.open) {
          str3.pluck(fOct, ev.vel * 0.66, ev.mute, pPos * 0.94, rng);
        } else {
          str3.softMute(24, 0.015);
        }

        // Trigger bridge palm-mute low thump & pick-edge scrape
        thumpEnv = ev.mute > 0.3 ? ev.mute * ev.vel * 0.58 : ev.vel * 0.12;
        scrapeEnv = ev.vel * 0.32;
        vibActive = !!ev.vib;
        if (vibActive) vibStartSec = t;
        nextEv++;
      }

      // Expressive vibrato on final sustained power chord (delayed 170ms onset, ~5.3 Hz)
      var vibRatio = 1.0;
      if (vibActive) {
        var vt = t - vibStartSec - 0.17;
        if (vt > 0) {
          var vDepth = Math.min(1.0, vt / 0.30) * 0.0085; // ~14.5 cents rich vibrato
          vibRatio = 1.0 + vDepth * Math.sin(2 * Math.PI * 5.3 * vt);
        }
      }

      // Natural hand-mute release of final sustained chord starting at 3.38s
      if (i === releaseIdx) {
        str1.softMute(520, 0.18);
        str2.softMute(520, 0.16);
        str3.softMute(520, 0.15);
      }

      // 1. Sum all strings BEFORE nonlinear tube amp -> genuine power-chord IMD growl!
      var sSum = str1.step(vibRatio) + str2.step(vibRatio) + str3.step(vibRatio);

      // 2. Bridge palm-mute low thump + pick scrape injected into pickup signal
      thumpEnv *= Math.exp(-1.0 / (0.020 * sr));
      thumpPhase += 2 * Math.PI * (122 * micOffset) / sr;
      var thumpSig = (Math.sin(thumpPhase) * 0.55 + thumpSvf.step(rng() * 2 - 1).bp * 0.7) * thumpEnv;
      scrapeEnv *= Math.exp(-1.0 / (0.008 * sr));
      var scrapeSig = scrapeSvf.step(rng() * 2 - 1).bp * scrapeEnv * 0.42;

      var pickupSig = sSum * 1.18 + thumpSig * 0.62 + scrapeSig;

      // 3. 2x-Oversampled 3-stage asymmetric ADAA tube amp with power-supply sag
      var ampOut = amp.process(pickupSig, activeMute);

      // 4. 4x12 closed-back cabinet EQ + fizz notch + close-mic reflections
      out[i] = cab.process(ampOut) * 0.86;
    }

    return out;
  }

  function synthGuitarRiff(sr, opts) {
    var o = opts || {};
    var seed = o.seed || 66613;
    // Independent stereo double-tracking: symmetric L/R detune (-4.5 / +4.5 cents),
    // independent pick timing jitter, and slightly distinct cab mic resonances
    var takeL = renderGuitarTake(sr, -4.5, seed + 1, 0.975, 4.4);
    var takeR = renderGuitarTake(sr, +4.5, seed + 97, 1.026, 4.4);

    var n = takeL.length;
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Wide stereo double-track wall with cohesive mono body
    for (var i = 0; i < n; i++) {
      L[i] = takeL[i] * 0.88 + takeR[i] * 0.16;
      R[i] = takeR[i] * 0.88 + takeL[i] * 0.16;
    }

    // Light mastering polish (preserving palm-mute chug vs open-chord dynamic contrast!)
    applySmoothCompressor(L, R, sr, {
      thresholdDb: -11.5,
      ratio: 1.8,
      kneeDb: 8.0,
      attackMs: 12.0,
      releaseMs: 95.0,
      makeupDb: 0.8
    });

    finalizeOneShot(L, R, sr, 2.0, 45.0, 0.82, 0.95);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 6. Sound Subject 4: ui_lockon (Mode A: 誇張・インパクト主導)
  //    Modern Military SF (AC6-inspired) FCS Target Acquisition & Hard Lock-On
  //    ~205ms, cold, surgical, crisp, tactile cockpit thock + HF sheen/snap,
  //    strictly dry HUD bus (zero hangar reverb).
  // ============================================================================

  function synthUiLockon(sr, opts) {
    var o = opts || {};
    var rng = createRng(o.seed || 40961);
    var dur = 0.215;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var pitchScale = o.pitchScale || 1.0;

    // Phase 1 (0-48ms): Surgical optical acquisition shutter + rapid lock chirp
    var snapSvf1 = createSVF(sr);
    snapSvf1.set(5800 * pitchScale, 2.0);
    var snapSvf2 = createSVF(sr);
    snapSvf2.set(8600 * pitchScale, 1.8);

    var chirpPhase = 0.0;
    var chirpModPhase = 0.0;

    // Phase 2 (50-210ms): Tactile cockpit confirmation thock (195-260Hz)
    // + cold crystalline FCS lock confirmation triad + HF air-sheen snap
    var thockPhase = 0.0;
    var confirmSvf = createSVF(sr);
    confirmSvf.set(6600 * pitchScale, 1.7);

    var lockP1 = 0.0, lockP2 = 0.0, lockP3 = 0.0, lockFm = 0.0;
    var tConfirm = 0.050;

    var adaaL = createAdaaTanh(1.45, 0.04);
    var adaaR = createAdaaTanh(1.45, -0.04);

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var w = rng() * 2 - 1;
      var sL = 0.0, sR = 0.0;

      // --- Phase 1: Target Acquisition Tick & Surgical Micro-Chirp (0 -> smooth decay) ---
      if (t < 0.115) {
        // Ultra-sharp 0.30ms mechanical/HUD shutter click (band-limited HF snap)
        var clickEnv = t < 0.00030 ? (t / 0.00030) : Math.exp(-(t - 0.00030) / 0.0036);
        var clickSig = (snapSvf1.step(w).bp * 1.25 + snapSvf2.step(w).bp * 0.72) * clickEnv * 0.62;

        // Crisp tactile pre-tick push (290 -> 210 Hz, 12ms)
        var preThock = Math.sin(2 * Math.PI * (210 + 85 * Math.exp(-t / 0.006)) * t)
                     * (1 - Math.exp(-t / 0.0004)) * Math.exp(-t / 0.009) * 0.42;

        // High-tech cold sweep chirp (1480 -> 2220 Hz, slight FM glass edge)
        var cFreq = (1480 + 740 * (1 - Math.exp(-t / 0.012))) * pitchScale;
        chirpModPhase += 2 * Math.PI * (cFreq * 2.5) / sr;
        chirpPhase += 2 * Math.PI * cFreq / sr;
        var cEnv = (1 - Math.exp(-t / 0.0005)) * Math.exp(-t / 0.015);
        var cSig = Math.sin(chirpPhase + 0.35 * Math.exp(-t / 0.007) * Math.sin(chirpModPhase)) * cEnv * 0.46;

        sL += clickSig * 0.95 + preThock + cSig * 0.92;
        sR += clickSig * 1.05 + preThock + cSig * 1.08;
      }

      // --- Phase 2: Hard Lock-On Confirmation (50ms -> 215ms) ---
      if (t >= tConfirm) {
        var lt = t - tConfirm;

        // 1. Tactile cockpit confirmation thock (255 -> 182 Hz, solid physical press!)
        var thFreq = (182 + 78 * Math.exp(-lt / 0.009)) * pitchScale;
        thockPhase += 2 * Math.PI * thFreq / sr;
        var thEnv = (1 - Math.exp(-lt / 0.0005)) * Math.exp(-lt / 0.024);
        var thock = (Math.sin(thockPhase) * 0.85 + Math.sin(thockPhase * 2.0) * 0.32 * Math.exp(-lt / 0.012)) * thEnv * 0.88;

        // 2. Crisp HF confirmation snap / metallic sheen (5.5-9.5kHz glint, zero Nyquist click)
        var snapEnv = lt < 0.00035 ? (lt / 0.00035) : Math.exp(-(lt - 0.00035) / 0.0080);
        var hfSnap = confirmSvf.step(w).bp * snapEnv * 0.95;

        // 3. Cold surgical FCS lock harmonics (1760 Hz + 2640 Hz 5th + 5280 Hz crystalline glint)
        // Subtle stereo micro-spread on upper partials for wide holographic HUD clarity
        var f1 = 1760 * pitchScale;
        var f2 = 2640 * pitchScale;
        var f3 = 5280 * pitchScale;
        lockP1 += 2 * Math.PI * f1 / sr;
        lockP2 += 2 * Math.PI * f2 / sr;
        lockP3 += 2 * Math.PI * f3 / sr;
        lockFm += 2 * Math.PI * (f1 * 3.0) / sr;

        var att = 1.0 - Math.exp(-lt / 0.0004);
        var fmIdx = 0.55 * Math.exp(-lt / 0.006);
        var tone1 = Math.sin(lockP1 + fmIdx * Math.sin(lockFm)) * att * Math.exp(-lt / 0.044) * 0.56;
        var tone2 = Math.sin(lockP2) * att * Math.exp(-lt / 0.036) * 0.42;
        var tone3 = Math.sin(lockP3) * att * Math.exp(-lt / 0.022) * 0.22;

        // Precision micro-double-glint at +14ms (characteristic modern military FCS confirmation feel)
        var glint = 0.0;
        if (lt >= 0.014) {
          var glt = lt - 0.014;
          var glEnv = (1 - Math.exp(-glt / 0.0004)) * Math.exp(-glt / 0.018);
          glint = Math.sin(2 * Math.PI * (3520 * pitchScale) * glt) * glEnv * 0.20;
        }

        sL += thock + hfSnap * 1.04 + tone1 * 0.96 + tone2 * 1.06 + tone3 * 0.85 + glint * 1.1;
        sR += thock + hfSnap * 0.96 + tone1 * 1.04 + tone2 * 0.94 + tone3 * 1.15 + glint * 0.9;
      }

      L[i] = adaaL.process(sL * 0.86) * 0.96;
      R[i] = adaaR.process(sR * 0.86) * 0.96;
    }

    // Gentle loudness polish for crisp cockpit HUD presence
    applySmoothCompressor(L, R, sr, {
      thresholdDb: -14.0,
      ratio: 2.5,
      kneeDb: 6.0,
      attackMs: 1.5,
      releaseMs: 38.0,
      makeupDb: 2.4
    });

    finalizeOneShot(L, R, sr, 0.25, 16.0, 0.82, 0.94);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 7. Sound Subject 5: bgm_hangar (Mode C: 空間・引き算主導)
  //    Serene, cold, atmospheric underground mech hangar loop (60 BPM, 24.0s)
  //    5 independently toggleable parts, each pre-rendered with its exact
  //    dry + shared 4x4 Hadamard FDN hangar reverb (linearity guarantees exact sum
  //    and clickless muting of both dry & reverb per part!)
  // ============================================================================

  var BGM_LOOP_SEC = 24.0; // 6 bars at 60 BPM (1 beat = 1.0s)

  var BGM_PART_DEFS = [
    { id: 'air_ducts',       label: 'Air Ducts (換気ダクト・空気床)',      defaultEnabled: true },
    { id: 'cold_pad',        label: 'Cold Pad (冷涼ロングスウェル)',        defaultEnabled: true },
    { id: 'glass_motif',     label: 'Crystalline Motif (結晶金属モチーフ)', defaultEnabled: true },
    { id: 'telemetry_pulse', label: 'Telemetry Pulse (遠隔テレメトリ)',     defaultEnabled: true },
    { id: 'sub_drone',       label: 'Sub Drone (格納庫基礎ドローン)',       defaultEnabled: true }
  ];

  // Process a 24s seamless dry stem through the shared 4x4 Hadamard FDN hangar reverb
  // with circular tail wraparound so end -> start is 100% seamless!
  function applySeamlessHangarFDN(dryL, dryR, sr, dryGain, wetGain) {
    var n = dryL.length;
    var tailN = Math.round(6.5 * sr); // > 1.5x RT60 tail wrap for seamless loop continuity
    var totalN = n + tailN;
    var fdn = createHadamardFDN(sr, { rt60: 4.1, dampHz: 2550, sizeScale: 1.05 });

    var wetL = new Float32Array(n);
    var wetR = new Float32Array(n);

    // Pre-warm FDN with the last 6.5s of the loop so t=0 already has full steady-state reverb!
    var preStart = n - tailN;
    for (var p = 0; p < tailN; p++) {
      var idxPre = (preStart + p + n) % n;
      fdn.processSample(dryL[idxPre], dryR[idxPre]);
    }

    // Main seamless 24.0s pass
    for (var i = 0; i < n; i++) {
      var rev = fdn.processSample(dryL[i], dryR[i]);
      wetL[i] = dryL[i] * dryGain + rev.L * wetGain;
      wetR[i] = dryR[i] * dryGain + rev.R * wetGain;
    }

    // Gentle DC cleanup via circular mean subtraction (preserves loop seam!)
    var sL = 0, sR = 0;
    for (var k = 0; k < n; k++) { sL += wetL[k]; sR += wetR[k]; }
    var mL = sL / n, mR = sR / n;
    for (var m = 0; m < n; m++) {
      wetL[m] -= mL;
      wetR[m] -= mR;
    }

    return { L: wetL, R: wetR, sampleRate: sr };
  }

  function renderBgmPartStem(partId, sr) {
    var n = Math.round(BGM_LOOP_SEC * sr);
    var dryL = new Float32Array(n);
    var dryR = new Float32Array(n);
    var twoPi = 2 * Math.PI;
    var loopSec = BGM_LOOP_SEC;

    if (partId === 'air_ducts') {
      // 3-pole 1/f pink noise + dual-band breathing Cytomic SVFs with exact integer-cycle LFOs
      var rngL = createRng(90101);
      var rngR = createRng(90202);
      var pinkL = createPinkNoise3Pole(sr, rngL);
      var pinkR = createPinkNoise3Pole(sr, rngR);

      var svfLoL = createSVF(sr), svfLoR = createSVF(sr);
      var svfHiL = createSVF(sr), svfHiR = createSVF(sr);

      // Generate extra 1.5s crossfade margin for truly seamless noise wrap
      var xfN = Math.round(1.5 * sr);
      var bufL = new Float32Array(n + xfN);
      var bufR = new Float32Array(n + xfN);

      for (var i = 0; i < n + xfN; i++) {
        var t = (i % n) / sr;
        // Slow non-synchronized breathing periods dividing 24.0s (12s, 8s, 24s, 6s)
        var lfoA = 0.5 + 0.5 * Math.sin(twoPi * t / 12.0);
        var lfoB = 0.5 + 0.5 * Math.sin(twoPi * t / 8.0 + 1.4);
        var lfoC = 0.5 + 0.5 * Math.sin(twoPi * t / 24.0 + 0.6);
        var lfoD = 0.5 + 0.5 * Math.cos(twoPi * t / 8.0 + 0.3);

        svfLoL.set(78 + 56 * lfoA, 1.45);
        svfLoR.set(82 + 52 * lfoB, 1.45);
        svfHiL.set(380 + 360 * lfoC, 1.8);
        svfHiR.set(420 + 340 * lfoD, 1.8);

        var pL = pinkL();
        var pR = pinkR();
        var loL = svfLoL.step(pL).bp * (0.34 + 0.28 * lfoA);
        var loR = svfLoR.step(pR).bp * (0.34 + 0.28 * lfoB);
        var hiL = svfHiL.step(pL).bp * (0.20 + 0.18 * lfoC);
        var hiR = svfHiR.step(pR).bp * (0.20 + 0.18 * lfoD);

        // Faint sympathetic steel airframe resonance (D2=73.42Hz exact integer cycles in 24s)
        var fD2 = Math.round(73.416 * loopSec) / loopSec;
        var hum = Math.sin(twoPi * fD2 * t) * (0.012 + 0.008 * lfoC);

        bufL[i] = (loL + hiL) * 0.40 + hum;
        bufR[i] = (loR + hiR) * 0.40 + hum * 0.96;
      }

      // Constant-power equal-energy overlap wrap across the last 1.5s -> start
      for (var j = 0; j < n; j++) {
        dryL[j] = bufL[j];
        dryR[j] = bufR[j];
      }
      for (var x = 0; x < xfN; x++) {
        var frac = x / xfN;
        var wEnd = Math.cos(frac * Math.PI * 0.5);
        var wStart = Math.sin(frac * Math.PI * 0.5);
        dryL[x] = bufL[x] * wStart + bufL[n + x] * wEnd;
        dryR[x] = bufR[x] * wStart + bufR[n + x] * wEnd;
      }

      return applySeamlessHangarFDN(dryL, dryR, sr, 0.65, 0.42);
    }

    if (partId === 'cold_pad') {
      // >10s evolving multi-partial detuned cold pad swells (Dm9 / Dsus2 atmospheric stillness)
      // Two 12-second breathing swells across 24s, with a wide spacious trough between them!
      var voices = [
        // Swell 1 (0 -> 13s, peaks ~6.4s): D3, A3, E4, F4 (cold open Dm9)
        { midi: 50, center: 6.2,  width: 6.4, amp: 0.30, pan: -0.35, detune: [-5.5, 0, +6.2] },
        { midi: 57, center: 6.8,  width: 6.2, amp: 0.27, pan:  0.32, detune: [-4.8, 0, +5.4] },
        { midi: 64, center: 7.4,  width: 5.8, amp: 0.21, pan: -0.52, detune: [-6.0, +4.5] },
        { midi: 65, center: 8.0,  width: 5.2, amp: 0.17, pan:  0.48, detune: [-4.2, +5.8] },
        // Swell 2 (11.5 -> 24s, peaks ~18.0s): C3, G3, D4, A4 (cold suspended Csus2/D)
        { midi: 48, center: 17.6, width: 6.2, amp: 0.29, pan:  0.34, detune: [-5.2, 0, +5.8] },
        { midi: 55, center: 18.2, width: 6.0, amp: 0.25, pan: -0.36, detune: [-4.6, 0, +5.2] },
        { midi: 62, center: 18.8, width: 5.6, amp: 0.22, pan:  0.50, detune: [-5.8, +4.9] },
        { midi: 69, center: 19.2, width: 5.0, amp: 0.16, pan: -0.46, detune: [-4.5, +5.5] }
      ];

      // Pre-build integer-cycle partial frequencies so phase wraps at 24.0s cleanly!
      var partials = [];
      for (var v = 0; v < voices.length; v++) {
        var vc = voices[v];
        var baseF = midiToFreq(vc.midi);
        for (var d = 0; d < vc.detune.length; d++) {
          var detMul = Math.pow(2, vc.detune[d] / 1200);
          var fRaw = baseF * detMul;
          // Snap to nearest exact integer cycle over 24.0s (<0.04 Hz shift -> imperceptible, 100% seamless!)
          var fExact = Math.round(fRaw * loopSec) / loopSec;
          var h2Exact = Math.round(fRaw * 2.0015 * loopSec) / loopSec;
          var h3Exact = Math.round(fRaw * 3.003 * loopSec) / loopSec;
          partials.push({
            f1: fExact,
            f2: h2Exact,
            f3: h3Exact,
            center: vc.center,
            width: vc.width,
            amp: vc.amp / vc.detune.length,
            lfoCyc: 2 + ((v + d) % 4), // 2..5 cycles per 24s (4.8s..12s individual shimmer!)
            lfoPh: (v * 1.7 + d * 2.3) % twoPi,
            gL: Math.cos((vc.pan + 1) * Math.PI * 0.25),
            gR: Math.sin((vc.pan + 1) * Math.PI * 0.25)
          });
        }
      }

      var svfL = createSVF(sr), svfR = createSVF(sr);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var sL = 0.0, sR = 0.0;
        for (var p = 0; p < partials.length; p++) {
          var pt = partials[p];
          var dt = Math.abs(t - pt.center);
          if (dt > loopSec * 0.5) dt = loopSec - dt;
          if (dt >= pt.width) continue;
          // Raised-cosine >10s breathing swell envelope (C1 smooth!)
          var swell = 0.5 * (1.0 + Math.cos(Math.PI * dt / pt.width));
          swell = swell * swell;
          var lfo = 0.72 + 0.28 * Math.sin(twoPi * pt.lfoCyc * t / loopSec + pt.lfoPh);
          var tone = Math.sin(twoPi * pt.f1 * t) * 0.72
                   + Math.sin(twoPi * pt.f2 * t + 0.5) * 0.20 * swell
                   + Math.sin(twoPi * pt.f3 * t + 1.1) * 0.08 * swell;
          var val = tone * swell * lfo * pt.amp;
          sL += val * pt.gL;
          sR += val * pt.gR;
        }
        // Slow icy spectral breathing LPF (460 Hz -> 1750 Hz)
        var breath = 0.5 - 0.5 * Math.cos(twoPi * t / 12.0);
        svfL.set(460 + 1280 * breath, 0.78);
        svfR.set(480 + 1240 * breath, 0.78);
        dryL[i] = svfL.step(sL).lp;
        dryR[i] = svfR.step(sR).lp;
      }

      // Generous shared FDN send for expansive cold cavern wash
      return applySeamlessHangarFDN(dryL, dryR, sr, 0.44, 0.80);
    }

    if (partId === 'glass_motif') {
      // Sparse crystalline metallic/glass bell motif (Mode C: lots of rests & breathing room!)
      // Only 6 sparse notes across 24 seconds (D minor / Dorian icy stillness)
      var notes = [
        { beat: 1.5,  midi: 69, vel: 0.78, pan: -0.42 }, // A4
        { beat: 5.5,  midi: 65, vel: 0.68, pan:  0.38 }, // F4
        { beat: 10.0, midi: 76, vel: 0.60, pan: -0.22 }, // E5
        { beat: 13.5, midi: 74, vel: 0.74, pan:  0.46 }, // D5
        { beat: 18.0, midi: 72, vel: 0.64, pan: -0.35 }, // C5
        { beat: 21.5, midi: 69, vel: 0.56, pan:  0.24 }  // A4
      ];
      var rng = createRng(55123);

      // Modal crystal/glass ratios (subtle metallic glass shimmer)
      var ratios = [
        { r: 1.000, amp: 0.60, tau: 2.55 },
        { r: 2.002, amp: 0.26, tau: 1.65 },
        { r: 2.756, amp: 0.16, tau: 1.05 }, // glass-bar overtone
        { r: 4.012, amp: 0.10, tau: 0.60 },
        { r: 5.404, amp: 0.05, tau: 0.34 }
      ];

      for (var k = 0; k < notes.length; k++) {
        var nt = notes[k];
        var startIdx = Math.round(nt.beat * sr); // 60 BPM => 1 beat = 1.0s
        var f0 = midiToFreq(nt.midi);
        var gL = Math.cos((nt.pan + 1) * Math.PI * 0.25);
        var gR = Math.sin((nt.pan + 1) * Math.PI * 0.25);
        var noteLen = Math.round(4.8 * sr);

        for (var j = 0; j < noteLen; j++) {
          var t = j / sr;
          var idx = (startIdx + j) % n; // circular wrap for seamless loop!
          var att = 1.0 - Math.exp(-t / 0.0045);
          // Soft felt/glass mallet click at attack
          var mallet = t < 0.012 ? (rng() * 2 - 1) * Math.exp(-t / 0.0025) * 0.055 : 0.0;
          var sig = mallet;
          for (var rm = 0; rm < ratios.length; rm++) {
            var rt = ratios[rm];
            var freq = f0 * rt.r;
            if (freq >= sr * 0.44) continue;
            var beatMod = rm === 0 ? (0.88 + 0.12 * Math.cos(twoPi * 1.4 * t)) : 1.0;
            sig += Math.sin(twoPi * freq * t) * Math.exp(-t / rt.tau) * rt.amp * beatMod;
          }
          var val = sig * att * nt.vel * 0.54;
          dryL[idx] += val * gL;
          dryR[idx] += val * gR;
        }
      }

      return applySeamlessHangarFDN(dryL, dryR, sr, 0.38, 0.85);
    }

    if (partId === 'telemetry_pulse') {
      // Restrained, sparse hangar diagnostic telemetry pings & distant relay ticks
      // Wide quiet stretches so it breathes rather than looping like a metronome!
      var pings = [
        { t: 0.50,  f: 1174.66, dur: 0.24, amp: 0.22, pan:  0.55, type: 'sonar' }, // D6
        { t: 0.85,  f: 1760.00, dur: 0.16, amp: 0.13, pan:  0.58, type: 'sonar' }, // A6 echo
        { t: 4.00,  f: 2800.00, dur: 0.04, amp: 0.18, pan: -0.48, type: 'relay' },
        { t: 8.50,  f: 1318.51, dur: 0.22, amp: 0.20, pan: -0.52, type: 'sonar' }, // E6
        { t: 12.00, f: 2400.00, dur: 0.04, amp: 0.16, pan:  0.42, type: 'relay' },
        { t: 12.25, f: 3100.00, dur: 0.03, amp: 0.12, pan:  0.46, type: 'relay' },
        { t: 16.50, f: 1174.66, dur: 0.26, amp: 0.20, pan:  0.35, type: 'sonar' },
        { t: 20.00, f: 2650.00, dur: 0.04, amp: 0.16, pan: -0.38, type: 'relay' }
      ];
      var rng = createRng(77412);

      for (var p = 0; p < pings.length; p++) {
        var pg = pings[p];
        var sIdx = Math.round(pg.t * sr);
        var len = Math.round(pg.dur * sr);
        var gL = Math.cos((pg.pan + 1) * Math.PI * 0.25);
        var gR = Math.sin((pg.pan + 1) * Math.PI * 0.25);

        if (pg.type === 'sonar') {
          for (var j = 0; j < len; j++) {
            var lt = j / sr;
            var idx = (sIdx + j) % n;
            var env = (1 - Math.exp(-lt / 0.003)) * Math.exp(-lt / (pg.dur * 0.36));
            var v = (Math.sin(twoPi * pg.f * lt) * 0.8 + Math.sin(twoPi * pg.f * 2.0 * lt) * 0.2) * env * pg.amp;
            dryL[idx] += v * gL;
            dryR[idx] += v * gR;
          }
        } else {
          var rSvf = createSVF(sr);
          rSvf.set(pg.f, 4.5);
          for (var r = 0; r < len; r++) {
            var rt = r / sr;
            var rIdx = (sIdx + r) % n;
            var rEnv = (1 - Math.exp(-rt / 0.0005)) * Math.exp(-rt / 0.0055);
            var rv = rSvf.step(rng() * 2 - 1).bp * rEnv * pg.amp * 1.4;
            dryL[rIdx] += rv * gL;
            dryR[rIdx] += rv * gR;
          }
        }
      }

      return applySeamlessHangarFDN(dryL, dryR, sr, 0.50, 0.68);
    }

    // Default / 'sub_drone': Calm deep breathing architectural sub-foundation (D1 + D2 + faint A2)
    var fD1 = Math.round(36.708 * loopSec) / loopSec;
    var fD2 = Math.round(73.416 * loopSec) / loopSec;
    var fA2 = Math.round(110.00 * loopSec) / loopSec;

    for (var s = 0; s < n; s++) {
      var ts = s / sr;
      // 24s breathing cycle: gently present for 16s, receding smoothly for 8s of quiet room breath
      var breath = 0.22 + 0.78 * Math.pow(0.5 - 0.5 * Math.cos(twoPi * ts / loopSec), 1.25);
      var subLfo = 0.88 + 0.12 * Math.sin(twoPi * ts / 8.0);
      var wL = Math.sin(twoPi * fD1 * ts) * 0.088
             + Math.sin(twoPi * fD2 * ts + 0.15) * 0.048
             + Math.sin(twoPi * fA2 * ts + 0.40) * 0.016 * breath;
      var wR = Math.sin(twoPi * fD1 * ts + 0.04) * 0.088
             + Math.sin(twoPi * fD2 * ts - 0.12) * 0.048
             + Math.sin(twoPi * fA2 * ts - 0.35) * 0.016 * breath;
      dryL[s] = wL * breath * subLfo;
      dryR[s] = wR * breath * subLfo;
    }

    return applySeamlessHangarFDN(dryL, dryR, sr, 0.80, 0.22);
  }

  // ============================================================================
  // 8. Sound Subject 6: heavy_anvil (Mode B: 実在感・物理連鎖主導)
  //    110mm monolithic free-supported cast-steel anvil struck by a hammer
  //    Long, clear, singing metallic ring via Faust tanh(u/2) precision decay
  //    + subtle asymmetric-body shimmer doublets.
  // ============================================================================

  function synthHeavyAnvil(sr, opts) {
    var o = opts || {};
    var rng = createRng(o.seed || 11088);
    var dur = 3.85;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var pitchScale = o.pitchScale || 1.0;

    // Cast-steel monolithic anvil modal spectrum (Fletcher & Rossing / solid block eigenmodes)
    // Primary singing modes sustain richly (T60 = 4.2-4.8s) with subtle horn/heel shimmer doublets!
    var anvilModes = [
      { f: 528.0,  tau: 2.10, amp: 0.18, pan: -0.06, doublet: 1.1 },
      { f: 1084.0, tau: 4.50, amp: 0.44, pan: -0.14, doublet: 1.5 }, // signature singing low-ring
      { f: 1642.0, tau: 4.85, amp: 0.48, pan:  0.16, doublet: 2.0 }, // primary brilliant singing mode
      { f: 2295.0, tau: 4.10, amp: 0.40, pan: -0.22, doublet: 2.6 },
      { f: 2860.0, tau: 3.45, amp: 0.34, pan:  0.20, doublet: 1.8 },
      { f: 3488.0, tau: 2.70, amp: 0.28, pan: -0.18, doublet: 3.0 },
      { f: 4195.0, tau: 1.95, amp: 0.22, pan:  0.26, doublet: 0.0 },
      { f: 4930.0, tau: 1.40, amp: 0.18, pan: -0.24, doublet: 0.0 },
      { f: 5790.0, tau: 0.96, amp: 0.15, pan:  0.22, doublet: 0.0 },
      { f: 6680.0, tau: 0.64, amp: 0.12, pan: -0.16, doublet: 0.0 },
      { f: 7740.0, tau: 0.42, amp: 0.09, pan:  0.18, doublet: 0.0 },
      { f: 8920.0, tau: 0.26, amp: 0.07, pan: -0.12, doublet: 0.0 },
      { f: 10350.0,tau: 0.16, amp: 0.05, pan:  0.15, doublet: 0.0 }
    ];

    // Build coupled-form resonators with exact Faust tanh(u/2) precision decay
    var resBank = [];
    function addMode(freq, tau, amp, pan) {
      if (freq >= sr * 0.45) return;
      // Faust precision decay: r = (1 - tanh(u/2)) / (1 + tanh(u/2)) == exp(-u)
      var u = 6.907755 / (sr * tau);
      var tHalf = Math.tanh(u * 0.5);
      var r = (1.0 - tHalf) / (1.0 + tHalf);
      var w = 2 * Math.PI * freq / sr;
      resBank.push({
        rc: r * Math.cos(w),
        rs: r * Math.sin(w),
        x: 0.0,
        y: 0.0,
        amp: amp,
        gL: Math.cos((pan + 1) * Math.PI * 0.25),
        gR: Math.sin((pan + 1) * Math.PI * 0.25)
      });
    }

    for (var m = 0; m < anvilModes.length; m++) {
      var am = anvilModes[m];
      var f = am.f * pitchScale;
      if (am.doublet > 0) {
        addMode(f, am.tau, am.amp * 0.62, am.pan);
        addMode(f + am.doublet, am.tau * 0.96, am.amp * 0.46, -am.pan * 0.85);
      } else {
        addMode(f, am.tau, am.amp, am.pan);
      }
    }

    // Steel-on-steel hammer contact transient + authentic faint wooden-stump base coupling
    var clinkSvf = createSVF(sr);
    clinkSvf.set(6200 * pitchScale, 1.8);
    var baseSvf = createSVF(sr);
    baseSvf.set(165 * pitchScale, 2.1);

    // Subtle acoustic smithy room early reflections (natural Mode B physical space)
    var erLen = Math.ceil(0.032 * sr) + 8;
    var erBufL = new Float64Array(erLen);
    var erBufR = new Float64Array(erLen);
    var erWr = 0;
    var er1 = Math.round(0.0078 * sr);
    var er2 = Math.round(0.0154 * sr);
    var er3 = Math.round(0.0242 * sr);

    var hertzDur = 0.00055; // ~0.55ms hardened steel-on-steel Hertzian contact pulse

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var w = rng() * 2 - 1;

      var force = 0.0;
      if (t < hertzDur) {
        var h = Math.sin(Math.PI * t / hertzDur);
        force = h * h * 0.85 + w * 0.14 * h;
      }

      var clinkEnv = t < 0.00030 ? (t / 0.00030) : Math.exp(-(t - 0.00030) / 0.0024);
      var clink = clinkSvf.step(w).bp * clinkEnv * 0.72;

      var baseEnv = (1 - Math.exp(-t / 0.0012)) * Math.exp(-t / 0.016);
      var baseKnock = (Math.sin(2 * Math.PI * 145 * pitchScale * t) * 0.55 + baseSvf.step(w).bp * 0.45) * baseEnv * 0.22;

      var mL = 0.0, mR = 0.0;
      for (var k = 0; k < resBank.length; k++) {
        var rb = resBank[k];
        var nx = rb.rc * rb.x - rb.rs * rb.y + force * rb.amp;
        var ny = rb.rs * rb.x + rb.rc * rb.y;
        rb.x = nx; rb.y = ny;
        mL += ny * rb.gL;
        mR += ny * rb.gR;
      }

      var rawL = mL * 0.34 + clink * 0.96 + baseKnock;
      var rawR = mR * 0.34 + clink * 1.04 + baseKnock;

      erBufL[erWr] = rawL;
      erBufR[erWr] = rawR;
      var refL = erBufR[(erWr - er1 + erLen) % erLen] * 0.14
               + erBufL[(erWr - er2 + erLen) % erLen] * 0.09
               - erBufR[(erWr - er3 + erLen) % erLen] * 0.06;
      var refR = erBufL[(erWr - er1 + erLen) % erLen] * 0.14
               + erBufR[(erWr - er2 + erLen) % erLen] * 0.09
               - erBufL[(erWr - er3 + erLen) % erLen] * 0.06;
      if (++erWr >= erLen) erWr = 0;

      L[i] = rawL + refL;
      R[i] = rawR + refR;
    }

    // Mode B: minimal dynamics — let the monolithic steel ring naturally without pumping!
    finalizeOneShot(L, R, sr, 0.25, 65.0, 0.82, 0.95);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 9. Sound Subject 7: mech_landing (Mode A: 誇張・インパクト主導 + Causal Chain)
  //    60-ton bipedal combat mech concrete touchdown (~2.25s)
  //    Causal progression:
  //      0.000s Seismic sub + concrete fracture
  //      0.012s Heavy steel leg frame shock
  //      0.055s Outer armor cowling rattle
  //      0.080s PhISEM concrete gravel scatter
  //      0.140s Hydraulic damper compression groan & pressurized valve hiss
  // ============================================================================

  function synthMechLanding(sr, opts) {
    var o = opts || {};
    var rng = createRng(o.seed || 60007);
    var dur = 2.25;
    var n = Math.round(dur * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var pitchScale = o.pitchScale || 1.0;

    // 1. Seismic Sub + Concrete Fracture Filters (dedicated L/R SVFs!)
    var subPhase = 0.0;
    var concreteLo = createSVF(sr); concreteLo.set(185 * pitchScale, 1.3);
    var concreteHiL = createSVF(sr); concreteHiL.set(2400 * pitchScale, 1.2);
    var concreteHiR = createSVF(sr); concreteHiR.set(2480 * pitchScale, 1.2);

    // 2. Heavy Steel Leg Frame Modal Bank (starts t = 0.012s, massive damped steel chassis)
    var legStart = Math.round(0.012 * sr);
    var legSpecs = [
      { f: 168,  tau: 0.28, amp: 0.46, pan: -0.22 },
      { f: 285,  tau: 0.25, amp: 0.42, pan:  0.24 },
      { f: 448,  tau: 0.22, amp: 0.36, pan: -0.18 },
      { f: 685,  tau: 0.19, amp: 0.28, pan:  0.20 },
      { f: 980,  tau: 0.16, amp: 0.22, pan: -0.26 },
      { f: 1390, tau: 0.13, amp: 0.16, pan:  0.28 }
    ];
    var legModes = [];
    for (var lm = 0; lm < legSpecs.length; lm++) {
      var ls = legSpecs[lm];
      var lf = ls.f * pitchScale;
      var lu = 6.907755 / (sr * ls.tau);
      var lr = (1 - Math.tanh(lu * 0.5)) / (1 + Math.tanh(lu * 0.5));
      var lw = 2 * Math.PI * lf / sr;
      legModes.push({
        rc: lr * Math.cos(lw), rs: lr * Math.sin(lw),
        x: 0, y: 0, amp: ls.amp,
        gL: Math.cos((ls.pan + 1) * Math.PI * 0.25),
        gR: Math.sin((ls.pan + 1) * Math.PI * 0.25)
      });
    }

    // 3. Outer Armor Cowling Rattle (secondary hits t = 0.055s .. 0.42s)
    var rattles = [];
    var rCursor = 0.055;
    for (var rc = 0; rc < 11; rc++) {
      var rf = (620 + rng() * 2400) * pitchScale;
      var rtau = 0.025 + rng() * 0.055;
      var ru = 6.907755 / (sr * rtau);
      var rr = (1 - Math.tanh(ru * 0.5)) / (1 + Math.tanh(ru * 0.5));
      var rw = 2 * Math.PI * rf / sr;
      var rpan = (rc % 2 === 0 ? -1 : 1) * (0.28 + rng() * 0.48);
      rattles.push({
        start: Math.round(rCursor * sr),
        rc: rr * Math.cos(rw), rs: rr * Math.sin(rw),
        x: 0, y: 0,
        amp: (0.14 + rng() * 0.16) * Math.exp(-(rCursor - 0.055) * 4.2),
        gL: Math.cos((rpan + 1) * Math.PI * 0.25),
        gR: Math.sin((rpan + 1) * Math.PI * 0.25)
      });
      rCursor += 0.018 + rng() * 0.036;
    }

    // 4. PhISEM Concrete Gravel & Debris Scatter (Cook, 56 stochastic stone particles)
    var gravel = [];
    for (var g = 0; g < 56; g++) {
      var gt = 0.075 + Math.pow(rng(), 1.45) * 0.92;
      var gf = (1450 + rng() * 6400) * pitchScale;
      if (gf > sr * 0.44) gf = sr * 0.44;
      var gtau = 0.005 + rng() * 0.016;
      var gu = 6.907755 / (sr * gtau);
      var gr = (1 - Math.tanh(gu * 0.5)) / (1 + Math.tanh(gu * 0.5));
      var gw = 2 * Math.PI * gf / sr;
      var gpan = (rng() * 2 - 1) * 0.88;
      gravel.push({
        start: Math.round(gt * sr),
        rc: gr * Math.cos(gw), rs: gr * Math.sin(gw),
        x: 0, y: 0,
        amp: (0.045 + rng() * 0.095) * Math.exp(-(gt - 0.075) * 2.1),
        gL: Math.cos((gpan + 1) * Math.PI * 0.25),
        gR: Math.sin((gpan + 1) * Math.PI * 0.25)
      });
    }

    // 5. Hydraulic Damper Compression Groan (0.14s -> 0.85s) & Relief Valve Hiss (0.30s -> 1.95s)
    var hydPhase = 0.0;
    var hydSvf = createSVF(sr);
    var hissSvf1L = createSVF(sr), hissSvf1R = createSVF(sr);
    var hissSvf2L = createSVF(sr), hissSvf2R = createSVF(sr);
    var pinkHissL = createPinkNoise3Pole(sr, rng);
    var pinkHissR = createPinkNoise3Pole(sr, createRng((o.seed || 60007) + 911));
    var valveClickSvf = createSVF(sr);
    valveClickSvf.set(3200 * pitchScale, 3.2);

    var adaaL = createAdaaTanh(2.05, 0.12);
    var adaaR = createAdaaTanh(2.05, -0.09);

    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var w1 = rng() * 2 - 1;
      var w2 = rng() * 2 - 1;

      // --- Stage 1: Seismic Sub + Concrete Fracture (t = 0) ---
      var subFreq = (29.0 + 90.0 * Math.exp(-t / 0.045)) * pitchScale;
      subPhase += 2 * Math.PI * subFreq / sr;
      var subEnv = (1 - Math.exp(-t / 0.0016)) * Math.exp(-t / 0.30);
      var subSig = (Math.sin(subPhase) * 0.90
                 + Math.sin(subPhase * 2.0 + 0.3) * 0.52 * Math.exp(-t / 0.16)
                 + Math.sin(subPhase * 3.0) * 0.26 * Math.exp(-t / 0.10)) * subEnv * 0.78;

      var fracEnv = t < 0.00045 ? (t / 0.00045) : Math.exp(-(t - 0.00045) / 0.046);
      var crunchMod = 0.65 + 0.35 * Math.sin(2 * Math.PI * 68 * t);
      var concLo = concreteLo.step(w1).bp * Math.exp(-t / 0.095) * 0.96;
      var concHiLOut = concreteHiL.step(w1).bp * fracEnv * crunchMod * 0.94;
      var concHiROut = concreteHiR.step(w2).bp * fracEnv * crunchMod * 0.94;

      // --- Stage 2: Steel Leg Frame Shock (starts 12ms) ---
      var legL = 0.0, legR = 0.0;
      if (i >= legStart) {
        var lt = (i - legStart) / sr;
        var lExc = lt < 0.003 ? Math.sin(Math.PI * lt / 0.003) * 0.78 + w1 * 0.28 : 0.0;
        for (var k = 0; k < legModes.length; k++) {
          var md = legModes[k];
          var nx = md.rc * md.x - md.rs * md.y + lExc * md.amp;
          var ny = md.rs * md.x + md.rc * md.y;
          md.x = nx; md.y = ny;
          legL += ny * md.gL;
          legR += ny * md.gR;
        }
      }

      // --- Stage 3: Outer Armor Cowling Rattle (55ms -> 420ms, 6-sample Hertzian pulse) ---
      var ratL = 0.0, ratR = 0.0;
      for (var r = 0; r < rattles.length; r++) {
        var rt = rattles[r];
        if (i >= rt.start) {
          var ri = i - rt.start;
          var rExc = ri < 6 ? rt.amp * 0.28 * Math.sin(Math.PI * (ri + 0.5) / 6.0) : 0.0;
          var rnx = rt.rc * rt.x - rt.rs * rt.y + rExc;
          var rny = rt.rs * rt.x + rt.rc * rt.y;
          rt.x = rnx; rt.y = rny;
          ratL += rny * rt.gL;
          ratR += rny * rt.gR;
        }
      }

      // --- Stage 4: PhISEM Concrete Gravel Scatter (75ms -> 1.0s, 5-sample stone bounce pulse) ---
      var grvL = 0.0, grvR = 0.0;
      for (var gv = 0; gv < gravel.length; gv++) {
        var gk = gravel[gv];
        if (i >= gk.start) {
          var gi = i - gk.start;
          var gExc = gi < 5 ? gk.amp * 0.34 * Math.sin(Math.PI * (gi + 0.5) / 5.0) : 0.0;
          var gnx = gk.rc * gk.x - gk.rs * gk.y + gExc;
          var gny = gk.rs * gk.x + gk.rc * gk.y;
          gk.x = gnx; gk.y = gny;
          grvL += gny * gk.gL;
          grvR += gny * gk.gR;
        }
      }

      // --- Stage 5: Hydraulic Damper Compression & Relief Valve Hiss ---
      var hydL = 0.0, hydR = 0.0;
      if (t > 0.13 && t < 1.15) {
        var ht = t - 0.13;
        var hEnv = (1 - Math.exp(-ht / 0.042)) * Math.exp(-ht / 0.28);
        var hFreq = (138 + 220 * Math.exp(-ht / 0.24)) * pitchScale;
        hydPhase += 2 * Math.PI * hFreq / sr;
        hydSvf.set(clamp(hFreq * 2.4, 200, 1800), 3.4);
        var hGroan = (Math.sin(hydPhase) * 0.45 + Math.sin(hydPhase * 2.02) * 0.28 + hydSvf.step(w1).bp * 0.68) * hEnv * 0.56;
        hydL += hGroan * 1.06;
        hydR += hGroan * 0.94;
      }

      if (t > 0.30 && t < 2.05) {
        var vt = t - 0.30;
        var bleedDur = 1.32;
        var vEnv = 0.0;
        if (vt < bleedDur) {
          var openR = 1.0 - Math.exp(-vt / 0.022);
          var decayR = Math.exp(-vt / 0.68);
          var closeR = vt > bleedDur - 0.045 ? (bleedDur - vt) / 0.045 : 1.0;
          vEnv = openR * decayR * Math.max(0, closeR);
        }
        var jetFreq1 = clamp((4800 - 2400 * (vt / bleedDur)) * pitchScale, 1200, sr * 0.42);
        var jetFreq2 = clamp((2600 - 1100 * (vt / bleedDur)) * pitchScale, 800, sr * 0.42);
        hissSvf1L.set(jetFreq1, 2.2); hissSvf1R.set(jetFreq1 * 1.02, 2.2);
        hissSvf2L.set(jetFreq2, 1.8); hissSvf2R.set(jetFreq2 * 0.98, 1.8);
        var pnL = pinkHissL() + w1 * 0.40;
        var pnR = pinkHissR() + w2 * 0.40;
        var jetL = (hissSvf1L.step(pnL).bp * 0.65 + hissSvf2L.step(w1).bp * 0.45) * vEnv * 0.64;
        var jetR = (hissSvf1R.step(pnR).bp * 0.65 + hissSvf2R.step(w2).bp * 0.45) * vEnv * 0.64;

        // Crisp valve-seat shutoff click right at vt == bleedDur
        var shutClick = 0.0;
        if (vt >= bleedDur - 0.002 && vt < bleedDur + 0.025) {
          var ct = vt - (bleedDur - 0.002);
          shutClick = valveClickSvf.step(w1).bp * Math.exp(-ct / 0.0038) * 0.32;
        }
        hydL += jetL * 1.08 + shutClick;
        hydR += jetR * 0.92 + shutClick;
      }

      // Impact chassis through ADAA saturation; keep rattle, gravel & hydraulic hiss crystal clear!
      var impL = subSig + concLo + concHiLOut + legL * 0.78;
      var impR = subSig + concLo + concHiROut + legR * 0.78;
      L[i] = adaaL.process(impL * 0.68) * 0.92 + ratL * 0.92 + grvL * 1.28 + hydL;
      R[i] = adaaR.process(impR * 0.68) * 0.92 + ratR * 0.92 + grvR * 1.28 + hydR;
    }

    // Mode A cohesion & punchy weight while leaving causal gravel & hydraulic tail vivid
    applySmoothCompressor(L, R, sr, {
      thresholdDb: -13.0,
      ratio: 3.1,
      kneeDb: 6.5,
      attackMs: 3.0,
      releaseMs: 78.0,
      makeupDb: 3.4
    });

    finalizeOneShot(L, R, sr, 0.35, 32.0, 0.80, 0.95);
    return { L: L, R: R, sampleRate: sr };
  }

  // ============================================================================
  // 10. Per-Sample-Rate PCM Cache & Dispatcher
  // ============================================================================

  var SFX_SYNTHS = {
    armor_ricochet: synthArmorRicochet,
    thin_plate: synthThinPlate,
    guitar_riff: synthGuitarRiff,
    ui_lockon: synthUiLockon,
    heavy_anvil: synthHeavyAnvil,
    mech_landing: synthMechLanding
  };

  // Global per-sample-rate PCM cache (shared across instances, zero redundant synthesis)
  var pcmCache = Object.create(null);

  function hasOverrides(opts) {
    if (!opts || typeof opts !== 'object') return false;
    for (var k in opts) {
      if (Object.prototype.hasOwnProperty.call(opts, k)) return true;
    }
    return false;
  }

  function getCachedSfxPcm(id, sr, overrideParams) {
    var fn = SFX_SYNTHS[id];
    if (!fn) {
      throw new Error('Unknown SFX id: ' + id);
    }
    if (hasOverrides(overrideParams)) {
      return fn(sr, overrideParams);
    }
    var key = 'sfx:' + id + '@' + sr;
    if (!pcmCache[key]) {
      pcmCache[key] = fn(sr, null);
    }
    return pcmCache[key];
  }

  function getCachedBgmPartPcm(partId, sr) {
    var key = 'bgm:' + partId + '@' + sr;
    if (!pcmCache[key]) {
      pcmCache[key] = renderBgmPartStem(partId, sr);
    }
    return pcmCache[key];
  }

  function getCachedHangarIRPcm(sr) {
    var key = 'ir:hangar@' + sr;
    if (!pcmCache[key]) {
      pcmCache[key] = renderHangarIR(sr);
    }
    return pcmCache[key];
  }

  function pcmToAudioBuffer(audioCtx, pcm) {
    var buf = audioCtx.createBuffer(2, pcm.L.length, pcm.sampleRate);
    if (buf.copyToChannel) {
      buf.copyToChannel(pcm.L, 0);
      buf.copyToChannel(pcm.R, 1);
    } else {
      buf.getChannelData(0).set(pcm.L);
      buf.getChannelData(1).set(pcm.R);
    }
    return buf;
  }

  // ============================================================================
  // 11. Engine Instance Factory (Web Audio Graph + Offline Verification API)
  // ============================================================================

  function createEngine(audioCtx, destinationNode) {
    var hasWebAudio = !!(audioCtx && typeof audioCtx.createGain === 'function' && destinationNode);
    var defaultSr = (audioCtx && audioCtx.sampleRate) ? audioCtx.sampleRate : 48000;
    var isOffline = hasWebAudio && typeof OfflineAudioContext !== 'undefined' && (audioCtx instanceof OfflineAudioContext);

    // Per-context AudioBuffer cache
    var audioBufCache = Object.create(null);

    function getAudioBufferForSfx(id, overrideParams) {
      if (hasOverrides(overrideParams)) {
        return pcmToAudioBuffer(audioCtx, getCachedSfxPcm(id, audioCtx.sampleRate, overrideParams));
      }
      var key = 'sfx:' + id + '@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        audioBufCache[key] = pcmToAudioBuffer(audioCtx, getCachedSfxPcm(id, audioCtx.sampleRate, null));
      }
      return audioBufCache[key];
    }

    function getAudioBufferForBgmPart(partId) {
      var key = 'bgm:' + partId + '@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        audioBufCache[key] = pcmToAudioBuffer(audioCtx, getCachedBgmPartPcm(partId, audioCtx.sampleRate));
      }
      return audioBufCache[key];
    }

    function getAudioBufferForHangarIR() {
      var key = 'ir:hangar@' + audioCtx.sampleRate;
      if (!audioBufCache[key]) {
        audioBufCache[key] = pcmToAudioBuffer(audioCtx, getCachedHangarIRPcm(audioCtx.sampleRate));
      }
      return audioBufCache[key];
    }

    // Transparent C1-continuous soft-knee master safety curve (pre-scaled 0.25 -> linear [-4, +4])
    // Linear up to 0.80 (Mode C BGM at ~0.40 passes 100% untouched), smooth ceiling at 0.94 (0 clips)
    var masterSoftKneeCurve = (function () {
      var N = 8193;
      var curve = new Float32Array(N);
      for (var i = 0; i < N; i++) {
        var x = (-1.0 + (2.0 * i) / (N - 1)) * 4.0;
        curve[i] = softKneeLimit(x, 0.80, 0.94);
      }
      return curve;
    })();

    // Master chain builder: STRICTLY connects ONLY to destinationNode.
    // Encapsulates DC-blocking HPF + ConvolverNode + C1 safety BEFORE masterFade so stopAll()
    // can smoothly fade and retire the ENTIRE chain (< -70 dBFS within 40ms).
    function buildMasterChain() {
      if (!hasWebAudio) return null;
      var now = audioCtx.currentTime;

      var masterFade = audioCtx.createGain();
      masterFade.gain.setValueAtTime(1.0, now);
      masterFade.connect(destinationNode);

      var preScale = audioCtx.createGain();
      preScale.gain.setValueAtTime(0.25, now);
      var masterSafety = audioCtx.createWaveShaper();
      masterSafety.curve = masterSoftKneeCurve;
      masterSafety.oversample = '2x';
      preScale.connect(masterSafety);
      masterSafety.connect(masterFade);

      var dcFilter = audioCtx.createBiquadFilter();
      dcFilter.type = 'highpass';
      dcFilter.frequency.setValueAtTime(20, now);
      dcFilter.Q.setValueAtTime(0.707, now);
      dcFilter.connect(preScale);

      var sfxBus = audioCtx.createGain();
      sfxBus.gain.setValueAtTime(0.92, now);
      sfxBus.connect(dcFilter);

      // Dry HUD bus for UI sounds (no hangar reverb)
      var uiBus = audioCtx.createGain();
      uiBus.gain.setValueAtTime(0.92, now);
      uiBus.connect(dcFilter);

      // BGM bus (parts already contain exact shared 4x4 Hadamard FDN hangar reverb)
      var bgmBus = audioCtx.createGain();
      bgmBus.gain.setValueAtTime(1.0, now);
      bgmBus.connect(dcFilter);

      // Shared hangar ConvolverNode for subtle live SFX spatial glue
      var reverbSend = audioCtx.createGain();
      reverbSend.gain.setValueAtTime(1.0, now);
      var convolver = audioCtx.createConvolver();
      convolver.normalize = false;
      convolver.buffer = getAudioBufferForHangarIR();
      var reverbReturn = audioCtx.createGain();
      reverbReturn.gain.setValueAtTime(0.22, now);

      reverbSend.connect(convolver);
      convolver.connect(reverbReturn);
      reverbReturn.connect(dcFilter);

      return {
        masterFade: masterFade,
        masterSafety: masterSafety,
        dcFilter: dcFilter,
        sfxBus: sfxBus,
        uiBus: uiBus,
        bgmBus: bgmBus,
        reverbSend: reverbSend,
        convolver: convolver,
        reverbReturn: reverbReturn
      };
    }

    var chain = buildMasterChain();

    // BGM part state
    var bgmPartState = {};
    for (var p = 0; p < BGM_PART_DEFS.length; p++) {
      bgmPartState[BGM_PART_DEFS[p].id] = BGM_PART_DEFS[p].defaultEnabled;
    }

    var bgmRunning = false;
    var bgmActiveNodes = null; // { fadeGain, parts: { id: { src, gain } } }

    // Active SFX voices for voice limiting (15ms steal fade) & micro-variation
    var activeVoices = [];
    var MAX_TOTAL_VOICES = 8;
    var triggerCounter = 0;

    function pruneFinishedVoices(now) {
      for (var i = activeVoices.length - 1; i >= 0; i--) {
        if (activeVoices[i].endTime <= now) {
          activeVoices.splice(i, 1);
        }
      }
    }

    function stealVoice(voice, now) {
      try {
        voice.gainNode.gain.cancelScheduledValues(now);
        voice.gainNode.gain.setValueAtTime(voice.gainNode.gain.value, now);
        voice.gainNode.gain.linearRampToValueAtTime(0.0, now + 0.015);
        voice.src.stop(now + 0.018);
      } catch (e) {
        // Ignore already-stopped source
      }
    }

    // Per-sound routing & micro-variation profile
    var SFX_PROFILE = {
      armor_ricochet: { bus: 'sfx', revSend: 0.24, maxPerId: 3, rateVar: 0.018, gainVar: 0.06, toneVar: 0.08 },
      thin_plate:     { bus: 'sfx', revSend: 0.22, maxPerId: 4, rateVar: 0.024, gainVar: 0.07, toneVar: 0.10 },
      guitar_riff:    { bus: 'sfx', revSend: 0.05, maxPerId: 1, rateVar: 0.000, gainVar: 0.02, toneVar: 0.00 },
      ui_lockon:      { bus: 'ui',  revSend: 0.00, maxPerId: 3, rateVar: 0.010, gainVar: 0.04, toneVar: 0.05 },
      heavy_anvil:    { bus: 'sfx', revSend: 0.26, maxPerId: 3, rateVar: 0.014, gainVar: 0.05, toneVar: 0.06 },
      mech_landing:   { bus: 'sfx', revSend: 0.28, maxPerId: 2, rateVar: 0.016, gainVar: 0.05, toneVar: 0.08 }
    };

    function trigger(id, overrideParams) {
      if (!hasWebAudio || !SFX_SYNTHS[id]) return;
      if (!chain) chain = buildMasterChain();

      var now = audioCtx.currentTime;
      pruneFinishedVoices(now);

      var prof = SFX_PROFILE[id] || { bus: 'sfx', revSend: 0.15, maxPerId: 3, rateVar: 0.012, gainVar: 0.05, toneVar: 0.06 };

      // Enforce per-ID voice limit (15ms steal fade)
      var sameVoices = [];
      for (var i = 0; i < activeVoices.length; i++) {
        if (activeVoices[i].id === id) sameVoices.push(activeVoices[i]);
      }
      while (sameVoices.length >= prof.maxPerId) {
        var oldestSame = sameVoices.shift();
        stealVoice(oldestSame, now);
        var idxS = activeVoices.indexOf(oldestSame);
        if (idxS >= 0) activeVoices.splice(idxS, 1);
      }

      // Enforce global SFX voice limit (15ms steal fade)
      while (activeVoices.length >= MAX_TOTAL_VOICES) {
        var oldest = activeVoices.shift();
        stealVoice(oldest, now);
      }

      var buf = getAudioBufferForSfx(id, overrideParams);
      var src = audioCtx.createBufferSource();
      src.buffer = buf;

      // Deterministic subtle micro-variation on rapid-fire triggers (skipped on 1st trigger for reference parity)
      var vIdx = triggerCounter++;
      var varRng = createRng(104729 + vIdx * 7919 + id.length * 131);
      var rate = 1.0;
      var vGain = 1.0;
      if (vIdx > 0 && !hasOverrides(overrideParams)) {
        if (prof.rateVar > 0) rate = 1.0 + (varRng() * 2 - 1) * prof.rateVar;
        if (prof.gainVar > 0) vGain = 1.0 + (varRng() * 2 - 1) * prof.gainVar;
      }
      src.playbackRate.setValueAtTime(rate, now);

      var voiceGain = audioCtx.createGain();
      voiceGain.gain.setValueAtTime(vGain, now);

      // Optional micro-tilt variation filter for natural rapid-fire realism
      if (vIdx > 0 && prof.toneVar > 0 && !hasOverrides(overrideParams)) {
        var tilt = audioCtx.createBiquadFilter();
        tilt.type = 'highshelf';
        tilt.frequency.setValueAtTime(3200, now);
        tilt.gain.setValueAtTime((varRng() * 2 - 1) * 1.4, now);
        src.connect(tilt);
        tilt.connect(voiceGain);
      } else {
        src.connect(voiceGain);
      }

      if (prof.bus === 'ui') {
        voiceGain.connect(chain.uiBus);
      } else {
        voiceGain.connect(chain.sfxBus);
        if (prof.revSend > 0) {
          var send = audioCtx.createGain();
          send.gain.setValueAtTime(prof.revSend, now);
          voiceGain.connect(send);
          send.connect(chain.reverbSend);
        }
      }

      src.start(now);
      var estEnd = now + (buf.duration / rate) + 0.05;
      var entry = { id: id, src: src, gainNode: voiceGain, endTime: estEnd };
      activeVoices.push(entry);

      src.onended = function () {
        var idx = activeVoices.indexOf(entry);
        if (idx >= 0) activeVoices.splice(idx, 1);
      };
    }

    function stopBgmNodes(now, fadeSec) {
      if (!bgmActiveNodes) return;
      var nodes = bgmActiveNodes;
      bgmActiveNodes = null;
      bgmRunning = false;

      try {
        var fg = nodes.fadeGain.gain;
        fg.cancelScheduledValues(now);
        fg.setValueAtTime(fg.value, now);
        fg.linearRampToValueAtTime(0.0, now + fadeSec);
        var stopAt = now + fadeSec + 0.005;
        for (var pid in nodes.parts) {
          if (Object.prototype.hasOwnProperty.call(nodes.parts, pid)) {
            try { nodes.parts[pid].src.stop(stopAt); } catch (e) {}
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
      if (!chain) chain = buildMasterChain();
      var now = audioCtx.currentTime;

      if (!want) {
        stopBgmNodes(now, 0.025);
        return;
      }
      if (bgmRunning && bgmActiveNodes) return;

      var fadeGain = audioCtx.createGain();
      fadeGain.gain.setValueAtTime(0.0, now);
      fadeGain.gain.linearRampToValueAtTime(1.0, now + 0.040);
      fadeGain.connect(chain.bgmBus);

      var partsMap = {};
      for (var i = 0; i < BGM_PART_DEFS.length; i++) {
        var pid = BGM_PART_DEFS[i].id;
        var pBuf = getAudioBufferForBgmPart(pid);
        var src = audioCtx.createBufferSource();
        src.buffer = pBuf;
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = pBuf.duration;

        var pGain = audioCtx.createGain();
        pGain.gain.setValueAtTime(bgmPartState[pid] ? 1.0 : 0.0, now);

        src.connect(pGain);
        pGain.connect(fadeGain);
        // Sample-locked synchronous start (works identically in AudioContext and OfflineAudioContext!)
        src.start(now);

        partsMap[pid] = { src: src, gain: pGain };
      }

      bgmActiveNodes = { fadeGain: fadeGain, parts: partsMap };
      bgmRunning = true;
    }

    function getBgmParts() {
      var list = [];
      for (var i = 0; i < BGM_PART_DEFS.length; i++) {
        var def = BGM_PART_DEFS[i];
        list.push({
          id: def.id,
          label: def.label,
          enabled: !!bgmPartState[def.id]
        });
      }
      return list;
    }

    function setBgmPartEnabled(partId, enabled) {
      if (!Object.prototype.hasOwnProperty.call(bgmPartState, partId)) return;
      var want = !!enabled;
      bgmPartState[partId] = want;

      if (hasWebAudio && bgmActiveNodes && bgmActiveNodes.parts[partId]) {
        var now = audioCtx.currentTime;
        var gParam = bgmActiveNodes.parts[partId].gain.gain;
        gParam.cancelScheduledValues(now);
        gParam.setValueAtTime(gParam.value, now);
        // Smooth 35ms clickless ramp muting BOTH dry & shared FDN reverb of that part
        gParam.linearRampToValueAtTime(want ? 1.0 : 0.0, now + 0.035);
      }
    }

    function stopAll() {
      if (!hasWebAudio) {
        bgmRunning = false;
        return;
      }
      var now = audioCtx.currentTime;
      var fadeSec = 0.018; // 18ms smooth fade -> strictly 0.0 (-inf dBFS) well before +40ms/+50ms!
      var oldChain = chain;

      // 1. Fade out the ENTIRE master chain AFTER dcFilter AND ConvolverNode
      if (oldChain) {
        try {
          var mf = oldChain.masterFade.gain;
          mf.cancelScheduledValues(now);
          mf.setValueAtTime(1.0, now);
          mf.linearRampToValueAtTime(0.0, now + fadeSec);
        } catch (e) {}
      }

      // 2. Schedule clean stops for all active SFX & BGM sources AFTER masterFade reaches 0.0
      var stopAt = now + fadeSec + 0.003;
      for (var i = 0; i < activeVoices.length; i++) {
        try { activeVoices[i].src.stop(stopAt); } catch (e) {}
      }
      activeVoices.length = 0;

      if (bgmActiveNodes) {
        for (var pid in bgmActiveNodes.parts) {
          if (Object.prototype.hasOwnProperty.call(bgmActiveNodes.parts, pid)) {
            try { bgmActiveNodes.parts[pid].src.stop(stopAt); } catch (e) {}
          }
        }
        bgmActiveNodes = null;
      }
      bgmRunning = false;

      // 3. Disconnect retired chain once faded (in live AudioContext; OfflineAudioContext stays at 0.0)
      if (oldChain && !isOffline && typeof setTimeout === 'function') {
        setTimeout(function () {
          try { oldChain.masterFade.disconnect(); } catch (e) {}
          try { oldChain.convolver.disconnect(); } catch (e) {}
          try { oldChain.dcFilter.disconnect(); } catch (e) {}
        }, 45);
      }

      // 4. Immediately install a fresh, silent master chain ready for new triggers
      chain = buildMasterChain();
    }

    function renderBgmMix(customSr) {
      var sr = customSr || defaultSr;
      var n = Math.round(BGM_LOOP_SEC * sr);
      var L = new Float32Array(n);
      var R = new Float32Array(n);

      for (var i = 0; i < BGM_PART_DEFS.length; i++) {
        var pid = BGM_PART_DEFS[i].id;
        if (!bgmPartState[pid]) continue;
        var stem = getCachedBgmPartPcm(pid, sr);
        for (var k = 0; k < n; k++) {
          L[k] += stem.L[k];
          R[k] += stem.R[k];
        }
      }

      // Mode C: zero compression, wide breathing headroom, only high-threshold C1 soft-knee safety
      applySoftKneeStereo(L, R, 0.85, 0.96);
      return { L: L, R: R, sampleRate: sr };
    }

    function renderMix(id, overrideParams, customSr) {
      var sr = customSr || defaultSr;
      if (id === 'bgm_hangar') {
        return renderBgmMix(sr);
      }
      var pcm = getCachedSfxPcm(id, sr, overrideParams);
      // Return copies so callers can inspect/modify safely without mutating cache
      return {
        L: new Float32Array(pcm.L),
        R: new Float32Array(pcm.R),
        sampleRate: pcm.sampleRate
      };
    }

    return {
      trigger: trigger,
      setBgm: setBgm,
      getBgmParts: getBgmParts,
      setBgmPartEnabled: setBgmPartEnabled,
      stopAll: stopAll,
      renderMix: renderMix,
      renderBgmMix: renderBgmMix,
      meta: {
        summary: 'v5の3モード（A:誇張インパクト / B:実在感・物理連鎖 / C:空間・引き算）を音ごとに切替設計した、完全ゼロ依存・純JS DSPエンジン。',
        notes: [
          'Mode A (誇張・インパクト主導): armor_ricochet (欠如基音付き低域質量+ADAA+コンプ+斜角削り+スピン跳飛ドップラー+火花), thin_plate (265Hz超HPF・サブベース零・von Karman張力降下グライド付き22モード+リベットビビリ), ui_lockon (ドライHUD専用・182-255Hz触覚サンプ+高域スナップ/艶・AC6風硬質ロックオン), mech_landing (震動サブ+コンクリート破砕→鋼脚フレーム→外装ラトル→PhISEM砂利→油圧ダンパー＆リリーフ弁の因果連鎖).',
          'Mode B (実在感・物理連鎖主導): guitar_riff (Drop C・4次Lagrange位相遅延補償導波管+剛性分散AP+多軸パームミュート+合算IMD→2倍OS 3段非対称ADAA真空管アンプ＆電源サグ→4x12閉箱キャビEQ/フィズノッチ/近接反射→独立ステレオダブルトラック), heavy_anvil (110mm自由支持鋳鋼・Faust tanh(u/2)高精度減衰+非対称ダブレット揺らぎ).',
          'Mode C (空間・引き算主導): bgm_hangar (60BPM・24秒完全シームレス循環ループ・5パート独立ON/OFF、3極1/fピンクノイズ2帯域呼吸ダクト+10秒超多パーシャル冷涼パッド+疎な結晶モチーフ+控えめテレメトリ+基礎ドローン、共有4x4 Hadamard FDN格納庫リバーブに線形統合・無圧縮余白重視).',
          '安全規律: 全段C1連続ソフトニーリミッターのみ使用、48kHz/44.1kHz動的対応＆PCMキャッシュ、stopAll()でDC HPF・ConvolverNodeごと18msフェード退避＆新マスター再構築により+40ms以内<-70dBFS完全消音.'
        ].join(' ')
      }
    };
  }

  root.__AC_V2_BENCH__ = root.__AC_V2_BENCH__ || {};
  root.__AC_V2_BENCH__[ENGINE_ID] = {
    create: createEngine
  };
})(typeof window !== 'undefined' ? window : globalThis);
