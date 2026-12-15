(function (root) {
  'use strict';

  // ============================================================================
  // Q3 Specialist Module: Crafted Real Instruments + Studio Exaggeration
  //   1. renderGuitarRiff(sr)  — Drop C high-gain metal/industrial double-tracked riff
  //   2. renderHeavyAnvil(sr)  — 110mm monolithic free-supported cast-steel anvil
  // Zero external dependencies; browser file:// and Node.js compatible.
  // ============================================================================

  var TWO_PI = Math.PI * 2;
  var mAbs = Math.abs;
  var mExp = Math.exp;
  var mLog = Math.log;
  var mTanh = Math.tanh;
  var mSin = Math.sin;
  var mCos = Math.cos;
  var mPow = Math.pow;
  var mFloor = Math.floor;

  // --- Deterministic PRNG (Mulberry32) ---
  function createRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function nextTriangular(rng) {
    return (rng() - rng());
  }

  // --- C1 Continuous Soft-Knee Limiter ---
  // y = sgn(x) * (t + (c - t) * tanh((|x| - t) / (c - t))) for |x| > t
  function softKneeLimit(x, t, c) {
    var ax = mAbs(x);
    if (ax <= t) return x;
    var span = c - t;
    var y = t + span * mTanh((ax - t) / span);
    return x < 0 ? -y : y;
  }

  // --- 1st-Order ADAA tanh(x) Waveshaper ---
  // Antiderivative F1(x) = ln(cosh(x)) = |x| + ln(1 + exp(-2*|x|)) - ln(2)
  var LN2 = Math.LN2;
  function logCosh(x) {
    var ax = mAbs(x);
    return ax + mLog(1 + mExp(-2 * ax)) - LN2;
  }

  function createAdaaTanh(bias) {
    var b = bias || 0;
    var dcComp = mTanh(b);
    var xPrev = b;
    var f1Prev = logCosh(b);
    return {
      process: function (x, drive, dynBias) {
        var curBias = b + (dynBias || 0);
        var u = x * drive + curBias;
        var f1 = logCosh(u);
        var diff = u - xPrev;
        var y;
        if (mAbs(diff) < 1e-5) {
          y = mTanh(0.5 * (u + xPrev));
        } else {
          y = (f1 - f1Prev) / diff;
        }
        xPrev = u;
        f1Prev = f1;
        return y - dcComp;
      }
    };
  }

  // --- RBJ Biquad Filter (Direct Form II Transposed) ---
  function createBiquad(type, fc, Q, gainDb, sr) {
    var f = Math.max(10, Math.min(fc, sr * 0.44));
    var w0 = TWO_PI * f / sr;
    var cosW = mCos(w0);
    var sinW = mSin(w0);
    var qVal = Math.max(0.1, Q || 0.70710678);
    var alpha = sinW / (2 * qVal);
    var A = mPow(10, (gainDb || 0) / 40);

    var b0, b1, b2, a0, a1, a2;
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
    } else if (type === 'notch') {
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'lowshelf') {
      var sqA = Math.sqrt(A);
      var twoSqAAlpha = 2 * sqA * alpha;
      b0 = A * ((A + 1) - (A - 1) * cosW + twoSqAAlpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - twoSqAAlpha);
      a0 = (A + 1) + (A - 1) * cosW + twoSqAAlpha;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - twoSqAAlpha;
    } else {
      b0 = 1; b1 = 0; b2 = 0; a0 = 1; a1 = 0; a2 = 0;
    }

    var invA0 = 1 / a0;
    var c_b0 = b0 * invA0;
    var c_b1 = b1 * invA0;
    var c_b2 = b2 * invA0;
    var c_a1 = a1 * invA0;
    var c_a2 = a2 * invA0;
    var z1 = 0;
    var z2 = 0;

    return {
      process: function (x) {
        var y = c_b0 * x + z1;
        z1 = c_b1 * x - c_a1 * y + z2;
        z2 = c_b2 * x - c_a2 * y;
        return y;
      }
    };
  }

  // 1st-order RC highpass (authentic tube amp interstage coupling cap / tightener pedal HPF)
  function createOnePoleHpf(fc, sr) {
    var R = mExp(-TWO_PI * fc / sr);
    var g = 0.5 * (1 + R);
    var x1 = 0;
    var y1 = 0;
    return {
      process: function (x) {
        var y = g * (x - x1) + R * y1;
        x1 = x;
        y1 = y;
        return y;
      }
    };
  }

  function createDcBlocker(fc, sr) {
    var R = mExp(-TWO_PI * fc / sr);
    var x1 = 0;
    var y1 = 0;
    return {
      process: function (x) {
        var y = x - x1 + R * y1;
        x1 = x;
        y1 = y;
        return y;
      }
    };
  }

  // --- Exact Phase-Delay Helpers for Waveguide Pitch Compensation ---
  function calcOnePolePhaseDelay(b, w0) {
    if (b <= 1e-9) return 0;
    return Math.atan2(b * Math.sin(w0), 1 - b * Math.cos(w0)) / w0;
  }

  function calcAllpassPhaseDelay(a, w0) {
    // H(z) = (a + z^-1) / (1 + a*z^-1)
    var num = Math.atan2(-Math.sin(w0), a + Math.cos(w0));
    var den = Math.atan2(-a * Math.sin(w0), 1 + a * Math.cos(w0));
    var phi = num - den;
    while (phi > 0) phi -= TWO_PI;
    return -phi / w0;
  }

  // --- Finalization: DC block, clean fades, exact C1 soft-knee target peak ---
  function finalizeStereo(L, R, sr, opts) {
    var n = L.length;
    var dcL = createDcBlocker(opts.dcFc || 18, sr);
    var dcR = createDcBlocker(opts.dcFc || 18, sr);
    for (var i = 0; i < n; i++) {
      L[i] = dcL.process(L[i]);
      R[i] = dcR.process(R[i]);
    }

    var fadeInSamples = Math.min(n, Math.round((opts.fadeInMs || 0) * 0.001 * sr));
    for (var fi = 0; fi < fadeInSamples; fi++) {
      var wIn = 0.5 * (1 - Math.cos(Math.PI * fi / fadeInSamples));
      L[fi] *= wIn;
      R[fi] *= wIn;
    }

    var fadeOutSamples = Math.min(n, Math.round((opts.fadeOutMs || 60) * 0.001 * sr));
    var fadeStart = n - fadeOutSamples;
    for (var fo = 0; fo < fadeOutSamples; fo++) {
      var wOut = 0.5 * (1 + Math.cos(Math.PI * (fo + 1) / fadeOutSamples));
      L[fadeStart + fo] *= wOut;
      R[fadeStart + fo] *= wOut;
    }

    var maxAbs = 0;
    for (var k = 0; k < n; k++) {
      var aL = Math.abs(L[k]);
      var aR = Math.abs(R[k]);
      if (aL > maxAbs) maxAbs = aL;
      if (aR > maxAbs) maxAbs = aR;
    }

    var targetPeak = opts.targetPeak || 0.78;
    var kneeT = opts.kneeT || (targetPeak - 0.10);
    var kneeC = opts.kneeC || (targetPeak + 0.08);
    // Exact inverse of C1 soft-knee so peak lands right at targetPeak
    var ratio = (targetPeak - kneeT) / (kneeC - kneeT);
    var neededInputPeak = kneeT + (kneeC - kneeT) * Math.atanh(Math.min(0.99, Math.max(0.01, ratio)));
    var scale = maxAbs > 1e-12 ? (neededInputPeak / maxAbs) : 1.0;

    var outL = new Float32Array(n);
    var outR = new Float32Array(n);
    for (var m = 0; m < n; m++) {
      outL[m] = softKneeLimit(L[m] * scale, kneeT, kneeC);
      outR[m] = softKneeLimit(R[m] * scale, kneeT, kneeC);
    }

    return { L: outL, R: outR, sampleRate: sr };
  }

  // ============================================================================
  // 1. renderGuitarRiff(sr) — Drop C High-Gain Metal/Industrial Riff (~3.90s)
  // ============================================================================

  function createWaveguideString(sr, cfg) {
    // Power-of-2 ring buffer big enough for Drop C2 (65.41 Hz) even at high sample rates
    var minLen = Math.ceil(sr / 35) + 32;
    var bufSize = 1;
    while (bufSize < minLen) bufSize <<= 1;
    var mask = bufSize - 1;
    var buf = new Float64Array(bufSize);
    var wp = 0;

    // Excitation burst queue & pickup comb delay buffer
    var combSize = bufSize;
    var combMask = combSize - 1;
    var puBuf = new Float64Array(combSize);
    var puWp = 0;

    // Loop filter states
    var lp1Y = 0;
    var lp2Y = 0;
    var apX1 = 0;
    var apY1 = 0;
    var dispA = cfg.dispA; // -0.14 stiffness dispersion allpass

    // Current pitch & articulation state
    var baseFreq = cfg.baseFreq;
    var targetFreq = baseFreq;
    var pmAmount = 0;
    var openT60 = cfg.openT60;
    var openFc = cfg.openFc;
    var pickPos = cfg.pickPos;
    var puPos = cfg.puPos;

    // Cached loop parameters (recomputed only when freq or pm changes -> 60x faster!)
    var cachedFreq = -1;
    var cachedPm = -1;
    var cachedB1 = 0;
    var cachedB2 = 0;
    var cachedDLine = 64;
    var cachedLoopGain = 0.99;
    var cachedDPu = 16;
    var cachedDCoil = 4;

    // Active excitation burst buffer
    var excBuf = null;
    var excIdx = 0;
    var excLen = 0;

    function updateLoopParams(curFreq, pm) {
      cachedFreq = curFreq;
      cachedPm = pm;
      var w0 = TWO_PI * curFreq / sr;
      var period = sr / curFreq;

      // Multi-axis palm mute damping parameters:
      // Stage 1 LPF: open bright (~6200 Hz) -> muted damped (~1320 Hz)
      var fc1 = openFc * (1 - pm) + 1320 * pm;
      cachedB1 = Math.exp(-TWO_PI * Math.min(fc1, sr * 0.43) / sr);

      // Stage 2 LPF: bypassed when open, engages steeply under palm mute (~1050 Hz)
      cachedB2 = pm > 0.01
        ? pm * Math.exp(-TWO_PI * Math.min(1050, sr * 0.43) / sr)
        : 0;

      // Exact loop phase-delay compensation (LP1 + LP2 + stiffness dispersion AP)
      var tauLp1 = calcOnePolePhaseDelay(cachedB1, w0);
      var tauLp2 = calcOnePolePhaseDelay(cachedB2, w0);
      var tauAp = calcAllpassPhaseDelay(dispA, w0);

      var dLine = period - tauLp1 - tauLp2 - tauAp;
      if (dLine < 4.0) dLine = 4.0;
      if (dLine > bufSize - 8) dLine = bufSize - 8;
      cachedDLine = dLine;

      // Multi-axis loop gain: open long sustain vs tight palm-muted chug T60 (~0.118s)
      var targetT60 = openT60 * Math.pow(0.118 / openT60, Math.pow(pm, 1.32));
      var g = Math.pow(10, -3 / (curFreq * targetT60));
      cachedLoopGain = g > 0.9992 ? 0.9992 : g;

      cachedDPu = Math.max(2, Math.min(Math.round(2 * puPos * period), combSize - 6));
      cachedDCoil = Math.max(1, Math.round(0.031 * period));
    }

    // Precompute pick-position comb & plucked string excitation on trigger
    function pluck(freq, vel, pm, isUpstroke, rng) {
      targetFreq = freq;
      pmAmount = pm;
      updateLoopParams(freq, pm);

      // Clean re-pick soft decay (buf *= 0.10) to prevent chord smearing
      for (var i = 0; i < bufSize; i++) {
        buf[i] *= 0.10;
      }
      lp1Y *= 0.10;
      lp2Y *= 0.10;
      apX1 *= 0.10;
      apY1 *= 0.10;

      // Pluck excitation: sharp pick-scrape + displacement pulse (sample-rate invariant integral)
      var srRefScale = 48000 / sr;
      var srNoiseScale = Math.sqrt(srRefScale);
      var burstMs = isUpstroke ? 3.1 : 4.0;
      var nRaw = Math.max(16, Math.round(burstMs * 0.001 * sr));
      var periodSamples = sr / freq;
      var dPick = Math.max(2, Math.min(Math.round(pickPos * periodSamples), Math.floor(periodSamples * 0.45)));
      var totalLen = nRaw + dPick + 4;
      var raw = new Float64Array(totalLen);

      // Build zero-mean physical pick pluck (asymmetric displacement + pick edge noise)
      var scrapeLp = 0;
      var scrapeCoef = Math.exp(-TWO_PI * (isUpstroke ? 4600 : 3800) / sr);
      var scrapeHpX = 0;
      var scrapeHpY = 0;
      var scrapeHpR = Math.exp(-TWO_PI * 750 / sr);

      var peakPos = Math.max(3, Math.round(nRaw * 0.24));
      var sum = 0;
      for (var k = 0; k < nRaw; k++) {
        // Asymmetric plucked displacement impulse (steep attack, smooth release)
        var tri;
        if (k < peakPos) {
          tri = Math.sin(0.5 * Math.PI * k / peakPos);
        } else {
          var u = (k - peakPos) / Math.max(1, nRaw - peakPos);
          tri = Math.pow(1 - u, 1.85);
        }

        // Textured pick-on-wound-string scrape noise
        var wn = nextTriangular(rng);
        scrapeLp = (1 - scrapeCoef) * wn + scrapeCoef * scrapeLp;
        var hp = scrapeLp - scrapeHpX + scrapeHpR * scrapeHpY;
        scrapeHpX = scrapeLp;
        scrapeHpY = hp;

        // Palm-muted chugs accentuate pick bite relative to sustained displacement
        var noiseAmt = (0.48 + 0.26 * pm) * (isUpstroke ? 1.12 : 1.0) * srNoiseScale;
        var bodyAmt = (0.74 - 0.18 * pm) * (isUpstroke ? 0.86 : 1.0) * srRefScale;
        var val = (bodyAmt * tri + noiseAmt * hp * Math.pow(1 - k / nRaw, 0.7)) * vel;
        raw[k] = val;
        sum += val;
      }

      // Remove DC from burst so loop stays strictly DC-free
      var mean = sum / nRaw;
      for (var m = 0; m < nRaw; m++) {
        raw[m] -= mean;
      }

      // Pick-position comb filter: y[n] = raw[n] - 0.88 * raw[n - dPick]
      excBuf = new Float64Array(totalLen);
      for (var j = 0; j < totalLen; j++) {
        var delayed = j >= dPick ? raw[j - dPick] : 0;
        excBuf[j] = raw[j] - 0.88 * delayed;
      }
      excIdx = 0;
      excLen = totalLen;
    }

    // Initialize default params so silent pre-roll works cleanly
    updateLoopParams(baseFreq, 0);

    function step(freqModRatio) {
      var curFreq = targetFreq * freqModRatio;
      if (Math.abs(curFreq - cachedFreq) > 1e-4 || pmAmount !== cachedPm) {
        updateLoopParams(curFreq, pmAmount);
      }

      var dLine = cachedDLine;
      var b1 = cachedB1;
      var b2 = cachedB2;

      // 4th-order Lagrange fractional delay centered at x in [1.5, 2.5)
      var M0 = Math.floor(dLine - 1.5);
      var x = dLine - M0;
      var xm1 = x - 1;
      var xm2 = x - 2;
      var xm3 = x - 3;
      var xm4 = x - 4;

      var h0 = (xm1 * xm2 * xm3 * xm4) * 0.041666666666666664;
      var h1 = -(x * xm2 * xm3 * xm4) * 0.16666666666666666;
      var h2 = (x * xm1 * xm3 * xm4) * 0.25;
      var h3 = -(x * xm1 * xm2 * xm4) * 0.16666666666666666;
      var h4 = (x * xm1 * xm2 * xm3) * 0.041666666666666664;

      var s0 = buf[(wp - M0) & mask];
      var s1 = buf[(wp - M0 - 1) & mask];
      var s2 = buf[(wp - M0 - 2) & mask];
      var s3 = buf[(wp - M0 - 3) & mask];
      var s4 = buf[(wp - M0 - 4) & mask];

      var delayed = h0 * s0 + h1 * s1 + h2 * s2 + h3 * s3 + h4 * s4;

      // Stage 1 loop damping LPF
      lp1Y = (1 - b1) * delayed + b1 * lp1Y;

      // Stage 2 palm-mute extra damping LPF
      var damped;
      if (b2 > 1e-9) {
        lp2Y = (1 - b2) * lp1Y + b2 * lp2Y;
        damped = lp2Y;
      } else {
        lp2Y = lp1Y;
        damped = lp1Y;
      }

      // Stiffness dispersion allpass (a = -0.14 -> realistic sharp upper overtones)
      var apOut = dispA * damped + apX1 - dispA * apY1;
      apX1 = damped;
      apY1 = apOut;

      // Inject pluck burst
      var exc = 0;
      if (excBuf && excIdx < excLen) {
        exc = excBuf[excIdx++];
      }

      var stringSample = apOut * cachedLoopGain + exc;
      buf[wp] = stringSample;
      wp = (wp + 1) & mask;

      // Bridge humbucker pickup-position comb + dual-coil aperture averaging
      puBuf[puWp] = stringSample;
      var puNodeA = stringSample - 0.84 * puBuf[(puWp - cachedDPu) & combMask];
      var puNodeB = puBuf[(puWp - cachedDCoil) & combMask] - 0.84 * puBuf[(puWp - cachedDPu - cachedDCoil) & combMask];
      puWp = (puWp + 1) & combMask;

      return 0.5 * (puNodeA + puNodeB);
    }

    return {
      pluck: pluck,
      step: step
    };
  }

  function renderGuitarTake(sr, totalSamples, events, takeOpts) {
    var rng = createRng(takeOpts.seed);
    var detuneRatio = Math.pow(2, takeOpts.detuneCents / 1200);

    // Drop C tuning: C2 = 65.4064 Hz, G2 = 97.9989 Hz, C3 = 130.8128 Hz
    var baseRoots = [65.4064, 97.9989, 130.8128];
    var strings = [
      createWaveguideString(sr, {
        baseFreq: baseRoots[0],
        dispA: -0.14,
        openT60: 6.2,
        openFc: 5900,
        pickPos: takeOpts.pickPos,
        puPos: takeOpts.puPos
      }),
      createWaveguideString(sr, {
        baseFreq: baseRoots[1],
        dispA: -0.14,
        openT60: 5.1,
        openFc: 6350,
        pickPos: takeOpts.pickPos * 1.04,
        puPos: takeOpts.puPos * 1.03
      }),
      createWaveguideString(sr, {
        baseFreq: baseRoots[2],
        dispA: -0.14,
        openT60: 4.3,
        openFc: 6800,
        pickPos: takeOpts.pickPos * 1.08,
        puPos: takeOpts.puPos * 1.06
      })
    ];

    // Schedule per-string trigger events with independent human timing jitter (~5ms) & strum spread
    var triggers = [];
    for (var ei = 0; ei < events.length; ei++) {
      var ev = events[ei];
      var jitterSec = nextTriangular(rng) * takeOpts.jitterSec; // ~ +/-5ms
      var evTime = Math.max(0.004, ev.t + jitterSec);
      var strumStepSec = (ev.pm > 0.5 ? 0.0028 : 0.0046) * (0.85 + 0.30 * rng());
      var semisRatio = Math.pow(2, ev.semis / 12) * detuneRatio;

      // Palm-mute bridge thump trigger at event onset
      if (ev.pm > 0.45) {
        triggers.push({
          sample: Math.round(evTime * sr),
          type: 'thump',
          vel: ev.vel * ev.pm
        });
      }

      for (var si = 0; si < 3; si++) {
        // On tight palm-muted upstrokes, lightly emphasize low 2 strings
        var strOrder = ev.up ? (2 - si) : si;
        var sTime = evTime + strOrder * strumStepSec;
        var sVel = ev.vel * (0.94 + 0.12 * rng());
        if (ev.pm > 0.5 && si === 2) sVel *= 0.60;
        if (ev.up && si === 0) sVel *= 0.88;
        triggers.push({
          sample: Math.round(sTime * sr),
          type: 'string',
          stringIdx: si,
          freq: baseRoots[si] * semisRatio,
          vel: sVel,
          pm: ev.pm,
          up: !!ev.up
        });
      }
    }

    triggers.sort(function (a, b) { return a.sample - b.sample; });

    // --- Stage 1: Raw 3-String Sum + 108 Hz Bridge Palm-Thump + Pre-Amp Conditioning ---
    var preBuf = new Float64Array(totalSamples);
    var thumpPhase = 0;
    var thumpEnv = 0;
    var thumpFreq = takeOpts.thumpFreq || 108;
    var thumpDecay = Math.exp(-1 / (0.044 * sr));
    var thumpInc = TWO_PI * thumpFreq / sr;

    // Pre-conditioning chain: Bridge humbucker resonance (~2.15kHz) + 1st-order tightener HPF (~140Hz) + mid push (~960Hz)
    var puResPeak = createBiquad('peaking', takeOpts.puPeakHz || 2150, 2.05, 4.4, sr);
    var puIndLpf = createBiquad('lowpass', 5800, 0.72, 0, sr);
    var tightHpf = createOnePoleHpf(takeOpts.tightHpfHz || 140, sr);
    var midPush = createBiquad('peaking', 960, 1.15, 4.6, sr);
    var rawDc = createDcBlocker(25, sr);

    // Final sustained chord vibrato timing (updated every 8 samples -> smooth & super fast)
    var vibStartSample = Math.round(takeOpts.vibStartSec * sr);
    var vibRate = takeOpts.vibRate;
    var vibPhase0 = takeOpts.vibPhase0;
    var invSr = 1 / sr;
    var freqMod = 1.0;

    var trigPtr = 0;
    var nTrigs = triggers.length;

    for (var n = 0; n < totalSamples; n++) {
      while (trigPtr < nTrigs && triggers[trigPtr].sample <= n) {
        var tr = triggers[trigPtr++];
        if (tr.type === 'thump') {
          thumpEnv = Math.min(1.3, thumpEnv * 0.22 + tr.vel);
          thumpPhase = 0;
        } else {
          strings[tr.stringIdx].pluck(tr.freq, tr.vel, tr.pm, tr.up, rng);
        }
      }

      if (n >= vibStartSample && ((n - vibStartSample) & 7) === 0) {
        var vt = (n - vibStartSample) * invSr;
        var ramp = vt < 0.22 ? (vt / 0.22) : 1.0;
        ramp = ramp * ramp * (3 - 2 * ramp);
        // Expressive finger vibrato: slightly asymmetric upward pitch bend feel (~14 cents)
        var vibSine = Math.sin(TWO_PI * vibRate * vt + vibPhase0);
        var vibCents = ramp * (13.5 * vibSine + 3.0 * (0.5 + 0.5 * vibSine));
        freqMod = Math.pow(2, vibCents / 1200);
      }

      // Sum all 3 raw strings BEFORE nonlinear amplification for authentic power-chord IMD!
      var s0 = strings[0].step(freqMod);
      var s1 = strings[1].step(freqMod);
      var s2 = strings[2].step(freqMod);
      var rawSum = 1.12 * s0 + 0.88 * s1 + 0.72 * s2;

      // 108 Hz bridge palm-thump (damped pitch-dropped mechanical impact)
      var thumpSig = 0;
      if (thumpEnv > 1e-5) {
        thumpSig = Math.sin(thumpPhase) * thumpEnv * 0.28;
        thumpPhase += thumpInc * (1 + 0.22 * thumpEnv);
        thumpEnv *= thumpDecay;
      }

      var x = rawDc.process(rawSum + thumpSig);
      x = puResPeak.process(x);
      x = puIndLpf.process(x);
      x = tightHpf.process(x);
      x = midPush.process(x);
      preBuf[n] = x;
    }

    // --- Stage 2: 2x-Oversampled 3-Stage Asymmetric 1st-Order ADAA tanh Tube Amp ---
    var sr2 = sr * 2;
    var stage1 = createAdaaTanh(0.28);
    var stage2 = createAdaaTanh(-0.34);
    var stage3 = createAdaaTanh(0.08);

    // Authentic 1st-order interstage RC coupling HPFs + anti-fizz interstage LPFs (at 2x sample rate)
    var inter1Hpf = createOnePoleHpf(72, sr2);
    var inter1Lpf = createBiquad('lowpass', 5500, 0.7071, 0, sr2);
    var inter2Hpf = createOnePoleHpf(56, sr2);
    var inter2Lpf = createBiquad('lowpass', 5000, 0.7071, 0, sr2);

    // Dynamic power-supply sag envelope follower (at 2x rate)
    var sagEnv = 0;
    var sagAtk = 1 - Math.exp(-1 / (0.008 * sr2));
    var sagRel = 1 - Math.exp(-1 / (0.085 * sr2));

    // Decimation 4th-order Butterworth LPF (at 2x rate, cutoff 0.42 * sr)
    var decFc = sr * 0.42;
    var decLpf1 = createBiquad('lowpass', decFc, 0.5411961, 0, sr2);
    var decLpf2 = createBiquad('lowpass', decFc, 1.3065630, 0, sr2);

    // --- Stage 3: 4x12 Closed-Back Cabinet Model + Close-Mic Baffle Reflections ---
    var cabHpf = createBiquad('highpass', 78, 0.78, 0, sr);
    var cabBox = createBiquad('peaking', takeOpts.cabBoxHz, 1.9, 3.5, sr);
    var cabScoop = createBiquad('peaking', 450, 1.15, -3.8, sr);
    var cabCone = createBiquad('peaking', takeOpts.cabConeHz, 1.5, 4.5, sr);
    var cabFizzNotch = createBiquad('peaking', 3720, 3.2, -4.4, sr);
    var cabLpf1 = createBiquad('lowpass', 4650, 0.5411961, 0, sr);
    var cabLpf2 = createBiquad('lowpass', 4650, 1.3065630, 0, sr);

    // Close-mic baffle reflections (1.2 / 3.0 / 5.2 ms)
    var d1 = Math.max(1, Math.round(0.0012 * sr));
    var d2 = Math.max(2, Math.round(0.0030 * sr));
    var d3 = Math.max(3, Math.round(0.0052 * sr));
    var reflLen = d3 + 8;
    var reflBuf = new Float64Array(reflLen);
    var reflWp = 0;
    var reflLpf = createBiquad('lowpass', 3600, 0.7071, 0, sr);

    var out = new Float64Array(totalSamples);
    var g1 = takeOpts.ampDrive1 || 6.4;
    var g2 = takeOpts.ampDrive2 || 5.2;
    var g3 = takeOpts.ampDrive3 || 2.8;

    function processAmp2x(u) {
      // Preamp Stage 1 (asymmetric positive bias)
      var y1 = stage1.process(u, g1, 0);
      y1 = inter1Hpf.process(y1);
      y1 = inter1Lpf.process(y1);

      // Preamp Stage 2 (asymmetric negative bias)
      var y2 = stage2.process(y1, g2, 0);
      y2 = inter2Hpf.process(y2);
      y2 = inter2Lpf.process(y2);

      // Dynamic power-supply sag tracker
      var rect = Math.abs(y2);
      var coef = rect > sagEnv ? sagAtk : sagRel;
      sagEnv += coef * (rect - sagEnv);
      var sag = 1.0 / (1.0 + 0.58 * sagEnv);
      if (sag < 0.60) sag = 0.60;

      // Power Amp Stage 3 (sag modulates headroom & slight bias shift)
      var y3 = stage3.process(y2, g3 * (0.86 + 0.14 * sag), 0.09 * (1 - sag)) * sag;

      // Decimation 4th-order LPF
      return decLpf2.process(decLpf1.process(y3));
    }

    for (var i = 0; i < totalSamples; i++) {
      // 4-tap Lagrange half-sample upsampling (1x -> 2x)
      var xm1 = i > 0 ? preBuf[i - 1] : 0;
      var x0 = preBuf[i];
      var xp1 = i + 1 < totalSamples ? preBuf[i + 1] : 0;
      var xp2 = i + 2 < totalSamples ? preBuf[i + 2] : 0;
      var xMid = (-xm1 + 9 * x0 + 9 * xp1 - xp2) * 0.0625;

      var ampOut = processAmp2x(x0);
      processAmp2x(xMid);

      // 4x12 closed-back cabinet voice
      var c = cabHpf.process(ampOut);
      c = cabBox.process(c);
      c = cabScoop.process(c);
      c = cabCone.process(c);
      c = cabFizzNotch.process(c);
      c = cabLpf2.process(cabLpf1.process(c));

      // Close-mic baffle reflections (1.2 / 3.0 / 5.2 ms)
      reflBuf[reflWp] = c;
      var r1 = reflBuf[(reflWp - d1 + reflLen) % reflLen];
      var r2 = reflBuf[(reflWp - d2 + reflLen) % reflLen];
      var r3 = reflBuf[(reflWp - d3 + reflLen) % reflLen];
      reflWp = (reflWp + 1) % reflLen;

      var baffleRefl = reflLpf.process(
        takeOpts.reflG1 * r1 + takeOpts.reflG2 * r2 + takeOpts.reflG3 * r3
      );

      out[i] = c + baffleRefl;
    }

    return out;
  }

  function renderGuitarRiff(sr) {
    sr = (typeof sr === 'number' && sr > 0) ? sr : 48000;
    var durSec = 3.90;
    var totalSamples = Math.round(durSec * sr);

    // 130 BPM Drop C metal/industrial riff:
    // Contrasting tight palm-muted C5 chugs, snarling open C5/Db5/Eb5 power chords,
    // heavy Phrygian descent (Eb5 -> Db5 -> C5), and final sustained C5 with vibrato.
    var events = [
      // Bar 1: Open C5 snarl + tight 16th/8th palm-mute chugs + Db5/Eb5 snarls
      { t: 0.020, semis: 0, pm: 0.00, vel: 1.00, up: false }, // C5 open accent
      { t: 0.251, semis: 0, pm: 0.93, vel: 0.90, up: false }, // C5 chug
      { t: 0.366, semis: 0, pm: 0.96, vel: 0.78, up: true  }, // C5 tight chug
      { t: 0.482, semis: 0, pm: 0.91, vel: 0.94, up: false }, // C5 chug
      { t: 0.712, semis: 1, pm: 0.00, vel: 0.98, up: false }, // Db5 open snarl (Phrygian b2)
      { t: 0.943, semis: 0, pm: 0.93, vel: 0.90, up: false }, // C5 chug
      { t: 1.058, semis: 0, pm: 0.96, vel: 0.78, up: true  }, // C5 gallop chug
      { t: 1.174, semis: 0, pm: 0.91, vel: 0.90, up: false }, // C5 chug
      { t: 1.405, semis: 3, pm: 0.00, vel: 1.00, up: false }, // Eb5 open snarl
      { t: 1.635, semis: 1, pm: 0.00, vel: 0.94, up: false }, // Db5 open drop

      // Bar 2: Tight pickup chugs -> heavy Phrygian descent (Eb5 -> Db5 -> C5) -> sustained C5 vibrato
      { t: 1.866, semis: 0, pm: 0.93, vel: 0.92, up: false }, // C5 chug
      { t: 1.982, semis: 0, pm: 0.96, vel: 0.80, up: true  }, // C5 chug
      { t: 2.097, semis: 3, pm: 0.00, vel: 1.00, up: false }, // Eb5 descent
      { t: 2.328, semis: 1, pm: 0.00, vel: 0.96, up: false }, // Db5 descent
      { t: 2.558, semis: 0, pm: 0.90, vel: 0.90, up: false }, // C5 slam chug
      { t: 2.674, semis: 0, pm: 0.95, vel: 0.84, up: true  }, // C5 pickup chug
      { t: 2.789, semis: 0, pm: 0.00, vel: 1.00, up: false }  // C5 sustained power chord + vibrato
    ];

    // Independent stereo double-tracking (symmetric -3.8 / +3.8 cents, independent human jitter,
    // distinct pick positions, cab box resonances 112 vs 118 Hz, and cone presence 1.85 vs 2.05 kHz)
    var takeL = renderGuitarTake(sr, totalSamples, events, {
      seed: 0x13579BDF,
      detuneCents: -3.8,
      jitterSec: 0.0052,
      pickPos: 0.132,
      puPos: 0.091,
      thumpFreq: 106,
      puPeakHz: 2120,
      tightHpfHz: 138,
      ampDrive1: 6.4,
      ampDrive2: 5.2,
      ampDrive3: 2.8,
      cabBoxHz: 112,
      cabConeHz: 1850,
      reflG1: 0.155,
      reflG2: -0.105,
      reflG3: 0.070,
      vibStartSec: 2.97,
      vibRate: 5.35,
      vibPhase0: 0.15
    });

    var takeR = renderGuitarTake(sr, totalSamples, events, {
      seed: 0x2468ACE1,
      detuneCents: 3.8,
      jitterSec: 0.0052,
      pickPos: 0.168,
      puPos: 0.104,
      thumpFreq: 110,
      puPeakHz: 2190,
      tightHpfHz: 143,
      ampDrive1: 6.2,
      ampDrive2: 5.35,
      ampDrive3: 2.75,
      cabBoxHz: 118,
      cabConeHz: 2050,
      reflG1: 0.140,
      reflG2: -0.115,
      reflG3: 0.065,
      vibStartSec: 2.99,
      vibRate: 5.55,
      vibPhase0: 1.10
    });

    // 84% wide stereo blend (0.92 main / 0.08 cross -> 84% separation)
    // plus ultra-light tight studio tracking room early reflections (NO cavernous ambient reverb!)
    var L = new Float64Array(totalSamples);
    var R = new Float64Array(totalSamples);

    var roomTapsL = [
      { d: Math.round(0.0094 * sr), g: 0.036 },
      { d: Math.round(0.0173 * sr), g: -0.025 },
      { d: Math.round(0.0278 * sr), g: 0.017 },
      { d: Math.round(0.0371 * sr), g: -0.011 }
    ];
    var roomTapsR = [
      { d: Math.round(0.0112 * sr), g: 0.035 },
      { d: Math.round(0.0198 * sr), g: -0.024 },
      { d: Math.round(0.0305 * sr), g: 0.016 },
      { d: Math.round(0.0396 * sr), g: -0.010 }
    ];
    var roomLpfL = createBiquad('lowpass', 2750, 0.7071, 0, sr);
    var roomLpfR = createBiquad('lowpass', 2650, 0.7071, 0, sr);

    for (var i = 0; i < totalSamples; i++) {
      var dryL = 0.92 * takeL[i] + 0.08 * takeR[i];
      var dryR = 0.92 * takeR[i] + 0.08 * takeL[i];

      var erL = 0;
      for (var tl = 0; tl < roomTapsL.length; tl++) {
        var idxL = i - roomTapsL[tl].d;
        if (idxL >= 0) erL += (0.55 * takeR[idxL] + 0.45 * takeL[idxL]) * roomTapsL[tl].g;
      }
      var erR = 0;
      for (var tr = 0; tr < roomTapsR.length; tr++) {
        var idxR = i - roomTapsR[tr].d;
        if (idxR >= 0) erR += (0.55 * takeL[idxR] + 0.45 * takeR[idxR]) * roomTapsR[tr].g;
      }

      L[i] = dryL + roomLpfL.process(erL);
      R[i] = dryR + roomLpfR.process(erR);
    }

    return finalizeStereo(L, R, sr, {
      dcFc: 18,
      fadeInMs: 2.0,
      fadeOutMs: 75.0,
      targetPeak: 0.76,
      kneeT: 0.66,
      kneeC: 0.84
    });
  }

  // ============================================================================
  // 2. renderHeavyAnvil(sr) — 110mm Monolithic Cast-Steel Anvil (~3.20s)
  // ============================================================================

  function renderHeavyAnvil(sr) {
    sr = (typeof sr === 'number' && sr > 0) ? sr : 48000;
    var durSec = 3.20;
    var totalSamples = Math.round(durSec * sr);
    var rng = createRng(0xA17B11C5);
    var srImpulseScale = 48000 / sr;

    // Strike onset at 6ms so transient leads cleanly from pure zero silence
    var strikeOffset = Math.round(0.006 * sr);

    // --- 1. Hertzian Steel-on-Steel Impact Force Pulse F(t) ---
    // Hardened steel hammer on cast-steel anvil face: contact duration Tc ~ 0.16 ms
    var tcSamples = Math.max(6, Math.round(0.00016 * sr));
    var forceLen = Math.min(totalSamples, strikeOffset + Math.round(0.003 * sr));
    var hertzForce = new Float64Array(forceLen);

    for (var n = 0; n < tcSamples; n++) {
      var idx = strikeOffset + n;
      if (idx < forceLen) {
        var s = Math.sin(Math.PI * (n + 0.5) / tcSamples);
        hertzForce[idx] += Math.pow(s, 1.5) * srImpulseScale;
      }
    }
    // Tiny secondary micro-asperity bounce (~0.38 ms later) for organic blacksmith strike
    var bounceOffset = strikeOffset + Math.round(0.00038 * sr);
    var tcBounce = Math.max(4, Math.round(0.00010 * sr));
    for (var nb = 0; nb < tcBounce; nb++) {
      var idxb = bounceOffset + nb;
      if (idxb < forceLen) {
        var sb = Math.sin(Math.PI * (nb + 0.5) / tcBounce);
        hertzForce[idxb] += 0.16 * Math.pow(sb, 1.5) * srImpulseScale;
      }
    }

    // --- 2. Mindlin / Timoshenko Shear-Corrected Anvil Modes ---
    // 110mm monolithic free-supported cast-steel anvil (h = 0.110 m, L = 0.62 m -> h/L = 0.1774)
    // Mindlin/Timoshenko shear correction: f_n = f_EB / sqrt(1 + gamma * (k_n * h)^2)
    // with steel Poisson ratio nu=0.29, kappa=0.85 => gamma ~ 0.345.
    var hOverL = 0.110 / 0.620;
    var gammaShear = 0.345;
    var eta0 = 0.00045; // Low intrinsic loss of monolithic cast steel (long clear singing ring!)

    // Free-free beam eigenvalues lambda_n for longitudinal flexural modes
    var flexLambdas = [4.73004, 7.85320, 10.99557, 14.13717, 17.27876, 20.42035, 23.56194, 26.70354];
    var f1Target = 785.0; // Rich, singing monolithic 110mm anvil fundamental
    var k1h = flexLambdas[0] * hOverL;
    var corr1 = 1.0 / Math.sqrt(1 + gammaShear * k1h * k1h);

    var modeSpecs = [];

    // Primary Mindlin/Timoshenko longitudinal bending modes (with ±0.18% shimmer doublets)
    var flexAmps = [1.05, 0.90, 0.72, 0.50, 0.36, 0.25, 0.17, 0.10];
    for (var fi = 0; fi < flexLambdas.length; fi++) {
      var lam = flexLambdas[fi];
      var kh = lam * hOverL;
      var corr = 1.0 / Math.sqrt(1 + gammaShear * kh * kh);
      var ebRatio = (lam / flexLambdas[0]) * (lam / flexLambdas[0]);
      var freq = f1Target * ebRatio * (corr / corr1);
      // Low intrinsic cast-steel loss (eta0 = 0.00045) + subtle air radiation above 4 kHz
      // Yields long, clear, singing monolithic steel ring across 785-3100 Hz (T60 ~ 2-5s)
      var eta = eta0 * (0.86 + 0.14 * Math.pow(freq / 2200, 0.75)) + 0.00010 * Math.pow(freq / 4800, 2.0);
      modeSpecs.push({
        freq: freq,
        amp: flexAmps[fi],
        eta: eta,
        doubletSplit: 0.0018, // ±0.18% shimmer doublet
        pan: (fi % 2 === 0 ? -0.18 : 0.18)
      });
    }

    // Secondary 3D monolithic horn/heel cantilever & transverse Mindlin face modes
    // (authentic cast-steel anvil harmonic richness and iconic singing ring)
    var bodyModes = [
      { freq: 542.0,  amp: 0.44, eta: eta0 * 1.45, split: 0.0016, pan: -0.22 }, // Heel/waist sub-ring
      { freq: 1184.0, amp: 0.98, eta: eta0 * 0.94, split: 0.0018, pan:  0.20 }, // Prominent horn singing mode
      { freq: 1468.0, amp: 0.60, eta: eta0 * 1.00, split: 0.0019, pan: -0.24 }, // Transverse torsional mode
      { freq: 2445.0, amp: 0.80, eta: eta0 * 0.92, split: 0.0018, pan:  0.22 }, // Singing upper-face bell mode
      { freq: 3640.0, amp: 0.46, eta: eta0 * 1.15, split: 0.0018, pan: -0.20 }, // Horn harmonic
      { freq: 4960.0, amp: 0.30, eta: eta0 * 1.55, split: 0.0017, pan:  0.25 }, // Bright steel shimmer
      { freq: 6290.0, amp: 0.20, eta: eta0 * 2.10, split: 0.0018, pan: -0.18 }, // Upper face brilliance
      { freq: 7580.0, amp: 0.13, eta: eta0 * 2.80, split: 0.0016, pan:  0.16 }, // High steel overtone
      { freq: 9420.0, amp: 0.08, eta: eta0 * 3.80, split: 0.0015, pan: -0.14 }, // Crisp top shimmer
      { freq: 10920.0, amp: 0.055, eta: eta0 * 4.80, split: 0.0015, pan: 0.14 } // Airy steel sheen
    ];

    for (var bi = 0; bi < bodyModes.length; bi++) {
      var bm = bodyModes[bi];
      modeSpecs.push({
        freq: bm.freq,
        amp: bm.amp,
        eta: bm.eta,
        doubletSplit: bm.split,
        pan: bm.pan
      });
    }

    // Expand each mode into its ±0.18% shimmer doublet with Faust tanh(u/2) precision decay
    var modalL = new Float64Array(totalSamples);
    var modalR = new Float64Array(totalSamples);

    for (var mi = 0; mi < modeSpecs.length; mi++) {
      var spec = modeSpecs[mi];
      var signs = [-1, 1];
      for (var di = 0; di < 2; di++) {
        var fMode = spec.freq * (1 + signs[di] * spec.doubletSplit);
        if (fMode >= sr * 0.44) continue;

        // Faust precision decay: r = (1 - tanh(u/2)) / (1 + tanh(u/2)) = exp(-u)
        // where u = pi * f * eta / sr
        var etaVar = spec.eta * (di === 0 ? 0.96 : 1.04);
        var u = Math.PI * fMode * etaVar / sr;
        var th = mTanh(u * 0.5);
        var r = (1 - th) / (1 + th);

        var w = TWO_PI * fMode / sr;
        var cRot = r * mCos(w);
        var sRot = r * mSin(w);

        // Slight relative weight & spatial spread across doublet pair for natural 3D shimmer
        var pairAmp = spec.amp * (di === 0 ? 0.54 : 0.46);
        var pan = Math.max(-0.55, Math.min(0.55, spec.pan + signs[di] * 0.16));
        var gL = pairAmp * mCos((pan + 1) * Math.PI * 0.25);
        var gR = pairAmp * mSin((pan + 1) * Math.PI * 0.25);

        // Complex 2-pole modal resonator driven directly by Hertzian force pulse
        var re = 0;
        var im = 0;
        for (var k = strikeOffset; k < totalSamples; k++) {
          var nextRe = cRot * re - sRot * im;
          var nextIm = sRot * re + cRot * im;
          if (k < forceLen) {
            nextRe += hertzForce[k];
          }
          re = nextRe;
          im = nextIm;
          // Im(z) starts cleanly at 0 on impact sample (sine-phase physical velocity response)
          modalL[k] += im * gL;
          modalR[k] += im * gR;
        }
      }
    }

    // --- 3. Crisp Hertz / ADAA Steel-on-Steel Hammer Bite ---
    // Direct acoustic snap from the hardened steel hammer head + surface impact burst
    var biteBuf = new Float64Array(totalSamples);
    var biteAdaa = createAdaaTanh(0.06);
    var biteBp = createBiquad('bandpass', 4800, 0.9, 0, sr);
    var biteHp = createBiquad('highpass', 1800, 0.7071, 0, sr);

    // Brief hammer-head high-frequency steel ring (decays in ~20-35 ms)
    var hammerModes = [
      { f: 5820, amp: 0.30, t60: 0.036 },
      { f: 8640, amp: 0.25, t60: 0.024 },
      { f: 11850, amp: 0.16, t60: 0.017 }
    ];
    var hLen = Math.min(totalSamples, strikeOffset + Math.round(0.055 * sr));
    for (var hi = 0; hi < hammerModes.length; hi++) {
      var hm = hammerModes[hi];
      if (hm.f >= sr * 0.44) continue;
      var uh = 6.907755 / (hm.t60 * sr);
      var thh = mTanh(uh * 0.5);
      var rh = (1 - thh) / (1 + thh);
      var wh = TWO_PI * hm.f / sr;
      var ch = rh * mCos(wh);
      var sh = rh * mSin(wh);
      var hRe = 0;
      var hIm = 0;
      for (var hk = strikeOffset; hk < hLen; hk++) {
        var nRe = ch * hRe - sh * hIm;
        var nIm = sh * hRe + ch * hIm;
        if (hk < forceLen) nRe += hertzForce[hk];
        hRe = nRe;
        hIm = nIm;
        biteBuf[hk] += hIm * hm.amp;
      }
    }

    // Crisp Hertz transient click + short steel-scrape noise burst shaped through 1st-order ADAA tanh
    var biteNoiseLen = Math.min(totalSamples, strikeOffset + Math.round(0.008 * sr));
    for (var bk = strikeOffset; bk < biteNoiseLen; bk++) {
      var dt = (bk - strikeOffset) / sr;
      var env = mExp(-dt / 0.0013);
      var impulse = bk < forceLen ? hertzForce[bk] * 1.6 : 0;
      var click = biteBp.process(nextTriangular(rng) * env * 1.25) + impulse;
      biteBuf[bk] += click;
    }

    for (var bs = strikeOffset; bs < hLen; bs++) {
      var shaped = biteAdaa.process(biteHp.process(biteBuf[bs]), 3.0, 0);
      biteBuf[bs] = shaped * 0.72;
    }

    // --- 4. Brief Damped Wooden Stump Base Thud ---
    // Heavy oak stump supporting the anvil (~0.65 ms propagation delay through anvil waist)
    var stumpOffset = strikeOffset + Math.round(0.00065 * sr);
    var stumpLen = Math.min(totalSamples, stumpOffset + Math.round(0.24 * sr));
    var stumpBuf = new Float64Array(totalSamples);
    var stumpModes = [
      { f: 88,  amp: 0.78, t60: 0.135 },
      { f: 142, amp: 0.62, t60: 0.105 },
      { f: 228, amp: 0.42, t60: 0.078 },
      { f: 365, amp: 0.24, t60: 0.055 }
    ];
    for (var sti = 0; sti < stumpModes.length; sti++) {
      var sm = stumpModes[sti];
      var us = 6.907755 / (sm.t60 * sr);
      var ths = mTanh(us * 0.5);
      var rs = (1 - ths) / (1 + ths);
      var ws = TWO_PI * sm.f / sr;
      var cs = rs * mCos(ws);
      var ss = rs * mSin(ws);
      var sRe = 0;
      var sIm = 0;
      for (var sk = stumpOffset; sk < stumpLen; sk++) {
        var fIdx = sk - (stumpOffset - strikeOffset);
        var nSRe = cs * sRe - ss * sIm;
        var nSIm = ss * sRe + cs * sIm;
        if (fIdx >= strikeOffset && fIdx < forceLen) {
          nSRe += hertzForce[fIdx];
        }
        sRe = nSRe;
        sIm = nSIm;
        stumpBuf[sk] += sIm * sm.amp;
      }
    }

    var stumpLpf = createBiquad('lowpass', 620, 0.72, 0, sr);
    for (var sbi = stumpOffset; sbi < stumpLen; sbi++) {
      stumpBuf[sbi] = stumpLpf.process(stumpBuf[sbi]) * 0.24;
    }

    // --- 5. Combine + Close-Mic Workshop Reflections (Tight Q3 Space) ---
    // Balanced so the singing monolithic cast-steel ring projects clearly & powerfully
    // alongside the crisp ADAA hammer bite and grounded oak-stump base thud.
    var dryL = new Float64Array(totalSamples);
    var dryR = new Float64Array(totalSamples);
    var bodyHpfL = createBiquad('highpass', 36, 0.7071, 0, sr);
    var bodyHpfR = createBiquad('highpass', 36, 0.7071, 0, sr);

    var modalScale = 0.105; // Rich, commanding singing cast-steel ring alongside crisp hammer bite
    for (var i = 0; i < totalSamples; i++) {
      var mL = modalL[i] * modalScale;
      var mR = modalR[i] * modalScale;
      var bite = biteBuf[i];
      var stump = stumpBuf[i];

      // Gentle studio impact glue (C1 soft-knee) on initial hammer peak so singing body stays rich
      var rawL = bodyHpfL.process(mL + 0.42 * bite + 0.76 * stump);
      var rawR = bodyHpfR.process(mR + 0.38 * bite + 0.80 * stump);
      dryL[i] = softKneeLimit(rawL, 0.62, 0.96);
      dryR[i] = softKneeLimit(rawR, 0.62, 0.96);
    }

    // Tight workshop early reflections (3.4 - 22 ms, gentle HF air absorption, NO long reverb)
    var wsTapsL = [
      { d: Math.round(0.0034 * sr), g: 0.085 },
      { d: Math.round(0.0079 * sr), g: -0.058 },
      { d: Math.round(0.0138 * sr), g: 0.042 },
      { d: Math.round(0.0215 * sr), g: -0.028 }
    ];
    var wsTapsR = [
      { d: Math.round(0.0041 * sr), g: 0.082 },
      { d: Math.round(0.0091 * sr), g: -0.055 },
      { d: Math.round(0.0156 * sr), g: 0.040 },
      { d: Math.round(0.0234 * sr), g: -0.026 }
    ];
    var wsLpfL = createBiquad('lowpass', 5200, 0.7071, 0, sr);
    var wsLpfR = createBiquad('lowpass', 5000, 0.7071, 0, sr);

    var L = new Float64Array(totalSamples);
    var R = new Float64Array(totalSamples);

    for (var j = 0; j < totalSamples; j++) {
      var rL = 0;
      for (var a = 0; a < wsTapsL.length; a++) {
        var iL = j - wsTapsL[a].d;
        if (iL >= 0) rL += (0.65 * dryL[iL] + 0.35 * dryR[iL]) * wsTapsL[a].g;
      }
      var rR = 0;
      for (var b = 0; b < wsTapsR.length; b++) {
        var iR = j - wsTapsR[b].d;
        if (iR >= 0) rR += (0.65 * dryR[iR] + 0.35 * dryL[iR]) * wsTapsR[b].g;
      }
      L[j] = dryL[j] + wsLpfL.process(rL);
      R[j] = dryR[j] + wsLpfR.process(rR);
    }

    return finalizeStereo(L, R, sr, {
      dcFc: 16,
      fadeInMs: 0.0,
      fadeOutMs: 180.0,
      targetPeak: 0.80,
      kneeT: 0.70,
      kneeC: 0.88
    });
  }

  // --- Module Registration ---
  root.__AC_V6_MODULES__ = root.__AC_V6_MODULES__ || {};
  root.__AC_V6_MODULES__.q3 = {
    renderGuitarRiff: renderGuitarRiff,
    renderHeavyAnvil: renderHeavyAnvil,
    notes:
      'Q3（実在×誇張）専門モジュール。' +
      'renderGuitarRiff は Drop C（C2=65.41Hz）の3本独立導波管弦（4次Lagrange分数遅延＋ループLPF/剛性分散AP a=-0.14の厳密位相遅延補償＋再ピッキング0.10減衰＋ピック/ハムバッカーコム＋多軸パームミュート＆108Hzブリッジ打撃サンプ）を非線形前合算し、2xオーバーサンプリング3段非対称1次ADAA tanh真空管アンプ（電源サグ・段間HPF/LPF付）→ 4x12密閉キャビネット（3.72kHzフィズノッチ・4次4.65kHz LPF・近接反射）→ 独立ダブルトラック（±3.8c・5ms揺らぎ・112/118Hz箱鳴り差・84%パン＋極薄スタジオ感）の直列鎖で合成。' +
      'renderHeavyAnvil は110mm自由支持・単一鋳鋼アンビルをMindlin/Timoshenkoせん断補正モード・低内部損失(η0=0.00045)・Faust式tanh(u/2)高精度減衰・±0.18%ダブレットうなり・Hertz/ADAA鋼対鋼ハンマーバイト・短い木台サンプで合成し、両者ともC1連続ソフトニーリミッターで安全保護。'
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.__AC_V6_MODULES__.q3;
  }
})(typeof window !== 'undefined' ? window : globalThis);
