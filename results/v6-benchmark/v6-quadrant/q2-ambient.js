(function (root) {
  'use strict';

  var LOOP_SEC = 32.0; // 8 bars @ 60 BPM (1 bar = 4.0s)
  var TWO_PI = Math.PI * 2.0;

  // Deterministic PRNG (Mulberry32) for reproducible, decorrelated stereo L/R synthesis
  function createRng(seed) {
    var s = seed >>> 0;
    return function nextUniform() {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
    };
  }

  function isPrime(n) {
    if (n < 2) return false;
    if (n % 2 === 0) return n === 2;
    for (var d = 3; d * d <= n; d += 2) {
      if (n % d === 0) return false;
    }
    return true;
  }

  function nearestPrime(target) {
    var n = Math.max(3, Math.round(target));
    if (n % 2 === 0) n += 1;
    var offset = 0;
    while (true) {
      if (isPrime(n + offset)) return n + offset;
      if (offset > 0 && n - offset >= 3 && isPrime(n - offset)) return n - offset;
      offset += 2;
    }
  }

  // Faust tanh(u/2) precision exponential decay pole for exact RT60 (t60 in seconds)
  // Avoids catastrophic cancellation: exp(-u) = (1 - tanh(u/2)) / (1 + tanh(u/2))
  function faustDecayPole(t60Sec, sr) {
    var u = (Math.LN10 * 3.0) / Math.max(1e-6, t60Sec * sr);
    var th = Math.tanh(0.5 * u);
    return (1.0 - th) / (1.0 + th);
  }

  // C1-continuous soft-knee safety limiter (exact identity for |x| <= threshold)
  function c1SoftKnee(x, threshold, ceiling) {
    var ax = Math.abs(x);
    if (ax <= threshold) return x;
    var span = ceiling - threshold;
    var y = threshold + span * Math.tanh((ax - threshold) / span);
    return x < 0 ? -y : y;
  }

  // Sample-rate-calibrated 3-pole 1/f pink noise generator (Paul Kellet poles scaled to sr)
  function createPinkNoise3Pole(seed, sr) {
    var rand = createRng(seed);
    var srRatio = 44100.0 / sr;
    var a0 = Math.pow(0.99765, srRatio);
    var a1 = Math.pow(0.96300, srRatio);
    var a2 = Math.pow(0.57000, srRatio);

    // Preserve exact DC/band gain ratios across 44.1k / 48k
    var g0 = (0.0990460 / (1.0 - 0.99765)) * (1.0 - a0);
    var g1 = (0.2965164 / (1.0 - 0.96300)) * (1.0 - a1);
    var g2 = (1.0526913 / (1.0 - 0.57000)) * (1.0 - a2);
    var gDirect = 0.1848;
    // Slight spectral density compensation for white-noise variance bandwidth vs sr
    var norm = 0.215 * Math.sqrt(sr / 44100.0);

    var b0 = 0.0;
    var b1 = 0.0;
    var b2 = 0.0;

    function next() {
      var w = rand() * 2.0 - 1.0;
      b0 = a0 * b0 + w * g0;
      b1 = a1 * b1 + w * g1;
      b2 = a2 * b2 + w * g2;
      return (b0 + b1 + b2 + w * gDirect) * norm;
    }

    // Pre-warm state so pink spectrum is fully established before sample 0
    var warmN = Math.round(0.35 * sr);
    for (var i = 0; i < warmN; i++) next();

    return next;
  }

  // Andrew Simper (Cytomic) Linear Trapezoidal Integrated SVF
  function createCytomicSvf(sr) {
    var ic1eq = 0.0;
    var ic2eq = 0.0;
    var a1 = 0.0;
    var a2 = 0.0;
    var a3 = 0.0;
    var k = 1.0;
    var invSrPi = Math.PI / sr;
    var maxFc = 0.44 * sr;

    function setParams(fc, q) {
      var clampedFc = fc < 12.0 ? 12.0 : (fc > maxFc ? maxFc : fc);
      var clampedQ = q < 0.5 ? 0.5 : q;
      var g = Math.tan(clampedFc * invSrPi);
      k = 1.0 / clampedQ;
      a1 = 1.0 / (1.0 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }

    function processLP(v0) {
      var v3 = v0 - ic2eq;
      var v1 = a1 * ic1eq + a2 * v3;
      var v2 = ic2eq + a2 * ic1eq + a3 * v3;
      ic1eq = 2.0 * v1 - ic1eq;
      ic2eq = 2.0 * v2 - ic2eq;
      return v2;
    }

    // Unity peak-gain bandpass (k * v1)
    function processBP(v0) {
      var v3 = v0 - ic2eq;
      var v1 = a1 * ic1eq + a2 * v3;
      var v2 = ic2eq + a2 * ic1eq + a3 * v3;
      ic1eq = 2.0 * v1 - ic1eq;
      ic2eq = 2.0 * v2 - ic2eq;
      return k * v1;
    }

    setParams(1000.0, 0.707);
    return { setParams: setParams, processLP: processLP, processBP: processBP };
  }

  // Gentle 1-pole DC blocker (fc ~ 5 Hz) in-place
  function applyDcBlockerInPlace(buf, sr) {
    var r = Math.exp((-TWO_PI * 5.0) / sr);
    var xPrev = 0.0;
    var yPrev = 0.0;
    for (var i = 0, len = buf.length; i < len; i++) {
      var x = buf[i];
      var y = x - xPrev + r * yPrev;
      xPrev = x;
      yPrev = y;
      buf[i] = y;
    }
  }

  // Exact zero-mean DC removal (constant shift preserves circular boundary continuity)
  function removeMeanInPlace(buf) {
    var sum = 0.0;
    var len = buf.length;
    for (var i = 0; i < len; i++) sum += buf[i];
    var mean = sum / len;
    for (var j = 0; j < len; j++) buf[j] -= mean;
  }

  // Final C1 safety pass (strictly transparent below 0.88)
  function applySafetyC1InPlace(buf) {
    for (var i = 0, len = buf.length; i < len; i++) {
      buf[i] = c1SoftKnee(buf[i], 0.88, 0.98);
    }
  }

  // =========================================================================
  // Shared 4x4 Orthogonal Hadamard FDN Hangar Reverb (LTI, circular pre-warm)
  // - Pre-delay: 22 ms (precedence effect / vast underground hangar geometry)
  // - Input diffusion: 2 prime-length Schroeder allpass stages per channel
  // - 4 mutually prime delay lines: ~29.7, 37.3, 46.9, 58.1 ms
  // - Frequency-dependent damping: RT60_low = 2.25s, RT60(8 kHz) = 0.75s
  // =========================================================================
  function renderCircularHadamardFdn(inL, inR, sr) {
    var n = inL.length;
    var outL = new Float32Array(n);
    var outR = new Float32Array(n);

    // 22 ms pre-delay
    var preN = Math.max(1, Math.round(0.022 * sr));
    var preBufL = new Float32Array(preN);
    var preBufR = new Float32Array(preN);
    var prePtr = 0;

    // Gentle 85 Hz input HPF to keep hangar tail crisp and non-boomy
    var hpfR = Math.exp((-TWO_PI * 85.0) / sr);
    var hpfXL = 0.0, hpfYL = 0.0;
    var hpfXR = 0.0, hpfYR = 0.0;

    // Two prime-length Schroeder allpass diffusers per channel (unity gain, silkier onset)
    var apLenL1 = nearestPrime(0.0037 * sr);
    var apLenL2 = nearestPrime(0.0061 * sr);
    var apLenR1 = nearestPrime(0.0041 * sr);
    var apLenR2 = nearestPrime(0.0067 * sr);
    var apBufL1 = new Float32Array(apLenL1);
    var apBufL2 = new Float32Array(apLenL2);
    var apBufR1 = new Float32Array(apLenR1);
    var apBufR2 = new Float32Array(apLenR2);
    var apPtrL1 = 0, apPtrL2 = 0, apPtrR1 = 0, apPtrR2 = 0;
    var apG = 0.52;

    // 4 mutually prime FDN delay lengths in 29..60 ms
    var dLen0 = nearestPrime(0.0297 * sr);
    var dLen1 = nearestPrime(0.0373 * sr);
    var dLen2 = nearestPrime(0.0469 * sr);
    var dLen3 = nearestPrime(0.0581 * sr);
    // Guarantee distinct primes even at unusual sample rates
    if (dLen1 <= dLen0) dLen1 = nearestPrime(dLen0 + 2);
    if (dLen2 <= dLen1) dLen2 = nearestPrime(dLen1 + 2);
    if (dLen3 <= dLen2) dLen3 = nearestPrime(dLen2 + 2);

    var dLens = [dLen0, dLen1, dLen2, dLen3];
    var del0 = new Float32Array(dLen0);
    var del1 = new Float32Array(dLen1);
    var del2 = new Float32Array(dLen2);
    var del3 = new Float32Array(dLen3);
    var p0 = 0, p1 = 0, p2 = 0, p3 = 0;

    // Exact 1-pole frequency-dependent damping matched to RT60_low=2.25s, RT60(8kHz)=0.75s
    var rt60Low = 2.25;
    var rt60High = 0.75;
    var wRef = (TWO_PI * 8000.0) / sr;
    var cosWRef = Math.cos(wRef);

    var gLow = new Float64Array(4);
    var bCoef = new Float64Array(4);
    var oneMinusB = new Float64Array(4);
    for (var ch = 0; ch < 4; ch++) {
      var m = dLens[ch];
      var gl = Math.pow(10.0, (-3.0 * m) / (sr * rt60Low));
      var gh = Math.pow(10.0, (-3.0 * m) / (sr * rt60High));
      var alpha = gh / gl;
      var a2 = alpha * alpha;
      var B = (1.0 - a2 * cosWRef) / Math.max(1e-9, 1.0 - a2);
      var b = B - Math.sqrt(Math.max(0.0, B * B - 1.0));
      gLow[ch] = gl;
      bCoef[ch] = b;
      oneMinusB[ch] = 1.0 - b;
    }

    var g0 = gLow[0], g1 = gLow[1], g2 = gLow[2], g3 = gLow[3];
    var b0 = bCoef[0], b1 = bCoef[1], b2 = bCoef[2], b3 = bCoef[3];
    var omb0 = oneMinusB[0], omb1 = oneMinusB[1], omb2 = oneMinusB[2], omb3 = oneMinusB[3];
    var lp0 = 0.0, lp1 = 0.0, lp2 = 0.0, lp3 = 0.0;

    // Calibrated orthogonal tap gain (~unity steady-state RMS for sustained ambient signals)
    var outGain = 0.24;

    // Pre-warm circularly using the last 9.0s (4x RT60_low -> -240 dB residual, below Float32 epsilon)
    var preWarmN = Math.min(n, Math.round(9.0 * sr));
    var totalSteps = preWarmN + n;
    var startIdx = n - preWarmN;

    for (var step = 0; step < totalSteps; step++) {
      var idx = step < preWarmN ? (startIdx + step) : (step - preWarmN);
      var rawL = inL[idx];
      var rawR = inR[idx];

      // 85 Hz input HPF
      var hpL = rawL - hpfXL + hpfR * hpfYL;
      hpfXL = rawL;
      hpfYL = hpL;
      var hpR = rawR - hpfXR + hpfR * hpfYR;
      hpfXR = rawR;
      hpfYR = hpR;

      // 22 ms pre-delay
      var pdL = preBufL[prePtr];
      var pdR = preBufR[prePtr];
      preBufL[prePtr] = hpL;
      preBufR[prePtr] = hpR;
      if (++prePtr >= preN) prePtr = 0;

      // Series allpass diffusion L
      var apD = apBufL1[apPtrL1];
      var apW = pdL + apG * apD;
      var dL = apD - apG * apW;
      apBufL1[apPtrL1] = apW;
      if (++apPtrL1 >= apLenL1) apPtrL1 = 0;

      apD = apBufL2[apPtrL2];
      apW = dL + apG * apD;
      dL = apD - apG * apW;
      apBufL2[apPtrL2] = apW;
      if (++apPtrL2 >= apLenL2) apPtrL2 = 0;

      // Series allpass diffusion R
      apD = apBufR1[apPtrR1];
      apW = pdR + apG * apD;
      var dR = apD - apG * apW;
      apBufR1[apPtrR1] = apW;
      if (++apPtrR1 >= apLenR1) apPtrR1 = 0;

      apD = apBufR2[apPtrR2];
      apW = dR + apG * apD;
      dR = apD - apG * apW;
      apBufR2[apPtrR2] = apW;
      if (++apPtrR2 >= apLenR2) apPtrR2 = 0;

      // Read 4 FDN lines & apply frequency-dependent absorption
      lp0 = omb0 * (g0 * del0[p0]) + b0 * lp0;
      lp1 = omb1 * (g1 * del1[p1]) + b1 * lp1;
      lp2 = omb2 * (g2 * del2[p2]) + b2 * lp2;
      lp3 = omb3 * (g3 * del3[p3]) + b3 * lp3;

      // 4x4 orthogonal Hadamard mixing matrix (1/2 * H4)
      var h0 = 0.5 * (lp0 + lp1 + lp2 + lp3);
      var h1 = 0.5 * (lp0 - lp1 + lp2 - lp3);
      var h2 = 0.5 * (lp0 + lp1 - lp2 - lp3);
      var h3 = 0.5 * (lp0 - lp1 - lp2 + lp3);

      // Write mixed feedback + stereo injection
      del0[p0] = h0 + 0.5 * dL;
      del1[p1] = h1 + 0.5 * dR;
      del2[p2] = h2 + 0.5 * dL;
      del3[p3] = h3 - 0.5 * dR;

      if (++p0 >= dLen0) p0 = 0;
      if (++p1 >= dLen1) p1 = 0;
      if (++p2 >= dLen2) p2 = 0;
      if (++p3 >= dLen3) p3 = 0;

      if (step >= preWarmN) {
        var outIdx = step - preWarmN;
        // Orthogonal stereo output taps
        outL[outIdx] = outGain * (lp0 + lp1 - lp2 + lp3);
        outR[outIdx] = outGain * (-lp0 + lp1 + lp2 + lp3);
      }
    }

    return { L: outL, R: outR };
  }

  // Equal-power stereo panning helper (pan in [-1, 1])
  function panGains(pan) {
    var theta = (pan * 0.5 + 0.5) * (Math.PI * 0.5);
    return { l: Math.cos(theta), r: Math.sin(theta) };
  }

  // =========================================================================
  // Part 1: hangar_air — 3-pole 1/f pink noise (independent L/R seeds) through
  // dual-band breathing Cytomic SVFs (~175 Hz duct + ~1000 Hz air) + faint
  // 60/120 Hz transformer hum, wrapped via 1.5s equal-power overlap-add.
  // =========================================================================
  function renderHangarAir(sr, n) {
    var fadeSec = 1.5;
    var fadeN = Math.round(fadeSec * sr);
    var genN = n + fadeN;
    var rawL = new Float32Array(genN);
    var rawR = new Float32Array(genN);

    var pinkL = createPinkNoise3Pole(0x21a4c8d1, sr);
    var pinkR = createPinkNoise3Pole(0x79e3b507, sr);

    var ductL = createCytomicSvf(sr);
    var ductR = createCytomicSvf(sr);
    var airL = createCytomicSvf(sr);
    var airR = createCytomicSvf(sr);
    var subL = createCytomicSvf(sr);
    var subR = createCytomicSvf(sr);

    subL.setParams(92.0, 0.72);
    subR.setParams(96.0, 0.72);

    // Pre-warm SVFs for 0.25s before recording
    var warmN = Math.round(0.25 * sr);
    ductL.setParams(172.0, 2.5);
    ductR.setParams(178.0, 2.5);
    airL.setParams(980.0, 1.05);
    airR.setParams(1030.0, 1.05);
    for (var w = 0; w < warmN; w++) {
      var wl = pinkL();
      var wr = pinkR();
      ductL.processBP(wl);
      ductR.processBP(wr);
      airL.processBP(wl);
      airR.processBP(wr);
      subL.processLP(wl);
      subR.processLP(wr);
    }

    var invSr = 1.0 / sr;
    var ctrlStride = 8; // 0.16ms control update (LFOs < 0.12 Hz -> smooth to < -135 dB)

    var ampDuctL = 1.0, ampDuctR = 1.0;
    var ampAirL = 1.0, ampAirR = 1.0;

    for (var i = 0; i < genN; i++) {
      if ((i & (ctrlStride - 1)) === 0) {
        var t = i * invSr;
        // Slow asynchronous LFOs for organic duct & cavernous air breathing
        var fcDuctL = 172.0 + 19.0 * Math.sin((TWO_PI * t) / 17.3 + 0.4) + 8.0 * Math.sin((TWO_PI * t) / 11.1 + 2.1);
        var fcDuctR = 179.0 + 20.0 * Math.sin((TWO_PI * t) / 19.7 + 1.9) + 7.5 * Math.sin((TWO_PI * t) / 12.7 + 0.7);
        var qDuctL = 2.45 + 0.35 * Math.sin((TWO_PI * t) / 23.1 + 1.2);
        var qDuctR = 2.50 + 0.35 * Math.sin((TWO_PI * t) / 21.7 + 3.5);

        var fcAirL = 975.0 + 135.0 * Math.sin((TWO_PI * t) / 21.3 + 1.1) + 52.0 * Math.sin((TWO_PI * t) / 13.9 + 3.8);
        var fcAirR = 1025.0 + 140.0 * Math.sin((TWO_PI * t) / 18.1 + 4.2) + 48.0 * Math.sin((TWO_PI * t) / 10.3 + 2.5);
        var qAirL = 1.05 + 0.18 * Math.sin((TWO_PI * t) / 16.4 + 0.8);
        var qAirR = 1.08 + 0.18 * Math.sin((TWO_PI * t) / 15.2 + 2.9);

        ductL.setParams(fcDuctL, qDuctL);
        ductR.setParams(fcDuctR, qDuctR);
        airL.setParams(fcAirL, qAirL);
        airR.setParams(fcAirR, qAirR);

        ampDuctL = 0.82 + 0.18 * Math.sin((TWO_PI * t) / 14.9 + 0.6);
        ampDuctR = 0.82 + 0.18 * Math.sin((TWO_PI * t) / 16.7 + 2.4);
        ampAirL = 0.76 + 0.24 * Math.sin((TWO_PI * t) / 19.3 + 3.1);
        ampAirR = 0.76 + 0.24 * Math.sin((TWO_PI * t) / 17.9 + 1.0);
      }

      var pL = pinkL();
      var pR = pinkR();

      var bDuctL = ductL.processBP(pL) * (0.195 * ampDuctL);
      var bDuctR = ductR.processBP(pR) * (0.195 * ampDuctR);
      var bAirL = airL.processBP(pL) * (0.090 * ampAirL);
      var bAirR = airR.processBP(pR) * (0.090 * ampAirR);
      var bSubL = subL.processLP(pL) * 0.084;
      var bSubR = subR.processLP(pR) * 0.084;

      rawL[i] = bDuctL + bAirL + bSubL;
      rawR[i] = bDuctR + bAirR + bSubR;
    }

    // Apply DC blocker BEFORE circular overlap-add wrap (q2-natural-ambient.md)
    applyDcBlockerInPlace(rawL, sr);
    applyDcBlockerInPlace(rawR, sr);

    // Equal-power 1.5s overlap-add crossfade into exact 32.0s circular buffer
    var dryL = new Float32Array(n);
    var dryR = new Float32Array(n);
    var invFade = 1.0 / fadeN;
    for (var j = 0; j < fadeN; j++) {
      var angle = (j * invFade) * (Math.PI * 0.5);
      var wIn = Math.sin(angle);
      var wOut = Math.cos(angle);
      dryL[j] = rawL[j] * wIn + rawL[n + j] * wOut;
      dryR[j] = rawR[j] * wIn + rawR[n + j] * wOut;
    }
    for (var k = fadeN; k < n; k++) {
      dryL[k] = rawL[k];
      dryR[k] = rawR[k];
    }

    // Faint 60/120 Hz transformer hum (exact integer cycles over 32.0s -> zero comb/click)
    // Positioned subtly off-left like a distant underground substation wall
    var humPan = panGains(-0.26);
    var w60 = TWO_PI * 60.0 * invSr;
    var w120 = TWO_PI * 120.0 * invSr;
    var w180 = TWO_PI * 180.0 * invSr;
    var wBreath1 = TWO_PI / n;         // 1 cycle per 32s
    var wBreath2 = (TWO_PI * 2.0) / n; // 2 cycles per 32s

    for (var m = 0; m < n; m++) {
      var breath = 0.85 + 0.10 * Math.sin(wBreath1 * m + 0.8) + 0.05 * Math.sin(wBreath2 * m + 2.3);
      var hum =
        (0.0095 * Math.sin(w60 * m + 0.15) +
          0.0118 * Math.sin(w120 * m + 1.05) +
          0.0025 * Math.sin(w180 * m + 2.4)) * breath;
      dryL[m] += hum * humPan.l;
      dryR[m] += hum * humPan.r;
    }

    // Subtle integration into shared hangar FDN (places air & transformer in same room)
    var wet = renderCircularHadamardFdn(dryL, dryR, sr);
    var outL = new Float32Array(n);
    var outR = new Float32Array(n);
    for (var s = 0; s < n; s++) {
      outL[s] = dryL[s] * 0.88 + wet.L[s] * 0.24;
      outR[s] = dryR[s] * 0.88 + wet.R[s] * 0.24;
    }

    removeMeanInPlace(outL);
    removeMeanInPlace(outR);
    applySafetyC1InPlace(outL);
    applySafetyC1InPlace(outR);
    return { L: outL, R: outR, sampleRate: sr };
  }

  // =========================================================================
  // Part 2: cold_pad — Two long ~11.5s breathing D-minor / D-Dorian swells
  // with wide quiet valleys, multi-partial slightly non-integer overtones
  // (1.0, 2.001, 2.998, 4.012), independent per-partial LFO pitch drift,
  // amplitude shimmer & stereo pan, Cytomic SVF LPF (420 -> 1450 Hz),
  // generously washed into circular Hadamard FDN.
  // =========================================================================
  function renderColdPad(sr, n) {
    var dryL = new Float32Array(n);
    var dryR = new Float32Array(n);
    var rand = createRng(0x4c01d9ad);

    var partialRatios = [1.0, 2.001, 2.998, 4.012];
    var partialWeightsBase = [1.0, 0.44, 0.22, 0.11];

    // Two long ~11.5s swells leaving ~3.9s valley (14.7..18.6s) and ~5.0s valley across wrap (30.2..3.2s)
    var swells = [
      {
        startSec: 3.2,
        durSec: 11.5,
        // Cold open D minor 9/7: D2, D3, A3, F4, C5
        notes: [
          { freq: 73.416,  amp: 0.24, pan: -0.10, highScale: 0.45 },
          { freq: 146.832, amp: 0.34, pan: -0.34, highScale: 0.85 },
          { freq: 220.000, amp: 0.30, pan: +0.36, highScale: 1.00 },
          { freq: 349.228, amp: 0.25, pan: -0.58, highScale: 1.00 },
          { freq: 523.251, amp: 0.16, pan: +0.62, highScale: 0.82 }
        ]
      },
      {
        startSec: 18.6,
        durSec: 11.6,
        // Cold D Dorian 6/9 suspension: D2, D3, A3, E4, B4
        notes: [
          { freq: 73.416,  amp: 0.24, pan: +0.10, highScale: 0.45 },
          { freq: 146.832, amp: 0.34, pan: +0.32, highScale: 0.85 },
          { freq: 220.000, amp: 0.29, pan: -0.38, highScale: 1.00 },
          { freq: 329.628, amp: 0.24, pan: +0.56, highScale: 1.00 },
          { freq: 493.883, amp: 0.18, pan: -0.60, highScale: 0.85 }
        ]
      }
    ];

    var invSr = 1.0 / sr;
    var ctrlStride = 16;
    var tailN = Math.round(0.06 * sr);

    for (var sIdx = 0; sIdx < swells.length; sIdx++) {
      var sw = swells[sIdx];
      var startSample = Math.round(sw.startSec * sr);
      var durSamples = Math.round(sw.durSec * sr);
      var invDur = 1.0 / durSamples;

      // Build independent per-partial oscillators with unique LFO pitch drift, amp shimmer & stereo pan
      var partials = [];
      for (var v = 0; v < sw.notes.length; v++) {
        var note = sw.notes[v];
        for (var p = 0; p < partialRatios.length; p++) {
          var baseFreq = note.freq * partialRatios[p];
          if (baseFreq > 0.40 * sr) continue;

          var pWeight = partialWeightsBase[p] * (p === 0 ? 1.0 : note.highScale);
          // Independent stereo spread per partial around voice pan
          var panOffset = ((p % 2 === 0 ? -1 : 1) * (0.10 + 0.08 * p)) + (rand() - 0.5) * 0.10;
          var basePan = Math.max(-0.86, Math.min(0.86, note.pan + panOffset));

          partials.push({
            baseFreq: baseFreq,
            phase: rand() * TWO_PI,
            amp: note.amp * pWeight * 0.345,
            // Pitch drift LFO: slow organic drift (±2.8 to ±5.8 cents, slightly wider on upper partials)
            pitchRate1: 0.11 + rand() * 0.21,
            pitchPhase1: rand() * TWO_PI,
            pitchDepthCents: 2.6 + p * 0.85 + rand() * 1.1,
            pitchRate2: 0.05 + rand() * 0.09,
            pitchPhase2: rand() * TWO_PI,
            // Amplitude shimmer LFO: independent breathing per partial
            ampRate: 0.09 + rand() * 0.22,
            ampPhase: rand() * TWO_PI,
            ampDepth: 0.18 + p * 0.045 + rand() * 0.06,
            // Slow stereo sway per partial
            basePan: basePan,
            panRate: 0.06 + rand() * 0.11,
            panPhase: rand() * TWO_PI,
            panDepth: 0.10 + rand() * 0.06
          });
        }
      }

      // Flatten hot inner-loop oscillator state into Float64Arrays for fast zero-GC execution
      var numPartials = partials.length;
      var phArr = new Float64Array(numPartials);
      var dphArr = new Float64Array(numPartials);
      var gLArr = new Float64Array(numPartials);
      var gRArr = new Float64Array(numPartials);
      for (var initP = 0; initP < numPartials; initP++) {
        phArr[initP] = partials[initP].phase;
        dphArr[initP] = TWO_PI * partials[initP].baseFreq * invSr;
      }

      // Freshly settled SVFs at 420 Hz for each swell (zero state leak between swells)
      var swSvfL = createCytomicSvf(sr);
      var swSvfR = createCytomicSvf(sr);
      swSvfL.setParams(420.0, 0.82);
      swSvfR.setParams(420.0, 0.82);

      var env = 0.0;

      for (var i = 0; i < durSamples; i++) {
        if ((i & (ctrlStride - 1)) === 0) {
          var u = i * invDur;
          var tLoc = i * invSr;

          // Asymmetric C2 breathing swell: ~5.1s slow rise, ~6.4s gentle exhale
          var warped = Math.pow(u, 0.86);
          env = Math.pow(Math.sin(Math.PI * warped), 1.72);

          // Envelope-coupled Cytomic SVF LPF sweep: 420 Hz -> 1450 Hz
          var fc = 420.0 + (1450.0 - 420.0) * Math.pow(env, 1.15);
          swSvfL.setParams(fc, 0.82);
          swSvfR.setParams(fc, 0.82);

          for (var k = 0; k < numPartials; k++) {
            var pt = partials[k];
            var driftCents =
              pt.pitchDepthCents *
              (0.72 * Math.sin(TWO_PI * pt.pitchRate1 * tLoc + pt.pitchPhase1) +
                0.28 * Math.sin(TWO_PI * pt.pitchRate2 * tLoc + pt.pitchPhase2));
            var fInst = pt.baseFreq * Math.pow(2.0, driftCents / 1200.0);
            dphArr[k] = TWO_PI * fInst * invSr;

            var shimmer = 1.0 + pt.ampDepth * Math.sin(TWO_PI * pt.ampRate * tLoc + pt.ampPhase);
            var curPan = pt.basePan + pt.panDepth * Math.sin(TWO_PI * pt.panRate * tLoc + pt.panPhase);
            if (curPan < -0.92) curPan = -0.92;
            else if (curPan > 0.92) curPan = 0.92;
            var pg = panGains(curPan);
            var gTotal = pt.amp * shimmer * env;
            gLArr[k] = gTotal * pg.l;
            gRArr[k] = gTotal * pg.r;
          }
        }

        var sumL = 0.0;
        var sumR = 0.0;
        for (var pIdx = 0; pIdx < numPartials; pIdx++) {
          var ph = phArr[pIdx];
          var val = Math.sin(ph);
          ph += dphArr[pIdx];
          if (ph >= TWO_PI) ph -= TWO_PI;
          phArr[pIdx] = ph;
          sumL += val * gLArr[pIdx];
          sumR += val * gRArr[pIdx];
        }

        var filtL = swSvfL.processLP(sumL);
        var filtR = swSvfR.processLP(sumR);

        // Smooth microscopic fade-out on final 60ms of swell so SVF residual hits exact 0
        var tailEnv = 1.0;
        var rem = durSamples - 1 - i;
        if (rem < tailN) {
          tailEnv = 0.5 * (1.0 - Math.cos((Math.PI * rem) / tailN));
        }

        var outIdx = (startSample + i) % n;
        dryL[outIdx] += filtL * tailEnv;
        dryR[outIdx] += filtR * tailEnv;
      }
    }

    // Gentle DC block before FDN
    applyDcBlockerInPlace(dryL, sr);
    applyDcBlockerInPlace(dryR, sr);

    // Generous wash into shared circularly pre-warmed 4x4 Hadamard FDN
    var wet = renderCircularHadamardFdn(dryL, dryR, sr);
    var outL = new Float32Array(n);
    var outR = new Float32Array(n);
    for (var idx = 0; idx < n; idx++) {
      outL[idx] = dryL[idx] * 0.65 + wet.L[idx] * 0.66;
      outR[idx] = dryR[idx] * 0.65 + wet.R[idx] * 0.66;
    }

    removeMeanInPlace(outL);
    removeMeanInPlace(outR);
    applySafetyC1InPlace(outL);
    applySafetyC1InPlace(outR);
    return { L: outL, R: outR, sampleRate: sr };
  }

  // =========================================================================
  // Part 3: crystal_motif — Only 6 sparse, haunting cold metallic/glass bar
  // notes across 8 bars (Bars 2 & 5 are complete rest), free-free bar ratios
  // (1.0, 1.0018 beating, 2.0, 2.756, 4.01, 5.404) with Faust tanh(u/2)
  // precision decay and rich circular Hadamard FDN space.
  // =========================================================================
  function renderCrystalMotif(sr, n) {
    var dryL = new Float32Array(n);
    var dryR = new Float32Array(n);
    var rand = createRng(0xc8757a1b);

    // Free-free metallic/glass bar modes + subtle 1.0018x crystalline beating twin
    var modeDefs = [
      { ratio: 1.0000, amp: 1.000, t60: 4.40, atkMs: 3.4, panSpread: -0.06 },
      { ratio: 1.0018, amp: 0.560, t60: 4.10, atkMs: 3.8, panSpread: +0.07 },
      { ratio: 2.0000, amp: 0.230, t60: 2.55, atkMs: 2.6, panSpread: -0.09 },
      { ratio: 2.7560, amp: 0.285, t60: 1.80, atkMs: 2.0, panSpread: +0.10 },
      { ratio: 4.0100, amp: 0.125, t60: 1.12, atkMs: 1.6, panSpread: -0.11 },
      { ratio: 5.4040, amp: 0.068, t60: 0.62, atkMs: 1.3, panSpread: +0.11 }
    ];

    // 6 sparse notes across 8 bars (Bars 2 and 5 are completely silent rests)
    var events = [
      { timeSec: 1.50,  freq: 440.00, vel: 0.78, pan: -0.38, durSec: 5.4 }, // Bar 1: A4
      { timeSec: 9.00,  freq: 659.25, vel: 0.66, pan: +0.42, durSec: 4.8 }, // Bar 3: E5
      { timeSec: 13.50, freq: 349.23, vel: 0.72, pan: -0.22, durSec: 5.6 }, // Bar 4: F4
      { timeSec: 21.00, freq: 523.25, vel: 0.68, pan: +0.34, durSec: 5.2 }, // Bar 6: C5
      { timeSec: 25.50, freq: 493.88, vel: 0.65, pan: -0.44, durSec: 5.2 }, // Bar 7: B4 (Dorian 6th)
      { timeSec: 29.00, freq: 587.33, vel: 0.75, pan: +0.18, durSec: 5.6 }  // Bar 8: D5 (wraps seamlessly)
    ];

    for (var e = 0; e < events.length; e++) {
      var ev = events[e];
      var startIdx = Math.round(ev.timeSec * sr);
      var durN = Math.round(ev.durSec * sr);
      var fadeOutN = Math.round(0.18 * sr);
      // Higher pitched bars naturally decay slightly faster
      var pitchDecayScale = Math.pow(440.0 / ev.freq, 0.28);
      var baseGain = 0.235 * ev.vel;

      // Render each modal resonator using coupled-form rotation + Faust tanh(u/2) decay
      for (var m = 0; m < modeDefs.length; m++) {
        var md = modeDefs[m];
        var fMode = ev.freq * md.ratio;
        if (fMode > 0.42 * sr) continue;

        var modeT60 = md.t60 * pitchDecayScale;
        var pole = faustDecayPole(modeT60, sr);
        var w = (TWO_PI * fMode) / sr;
        var cRot = pole * Math.cos(w);
        var sRot = pole * Math.sin(w);

        var atkN = Math.max(8, Math.round((md.atkMs * 0.001) * sr));
        var modePan = Math.max(-0.88, Math.min(0.88, ev.pan + md.panSpread));
        var pg = panGains(modePan);
        var gL = baseGain * md.amp * pg.l;
        var gR = baseGain * md.amp * pg.r;

        // Start quadrature oscillator at sin(0)=0 so onset is inherently click-free
        var re = 1.0;
        var im = 0.0;

        for (var i = 0; i < durN; i++) {
          var env = 1.0;
          if (i < atkN) {
            env = 0.5 * (1.0 - Math.cos((Math.PI * i) / atkN));
          } else if (i > durN - fadeOutN) {
            var rem = durN - 1 - i;
            env = 0.5 * (1.0 - Math.cos((Math.PI * rem) / fadeOutN));
          }
          var sample = im * env;
          var idx = (startIdx + i) % n;
          dryL[idx] += sample * gL;
          dryR[idx] += sample * gR;

          var nextRe = cRot * re - sRot * im;
          var nextIm = sRot * re + cRot * im;
          re = nextRe;
          im = nextIm;
        }
      }

      // Whisper-soft bandlimited felt/silicone mallet contact transient (~4.2 ms)
      var hitN = Math.round(0.0042 * sr);
      var hitBpf = createCytomicSvf(sr);
      hitBpf.setParams(Math.min(0.38 * sr, ev.freq * 2.4), 2.8);
      var hitPg = panGains(ev.pan);
      var hitGain = baseGain * 0.14;
      for (var h = 0; h < hitN; h++) {
        var hWin = Math.sin((Math.PI * h) / hitN);
        var noise = (rand() * 2.0 - 1.0) * hWin * hWin;
        var burst = hitBpf.processBP(noise) * hitGain;
        var hIdx = (startIdx + h) % n;
        dryL[hIdx] += burst * hitPg.l;
        dryR[hIdx] += burst * hitPg.r;
      }
    }

    // Rich FDN space (high wet send so the 6 notes hang transparently in the vast hangar)
    var wet = renderCircularHadamardFdn(dryL, dryR, sr);
    var outL = new Float32Array(n);
    var outR = new Float32Array(n);
    for (var s = 0; s < n; s++) {
      outL[s] = dryL[s] * 0.62 + wet.L[s] * 0.80;
      outR[s] = dryR[s] * 0.62 + wet.R[s] * 0.80;
    }

    removeMeanInPlace(outL);
    removeMeanInPlace(outR);
    applySafetyC1InPlace(outL);
    applySafetyC1InPlace(outR);
    return { L: outL, R: outR, sampleRate: sr };
  }

  // =========================================================================
  // Part 4: telemetry_pulse — Very sparse, restrained cold diagnostic
  // micro-ticks (non-uniform PhISEM-like clusters) and 2 distant structural
  // metallic settle clinks across the 32s cycle.
  // =========================================================================
  function renderTelemetryPulse(sr, n) {
    var dryL = new Float32Array(n);
    var dryR = new Float32Array(n);
    // Separate FDN send buffer allows physically accurate distance (DRR) per event type
    var sendL = new Float32Array(n);
    var sendR = new Float32Array(n);
    var rand = createRng(0x7e1e3e71);

    // Helper: crisp, restrained cold diagnostic console micro-tick
    function addMicroTick(timeSec, freqHz, amp, pan, t60Sec) {
      var startIdx = Math.round(timeSec * sr);
      var durN = Math.round(Math.min(0.12, t60Sec * 1.45) * sr);
      var atkN = Math.max(4, Math.round(0.0007 * sr));
      var fadeN = Math.max(8, Math.round(0.004 * sr));
      var pole = faustDecayPole(t60Sec, sr);
      var w = (TWO_PI * freqHz) / sr;
      var cRot = pole * Math.cos(w);
      var sRot = pole * Math.sin(w);

      // Tiny mechanical relay click component (2.8 ms filtered micro-impulse)
      var clickN = Math.round(0.0028 * sr);
      var clickBpf = createCytomicSvf(sr);
      clickBpf.setParams(Math.min(0.38 * sr, 3400.0 + (rand() - 0.5) * 600.0), 3.2);

      var pg = panGains(pan);
      var re = 1.0;
      var im = 0.0;

      for (var i = 0; i < durN; i++) {
        var env = 1.0;
        if (i < atkN) {
          env = 0.5 * (1.0 - Math.cos((Math.PI * i) / atkN));
        } else if (i > durN - fadeN) {
          var rem = durN - 1 - i;
          env = 0.5 * (1.0 - Math.cos((Math.PI * rem) / fadeN));
        }

        var tone = im * env * amp;
        var relay = 0.0;
        if (i < clickN) {
          var cw = Math.sin((Math.PI * i) / clickN);
          relay = clickBpf.processBP((rand() * 2.0 - 1.0) * cw * cw) * (amp * 0.55);
        }

        var sig = tone + relay;
        var idx = (startIdx + i) % n;
        var sL = sig * pg.l;
        var sR = sig * pg.r;
        dryL[idx] += sL * 0.78;
        dryR[idx] += sR * 0.78;
        // Moderate FDN send so ticks sit gently inside the room
        sendL[idx] += sL * 0.36;
        sendR[idx] += sR * 0.36;

        var nextRe = cRot * re - sRot * im;
        var nextIm = sRot * re + cRot * im;
        re = nextRe;
        im = nextIm;
      }
    }

    // Helper: distant structural metallic settle clink (thermal contraction of hangar frame)
    // Lower DRR + gentle air-absorption LPF for authentic 25-40 m distance cue
    function addDistantSettleClink(timeSec, baseFreq, amp, pan, airFc) {
      var startIdx = Math.round(timeSec * sr);
      var modeRatios = [1.0, 1.56, 2.31, 3.17, 4.38];
      var modeAmps = [0.65, 1.0, 0.58, 0.34, 0.16];
      var modeT60s = [0.62, 0.48, 0.31, 0.19, 0.11];
      var durN = Math.round(0.75 * sr);
      var fadeN = Math.round(0.05 * sr);

      var mono = new Float32Array(durN);
      for (var m = 0; m < modeRatios.length; m++) {
        var fm = baseFreq * modeRatios[m];
        if (fm > 0.40 * sr) continue;
        var pole = faustDecayPole(modeT60s[m], sr);
        var w = (TWO_PI * fm) / sr;
        var cRot = pole * Math.cos(w);
        var sRot = pole * Math.sin(w);
        var atkN = Math.max(4, Math.round(0.0012 * sr));
        var mAmp = amp * modeAmps[m] * 0.42;

        var re = 1.0;
        var im = 0.0;
        for (var i = 0; i < durN; i++) {
          var env = 1.0;
          if (i < atkN) env = 0.5 * (1.0 - Math.cos((Math.PI * i) / atkN));
          else if (i > durN - fadeN) {
            var rem = durN - 1 - i;
            env = 0.5 * (1.0 - Math.cos((Math.PI * rem) / fadeN));
          }
          mono[i] += im * env * mAmp;
          var nextRe = cRot * re - sRot * im;
          var nextIm = sRot * re + cRot * im;
          re = nextRe;
          im = nextIm;
        }
      }

      // Metallic contact transient (3 ms)
      var trN = Math.round(0.003 * sr);
      var trBpf = createCytomicSvf(sr);
      trBpf.setParams(Math.min(0.38 * sr, baseFreq * 2.8), 2.4);
      for (var t = 0; t < trN; t++) {
        var tw = Math.sin((Math.PI * t) / trN);
        mono[t] += trBpf.processBP((rand() * 2.0 - 1.0) * tw * tw) * (amp * 0.32);
      }

      // Distance air-absorption LPF (ISO 9613-1 inspired high-frequency rolloff)
      var airLpf = createCytomicSvf(sr);
      airLpf.setParams(airFc, 0.707);
      var pg = panGains(pan);
      for (var j = 0; j < durN; j++) {
        var y = airLpf.processLP(mono[j]);
        var idx = (startIdx + j) % n;
        var sL = y * pg.l;
        var sR = y * pg.r;
        // Low DRR: distant direct sound (0.30) + high hangar reverb send (0.92)
        dryL[idx] += sL * 0.30;
        dryR[idx] += sR * 0.30;
        sendL[idx] += sL * 0.92;
        sendR[idx] += sR * 0.92;
      }
    }

    // 4 sparse non-uniform diagnostic micro-tick clusters across 8 bars
    // Cluster 1 (Bar 1): subtle standby heartbeat pair
    addMicroTick(0.750, 1760.0, 0.088, -0.52, 0.028);
    addMicroTick(0.896, 2349.3, 0.058, -0.50, 0.022);

    // Cluster 2 (Bar 3 late): quiet 3-pulse telemetry scan
    addMicroTick(11.180, 1975.5, 0.075, +0.58, 0.024);
    addMicroTick(11.302, 2637.0, 0.052, +0.56, 0.020);
    addMicroTick(11.478, 1760.0, 0.064, +0.59, 0.026);

    // Cluster 3 (Bar 5 valley): delicate distant sensor check
    addMicroTick(16.820, 2349.3, 0.070, -0.34, 0.026);
    addMicroTick(16.984, 1760.0, 0.050, -0.32, 0.022);

    // Cluster 4 (Bar 7 late): quiet 3-pulse cooling-loop confirmation
    addMicroTick(27.580, 1760.0, 0.072, +0.44, 0.025);
    addMicroTick(27.714, 2217.5, 0.050, +0.46, 0.021);
    addMicroTick(27.856, 2637.0, 0.060, +0.43, 0.024);

    // 2 distant structural metallic settle clinks (each with a tiny PhISEM secondary micro-settle)
    // Clink #1 (Bar 2, far right gantry)
    addDistantSettleClink(6.350, 885.0, 0.280, +0.62, 3400.0);
    addDistantSettleClink(6.394, 1140.0, 0.076, +0.60, 2900.0);

    // Clink #2 (Bar 6, far left hangar rib)
    addDistantSettleClink(23.100, 645.0, 0.270, -0.58, 3100.0);
    addDistantSettleClink(23.162, 830.0, 0.072, -0.56, 2700.0);

    var wet = renderCircularHadamardFdn(sendL, sendR, sr);
    var outL = new Float32Array(n);
    var outR = new Float32Array(n);
    for (var s = 0; s < n; s++) {
      outL[s] = dryL[s] + wet.L[s];
      outR[s] = dryR[s] + wet.R[s];
    }

    removeMeanInPlace(outL);
    removeMeanInPlace(outR);
    applySafetyC1InPlace(outL);
    applySafetyC1InPlace(outR);
    return { L: outL, R: outR, sampleRate: sr };
  }

  function renderBgmStems(sr) {
    var sampleRate = (typeof sr === 'number' && isFinite(sr) && sr >= 8000) ? Math.round(sr) : 48000;
    var n = Math.round(LOOP_SEC * sampleRate);

    return {
      loopSec: LOOP_SEC,
      sampleRate: sampleRate,
      stems: {
        hangar_air: renderHangarAir(sampleRate, n),
        cold_pad: renderColdPad(sampleRate, n),
        crystal_motif: renderCrystalMotif(sampleRate, n),
        telemetry_pulse: renderTelemetryPulse(sampleRate, n)
      }
    };
  }

  var moduleObj = {
    loopSec: LOOP_SEC,
    partDefs: [
      { id: 'hangar_air',      label: '格納庫エア・空調ドローン' },
      { id: 'cold_pad',        label: '冷徹ロング呼吸パッド' },
      { id: 'crystal_motif',   label: '断片モチーフ（冷金属ベル）' },
      { id: 'telemetry_pulse', label: '低密度テレメトリ・パルス' }
    ],
    renderBgmStems: renderBgmStems,
    notes: 'Q2（実在×非誇張）純JS DSPによる地下メカ格納庫アンビエント（60 BPM / 32秒・8小節シームレス循環）。コンプ・音圧最大化を一切行わず、-7〜-11 dBFSの余裕あるヘッドルームと自然な抑揚を保持。左右独立3極1/fピンクノイズ＋2帯域Cytomic SVF空調ベッド（1.5秒等パワーOLAラップ＋60/120Hz変圧器ハム）、非整数倍音（1.0/2.001/2.998/4.012）独立LFO揺らぎ＆SVF掃引（420→1450Hz）による11.5秒呼吸パッド2回と深い静寂の谷、自由端棒モード比＋Faust tanh(u/2)高精度減衰の疎な6音ベルモチーフ、疎なテレメトリ極小クリック＆遠景金属収縮音2回を、共有4×4直交Hadamard FDN（22msプリディレイ・低域RT60 2.25s／8kHz 0.75s）へ各ステム循環プリウォーム統合。'
  };

  root.__AC_V6_MODULES__ = root.__AC_V6_MODULES__ || {};
  root.__AC_V6_MODULES__.q2 = moduleObj;
})(typeof window !== 'undefined' ? window : globalThis);
