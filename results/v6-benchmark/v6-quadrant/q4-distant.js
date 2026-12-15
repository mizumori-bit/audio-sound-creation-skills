/**
 * Q4 Specialist Module — Distant Non-Real / Non-Everyday WITHOUT Exaggeration
 *
 * Scene: `distant_battle` (~5.8s)
 * Objective, non-participant perspective of a distant mech / artillery firefight
 * 400m–1100m away, partly occluded behind urban / industrial structures.
 *
 * Pure Q4 physical cues (per q4-distant-nonreal.md & ISO 9613-1 / Zahorik et al.):
 *  - Zero close-up hype: no sharp >2kHz cracks, no pitch-dropping cinema sub-booms,
 *    no heavy saturation or high-ratio compression.
 *  - Thin distant outdoor / urban-basin air bed via sample-rate-invariant 3-pole 1/f
 *    pink noise shaped by slow-drifting low-mid trapezoidal SVFs.
 *  - Irregular distant artillery / mech shell impacts (~420m, ~750m, ~1100m) coupling
 *    distance to cascaded ISO 9613-1 air-absorption LPF (650–1650 Hz), softened
 *    atmospheric onset (8–24 ms), subtle ground-coupled rumble (45–125 Hz), and
 *    low DRR into multi-tap terrain/building valley rolling echoes (90–640 ms)
 *    plus a dark damped 4x4 Hadamard FDN.
 *  - Distant muffled autocannon / energy-burst flank chatter (<1200 Hz) soaked into
 *    the valley echo network and dark FDN.
 *  - Restrained objective headroom (-8 to -12 dBFS) with C1-continuous soft-knee safety.
 *
 * Zero-dependency pure JS; browser `file://` and Node.js compatible.
 */
