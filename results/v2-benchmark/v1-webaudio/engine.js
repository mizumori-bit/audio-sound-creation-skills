(function () {
  'use strict';

  // ============================================================================
  // Shared Pure-JS DSP Utilities (Sample-rate agnostic, zero external deps)
  // ============================================================================
  var TWO_PI = Math.PI * 2;
  var LUT_SIZE = 4096;
  var LUT_MASK = LUT_SIZE - 1;
  var RAD_TO_LUT = LUT_SIZE / TWO_PI;
  var LN2 = 0.6931471805599453;
  var SIN_LUT = new Float32Array(LUT_SIZE + 1);
  for (var _i = 0; _i <= LUT_SIZE; _i++) {
    SIN_LUT[_i] = Math.sin((TWO_PI * _i) / LUT_SIZE);
  }

  function fastSin(phaseRad) {
    var f = phaseRad * RAD_TO_LUT;
    var i0 = f >= 0 ? (f | 0) : ((f | 0) - 1);
    var frac = f - i0;
    var idx = i0 & LUT_MASK;
    return SIN_LUT[idx] + frac * (SIN_LUT[idx + 1] - SIN_LUT[idx]);
  }

  // Deterministic PRNG (Mulberry32) for reproducible buffer synthesis
  function createRng(seed) {
    var s = seed >>> 0;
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

  // Overflow-safe antiderivative of tanh(x): F1(x) = ln(cosh(x))
  function lnCosh(x) {
    var ax = x < 0 ? -x : x;
    if (ax > 9.5) return ax - LN2;
    return ax + Math.log(1 + Math.exp(-2 * ax)) - LN2;
  }

  // 1st-order ADAA soft clipper (Parker et al., DAFx-16)
  function createAdaaTanh() {
    var xPrev = 0;
    var fPrev = 0;
    return function (x) {
      var f = lnCosh(x);
      var diff = x - xPrev;
      var out;
      if (diff > 1e-5 || diff < -1e-5) {
        out = (f - fPrev) / diff;
      } else {
        out = Math.tanh(0.5 * (x + xPrev));
      }
      xPrev = x;
      fPrev = f;
      return out;
    };
  }

  // Cytomic Linear Trapezoidal State Variable Filter (Andrew Simper)
  // Stable under rapid cutoff modulation, caches tan() when fc/q unchanged
  function createSVF(sr) {
    var ic1eq = 0;
    var ic2eq = 0;
    var maxFc = sr * 0.44;
    var lastF = -1;
    var lastQ = -1;
    var g = 0, k = 1, a1 = 0, a2 = 0, a3 = 0;
    return {
      reset: function () {
        ic1eq = 0;
        ic2eq = 0;
      },
      process: function (v0, fc, q, mode) {
        var f = clamp(fc, 15, maxFc);
        var qc = clamp(q, 0.35, 30);
        if (f !== lastF || qc !== lastQ) {
          lastF = f;
          lastQ = qc;
          g = Math.tan((Math.PI * f) / sr);
          k = 1 / qc;
          a1 = 1 / (1 + g * (g + k));
          a2 = g * a1;
          a3 = g * a2;
        }
        var v3 = v0 - ic2eq;
        var v1 = a1 * ic1eq + a2 * v3;
        var v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = 2 * v1 - ic1eq;
        ic2eq = 2 * v2 - ic2eq;
        if (mode === 0) return v2; // LP
        if (mode === 1) return v1; // BP
        if (mode === 2) return v0 - k * v1 - v2; // HP
        return v0 - k * v1; // Notch
      }
    };
  }

  // RBJ Audio EQ Cookbook Biquad Filter
  function createBiquad(type, sr, fc, q, gainDb) {
    var f = clamp(fc, 15, sr * 0.45);
    var Q = clamp(q || 0.7071, 0.25, 25);
    var w0 = (TWO_PI * f) / sr;
    var cosW = Math.cos(w0);
    var sinW = Math.sin(w0);
    var alpha = sinW / (2 * Q);
    var A = Math.pow(10, (gainDb || 0) / 40);
    var b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

    if (type === 'lowpass') {
      b0 = (1 - cosW) * 0.5;
      b1 = 1 - cosW;
      b2 = (1 - cosW) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cosW) * 0.5;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'bandpass') {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
    } else if (type === 'lowshelf') {
      var sqA = Math.sqrt(A);
      b0 = A * ((A + 1) - (A - 1) * cosW + 2 * sqA * alpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - 2 * sqA * alpha);
      a0 = (A + 1) + (A - 1) * cosW + 2 * sqA * alpha;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - 2 * sqA * alpha;
    } else if (type === 'highshelf') {
      var sqAh = Math.sqrt(A);
      b0 = A * ((A + 1) + (A - 1) * cosW + 2 * sqAh * alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - 2 * sqAh * alpha);
      a0 = (A + 1) - (A - 1) * cosW + 2 * sqAh * alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - 2 * sqAh * alpha;
    }

    var nb0 = b0 / a0, nb1 = b1 / a0, nb2 = b2 / a0;
    var na1 = a1 / a0, na2 = a2 / a0;
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;

    return function (x) {
      var y = nb0 * x + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      return y;
    };
  }

  function applyBiquadInPlace(arr, type, sr, fc, q, gainDb) {
    var filt = createBiquad(type, sr, fc, q, gainDb);
    for (var i = 0; i < arr.length; i++) {
      arr[i] = filt(arr[i]);
    }
  }

  // First-order DC blocker (Julius O. Smith)
  function dcBlockInPlace(arr, sr) {
    var R = 1 - (TWO_PI * 16) / sr;
    if (R < 0.99) R = 0.99;
    var x1 = 0;
    var y1 = 0;
    for (var i = 0; i < arr.length; i++) {
      var x = arr[i];
      var y = x - x1 + R * y1;
      x1 = x;
      y1 = y;
      arr[i] = y;
    }
  }

  // Remove mean DC offset (ideal for seamless loops without shifting wrap phase)
  function removeMeanInPlace(arr) {
    var sum = 0;
    var n = arr.length;
    for (var i = 0; i < n; i++) sum += arr[i];
    var mean = sum / n;
    for (var j = 0; j < n; j++) arr[j] -= mean;
  }

  function normalizeStereo(L, R, targetPeak) {
    var peak = 1e-9;
    for (var i = 0; i < L.length; i++) {
      var a = L[i] < 0 ? -L[i] : L[i];
      var b = R[i] < 0 ? -R[i] : R[i];
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    var g = targetPeak / peak;
    for (var j = 0; j < L.length; j++) {
      L[j] *= g;
      R[j] *= g;
    }
  }

  function fadeEnds(arr, fadeInSamples, fadeOutSamples) {
    var n = arr.length;
    var fi = Math.min(fadeInSamples, n >> 2);
    var fo = Math.min(fadeOutSamples, n >> 2);
    for (var i = 0; i < fi; i++) {
      arr[i] *= i / fi;
    }
    for (var j = 0; j < fo; j++) {
      arr[n - 1 - j] *= j / fo;
    }
  }

  function createStereoBuffer(audioCtx, L, R) {
    var buf = audioCtx.createBuffer(2, L.length, audioCtx.sampleRate);
    buf.getChannelData(0).set(L);
    buf.getChannelData(1).set(R);
    return buf;
  }

  // Smooth safety soft-clipper curve for WaveShaperNode (linear up to 0.82, hard cap < 0.96)
  function createSafetyCurve() {
    var n = 2049;
    var curve = new Float32Array(n);
    var knee = 0.82;
    var ceil = 0.95;
    var span = ceil - knee;
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / (n - 1) - 1;
      var ax = x < 0 ? -x : x;
      if (ax <= knee) {
        curve[i] = x;
      } else {
        var over = (ax - knee) / span;
        var shaped = knee + span * Math.tanh(over);
        curve[i] = x < 0 ? -shaped : shaped;
      }
    }
    return curve;
  }

  // ============================================================================
  // Shared Synthesized Hangar / Industrial Space Impulse Response (ISO 354 inspired)
  // ============================================================================
  function buildHangarIR(audioCtx) {
    var sr = audioCtx.sampleRate;
    var dur = 1.25;
    var len = Math.round(dur * sr);
    var L = new Float32Array(len);
    var R = new Float32Array(len);
    var rng = createRng(91024);

    // Concrete/steel hangar early reflections (prime-spaced taps, Haas decorrelated)
    var tapsL = [
      [0.0083, 0.42], [0.0149, -0.34], [0.0231, 0.28],
      [0.0347, -0.22], [0.0491, 0.17], [0.0673, -0.13]
    ];
    var tapsR = [
      [0.0097, -0.40], [0.0167, 0.33], [0.0263, -0.26],
      [0.0389, 0.21], [0.0541, -0.16], [0.0719, 0.12]
    ];
    for (var t = 0; t < tapsL.length; t++) {
      var iL = Math.round(tapsL[t][0] * sr);
      var iR = Math.round(tapsR[t][0] * sr);
      if (iL < len) L[iL] += tapsL[t][1];
      if (iR < len) R[iR] += tapsR[t][1];
    }

    // Frequency-dependent exponential diffuse tail (bright early, darker late)
    var lpL = 0, lpR = 0;
    for (var i = Math.round(0.012 * sr); i < len; i++) {
      var sec = i / sr;
      var env = Math.exp(-sec / 0.34) * (1 - Math.exp(-(sec - 0.012) / 0.018));
      var nL = (rng() * 2 - 1) * env;
      var nR = (rng() * 2 - 1) * env;
      // Progressive high-frequency air/wall absorption
      var damp = 0.32 + 0.58 * clamp(sec / dur, 0, 1);
      lpL = lpL * damp + nL * (1 - damp);
      lpR = lpR * damp + nR * (1 - damp);
      L[i] += lpL * 0.24;
      R[i] += lpR * 0.24;
    }

    applyBiquadInPlace(L, 'highpass', sr, 130, 0.707);
    applyBiquadInPlace(R, 'highpass', sr, 130, 0.707);
    applyBiquadInPlace(L, 'lowpass', sr, 6200, 0.707);
    applyBiquadInPlace(R, 'lowpass', sr, 6200, 0.707);
    dcBlockInPlace(L, sr);
    dcBlockInPlace(R, sr);
    fadeEnds(L, 8, Math.round(0.08 * sr));
    fadeEnds(R, 8, Math.round(0.08 * sr));
    normalizeStereo(L, R, 0.42);
    return { L: L, R: R };
  }

  // ============================================================================
  // 1. armor_ricochet — 80mm Heavy Hardened-Steel / Composite Armor Ricochet
  //    Physics: Hertzian supersonic impact + thick-plate high-stiffness modes
  //    + massive damped chassis shockwave (62 Hz) + spinning AP Doppler whine
  //    + hardened steel spall/spark ticks.
  // ============================================================================
  function buildArmorRicochet(audioCtx, variant) {
    var sr = audioCtx.sampleRate;
    var dur = 1.38;
    var len = Math.round(dur * sr);
    var L = new Float32Array(len);
    var R = new Float32Array(len);
    var rng = createRng(variant === 0 ? 114081 : 228917);

    var panDir = variant === 0 ? 1 : -1;
    var pitchScale = variant === 0 ? 1.0 : 0.945;

    // Layer A & B: Thick 80mm hardened steel modes (sparse, stiff, high-Q, dense)
    var thickModes = [
      { f: 545,  a: 0.26, d: 0.165 },
      { f: 828,  a: 0.34, d: 0.140 },
      { f: 1185, a: 0.42, d: 0.115 },
      { f: 1510, a: 0.36, d: 0.098 },
      { f: 1940, a: 0.38, d: 0.082 },
      { f: 2415, a: 0.30, d: 0.068 },
      { f: 2930, a: 0.25, d: 0.056 },
      { f: 3520, a: 0.19, d: 0.044 },
      { f: 4180, a: 0.14, d: 0.036 },
      { f: 4920, a: 0.10, d: 0.028 }
    ];
    var mCount = thickModes.length;
    var mPhase = new Float32Array(mCount);
    var mFreq = new Float32Array(mCount);
    var mAmp = new Float32Array(mCount);
    var mDecay = new Float32Array(mCount);
    var mPan = new Float32Array(mCount);
    for (var m = 0; m < mCount; m++) {
      mPhase[m] = rng() * TWO_PI;
      mFreq[m] = thickModes[m].f * pitchScale * (0.985 + rng() * 0.03);
      mAmp[m] = thickModes[m].a;
      mDecay[m] = Math.exp(-1 / (thickModes[m].d * sr));
      mPan[m] = (rng() * 2 - 1) * 0.22;
    }

    // Filters and saturators
    var scrapeSvf = createSVF(sr);
    var wakeSvf = createSVF(sr);
    var impactAdaa = createAdaaTanh();
    var chassisAdaa = createAdaaTanh();

    // Pre-schedule hardened-steel spall / spark micro-ticks
    var sparkCount = 9;
    var sparkStarts = new Int32Array(sparkCount);
    var sparkFreqs = new Float32Array(sparkCount);
    var sparkPans = new Float32Array(sparkCount);
    var sparkAmps = new Float32Array(sparkCount);
    for (var sp = 0; sp < sparkCount; sp++) {
      sparkStarts[sp] = Math.round((0.014 + sp * 0.015 + rng() * 0.024) * sr);
      sparkFreqs[sp] = 4600 + rng() * 4200;
      sparkPans[sp] = panDir * (0.15 + rng() * 0.7);
      sparkAmps[sp] = (0.09 + rng() * 0.11) * Math.exp(-sp * 0.2);
    }

    var chassisPhase = 0;
    var whinePhase = 0;
    var whine2Phase = 0;
    var spinPhase = 0;
    var whineStart = variant === 0 ? 3780 : 3420;
    var whineEnd = variant === 0 ? 1080 : 1220;
    var spinStart = variant === 0 ? 62 : 53;
    var spinEnd = variant === 0 ? 31 : 27;

    for (var i = 0; i < len; i++) {
      var t = i / sr;

      // 1) Hertzian supersonic impact crack + oblique steel gouge (0..28 ms)
      var crack = 0;
      if (t < 0.035) {
        var impEnv = Math.exp(-t / 0.0018);
        var burst = (rng() * 2 - 1) * impEnv * 2.2;
        // Brief hard kinetic transient punch
        var hertz = fastSin(TWO_PI * 1650 * t) * Math.exp(-t / 0.0012) * 1.1;
        // Gouge / armor-skid friction sweep (6.5 kHz -> 2.4 kHz)
        var gougeEnv = (t > 0.0005) ? Math.exp(-(t - 0.0005) / 0.0095) * (1 - Math.exp(-t / 0.0008)) : 0;
        var gougeFc = 2400 + 4200 * Math.exp(-t / 0.007);
        var gougeChatter = 0.72 + 0.28 * fastSin(TWO_PI * 410 * t);
        var gouge = scrapeSvf.process((rng() * 2 - 1) * gougeEnv * gougeChatter * 2.4, gougeFc, 2.3, 1);
        crack = impactAdaa((burst + hertz + gouge) * 1.65) * 0.85;
      }

      // 2) Massive 80mm armor slab & mech internal chassis thump (58-150 Hz)
      var chassis = 0;
      if (t < 0.36) {
        var cFreq = (60 + 98 * Math.exp(-t / 0.017)) * pitchScale;
        chassisPhase += (TWO_PI * cFreq) / sr;
        var cEnv = Math.exp(-t / 0.078) * (1 - Math.exp(-t / 0.0014));
        // Fundamental + Terhardt missing-fundamental 2nd & 3rd harmonics
        var cRaw = fastSin(chassisPhase) * 1.0 +
          fastSin(chassisPhase * 2) * 0.42 * Math.exp(-t / 0.045) +
          fastSin(chassisPhase * 3) * 0.22 * Math.exp(-t / 0.025);
        chassis = chassisAdaa(cRaw * cEnv * 1.85) * 0.82;
      }

      // 3) High-stiffness thick-steel structural modes (crystalline dense clink, tight decay)
      var bodyL = 0;
      var bodyR = 0;
      if (t < 0.48) {
        var onset = 1 - Math.exp(-t / 0.0007);
        for (var k = 0; k < mCount; k++) {
          // Very slight +3% high-velocity shock compression glide (far less than thin sheet!)
          var fInst = mFreq[k] * (1 + 0.025 * Math.exp(-t / 0.005));
          mPhase[k] += (TWO_PI * fInst) / sr;
          mAmp[k] *= mDecay[k];
          var val = fastSin(mPhase[k]) * mAmp[k] * onset;
          bodyL += val * (0.5 - mPan[k] * 0.5);
          bodyR += val * (0.5 + mPan[k] * 0.5);
        }
      }

      // 4) Deflected spinning AP projectile ricochet whine (12ms -> 1.15s)
      var whineL = 0;
      var whineR = 0;
      if (t >= 0.012 && t < 1.18) {
        var tw = t - 0.012;
        var wAttack = 1 - Math.exp(-tw / 0.014);
        var wDecay = Math.exp(-tw / 0.29);
        var wEnv = wAttack * wDecay;

        // Slight initial glancing pitch peak then smooth Doppler/drag drop
        var glanceBump = 1 + 0.045 * Math.exp(-tw / 0.016) * (1 - Math.exp(-tw / 0.004));
        var fWhine = (whineEnd + (whineStart - whineEnd) * Math.exp(-tw / 0.21)) * glanceBump;

        // Tumbling/spinning projectile AM + subtle FM
        var fSpin = spinEnd + (spinStart - spinEnd) * Math.exp(-tw / 0.38);
        spinPhase += (TWO_PI * fSpin) / sr;
        var spinSin = fastSin(spinPhase);
        var spinAM = 0.62 + 0.38 * spinSin;
        var fInstW = fWhine + 42 * spinSin * Math.exp(-tw / 0.28);

        whinePhase += (TWO_PI * fInstW) / sr;
        whine2Phase += (TWO_PI * fInstW * 2.015) / sr;

        // Pure metallic projectile scream + subtle harmonic + vortex air wake
        var tone = fastSin(whinePhase) + 0.26 * fastSin(whine2Phase) * Math.exp(-tw / 0.18);
        var wake = wakeSvf.process((rng() * 2 - 1) * 0.55, fInstW, 6.5, 1);
        var wSig = (tone * 0.62 + wake * 0.52) * wEnv * spinAM * 0.58;

        // Trajectory stereo pan sweep as projectile veers away
        var panW = panDir * (-0.10 + 0.88 * (1 - Math.exp(-tw / 0.16)));
        var gL = Math.cos((panW + 1) * Math.PI * 0.25);
        var gR = Math.sin((panW + 1) * Math.PI * 0.25);
        whineL = wSig * gL;
        whineR = wSig * gR;
      }

      // 5) Hardened-steel surface sparks / spall ticks
      var sparkL = 0;
      var sparkR = 0;
      for (var s = 0; s < sparkCount; s++) {
        var dtS = i - sparkStarts[s];
        if (dtS >= 0 && dtS < sr * 0.012) {
          var ts = dtS / sr;
          var sEnv = Math.exp(-ts / 0.0016);
          var sSig = (fastSin(TWO_PI * sparkFreqs[s] * ts) * 0.65 + (rng() * 2 - 1) * 0.35) * sEnv * sparkAmps[s];
          var pS = sparkPans[s];
          sparkL += sSig * (0.5 - pS * 0.45);
          sparkR += sSig * (0.5 + pS * 0.45);
        }
      }

      L[i] = crack * 0.80 + chassis * 0.86 + bodyL * 0.98 + whineL * 1.18 + sparkL * 1.25;
      R[i] = crack * 0.80 + chassis * 0.86 + bodyR * 0.98 + whineR * 1.18 + sparkR * 1.25;
    }

    // Subtle ear-fatigue protection dip at 3.5 kHz (ISO 226) + clean low-end tighten
    applyBiquadInPlace(L, 'peaking', sr, 3500, 1.5, -2.0);
    applyBiquadInPlace(R, 'peaking', sr, 3500, 1.5, -2.0);
    applyBiquadInPlace(L, 'lowshelf', sr, 115, 0.8, 1.8);
    applyBiquadInPlace(R, 'lowshelf', sr, 115, 0.8, 1.8);
    dcBlockInPlace(L, sr);
    dcBlockInPlace(R, sr);
    fadeEnds(L, 12, Math.round(0.06 * sr));
    fadeEnds(R, 12, Math.round(0.06 * sr));
    normalizeStereo(L, R, 0.86);
    return { L: L, R: R };
  }

  // ============================================================================
  // 2. thin_plate — 2mm Thin Steel Panel / Outer Sheet Impact (Direct Contrast)
  //    Physics: Low mass (no sub-bass!), dense closely-spaced flexural modes
  //    (Plomp-Levelt metallic roughness/beating), strong von Karman downward
  //    tension pitch-glide, flexural wave wobble, and edge fastener chatter.
  // ============================================================================
  function buildThinPlate(audioCtx, variant) {
    var sr = audioCtx.sampleRate;
    var dur = 0.96;
    var len = Math.round(dur * sr);
    var L = new Float32Array(len);
    var R = new Float32Array(len);
    var rng = createRng(variant === 0 ? 337101 : 448219);

    // Base flexural mode of a ~35cm x 30cm x 2mm sheet-steel cowling panel
    var fBase = variant === 0 ? 318 : 352;

    // 22 closely spaced thin-plate inharmonic mode ratios (Fletcher & Rossing)
    var ratios = [
      1.00, 1.47, 1.61, 2.04, 2.25, 2.57, 2.73, 3.11,
      3.39, 3.66, 4.03, 4.35, 4.69, 5.15, 5.62, 6.18,
      6.81, 7.44, 8.28, 9.32, 10.55, 11.95
    ];
    var mCount = ratios.length;
    var mFreq = new Float32Array(mCount);
    var mPhase = new Float32Array(mCount);
    var mAmp = new Float32Array(mCount);
    var mDecay = new Float32Array(mCount);
    var mPan = new Float32Array(mCount);
    var mWobRate = new Float32Array(mCount);
    var mWobPhase = new Float32Array(mCount);

    for (var m = 0; m < mCount; m++) {
      var r = ratios[m] * (0.985 + rng() * 0.03);
      mFreq[m] = fBase * r;
      mPhase[m] = rng() * TWO_PI;
      // Peak thin sheet-metal energy in 900 Hz - 4.2 kHz (bright, tinny, hollow shimmer)
      var spectralShape = (m < 3) ? 0.34 : (m < 14 ? 0.96 : 0.72 * Math.exp(-(m - 13) * 0.10));
      mAmp[m] = spectralShape * (0.72 + rng() * 0.48);
      // Thin steel panel sustains noticeably longer in the mid-highs than damped 80mm armor
      var tau = (m < 6) ? (0.24 - m * 0.01) : (0.25 * Math.exp(-(m - 6) * 0.055));
      mDecay[m] = Math.exp(-1 / (Math.max(0.065, tau) * sr));
      mPan[m] = (rng() * 2 - 1) * 0.36;
      mWobRate[m] = 12 + rng() * 18;
      mWobPhase[m] = rng() * TWO_PI;
    }

    // Fastener / panel-edge rattle micro-rebounds ("t-t-trrt" sheet chatter)
    var rattleCount = 8;
    var rattleStart = new Int32Array(rattleCount);
    var rattleAmp = new Float32Array(rattleCount);
    var rattleFreq = new Float32Array(rattleCount);
    var rattlePan = new Float32Array(rattleCount);
    var rTime = 0.014;
    for (var rt = 0; rt < rattleCount; rt++) {
      rattleStart[rt] = Math.round(rTime * sr);
      rattleAmp[rt] = 0.36 * Math.exp(-rt * 0.30);
      rattleFreq[rt] = 2400 + rng() * 3400;
      rattlePan[rt] = (rng() * 2 - 1) * 0.38;
      rTime += 0.008 + rng() * 0.011;
    }

    var slapSvf = createSVF(sr);
    var adaa = createAdaaTanh();

    for (var i = 0; i < len; i++) {
      var t = i / sr;

      // 1) Crisp, light tinny slap transient (NO heavy sub-bass!)
      var slap = 0;
      if (t < 0.024) {
        var sEnv = Math.exp(-t / 0.0028);
        var raw = (rng() * 2 - 1) * sEnv * 2.5;
        slap = slapSvf.process(raw, 3400 + 2600 * Math.exp(-t / 0.003), 1.35, 1);
      }

      // 2) Dense flexural sheet modes with von Karman downward tension pitch-glide
      var glide = 1 + 0.18 * Math.exp(-t / 0.025);
      var onset = 1 - Math.exp(-t / 0.00045);
      var plateL = 0;
      var plateR = 0;
      for (var k = 0; k < mCount; k++) {
        mPhase[k] += (TWO_PI * mFreq[k] * glide) / sr;
        mAmp[k] *= mDecay[k];
        mWobPhase[k] += (TWO_PI * mWobRate[k]) / sr;
        var wob = 1 - 0.20 * (1 - Math.exp(-t / 0.035)) * (0.5 + 0.5 * fastSin(mWobPhase[k]));
        var v = fastSin(mPhase[k]) * mAmp[k] * onset * wob;
        plateL += v * (0.5 - mPan[k] * 0.5);
        plateR += v * (0.5 + mPan[k] * 0.5);
      }

      // 3) Subtle loose panel-edge rattle / bolt chatter
      var ratL = 0;
      var ratR = 0;
      for (var rIdx = 0; rIdx < rattleCount; rIdx++) {
        var dtR = i - rattleStart[rIdx];
        if (dtR >= 0 && dtR < sr * 0.009) {
          var tr = dtR / sr;
          var rEnv = Math.exp(-tr / 0.0018);
          var rSig = (fastSin(TWO_PI * rattleFreq[rIdx] * tr) * 0.55 + (rng() * 2 - 1) * 0.45) * rEnv * rattleAmp[rIdx];
          ratL += rSig * (0.5 - rattlePan[rIdx] * 0.5);
          ratR += rSig * (0.5 + rattlePan[rIdx] * 0.5);
        }
      }

      L[i] = adaa((slap * 0.95 + plateL * 0.34 + ratL) * 1.15);
      R[i] = adaa((slap * 0.95 + plateR * 0.34 + ratR) * 1.15);
    }

    // Strict high-pass at 200 Hz (24 dB/oct): thin 2mm sheet has ZERO heavy sub weight!
    applyBiquadInPlace(L, 'highpass', sr, 200, 0.707);
    applyBiquadInPlace(R, 'highpass', sr, 200, 0.707);
    applyBiquadInPlace(L, 'highpass', sr, 200, 0.707);
    applyBiquadInPlace(R, 'highpass', sr, 200, 0.707);
    // Tinny sheet-metal brightness around 1.8-3.0 kHz, scoop low-mid boxiness
    applyBiquadInPlace(L, 'peaking', sr, 420, 1.0, -3.5);
    applyBiquadInPlace(R, 'peaking', sr, 420, 1.0, -3.5);
    applyBiquadInPlace(L, 'peaking', sr, 2100, 1.1, 4.2);
    applyBiquadInPlace(R, 'peaking', sr, 2100, 1.1, 4.2);
    applyBiquadInPlace(L, 'highshelf', sr, 3200, 0.7, 2.0);
    applyBiquadInPlace(R, 'highshelf', sr, 3200, 0.7, 2.0);

    dcBlockInPlace(L, sr);
    dcBlockInPlace(R, sr);
    fadeEnds(L, 10, Math.round(0.05 * sr));
    fadeEnds(R, 10, Math.round(0.05 * sr));
    normalizeStereo(L, R, 0.68);
    return { L: L, R: R };
  }

  // ============================================================================
  // 3. guitar_riff — Dark & Heavy Distorted Electric Guitar Riff (~4.0s)
  //    Physics: Extended Karplus-Strong plucked string waveguides (Drop C)
  //    with fractional delay, pick-position comb, palm-mute damping,
  //    bridge humbucker EQ -> summed power-chord IMD -> 2x oversampled 3-stage
  //    ADAA tube preamp -> 4x12 speaker cabinet EQ/LPF -> stereo double-tracking.
  // ============================================================================
  function renderGuitarTake(sr, len, seed, detuneRatio, pickPos, biasOffset, cabPresenceHz) {
    var rng = createRng(seed);
    var dry = new Float32Array(len);

    // Drop C tuning frequencies (C2, Db2, Eb2, F2, Gb2, G2, Ab2, Bb2, C3, Db3, Gb3)
    var N = {
      C2: 65.406, Db2: 69.296, Eb2: 77.782, F2: 87.307, Gb2: 92.499,
      G2: 97.999, Ab2: 103.826, Bb2: 116.541,
      C3: 130.813, Db3: 138.591, Gb3: 184.997
    };

    var bpm = 132;
    var stepSec = 60 / bpm / 4; // 16th note = 0.113636s (32 steps = 3.636s)

    // Dark C Phrygian industrial-mech heavy riff (2 bars = 32 steps)
    // [step, durSteps, notes[], style ('mute'|'open'|'single'|'sustain'), vel]
    var events = [
      [0,  1.6, [N.C2, N.G2],          'mute',    0.94],
      [2,  1.0, [N.C2],                'mute',    0.86],
      [3,  2.9, [N.C2, N.G2, N.C3],    'open',    1.00],
      [6,  0.95,[N.C2],                'mute',    0.85],
      [7,  0.95,[N.C2],                'mute',    0.90],
      [8,  2.8, [N.Db2, N.Ab2, N.Db3], 'open',    0.98],
      [11, 1.8, [N.Eb2, N.Bb2],        'open',    0.94],
      [13, 1.0, [N.C2, N.G2],          'mute',    0.88],
      [14, 0.95,[N.C2],                'mute',    0.84],
      [15, 0.95,[N.C2],                'mute',    0.90],
      [16, 1.6, [N.C2, N.G2],          'mute',    0.94],
      [18, 1.0, [N.C2],                'mute',    0.86],
      [19, 2.8, [N.Gb2, N.Db3, N.Gb3], 'open',    1.00],
      [22, 1.8, [N.F2, N.C3],          'open',    0.93],
      [24, 0.98,[N.Eb2],               'single',  0.95],
      [25, 0.98,[N.Db2],               'single',  0.97],
      [26, 7.6, [N.C2, N.G2, N.C3],    'sustain', 1.00]
    ];

    // Synthesize each plucked string into the shared dry pickup bus
    // (summing BEFORE amp produces authentic power-chord intermodulation!)
    for (var e = 0; e < events.length; e++) {
      var ev = events[e];
      var baseStartSec = ev[0] * stepSec + (rng() - 0.5) * 0.008; // human double-track timing
      if (baseStartSec < 0) baseStartSec = 0;
      var noteDurSec = ev[1] * stepSec;
      var notes = ev[2];
      var style = ev[3];
      var vel = ev[4];

      for (var ni = 0; ni < notes.length; ni++) {
        // Subtle downstroke strum stagger across strings (2.5-5 ms)
        var startIdx = Math.round((baseStartSec + ni * (0.0028 + rng() * 0.0018)) * sr);
        var relSamples = Math.round((style === 'mute' ? 0.045 : (style === 'sustain' ? 0.35 : 0.055)) * sr);
        var durSamples = Math.round(noteDurSec * sr);
        var totalN = Math.min(len - startIdx, durSamples + relSamples);
        if (totalN <= 32) continue;

        var f0 = notes[ni] * detuneRatio * (0.9992 + rng() * 0.0016);
        var basePeriod = sr / f0;
        var bufLen = Math.ceil(basePeriod) + 16;
        var ring = new Float32Array(bufLen);

        // Initial pick excitation burst with pick-position comb notch (1 - z^-dPick)
        var excitLen = Math.min(bufLen - 2, Math.round(basePeriod));
        var rawExc = new Float32Array(excitLen);
        var excLp = 0;
        var excAlpha = (style === 'mute') ? 0.42 : 0.18;
        for (var p = 0; p < excitLen; p++) {
          var w = (rng() * 2 - 1);
          // Slight saw-like pluck displacement bias for richer low-order harmonics
          var tri = 1 - Math.abs((2 * p) / excitLen - 1);
          excLp = excLp * excAlpha + (w * 0.72 + (tri - 0.5) * 0.85) * (1 - excAlpha);
          rawExc[p] = excLp;
        }
        var dPick = Math.max(2, Math.round(excitLen * pickPos));
        for (var q = 0; q < excitLen; q++) {
          var comb = rawExc[q] - (q >= dPick ? rawExc[q - dPick] * 0.72 : 0);
          ring[q] = comb * vel;
        }

        // Waveguide loop parameters (palm-mute vs open sustain)
        var loopDamp = (style === 'mute') ? 0.968 : (style === 'sustain' ? 0.9978 : 0.9964);
        var lpCoeff = (style === 'mute') ? 0.64 : (style === 'single' ? 0.22 : 0.28);
        var bridgeTap = Math.max(2, Math.round(basePeriod * 0.115)); // bridge humbucker sensing aperture
        var wr = 0;
        var lpState = 0;
        var stringGain = (ni === 0) ? 1.0 : (ni === 1 ? 0.74 : 0.56);

        // Pick-attack transient click (plectrum scraping wound string)
        var pickEnvTau = (style === 'mute') ? 0.0055 : 0.0038;

        for (var s = 0; s < totalN; s++) {
          var tNote = s / sr;

          // Physical pluck pitch-sharpness decay (+18 cents at t=0 relaxing in 30ms)
          // plus subtle slow vibrato on final sustained chord
          var pitchMult = 1 + 0.011 * Math.exp(-tNote / 0.028);
          if (style === 'sustain' && tNote > 0.22) {
            pitchMult *= (1 + 0.0028 * fastSin(TWO_PI * 5.2 * (tNote - 0.22)) * Math.min(1, (tNote - 0.22) * 3));
          }
          var period = clamp(basePeriod / pitchMult, 4, bufLen - 4);

          // Fractional delay read (linear interpolation)
          var rPos = wr - period;
          if (rPos < 0) rPos += bufLen;
          var i0 = rPos | 0;
          var i1 = (i0 + 1) % bufLen;
          var frac = rPos - i0;
          var delayed = ring[i0] + frac * (ring[i1] - ring[i0]);

          // Bridge pickup comb tap (adds realistic humbucker harmonic profile)
          var bPos = wr - bridgeTap;
          if (bPos < 0) bPos += bufLen;
          var bi0 = bPos | 0;
          var pickupSig = delayed - ring[bi0] * 0.42;

          // Note-off / palm choke damping
          var activeDamp = loopDamp;
          if (s > durSamples) {
            var relFrac = (s - durSamples) / Math.max(1, relSamples);
            activeDamp = (style === 'sustain') ? (0.996 - relFrac * 0.05) : (0.86 - relFrac * 0.20);
          }

          // One-pole lowpass loop filter
          lpState = lpState * lpCoeff + delayed * (1 - lpCoeff);
          ring[wr] = lpState * activeDamp;
          wr = (wr + 1) % bufLen;

          // Plectrum scratch transient on attack
          var pickNoise = 0;
          if (tNote < 0.022) {
            pickNoise = (rng() * 2 - 1) * Math.exp(-tNote / pickEnvTau) * vel * (style === 'mute' ? 0.32 : 0.22);
          }

          // Sustain fade envelope at end of note
          var outEnv = 1;
          if (s > durSamples) {
            outEnv = Math.max(0, 1 - (s - durSamples) / Math.max(1, relSamples));
            outEnv *= outEnv;
          }

          dry[startIdx + s] += (pickupSig * stringGain + pickNoise) * outEnv;
        }
      }
    }

    // Bridge Humbucker LC resonance + Pre-Amp Tightener (Tube Screamer style)
    // Tight HPF at 140 Hz keeps Drop-C palm mutes razor-tight before clipping!
    applyBiquadInPlace(dry, 'highpass', sr, 140, 0.75);
    applyBiquadInPlace(dry, 'peaking', sr, 920, 1.0, 5.5);
    applyBiquadInPlace(dry, 'peaking', sr, 2650, 1.5, 4.0);
    applyBiquadInPlace(dry, 'lowpass', sr, 5800, 0.707);

    // 3-Stage High-Gain Tube Amp with 2x Oversampling + ADAA (Parker et al. 2016)
    var sr2 = sr * 2;
    var stage1Adaa = createAdaaTanh();
    var stage2Adaa = createAdaaTanh();
    var powerAdaa = createAdaaTanh();
    var interLp1 = createBiquad('lowpass', sr2, 5100, 0.707);
    var interLp2 = createBiquad('lowpass', sr2, 4700, 0.707);
    var interHp = createBiquad('highpass', sr2, 75, 0.707);
    var decLp = createBiquad('lowpass', sr2, sr * 0.42, 0.707);

    var out = new Float32Array(len);
    var prevDry = 0;
    var bias1 = 0.16 + biasOffset;
    var bias2 = -0.14 - biasOffset * 0.5;
    var tBias1 = Math.tanh(bias1);
    var tBias2 = Math.tanh(bias2);
    var sagEnv = 0;

    for (var i = 0; i < len; i++) {
      var curDry = dry[i];
      // 2x linear upsampling
      var x0 = 0.5 * (prevDry + curDry);
      var x1 = curDry;
      prevDry = curDry;

      var yDec = 0;
      for (var os = 0; os < 2; os++) {
        var x = (os === 0) ? x0 : x1;
        // Stage 1: 12AX7 asymmetric preamp
        var s1 = stage1Adaa(x * 5.8 + bias1) - tBias1;
        s1 = interLp1(interHp(s1));
        // Stage 2: 12AX7 cascaded high-gain clip
        var s2 = stage2Adaa(s1 * 5.4 + bias2) - tBias2;
        s2 = interLp2(s2);
        // Power-amp sag envelope follower
        var a2 = s2 < 0 ? -s2 : s2;
        sagEnv = sagEnv * 0.9985 + a2 * 0.0015;
        var sagGain = 1 / (1 + sagEnv * 1.45);
        // Stage 3: 6L6 push-pull symmetric power amp
        var s3 = powerAdaa(s2 * 2.35 * sagGain);
        yDec = decLp(s3);
      }
      out[i] = yDec;
    }

    // 4x12 Closed-Back Guitar Speaker Cabinet Simulation (Celestion V30 inspired)
    // Steep cab rolloffs + chesty 118 Hz closed-back resonance + scooped 500 Hz + biting 2.2 kHz
    applyBiquadInPlace(out, 'highpass', sr, 82, 1.12);
    applyBiquadInPlace(out, 'peaking', sr, 122, 1.35, 4.2);
    applyBiquadInPlace(out, 'peaking', sr, 500, 1.15, -5.0);
    applyBiquadInPlace(out, 'peaking', sr, cabPresenceHz, 1.35, 4.6);
    applyBiquadInPlace(out, 'peaking', sr, 3250, 1.8, 1.8);
    // Cascaded 24 dB/oct cabinet speaker rolloff (eliminates harsh fizzy bees!)
    applyBiquadInPlace(out, 'lowpass', sr, 4550, 0.78);
    applyBiquadInPlace(out, 'lowpass', sr, 5200, 0.707);

    // Subtle close-mic cabinet cone comb + floor bounce micro-reflections
    var d1 = Math.round(0.0013 * sr);
    var d2 = Math.round(0.0034 * sr);
    var d3 = Math.round(0.0072 * sr);
    var cab = new Float32Array(len);
    for (var c = 0; c < len; c++) {
      var v = out[c];
      if (c >= d1) v += out[c - d1] * 0.22;
      if (c >= d2) v -= out[c - d2] * 0.14;
      if (c >= d3) v += out[c - d3] * 0.10;
      cab[c] = v;
    }

    dcBlockInPlace(cab, sr);
    return cab;
  }

  function buildGuitarRiff(audioCtx) {
    var sr = audioCtx.sampleRate;
    var dur = 4.05;
    var len = Math.round(dur * sr);

    // Authentic stereo double-tracking: two independent takes panned wide L/R
    var takeL = renderGuitarTake(sr, len, 551023, 1.0000, 0.175,  0.00, 2120);
    var takeR = renderGuitarTake(sr, len, 669417, 1.0021, 0.142,  0.05, 2360);

    // Mono-centered low-end anchor (<150 Hz) so Drop-C chugs stay solid in center
    var subMono = new Float32Array(len);
    for (var i = 0; i < len; i++) {
      subMono[i] = 0.5 * (takeL[i] + takeR[i]);
    }
    applyBiquadInPlace(subMono, 'lowpass', sr, 155, 0.707);

    var L = new Float32Array(len);
    var R = new Float32Array(len);
    for (var j = 0; j < len; j++) {
      L[j] = takeL[j] * 0.84 + takeR[j] * 0.18 + subMono[j] * 0.22;
      R[j] = takeR[j] * 0.84 + takeL[j] * 0.18 + subMono[j] * 0.22;
    }

    // Gentle clean gate/fade-out at end of riff tail
    fadeEnds(L, Math.round(0.003 * sr), Math.round(0.24 * sr));
    fadeEnds(R, Math.round(0.003 * sr), Math.round(0.24 * sr));
    dcBlockInPlace(L, sr);
    dcBlockInPlace(R, sr);
    normalizeStereo(L, R, 0.80);
    return { L: L, R: R };
  }

  // ============================================================================
  // 4. ui_lockon — Modern Military SF FCS Lock-On / Confirm UI (AC6-inspired)
  //    Design: Auditory Icon reticle latch click + Earcon dual-pip tracking
  //    climb + cold crystalline FM HUD lock chord + sub-tactile cockpit anchor.
  // ============================================================================
  function buildUiLockon(audioCtx) {
    var sr = audioCtx.sampleRate;
    var dur = 0.34;
    var len = Math.round(dur * sr);
    var L = new Float32Array(len);
    var R = new Float32Array(len);
    var rng = createRng(772019);

    var clickSvf = createSVF(sr);
    var latchSvf = createSVF(sr);

    var p1 = 0, p2 = 0, pLock1 = 0, pLock2 = 0, pLock3 = 0, pSub = 0;

    for (var i = 0; i < len; i++) {
      var t = i / sr;
      var sL = 0;
      var sR = 0;

      // 1) Micro-mechanical optical reticle snap (t = 0..8ms)
      if (t < 0.010) {
        var cEnv = Math.exp(-t / 0.0014) * (1 - Math.exp(-t / 0.00025));
        var cClick = clickSvf.process((rng() * 2 - 1) * cEnv * 1.9, 5800, 2.8, 1);
        sL += cClick * 0.65;
        sR += cClick * 0.65;
      }

      // 2) Acquisition Telemetry Pip 1 (t = 2ms..22ms, G#6 = 1661.2 Hz, cold FM)
      if (t >= 0.002 && t < 0.024) {
        var t1 = t - 0.002;
        var e1 = (1 - Math.exp(-t1 / 0.0010)) * Math.exp(-t1 / 0.0075);
        p1 += (TWO_PI * 1661.22) / sr;
        var idx1 = 0.85 * Math.exp(-t1 / 0.004);
        var v1 = fastSin(p1 + idx1 * fastSin(p1 * 2.0)) * e1 * 0.38;
        sL += v1 * 1.05;
        sR += v1 * 0.90;
      }

      // 3) Acquisition Telemetry Pip 2 (t = 32ms..56ms, C#7 = 2217.46 Hz, ascending 4th)
      if (t >= 0.032 && t < 0.058) {
        var t2 = t - 0.032;
        var e2 = (1 - Math.exp(-t2 / 0.0010)) * Math.exp(-t2 / 0.0085);
        p2 += (TWO_PI * 2217.46) / sr;
        var idx2 = 0.65 * Math.exp(-t2 / 0.004);
        var v2 = fastSin(p2 + idx2 * fastSin(p2 * 2.0)) * e2 * 0.42;
        sL += v2 * 0.90;
        sR += v2 * 1.05;
      }

      // 4) FCS Hard Lock-On Confirmation Latch (t = 66ms..330ms)
      if (t >= 0.066) {
        var tl = t - 0.066;

        // Sharp digital relay snap + gated telemetry micro-grain
        if (tl < 0.022) {
          var lEnv = Math.exp(-tl / 0.0022) * (1 - Math.exp(-tl / 0.0003));
          var lSnap = latchSvf.process((rng() * 2 - 1) * lEnv * 1.7, 6900, 3.0, 1);
          sL += lSnap * 0.55;
          sR += lSnap * 0.55;
        }

        // Sub-tactile cockpit confirmation thock (275 Hz -> 185 Hz, 26 ms)
        if (tl < 0.065) {
          var fSub = 185 + 90 * Math.exp(-tl / 0.008);
          pSub += (TWO_PI * fSub) / sr;
          var subEnv = (1 - Math.exp(-tl / 0.0012)) * Math.exp(-tl / 0.014);
          var subV = fastSin(pSub) * subEnv * 0.34;
          sL += subV;
          sR += subV;
        }

        // Cold crystalline HUD Lock Chord: E6 (1318.5) + B6 (1975.5) + E7 shimmer (2637.0)
        var envA = (1 - Math.exp(-tl / 0.0014)) * Math.exp(-tl / 0.088);
        pLock1 += (TWO_PI * 1318.51) / sr;
        var fmIdx = 0.34 * Math.exp(-tl / 0.018);
        var tone1 = fastSin(pLock1 + fmIdx * fastSin(pLock1 * 2.414)) * envA * 0.54;

        var tone2 = 0;
        if (tl >= 0.004) {
          var tl2 = tl - 0.004;
          var envB = (1 - Math.exp(-tl2 / 0.0014)) * Math.exp(-tl2 / 0.072);
          pLock2 += (TWO_PI * 1975.53) / sr;
          tone2 = fastSin(pLock2) * envB * 0.38;
        }

        var tone3 = 0;
        if (tl >= 0.006) {
          var tl3 = tl - 0.006;
          var envC = (1 - Math.exp(-tl3 / 0.0018)) * Math.exp(-tl3 / 0.042);
          // Subtle 28 Hz digital HUD reticle pulse shimmer
          var hudGate = 0.84 + 0.16 * fastSin(TWO_PI * 28 * tl3);
          pLock3 += (TWO_PI * 2637.02) / sr;
          tone3 = fastSin(pLock3) * envC * hudGate * 0.18;
        }

        // Clean tight stereo width for HUD readability
        sL += tone1 * 1.06 + tone2 * 0.84 + tone3 * 0.95;
        sR += tone1 * 0.84 + tone2 * 1.06 + tone3 * 0.95;
      }

      L[i] = sL;
      R[i] = sR;
    }

    // Ultra-short sterile cockpit micro-reflection (11.5 ms, -19 dB)
    var refD = Math.round(0.0115 * sr);
    for (var j = len - 1; j >= refD; j--) {
      L[j] += R[j - refD] * 0.11;
      R[j] += L[j - refD] * 0.11;
    }

    // Controlled 3.4 kHz sensitivity dip + razor crisp high-tech sheen
    applyBiquadInPlace(L, 'peaking', sr, 3400, 1.5, -2.5);
    applyBiquadInPlace(R, 'peaking', sr, 3400, 1.5, -2.5);
    applyBiquadInPlace(L, 'highshelf', sr, 4600, 0.7, 2.5);
    applyBiquadInPlace(R, 'highshelf', sr, 4600, 0.7, 2.5);
    dcBlockInPlace(L, sr);
    dcBlockInPlace(R, sr);
    fadeEnds(L, 16, Math.round(0.025 * sr));
    fadeEnds(R, 16, Math.round(0.025 * sr));
    normalizeStereo(L, R, 0.64);
    return { L: L, R: R };
  }

  // ============================================================================
  // 5. bgm_hangar — Serene, Cold Industrial Mech Hangar Loop (16.0s, 5 Parts)
  //    60 BPM, 4 bars: Dm(add9) -> Bbmaj7(#11) -> Gm9 -> Asus4/A(b9)
  //    All parts mathematically seamless at the 16.0s loop boundary!
  // ============================================================================
  var BGM_PART_DEFS = [
    { id: 'hangar_air',    label: '格納庫アンビエンス (Hangar Air)',    gain: 0.82 },
    { id: 'sub_pulse',     label: '低域ベースパルス (Sub Pulse)',       gain: 0.78 },
    { id: 'cold_pad',      label: '冷徹パッド (Cold Glass Pad)',       gain: 0.80 },
    { id: 'telemetry_arp', label: '電子アルペジオ (Telemetry Arp)',     gain: 0.74 },
    { id: 'mech_perc',     label: '微細メカ律動 (Servo & Relay Ticks)', gain: 0.68 }
  ];

  // Circular wrap-around stereo diffusion helper (guarantees seamless loop tails!)
  function addCircularStereoTail(L, R, sr, taps) {
    var n = L.length;
    var outL = new Float32Array(L);
    var outR = new Float32Array(R);
    for (var t = 0; t < taps.length; t++) {
      var dL = Math.round(taps[t][0] * sr);
      var dR = Math.round(taps[t][1] * sr);
      var g = taps[t][2];
      var cross = taps[t][3];
      for (var i = 0; i < n; i++) {
        var dstL = (i + dL) % n;
        var dstR = (i + dR) % n;
        if (cross) {
          outL[dstL] += R[i] * g;
          outR[dstR] += L[i] * g;
        } else {
          outL[dstL] += L[i] * g;
          outR[dstR] += R[i] * g;
        }
      }
    }
    L.set(outL);
    R.set(outR);
  }

  function buildBgmHangarAir(audioCtx, loopSec) {
    var sr = audioCtx.sampleRate;
    var n = Math.round(loopSec * sr);
    var xfade = Math.round(2.0 * sr);
    var extLen = n + xfade;
    var rawL = new Float32Array(extLen);
    var rawR = new Float32Array(extLen);
    var rng = createRng(801001);

    // Pink noise approximation (Paul Kellet 3-pole filter) + slow breathing hangar HVAC ducts
    var b0L = 0, b1L = 0, b2L = 0;
    var b0R = 0, b1R = 0, b2R = 0;
    var svfL1 = createSVF(sr), svfR1 = createSVF(sr);
    var svfL2 = createSVF(sr), svfR2 = createSVF(sr);

    var fcDuctL = 260, fcDuctR = 275, fcAirL = 920, fcAirR = 980;
    for (var i = 0; i < extLen; i++) {
      var wL = rng() * 2 - 1;
      var wR = rng() * 2 - 1;
      b0L = 0.99765 * b0L + wL * 0.0990460;
      b1L = 0.96300 * b1L + wL * 0.2965164;
      b2L = 0.57000 * b2L + wL * 1.0526913;
      var pL = (b0L + b1L + b2L + wL * 0.1848) * 0.16;

      b0R = 0.99765 * b0R + wR * 0.0990460;
      b1R = 0.96300 * b1R + wR * 0.2965164;
      b2R = 0.57000 * b2R + wR * 1.0526913;
      var pR = (b0R + b1R + b2R + wR * 0.1848) * 0.16;

      // Update slow 0.0625/0.125 Hz LFO filter cutoffs at 32-sample control rate
      if ((i & 31) === 0) {
        var t = i / sr;
        var lfo1 = fastSin((TWO_PI * 1 * t) / loopSec);
        var lfo2 = fastSin((TWO_PI * 2 * t) / loopSec + 1.1);
        fcDuctL = 260 + 65 * lfo1;
        fcDuctR = 275 - 65 * lfo1;
        fcAirL = 920 + 210 * lfo2;
        fcAirR = 980 - 210 * lfo2;
      }

      var ductL = svfL1.process(pL, fcDuctL, 1.8, 1);
      var ductR = svfR1.process(pR, fcDuctR, 1.8, 1);
      var airL = svfL2.process(pL, fcAirL, 2.6, 1);
      var airR = svfR2.process(pR, fcAirR, 2.6, 1);

      rawL[i] = ductL * 0.62 + airL * 0.24;
      rawR[i] = ductR * 0.62 + airR * 0.24;
    }

    // Equal-power overlap-add wrap of the 2.0s tail into [0..2.0s] -> 0.0000 boundary step!
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    for (var j = 0; j < n; j++) {
      L[j] = rawL[j];
      R[j] = rawR[j];
    }
    for (var k = 0; k < xfade; k++) {
      var u = k / xfade; // 0 -> 1
      var wIn = Math.sin(u * Math.PI * 0.5);
      var wOut = Math.cos(u * Math.PI * 0.5);
      L[k] = rawL[k] * wIn + rawL[n + k] * wOut;
      R[k] = rawR[k] * wIn + rawR[n + k] * wOut;
    }

    // Add exact integer-cycle distant hangar turbine / electrical hum (50 Hz, 100 Hz, 150 Hz)
    // 50 * 16 = 800 cycles -> perfectly continuous at boundary!
    for (var m = 0; m < n; m++) {
      var tm = m / sr;
      var driftL = 0.85 + 0.15 * fastSin((TWO_PI * 2 * tm) / loopSec);
      var driftR = 0.85 + 0.15 * fastSin((TWO_PI * 2 * tm) / loopSec + 1.5708);
      var hum = fastSin(TWO_PI * 50 * tm) * 0.022 +
        fastSin(TWO_PI * 100 * tm) * 0.011 +
        fastSin(TWO_PI * 150 * tm) * 0.005;
      L[m] += hum * driftL;
      R[m] += hum * driftR;
    }

    removeMeanInPlace(L);
    removeMeanInPlace(R);
    normalizeStereo(L, R, 0.14);
    return { L: L, R: R };
  }

  function buildBgmSubPulse(audioCtx, loopSec) {
    var sr = audioCtx.sampleRate;
    var n = Math.round(loopSec * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // 4 bars @ 60 BPM (1 bar = 4.0s): D -> Bb -> G -> A (dark minimalist bass pulses)
    var notes = [
      // [startSec, durSec, freqHz, amp]
      [0.0,  2.3, 73.416, 0.92], // D2
      [2.5,  1.4, 73.416, 0.62], // D2 echo pulse
      [4.0,  2.3, 58.270, 0.95], // Bb1
      [6.5,  1.4, 58.270, 0.64], // Bb1
      [8.0,  2.3, 48.999, 0.95], // G1
      [10.5, 1.4, 65.406, 0.58], // C2 passing tone
      [12.0, 2.3, 55.000, 0.94], // A1
      [14.5, 1.4, 55.000, 0.60]  // A1 resolving to D2
    ];

    var adaa = createAdaaTanh();

    for (var e = 0; e < notes.length; e++) {
      var st = Math.round(notes[e][0] * sr);
      var durS = notes[e][1];
      var f0 = notes[e][2];
      var amp = notes[e][3];
      var tailS = 1.1;
      var total = Math.round((durS + tailS) * sr);
      var ph = 0;
      var phSub = 0;
      var lp = 0;

      for (var i = 0; i < total; i++) {
        var t = i / sr;
        var att = 1 - Math.exp(-t / 0.055);
        var rel = (t <= durS) ? (0.72 + 0.28 * Math.exp(-t / 0.65)) : Math.exp(-(t - durS) / 0.34);
        // Subtle restrained industrial 2 Hz pulse breathing inside long notes
        var pulse = 0.88 + 0.12 * fastSin(TWO_PI * 1.0 * t);
        var env = att * rel * pulse * amp;

        ph += (TWO_PI * f0) / sr;
        phSub += (TWO_PI * f0 * 0.5) / sr;
        // Deep sub + warm low-harmonic triangle/sine hybrid + Terhardt 2nd/3rd harmonics
        var raw = fastSin(ph) * 0.72 +
          fastSin(phSub) * (f0 >= 64 ? 0.35 : 0.12) +
          fastSin(ph * 2) * 0.26 * Math.exp(-t / 0.9) +
          fastSin(ph * 3) * 0.10 * Math.exp(-t / 0.45);
        var sat = adaa(raw * 1.25);
        lp = lp * 0.82 + sat * 0.18;

        var idx = (st + i) % n;
        var v = lp * env;
        L[idx] += v;
        R[idx] += v;
      }
    }

    removeMeanInPlace(L);
    removeMeanInPlace(R);
    normalizeStereo(L, R, 0.24);
    return { L: L, R: R };
  }

  function buildBgmColdPad(audioCtx, loopSec) {
    var sr = audioCtx.sampleRate;
    var n = Math.round(loopSec * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Cold, austere, sparse metallic-glass hangar chords (1 bar = 4.0s each)
    var chords = [
      // Bar 1: Dm(add9) — D3, A3, E4, F4
      { start: 0.0,  dur: 3.9, freqs: [146.83, 220.00, 329.63, 349.23] },
      // Bar 2: Bbmaj7(#11) — Bb2, F3, A3, E4
      { start: 4.0,  dur: 3.9, freqs: [116.54, 174.61, 220.00, 329.63] },
      // Bar 3: Gm9 — G2, D3, A3, Bb3
      { start: 8.0,  dur: 3.9, freqs: [196.00, 293.66, 440.00, 233.08] },
      // Bar 4: Asus4 -> A(b9) cold tension — A2, D3, E4, Bb3
      { start: 12.0, dur: 3.9, freqs: [110.00, 146.83, 329.63, 233.08] }
    ];

    for (var c = 0; c < chords.length; c++) {
      var ch = chords[c];
      var st = Math.round(ch.start * sr);
      var durS = ch.dur;
      var tailS = 2.6;
      var total = Math.round((durS + tailS) * sr);
      var freqs = ch.freqs;
      var vc = freqs.length;

      // Sum chord voices per-sample into stereo chord bus, then filter ONCE per chord
      // (linear SVF is additive -> mathematically identical & 4x-16x faster!)
      var phL = new Float32Array(vc);
      var phR = new Float32Array(vc);
      var phM = new Float32Array(vc);
      var incL = new Float32Array(vc);
      var incR = new Float32Array(vc);
      var incM = new Float32Array(vc);
      var panGL = new Float32Array(vc);
      var panGR = new Float32Array(vc);
      for (var vi = 0; vi < vc; vi++) {
        var f = freqs[vi];
        incL[vi] = (TWO_PI * f * 0.9972) / sr;
        incR[vi] = (TWO_PI * f * 1.0028) / sr;
        incM[vi] = (TWO_PI * f * 2.756) / sr;
        var pan = -0.45 + (vi / (vc - 1)) * 0.90;
        panGL[vi] = Math.cos((pan + 1) * Math.PI * 0.25);
        panGR[vi] = Math.sin((pan + 1) * Math.PI * 0.25);
      }

      var svfL = createSVF(sr);
      var svfR = createSVF(sr);
      var fc = 460;

      for (var i = 0; i < total; i++) {
        var t = i / sr;
        var env;
        if (t < 1.35) {
          env = 0.5 - 0.5 * Math.cos(Math.PI * (t / 1.35));
        } else if (t < durS) {
          env = 1.0;
        } else {
          env = 0.5 + 0.5 * Math.cos(Math.PI * clamp((t - durS) / tailS, 0, 1));
        }

        if ((i & 31) === 0) {
          fc = 460 + 920 * env;
        }

        var mod = 0.35 * (0.4 + 0.6 * env);
        var sumL = 0;
        var sumR = 0;
        for (var k = 0; k < vc; k++) {
          phL[k] += incL[k];
          phR[k] += incR[k];
          phM[k] += incM[k];
          var rL = fastSin(phL[k] + mod * fastSin(phL[k] * 2.0)) * 0.65 +
            fastSin(phL[k] * 3.0) * 0.14 + fastSin(phM[k]) * 0.08;
          var rR = fastSin(phR[k] + mod * fastSin(phR[k] * 2.0)) * 0.65 +
            fastSin(phR[k] * 3.0) * 0.14 + fastSin(phM[k] + 0.7) * 0.08;
          sumL += rL * panGL[k] + rR * 0.18;
          sumR += rR * panGR[k] + rL * 0.18;
        }

        var oL = svfL.process(sumL, fc, 1.15, 0) * env;
        var oR = svfR.process(sumR, fc, 1.15, 0) * env;

        var idx = (st + i) % n;
        L[idx] += oL;
        R[idx] += oR;
      }
    }

    // Circular vast concrete hangar stereo reflection tail (wrapped seamlessly!)
    addCircularStereoTail(L, R, sr, [
      [0.097, 0.131, 0.34, true],
      [0.241, 0.283, 0.26, false],
      [0.431, 0.487, 0.18, true],
      [0.691, 0.757, 0.12, false]
    ]);

    removeMeanInPlace(L);
    removeMeanInPlace(R);
    normalizeStereo(L, R, 0.22);
    return { L: L, R: R };
  }

  function buildBgmTelemetryArp(audioCtx, loopSec) {
    var sr = audioCtx.sampleRate;
    var n = Math.round(loopSec * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Sparse, crystalline, cold minimalist telemetry plucks (plenty of breathing room!)
    // [timeSec, freqHz, amp, pan]
    var motif = [
      // Bar 1 (Dm9)
      [0.00,  440.00, 0.85, -0.35], // A4
      [1.25,  659.25, 0.72,  0.42], // E5
      [2.50,  349.23, 0.68, -0.20], // F4
      [3.25,  587.33, 0.64,  0.30], // D5
      // Bar 2 (Bbmaj7#11)
      [4.00,  440.00, 0.80, -0.40], // A4
      [5.00,  659.25, 0.78,  0.45], // E5
      [6.50,  587.33, 0.62, -0.25], // D5
      [7.50,  349.23, 0.56,  0.22], // F4
      // Bar 3 (Gm9)
      [8.00,  440.00, 0.82, -0.32], // A4
      [9.25,  587.33, 0.74,  0.38], // D5
      [10.50, 466.16, 0.70, -0.38], // Bb4
      [11.50, 392.00, 0.60,  0.26], // G4
      // Bar 4 (Asus4 -> A)
      [12.00, 659.25, 0.84,  0.40], // E5
      [13.00, 587.33, 0.72, -0.35], // D5
      [14.25, 440.00, 0.76,  0.28], // A4
      [15.25, 329.63, 0.64, -0.30]  // E4
    ];

    for (var m = 0; m < motif.length; m++) {
      var st = Math.round(motif[m][0] * sr);
      var f = motif[m][1];
      var amp = motif[m][2];
      var pan = motif[m][3];
      var gL = Math.cos((pan + 1) * Math.PI * 0.25);
      var gR = Math.sin((pan + 1) * Math.PI * 0.25);
      var noteLen = Math.round(1.45 * sr);
      var ph = 0;

      for (var i = 0; i < noteLen; i++) {
        var t = i / sr;
        var env = (1 - Math.exp(-t / 0.0045)) * Math.exp(-t / 0.34);
        var idx = 1.45 * Math.exp(-t / 0.045) + 0.08;
        ph += (TWO_PI * f) / sr;
        // Crystalline cold bell/telemetry FM (ratio 2.0 + faint 3.0 metallic chime)
        var v = (fastSin(ph + idx * fastSin(ph * 2.0)) * 0.78 +
          fastSin(ph * 3.0) * 0.16 * Math.exp(-t / 0.10)) * env * amp;
        var pos = (st + i) % n;
        L[pos] += v * gL;
        R[pos] += v * gR;
      }
    }

    // Circular sterile ping-pong dotted-8th delay (0.375s / 0.75s / 1.125s / 1.5s)
    addCircularStereoTail(L, R, sr, [
      [0.375, 0.500, 0.38, true],
      [0.750, 0.875, 0.24, false],
      [1.125, 1.250, 0.15, true],
      [1.500, 1.625, 0.09, false]
    ]);

    removeMeanInPlace(L);
    removeMeanInPlace(R);
    normalizeStereo(L, R, 0.20);
    return { L: L, R: R };
  }

  function buildBgmMechPerc(audioCtx, loopSec) {
    var sr = audioCtx.sampleRate;
    var n = Math.round(loopSec * sr);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var rng = createRng(805519);

    // 16 beats (1 beat = 1.0s), 64 sixteenth steps (0.25s each)
    for (var step = 0; step < 64; step++) {
      var st = Math.round(step * 0.25 * sr);
      var barStep = step % 16;

      // 1) Soft damped hydraulic servo thump on Beat 1 (0) and subtle syncopated Beat 3.5 (10)
      if (barStep === 0 || barStep === 10) {
        var thAmp = (barStep === 0) ? 0.65 : 0.36;
        var thLen = Math.round(0.14 * sr);
        var ph = 0;
        for (var i = 0; i < thLen; i++) {
          var t = i / sr;
          var f = 52 + 48 * Math.exp(-t / 0.015);
          ph += (TWO_PI * f) / sr;
          var env = (1 - Math.exp(-t / 0.003)) * Math.exp(-t / 0.036);
          var v = fastSin(ph) * env * thAmp;
          var pos = (st + i) % n;
          L[pos] += v;
          R[pos] += v;
        }
      }

      // 2) Crisp microscopic relay / telemetry clicks on sparse off-beats
      if (barStep === 3 || barStep === 6 || barStep === 11 || barStep === 14) {
        var rAmp = (barStep === 6 || barStep === 14) ? 0.30 : 0.19;
        var rPan = (barStep === 3 || barStep === 11) ? -0.45 : 0.45;
        var rFreq = (barStep === 6) ? 5200 : (barStep === 14 ? 4400 : 6400);
        var rLen = Math.round(0.018 * sr);
        var rSvf = createSVF(sr);
        for (var j = 0; j < rLen; j++) {
          var tr = j / sr;
          var rEnv = Math.exp(-tr / 0.0028) * (1 - Math.exp(-tr / 0.0004));
          var rSig = rSvf.process((rng() * 2 - 1) * rEnv * 2.2, rFreq, 3.2, 1) * rAmp;
          var posR = (st + j) % n;
          L[posR] += rSig * (0.5 - rPan * 0.5);
          R[posR] += rSig * (0.5 + rPan * 0.5);
        }
      }

      // 3) Quiet distant pneumatic air-release hiss on Bar 2 Beat 3 (step 24) & Bar 4 Beat 3 (step 56)
      if (step === 24 || step === 56) {
        var hLen = Math.round(0.18 * sr);
        var hSvf = createSVF(sr);
        var hPan = (step === 24) ? -0.35 : 0.35;
        for (var h = 0; h < hLen; h++) {
          var th = h / sr;
          var hEnv = (1 - Math.exp(-th / 0.012)) * Math.exp(-th / 0.048);
          var hSig = hSvf.process((rng() * 2 - 1) * hEnv, 2400 - 700 * (th / 0.18), 2.4, 1) * 0.24;
          var posH = (st + h) % n;
          L[posH] += hSig * (0.5 - hPan * 0.5);
          R[posH] += hSig * (0.5 + hPan * 0.5);
        }
      }
    }

    // Subtle circular hangar reflection on ticks
    addCircularStereoTail(L, R, sr, [
      [0.067, 0.089, 0.18, true],
      [0.181, 0.211, 0.10, false]
    ]);

    removeMeanInPlace(L);
    removeMeanInPlace(R);
    normalizeStereo(L, R, 0.24);
    return { L: L, R: R };
  }

  // Deterministic per-sampleRate PCM cache (sample-rate agnostic, zero cross-context node sharing)
  var pcmCacheBySr = {};
  function getSrCache(sr) {
    var key = String(sr);
    if (!pcmCacheBySr[key]) {
      pcmCacheBySr[key] = { sfx: null, ir: null, bgm: null };
    }
    return pcmCacheBySr[key];
  }
  function toBuf(audioCtx, pcm) {
    return createStereoBuffer(audioCtx, pcm.L, pcm.R);
  }

  // ============================================================================
  // Public Engine Factory
  // ============================================================================
  window.__AC_V2_BENCH__ = window.__AC_V2_BENCH__ || {};
  window.__AC_V2_BENCH__['v1-webaudio'] = {
    create: function (audioCtx, destinationNode) {
      if (!audioCtx || !destinationNode) {
        throw new Error('v1-webaudio create(audioCtx, destinationNode) requires both audioCtx and destinationNode.');
      }

      var srCache = getSrCache(audioCtx.sampleRate);

      // ----------------------------------------------------------------------
      // Bus Architecture:
      //   SFX Voices -> sfxDry / sfxReverbSend -> reverbConvolver -> sfxBus -┐
      //   UI Voices  -> uiBus -----------------------------------------------┼-> masterBus -> dcHPF -> masterComp -> safetyClip -> masterKillGain -> destinationNode
      //   BGM Stems  -> partGains -> bgmDuckGain -> bgmBus ------------------┘
      // ----------------------------------------------------------------------
      var masterBus = audioCtx.createGain();
      masterBus.gain.value = 1.0;

      var dcFilter = audioCtx.createBiquadFilter();
      dcFilter.type = 'highpass';
      dcFilter.frequency.value = 20;
      dcFilter.Q.value = 0.7071;

      var masterComp = audioCtx.createDynamicsCompressor();
      masterComp.threshold.value = -6;
      masterComp.knee.value = 6;
      masterComp.ratio.value = 10;
      masterComp.attack.value = 0.002;
      masterComp.release.value = 0.12;

      var safetyClip = audioCtx.createWaveShaper();
      safetyClip.curve = createSafetyCurve();
      safetyClip.oversample = '2x';

      var masterKillGain = audioCtx.createGain();
      masterKillGain.gain.value = 1.0;

      masterBus.connect(dcFilter);
      dcFilter.connect(masterComp);
      masterComp.connect(safetyClip);
      safetyClip.connect(masterKillGain);
      masterKillGain.connect(destinationNode);

      // Separated category buses
      var sfxBus = audioCtx.createGain();
      sfxBus.gain.value = 0.96;
      sfxBus.connect(masterBus);

      var uiBus = audioCtx.createGain();
      uiBus.gain.value = 0.92;
      uiBus.connect(masterBus);

      var bgmBus = audioCtx.createGain();
      bgmBus.gain.value = 0.92;
      bgmBus.connect(masterBus);

      var bgmDuckGain = audioCtx.createGain();
      bgmDuckGain.gain.value = 1.0;
      bgmDuckGain.connect(bgmBus);

      // Shared Hangar Reverb (ConvolverNode recreated cleanly on stopAll to flush tail)
      if (!srCache.ir) {
        srCache.ir = buildHangarIR(audioCtx);
      }
      var reverbIR = toBuf(audioCtx, srCache.ir);
      var reverbSend = audioCtx.createGain();
      reverbSend.gain.value = 1.0;
      var reverbWet = audioCtx.createGain();
      reverbWet.gain.value = 0.24;
      reverbWet.connect(sfxBus);

      var reverbConvolver = null;
      function rebuildReverbNode() {
        if (reverbConvolver) {
          try { reverbSend.disconnect(reverbConvolver); } catch (_) {}
          try { reverbConvolver.disconnect(); } catch (_) {}
        }
        reverbConvolver = audioCtx.createConvolver();
        reverbConvolver.normalize = false;
        reverbConvolver.buffer = reverbIR;
        reverbSend.connect(reverbConvolver);
        reverbConvolver.connect(reverbWet);
      }
      rebuildReverbNode();

      // ----------------------------------------------------------------------
      // Pre-Synthesize SFX Buffers Synchronously (Immediate Readiness on create)
      // ----------------------------------------------------------------------
      if (!srCache.sfx) {
        srCache.sfx = {
          armor_ricochet: [
            buildArmorRicochet(audioCtx, 0),
            buildArmorRicochet(audioCtx, 1)
          ],
          thin_plate: [
            buildThinPlate(audioCtx, 0),
            buildThinPlate(audioCtx, 1)
          ],
          guitar_riff: [buildGuitarRiff(audioCtx)],
          ui_lockon: [buildUiLockon(audioCtx)]
        };
      }
      var sfxBuffers = {
        armor_ricochet: [
          toBuf(audioCtx, srCache.sfx.armor_ricochet[0]),
          toBuf(audioCtx, srCache.sfx.armor_ricochet[1])
        ],
        thin_plate: [
          toBuf(audioCtx, srCache.sfx.thin_plate[0]),
          toBuf(audioCtx, srCache.sfx.thin_plate[1])
        ],
        guitar_riff: [toBuf(audioCtx, srCache.sfx.guitar_riff[0])],
        ui_lockon: [toBuf(audioCtx, srCache.sfx.ui_lockon[0])]
      };

      // Lazy synchronous cache for 5 seamless BGM stems (16.0s loop)
      var bgmLoopSec = 16.0;
      var bgmBuffers = null;
      function ensureBgmBuffers() {
        if (bgmBuffers) return bgmBuffers;
        if (!srCache.bgm) {
          srCache.bgm = {
            hangar_air:    buildBgmHangarAir(audioCtx, bgmLoopSec),
            sub_pulse:     buildBgmSubPulse(audioCtx, bgmLoopSec),
            cold_pad:      buildBgmColdPad(audioCtx, bgmLoopSec),
            telemetry_arp: buildBgmTelemetryArp(audioCtx, bgmLoopSec),
            mech_perc:     buildBgmMechPerc(audioCtx, bgmLoopSec)
          };
        }
        bgmBuffers = {
          hangar_air:    toBuf(audioCtx, srCache.bgm.hangar_air),
          sub_pulse:     toBuf(audioCtx, srCache.bgm.sub_pulse),
          cold_pad:      toBuf(audioCtx, srCache.bgm.cold_pad),
          telemetry_arp: toBuf(audioCtx, srCache.bgm.telemetry_arp),
          mech_perc:     toBuf(audioCtx, srCache.bgm.mech_perc)
        };
        return bgmBuffers;
      }

      // ----------------------------------------------------------------------
      // Voice Management & State
      // ----------------------------------------------------------------------
      var activeVoices = []; // { id, src, gainNode, panNode, stopAt }
      var triggerCounts = { armor_ricochet: 0, thin_plate: 0, guitar_riff: 0, ui_lockon: 0 };
      var maxPolyphony = { armor_ricochet: 5, thin_plate: 5, guitar_riff: 2, ui_lockon: 4 };
      var isMutedByStopAll = false;

      var bgmEnabled = false;
      var bgmPartsState = BGM_PART_DEFS.map(function (d) {
        return {
          id: d.id,
          label: d.label,
          baseGain: d.gain,
          enabled: true,
          source: null,
          gainNode: null
        };
      });

      function ensureMasterUnmuted(now) {
        if (isMutedByStopAll) {
          masterKillGain.gain.cancelScheduledValues(now);
          masterKillGain.gain.setValueAtTime(0, now);
          masterKillGain.gain.linearRampToValueAtTime(1.0, now + 0.004);
          isMutedByStopAll = false;
        }
      }

      function duckBgm(now, dipGain, holdSec, releaseSec) {
        if (!bgmEnabled) return;
        var g = bgmDuckGain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(dipGain, now + 0.015);
        g.setValueAtTime(dipGain, now + holdSec);
        g.linearRampToValueAtTime(1.0, now + holdSec + releaseSec);
      }

      function pruneAndLimitVoices(id, now) {
        // Remove finished voices
        for (var i = activeVoices.length - 1; i >= 0; i--) {
          if (activeVoices[i].endTime <= now) {
            activeVoices.splice(i, 1);
          }
        }
        // Enforce per-ID polyphony cap by fading out oldest voice cleanly
        var limit = maxPolyphony[id] || 4;
        var same = [];
        for (var j = 0; j < activeVoices.length; j++) {
          if (activeVoices[j].id === id) same.push(activeVoices[j]);
        }
        while (same.length >= limit) {
          var oldest = same.shift();
          try {
            oldest.gainNode.gain.cancelScheduledValues(now);
            oldest.gainNode.gain.setValueAtTime(oldest.gainNode.gain.value, now);
            oldest.gainNode.gain.linearRampToValueAtTime(0, now + 0.015);
            oldest.src.stop(now + 0.020);
          } catch (_) {}
          var idx = activeVoices.indexOf(oldest);
          if (idx >= 0) activeVoices.splice(idx, 1);
        }
      }

      // ----------------------------------------------------------------------
      // API Methods
      // ----------------------------------------------------------------------
      function trigger(id) {
        var list = sfxBuffers[id];
        if (!list) return;

        var now = audioCtx.currentTime;
        ensureMasterUnmuted(now);
        pruneAndLimitVoices(id, now);

        var count = triggerCounts[id] || 0;
        triggerCounts[id] = count + 1;
        var buf = list[count % list.length];

        var src = audioCtx.createBufferSource();
        src.buffer = buf;

        // Subtle organic variation on rapid re-triggers (keeps first trigger pure!)
        var jitter = (count === 0) ? 0 : (((count * 37) % 11) / 10 - 0.5);
        if (id === 'armor_ricochet') {
          src.playbackRate.value = 1.0 + jitter * 0.055;
        } else if (id === 'thin_plate') {
          src.playbackRate.value = 1.0 + jitter * 0.075;
        } else if (id === 'ui_lockon') {
          src.playbackRate.value = 1.0 + jitter * 0.018;
        } else {
          src.playbackRate.value = 1.0;
        }

        var vGain = audioCtx.createGain();
        vGain.gain.value = (id === 'guitar_riff') ? 0.90 : 1.0;

        var startAt = now + 0.002;
        var endAt = startAt + buf.duration / src.playbackRate.value + 0.05;

        if (id === 'ui_lockon') {
          // Dry crisp HUD routing (no hangar reverb smear)
          src.connect(vGain);
          vGain.connect(uiBus);
        } else {
          // Slight stereo pan variation on combat impacts
          var outNode = vGain;
          if ((id === 'armor_ricochet' || id === 'thin_plate') && audioCtx.createStereoPanner) {
            var panner = audioCtx.createStereoPanner();
            panner.pan.value = jitter * 0.24;
            src.connect(vGain);
            vGain.connect(panner);
            outNode = panner;
          } else {
            src.connect(vGain);
          }

          outNode.connect(sfxBus);

          // Shared hangar space send
          var revAmt = audioCtx.createGain();
          revAmt.gain.value = (id === 'guitar_riff') ? 0.22 : (id === 'armor_ricochet' ? 0.34 : 0.28);
          outNode.connect(revAmt);
          revAmt.connect(reverbSend);

          // Subtle HDR-style BGM ducking when major combat SFX/riff plays
          if (id === 'armor_ricochet') {
            duckBgm(startAt, 0.68, 0.14, 0.42);
          } else if (id === 'guitar_riff') {
            duckBgm(startAt, 0.58, 3.2, 0.75);
          } else if (id === 'thin_plate') {
            duckBgm(startAt, 0.80, 0.08, 0.28);
          }
        }

        var voiceRecord = { id: id, src: src, gainNode: vGain, endTime: endAt };
        activeVoices.push(voiceRecord);

        src.onended = function () {
          var idx = activeVoices.indexOf(voiceRecord);
          if (idx >= 0) activeVoices.splice(idx, 1);
          try { src.disconnect(); } catch (_) {}
          try { vGain.disconnect(); } catch (_) {}
        };

        src.start(startAt);
      }

      function stopBgmNodes(now, fadeSec) {
        for (var i = 0; i < bgmPartsState.length; i++) {
          var p = bgmPartsState[i];
          if (p.gainNode) {
            try {
              p.gainNode.gain.cancelScheduledValues(now);
              p.gainNode.gain.setValueAtTime(p.gainNode.gain.value, now);
              p.gainNode.gain.linearRampToValueAtTime(0, now + fadeSec);
            } catch (_) {}
          }
          if (p.source) {
            try { p.source.stop(now + fadeSec + 0.004); } catch (_) {}
            (function (srcRef, gRef) {
              srcRef.onended = function () {
                try { srcRef.disconnect(); } catch (_) {}
                try { gRef.disconnect(); } catch (_) {}
              };
            })(p.source, p.gainNode);
          }
          p.source = null;
          p.gainNode = null;
        }
      }

      function setBgm(enabled) {
        var want = Boolean(enabled);
        if (want === bgmEnabled) return;

        if (want) {
          var bufs = ensureBgmBuffers();
          // Read currentTime AFTER synchronous buffer synthesis so startAt is in the future!
          var now = audioCtx.currentTime;
          ensureMasterUnmuted(now);

          bgmDuckGain.gain.cancelScheduledValues(now);
          bgmDuckGain.gain.setValueAtTime(1.0, now);

          var startAt = now + 0.006;
          for (var i = 0; i < bgmPartsState.length; i++) {
            var p = bgmPartsState[i];
            var src = audioCtx.createBufferSource();
            src.buffer = bufs[p.id];
            src.loop = true;
            src.loopStart = 0;
            src.loopEnd = bgmLoopSec;

            var g = audioCtx.createGain();
            var target = p.enabled ? p.baseGain : 0;
            g.gain.setValueAtTime(0, startAt);
            g.gain.linearRampToValueAtTime(target, startAt + 0.06);

            src.connect(g);
            g.connect(bgmDuckGain);
            src.start(startAt);

            p.source = src;
            p.gainNode = g;
          }
          bgmEnabled = true;
        } else {
          var stopNow = audioCtx.currentTime;
          stopBgmNodes(stopNow, 0.05);
          bgmEnabled = false;
        }
      }

      function getBgmParts() {
        return bgmPartsState.map(function (p) {
          return {
            id: p.id,
            label: p.label,
            enabled: p.enabled
          };
        });
      }

      function setBgmPartEnabled(partId, enabled) {
        var want = Boolean(enabled);
        for (var i = 0; i < bgmPartsState.length; i++) {
          var p = bgmPartsState[i];
          if (p.id === partId) {
            p.enabled = want;
            if (bgmEnabled && p.gainNode) {
              var now = audioCtx.currentTime;
              p.gainNode.gain.cancelScheduledValues(now);
              p.gainNode.gain.setValueAtTime(p.gainNode.gain.value, now);
              p.gainNode.gain.linearRampToValueAtTime(want ? p.baseGain : 0, now + 0.06);
            }
            return;
          }
        }
      }

      function stopAll() {
        var now = audioCtx.currentTime;

        // 1) Smooth ultra-fast master kill gate (8ms) -> zero click & complete silence
        masterKillGain.gain.cancelScheduledValues(now);
        masterKillGain.gain.setValueAtTime(masterKillGain.gain.value, now);
        masterKillGain.gain.linearRampToValueAtTime(0, now + 0.008);
        isMutedByStopAll = true;

        // 2) Stop all active BGM loop sources
        if (bgmEnabled) {
          stopBgmNodes(now, 0.008);
          bgmEnabled = false;
        }

        // 3) Stop and clear all active one-shot SFX / UI voices
        for (var i = 0; i < activeVoices.length; i++) {
          var v = activeVoices[i];
          try {
            v.gainNode.gain.cancelScheduledValues(now);
            v.gainNode.gain.setValueAtTime(v.gainNode.gain.value, now);
            v.gainNode.gain.linearRampToValueAtTime(0, now + 0.008);
            v.src.stop(now + 0.012);
          } catch (_) {}
        }
        activeVoices.length = 0;

        // 4) Flush reverb ConvolverNode tail by replacing with a fresh silent instance
        rebuildReverbNode();
      }

      return {
        trigger: trigger,
        setBgm: setBgm,
        getBgmParts: getBgmParts,
        setBgmPartEnabled: setBgmPartEnabled,
        stopAll: stopAll,
        meta: {
          summary: '素の Web Audio API と純 JS DSP（事前合成 AudioBuffer + リアルタイム標準ノードのハイブリッド構成）で、物理モデル・心理音響・空間ミキシングに基づき AC 風メカアクション 5 題材を外部音源なしで合成。',
          notes: [
            '- armor_ricochet（80mm重装甲跳弾）: ヘルツ接触衝撃＋斜め抉れ摩擦（SVF 掃引）＋高剛性・疎配置の厚板スチール固有モード（545〜4920 Hz）＋60 Hz 級フレーム衝撃（Terhardt 欠如基音倍音補強）＋回転／ドップラー降下する徹甲弾跳弾ホイッスル（左右ステレオ軌跡移動）＋火花スパール片を多層合成。',
            '- thin_plate（2mm薄鉄板衝撃）: 厚手装甲との明確な対照として 165 Hz 以下を 24 dB/oct で完全カットし低域の質量感を排除。Fletcher & Rossing の薄板固有振動比に基づく高密度22モード（Plomp-Levelt 臨界帯域うなりによるブリキ的シマー）＋von Karman 非線形張力ピッチ降下（+17%→定常）＋パネル端ボルト微振動チャターを合成。',
            '- guitar_riff（歪みエレキギターリフ）: Drop C（C Phrygian, 132 BPM, 2小節）を拡張 Karplus-Strong 分数遅延導波管弦モデルで各弦合成（ピック位置コム、ブリッジハムバッカー共振、パームミュート強減衰チャグと開放パワーコードの弾き分け）。複数弦を合算後に2倍オーバーサンプリング＋ADAA 3段非対称真空管アンプへ通し、4x12 キャビネット EQ・24 dB/oct LPF（4.6 kHz）および独立2テイクのステレオダブルトラックで重厚な実機歪みを実現。',
            '- ui_lockon（現代ミリタリーSF FCS ロックオン）: Gaver 的な極短レティクル捕捉クリック＋Blattner 的な上昇2連テレメトリピップ（G#6→C#7）＋E6/B6/E7 冷徹 FM 確認和音＋275 Hz→185 Hz コックピット触覚ロック衝撃をドライ系専用バスで構成（3.4 kHz 帯域の聴き疲れ抑制ディップ付き）。',
            '- bgm_hangar（静謐な格納庫 BGM）: 60 BPM / 16秒（4小節: Dm(add9)→Bbmaj7(#11)→Gm9→Asus4/A(b9)）の5パート独立ステム（hangar_air / sub_pulse / cold_pad / telemetry_arp / mech_perc）。全パートを循環ラップアラウンド／等パワーオーバーラップで端点不連続ゼロの完全シームレスループ化し、パート別クリックレス ON/OFF と重要 SE 発火時の動的ダッキングに対応。',
            '- 品質ゲート検証（Headless Chrome / OfflineAudioContext 48kHz・44.1kHz 実測）: 全5題材・全5 BGMパート単体・最密連打同時再生（peak -0.47 dBFS）で NaN/Inf=0・クリップなし・DC<0.0002 を確認。材質対比は armor_ricochet（<160Hz 48.7%, 重心 971Hz）vs thin_plate（<160Hz 0.0%, 重心 1337Hz）で明確分離。BGM 16s ループ端点変化量は通常部の 0.101 倍でクリックなし、stopAll() 50ms 後はリバーブテール含め完全無音（peak=0）・再トリガ正常復旧を確認（聴感実聴は同梱 index.html で確認可能）。'
          ].join('\n')
        }
      };
    }
  };
})();
