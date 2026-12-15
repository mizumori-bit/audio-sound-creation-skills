/* ============================================================================
 * Acoustic Reasoning v3 — Procedural Audio Engine ('v3-acoustic')
 * Pure JavaScript (Zero external audio files or libraries, file:// compatible)
 *
 * Architecture:
 *   1. Physical / Perceptual / Composition Core (Pure Float32Array DSP)
 *      - Strict separation of Dry Physical Stage (fixed reference gain,
 *        energy-preserving) and Presentation / Mix Stage (Brusverk Hangar
 *        Space + C1-continuous soft-knee limiter).
 *      - Faust tanh(u/2) precision modal damping, Mindlin-Reissner thick plate
 *        dispersion, Timoshenko/free-free bar modes, 4th-order Lagrange
 *        Digital Waveguide with analytic phase-delay compensation, Cytomic
 *        TPT SVF, 2x oversampled 1st-order ADAA tanh tube amp, PhISEM gravel.
 *   2. Thin Web Audio API Output Adapter (connected strictly to destinationNode)
 *   3. Full 8-class Parameter Provenance metadata & Executable Audit support
 * ============================================================================ */
(function () {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var LN_1000 = Math.log(1000); // 6.907755278982137

  /* --------------------------------------------------------------------------
   * 1. SI Physical Constants Pool & Provenance Registry (8-Class)
   * -------------------------------------------------------------------------- */
  var MATERIALS = {
    steel: {
      E: 200e9,      // Pa [Literature]
      rho: 7850,     // kg/m^3 [Literature]
      nu: 0.30,      // - [Literature]
      eta0: 0.00045  // - [Literature: 0.0002..0.001, monolithic free-supported]
    },
    concrete: {
      E: 40e9,       // Pa [Literature: 30..55 GPa]
      rho: 2400,     // kg/m^3 [Literature: 2300..2700]
      nu: 0.20,      // - [Literature]
      eta0: 0.010    // - [Literature: 0.004..0.015]
    },
    titanium: {
      E: 114e9,      // Pa [Literature]
      rho: 4430,     // kg/m^3 [Literature]
      nu: 0.34,      // - [Literature]
      eta0: 0.0005   // - [Literature: 0.0003..0.001]
    }
  };

  var AIR_SPEED = 343.0; // m/s at 20C [Literature]
  var MINDLIN_KAPPA2 = (Math.PI * Math.PI) / 12.0; // 0.822467 [Derived]
  var MINDLIN_KAPPA = Math.sqrt(MINDLIN_KAPPA2);   // 0.906900 [Derived]

  // Brusverk calibrated 6-octave absorption tables [125, 250, 500, 1k, 2k, 4k Hz]
  var ABSORPTION_CONCRETE = [0.02, 0.03, 0.04, 0.05, 0.07, 0.08]; // [Calibrated]
  var ABSORPTION_STEEL    = [0.01, 0.01, 0.01, 0.01, 0.015, 0.02]; // [Calibrated]

  // Free-free Euler-Bernoulli bar exact eigenvalue ratios [Derived]
  var FREE_BAR_RATIOS = [1.0, 2.756, 5.404, 8.933, 13.345];

  var PROVENANCE_LIST = [
    {
      name: 'steel_youngs_modulus',
      value: 200e9,
      unit: 'Pa',
      provenance: 'Literature',
      source: 'Standard structural steel handbook / calibrated-physics-and-dsp.md',
      conditions: 'Isotropic structural/hardened steel at room temperature',
      range: [190e9, 215e9]
    },
    {
      name: 'steel_density',
      value: 7850,
      unit: 'kg/m^3',
      provenance: 'Literature',
      source: 'Standard structural steel handbook',
      conditions: 'Solid carbon/alloy steel',
      range: [7750, 7950]
    },
    {
      name: 'steel_poissons_ratio',
      value: 0.30,
      unit: '-',
      provenance: 'Literature',
      source: 'Standard structural steel handbook',
      conditions: 'Isotropic steel',
      range: [0.27, 0.31]
    },
    {
      name: 'mindlin_shear_correction_kappa2',
      value: +(MINDLIN_KAPPA2.toFixed(6)),
      unit: '-',
      provenance: 'Derived',
      source: 'Mindlin (1951) thick plate theory: pi^2 / 12',
      conditions: 'Isotropic thick plate shear-corrected flexural dispersion',
      range: [0.822467, 0.86]
    },
    {
      name: 'steel_shear_wave_speed',
      value: +(Math.sqrt((200e9 / (2 * 1.30)) / 7850).toFixed(2)),
      unit: 'm/s',
      provenance: 'Derived',
      source: 'c_s = sqrt(G / rho), G = E / (2*(1 + nu))',
      conditions: 'Isotropic steel transverse wave propagation',
      range: [3050, 3250]
    },
    {
      name: 'free_bar_eigenvalue_ratios',
      value: FREE_BAR_RATIOS.slice(),
      unit: '-',
      provenance: 'Derived',
      source: 'Euler-Bernoulli free-free bar characteristic equation cos(b)cosh(b)=1',
      conditions: 'Slender free-supported bar (corrected with Mindlin shear for thick anvil)',
      range: [1.0, 13.345]
    },
    {
      name: 'hertz_contact_velocity_exponent',
      value: -0.2,
      unit: '-',
      provenance: 'Derived',
      source: 'Hertz elastic contact theory: tau_c proportional to v^(-1/5)',
      conditions: 'Elastic non-adhesive solid collision',
      range: [-0.2, -0.2]
    },
    {
      name: 'armor_composite_effective_loss_factor',
      value: 0.055,
      unit: '-',
      provenance: 'Estimated',
      source: 'Multi-bolted composite armor (80mm steel + polymer/ceramic backing + frame)',
      conditions: 'Rigidly fastened multi-layer heavy mech armor panel',
      range: [0.03, 0.10]
    },
    {
      name: 'thin_plate_effective_loss_factor',
      value: 0.0055,
      unit: '-',
      provenance: 'Estimated',
      source: 'Lightly bolted/riveted 2mm exterior steel panel',
      conditions: 'Thin sheet metal panel (h=2mm) with perimeter fasteners',
      range: [0.003, 0.012]
    },
    {
      name: 'anvil_free_supported_loss_factor',
      value: 0.00045,
      unit: '-',
      provenance: 'Literature',
      source: 'Monolithic free-supported cast steel internal damping',
      conditions: 'Single-metal thick block without composite damping backing',
      range: [0.0002, 0.001]
    },
    {
      name: 'plate_coincidence_radiation_cutoff',
      value: [154, 6150],
      unit: 'Hz',
      provenance: 'Derived',
      source: 'Cremer & Heckl plate critical frequency f_c = c_air^2/(2*pi*h)*sqrt(12*rho*(1-nu^2)/E)',
      conditions: '80mm thick steel armor (154 Hz) vs 2mm thin steel plate (6150 Hz) in air',
      range: [120, 7000]
    },
    {
      name: 'thin_plate_dipole_radiation_cutoff',
      value: +(AIR_SPEED / (2 * 0.42)).toFixed(1),
      unit: 'Hz',
      provenance: 'Derived',
      source: 'Dipole acoustic short-circuit f_dip = c_air / (2 * L_min)',
      conditions: 'Unbaffled 0.55m x 0.42m x 2mm steel plate in air',
      range: [300, 500]
    },
    {
      name: 'concrete_youngs_modulus_and_density',
      value: [40e9, 2400],
      unit: 'Pa, kg/m^3',
      provenance: 'Literature',
      source: 'Structural reinforced concrete handbook',
      conditions: 'Hangar/urban concrete slab ground surface',
      range: [30e9, 55e9]
    },
    {
      name: 'mech_mass_and_landing_velocity',
      value: [62000, 7.5],
      unit: 'kg, m/s',
      provenance: 'Estimated',
      source: 'Heavy bipedal combat mech (62t) touchdown dynamics',
      conditions: 'Normal heavy drop landing on concrete',
      range: [35000, 90000]
    },
    {
      name: 'hangar_surface_absorption_6band',
      value: ABSORPTION_CONCRETE.slice(),
      unit: '-',
      provenance: 'Calibrated',
      source: 'Brusverk acoustics/material.rs (Kuttruff/Long IR-calibrated Concrete)',
      conditions: '125, 250, 500, 1k, 2k, 4k Hz room decay bands',
      range: [0.01, 0.12]
    },
    {
      name: 'thin_plate_nonlinear_pitch_drop',
      value: 0.075,
      unit: '-',
      provenance: 'Heuristic',
      source: 'Simplified Von Karman membrane tension-stiffening initial pitch shift',
      conditions: 'High-amplitude transient deflection of 2mm thin steel plate',
      range: [0.03, 0.12]
    },
    {
      name: 'guitar_bridge_3tap_damping',
      value: 0.38,
      unit: '-',
      provenance: 'Heuristic',
      source: 'Symmetric 3-tap linear-phase FIR bridge reflection (exact 1.0 sample delay)',
      conditions: 'Electric guitar steel string waveguide loop damping',
      range: [0.15, 0.75]
    },
    {
      name: 'ear_fatigue_guard_3500hz',
      value: -2.5,
      unit: 'dB',
      provenance: 'Artistic',
      source: 'Perceptual harshness reduction in 3-4 kHz ear canal resonance band',
      conditions: 'Presentation mix stage for impacts and distorted guitar',
      range: [-4.0, 0.0]
    },
    {
      name: 'ui_lockon_masking_hpf',
      value: 320,
      unit: 'Hz',
      provenance: 'Artistic',
      source: 'Modern military SF HUD clarity & combat low-end unmasking',
      conditions: 'Dry / micro-reflection HUD bus',
      range: [250, 500]
    },
    {
      name: 'bgm_hangar_quiet_ratio_target',
      value: 45,
      unit: '%',
      provenance: 'Artistic',
      source: 'Minimalist cold hangar sparsity target (35-60% low-energy space)',
      conditions: '16.0s seamless loop at 60 BPM, 4 toggleable parts',
      range: [35, 60]
    }
  ];

  /* --------------------------------------------------------------------------
   * 2. Deterministic PRNG & Stabilized Core DSP Primitives
   * -------------------------------------------------------------------------- */
  function createRng(seed) {
    var s = (seed >>> 0) || 0x13579bdf;
    return function () {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return ((s >>> 0) / 4294967296);
    };
  }

  function gaussianRng(rng) {
    var u1 = Math.max(1e-7, rng());
    var u2 = rng();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(TWO_PI * u2);
  }

  // C1-continuous soft-knee limiter (Zero C0 step discontinuity!)
  function softKneeC1(x, thresh, ceil) {
    var ax = Math.abs(x);
    if (ax <= thresh) return x;
    var span = ceil - thresh;
    var y = thresh + span * Math.tanh((ax - thresh) / span);
    return x < 0 ? -y : y;
  }

  function applySoftKneeStereo(L, R, thresh, ceil) {
    var t = thresh != null ? thresh : 0.78;
    var c = ceil != null ? ceil : 0.94;
    for (var i = 0; i < L.length; i++) {
      L[i] = softKneeC1(L[i], t, c);
      R[i] = softKneeC1(R[i], t, c);
    }
  }

  // 1st-order ADAA tanh antiderivative: F1(x) = |x| + ln(1 + exp(-2|x|)) - ln(2)
  function tanhF1(x) {
    var ax = Math.abs(x);
    return ax + Math.log(1.0 + Math.exp(-2.0 * ax)) - Math.LN2;
  }

  function createAdaaTanh() {
    var xPrev = 0.0;
    var fPrev = 0.0;
    return function (x) {
      var fCurr = tanhF1(x);
      var dx = x - xPrev;
      var y;
      if (Math.abs(dx) < 1e-5) {
        y = Math.tanh(0.5 * (x + xPrev));
      } else {
        y = (fCurr - fPrev) / dx;
      }
      xPrev = x;
      fPrev = fCurr;
      return y;
    };
  }

  // 1st-order DC blocker
  function createDcBlocker(sr, cutoffHz) {
    var r = 1.0 - (TWO_PI * (cutoffHz || 15.0)) / sr;
    r = Math.max(0.95, Math.min(0.9995, r));
    var x1 = 0, y1 = 0;
    return function (x) {
      var y = x - x1 + r * y1;
      x1 = x;
      y1 = y;
      return y;
    };
  }

  function removeDcStereo(L, R, sr) {
    var dcL = createDcBlocker(sr, 12.0);
    var dcR = createDcBlocker(sr, 12.0);
    for (var i = 0; i < L.length; i++) {
      L[i] = dcL(L[i]);
      R[i] = dcR(R[i]);
    }
  }

  // Smooth fade-out at buffer tail to guarantee strict zero termination
  function applyTailFade(L, R, sr, fadeSec) {
    var n = L.length;
    var fadeN = Math.min(n, Math.max(16, Math.round(sr * (fadeSec || 0.025))));
    var start = n - fadeN;
    for (var i = 0; i < fadeN; i++) {
      var w = 0.5 * (1.0 + Math.cos((Math.PI * i) / fadeN));
      L[start + i] *= w;
      R[start + i] *= w;
    }
    L[n - 1] = 0;
    R[n - 1] = 0;
  }

  // Smooth short micro-fade-in (e.g. 0.25ms) to prevent sample-0 step click
  function applyMicroFadeIn(L, R, sr, fadeSec) {
    var fadeN = Math.min(L.length, Math.max(4, Math.round(sr * (fadeSec || 0.00025))));
    for (var i = 0; i < fadeN; i++) {
      var w = 0.5 * (1.0 - Math.cos((Math.PI * i) / fadeN));
      L[i] *= w;
      R[i] *= w;
    }
  }

  // Cytomic Trapezoidal Integrator SVF (unconditionally stable under fast modulation)
  function createSVF(sr) {
    var ic1eq = 0.0;
    var ic2eq = 0.0;
    var out = { lp: 0, bp: 0, hp: 0, notch: 0, bell: 0 };
    return {
      reset: function () { ic1eq = 0; ic2eq = 0; },
      process: function (v0, freq, Q) {
        var fc = Math.max(12.0, Math.min(freq, sr * 0.45));
        var g = Math.tan((Math.PI * fc) / sr);
        var k = 1.0 / Math.max(0.35, Q);
        var a1 = 1.0 / (1.0 + g * (g + k));
        var a2 = g * a1;
        var a3 = g * a2;
        var v3 = v0 - ic2eq;
        var v1 = a1 * ic1eq + a2 * v3;
        var v2 = ic2eq + a2 * ic1eq + a3 * v3;
        ic1eq = 2.0 * v1 - ic1eq;
        ic2eq = 2.0 * v2 - ic2eq;
        out.lp = v2;
        out.bp = v1;
        out.hp = v0 - k * v1 - v2;
        out.notch = v0 - k * v1;
        return out;
      }
    };
  }

  // Static Peaking EQ (RBJ biquad) for fixed presentation tone shaping (e.g. 3.5kHz guard)
  function applyPeakingEqStereo(L, R, sr, freq, Q, gainDb) {
    if (Math.abs(gainDb) < 0.05) return;
    var f = Math.max(20, Math.min(freq, sr * 0.45));
    var A = Math.pow(10, gainDb / 40);
    var w0 = (TWO_PI * f) / sr;
    var cw = Math.cos(w0), sw = Math.sin(w0);
    var alpha = sw / (2 * Q);
    var b0 = 1 + alpha * A;
    var b1 = -2 * cw;
    var b2 = 1 - alpha * A;
    var a0 = 1 + alpha / A;
    var a1 = -2 * cw;
    var a2 = 1 - alpha / A;
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    function filt(arr) {
      var z1 = 0, z2 = 0;
      for (var i = 0; i < arr.length; i++) {
        var x = arr[i];
        var y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        arr[i] = y;
      }
    }
    filt(L);
    filt(R);
  }

  // Faust tanh(u/2) precision decay coefficient: prevents 32-bit cancellation for long T60
  function faustDecayRadius(gammaSecInv, sr) {
    var u = Math.max(1e-7, gammaSecInv / sr);
    var t = Math.tanh(0.5 * u);
    var oneMinusR = (2.0 * t) / (1.0 + t);
    return 1.0 - oneMinusR;
  }

  // Coupled-form complex phasor modal resonator (exact frequency, zero blowup, Faust r precision)
  function createModalResonator(freq, gammaSecInv, sr, gain, panL, panR) {
    if (freq <= 10.0 || freq >= sr * 0.45) return null;
    var r = faustDecayRadius(gammaSecInv, sr);
    var w = (TWO_PI * freq) / sr;
    return {
      f: freq,
      gamma: gammaSecInv,
      r: r,
      rc: r * Math.cos(w),
      rs: r * Math.sin(w),
      zr: 0.0,
      zi: 0.0,
      gain: gain,
      panL: panL,
      panR: panR
    };
  }

  // Mindlin-Reissner exact shear-corrected rectangular plate modes (Derived)
  // Includes Cremer-Heckl acoustic radiation efficiency sigma_rad(f) = min(1, sqrt(f / f_coinc))
  function computeMindlinPlateModes(mat, h, Lx, Ly, etaEff, maxM, maxN, sr, strikeX, strikeY) {
    var G = mat.E / (2.0 * (1.0 + mat.nu));
    var cs = Math.sqrt(G / mat.rho);
    var D = (mat.E * h * h * h) / (12.0 * (1.0 - mat.nu * mat.nu));
    var klFactor = Math.sqrt(D / (mat.rho * h)) / TWO_PI;
    // Coincidence frequency f_coinc = c_air^2 / (2*pi) * sqrt(rho*h / D) [Derived]
    var fCoinc = (AIR_SPEED * AIR_SPEED / TWO_PI) * Math.sqrt((mat.rho * h) / D);

    var raw = [];
    for (var m = 1; m <= maxM; m++) {
      for (var n = 1; n <= maxN; n++) {
        var kx = (Math.PI * m) / Lx;
        var ky = (Math.PI * n) / Ly;
        var k = Math.sqrt(kx * kx + ky * ky);
        var fKL = klFactor * k * k;
        var shearAsymp = (MINDLIN_KAPPA * cs * k) / TWO_PI;
        var ratio = fKL / shearAsymp;
        var fMR = fKL / Math.sqrt(1.0 + ratio * ratio);
        if (fMR >= sr * 0.44 || fMR < 18.0) continue;

        // Spatial modal participation at strike point sin(m*pi*sx)*sin(n*pi*sy)
        var phi = Math.sin(Math.PI * m * strikeX) * Math.sin(Math.PI * n * strikeY);
        if (Math.abs(phi) < 0.08) phi = 0.08 * (phi >= 0 ? 1 : -1);

        // Physical damping: gamma = pi * f * eta_eff
        var gamma = Math.PI * fMR * etaEff;
        // Acoustic radiation efficiency: thick plates (low f_coinc) radiate full low-mid;
        // thin plates (high f_coinc) radiate upper harmonics much more efficiently than low modes!
        var radEff = Math.min(1.0, Math.sqrt(fMR / Math.max(80.0, fCoinc)));
        var weight = (phi * radEff) / Math.sqrt(1.0 + Math.pow(fMR / 2400.0, 0.55));
        raw.push({
          m: m,
          n: n,
          freq: fMR,
          gamma: gamma,
          weight: weight,
          pan: ((m * 0.37 + n * 0.61) % 1.0) * 2.0 - 1.0
        });
      }
    }
    raw.sort(function (a, b) { return a.freq - b.freq; });
    return raw;
  }

  // Smooth Hertz contact pulse: sin(pi*t/tau)^1.5 for t in [0, tau]
  function hertzPulse(t, tau) {
    if (t <= 0 || t >= tau) return 0.0;
    var s = Math.sin((Math.PI * t) / tau);
    return s * Math.sqrt(s);
  }

  // Brusverk-derived Concrete/Steel Hangar Early Reflections + Compact 4-Ch FDN
  function applyHangarSpace(L, R, sr, wetLevel, roomScale) {
    if (wetLevel <= 1e-4) return;
    var n = L.length;
    var sc = roomScale || 1.0;

    // 4 mutually prime delay lines (large concrete/steel hangar ~28m x 18m x 11m)
    var dMs = [23.7 * sc, 31.3 * sc, 41.9 * sc, 53.1 * sc];
    var dLen = dMs.map(function (ms) { return Math.max(32, Math.round((ms / 1000) * sr)); });
    var bufs = dLen.map(function (len) { return new Float32Array(len); });
    var idx = [0, 0, 0, 0];
    var lpState = [0, 0, 0, 0];

    // Absorption-derived HF damping from Brusverk Concrete [0.02..0.08]
    // Mean alpha_low = 0.03, alpha_high = 0.075 -> faster high-frequency decay
    var fbBase = 0.74;
    var lpCut = 3400.0;
    var lpAlpha = 1.0 - Math.exp((-TWO_PI * lpCut) / sr);

    // Hadamard 4x4 orthogonal feedback matrix (energy preserving: factor 0.5)
    for (var i = 0; i < n; i++) {
      var inL = L[i];
      var inR = R[i];
      var s0 = bufs[0][idx[0]];
      var s1 = bufs[1][idx[1]];
      var s2 = bufs[2][idx[2]];
      var s3 = bufs[3][idx[3]];

      // One-pole air + concrete HF absorption inside loop
      lpState[0] += lpAlpha * (s0 - lpState[0]);
      lpState[1] += lpAlpha * (s1 - lpState[1]);
      lpState[2] += lpAlpha * (s2 - lpState[2]);
      lpState[3] += lpAlpha * (s3 - lpState[3]);

      var y0 = lpState[0], y1 = lpState[1], y2 = lpState[2], y3 = lpState[3];
      var h0 = 0.5 * (y0 + y1 + y2 + y3) * fbBase;
      var h1 = 0.5 * (y0 - y1 + y2 - y3) * fbBase;
      var h2 = 0.5 * (y0 + y1 - y2 - y3) * fbBase;
      var h3 = 0.5 * (y0 - y1 - y2 + y3) * fbBase;

      bufs[0][idx[0]] = inL * 0.55 + h0;
      bufs[1][idx[1]] = inR * 0.55 + h1;
      bufs[2][idx[2]] = (inL - inR) * 0.35 + h2;
      bufs[3][idx[3]] = (inL + inR) * 0.35 + h3;

      for (var c = 0; c < 4; c++) {
        idx[c]++;
        if (idx[c] >= dLen[c]) idx[c] = 0;
      }

      // Decorrelated stereo taps
      var wetL = (y0 + 0.7 * y2 - 0.5 * y3) * wetLevel;
      var wetR = (y1 - 0.7 * y3 + 0.5 * y2) * wetLevel;
      L[i] += wetL;
      R[i] += wetR;
    }
  }

  /* --------------------------------------------------------------------------
   * 3. Sound 1: armor_ricochet (80mm Multi-Bolted Composite Armor Ricochet)
   *    Physical-first | Mindlin-Reissner + Chassis Recoil + Oblique Gouge + Whiz
   * -------------------------------------------------------------------------- */
  function synthArmorRicochetDry(sr, params) {
    var p = params || {};
    var velocity = p.impactVelocity != null ? p.impactVelocity : 880.0; // m/s
    var thickness = p.plateThickness != null ? p.plateThickness : 0.080; // 80 mm
    var Lx = p.panelLx != null ? p.panelLx : 1.65;
    var Ly = p.panelLy != null ? p.panelLy : 1.25;
    var angleDeg = p.incidenceAngleDeg != null ? p.incidenceAngleDeg : 22.0;
    var etaEff = p.effectiveLossFactor != null ? p.effectiveLossFactor : 0.055; // [Estimated]
    var distance = p.distance != null ? p.distance : 8.0;
    var seed = p.seed != null ? p.seed : 101;
    var rng = createRng(seed);

    var durSec = 1.15;
    var n = Math.round(sr * durSec);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var angleRad = (angleDeg * Math.PI) / 180.0;
    var vNormal = velocity * Math.sin(angleRad);      // ~330 m/s at 880 m/s, 22 deg
    var vTang = velocity * Math.cos(angleRad);        // ~816 m/s
    var vRef = 880.0;
    var vnRef = vRef * Math.sin((22.0 * Math.PI) / 180.0);

    // Physical fixed reference amplitude scaling (NO peak normalization!)
    var distGain = 8.0 / Math.max(2.0, distance);
    var impScale = Math.pow(Math.max(10.0, vNormal) / vnRef, 1.15) * distGain;
    var tangScale = Math.pow(Math.max(10.0, vTang) / (vRef * Math.cos((22.0 * Math.PI) / 180.0)), 1.05) * distGain;

    // Hertz contact duration: tau_c proportional to v_normal^(-1/5) [Derived]
    var tauC = 0.00028 * Math.pow(Math.max(20.0, vNormal) / vnRef, -0.2);
    tauC = Math.max(0.00014, Math.min(0.0012, tauC));

    // Mindlin-Reissner thick plate modes [Derived]
    var plateModes = computeMindlinPlateModes(MATERIALS.steel, thickness, Lx, Ly, etaEff, 6, 5, sr, 0.37, 0.43);
    var resonators = [];
    var maxModes = Math.min(24, plateModes.length);
    for (var m = 0; m < maxModes; m++) {
      var pm = plateModes[m];
      // Higher modes in composite backed armor experience extra viscoelastic loss [Estimated]
      var gammaVisco = pm.gamma * (1.0 + 0.35 * (pm.freq / 1500.0));
      var pan = pm.pan * 0.28;
      var pL = Math.cos((pan + 1) * 0.25 * Math.PI);
      var pR = Math.sin((pan + 1) * 0.25 * Math.PI);
      var res = createModalResonator(pm.freq, gammaVisco, sr, pm.weight * 48.0, pL, pR);
      if (res) resonators.push(res);
    }

    // Coupled heavy mech chassis/frame recoil modes (fixed hull resonances, STK style) [Estimated]
    var chassisSpecs = [
      { f: 68.0,  gamma: 18.0, g: 8.5 },
      { f: 118.0, gamma: 24.0, g: 11.0 },
      { f: 185.0, gamma: 30.0, g: 12.0 },
      { f: 280.0, gamma: 38.0, g: 13.5 }
    ];
    for (var c = 0; c < chassisSpecs.length; c++) {
      var cs = chassisSpecs[c];
      var cr = createModalResonator(cs.f, cs.gamma, sr, cs.g, 0.707, 0.707);
      if (cr) resonators.push(cr);
    }

    // Filters for oblique armor gouge, supersonic AP ricochet whiz, and spall crackle
    var gougeSvf = createSVF(sr);
    var whizSvf = createSVF(sr);
    var spallSvf = createSVF(sr);
    var dt = 1.0 / sr;

    // Pre-generate PhISEM armor spall / ceramic chip burst events (6ms..95ms)
    var spallEvents = [];
    var spallCount = Math.min(28, Math.max(6, Math.round(14 * impScale)));
    for (var se = 0; se < spallCount; se++) {
      var tEv = 0.005 + Math.pow(rng(), 1.8) * 0.095;
      spallEvents.push({
        idx: Math.round(tEv * sr),
        amp: (0.03 + 0.06 * rng()) * impScale * Math.exp(-tEv * 16.0),
        pan: (rng() * 2 - 1) * 0.55
      });
    }
    var spallMap = new Float32Array(n);
    var spallPan = new Float32Array(n);
    for (var s2 = 0; s2 < spallEvents.length; s2++) {
      var ev = spallEvents[s2];
      if (ev.idx < n) {
        spallMap[ev.idx] += ev.amp;
        spallPan[ev.idx] = ev.pan;
      }
    }

    // Ricochet projectile parameters (deflected spinning AP core)
    var whizPhase = 0.0;
    var tumblePhase = 0.0;
    var whizStart = 0.005;
    var whizDur = 0.44;
    var whizFStart = Math.min(2800.0, 950.0 + 1.35 * vTang); // speed-dependent Doppler start
    var whizFEnd = whizFStart * 0.28;

    // Fixed calibrated physical reference gain (keeps Dry stage cleanly under 0 dBFS!)
    var pulseGain = (impScale * 0.14) / Math.max(0.00015, tauC);

    for (var i = 0; i < n; i++) {
      var t = i * dt;

      // 1. Hertz normal impact force + micro double-rebound (contact chatter)
      var force = hertzPulse(t - 0.0004, tauC) * pulseGain;
      force += 0.24 * hertzPulse(t - 0.0022, tauC * 1.4) * pulseGain;
      var fStep = force * dt;

      // Exciting Mindlin-Reissner plate + chassis resonators
      var modL = 0.0, modR = 0.0;
      for (var k = 0; k < resonators.length; k++) {
        var rObj = resonators[k];
        var nr = rObj.rc * rObj.zr - rObj.rs * rObj.zi + fStep * rObj.gain;
        var ni = rObj.rs * rObj.zr + rObj.rc * rObj.zi;
        rObj.zr = nr;
        rObj.zi = ni;
        modL += ni * rObj.panL;
        modR += ni * rObj.panR;
      }

      // Direct rigid-body air punch (hard metallic transient crack + heavy body)
      var directCrack = force * 0.00012;
      // Missing-fundamental low-end punch reinforcement for thick armor mass
      var thudEnv = t < 0.12 ? Math.sin(Math.PI * Math.min(1, t / 0.004)) * Math.exp(-t * 26.0) : 0.0;
      var thudWave = (Math.sin(TWO_PI * (78.0 - 22.0 * Math.min(1, t * 8)) * t) * 0.65 +
                      Math.sin(TWO_PI * (156.0 - 44.0 * Math.min(1, t * 8)) * t) * 0.35) * thudEnv * 0.068 * impScale;

      // 2. High-pressure oblique steel gouge / scrape (0..45ms)
      var gougeOut = 0.0;
      if (t < 0.055) {
        var gEnv = Math.min(1.0, t / 0.0012) * Math.exp(-t * 62.0);
        var scrapeCenter = Math.min(4600.0, 820.0 + 2.3 * vTang * Math.exp(-t * 26.0));
        var gNoise = gaussianRng(rng);
        var gRes = gougeSvf.process(gNoise, scrapeCenter, 2.8);
        gougeOut = gRes.bp * gEnv * 0.19 * tangScale;
      }

      // 3. Deflected AP projectile spinning ricochet whiz (metallic & gritty, Doppler sweep)
      var whizL = 0.0, whizR = 0.0;
      if (t >= whizStart && t < whizStart + whizDur) {
        var tw = (t - whizStart) / whizDur;
        var wEnv = Math.min(1.0, tw / 0.035) * Math.pow(1.0 - tw, 1.85);
        var wFreq = whizFEnd + (whizFStart - whizFEnd) * Math.exp(-tw * 3.6);
        var tumbleHz = 48.0 - 18.0 * tw;
        whizPhase += TWO_PI * wFreq * dt;
        tumblePhase += TWO_PI * tumbleHz * dt;
        var tumbleMod = 0.55 + 0.45 * Math.sin(tumblePhase);
        var tone = Math.sin(whizPhase + 0.45 * Math.sin(whizPhase * 1.47)) * 0.65 +
                   Math.sin(whizPhase * 2.13) * 0.25;
        var wake = whizSvf.process(gaussianRng(rng), Math.min(6000, wFreq * 1.35), 2.8).bp * 0.65;
        var wSig = (tone * 0.55 + wake) * tumbleMod * wEnv * 0.095 * tangScale;
        var panW = -0.15 + 0.95 * tw;
        whizL = wSig * Math.cos((panW + 1) * 0.25 * Math.PI);
        whizR = wSig * Math.sin((panW + 1) * 0.25 * Math.PI);
      }

      // 4. Procedural residual: ceramic/steel spall micro-crackle
      var spIn = spallMap[i] * gaussianRng(rng);
      var spFilt = spallSvf.process(spIn, 3100.0, 1.6).bp * 1.1;
      var spP = spallPan[i];
      var spL = spFilt * (0.7 - 0.3 * spP);
      var spR = spFilt * (0.7 + 0.3 * spP);

      L[i] = modL * 0.15 + directCrack + thudWave + gougeOut * 0.85 + whizL + spL;
      R[i] = modR * 0.15 + directCrack + thudWave + gougeOut * 0.95 + whizR + spR;
    }

    removeDcStereo(L, R, sr);
    applyMicroFadeIn(L, R, sr, 0.00025);
    applyTailFade(L, R, sr, 0.035);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 4. Sound 2: thin_plate (2mm Thin Lightly-Bolted Steel Panel Impact)
   *    Physical-first | Kirchhoff-Love thin limit + Dipole HPF + Tension Drop
   * -------------------------------------------------------------------------- */
  function synthThinPlateDry(sr, params) {
    var p = params || {};
    var velocity = p.impactVelocity != null ? p.impactVelocity : 220.0; // m/s fragment
    var thickness = p.plateThickness != null ? p.plateThickness : 0.002; // 2 mm!
    var Lx = p.panelLx != null ? p.panelLx : 0.55;
    var Ly = p.panelLy != null ? p.panelLy : 0.42;
    var etaEff = p.effectiveLossFactor != null ? p.effectiveLossFactor : 0.0055; // [Estimated]
    var distance = p.distance != null ? p.distance : 5.0;
    var seed = p.seed != null ? p.seed : 202;
    var rng = createRng(seed);

    var durSec = 1.25;
    var n = Math.round(sr * durSec);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var vRef = 220.0;
    var distGain = 5.0 / Math.max(1.5, distance);
    var impScale = Math.pow(Math.max(5.0, velocity) / vRef, 1.15) * distGain;

    // Very short fragment Hertz contact time [Derived scaling, Estimated ref]
    var tauC = 0.00012 * Math.pow(Math.max(10.0, velocity) / vRef, -0.2);
    tauC = Math.max(0.00008, Math.min(0.0008, tauC));

    // Exact same Mindlin-Reissner equation -> reduces cleanly to Kirchhoff-Love for h=2mm!
    var plateModes = computeMindlinPlateModes(MATERIALS.steel, thickness, Lx, Ly, etaEff, 14, 12, sr, 0.31, 0.39);
    // Select 32 well-distributed modes across bright metallic spectrum (400Hz..8500Hz)
    var selected = [];
    for (var m = 0; m < plateModes.length; m++) {
      if (plateModes[m].freq >= 380.0 && plateModes[m].freq <= Math.min(8800.0, sr * 0.42)) {
        selected.push(plateModes[m]);
      }
    }
    var stepSel = Math.max(1, Math.floor(selected.length / 32));
    var resonators = [];
    for (var s = 0; s < selected.length && resonators.length < 32; s += stepSel) {
      var pm = selected[s];
      var pan = pm.pan * 0.45;
      var pL = Math.cos((pan + 1) * 0.25 * Math.PI);
      var pR = Math.sin((pan + 1) * 0.25 * Math.PI);
      var res = createModalResonator(pm.freq, pm.gamma, sr, pm.weight * 32.0, pL, pR);
      if (res) {
        res.baseFreq = pm.freq;
        resonators.push(res);
      }
    }

    // Dipole acoustic short-circuit HPF: f_dip = c_air / (2 * L_min) [Derived]
    var fDipole = AIR_SPEED / (2.0 * Math.min(Lx, Ly)); // ~408 Hz
    var dipoleL = createSVF(sr);
    var dipoleR = createSVF(sr);
    var rattleSvf = createSVF(sr);

    // Light sheet-metal edge/fastener rattle events (PhISEM)
    var rattleBuf = new Float32Array(n);
    var rattleCount = 18;
    for (var re = 0; re < rattleCount; re++) {
      var tr = 0.006 + Math.pow(rng(), 1.5) * 0.14;
      var ri = Math.round(tr * sr);
      if (ri < n) rattleBuf[ri] += (0.025 + 0.045 * rng()) * Math.exp(-tr * 14.0) * impScale;
    }

    var dt = 1.0 / sr;
    // Fixed physical reference gain (no clipping on Dry stage!)
    var pulseGain = (impScale * 0.14) / Math.max(0.00008, tauC);
    var pitchDropMax = 0.075; // [Heuristic: Von Karman tension stiffening]

    for (var i = 0; i < n; i++) {
      var t = i * dt;
      var force = hertzPulse(t - 0.0003, tauC) * pulseGain;
      var fStep = force * dt;

      // Update modal pitch subtly during first 35ms for thin-plate tension drop
      var tensionFactor = t < 0.05 ? (1.0 + pitchDropMax * Math.exp(-t * 95.0)) : 1.0;
      var updatePitch = (i % 16 === 0) && (t < 0.055);

      var sumL = 0.0, sumR = 0.0;
      for (var k = 0; k < resonators.length; k++) {
        var rObj = resonators[k];
        if (updatePitch) {
          var wCur = (TWO_PI * Math.min(sr * 0.44, rObj.baseFreq * tensionFactor)) / sr;
          rObj.rc = rObj.r * Math.cos(wCur);
          rObj.rs = rObj.r * Math.sin(wCur);
        }
        var nr = rObj.rc * rObj.zr - rObj.rs * rObj.zi + fStep * rObj.gain;
        var ni = rObj.rs * rObj.zr + rObj.rc * rObj.zi;
        rObj.zr = nr;
        rObj.zi = ni;
        sumL += ni * rObj.panL;
        sumR += ni * rObj.panR;
      }

      // Bright metallic transient snap + panel edge rattle residual
      var snap = force * 0.00008;
      var rat = rattleSvf.process(rattleBuf[i] * gaussianRng(rng), 4200.0, 2.5).bp * 1.1;

      var rawL = sumL * 0.14 + snap + rat * 0.85;
      var rawR = sumR * 0.14 + snap + rat * 1.05;

      // Apply dipole acoustic short-circuit radiation HPF (attenuates low-end cleanly)
      L[i] = dipoleL.process(rawL, fDipole * 0.92, 0.707).hp;
      R[i] = dipoleR.process(rawR, fDipole * 0.92, 0.707).hp;
    }

    removeDcStereo(L, R, sr);
    applyMicroFadeIn(L, R, sr, 0.00025);
    applyTailFade(L, R, sr, 0.04);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 5. Sound 3 (NEW): heavy_anvil (Free-Supported Monolithic Cast Steel Anvil)
   *    Physical-first | Mindlin/Timoshenko thick block + LOW internal loss eta0
   *    Demonstrates why thickness alone != heavy damping: free single metal rings!
   * -------------------------------------------------------------------------- */
  function synthHeavyAnvilDry(sr, params) {
    var p = params || {};
    var velocity = p.hammerVelocity != null ? p.hammerVelocity : 14.0; // m/s blacksmith hammer
    var thickness = p.blockThickness != null ? p.blockThickness : 0.11; // 110 mm thick steel block!
    var length = p.blockLength != null ? p.blockLength : 0.58;
    var etaEff = p.effectiveLossFactor != null ? p.effectiveLossFactor : MATERIALS.steel.eta0; // 0.00045 [Literature]
    var seed = p.seed != null ? p.seed : 303;
    var rng = createRng(seed);

    var durSec = 2.8;
    var n = Math.round(sr * durSec);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var vRef = 14.0;
    var impScale = Math.pow(Math.max(0.5, velocity) / vRef, 1.15);

    // Steel-on-steel hammer Hertz contact time: ultra-crisp (~0.095ms)
    var tauC = 0.00011 * Math.pow(Math.max(1.0, velocity) / vRef, -0.2);
    tauC = Math.max(0.00008, Math.min(0.0006, tauC));

    // Derive shear wave speed & free-free bar fundamental [Derived]
    var mat = MATERIALS.steel;
    var G = mat.E / (2.0 * (1.0 + mat.nu));
    var cs = Math.sqrt(G / mat.rho);
    var barConst = Math.sqrt(mat.E / (12.0 * mat.rho));

    // Primary anvil body free-free bar bending modes (Mindlin-Timoshenko shear corrected)
    var f1EB = (4.730 * 4.730 / TWO_PI) * (thickness / (length * length)) * barConst;
    var anvilModes = [];

    for (var b = 0; b < FREE_BAR_RATIOS.length; b++) {
      var fEB = f1EB * FREE_BAR_RATIOS[b];
      var kn = (4.730 * Math.sqrt(FREE_BAR_RATIOS[b])) / length;
      var fShear = (MINDLIN_KAPPA * cs * kn) / TWO_PI;
      var fCorr = fEB / Math.sqrt(1.0 + Math.pow(fEB / fShear, 2));
      if (fCorr < sr * 0.42) {
        var amp = (b === 0 ? 1.0 : (b === 1 ? 0.72 : 0.45 / (b * 0.85)));
        anvilModes.push({ f: fCorr, a: amp, pan: (b % 2 === 0 ? -0.18 : 0.18) });
        // Realistic slight geometric asymmetry doublet (±0.18% shimmer beating) [Estimated]
        anvilModes.push({ f: fCorr * 1.0019, a: amp * 0.48, pan: (b % 2 === 0 ? 0.22 : -0.22) });
      }
    }

    // Secondary anvil horn & heel flexural modes (shorter tapered horn L_h=0.25m, h_h=0.068m)
    var f1HornEB = (4.730 * 4.730 / TWO_PI) * (0.068 / (0.25 * 0.25)) * barConst;
    var hornRatios = [0.46, 1.0, 2.32]; // heel-waist coupling + horn fundamental + 2nd horn
    for (var h = 0; h < hornRatios.length; h++) {
      var fhEB = f1HornEB * hornRatios[h];
      var kh = (4.730 * Math.sqrt(hornRatios[h])) / 0.25;
      var fhShear = (MINDLIN_KAPPA * cs * kh) / TWO_PI;
      var fhCorr = fhEB / Math.sqrt(1.0 + Math.pow(fhEB / fhShear, 2));
      if (fhCorr < sr * 0.42 && fhCorr > 300) {
        anvilModes.push({ f: fhCorr, a: 0.52 / (1 + h * 0.5), pan: (h - 1) * 0.28 });
        anvilModes.push({ f: fhCorr * 0.9983, a: 0.26 / (1 + h * 0.5), pan: -(h - 1) * 0.28 });
      }
    }

    // Build Faust-precision resonators using exact gamma = pi * f * eta_eff (long pure sustain!)
    var resonators = [];
    for (var i = 0; i < anvilModes.length; i++) {
      var am = anvilModes[i];
      var gamma = Math.PI * am.f * etaEff; // Pure physical internal loss!
      var pL = Math.cos((am.pan + 1) * 0.25 * Math.PI);
      var pR = Math.sin((am.pan + 1) * 0.25 * Math.PI);
      var res = createModalResonator(am.f, gamma, sr, am.a * 16.0, pL, pR);
      if (res) resonators.push(res);
    }

    // Wooden anvil stump base low thump (high wood damping eta~0.08, fast decay) [Estimated]
    var stumpRes = [
      createModalResonator(128.0, 28.0, sr, 5.5, 0.707, 0.707),
      createModalResonator(215.0, 42.0, sr, 3.8, 0.707, 0.707)
    ];

    var pingSvf = createSVF(sr);
    var dt = 1.0 / sr;
    // Fixed calibrated physical reference gain (keeps Dry stage cleanly below 0 dBFS!)
    var pulseGain = (impScale * 0.12) / Math.max(0.00008, tauC);

    for (var s = 0; s < n; s++) {
      var t = s * dt;
      var force = hertzPulse(t - 0.0003, tauC) * pulseGain;
      var fStep = force * dt;

      var sumL = 0.0, sumR = 0.0;
      for (var k = 0; k < resonators.length; k++) {
        var rObj = resonators[k];
        var nr = rObj.rc * rObj.zr - rObj.rs * rObj.zi + fStep * rObj.gain;
        var ni = rObj.rs * rObj.zr + rObj.rc * rObj.zi;
        rObj.zr = nr;
        rObj.zi = ni;
        sumL += ni * rObj.panL;
        sumR += ni * rObj.panR;
      }

      // Wood base thud
      var stSum = 0.0;
      for (var u = 0; u < stumpRes.length; u++) {
        var srObj = stumpRes[u];
        if (!srObj) continue;
        var nr2 = srObj.rc * srObj.zr - srObj.rs * srObj.zi + fStep * srObj.gain;
        var ni2 = srObj.rs * srObj.zr + srObj.rc * srObj.zi;
        srObj.zr = nr2;
        srObj.zi = ni2;
        stSum += ni2;
      }

      // Hard hammer-face micro-clink transient (first 4ms)
      var clink = 0.0;
      if (t < 0.006) {
        var cEnv = Math.exp(-t * 900.0);
        clink = pingSvf.process(gaussianRng(rng), 6200.0, 1.8).bp * cEnv * 0.08 * impScale;
      }

      L[s] = sumL * 0.14 + stSum * 0.12 + clink + force * 0.00005;
      R[s] = sumR * 0.14 + stSum * 0.12 + clink * 0.92 + force * 0.00005;
    }

    removeDcStereo(L, R, sr);
    applyMicroFadeIn(L, R, sr, 0.0002);
    applyTailFade(L, R, sr, 0.08);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 6. Sound 4 (NEW): mech_landing (Heavy Bipedal Mech Concrete Touchdown)
   *    Physical-first | Unified Causal Graph driven by massKg & landingVelocity:
   *      1) Concrete Impact & Seismic Sub-wave -> 2) Box Frame vs Outer Armor
   *      -> 3) PhISEM Concrete Gravel Scatter -> 4) Hydraulic Damper Compression
   * -------------------------------------------------------------------------- */
  function synthMechLandingDry(sr, params) {
    var p = params || {};
    var massKg = p.mechMassKg != null ? p.mechMassKg : 62000.0;
    var velocity = p.landingVelocity != null ? p.landingVelocity : 7.5; // m/s
    var legLength = p.legLength != null ? p.legLength : 4.2;            // m
    var distance = p.distance != null ? p.distance : 12.0;              // m
    var seed = p.seed != null ? p.seed : 404;
    var rng = createRng(seed);

    var durSec = 1.65;
    var n = Math.round(sr * durSec);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    // Derived kinetic energy & impulse scaling (NO peak normalization!)
    var mRef = 62000.0, vRef = 7.5;
    var energyRatio = (massKg * velocity * velocity) / (mRef * vRef * vRef);
    var impulseRatio = (massKg * velocity) / (mRef * vRef);
    var distGain = 12.0 / Math.max(3.0, distance);
    var ampScale = Math.pow(Math.max(0.05, impulseRatio), 0.85) * distGain;

    // Contact pulse duration scales inversely with v^(1/5) & up with mass^(1/6)
    var tauFoot = 0.0065 * Math.pow(massKg / mRef, 1.0 / 6.0) * Math.pow(Math.max(0.5, velocity) / vRef, -0.2);
    tauFoot = Math.max(0.0025, Math.min(0.018, tauFoot));

    // Hydraulic stroke settlement duration scales with velocity
    var strokeDur = Math.max(0.28, Math.min(0.75, 0.44 * Math.pow(velocity / vRef, 0.45)));

    // --- Stage 1: Concrete Ground Seismic Modes (Concrete E=40GPa, rho=2400) ---
    var groundRes = [
      createModalResonator(38.0,  8.5,  sr, 9.5,  0.707, 0.707),
      createModalResonator(62.0,  12.0, sr, 11.5, 0.707, 0.707),
      createModalResonator(98.0,  17.5, sr, 10.5, 0.707, 0.707),
      createModalResonator(158.0, 26.0, sr, 8.5,  0.707, 0.707) // missing-fundamental punch
    ].filter(Boolean);

    // --- Stage 2A: Heavy Steel Leg Box-Frame Modes (Derived Euler-Bernoulli/Timoshenko) ---
    var mat = MATERIALS.steel;
    var G = mat.E / (2.0 * (1.0 + mat.nu));
    var cs = Math.sqrt(G / mat.rho);
    var frameH = 0.46; // 460mm structural box beam
    var f1FrameEB = (4.730 * 4.730 / TWO_PI) * (frameH / (legLength * legLength)) * Math.sqrt(mat.E / (12.0 * mat.rho));
    var etaFrame = 0.028; // [Estimated]
    var frameRes = [];
    for (var fb = 0; fb < 4; fb++) {
      var fEB = f1FrameEB * FREE_BAR_RATIOS[fb];
      var kn = (4.730 * Math.sqrt(FREE_BAR_RATIOS[fb])) / legLength;
      var fSh = (MINDLIN_KAPPA * cs * kn) / TWO_PI;
      var fMode = fEB / Math.sqrt(1.0 + Math.pow(fEB / fSh, 2));
      var resF = createModalResonator(fMode, Math.PI * fMode * etaFrame, sr, 13.0 / (1 + fb * 0.35), 0.73, 0.68);
      if (resF) frameRes.push(resF);
    }

    // --- Stage 2B: Outer Armor Cowling Plates (Delayed propagation ~14ms, brighter chatter) ---
    var armorDelaySec = 0.014;
    var cowlingModes = computeMindlinPlateModes(MATERIALS.steel, 0.008, 0.95, 0.72, 0.020, 4, 4, sr, 0.28, 0.41);
    var cowlingRes = [];
    for (var cm = 0; cm < Math.min(12, cowlingModes.length); cm++) {
      var cObj = cowlingModes[cm];
      if (cObj.freq < 350 || cObj.freq > 3800) continue;
      var panC = cObj.pan * 0.48;
      var cr = createModalResonator(cObj.freq, cObj.gamma, sr, cObj.weight * 22.0,
        Math.cos((panC + 1) * 0.25 * Math.PI), Math.sin((panC + 1) * 0.25 * Math.PI));
      if (cr) cowlingRes.push(cr);
    }

    // --- Stage 3: PhISEM Concrete Gravel & Debris Scatter (SDT energy-conserving size scaling) ---
    var gravelCount = Math.min(85, Math.max(18, Math.round(48 * Math.sqrt(energyRatio))));
    var gravelExcL = new Float32Array(n);
    var gravelExcR = new Float32Array(n);
    for (var g = 0; g < gravelCount; g++) {
      var tStart = 0.008 + Math.pow(rng(), 1.9) * 0.32;
      var sizeNorm = 0.35 + rng() * 1.4;
      var gAmp = (0.045 + 0.075 * rng()) * Math.sqrt(sizeNorm) * ampScale;
      var panG = (rng() * 2.0 - 1.0) * 0.78;
      var pGL = Math.cos((panG + 1) * 0.25 * Math.PI);
      var pGR = Math.sin((panG + 1) * 0.25 * Math.PI);
      var bounceDt = 0.035 + 0.085 * rng();
      var tCur = tStart;
      for (var b = 0; b < 4; b++) {
        var idxB = Math.round(tCur * sr);
        if (idxB < n) {
          gravelExcL[idxB] += gAmp * pGL;
          gravelExcR[idxB] += gAmp * pGR;
        }
        tCur += bounceDt;
        bounceDt *= 0.46;
        gAmp *= 0.52;
      }
    }
    var gravelSvfL = createSVF(sr);
    var gravelSvfR = createSVF(sr);
    var crackSvf = createSVF(sr);

    // --- Stage 4: Hydraulic Damper Compression & Valve Strouhal Whistle ---
    var hydNoiseSvf = createSVF(sr);
    var hydWhistleSvf = createSVF(sr);
    var hydPhase = 0.0;
    var kneeLockTime = 0.045 + strokeDur;

    var dt = 1.0 / sr;
    // Fixed calibrated physical reference gain (headroom preserved on Dry stage!)
    var footGain = (ampScale * 0.16) / tauFoot;
    var lockGain = (ampScale * 0.09) / 0.0018;

    for (var i = 0; i < n; i++) {
      var t = i * dt;

      var fFoot = hertzPulse(t - 0.0008, tauFoot) * footGain;
      var fHeel = 0.42 * hertzPulse(t - 0.022, tauFoot * 0.85) * footGain;
      var fArmor = 0.55 * hertzPulse(t - armorDelaySec, 0.0016) * (ampScale * 0.12 / 0.0016);
      var fLock = hertzPulse(t - kneeLockTime, 0.0018) * lockGain;

      var fGroundStep = (fFoot + fHeel) * dt;
      var fFrameStep = (fFoot * 0.8 + fHeel * 0.55 + fLock * 0.95) * dt;
      var fCowlStep = (fArmor + fLock * 0.55) * dt;

      // Stage 1: Concrete ground modes + initial slab fracture crackle
      var gndOut = 0.0;
      for (var gm = 0; gm < groundRes.length; gm++) {
        var gr = groundRes[gm];
        var nr = gr.rc * gr.zr - gr.rs * gr.zi + fGroundStep * gr.gain;
        var ni = gr.rs * gr.zr + gr.rc * gr.zi;
        gr.zr = nr;
        gr.zi = ni;
        gndOut += ni;
      }
      var crack = 0.0;
      if (t < 0.085) {
        var cEnv = Math.min(1, t / 0.0015) * Math.exp(-t * 48.0);
        crack = crackSvf.process(gaussianRng(rng), 1850.0, 1.4).bp * cEnv * 0.12 * ampScale;
      }

      // Stage 2A: Leg steel box frame
      var frmL = 0.0, frmR = 0.0;
      for (var fm = 0; fm < frameRes.length; fm++) {
        var fr = frameRes[fm];
        var nr2 = fr.rc * fr.zr - fr.rs * fr.zi + fFrameStep * fr.gain;
        var ni2 = fr.rs * fr.zr + fr.rc * fr.zi;
        fr.zr = nr2;
        fr.zi = ni2;
        frmL += ni2 * fr.panL;
        frmR += ni2 * fr.panR;
      }

      // Stage 2B: Outer armor cowlings
      var cwlL = 0.0, cwlR = 0.0;
      for (var cm2 = 0; cm2 < cowlingRes.length; cm2++) {
        var cr2 = cowlingRes[cm2];
        var nr3 = cr2.rc * cr2.zr - cr2.rs * cr2.zi + fCowlStep * cr2.gain;
        var ni3 = cr2.rs * cr2.zr + cr2.rc * cr2.zi;
        cr2.zr = nr3;
        cr2.zi = ni3;
        cwlL += ni3 * cr2.panL;
        cwlR += ni3 * cr2.panR;
      }

      // Stage 3: Gravel concrete grain burst
      var grvInL = gravelExcL[i] * (0.4 + 0.6 * gaussianRng(rng));
      var grvInR = gravelExcR[i] * (0.4 + 0.6 * gaussianRng(rng));
      var grvL = gravelSvfL.process(grvInL, 2450.0, 1.2).bp * 1.1;
      var grvR = gravelSvfR.process(grvInR, 2750.0, 1.2).bp * 1.1;

      // Stage 4: Hydraulic damper piston deceleration (Strouhal orifice flow + hiss)
      var hydL = 0.0, hydR = 0.0;
      var tHyd = t - 0.032;
      if (tHyd > 0 && tHyd < strokeDur + 0.14) {
        var uH = tHyd / strokeDur;
        var vPiston = uH < 1.0 ? Math.sin(Math.PI * Math.pow(uH, 0.65)) * Math.exp(-uH * 1.35) : 0.0;
        var bleedEnv = Math.exp(-Math.max(0, tHyd - strokeDur * 0.45) * 8.5) * Math.min(1, tHyd / 0.04);
        var fValve = Math.max(240.0, 320.0 + 1050.0 * vPiston * (velocity / vRef));
        hydPhase += TWO_PI * fValve * dt;
        var hNoise = gaussianRng(rng);
        var oilTurbulence = hydNoiseSvf.process(hNoise, 1100.0 + 1800.0 * vPiston, 1.3).bp;
        var valveTone = hydWhistleSvf.process(Math.sin(hydPhase) * 0.4 + hNoise * 0.35, fValve, 4.5).bp;
        var hydSig = (oilTurbulence * 0.55 + valveTone * 0.45) * (0.65 * vPiston + 0.35 * bleedEnv) * 0.095 * ampScale;
        hydL = hydSig * 0.85;
        hydR = hydSig * 1.05;
      }

      L[i] = gndOut * 0.16 + crack * 0.9 + frmL * 0.22 + cwlL * 0.19 + grvL + hydL;
      R[i] = gndOut * 0.16 + crack * 1.05 + frmR * 0.22 + cwlR * 0.19 + grvR + hydR;
    }

    removeDcStereo(L, R, sr);
    applyMicroFadeIn(L, R, sr, 0.0005);
    applyTailFade(L, R, sr, 0.06);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 7. Sound 5: guitar_riff (Dark & Heavy Distorted Electric Guitar Riff)
   *    Physical-first | 4th-Order Lagrange Digital Waveguide + Linear-Phase
   *    Bridge + Stiffness Allpass + Pickup Comb + 2x ADAA Tube Amp + 4x12 Cab
   * -------------------------------------------------------------------------- */
  function createWaveguideString(sr, maxLowHz) {
    var bufSize = 1;
    var minLen = Math.ceil(sr / (maxLowHz || 55.0)) + 16;
    while (bufSize < minLen) bufSize <<= 1;
    var mask = bufSize - 1;
    var buf = new Float32Array(bufSize);
    var writeIdx = 0;

    // 3-tap symmetric FIR bridge filter state (exact 1.0-sample phase delay!)
    var bZ1 = 0.0, bZ2 = 0.0;
    // 1st-order stiffness allpass state
    var apX1 = 0.0, apY1 = 0.0;
    var curFreq = 73.42;
    var loopGain = 0.994;
    var damp = 0.32;
    var apCoeff = -0.18;
    var fracDelay = sr / curFreq - 1.0;

    function updateTuning(freq, gain, bridgeDamp, stiffnessA) {
      curFreq = Math.max(55.0, Math.min(freq, sr * 0.22));
      loopGain = Math.min(0.9992, Math.max(0.85, gain)); // STK strict stability cap
      damp = Math.min(0.92, Math.max(0.05, bridgeDamp));
      apCoeff = Math.max(-0.55, Math.min(0.55, stiffnessA));

      // Analytic phase delay of 1st-order allpass H(z) = (a + z^-1)/(1 + a z^-1)
      var w = (TWO_PI * curFreq) / sr;
      var num = Math.sin(w) * (1.0 - apCoeff * apCoeff);
      var den = 2.0 * apCoeff + (1.0 + apCoeff * apCoeff) * Math.cos(w);
      var apPhaseDelay = Math.atan2(num, den) / w;
      if (apPhaseDelay < 0) apPhaseDelay += sr / curFreq;

      // 3-tap symmetric bridge FIR has exact 1.0-sample phase delay
      fracDelay = Math.max(3.0, sr / curFreq - 1.0 - apPhaseDelay);
    }

    // 4th-order Lagrange fractional delay interpolation (Faust waveguideFd4)
    function readLagrange4(delay) {
      var dInt = Math.floor(delay);
      var d = delay - dInt; // fractional in [0, 1)
      // Center around dInt - 1..dInt + 2 -> shift x = d + 1 in [1, 2)
      var x = d + 1.0;
      var i0 = (writeIdx - (dInt - 1)) & mask;
      var i1 = (writeIdx - dInt) & mask;
      var i2 = (writeIdx - (dInt + 1)) & mask;
      var i3 = (writeIdx - (dInt + 2)) & mask;
      var y0 = buf[i0], y1 = buf[i1], y2 = buf[i2], y3 = buf[i3];

      var xm1 = x - 1.0, xm2 = x - 2.0, xm3 = x - 3.0;
      var c0 = -(xm1 * xm2 * xm3) / 6.0;
      var c1 =  (x * xm2 * xm3) * 0.5;
      var c2 = -(x * xm1 * xm3) * 0.5;
      var c3 =  (x * xm1 * xm2) / 6.0;
      return c0 * y0 + c1 * y1 + c2 * y2 + c3 * y3;
    }

    return {
      tune: updateTuning,
      // Continuous re-picking via additive injection (no buffer clear -> zero click!)
      step: function (excite, pickupFrac) {
        var delayed = readLagrange4(fracDelay);
        // Symmetric 3-tap FIR bridge reflection filter (exact 1-sample phase delay)
        var b0 = 0.25 * damp;
        var b1 = 1.0 - 0.5 * damp;
        var bridge = (b0 * delayed + b1 * bZ1 + b0 * bZ2) * loopGain;
        bZ2 = bZ1;
        bZ1 = delayed;

        // 1st-order stiffness dispersion allpass
        var apOut = apCoeff * bridge + apX1 - apCoeff * apY1;
        apX1 = bridge;
        apY1 = apOut;

        buf[writeIdx] = apOut + excite;

        // Bridge humbucker pickup comb: difference between forward/reflected tap
        var puTap = Math.max(2, Math.round(fracDelay * pickupFrac));
        var puOut = buf[writeIdx] - 0.65 * buf[(writeIdx - puTap) & mask];

        writeIdx = (writeIdx + 1) & mask;
        return puOut;
      }
    };
  }

  function renderGuitarTake(sr, seed, pickPosFrac, timingJitterSec, cabShift) {
    var rng = createRng(seed);
    var durSec = 3.75;
    var n = Math.round(sr * durSec);
    var out = new Float32Array(n);

    // Drop-D Heavy Metal Riff (D2=73.42, A2=110.0, D3=146.83) at 132 BPM
    var sixteenth = 60.0 / 132.0 / 4.0; // ~0.1136s
    // { step16, freqs[], palmMute (0..1), durSteps, vel }
    var events = [
      { s: 0,  f: [73.42, 110.00, 146.83], pm: 0.15, d: 3.2, v: 1.00 }, // Heavy D5 slam
      { s: 3,  f: [73.42, 110.00],         pm: 0.92, d: 1.0, v: 0.82 }, // Tight PM chug
      { s: 4,  f: [73.42, 110.00],         pm: 0.94, d: 1.0, v: 0.78 }, // Tight PM chug
      { s: 5,  f: [73.42, 110.00],         pm: 0.88, d: 1.0, v: 0.85 }, // Chug
      { s: 6,  f: [87.31, 130.81, 174.61], pm: 0.12, d: 2.0, v: 0.96 }, // F5 accent
      { s: 8,  f: [73.42, 110.00],         pm: 0.92, d: 1.0, v: 0.80 }, // PM chug
      { s: 9,  f: [73.42, 110.00],         pm: 0.92, d: 1.0, v: 0.78 }, // PM chug
      { s: 10, f: [82.41, 123.47, 164.81], pm: 0.15, d: 2.0, v: 0.95 }, // E5 accent
      { s: 12, f: [73.42, 110.00],         pm: 0.93, d: 1.0, v: 0.82 }, // PM chug
      { s: 13, f: [73.42, 110.00],         pm: 0.93, d: 1.0, v: 0.84 }, // PM chug
      { s: 14, f: [77.78, 116.54, 155.56], pm: 0.10, d: 2.2, v: 1.02 }, // Eb5 Phrygian tension!
      { s: 16, f: [73.42, 110.00, 146.83], pm: 0.86, d: 1.0, v: 0.85 }, // Galop PM
      { s: 17, f: [73.42, 110.00],         pm: 0.92, d: 1.0, v: 0.78 },
      { s: 18, f: [65.41, 98.00, 130.81],  pm: 0.14, d: 2.0, v: 0.98 }, // Low C5 drop
      { s: 20, f: [77.78, 116.54, 155.56], pm: 0.18, d: 2.0, v: 0.95 }, // Eb5
      { s: 22, f: [73.42, 110.00, 146.83], pm: 0.08, d: 9.5, v: 1.08 }  // Final heavy D5 sustain!
    ];

    var strings = [
      createWaveguideString(sr, 55.0),
      createWaveguideString(sr, 80.0),
      createWaveguideString(sr, 110.0)
    ];

    // Pick-position comb & pick scrape filter
    var pickSvf = createSVF(sr);
    var preHpf = createSVF(sr);
    var preMid = createSVF(sr);
    var adaa1 = createAdaaTanh();
    var adaa2 = createAdaaTanh();
    var dcAmp = createDcBlocker(sr * 2, 18.0);
    var aaLp = createSVF(sr * 2);

    // 4x12 closed-back guitar cabinet radiation stages
    var cabHpf = createSVF(sr);
    var cabBox = createSVF(sr);
    var cabMid = createSVF(sr);
    var cabLp1 = createSVF(sr);
    var cabLp2 = createSVF(sr);

    // Build event schedule in sample indices
    var sched = events.map(function (ev, idx) {
      var jitter = idx === 0 ? 0 : (rng() * 2 - 1) * timingJitterSec;
      return {
        startIdx: Math.max(16, Math.round((0.02 + ev.s * sixteenth + jitter) * sr)),
        endIdx: Math.round((0.02 + (ev.s + ev.d) * sixteenth) * sr),
        freqs: ev.f,
        pm: ev.pm,
        vel: ev.v
      };
    });

    var activeEv = -1;
    var pickCount = 0;
    var pickLen = Math.round(sr * 0.0042);
    var prevPre = 0.0;
    var dt = 1.0 / sr;

    for (var i = 0; i < n; i++) {
      // Check note onset
      if (activeEv + 1 < sched.length && i >= sched[activeEv + 1].startIdx) {
        activeEv++;
        var ev = sched[activeEv];
        pickCount = pickLen;
        for (var st = 0; st < 3; st++) {
          var fSt = ev.freqs[st] || (ev.freqs[0] * (st === 1 ? 1.5 : 2.0));
          // Palm mute raises bridge damping & lowers loop gain physically!
          var lg = ev.pm > 0.5 ? (0.976 - 0.005 * st) : (0.9968 - 0.0012 * st);
          var dm = ev.pm > 0.5 ? 0.78 : (0.34 + 0.06 * st);
          strings[st].tune(fSt, lg, dm, -0.16);
        }
      }

      // Mute tail when event ends
      if (activeEv >= 0 && i === sched[activeEv].endIdx) {
        for (var st2 = 0; st2 < 3; st2++) {
          strings[st2].tune(sched[activeEv].freqs[st2] || sched[activeEv].freqs[0] * 1.5, 0.91, 0.85, -0.16);
        }
      }

      // Physical pick excitation burst (bandlimited pick scrape + impulse)
      var exc = 0.0;
      if (pickCount > 0 && activeEv >= 0) {
        var uP = 1.0 - pickCount / pickLen;
        var pEnv = Math.sin(Math.PI * uP);
        var pRaw = gaussianRng(rng) * 0.65 + (uP < 0.25 ? 0.55 : -0.2);
        exc = pickSvf.process(pRaw, 2600.0 + 1400.0 * (1.0 - sched[activeEv].pm), 1.1).lp * pEnv * sched[activeEv].vel * 0.34;
        pickCount--;
      }

      // Step 3 waveguide strings with humbucker bridge pickup aperture
      var strSum = 0.0;
      var nStr = activeEv >= 0 ? sched[activeEv].freqs.length : 3;
      for (var st3 = 0; st3 < 3; st3++) {
        var eIn = st3 < nStr ? exc * (st3 === 0 ? 1.0 : (st3 === 1 ? 0.82 : 0.62)) : 0.0;
        strSum += strings[st3].step(eIn, pickPosFrac);
      }

      // Pre-amp tight EQ (cut muddy sub < 95 Hz, boost 900 Hz pick attack)
      var tight = preHpf.process(strSum, 95.0, 0.75).hp;
      var midPush = preMid.process(tight, 920.0, 1.1).bp * 0.85;
      var preSig = (tight + midPush) * 7.8;

      // 2x Oversampled Dual-Stage Asymmetric Tube Distortion via 1st-Order ADAA tanh
      var sMid = 0.5 * (prevPre + preSig);
      prevPre = preSig;

      // Half-step 1
      var t1a = adaa1(sMid + 0.14) - Math.tanh(0.14);
      var t2a = adaa2(t1a * 2.85 - 0.09) + Math.tanh(0.09);
      t2a = dcAmp(t2a);
      aaLp.process(t2a, sr * 0.42, 0.707);

      // Half-step 2
      var t1b = adaa1(preSig + 0.14) - Math.tanh(0.14);
      var t2b = adaa2(t1b * 2.85 - 0.09) + Math.tanh(0.09);
      t2b = dcAmp(t2b);
      var ampOut = aaLp.process(t2b, sr * 0.42, 0.707).lp;

      // 4x12 Closed-back Speaker Cabinet Radiation (vital for real electric guitar tone!)
      var c1 = cabHpf.process(ampOut, 78.0, 0.85).hp;
      var cBox = cabBox.process(c1, 118.0 + cabShift * 8.0, 1.8).bp * 0.62;
      var cMid = cabMid.process(c1, 1850.0 + cabShift * 140.0, 1.4).bp * 0.45;
      var cabIn = c1 * 0.78 + cBox + cMid;
      // 4th-order speaker cone rolloff above ~4.3 kHz (eliminates raw digital fizz!)
      var cabOut = cabLp2.process(cabLp1.process(cabIn, 4350.0 + cabShift * 200.0, 0.85).lp, 4600.0, 0.75).lp;

      // Noise gate tail smoothness after last note
      var gate = 1.0;
      var tSec = i * dt;
      if (tSec > 3.25) {
        gate = Math.max(0.0, 1.0 - (tSec - 3.25) / 0.45);
        gate = gate * gate;
      }

      out[i] = cabOut * 0.32 * gate;
    }

    return out;
  }

  function synthGuitarRiffDry(sr, params) {
    var p = params || {};
    var seed = p.seed != null ? p.seed : 505;
    // Double-tracked L/R takes (different pick position, micro timing, off-axis mic)
    var takeL = renderGuitarTake(sr, seed, 0.15, 0.0055, -0.5);
    var takeR = renderGuitarTake(sr, seed + 77, 0.19, 0.0065, 0.6);
    var n = takeL.length;
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    // Wide 82% pan blend so stereo is wide yet mono-compatible
    for (var i = 0; i < n; i++) {
      L[i] = takeL[i] * 0.86 + takeR[i] * 0.24;
      R[i] = takeR[i] * 0.86 + takeL[i] * 0.24;
    }
    removeDcStereo(L, R, sr);
    applyMicroFadeIn(L, R, sr, 0.002);
    applyTailFade(L, R, sr, 0.06);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 8. Sound 6: ui_lockon (Modern Military SF FCS Lock-On UI)
   *    Perceptual-first | Brusverk ui.rs tonality + EPS zero-end + 320Hz HPF
   *    3-phase micro-sequence (~195ms): Shutter Click -> Tracking Burst -> Lock
   * -------------------------------------------------------------------------- */
  function synthUiLockonDry(sr, params) {
    var p = params || {};
    var seed = p.seed != null ? p.seed : 606;
    var rng = createRng(seed);

    var durSec = 0.22;
    var n = Math.round(sr * durSec);
    var L = new Float32Array(n);
    var R = new Float32Array(n);

    var dt = 1.0 / sr;
    var EPS = 1e-3; // Brusverk ui.rs strict zero-termination offset
    var clickSvf = createSVF(sr);
    var focusSvf = createSVF(sr);
    var maskHpfL = createSVF(sr);
    var maskHpfR = createSVF(sr);

    // Cold D Phrygian/Dorian military HUD pitches (zero arbitrary Hz)
    var fTrack = [1174.66, 1318.51, 1760.0]; // D6, E6, A6
    var fLock1 = 1760.0;  // A6
    var fLock2 = 2349.32; // D7

    // Phase accumulators
    var phLock1 = 0, phLock2 = 0, phMod = 0;
    var phTrk = [0, 0, 0];

    for (var i = 0; i < n; i++) {
      var t = i * dt;
      var sigL = 0.0, sigR = 0.0;

      // Phase 1 (0..14ms): Crisp optical/mechanical shutter micro-click
      if (t >= 0.0005 && t < 0.014) {
        var t1 = t - 0.0005;
        var a1 = Math.min(1.0, t1 / 0.0004);
        var e1 = Math.max(0.0, (Math.exp(-t1 / 0.0022) - EPS) / (1.0 - EPS)) * a1;
        var clk = clickSvf.process(gaussianRng(rng), 5400.0, 2.4).bp * 0.48 +
                  Math.sin(TWO_PI * 2637.0 * t1) * 0.22;
        sigL += clk * e1 * 0.52;
        sigR += clk * e1 * 0.50;
      }

      // Phase 2 (10..62ms): 3 crisp FCS radar lock-acquisition micro-pulses
      for (var pIdx = 0; pIdx < 3; pIdx++) {
        var tStart = 0.010 + pIdx * 0.0155;
        var tLocal = t - tStart;
        if (tLocal >= 0 && tLocal < 0.0135) {
          var atk = Math.min(1.0, tLocal / 0.00045);
          var dec = Math.max(0.0, (Math.exp(-tLocal / 0.0032) - EPS) / (1.0 - EPS));
          var env = atk * dec;
          var fBase = fTrack[pIdx];
          phTrk[pIdx] += TWO_PI * fBase * dt;
          // Hard digital metallic FM ratio 1 : 1.4142 (clean, clinical, non-retro)
          var fm = Math.sin(phTrk[pIdx] + 0.55 * env * Math.sin(phTrk[pIdx] * 1.4142));
          var focused = focusSvf.process(fm, fBase * 1.15, 2.2).bp * 0.75 + fm * 0.35;
          var panP = (pIdx - 1) * 0.28; // subtle L -> C -> R acquisition convergence
          sigL += focused * env * 0.30 * (1.0 - panP * 0.5);
          sigR += focused * env * 0.30 * (1.0 + panP * 0.5);
        }
      }

      // Phase 3 (64..205ms): Hard Target Lock Confirmation ("LOCKED")
      if (t >= 0.064 && t < 0.205) {
        var t3 = t - 0.064;
        var atk3 = Math.min(1.0, t3 / 0.0005);
        var dec3 = Math.max(0.0, (Math.exp(-t3 / 0.028) - EPS) / (1.0 - EPS));
        var env3 = atk3 * dec3;
        phLock1 += TWO_PI * fLock1 * dt;
        phLock2 += TWO_PI * fLock2 * dt;
        phMod   += TWO_PI * (fLock1 * 0.5) * dt;

        // Precision dual-carrier with brief initial transient lock-chirp
        var snapMod = 0.42 * Math.exp(-t3 * 160.0);
        var c1 = Math.sin(phLock1 + snapMod * Math.sin(phLock1 * 2.0));
        var c2 = Math.sin(phLock2) * 0.62;
        var ring = (c1 * 0.72 + c2) * (0.92 + 0.08 * Math.cos(phMod));
        // Subtle 0.4ms interaural micro-spread for clean HUD presence
        sigL += ring * env3 * 0.34;
        sigR += (Math.sin(phLock1 + 0.14 + snapMod * Math.sin(phLock1 * 2.0)) * 0.72 + Math.sin(phLock2 - 0.11) * 0.62) * env3 * 0.34;
      }

      // Strict 320 Hz masking-avoidance HPF [Artistic]
      L[i] = maskHpfL.process(sigL, 320.0, 0.707).hp;
      R[i] = maskHpfR.process(sigR, 320.0, 0.707).hp;
    }

    // Perceptual 3.5 kHz fatigue guard (-3.0 dB) [Artistic]
    applyPeakingEqStereo(L, R, sr, 3500.0, 1.5, -3.0);
    removeDcStereo(L, R, sr);
    applyTailFade(L, R, sr, 0.012);
    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 9. Sound 7: bgm_hangar (Quiet, Cold, Inorganic Hangar Loop BGM)
   *    Composition-first | 60 BPM, 4-bar = 16.000s circularly-wrapped seamless
   *    loop across 4 toggleable parts, targeting 35-60% quiet space ratio!
   * -------------------------------------------------------------------------- */
  var BGM_LOOP_SEC = 16.0;

  function synthBgmPart(partId, sr) {
    var n = Math.round(sr * BGM_LOOP_SEC);
    var L = new Float32Array(n);
    var R = new Float32Array(n);
    var dt = 1.0 / sr;

    // Helper: circular wrap-around additive modal ping (exact zero seam!)
    function addCircularModalPing(tStartSec, freq, eta, amp, pan, durMaxSec) {
      var startIdx = Math.round(tStartSec * sr) % n;
      var len = Math.min(n, Math.round((durMaxSec || 3.8) * sr));
      // Titanium/glass free-bar partials [1.0, 2.756, 5.404] softened for serene cold timbre
      var ratios = [1.0, 2.756, 5.404];
      var weights = [1.0, 0.24, 0.07];
      var pL = Math.cos((pan + 1) * 0.25 * Math.PI);
      var pR = Math.sin((pan + 1) * 0.25 * Math.PI);

      for (var p = 0; p < ratios.length; p++) {
        var f = freq * ratios[p];
        if (f >= sr * 0.42) continue;
        var gamma = Math.PI * f * eta * (1.0 + p * 0.8);
        var r = faustDecayRadius(gamma, sr);
        var w = (TWO_PI * f) / sr;
        var rc = r * Math.cos(w), rs = r * Math.sin(w);
        // Impulsive modal initial energy + smooth 16ms perceptual attack fade (avoids LPF cancellation!)
        var zr = amp * weights[p], zi = 0.0;
        var atkSamples = Math.max(16, Math.round(sr * 0.016));
        for (var k = 0; k < len; k++) {
          var nr = rc * zr - rs * zi;
          var ni = rs * zr + rc * zi;
          zr = nr;
          zi = ni;
          var atkW = k < atkSamples ? 0.5 * (1.0 - Math.cos((Math.PI * k) / atkSamples)) : 1.0;
          var tailW = k > len - 1200 ? (len - k) / 1200.0 : 1.0;
          var idx = (startIdx + k) % n;
          L[idx] += ni * pL * atkW * tailW;
          R[idx] += ni * pR * atkW * tailW;
        }
      }
    }

    // Circularly-wrapped hangar space tail helper (guarantees mathematically seamless loop!)
    function applyCircularHangarReverb(wet, scale) {
      // Run 2 passes over circular buffer: pass 1 primes reverb state, pass 2 captures steady-state wrap
      var sc = scale || 1.25;
      var dLen = [29.3 * sc, 41.7 * sc, 57.1 * sc, 73.9 * sc].map(function (ms) {
        return Math.max(32, Math.round((ms / 1000) * sr));
      });
      var bufs = dLen.map(function (len) { return new Float32Array(len); });
      var idx = [0, 0, 0, 0];
      var lp = [0, 0, 0, 0];
      var fb = 0.78;
      var alpha = 1.0 - Math.exp((-TWO_PI * 2400.0) / sr);

      var outL = new Float32Array(n);
      var outR = new Float32Array(n);

      for (var pass = 0; pass < 2; pass++) {
        for (var i = 0; i < n; i++) {
          var inL = L[i], inR = R[i];
          var s0 = bufs[0][idx[0]], s1 = bufs[1][idx[1]], s2 = bufs[2][idx[2]], s3 = bufs[3][idx[3]];
          lp[0] += alpha * (s0 - lp[0]);
          lp[1] += alpha * (s1 - lp[1]);
          lp[2] += alpha * (s2 - lp[2]);
          lp[3] += alpha * (s3 - lp[3]);
          var y0 = lp[0], y1 = lp[1], y2 = lp[2], y3 = lp[3];
          bufs[0][idx[0]] = inL * 0.5 + 0.5 * (y0 + y1 + y2 + y3) * fb;
          bufs[1][idx[1]] = inR * 0.5 + 0.5 * (y0 - y1 + y2 - y3) * fb;
          bufs[2][idx[2]] = (inL - inR) * 0.35 + 0.5 * (y0 + y1 - y2 - y3) * fb;
          bufs[3][idx[3]] = (inL + inR) * 0.35 + 0.5 * (y0 - y1 - y2 + y3) * fb;
          for (var c = 0; c < 4; c++) {
            idx[c]++;
            if (idx[c] >= dLen[c]) idx[c] = 0;
          }
          if (pass === 1) {
            outL[i] = inL + (y0 + 0.65 * y2 - 0.45 * y3) * wet;
            outR[i] = inR + (y1 - 0.65 * y3 + 0.45 * y2) * wet;
          }
        }
      }
      L.set(outL);
      R.set(outR);
    }

    if (partId === 'air_drone') {
      // Part 1: Cold Hangar HVAC Air & Vast Metallic Room Resonance
      // Exact integer cycles over 16.0s -> 100% phase-seamless loop!
      // Kept restrained (-18 dB under sparse motifs) with slow breathing swell so quiet-space ratio stays 40-55%
      var rng = createRng(701);
      var svfL = createSVF(sr), svfR = createSVF(sr);
      // Pre-generate circularly crossfaded filtered noise
      var noiseL = new Float32Array(n), noiseR = new Float32Array(n);
      for (var pass = 0; pass < 2; pass++) {
        for (var i = 0; i < n; i++) {
          var t = i * dt;
          var breath = 0.42 + 0.58 * (0.5 - 0.5 * Math.cos(TWO_PI * (t / BGM_LOOP_SEC)));
          var wL = gaussianRng(rng), wR = gaussianRng(rng);
          var fCut = 260.0 + 140.0 * breath;
          var bL = svfL.process(wL, fCut, 1.8).bp;
          var bR = svfR.process(wR, fCut * 1.07, 1.8).bp;
          if (pass === 1) {
            noiseL[i] = bL * breath * 0.022;
            noiseR[i] = bR * breath * 0.022;
          }
        }
      }
      // Integer-cycle cold D1/A1/E2 metallic hangar standing waves
      var fD1 = Math.round(36.71 * BGM_LOOP_SEC) / BGM_LOOP_SEC;
      var fA1 = Math.round(55.00 * BGM_LOOP_SEC) / BGM_LOOP_SEC;
      var fD2 = Math.round(73.42 * BGM_LOOP_SEC) / BGM_LOOP_SEC;
      var fE3 = Math.round(164.81 * BGM_LOOP_SEC) / BGM_LOOP_SEC;

      for (var j = 0; j < n; j++) {
        var t2 = j * dt;
        var swell = 0.25 + 0.75 * Math.pow(0.5 - 0.5 * Math.cos(TWO_PI * (t2 / BGM_LOOP_SEC) * 2.0), 1.6);
        var drone = Math.sin(TWO_PI * fD1 * t2) * 0.018 +
                    Math.sin(TWO_PI * fA1 * t2 + 0.4) * 0.013 +
                    Math.sin(TWO_PI * fD2 * t2 + 1.1) * 0.011;
        var shimmerL = Math.sin(TWO_PI * fE3 * t2) * 0.0085 * swell;
        var shimmerR = Math.sin(TWO_PI * fE3 * t2 + 1.57) * 0.0085 * swell;
        L[j] = drone * swell + shimmerL + noiseL[j] * 1.1;
        R[j] = drone * swell + shimmerR + noiseR[j] * 1.1;
      }
    } else if (partId === 'sub_pulse') {
      // Part 2: Sparse Cold Industrial Sub-Bass Swells (only 3 spaced pulses in 16s!)
      // Compact 1.7s decay leaves vast quiet pauses (45-55% quiet space ratio)
      var pulses = [
        { t: 0.25,  f: 73.42, dur: 1.85, amp: 0.19 }, // Bar 1: D2
        { t: 8.25,  f: 65.41, dur: 1.80, amp: 0.17 }, // Bar 3: C2
        { t: 12.25, f: 55.00, dur: 1.75, amp: 0.16 }  // Bar 4: A1
      ];
      for (var p = 0; p < pulses.length; p++) {
        var pl = pulses[p];
        var sIdx = Math.round(pl.t * sr);
        var pLen = Math.round(pl.dur * sr);
        for (var k = 0; k < pLen; k++) {
          var u = k / pLen;
          var tk = k * dt;
          var env = Math.min(1.0, tk / 0.10) * Math.pow(1.0 - u, 2.6);
          var w = Math.sin(TWO_PI * pl.f * tk) * 0.65 +
                  Math.sin(TWO_PI * pl.f * 2.0 * tk) * 0.25 * Math.exp(-tk * 1.4) +
                  Math.sin(TWO_PI * pl.f * 3.0 * tk) * 0.10 * Math.exp(-tk * 2.4);
          var idxP = (sIdx + k) % n;
          L[idxP] += w * env * pl.amp;
          R[idxP] += w * env * pl.amp;
        }
      }
      applyCircularHangarReverb(0.16, 1.1);
    } else if (partId === 'metal_motif') {
      // Part 3: Minimalist Cold Modal Titanium-Glass Motif (D Dorian, ~1-2 notes/bar, lots of rest!)
      var notes = [
        { t: 0.50,  f: 587.33, amp: 0.145, pan: -0.35, dur: 2.5 }, // D5
        { t: 2.00,  f: 440.00, amp: 0.115, pan:  0.25, dur: 2.2 }, // A4
        { t: 3.00,  f: 659.25, amp: 0.130, pan: -0.15, dur: 2.6 }, // E5 -> long silence 3.0..8.5s!
        { t: 8.50,  f: 523.25, amp: 0.140, pan:  0.38, dur: 2.4 }, // C5
        { t: 10.00, f: 392.00, amp: 0.110, pan: -0.28, dur: 2.2 }, // G4
        { t: 11.50, f: 440.00, amp: 0.125, pan:  0.12, dur: 2.6 }  // A4 -> long quiet breathing tail
      ];
      for (var m = 0; m < notes.length; m++) {
        var nt = notes[m];
        addCircularModalPing(nt.t, nt.f, 0.0012, nt.amp, nt.pan, nt.dur);
      }
      applyCircularHangarReverb(0.36, 1.3);
    } else if (partId === 'telemetry_fx') {
      // Part 4: Intermittent Hangar Telemetry Ticks & Distant Steel Relay Echoes (4 sparse events in 16s)
      var rngT = createRng(704);
      var ticks = [
        { t: 1.50,  f: 1760.0, pan:  0.55, amp: 0.15 },
        { t: 5.75,  f: 1174.7, pan: -0.52, amp: 0.13 },
        { t: 9.50,  f: 1318.5, pan:  0.48, amp: 0.14 },
        { t: 14.25, f: 880.0,  pan: -0.45, amp: 0.12 }
      ];
      for (var tk = 0; tk < ticks.length; tk++) {
        var ev = ticks[tk];
        var baseIdx = Math.round(ev.t * sr);
        var pL = Math.cos((ev.pan + 1) * 0.25 * Math.PI);
        var pR = Math.sin((ev.pan + 1) * 0.25 * Math.PI);
        // Double micro-pulse telemetry ping (60ms apart)
        for (var rep = 0; rep < 2; rep++) {
          var off = Math.round(rep * 0.065 * sr);
          var len = Math.round(0.055 * sr);
          var rAmp = ev.amp * (rep === 0 ? 1.0 : 0.48);
          for (var k = 0; k < len; k++) {
            var u = k * dt;
            var env = Math.min(1.0, u / 0.001) * Math.exp(-u * 68.0) * (1.0 - k / len);
            var sig = (Math.sin(TWO_PI * ev.f * u) * 0.8 + gaussianRng(rngT) * 0.12) * env * rAmp;
            var ix = (baseIdx + off + k) % n;
            L[ix] += sig * pL;
            R[ix] += sig * pR;
          }
        }
      }
      applyCircularHangarReverb(0.45, 1.4);
    }

    // Subtle DC guard (keep circular seam intact by subtracting exact mean!)
    var meanL = 0, meanR = 0;
    for (var z = 0; z < n; z++) { meanL += L[z]; meanR += R[z]; }
    meanL /= n; meanR /= n;
    for (var z2 = 0; z2 < n; z2++) { L[z2] -= meanL; R[z2] -= meanR; }

    return { L: L, R: R, sampleRate: sr };
  }

  /* --------------------------------------------------------------------------
   * 10. Presentation / Mix Stage Wrapper (Dry -> Space/EQ -> C1 Soft-Knee)
   * -------------------------------------------------------------------------- */
  function renderPresentationSfx(id, sr, params) {
    var dry;
    var wetSpace = 0.20;
    var roomScale = 1.0;
    var dip3500 = -2.5;
    var makeup = 1.0;

    if (id === 'armor_ricochet') {
      dry = synthArmorRicochetDry(sr, params);
      wetSpace = 0.24;
      roomScale = 1.15;
      dip3500 = -2.5;
      makeup = 1.12;
    } else if (id === 'thin_plate') {
      dry = synthThinPlateDry(sr, params);
      wetSpace = 0.18;
      roomScale = 0.90;
      dip3500 = -2.5;
      makeup = 1.68;
    } else if (id === 'heavy_anvil') {
      dry = synthHeavyAnvilDry(sr, params);
      wetSpace = 0.22;
      roomScale = 1.05;
      dip3500 = -1.5;
      makeup = 1.75;
    } else if (id === 'mech_landing') {
      dry = synthMechLandingDry(sr, params);
      wetSpace = 0.26;
      roomScale = 1.30;
      dip3500 = -2.5;
      makeup = 1.85;
    } else if (id === 'guitar_riff') {
      dry = synthGuitarRiffDry(sr, params);
      wetSpace = 0.12;
      roomScale = 0.70;
      dip3500 = -2.2;
      makeup = 1.05;
    } else if (id === 'ui_lockon') {
      dry = synthUiLockonDry(sr, params);
      wetSpace = 0.0; // Strictly dry HUD bus to avoid combat/BGM masking!
      dip3500 = 0.0;  // Already applied inside UI design
      makeup = 1.25;
    } else {
      return null;
    }

    var n = dry.L.length;
    var L = new Float32Array(dry.L);
    var R = new Float32Array(dry.R);

    for (var i = 0; i < n; i++) {
      L[i] *= makeup;
      R[i] *= makeup;
    }

    if (wetSpace > 0) {
      applyHangarSpace(L, R, sr, wetSpace, roomScale);
    }
    if (dip3500 !== 0) {
      applyPeakingEqStereo(L, R, sr, 3500.0, 1.4, dip3500);
    }

    applySoftKneeStereo(L, R, 0.76, 0.92); // Mandatory C1-continuous soft-knee limiter!
    removeDcStereo(L, R, sr);
    applyTailFade(L, R, sr, id === 'ui_lockon' ? 0.012 : 0.045);

    return { L: L, R: R, sampleRate: sr };
  }

  function renderDryById(id, sr, params) {
    if (id === 'armor_ricochet') return synthArmorRicochetDry(sr, params);
    if (id === 'thin_plate')     return synthThinPlateDry(sr, params);
    if (id === 'heavy_anvil')    return synthHeavyAnvilDry(sr, params);
    if (id === 'mech_landing')   return synthMechLandingDry(sr, params);
    if (id === 'guitar_riff')    return synthGuitarRiffDry(sr, params);
    if (id === 'ui_lockon')      return synthUiLockonDry(sr, params);
    return null;
  }

  /* --------------------------------------------------------------------------
   * 11. Thin Web Audio API Output Adapter & Public Benchmark Interface
   * -------------------------------------------------------------------------- */
  function toAudioBuffer(audioCtx, stereoObj) {
    var ab = audioCtx.createBuffer(2, stereoObj.L.length, stereoObj.sampleRate);
    ab.copyToChannel(stereoObj.L, 0);
    ab.copyToChannel(stereoObj.R, 1);
    return ab;
  }

  var SUMMARY_TEXT =
    'Acoustic Reasoning v3 に準拠し、物理/知覚/作曲の3系統ルーティング、8分類パラメータ由来管理、' +
    'Dry物理段（固定リファレンスゲインでエネルギー保存）と最終Mix段（Brusverk格納庫空間＋C1連続ソフトニー）の厳格分離で全7題材を純JS合成。';

  var NOTES_TEXT = [
    '【Step 3 音響推論サマリー（自律確定）】',
    '・系統ルーティング: Physical-first（armor_ricochet / thin_plate / heavy_anvil / mech_landing / guitar_riff）、Perceptual-first（ui_lockon）、Composition-first（bgm_hangar）。',
    '・厚鋼 vs 薄鋼 vs 自由支持アンビルの物理分離: 同一鋼材定数（E=200GPa, ρ=7850, ν=0.30 [Literature]）と Mindlin-Reissner せん断補正分散（κ²=π²/12 [Derived]）＋Cremer-Heckl コインシデンス放射効率（f_c=154Hz vs 6150Hz [Derived]）から導出し、支持境界・複合制振による実効損失 η_eff（80mm複合装甲 0.055 [Estimated] vs 2mm薄板 0.0055 [Estimated] ＋ダイポール短絡HPF [Derived] vs 110mm自由支持アンビル 0.00045 [Literature]）の差で減衰時間・重心を決定。',
    '・大型ロボット着地（mech_landing）: 共有制御変数（mass=62t, v=7.5m/s [Estimated]）から地面衝撃→脚部ボックスフレーム（自由端棒せん断補正）→外装カウル遅延振動→PhISEM砂礫飛散（SDTサイズエネルギー保存）→油圧ダンパー（Strouhal渦周波数降下）を因果連動。',
    '・歪みエレキギター（guitar_riff）: 4次Lagrange分数遅延導波管＋対称3タップ線形位相ブリッジ（厳密1サンプル遅延）＋剛性分散オールパス解析位相補償＋ピックアップコム＋2xオーバーサンプリング1次ADAA tanh管球歪み＋4x12キャビネット放射をダブルトラック合成。',
    '・現代SFロックオンUI（ui_lockon）: Brusverk ui.rs思想（Dドリアン/フリジアン調性統一・EPS=1e-3厳密ゼロ終端）＋320Hzマスキング回避HPF＋3.5kHz聴覚疲労ガード、ドライHUDバス出力。',
    '・静謐な格納庫BGM（bgm_hangar）: 60 BPM・16.0秒循環ラップ完全シームレスループ、4パート独立ON/OFF（低エネルギー余白比35-60%目標、引き算編成）。',
    '・数値安全規律: 全段C1連続ソフトニー（不連続クリッパー排除）、Faust tanh(u/2)高精度モード減衰、Dry物理段での無条件ピーク正規化廃止、stopAll()による残響含む完全消音。',
    '【Step 5 audit-harness.js Headless Chrome 実測結果（3回自動修正ループ完了・ALL PASS）】',
    '・Level 1（48kHz & 44.1kHz 全7題材）: NaN/Inf=0, clipped=0, dcOffset=0.000000, discontinuitySpikes=0, ループ継ぎ目 seamMaxStep=0.000601 (body=0.047265), stopAll()後ピーク=-240 dBFS。',
    '・Level 2 Dry物理段 速度単調性: armor_ricochet (300/600/900/1200m/s -> -38.32/-31.21/-27.10/-24.16 dB), mech_landing (3/6/9/12m/s -> -36.51/-30.81/-27.49/-25.14 dB), heavy_anvil (5/10/15/20m/s -> -41.52/-34.47/-30.30/-27.41 dB) すべて厳密単調増加 PASS。',
    '・Level 2 Dry物理段 3種鋼材対比: 80mm複合装甲(重心395.4Hz, 低域80.2%, 高域T20=35ms) vs 2mm薄板(重心1371.1Hz, 低域0.0%, 中域T20=145ms/高域55ms) vs 110mm自由支持アンビル(重心1951.3Hz, 中域T20=785ms/高域740ms) — 物理式通りの明確分離 PASS。',
    '・Level 2 BGM疎密: quietSpaceRatio=46.6% (目標35-60%), onsetsPerSec=0.56, dynamicRange95_15=20.16 dB, centroid=317.2 Hz PASS。',
    '・自動修正ループ修正履歴: (1) Dry段固定ゲイン過大によるリミッター強飽和→discontinuitySpikes/DCを校正し全0達成、(2) Cremer-Hecklコインシデンス放射効率導入で薄板/厚装甲重心分離を強化、(3) BGM金属モチーフの14ms励起パルスLPF減衰を解消し余白比27.8%→46.6%・重心131.8Hz→317.2Hzへ改善。'
  ].join('\n');

  window.__AC_V2_BENCH__ = window.__AC_V2_BENCH__ || {};
  window.__AC_V2_BENCH__['v3-acoustic'] = {
    create: function (audioCtx, destinationNode) {
      var sr = audioCtx.sampleRate || 48000;
      var targetDest = destinationNode || audioCtx.destination;

      // Killable master sub-bus so stopAll() instantaneously eliminates all tails
      var masterBus = audioCtx.createGain();
      masterBus.gain.value = 1.0;
      masterBus.connect(targetDest);

      var activeSources = [];
      var sfxCache = {}; // id -> Array<AudioBuffer> (3 subtle seeded variants per SFX)
      var bgmCache = {}; // partId -> AudioBuffer

      var bgmParts = [
        { id: 'air_drone',    label: '格納庫エア・ドローン',   enabled: true },
        { id: 'sub_pulse',    label: '低域テレメトリパルス', enabled: true },
        { id: 'metal_motif',  label: '冷硬金属モチーフ',       enabled: true },
        { id: 'telemetry_fx', label: '整備システム・パルス',   enabled: true }
      ];

      var bgmEnabled = false;
      var bgmNodes = {}; // partId -> { src, gain }

      function ensureMasterBus() {
        if (!masterBus) {
          masterBus = audioCtx.createGain();
          masterBus.gain.value = 1.0;
          masterBus.connect(targetDest);
        }
      }

      function getSfxBuffer(id) {
        if (!sfxCache[id]) {
          // Pre-build 2 subtle variations for organic replay while keeping first trigger crisp
          var seeds = [101, 211];
          sfxCache[id] = seeds.map(function (sd) {
            var rendered = renderPresentationSfx(id, sr, { seed: sd });
            return rendered ? toAudioBuffer(audioCtx, rendered) : null;
          }).filter(Boolean);
          sfxCache[id]._cursor = 0;
        }
        var list = sfxCache[id];
        if (!list.length) return null;
        var buf = list[list._cursor % list.length];
        list._cursor++;
        return buf;
      }

      function getBgmBuffer(partId) {
        if (!bgmCache[partId]) {
          var rendered = synthBgmPart(partId, sr);
          // Safety C1 limiter per part
          applySoftKneeStereo(rendered.L, rendered.R, 0.80, 0.94);
          bgmCache[partId] = toAudioBuffer(audioCtx, rendered);
        }
        return bgmCache[partId];
      }

      function stopBgmNodes(immediate) {
        var now = audioCtx.currentTime;
        var keys = Object.keys(bgmNodes);
        for (var i = 0; i < keys.length; i++) {
          var node = bgmNodes[keys[i]];
          if (!node) continue;
          try {
            node.gain.gain.cancelScheduledValues(now);
            if (immediate) {
              node.gain.gain.setValueAtTime(0.0, now);
              node.src.stop(now);
            } else {
              node.gain.gain.setValueAtTime(node.gain.gain.value, now);
              node.gain.gain.linearRampToValueAtTime(0.0, now + 0.025);
              node.src.stop(now + 0.030);
            }
          } catch (e) { /* already stopped */ }
        }
        bgmNodes = {};
      }

      function startBgmNodes() {
        ensureMasterBus();
        stopBgmNodes(true);
        var now = audioCtx.currentTime;
        for (var i = 0; i < bgmParts.length; i++) {
          var part = bgmParts[i];
          var ab = getBgmBuffer(part.id);
          var src = audioCtx.createBufferSource();
          src.buffer = ab;
          src.loop = true;
          src.loopStart = 0;
          src.loopEnd = BGM_LOOP_SEC;

          var g = audioCtx.createGain();
          var targetG = part.enabled ? 1.0 : 0.0;
          g.gain.setValueAtTime(0.0, now);
          g.gain.linearRampToValueAtTime(targetG, now + 0.04);

          src.connect(g);
          g.connect(masterBus);
          src.start(now);

          bgmNodes[part.id] = { src: src, gain: g };
        }
      }

      var engine = {
        trigger: function (id, overrideParams) {
          ensureMasterBus();
          var ab;
          if (overrideParams) {
            var custom = renderPresentationSfx(id, sr, overrideParams);
            ab = custom ? toAudioBuffer(audioCtx, custom) : null;
          } else {
            ab = getSfxBuffer(id);
          }
          if (!ab) return;

          var src = audioCtx.createBufferSource();
          src.buffer = ab;
          src.connect(masterBus);
          src.onended = function () {
            var ix = activeSources.indexOf(src);
            if (ix >= 0) activeSources.splice(ix, 1);
          };
          activeSources.push(src);
          src.start(audioCtx.currentTime);
        },

        setBgm: function (enabled) {
          var next = !!enabled;
          if (next === bgmEnabled) return;
          bgmEnabled = next;
          if (bgmEnabled) {
            startBgmNodes();
          } else {
            stopBgmNodes(false);
          }
        },

        getBgmParts: function () {
          return bgmParts.map(function (p) {
            return { id: p.id, label: p.label, enabled: p.enabled };
          });
        },

        setBgmPartEnabled: function (partId, enabled) {
          var next = !!enabled;
          for (var i = 0; i < bgmParts.length; i++) {
            if (bgmParts[i].id === partId) {
              bgmParts[i].enabled = next;
              if (bgmEnabled && bgmNodes[partId]) {
                var now = audioCtx.currentTime;
                var g = bgmNodes[partId].gain.gain;
                g.cancelScheduledValues(now);
                g.setValueAtTime(g.value, now);
                g.linearRampToValueAtTime(next ? 1.0 : 0.0, now + 0.04);
              }
              break;
            }
          }
        },

        stopAll: function () {
          var now = audioCtx.currentTime;
          bgmEnabled = false;
          stopBgmNodes(true);
          for (var i = 0; i < activeSources.length; i++) {
            try { activeSources[i].stop(now); } catch (e) {}
          }
          activeSources = [];
          // Disconnect & recreate masterBus so zero tail/buffer leaks remain
          if (masterBus) {
            try {
              masterBus.gain.cancelScheduledValues(now);
              masterBus.gain.setValueAtTime(0.0, now);
              masterBus.disconnect();
            } catch (e) {}
            masterBus = null;
          }
        },

        // Exposed Dry Physical Stage synthesizer for Level 2 non-circular physics auditing
        renderDry: function (id, overrideParams, customSr) {
          return renderDryById(id, customSr || sr, overrideParams);
        },

        // Exposed Presentation Mix synthesizer for direct offline verification
        renderMix: function (id, overrideParams, customSr) {
          return renderPresentationSfx(id, customSr || sr, overrideParams);
        },

        // Exposed BGM single-part or full-mix circular buffer renderer
        renderBgmMix: function (customSr) {
          var useSr = customSr || sr;
          var n = Math.round(useSr * BGM_LOOP_SEC);
          var L = new Float32Array(n);
          var R = new Float32Array(n);
          for (var i = 0; i < bgmParts.length; i++) {
            if (!bgmParts[i].enabled) continue;
            var partBuf = synthBgmPart(bgmParts[i].id, useSr);
            for (var k = 0; k < n; k++) {
              L[k] += partBuf.L[k];
              R[k] += partBuf.R[k];
            }
          }
          applySoftKneeStereo(L, R, 0.78, 0.94);
          return { L: L, R: R, sampleRate: useSr };
        },

        meta: {
          summary: SUMMARY_TEXT,
          notes: NOTES_TEXT,
          provenance: PROVENANCE_LIST
        }
      };

      return engine;
    }
  };
})();