(function (root) {
  'use strict';

  var TWO_PI = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // Deterministic PRNG (Mulberry32)
  // ---------------------------------------------------------------------------
  function createRng(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randRange(rng, min, max) {
    return min + (max - min) * rng();
  }

  // ---------------------------------------------------------------------------
  // Sample-rate-invariant 3-pole 1/f pink noise generator
  // Pole frequencies derived from Kellet's 3-pole approximation (16.5, 265, 3950 Hz)
  // scaled analytically to any sample rate sr.
  // ---------------------------------------------------------------------------
  function createPinkNoise3Pole(sr, rng) {
    var p0 = Math.exp(-TWO_PI * 16.5 / sr);
    var p1 = Math.exp(-TWO_PI * 265.0 / sr);
    var p2 = Math.exp(-TWO_PI * 3950.0 / sr);
    // Gain scaling to match 44.1k reference weights across sample rates
    var g0 = (1 - p0) * 42.15;
    var g1 = (1 - p1) * 8.01;
    var g2 = (1 - p2) * 2.46;
    var b0 = 0;
    var b1 = 0;
    var b2 = 0;
    return function () {
      var w = rng() * 2 - 1;
      b0 = p0 * b0 + w * g0;
      b1 = p1 * b1 + w * g1;
      b2 = p2 * b2 + w * g2;
      return (b0 + b1 + b2 + w * 0.1848) * 0.18;
    };
  }

  // ---------------------------------------------------------------------------
  // Cytomic / Simper Linear Trapezoidal State Variable Filter (SVF)
  // Unconditionally stable under fast modulation & arbitrary sample rates.
  // ---------------------------------------------------------------------------
  function createSVF(sr, cutoff, q) {
    var svf = {
      sr: sr,
      ic1eq: 0,
      ic2eq: 0,
      g: 0,
      k: 1,
      a1: 0,
      a2: 0,
      a3: 0
    };
    setSVF(svf, cutoff, q);
    return svf;
  }

  function setSVF(svf, cutoff, q) {
    var nyqSafe = svf.sr * 0.42;
    var fc = cutoff < 10 ? 10 : (cutoff > nyqSafe ? nyqSafe : cutoff);
    var qSafe = q < 0.25 ? 0.25 : q;
    var g = Math.tan(Math.PI * fc / svf.sr);
    var k = 1.0 / qSafe;
    var a1 = 1.0 / (1.0 + g * (g + k));
    var a2 = g * a1;
    var a3 = g * a2;
    svf.g = g;
    svf.k = k;
    svf.a1 = a1;
    svf.a2 = a2;
    svf.a3 = a3;
  }

  function processSVFLow(svf, x) {
    var v3 = x - svf.ic2eq;
    var v1 = svf.a1 * svf.ic1eq + svf.a2 * v3;
    var v2 = svf.ic2eq + svf.a2 * svf.ic1eq + svf.a3 * v3;
    svf.ic1eq = 2 * v1 - svf.ic1eq;
    svf.ic2eq = 2 * v2 - svf.ic2eq;
    return v2;
  }

  function processSVFBand(svf, x) {
    var v3 = x - svf.ic2eq;
    var v1 = svf.a1 * svf.ic1eq + svf.a2 * v3;
    var v2 = svf.ic2eq + svf.a2 * svf.ic1eq + svf.a3 * v3;
    svf.ic1eq = 2 * v1 - svf.ic1eq;
    svf.ic2eq = 2 * v2 - svf.ic2eq;
    return v1;
  }

  function processSVFHigh(svf, x) {
    var v3 = x - svf.ic2eq;
    var v1 = svf.a1 * svf.ic1eq + svf.a2 * v3;
    var v2 = svf.ic2eq + svf.a2 * svf.ic1eq + svf.a3 * v3;
    svf.ic1eq = 2 * v1 - svf.ic1eq;
    svf.ic2eq = 2 * v2 - svf.ic2eq;
    return x - svf.k * v1 - v2;
  }

  // ---------------------------------------------------------------------------
  // One-pole Low-Pass filter (for air absorption / FDN damping)
  // ---------------------------------------------------------------------------
  function createOnePoleLP(sr, fc) {
    var a = Math.exp(-TWO_PI * Math.min(fc, sr * 0.42) / sr);
    return { a: a, b: 1 - a, z: 0 };
  }

  function processOnePoleLP(f, x) {
    f.z = f.b * x + f.a * f.z;
    return f.z;
  }

  // ---------------------------------------------------------------------------
  // One-pole DC / Infrasonic Blocker
  // ---------------------------------------------------------------------------
  function createDCBlocker(sr, fc) {
    var r = Math.exp(-TWO_PI * (fc || 18) / sr);
    return { r: r, x1: 0, y1: 0 };
  }

  function processDCBlocker(dc, x) {
    var y = x - dc.x1 + dc.r * dc.y1;
    dc.x1 = x;
    dc.y1 = y;
    return y;
  }

  // ---------------------------------------------------------------------------
  // Simple Schroeder Allpass Diffuser (for broad terrain reflection smearing)
  // ---------------------------------------------------------------------------
  function createAllpass(delaySamples, g) {
    var len = Math.max(4, Math.round(delaySamples));
    return {
      buf: new Float32Array(len),
      len: len,
      idx: 0,
      g: g
    };
  }

  function processAllpass(ap, x) {
    var d = ap.buf[ap.idx];
    var v = x + ap.g * d;
    ap.buf[ap.idx] = v;
    ap.idx++;
    if (ap.idx >= ap.len) ap.idx = 0;
    return d - ap.g * v;
  }

  // ---------------------------------------------------------------------------
  // C1-Continuous Soft-Knee Limiter (exact SKILL.md formula)
  //   y = sgn(x) * (t + (c - t) * tanh((|x| - t) / (c - t)))  for |x| > t
  // Slope is strictly 1 at |x| = t, asymptotic ceiling at c.
  // ---------------------------------------------------------------------------
  function softKneeC1(x, t, c) {
    var ax = x < 0 ? -x : x;
    if (ax <= t) return x;
    var span = c - t;
    var y = t + span * Math.tanh((ax - t) / span);
    return x < 0 ? -y : y;
  }

  // ---------------------------------------------------------------------------
  // Stereo equal-power panning + subtle distant ITD helper
  // ---------------------------------------------------------------------------
  function panGains(az) {
    var clamped = az < -1 ? -1 : (az > 1 ? 1 : az);
    var theta = (clamped + 1) * 0.25 * Math.PI;
    return {
      l: Math.cos(theta),
      r: Math.sin(theta)
    };
  }

  // ---------------------------------------------------------------------------
  // Distance-coupled ISO 9613-1 + urban occlusion acoustic mapping
  // distanceM: 400..1150 m, occlusion: 0..1 (partial urban/industrial blockage)
  // ---------------------------------------------------------------------------
  function computeDistancePhysics(distanceM, occlusion) {
    var occ = occlusion || 0;
    // Normalized distance factor across 400m..1100m
    var dNorm = Math.max(0, Math.min(1, (distanceM - 380) / 760));

    // ISO 9613-1 air absorption + structural diffraction LPF cutoff:
    // ~420m -> ~1450-1680 Hz; ~750m -> ~1020-1220 Hz; ~1100m -> ~660-850 Hz
    var baseFc = 1700 * Math.pow(400 / Math.max(350, distanceM), 0.68);
    var airFc = Math.max(640, Math.min(1700, baseFc * (1.0 - 0.16 * occ)));

    // Atmospheric dispersion & diffraction onset softening: 8..24 ms
    var attackMs = 8.5 + dNorm * 13.5 + occ * 2.2;
    if (attackMs > 24.0) attackMs = 24.0;

    // Low DRR: direct sound attenuates steeply with distance & occlusion,
    // while valley/building echo & FDN sends stay dominant.
    var directGain = (0.28 * Math.pow(420 / Math.max(380, distanceM), 0.90)) * (1.0 - 0.26 * occ);
    var valleySend = 0.66 * Math.pow(420 / Math.max(380, distanceM), 0.34);
    var fdnSend = 0.56 * Math.pow(420 / Math.max(380, distanceM), 0.28);

    // Subtle ground/structural low rumble (45–125 Hz)
    var groundGain = (0.19 + 0.12 * occ) * Math.pow(420 / Math.max(380, distanceM), 0.45);

    return {
      airFc: airFc,
      attackMs: attackMs,
      directGain: directGain,
      valleySend: valleySend,
      fdnSend: fdnSend,
      groundGain: groundGain
    };
  }

  // ---------------------------------------------------------------------------
  // Layer 1: Distant Artillery / Mech Shell Impact Synthesizer
  // Generates a mono distance-shaped distant blast (plus subtle ground-coupled
  // rumble), then injects into direct stereo bus (with ITD/ILD) and separate
  // terrain-echo / FDN send buses with low DRR.
  // ---------------------------------------------------------------------------
  function addDistantImpact(
    sr,
    directL,
    directR,
    valleyL,
    valleyR,
    fdnInL,
    fdnInR,
    evt,
    rng
  ) {
    var phys = computeDistancePhysics(evt.distanceM, evt.occlusion);
    var startSample = Math.round(evt.time * sr);
    var totalLen = directL.length;
    if (startSample >= totalLen) return;

    var caliber = evt.caliber || 1.0; // 0.7..1.25
    var level = evt.level || 1.0;
    var durSec = 0.75 + 0.35 * caliber + (evt.distanceM / 1100) * 0.28;
    var nSamples = Math.min(Math.round(durSec * sr), totalLen - startSample);
    if (nSamples <= 16) return;

    // 3rd-order ISO 9613-1 air absorption LPF (2nd-order SVF + 1-pole air rolloff)
    // Preserves authentic 200–1300 Hz distant blast body while steeply absorbing >2.5 kHz.
    var airLpf1 = createSVF(sr, phys.airFc, 0.70);
    var airLpf2 = createOnePoleLP(sr, phys.airFc * 1.15);
    var subHpf = createSVF(sr, 42, 0.707);

    // Subtle ground-coupled low rumble band (45–125 Hz), non-cinematic, no pitch drop
    var groundLpf = createSVF(sr, randRange(rng, 90, 120), 0.76);
    var groundHpf = createSVF(sr, randRange(rng, 45, 55), 0.72);

    // Subtle occluded mid-low structural body resonance (distant mech/industrial hit)
    // Kept damped & buried so it hints at massive machinery without close-up clang.
    var hasMechBody = !!evt.mechBody;
    var bodyBpf1 = hasMechBody ? createSVF(sr, randRange(rng, 210, 290), 2.3) : null;
    var bodyBpf2 = hasMechBody ? createSVF(sr, randRange(rng, 390, 540), 2.0) : null;

    var pink = createPinkNoise3Pole(sr, rng);
    var pinkGround = createPinkNoise3Pole(sr, rng);

    // Softened atmospheric onset & organic blast decay
    var attSamples = Math.max(1, Math.round((phys.attackMs * 0.001) * sr));
    var bodyDecayRate = 1.0 / ((0.11 + 0.06 * caliber + (evt.distanceM / 1100) * 0.045) * sr);
    var tailDecayRate = 1.0 / ((0.29 + 0.13 * caliber) * sr);

    // Ground rumble slightly slower swell (mass-law / seismic arrival spread)
    var gndAttSamples = Math.max(1, Math.round((0.024 + 0.018 * evt.occlusion) * sr));
    var gndDecayRate = 1.0 / ((0.32 + 0.15 * caliber) * sr);

    // Stereo positioning: direct path gets azimuth pan + subtle ITD (<= 0.45ms)
    var pan = panGains(evt.azimuth);
    var itdSamples = Math.round(evt.azimuth * 0.00042 * sr); // + -> right arrives earlier
    var delayL = itdSamples > 0 ? itdSamples : 0;
    var delayR = itdSamples < 0 ? -itdSamples : 0;

    // Valley send has slightly wider/offset azimuth so echoes spread off structures
    var valleyPan = panGains(evt.azimuth * 0.72);
    var fdnPan = panGains(evt.azimuth * 0.45);

    // Slight pre-onset structural tremor (8ms before air wave if heavily occluded)
    var gndOffset = Math.round((evt.occlusion > 0.35 ? -0.008 : 0.0) * sr);

    // Gentle air-absorption LPF for the reverb send (extra air path before reflecting)
    var sendLpf = createOnePoleLP(sr, Math.min(phys.airFc * 0.92, 1300));

    for (var i = 0; i < nSamples; i++) {
      // Smooth raised-cosine atmospheric attack (no abrupt step -> zero high click)
      var attEnv;
      if (i < attSamples) {
        var u = i / attSamples;
        attEnv = 0.5 - 0.5 * Math.cos(Math.PI * u);
      } else {
        attEnv = 1.0;
      }

      var tSincePeak = i > attSamples ? (i - attSamples) : 0;
      // Dual-slope natural blast envelope (initial overpressure + trailing turbulence)
      var blastEnv = attEnv * (
        0.72 * Math.exp(-tSincePeak * bodyDecayRate) +
        0.28 * Math.exp(-tSincePeak * tailDecayRate)
      );

      // Broadband pressure excitation (balanced pink + soft white turbulence)
      var pN = pink();
      var wN = (rng() * 2 - 1) * 0.48;
      var rawBlast = (pN * 1.18 + wN) * blastEnv;

      // Subtle distant industrial/mech hull thud (heavily damped, low-mid only)
      if (hasMechBody) {
        var bEnv = attEnv * Math.exp(-tSincePeak * bodyDecayRate * 1.55);
        var bExc = (pN * 0.85 + wN * 0.65) * bEnv;
        rawBlast += (processSVFBand(bodyBpf1, bExc) * 0.28 + processSVFBand(bodyBpf2, bExc) * 0.18);
      }

      // Apply 3rd-order ISO 9613-1 air absorption & infrasonic clean-up
      var airFiltered = processOnePoleLP(airLpf2, processSVFLow(airLpf1, rawBlast));
      airFiltered = processSVFHigh(subHpf, airFiltered) * level * caliber;

      // Ground-coupled rumble (45–125 Hz)
      var gIdx = i - gndOffset;
      var groundVal = 0;
      if (gIdx >= 0) {
        var gAtt = gIdx < gndAttSamples
          ? (0.5 - 0.5 * Math.cos(Math.PI * (gIdx / gndAttSamples)))
          : 1.0;
        var gDec = Math.exp(-Math.max(0, gIdx - gndAttSamples) * gndDecayRate);
        var gRaw = pinkGround() * gAtt * gDec * 1.65;
        groundVal = processSVFHigh(groundHpf, processSVFLow(groundLpf, gRaw)) * phys.groundGain * level * caliber;
      }

      // Direct arrival (low DRR) + subtle omni-weighted ground rumble
      var dirSig = airFiltered * phys.directGain;
      var idxL = startSample + i + delayL;
      var idxR = startSample + i + delayR;
      if (idxL >= 0 && idxL < totalLen) {
        directL[idxL] += dirSig * pan.l + groundVal * (0.58 + 0.22 * pan.l);
      }
      if (idxR >= 0 && idxR < totalLen) {
        directR[idxR] += dirSig * pan.r + groundVal * (0.58 + 0.22 * pan.r);
      }

      // Valley multi-tap & FDN sends (dominated by distant reflections)
      var sendIdx = startSample + i;
      if (sendIdx >= 0 && sendIdx < totalLen) {
        var dampedSend = processOnePoleLP(sendLpf, airFiltered);
        valleyL[sendIdx] += dampedSend * phys.valleySend * valleyPan.l;
        valleyR[sendIdx] += dampedSend * phys.valleySend * valleyPan.r;
        fdnInL[sendIdx] += (dampedSend * phys.fdnSend + groundVal * 0.24) * fdnPan.l;
        fdnInR[sendIdx] += (dampedSend * phys.fdnSend + groundVal * 0.24) * fdnPan.r;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 2: Distant Muffled Autocannon / Mech Energy-Burst Flank Chatter
  // Heavily low-passed (<1250 Hz), softened distant pulses, deeply soaked into
  // valley echoes and dark FDN so it reads as half a kilometer away on the flank.
  // ---------------------------------------------------------------------------
  function addDistantBurstChatter(
    sr,
    directL,
    directR,
    valleyL,
    valleyR,
    fdnInL,
    fdnInR,
    burst,
    rng
  ) {
    var totalLen = directL.length;
    var phys = computeDistancePhysics(burst.distanceM, burst.occlusion || 0.3);
    // Strict muffled ceiling (< 1280 Hz) for distant flank chatter
    var chatterFc = Math.min(burst.maxFc || 1180, phys.airFc, 1260);

    // 3rd-order muffled LPF + 150 Hz HPF so flank chatter articulates cleanly
    var lpf1 = createSVF(sr, chatterFc, 0.72);
    var lpf2 = createOnePoleLP(sr, chatterFc * 1.08);
    var hpf = createSVF(sr, 155, 0.707);

    // Optional subtle non-everyday mech energy-pulse muted harmonic core (340–760 Hz)
    var isEnergy = burst.mode === 'energy';
    var resBpf = isEnergy ? createSVF(sr, burst.resHz || 440, 3.0) : null;
    var resBpf2 = isEnergy ? createSVF(sr, (burst.resHz || 440) * 1.54, 2.5) : null;

    var pink = createPinkNoise3Pole(sr, rng);
    var pan = panGains(burst.azimuth);
    var valleyPan = panGains(burst.azimuth * 0.80);
    var fdnPan = panGains(burst.azimuth * 0.50);

    var itdSamples = Math.round(burst.azimuth * 0.00040 * sr);
    var delayL = itdSamples > 0 ? itdSamples : 0;
    var delayR = itdSamples < 0 ? -itdSamples : 0;

    // Schedule irregular pulse start offsets inside the burst
    var pulseStarts = [];
    var tCursor = burst.time;
    for (var p = 0; p < burst.count; p++) {
      pulseStarts.push(Math.round(tCursor * sr));
      tCursor += burst.intervalSec + randRange(rng, -0.007, 0.008);
    }

    var startSample = pulseStarts[0];
    var endSample = Math.min(totalLen, pulseStarts[pulseStarts.length - 1] + Math.round(0.28 * sr));
    if (startSample >= totalLen || endSample <= startSample) return;

    var attSamples = Math.max(1, Math.round(randRange(rng, 0.008, 0.013) * sr));
    var decayRate = 1.0 / (randRange(rng, 0.036, 0.054) * sr);

    // Pre-assign subtle per-pulse gain jitter for realistic atmospheric scintillation
    var pulseGains = [];
    for (var pg = 0; pg < pulseStarts.length; pg++) {
      pulseGains.push(randRange(rng, 0.76, 1.14));
    }

    var sendLpf = createOnePoleLP(sr, chatterFc * 0.90);
    // Low DRR for distant flank chatter, clearly audible in the distant stereo field
    var dirScale = phys.directGain * 0.62 * burst.level;
    var valScale = phys.valleySend * 1.15 * burst.level;
    var fdnScale = phys.fdnSend * 0.96 * burst.level;

    var phase = rng() * TWO_PI;
    var carrierInc = TWO_PI * (burst.resHz || 440) / sr;

    for (var s = startSample; s < endSample; s++) {
      var envSum = 0;
      for (var k = 0; k < pulseStarts.length; k++) {
        var dt = s - pulseStarts[k];
        if (dt >= 0 && dt < sr * 0.25) {
          var a = dt < attSamples ? (0.5 - 0.5 * Math.cos(Math.PI * (dt / attSamples))) : 1.0;
          var d = Math.exp(-Math.max(0, dt - attSamples) * decayRate);
          envSum += a * d * pulseGains[k];
        }
      }

      var raw = (pink() * 1.35 + (rng() * 2 - 1) * 0.45) * envSum;

      if (isEnergy) {
        // Very subtle muffled distant beam/rail pulse tone, strictly buried & air-absorbed
        phase += carrierInc;
        if (phase > TWO_PI) phase -= TWO_PI;
        var softTone = Math.sin(phase) * 0.20 * envSum;
        raw += processSVFBand(resBpf, raw * 0.85 + softTone) * 0.55
             + processSVFBand(resBpf2, raw * 0.45) * 0.24;
      }

      var sig = processOnePoleLP(lpf2, processSVFLow(lpf1, raw));
      sig = processSVFHigh(hpf, sig);

      var iL = s + delayL;
      var iR = s + delayR;
      if (iL >= 0 && iL < totalLen) directL[iL] += sig * dirScale * pan.l;
      if (iR >= 0 && iR < totalLen) directR[iR] += sig * dirScale * pan.r;

      var dSend = processOnePoleLP(sendLpf, sig);
      valleyL[s] += dSend * valScale * valleyPan.l;
      valleyR[s] += dSend * valScale * valleyPan.r;
      fdnInL[s] += dSend * fdnScale * fdnPan.l;
      fdnInR[s] += dSend * fdnScale * fdnPan.r;
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 3: Multi-Tap Terrain / Building Valley Rolling Echoes (90–640 ms)
  // Each tap simulates reflection off distant ridges / industrial facades with
  // progressive air-absorption darkening, stereo spread, and allpass smearing.
  // ---------------------------------------------------------------------------
  function processValleyEchoes(sr, inL, inR, outL, outR, fdnInL, fdnInR, variant) {
    var totalLen = inL.length;

    // 9 incommensurate reflection taps across 94..638 ms
    var tapSpecs = variant % 2 === 0
      ? [
          { ms: 94,  gain: 0.42, fc: 1220, pan: -0.45, src: 0 },
          { ms: 141, gain: 0.38, fc: 1080, pan:  0.52, src: 1 },
          { ms: 197, gain: 0.34, fc: 940,  pan: -0.68, src: 1 },
          { ms: 258, gain: 0.30, fc: 820,  pan:  0.34, src: 0 },
          { ms: 326, gain: 0.26, fc: 710,  pan: -0.25, src: 0 },
          { ms: 403, gain: 0.22, fc: 620,  pan:  0.66, src: 1 },
          { ms: 486, gain: 0.18, fc: 540,  pan: -0.56, src: 1 },
          { ms: 563, gain: 0.14, fc: 470,  pan:  0.22, src: 0 },
          { ms: 634, gain: 0.11, fc: 410,  pan: -0.18, src: 1 }
        ]
      : [
          { ms: 98,  gain: 0.41, fc: 1180, pan:  0.48, src: 1 },
          { ms: 149, gain: 0.37, fc: 1040, pan: -0.54, src: 0 },
          { ms: 206, gain: 0.33, fc: 910,  pan:  0.64, src: 0 },
          { ms: 271, gain: 0.29, fc: 790,  pan: -0.30, src: 1 },
          { ms: 344, gain: 0.25, fc: 690,  pan:  0.28, src: 1 },
          { ms: 419, gain: 0.21, fc: 600,  pan: -0.62, src: 0 },
          { ms: 497, gain: 0.17, fc: 520,  pan:  0.50, src: 0 },
          { ms: 576, gain: 0.13, fc: 450,  pan: -0.20, src: 1 },
          { ms: 638, gain: 0.10, fc: 395,  pan:  0.16, src: 0 }
        ];

    var taps = [];
    for (var t = 0; t < tapSpecs.length; t++) {
      var sp = tapSpecs[t];
      var pg = panGains(sp.pan);
      taps.push({
        delay: Math.round(sp.ms * 0.001 * sr),
        gain: sp.gain,
        lp: createOnePoleLP(sr, sp.fc),
        panL: pg.l,
        panR: pg.r,
        src: sp.src
      });
    }

    // Two gentle stereo allpass diffusers (13ms–24ms) to turn discrete taps
    // into continuous rolling valley thunder rather than slapback echoes.
    var apL1 = createAllpass(0.0137 * sr, 0.56);
    var apL2 = createAllpass(0.0223 * sr, 0.50);
    var apR1 = createAllpass(0.0151 * sr, 0.56);
    var apR2 = createAllpass(0.0241 * sr, 0.50);

    for (var i = 0; i < totalLen; i++) {
      var sumL = 0;
      var sumR = 0;
      for (var k = 0; k < taps.length; k++) {
        var tap = taps[k];
        var srcIdx = i - tap.delay;
        var sIn = 0;
        if (srcIdx >= 0) {
          // Cross-blend slightly so reflections smear across terrain
          sIn = tap.src === 0
            ? (inL[srcIdx] * 0.78 + inR[srcIdx] * 0.22)
            : (inR[srcIdx] * 0.78 + inL[srcIdx] * 0.22);
        }
        var dmp = processOnePoleLP(tap.lp, sIn) * tap.gain;
        sumL += dmp * tap.panL;
        sumR += dmp * tap.panR;
      }

      var diffL = processAllpass(apL2, processAllpass(apL1, sumL));
      var diffR = processAllpass(apR2, processAllpass(apR1, sumR));

      outL[i] += diffL;
      outR[i] += diffR;

      // Feed a portion of the valley rolling echoes into the dark Hadamard FDN
      // for cohesive distant exterior tail decay.
      fdnInL[i] += diffL * 0.40;
      fdnInR[i] += diffR * 0.40;
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 4: Dark Damped 4x4 Hadamard FDN (Jot / Schlecht architecture)
  // Mutually incommensurate delay lengths, exact RT60 per-line gains,
  // dark low-pass damping (~660 Hz) & infrasonic HPF (~34 Hz) in every loop.
  // ---------------------------------------------------------------------------
  function processDarkHadamardFDN(sr, inL, inR, outL, outR) {
    var totalLen = inL.length;

    // Incommensurate outdoor-valley tail delay lengths (ms)
    var delayMs = [47.3, 61.9, 79.1, 97.7];
    var rt60 = 1.60; // rolling distant valley low-mid decay (~1.6s)

    var lines = [];
    for (var ch = 0; ch < 4; ch++) {
      var baseDelay = delayMs[ch] * 0.001 * sr;
      var maxLen = Math.ceil(baseDelay) + Math.ceil(0.002 * sr) + 8;
      // Jot gain formula: g_i = 10^(-3 * tau_i / RT60)
      var tauSec = delayMs[ch] * 0.001;
      var fbGain = Math.pow(10, -3.0 * tauSec / rt60);
      lines.push({
        buf: new Float32Array(maxLen),
        len: maxLen,
        wIdx: 0,
        baseDelay: baseDelay,
        fbGain: fbGain,
        // Dark frequency-dependent air/ground damping
        lp: createOnePoleLP(sr, 700 - ch * 32),
        dc: createDCBlocker(sr, 34),
        // Subtle slow modulation on lines to prevent metallic comb ringing
        modDepth: (ch % 2 === 0 ? 0.00032 : 0.00024) * sr,
        modPhase: ch * 1.57,
        modInc: TWO_PI * (0.23 + ch * 0.09) / sr
      });
    }

    // Input diffusion pre-allpasses for smooth FDN onset
    var preL = createAllpass(0.0113 * sr, 0.52);
    var preR = createAllpass(0.0127 * sr, 0.52);

    // Output gentle low-pass polish so FDN never adds high-frequency hiss
    var outLpL = createOnePoleLP(sr, 1080);
    var outLpR = createOnePoleLP(sr, 1080);

    var d = [0, 0, 0, 0];

    for (var i = 0; i < totalLen; i++) {
      var xL = processAllpass(preL, inL[i]);
      var xR = processAllpass(preR, inR[i]);

      // Read modulated fractional delay from each of the 4 lines
      for (var c = 0; c < 4; c++) {
        var ln = lines[c];
        ln.modPhase += ln.modInc;
        if (ln.modPhase > TWO_PI) ln.modPhase -= TWO_PI;
        var curDelay = ln.baseDelay + Math.sin(ln.modPhase) * ln.modDepth;
        var rPos = ln.wIdx - curDelay;
        while (rPos < 0) rPos += ln.len;
        var r0 = rPos | 0;
        var r1 = r0 + 1;
        if (r1 >= ln.len) r1 = 0;
        var frac = rPos - r0;
        var sample = ln.buf[r0] + frac * (ln.buf[r1] - ln.buf[r0]);
        // Apply per-line dark low-pass damping + DC block + Jot RT60 gain
        sample = processDCBlocker(ln.dc, processOnePoleLP(ln.lp, sample)) * ln.fbGain;
        d[c] = sample;
      }

      // Normalized 4x4 Hadamard orthogonal mixing matrix (0.5 factor preserves energy)
      var h0 = 0.5 * (d[0] + d[1] + d[2] + d[3]);
      var h1 = 0.5 * (d[0] - d[1] + d[2] - d[3]);
      var h2 = 0.5 * (d[0] + d[1] - d[2] - d[3]);
      var h3 = 0.5 * (d[0] - d[1] - d[2] + d[3]);

      // Inject stereo inputs asymmetrically across the 4 FDN channels
      var inj0 = h0 + xL * 0.55 + xR * 0.15;
      var inj1 = h1 + xR * 0.55 + xL * 0.15;
      var inj2 = h2 + xL * 0.45 - xR * 0.20;
      var inj3 = h3 + xR * 0.45 - xL * 0.20;

      lines[0].buf[lines[0].wIdx] = inj0;
      lines[1].buf[lines[1].wIdx] = inj1;
      lines[2].buf[lines[2].wIdx] = inj2;
      lines[3].buf[lines[3].wIdx] = inj3;

      for (var w = 0; w < 4; w++) {
        lines[w].wIdx++;
        if (lines[w].wIdx >= lines[w].len) lines[w].wIdx = 0;
      }

      // Decorrelated wide stereo output taps
      var wetL = processOnePoleLP(outLpL, (d[0] + d[2] - 0.35 * d[1]) * 0.46);
      var wetR = processOnePoleLP(outLpR, (d[1] + d[3] - 0.35 * d[2]) * 0.46);

      outL[i] += wetL;
      outR[i] += wetR;
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 5: Thin Distant Outdoor / Battlefield Air Bed
  // Quiet 3-pole 1/f pink noise shaped by slow-drifting low-mid trapezoidal SVFs.
  // Calibrated directly in output dBFS (~-41 dBFS RMS) for steady outdoor hush.
  // ---------------------------------------------------------------------------
  function addDistantAirBed(sr, outL, outR, rng) {
    var totalLen = outL.length;
    var pinkL = createPinkNoise3Pole(sr, rng);
    var pinkR = createPinkNoise3Pole(sr, rng);
    var pinkHaze = createPinkNoise3Pole(sr, rng);

    var svfL = createSVF(sr, 330, 0.66);
    var svfR = createSVF(sr, 345, 0.66);
    var hpfL = createSVF(sr, 40, 0.707);
    var hpfR = createSVF(sr, 40, 0.707);

    // Subtle distant urban-basin atmospheric low haze (95–185 Hz)
    var hazeBpf = createSVF(sr, 138, 1.35);

    var lfoPhaseL = rng() * TWO_PI;
    var lfoPhaseR = rng() * TWO_PI;
    var lfoIncL = TWO_PI * 0.14 / sr;
    var lfoIncR = TWO_PI * 0.19 / sr;

    // Gentle objective floor (~-40 to -42 dBFS RMS)
    var bedGain = 0.028;
    var hazeGain = 0.011;

    for (var i = 0; i < totalLen; i++) {
      // Update slow-drifting low-mid SVF cutoff every 32 samples (smooth & lightweight)
      if ((i & 31) === 0) {
        var fcL = 315 + 85 * Math.sin(lfoPhaseL);
        var fcR = 325 + 85 * Math.sin(lfoPhaseR);
        setSVF(svfL, fcL, 0.65);
        setSVF(svfR, fcR, 0.65);
      }
      lfoPhaseL += lfoIncL;
      lfoPhaseR += lfoIncR;

      var nL = pinkL();
      var nR = pinkR();
      // Natural outdoor partial stereo correlation
      var corrL = nL * 0.84 + nR * 0.16;
      var corrR = nR * 0.84 + nL * 0.16;

      var airL = processSVFHigh(hpfL, processSVFLow(svfL, corrL)) * bedGain;
      var airR = processSVFHigh(hpfR, processSVFLow(svfR, corrR)) * bedGain;

      var haze = processSVFBand(hazeBpf, pinkHaze()) * hazeGain;
      outL[i] += airL + haze;
      outR[i] += airR + haze;
    }
  }

  // ---------------------------------------------------------------------------
  // Main Renderer: renderDistantBattle(sr, variant)
  // ---------------------------------------------------------------------------
  function renderDistantBattle(sr, variant) {
    var sampleRate = (typeof sr === 'number' && sr >= 8000 && sr <= 192000) ? sr : 48000;
    var v = (typeof variant === 'number' && isFinite(variant)) ? (variant | 0) : 0;
    var rng = createRng(0x4a7f2109 ^ Math.imul(v + 1, 0x9e3779b1));

    var durationSec = 5.8;
    var length = Math.round(durationSec * sampleRate);

    // Separate internal buses for strict low-DRR spatial architecture
    var directL = new Float32Array(length);
    var directR = new Float32Array(length);
    var valleySendL = new Float32Array(length);
    var valleySendR = new Float32Array(length);
    var fdnSendL = new Float32Array(length);
    var fdnSendR = new Float32Array(length);

    var L = new Float32Array(length);
    var R = new Float32Array(length);

    // 1. Irregular distant artillery / mech shell impacts & flank chatter scenarios
    var impacts;
    var bursts;

    if ((v & 1) === 0) {
      // Variant 0: Left-to-right urban basin exchange, main ~425m occluded impact mid-clip
      impacts = [
        { time: 0.32, distanceM: 760,  occlusion: 0.45, azimuth: -0.58, caliber: 0.96, level: 0.96, mechBody: false },
        { time: 1.92, distanceM: 425,  occlusion: 0.35, azimuth: -0.28, caliber: 1.12, level: 0.96, mechBody: true  },
        { time: 2.66, distanceM: 1090, occlusion: 0.65, azimuth:  0.50, caliber: 1.12, level: 1.00, mechBody: false },
        { time: 3.58, distanceM: 640,  occlusion: 0.50, azimuth:  0.24, caliber: 0.90, level: 0.90, mechBody: true  }
      ];
      bursts = [
        { time: 1.16, distanceM: 690, occlusion: 0.40, azimuth:  0.64, count: 5, intervalSec: 0.092, level: 0.92, maxFc: 1150, mode: 'autocannon' },
        { time: 3.08, distanceM: 880, occlusion: 0.55, azimuth: -0.68, count: 4, intervalSec: 0.108, level: 0.88, maxFc: 980,  mode: 'energy', resHz: 420 }
      ];
    } else {
      // Variant 1: Distant flank salvo opening, ~1080m horizon thud, ~440m right-mid impact, double-tap
      impacts = [
        { time: 0.94, distanceM: 1080, occlusion: 0.60, azimuth:  0.56, caliber: 1.10, level: 1.00, mechBody: false },
        { time: 1.66, distanceM: 440,  occlusion: 0.38, azimuth:  0.34, caliber: 1.10, level: 0.96, mechBody: true  },
        { time: 2.40, distanceM: 745,  occlusion: 0.48, azimuth: -0.50, caliber: 0.95, level: 0.92, mechBody: false },
        { time: 2.74, distanceM: 830,  occlusion: 0.58, azimuth: -0.34, caliber: 0.88, level: 0.86, mechBody: true  },
        { time: 3.74, distanceM: 1110, occlusion: 0.70, azimuth: -0.18, caliber: 1.05, level: 0.96, mechBody: false }
      ];
      bursts = [
        { time: 0.24, distanceM: 780, occlusion: 0.45, azimuth: -0.62, count: 6, intervalSec: 0.086, level: 0.90, maxFc: 1060, mode: 'autocannon' },
        { time: 3.24, distanceM: 650, occlusion: 0.38, azimuth:  0.68, count: 4, intervalSec: 0.102, level: 0.92, maxFc: 1140, mode: 'energy', resHz: 465 }
      ];
    }

    // Subtle deterministic timing micro-variation for higher variant indices (v >= 2)
    var jitterScale = v >= 2 ? 0.04 : 0.0;
    for (var m = 0; m < impacts.length; m++) {
      var imp = impacts[m];
      if (jitterScale > 0) {
        imp = {
          time: Math.max(0.18, imp.time + randRange(rng, -jitterScale, jitterScale)),
          distanceM: imp.distanceM + randRange(rng, -40, 40),
          occlusion: Math.max(0.15, Math.min(0.85, imp.occlusion + randRange(rng, -0.08, 0.08))),
          azimuth: Math.max(-0.8, Math.min(0.8, imp.azimuth + randRange(rng, -0.12, 0.12))),
          caliber: imp.caliber,
          level: imp.level,
          mechBody: imp.mechBody
        };
      }
      addDistantImpact(sampleRate, directL, directR, valleySendL, valleySendR, fdnSendL, fdnSendR, imp, rng);
    }

    for (var b = 0; b < bursts.length; b++) {
      var br = bursts[b];
      if (jitterScale > 0) {
        br = {
          time: Math.max(0.18, br.time + randRange(rng, -jitterScale, jitterScale)),
          distanceM: br.distanceM + randRange(rng, -50, 50),
          occlusion: br.occlusion,
          azimuth: Math.max(-0.8, Math.min(0.8, br.azimuth + randRange(rng, -0.10, 0.10))),
          count: br.count,
          intervalSec: br.intervalSec,
          level: br.level,
          maxFc: br.maxFc,
          mode: br.mode,
          resHz: br.resHz
        };
      }
      addDistantBurstChatter(sampleRate, directL, directR, valleySendL, valleySendR, fdnSendL, fdnSendR, br, rng);
    }

    // 2. Sum direct arrivals into output buffers
    for (var i = 0; i < length; i++) {
      L[i] = directL[i];
      R[i] = directR[i];
    }

    // 3. Process multi-tap terrain/building valley rolling echoes (94–638ms)
    processValleyEchoes(sampleRate, valleySendL, valleySendR, L, R, fdnSendL, fdnSendR, v);

    // 4. Process dark damped 4x4 Hadamard FDN for wide outdoor distant tail
    processDarkHadamardFDN(sampleRate, fdnSendL, fdnSendR, L, R);

    // 5. Gently calibrate combat bus into restrained Q4 objective headroom (~-9.9 dBFS peak)
    //    before adding the independently calibrated outdoor air bed.
    var rawCombatPeak = 0;
    for (var p = 0; p < length; p++) {
      var al = L[p] < 0 ? -L[p] : L[p];
      var ar = R[p] < 0 ? -R[p] : R[p];
      if (al > rawCombatPeak) rawCombatPeak = al;
      if (ar > rawCombatPeak) rawCombatPeak = ar;
    }

    var targetCombatPeak = 0.318; // ~-9.95 dBFS (cleanly inside -8 to -12 dBFS)
    var combatGain = rawCombatPeak > 1e-6 ? (targetCombatPeak / rawCombatPeak) : 1.0;
    for (var g = 0; g < length; g++) {
      L[g] *= combatGain;
      R[g] *= combatGain;
    }

    // 6. Add thin distant outdoor / battlefield air bed at steady quiet level
    addDistantAirBed(sampleRate, L, R, rng);

    // 7. Master DC block, clean raised-cosine boundary fades, and C1 soft-knee safety.
    var dcL = createDCBlocker(sampleRate, 18);
    var dcR = createDCBlocker(sampleRate, 18);

    // Gentle safety C1 soft-knee (threshold 0.35 ≈ -9.1 dBFS, ceiling 0.42 ≈ -7.5 dBFS)
    var kneeT = 0.35;
    var kneeC = 0.42;

    var fadeInLen = Math.round(0.065 * sampleRate);
    var fadeOutLen = Math.round(0.320 * sampleRate);
    var fadeOutStart = Math.max(fadeInLen, length - fadeOutLen);

    for (var n = 0; n < length; n++) {
      var sL = processDCBlocker(dcL, L[n]);
      var sR = processDCBlocker(dcR, R[n]);

      var env = 1.0;
      if (n < fadeInLen) {
        env = 0.5 - 0.5 * Math.cos(Math.PI * (n / fadeInLen));
      } else if (n >= fadeOutStart) {
        var uOut = (n - fadeOutStart) / Math.max(1, (length - 1 - fadeOutStart));
        env = 0.5 + 0.5 * Math.cos(Math.PI * uOut);
      }

      L[n] = softKneeC1(sL * env, kneeT, kneeC);
      R[n] = softKneeC1(sR * env, kneeT, kneeC);
    }

    // Guarantee exact zero endpoints
    if (length > 0) {
      L[0] = 0;
      R[0] = 0;
      L[length - 1] = 0;
      R[length - 1] = 0;
    }

    return {
      L: L,
      R: R,
      sampleRate: sampleRate
    };
  }

  root.__AC_V6_MODULES__ = root.__AC_V6_MODULES__ || {};
  root.__AC_V6_MODULES__.q4 = {
    renderDistantBattle: renderDistantBattle,
    notes: 'Q4（非実在・非誇張）遠景戦闘音（約5.8秒）。420m〜1110mの都市・産業構造物越しに聴こえる砲撃・遠方機構戦を、ISO 9613-1準拠の距離連動空気吸収LPF（650〜1650Hz）、軟化アタック（8〜24ms）、控えめな地中伝達低域揺れ（45〜125Hz）、低DRRの多タップ地形ロールエコー（94〜638ms）＋暗減衰4×4 Hadamard FDN、および薄い3極1/fピンクノイズ遠景エアで構成。誇張クラック・シネマサブ・強飽和を排し、-10 dBFS前後の客観ヘッドルームとC1連続ソフトニー保護で仕上げた。'
  };
})(typeof window !== 'undefined' ? window : globalThis);
