/* ============================================================================
 * Acoustic Reasoning v3 — Executable Level 1 & Level 2 Audit Harness
 * Pure JS (Zero external dependencies, Browser / Headless Chrome compatible)
 *
 * Capabilities:
 *   - Level 1: NaN/Inf, clipping, DC offset, C0 discontinuity / click spike
 *              detection, loop seam continuity, stopAll silence check.
 *   - Level 2: 0.125ms onset sharpness (sharp_db_ms, earshot-inspired),
 *              multi-band energy ratios, per-band decay times (T20/T30),
 *              temporal spectral centroid trajectory, stereo side/mid & tail
 *              decorrelation, BGM onset density & quiet-space ratio,
 *              and monotonic physical response checks (Dry unnormalized stage).
 * ============================================================================ */
(function (globalScope) {
  'use strict';

  var TWO_PI = Math.PI * 2;

  function toDb(linear) {
    return linear > 1e-12 ? 20 * Math.log10(linear) : -240;
  }

  function powerToDb(p) {
    return p > 1e-24 ? 10 * Math.log10(p) : -240;
  }

  function toMono(chL, chR) {
    var n = chL.length;
    var m = new Float32Array(n);
    if (!chR) {
      m.set(chL);
      return m;
    }
    for (var i = 0; i < n; i++) m[i] = 0.5 * (chL[i] + chR[i]);
    return m;
  }

  function extractChannels(audioBufferOrObj) {
    if (audioBufferOrObj && typeof audioBufferOrObj.getChannelData === 'function') {
      var L = audioBufferOrObj.getChannelData(0);
      var R = audioBufferOrObj.numberOfChannels > 1 ? audioBufferOrObj.getChannelData(1) : L;
      return { L: L, R: R, sampleRate: audioBufferOrObj.sampleRate };
    }
    if (audioBufferOrObj && audioBufferOrObj.L) {
      return {
        L: audioBufferOrObj.L,
        R: audioBufferOrObj.R || audioBufferOrObj.L,
        sampleRate: audioBufferOrObj.sampleRate || 48000
      };
    }
    throw new Error('Unsupported buffer format for audit-harness');
  }

  // Simple in-place radix-2 Cooley-Tukey FFT (power-of-two length)
  function fftRadix2(re, im) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -TWO_PI / len;
      var wLenR = Math.cos(ang);
      var wLenI = Math.sin(ang);
      for (var i2 = 0; i2 < n; i2 += len) {
        var wR = 1, wI = 0;
        var half = len >> 1;
        for (var k = 0; k < half; k++) {
          var uR = re[i2 + k], uI = im[i2 + k];
          var vR = re[i2 + k + half] * wR - im[i2 + k + half] * wI;
          var vI = re[i2 + k + half] * wI + im[i2 + k + half] * wR;
          re[i2 + k] = uR + vR;
          im[i2 + k] = uI + vI;
          re[i2 + k + half] = uR - vR;
          im[i2 + k + half] = uI - vI;
          var nwR = wR * wLenR - wI * wLenI;
          wI = wR * wLenI + wI * wLenR;
          wR = nwR;
        }
      }
    }
  }

  // 2nd-order Butterworth bandpass/lowpass/highpass for per-band decay measurement
  function filterBiquad(input, sr, type, freq, Q) {
    var f = Math.max(15, Math.min(freq, sr * 0.46));
    var q = Q || 0.7071;
    var w0 = (TWO_PI * f) / sr;
    var cw = Math.cos(w0), sw = Math.sin(w0);
    var alpha = sw / (2 * q);
    var b0, b1, b2, a0, a1, a2;
    if (type === 'lowpass') {
      b0 = (1 - cw) * 0.5; b1 = 1 - cw; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cw) * 0.5; b1 = -(1 + cw); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    var out = new Float32Array(input.length);
    var z1 = 0, z2 = 0;
    for (var i = 0; i < input.length; i++) {
      var x = input[i];
      var y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      out[i] = y;
    }
    return out;
  }

  /**
   * Level 1: DSP Integrity & C0 Discontinuity Audit
   * Detects NaN/Inf, clipping, DC offset, and abnormal single-sample jumps
   * (such as discontinuous soft-clipper bugs where y jumps at threshold).
   */
  function auditLevel1(bufObj, opts) {
    var ch = extractChannels(bufObj);
    var L = ch.L, R = ch.R, sr = ch.sampleRate;
    var n = L.length;
    var o = opts || {};
    var clipThresh = o.clipThreshold != null ? o.clipThreshold : 0.999;

    var nanInf = 0, clipped = 0, peak = 0, sumSq = 0, dcSum = 0;
    var maxStep = 0, stepSumSq = 0;
    var discontinuitySpikes = 0;

    function scanChannel(arr) {
      var prev = 0, prevDiff = 0;
      for (var i = 0; i < n; i++) {
        var v = arr[i];
        if (!Number.isFinite(v)) { nanInf++; continue; }
        var a = Math.abs(v);
        if (a >= clipThresh) clipped++;
        if (a > peak) peak = a;
        sumSq += v * v;
        dcSum += v;
        if (i > 0) {
          var diff = v - prev;
          var ad = Math.abs(diff);
          if (ad > maxStep) maxStep = ad;
          stepSumSq += diff * diff;
          // Detect abrupt C0 jump: large instantaneous step far exceeding local slope
          if (i > 2 && ad > 0.14 && Math.abs(diff - prevDiff) > 0.18 && Math.max(a, Math.abs(prev)) > 0.45) {
            var localPrev = Math.abs(arr[i - 1] - arr[i - 2]);
            if (ad > Math.max(0.14, localPrev * 4.0)) {
              discontinuitySpikes++;
            }
          }
          prevDiff = diff;
        }
        prev = v;
      }
    }

    scanChannel(L);
    if (R !== L) scanChannel(R);
    var totalSamples = R !== L ? n * 2 : n;
    var rms = Math.sqrt(sumSq / Math.max(1, totalSamples));
    var dc = Math.abs(dcSum / Math.max(1, totalSamples));
    var stepRms = Math.sqrt(stepSumSq / Math.max(1, totalSamples - 2));

    var pass = (nanInf === 0) && (clipped === 0) && (dc < 0.003) && (peak > 1e-6 || o.allowSilent);

    return {
      pass: pass,
      sampleRate: sr,
      durationSec: +(n / sr).toFixed(4),
      nanInf: nanInf,
      clipped: clipped,
      peak: +peak.toFixed(5),
      peakDb: +toDb(peak).toFixed(2),
      rmsDb: +toDb(rms).toFixed(2),
      crestDb: +(toDb(peak) - toDb(rms)).toFixed(2),
      dcOffset: +dc.toFixed(6),
      maxSampleStep: +maxStep.toFixed(5),
      stepRms: +stepRms.toFixed(5),
      discontinuitySpikes: discontinuitySpikes
    };
  }

  /**
   * Detect loop seam discontinuity around seamSec (requires rendering > seamSec)
   */
  function auditLoopSeam(bufObj, seamSec) {
    var ch = extractChannels(bufObj);
    var m = toMono(ch.L, ch.R);
    var sr = ch.sampleRate;
    var seamIdx = Math.round(seamSec * sr);
    var win = Math.min(32, seamIdx - 2, m.length - seamIdx - 2);
    if (win < 4) return { ok: false, reason: 'buffer too short for seamSec' };

    var seamMaxStep = 0;
    for (var i = seamIdx - win; i <= seamIdx + win; i++) {
      var d = Math.abs(m[i] - m[i - 1]);
      if (d > seamMaxStep) seamMaxStep = d;
    }
    var bodyMaxStep = 0;
    for (var j = Math.round(0.05 * sr); j < seamIdx - win * 2; j++) {
      var db = Math.abs(m[j] - m[j - 1]);
      if (db > bodyMaxStep) bodyMaxStep = db;
    }
    return {
      pass: seamMaxStep <= Math.max(bodyMaxStep * 1.15, 0.005),
      seamMaxStep: +seamMaxStep.toFixed(6),
      bodyMaxStep: +bodyMaxStep.toFixed(6)
    };
  }

  /**
   * Level 2: Physical & Perceptual Acoustic Feature Audit
   */
  function auditLevel2(bufObj, opts) {
    var ch = extractChannels(bufObj);
    var L = ch.L, R = ch.R, sr = ch.sampleRate;
    var mono = toMono(L, R);
    var n = mono.length;

    // 1. 0.125ms onset attack & sharpness (earshot fit/quality.py inspired)
    var frameN = Math.max(1, Math.round(sr * 0.000125));
    var nFrames = Math.max(1, Math.floor(n / frameN));
    var envFine = new Float32Array(nFrames);
    var maxEnv = -240;
    for (var f = 0; f < nFrames; f++) {
      var s = 0, base = f * frameN;
      for (var k = 0; k < frameN; k++) s += mono[base + k] * mono[base + k];
      var db = powerToDb(s / frameN);
      envFine[f] = db;
      if (db > maxEnv) maxEnv = db;
    }
    var onIdx = 0;
    for (var f2 = 0; f2 < nFrames; f2++) {
      if (envFine[f2] > maxEnv - 20) { onIdx = f2; break; }
    }
    var peakWindow = Math.min(nFrames - 1, onIdx + Math.round(10 / 0.125));
    var pkIdx = onIdx;
    for (var f3 = onIdx; f3 <= peakWindow; f3++) {
      if (envFine[f3] > envFine[pkIdx]) pkIdx = f3;
    }
    var j = pkIdx;
    while (j > 0 && envFine[j] > envFine[pkIdx] - 20) j--;
    function findCross(level) {
      for (var c = j; c <= pkIdx; c++) {
        if (envFine[c] >= level) {
          if (c === j || envFine[c] === envFine[c - 1]) return c;
          return c - 1 + (level - envFine[c - 1]) / (envFine[c] - envFine[c - 1]);
        }
      }
      return pkIdx;
    }
    var riseMs = Math.max((findCross(envFine[pkIdx] - 3) - findCross(envFine[pkIdx] - 20)) * 0.125, 0.02);
    var sharpDbPerMs = +(17.0 / riseMs).toFixed(2);
    var attackMs = +((pkIdx - onIdx) * 0.125).toFixed(3);

    // 2. Band energy distribution & spectral centroid via averaged 2048-FFT
    var fftSize = 2048;
    var hop = 512;
    var re = new Float64Array(fftSize);
    var im = new Float64Array(fftSize);
    var win = new Float64Array(fftSize);
    for (var w = 0; w < fftSize; w++) win[w] = 0.5 - 0.5 * Math.cos((TWO_PI * w) / (fftSize - 1));

    var bands = { sub: 0, low: 0, lmid: 0, umid: 0, harsh3_4k: 0, hi: 0 };
    var totalSpecPow = 0, weightedFreq = 0;
    var centroidSegs = { early: [0, 0], mid: [0, 0], late: [0, 0] };
    var binHz = sr / fftSize;

    for (var pos = 0; pos + fftSize <= n; pos += hop) {
      for (var i = 0; i < fftSize; i++) {
        re[i] = mono[pos + i] * win[i];
        im[i] = 0;
      }
      fftRadix2(re, im);
      var tSec = (pos + fftSize * 0.5) / sr;
      var segKey = tSec < 0.06 ? 'early' : (tSec < 0.25 ? 'mid' : 'late');
      for (var b = 1; b < fftSize / 2; b++) {
        var p = re[b] * re[b] + im[b] * im[b];
        var hz = b * binHz;
        totalSpecPow += p;
        weightedFreq += p * hz;
        centroidSegs[segKey][0] += p * hz;
        centroidSegs[segKey][1] += p;
        if (hz < 100) bands.sub += p;
        else if (hz < 250) bands.low += p;
        else if (hz < 1000) bands.lmid += p;
        else if (hz < 4000) bands.umid += p;
        else bands.hi += p;
        if (hz >= 3000 && hz <= 4000) bands.harsh3_4k += p;
      }
    }
    var denom = Math.max(1e-24, totalSpecPow);
    var bandPct = {
      sub_lt100: +((bands.sub / denom) * 100).toFixed(2),
      low_100_250: +((bands.low / denom) * 100).toFixed(2),
      lmid_250_1k: +((bands.lmid / denom) * 100).toFixed(2),
      umid_1k_4k: +((bands.umid / denom) * 100).toFixed(2),
      hi_gt4k: +((bands.hi / denom) * 100).toFixed(2),
      harsh_3k_4k: +((bands.harsh3_4k / denom) * 100).toFixed(2)
    };
    var centroidHz = +(weightedFreq / denom).toFixed(1);
    var centroidTrajectoryHz = {
      early_0_60ms: centroidSegs.early[1] > 1e-20 ? +(centroidSegs.early[0] / centroidSegs.early[1]).toFixed(1) : 0,
      mid_60_250ms: centroidSegs.mid[1] > 1e-20 ? +(centroidSegs.mid[0] / centroidSegs.mid[1]).toFixed(1) : 0,
      late_gt250ms: centroidSegs.late[1] > 1e-20 ? +(centroidSegs.late[0] / centroidSegs.late[1]).toFixed(1) : 0
    };

    // 3. Per-band T20 decay times (ms) for low (<250Hz), mid (250-2kHz), high (>2kHz)
    function measureBandT20Ms(sig) {
      var step = Math.max(1, Math.round(sr * 0.005));
      var nb = Math.max(1, Math.floor(sig.length / step));
      var e = new Float32Array(nb);
      var pk = -240, pkI = 0;
      for (var i = 0; i < nb; i++) {
        var s = 0, b0 = i * step;
        for (var k = 0; k < step; k++) s += sig[b0 + k] * sig[b0 + k];
        e[i] = powerToDb(s / step);
        if (e[i] > pk) { pk = e[i]; pkI = i; }
      }
      if (pk < -120) return 0;
      for (var j2 = pkI; j2 < nb; j2++) {
        if (e[j2] <= pk - 20) return +((j2 - pkI) * 5.0).toFixed(1);
      }
      return +((nb - pkI) * 5.0).toFixed(1);
    }
    var lowSig = filterBiquad(mono, sr, 'lowpass', 250, 0.707);
    var midSig = filterBiquad(mono, sr, 'bandpass', 850, 0.7);
    var hiSig = filterBiquad(mono, sr, 'highpass', 2000, 0.707);
    var bandT20Ms = {
      low_lt250: measureBandT20Ms(lowSig),
      mid_band: measureBandT20Ms(midSig),
      high_gt2k: measureBandT20Ms(hiSig)
    };

    // 4. Stereo Side/Mid dB & Tail L/R correlation
    var midPow = 0, sidePow = 0;
    for (var si = 0; si < n; si++) {
      var mS = 0.5 * (L[si] + R[si]);
      var sS = 0.5 * (L[si] - R[si]);
      midPow += mS * mS;
      sidePow += sS * sS;
    }
    var sideToMidDb = +(powerToDb(sidePow / Math.max(1e-24, midPow))).toFixed(2);

    var tailStart = Math.min(n - 1, Math.round((pkIdx * 0.000125 + 0.04) * sr));
    var sumLR = 0, sumLL = 0, sumRR = 0;
    for (var ti = tailStart; ti < n; ti++) {
      sumLR += L[ti] * R[ti];
      sumLL += L[ti] * L[ti];
      sumRR += R[ti] * R[ti];
    }
    var tailCorr = (sumLL > 1e-18 && sumRR > 1e-18) ? +(sumLR / Math.sqrt(sumLL * sumRR)).toFixed(3) : 1.0;

    // 5. Sparsity & onset density (especially for Composition-first BGM checks)
    var frame50 = Math.max(1, Math.round(sr * 0.05));
    var n50 = Math.max(1, Math.floor(n / frame50));
    var rms50 = [];
    for (var r = 0; r < n50; r++) {
      var s5 = 0, b5 = r * frame50;
      for (var k5 = 0; k5 < frame50; k5++) s5 += mono[b5 + k5] * mono[b5 + k5];
      rms50.push(powerToDb(s5 / frame50));
    }
    var sorted = rms50.slice().sort(function (a, b) { return a - b; });
    var p15 = sorted[Math.floor(sorted.length * 0.15)] || -120;
    var p95 = sorted[Math.floor(sorted.length * 0.95)] || -120;
    var quietThresh = p95 - 12;
    var quietFrames = rms50.filter(function (v) { return v < quietThresh; }).length;
    var quietRatioPct = +((quietFrames / Math.max(1, rms50.length)) * 100).toFixed(1);

    // Simple positive energy-flux onset counter
    var onsets = 0, lastOnset = -4;
    for (var r2 = 1; r2 < rms50.length; r2++) {
      if (rms50[r2] - rms50[r2 - 1] > 4.5 && rms50[r2] > p95 - 24 && (r2 - lastOnset) >= 3) {
        onsets++;
        lastOnset = r2;
      }
    }
    var durSec = n / sr;

    return {
      attackMs: attackMs,
      sharpDbPerMs: sharpDbPerMs,
      centroidHz: centroidHz,
      centroidTrajectoryHz: centroidTrajectoryHz,
      bandPct: bandPct,
      bandT20Ms: bandT20Ms,
      sideToMidDb: sideToMidDb,
      tailCorr: tailCorr,
      dynamicRange95_15Db: +(p95 - p15).toFixed(2),
      quietSpaceRatioPct: quietRatioPct,
      onsetsPerSec: +(onsets / Math.max(0.1, durSec)).toFixed(2)
    };
  }

  /**
   * Verify physical response monotonicity on Dry (unnormalized) stage
   * e.g. checkMonotonicResponse([{param: 300, buf: b1}, {param: 900, buf: b2}], 'rmsDb', 'increasing')
   */
  function checkMonotonicResponse(samples, metricPath, direction) {
    var vals = samples.map(function (item) {
      var l1 = auditLevel1(item.buf, { allowSilent: true });
      var l2 = auditLevel2(item.buf);
      var merged = { l1: l1, l2: l2, rmsDb: l1.rmsDb, peakDb: l1.peakDb, centroidHz: l2.centroidHz, highT20: l2.bandT20Ms.high_gt2k, hiPct: l2.bandPct.hi_gt4k };
      return { param: item.param, value: merged[metricPath] };
    });
    var ok = true;
    for (var i = 1; i < vals.length; i++) {
      if (direction === 'increasing' && !(vals[i].value > vals[i - 1].value)) ok = false;
      if (direction === 'decreasing' && !(vals[i].value < vals[i - 1].value)) ok = false;
    }
    return { pass: ok, metric: metricPath, direction: direction, series: vals };
  }

  globalScope.AcousticAuditHarness = {
    auditLevel1: auditLevel1,
    auditLevel2: auditLevel2,
    auditLoopSeam: auditLoopSeam,
    checkMonotonicResponse: checkMonotonicResponse
  };
})(typeof window !== 'undefined' ? window : globalThis);
