(function () {
  'use strict';

  window.__AC_ENGINES__ = window.__AC_ENGINES__ || {};

  // ============================================================================
  // Utility: MIDI <-> Frequency & Deterministic PRNG
  // ============================================================================
  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function createRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // ============================================================================
  // Buffer & Waveshaper Factories (Pure Web Audio, Zero External Assets)
  // ============================================================================
  function createWhiteNoiseBuffer(audioCtx, durationSec) {
    var sr = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sr * durationSec));
    var buf = audioCtx.createBuffer(2, length, sr);
    var rand = createRng(0xA17C0DE1);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      for (var i = 0; i < length; i++) {
        data[i] = rand() * 2 - 1;
      }
    }
    return buf;
  }

  function createPinkNoiseBuffer(audioCtx, durationSec) {
    var sr = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sr * durationSec));
    var buf = audioCtx.createBuffer(2, length, sr);
    var rand = createRng(0x5F3759DF);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var i = 0; i < length; i++) {
        var white = rand() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  function createImpulseResponse(audioCtx, durationSec, decay, darkness, seed) {
    var sr = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sr * durationSec));
    var buf = audioCtx.createBuffer(2, length, sr);
    var rand = createRng(seed);
    var earlyTaps = [0.011, 0.023, 0.037, 0.053, 0.071];
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      var lp = 0;
      var coeff = Math.max(0.05, Math.min(0.95, darkness));
      for (var i = 0; i < length; i++) {
        var t = i / length;
        var env = Math.pow(1 - t, decay);
        var white = rand() * 2 - 1;
        lp = lp + coeff * (white - lp);
        // Subtle metallic pre-delay swell + dark tail
        var sample = lp * env * 0.65;
        if (i < sr * 0.08) {
          sample *= (i / (sr * 0.015) < 1 ? i / (sr * 0.015) : 1);
        }
        data[i] = sample;
      }
      // Inject discrete metallic hangar early reflections
      for (var k = 0; k < earlyTaps.length; k++) {
        var idx = Math.floor((earlyTaps[k] + ch * 0.0045) * sr);
        if (idx < length) {
          data[idx] += (k % 2 === 0 ? 1 : -1) * (0.35 / (k + 1));
        }
      }
    }
    return buf;
  }

  function tanh(x) {
    if (x > 20) return 1;
    if (x < -20) return -1;
    var e = Math.exp(2 * x);
    return (e - 1) / (e + 1);
  }

  function createDriveCurve(amount) {
    var n = 1024;
    var curve = new Float32Array(n);
    var k = typeof amount === 'number' ? amount : 20;
    var norm = tanh(1 + k * 0.12);
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / n - 1;
      curve[i] = tanh(x * (1 + k * 0.12)) / norm;
    }
    return curve;
  }

  function createHardIndustrialCurve(drive) {
    var n = 1024;
    var curve = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = ((i * 2) / n - 1) * drive;
      // Asymmetric saturation for gritty industrial bass / drums
      var y = x >= 0 ? tanh(x * 1.15) : tanh(x * 0.9) * 0.95;
      curve[i] = Math.max(-0.98, Math.min(0.98, y));
    }
    return curve;
  }

  // ============================================================================
  // Musical Definitions (16-Bar Loops = 256 Sixteenth Steps per Track)
  // ============================================================================

  // --- TRACK 1: DAILY (Hangar / Assembly / Briefing) ---
  // Key: F# Minor (86 BPM), 8 chords x 2 bars = 16 bars
  var DAILY_CHORDS = [
    { bass: 30, notes: [54, 57, 61, 64, 68] }, // F#m9 (F#1)
    { bass: 26, notes: [50, 54, 57, 61, 68] }, // Dmaj7(#11) (D1)
    { bass: 35, notes: [47, 50, 54, 57, 61] }, // Bm9 (B1)
    { bass: 37, notes: [49, 54, 56, 59, 64] }, // C#m7sus4 (C#2)
    { bass: 30, notes: [54, 57, 61, 64, 68] }, // F#m9 (F#1)
    { bass: 28, notes: [52, 56, 59, 63, 66] }, // Emaj9 (E1)
    { bass: 26, notes: [50, 54, 57, 61, 64] }, // Dmaj9 (D1)
    { bass: 37, notes: [49, 52, 56, 59, 61] }  // C#m7 (C#2)
  ];

  // Sparse melancholic motif across 2-bar (32-step) cycles (indices into chord + offsets)
  var DAILY_ARP_A = {
    0: 73, 3: 69, 6: 68, 10: 66, 14: 64,
    18: 61, 22: 64, 26: 68, 30: 69
  };
  var DAILY_ARP_B = {
    0: 76, 3: 73, 6: 71, 10: 68, 14: 66,
    18: 64, 22: 66, 26: 68, 30: 73
  };
  // Upper lonely lead in Bars 9-16 (barOffset 0..7 -> stepInBar -> midi)
  var DAILY_MELODY_B = [
    { 0: 81, 6: 80, 12: 78 },      // Bar 9
    { 2: 76, 10: 73 },             // Bar 10
    { 0: 75, 6: 76, 12: 80 },      // Bar 11
    { 4: 78, 12: 76 },             // Bar 12
    { 0: 78, 6: 76, 12: 73 },      // Bar 13
    { 2: 71, 8: 73, 14: 76 },      // Bar 14
    { 0: 73, 8: 71 },              // Bar 15
    { 0: 68, 6: 71, 12: 73 }       // Bar 16 -> resolves cleanly to F#
  ];

  // --- TRACK 2: EXPLORE (Mission Infiltration / Vast Desolate Facility) ---
  // Key: D Phrygian / D Minor (116 BPM), 16 bars
  var EXPLORE_BARS = [
    // Bars 1-4: Cold D Phrygian pedal & creeping unease
    { root: 38, pad: [50, 57, 62, 65], ost: [50, 53, 51, 50, 57, 55, 53, 51] }, // Dm
    { root: 38, pad: [50, 55, 63, 67], ost: [50, 51, 55, 51, 58, 55, 53, 51] }, // Eb/D
    { root: 38, pad: [50, 57, 62, 64], ost: [50, 53, 57, 53, 58, 57, 53, 50] }, // Dm(add9)
    { root: 38, pad: [48, 55, 60, 63], ost: [48, 51, 55, 51, 58, 55, 53, 51] }, // Cm/D
    // Bars 5-8: Shifting tension
    { root: 34, pad: [46, 53, 58, 62], ost: [46, 50, 53, 50, 57, 53, 50, 48] }, // Bbmaj7
    { root: 31, pad: [43, 50, 55, 58], ost: [43, 46, 50, 53, 55, 53, 50, 46] }, // Gm9
    { root: 39, pad: [51, 55, 58, 62], ost: [51, 55, 58, 55, 62, 58, 55, 51] }, // Ebmaj7
    { root: 33, pad: [45, 50, 52, 58], ost: [45, 50, 52, 57, 58, 57, 52, 50] }, // Asus4(b9)
    // Bars 9-12: Deeper facility sector (higher intensity)
    { root: 38, pad: [50, 57, 62, 65], ost: [50, 53, 57, 53, 62, 57, 53, 51] }, // Dm
    { root: 39, pad: [51, 58, 63, 67], ost: [51, 55, 58, 55, 63, 58, 55, 51] }, // Eb
    { root: 41, pad: [53, 57, 60, 64], ost: [53, 57, 60, 57, 64, 60, 57, 53] }, // Fmaj7
    { root: 36, pad: [48, 55, 58, 63], ost: [48, 51, 55, 58, 60, 58, 55, 51] }, // Cm7
    // Bars 13-16: Escalation & Phrygian pull back to D
    { root: 34, pad: [46, 53, 58, 62], ost: [46, 50, 53, 58, 62, 58, 53, 50] }, // Bbmaj7
    { root: 32, pad: [44, 51, 56, 60], ost: [44, 48, 51, 56, 60, 56, 51, 48] }, // Abmaj7
    { root: 31, pad: [43, 50, 55, 58], ost: [43, 46, 50, 55, 58, 55, 50, 46] }, // Gm7
    { root: 33, pad: [45, 52, 55, 58], ost: [45, 49, 52, 55, 58, 55, 52, 49] }  // A7(b9)
  ];

  // Sonar pings & eerie cold lead phrases for Explore
  var EXPLORE_SONAR = {
    0: 81,  // Bar 1: A5
    2: 82,  // Bar 3: Bb5
    4: 86,  // Bar 5: D6
    7: 85,  // Bar 8: C#6 (ominous)
    8: 81,  // Bar 9: A5
    11: 87, // Bar 12: Eb6
    14: 82  // Bar 15: Bb5
  };

  var EXPLORE_LEAD_B = [
    // Bars 9-16 (index 0..7): sparse Phrygian haunted melody
    { 0: { n: 69, d: 6 }, 8: { n: 70, d: 4 }, 12: { n: 69, d: 4 } },   // A4 - Bb4 - A4
    { 0: { n: 67, d: 8 }, 10: { n: 63, d: 6 } },                       // G4 - Eb4
    { 0: { n: 65, d: 6 }, 6: { n: 69, d: 6 }, 12: { n: 72, d: 4 } },   // F4 - A4 - C5
    { 0: { n: 70, d: 6 }, 8: { n: 67, d: 6 } },                        // Bb4 - G4
    { 0: { n: 74, d: 6 }, 6: { n: 72, d: 4 }, 10: { n: 70, d: 6 } },   // D5 - C5 - Bb4
    { 0: { n: 68, d: 8 }, 8: { n: 67, d: 6 } },                        // Ab4 - G4
    { 0: { n: 65, d: 6 }, 6: { n: 63, d: 4 }, 10: { n: 62, d: 6 } },   // F4 - Eb4 - D4
    { 0: { n: 64, d: 6 }, 6: { n: 61, d: 6 }, 12: { n: 64, d: 4 } }    // E4 - C#4 - E4 -> D
  ];

  // --- TRACK 3: BATTLE (AC Duel / High-Speed Heavy Boss Battle) ---
  // Key: E Minor / Phrygian Dominant tension (156 BPM), 16 bars
  var BATTLE_BARS = [
    // Section A1 (Bars 1-4): Relentless armored pursuit
    { root: 28, stab: [52, 59, 64], choir: [52, 59, 64], riff: [40, 40, 43, 40, 41, 40, 47, 45] }, // Em
    { root: 36, stab: [48, 55, 60], choir: [48, 55, 60], riff: [48, 48, 50, 48, 47, 48, 43, 45] }, // C
    { root: 38, stab: [50, 57, 62], choir: [50, 57, 62], riff: [50, 50, 52, 50, 48, 47, 45, 43] }, // D
    { root: 29, stab: [53, 59, 64], choir: [47, 54, 59], riff: [41, 41, 43, 45, 47, 45, 43, 41] }, // F/B Phrygian
    // Section A2 (Bars 5-8): Heavy assault
    { root: 28, stab: [52, 59, 67], choir: [52, 59, 67], riff: [40, 40, 43, 40, 45, 43, 41, 40] }, // Em
    { root: 31, stab: [55, 59, 62], choir: [55, 62, 67], riff: [43, 43, 47, 43, 45, 47, 50, 47] }, // G
    { root: 36, stab: [48, 55, 64], choir: [48, 55, 64], riff: [48, 48, 52, 48, 50, 48, 47, 45] }, // C
    { root: 35, stab: [47, 54, 63], choir: [47, 54, 63], riff: [47, 47, 51, 47, 52, 51, 47, 45] }, // B7
    // Section B1 (Bars 9-12): Boss Climax — Choir & Soaring Lead
    { root: 36, stab: [48, 55, 60, 64], choir: [48, 55, 60, 64], riff: [48, 55, 48, 52, 48, 55, 50, 48] }, // C
    { root: 38, stab: [50, 57, 62, 66], choir: [50, 57, 62, 66], riff: [50, 57, 50, 54, 50, 57, 52, 50] }, // D
    { root: 28, stab: [52, 59, 64, 67], choir: [52, 59, 64, 67], riff: [40, 47, 40, 43, 40, 47, 45, 43] }, // Em
    { root: 35, stab: [47, 54, 59, 62], choir: [47, 54, 59, 66], riff: [47, 54, 47, 50, 47, 54, 52, 50] }, // Bm
    // Section B2 (Bars 13-16): Tragic Peak & Slam into Bar 1
    { root: 36, stab: [48, 55, 60, 67], choir: [48, 55, 60, 67], riff: [48, 55, 52, 48, 55, 52, 50, 48] }, // C
    { root: 33, stab: [45, 52, 57, 64], choir: [45, 52, 57, 64], riff: [45, 52, 48, 45, 52, 48, 47, 45] }, // Am
    { root: 29, stab: [47, 53, 59, 64], choir: [47, 53, 59, 64], riff: [41, 47, 41, 45, 47, 52, 50, 47] }, // F/B
    { root: 35, stab: [47, 54, 63, 66], choir: [47, 54, 63, 69], riff: [47, 51, 54, 59, 57, 54, 51, 47] }  // B7(#9)
  ];

  // Lead melody across all 16 bars of Battle (bar 0..15 -> step -> { n: midi, d: 16th-steps, g?: glide })
  var BATTLE_LEAD = [
    // Bars 1-4: Urgent jagged AC riff-lead
    { 0: { n: 71, d: 3 }, 3: { n: 76, d: 3 }, 6: { n: 79, d: 4 }, 10: { n: 78, d: 3 }, 13: { n: 76, d: 3 } },
    { 0: { n: 72, d: 4 }, 4: { n: 71, d: 2 }, 6: { n: 67, d: 4 }, 10: { n: 69, d: 3 }, 13: { n: 71, d: 3 } },
    { 0: { n: 74, d: 3 }, 3: { n: 78, d: 3 }, 6: { n: 76, d: 4 }, 10: { n: 74, d: 3 }, 13: { n: 71, d: 3 } },
    { 0: { n: 72, d: 4 }, 4: { n: 71, d: 4 }, 8: { n: 69, d: 4 }, 12: { n: 65, d: 4 } },
    // Bars 5-8: Escalated response
    { 0: { n: 76, d: 3 }, 3: { n: 79, d: 3 }, 6: { n: 83, d: 4, g: true }, 10: { n: 81, d: 3 }, 13: { n: 79, d: 3 } },
    { 0: { n: 78, d: 4 }, 4: { n: 79, d: 4 }, 8: { n: 74, d: 4 }, 12: { n: 71, d: 4 } },
    { 0: { n: 76, d: 4 }, 4: { n: 74, d: 2 }, 6: { n: 72, d: 4 }, 10: { n: 71, d: 3 }, 13: { n: 72, d: 3 } },
    { 0: { n: 75, d: 6 }, 6: { n: 78, d: 4, g: true }, 10: { n: 75, d: 3 }, 13: { n: 71, d: 3 } },
    // Bars 9-12: Soaring heroic-tragic chorus lead
    { 0: { n: 76, d: 6 }, 6: { n: 79, d: 4 }, 10: { n: 83, d: 6, g: true } },
    { 0: { n: 81, d: 6 }, 6: { n: 78, d: 4 }, 10: { n: 74, d: 6 } },
    { 0: { n: 76, d: 4 }, 4: { n: 79, d: 4 }, 8: { n: 83, d: 4, g: true }, 12: { n: 86, d: 4, g: true } },
    { 0: { n: 83, d: 8 }, 8: { n: 81, d: 4 }, 12: { n: 78, d: 4 } },
    // Bars 13-16: Climax peak & fierce drop back to Em
    { 0: { n: 84, d: 6, g: true }, 6: { n: 83, d: 4 }, 10: { n: 79, d: 6 } },
    { 0: { n: 81, d: 6 }, 6: { n: 79, d: 4 }, 10: { n: 76, d: 6 } },
    { 0: { n: 77, d: 4 }, 4: { n: 76, d: 4 }, 8: { n: 74, d: 4 }, 12: { n: 71, d: 4 } },
    { 0: { n: 75, d: 4 }, 4: { n: 78, d: 4 }, 8: { n: 83, d: 4, g: true }, 12: { n: 87, d: 4, g: true } }
  ];

  // ============================================================================
  // Part Metadata per Track
  // ============================================================================
  var TRACK_PART_DEFS = {
    daily: [
      { id: 'drone', label: 'ハンガー環境ドローン' },
      { id: 'drums', label: 'ミニマル機械ビート' },
      { id: 'bass', label: 'サブベース・パルス' },
      { id: 'chords', label: 'コールドFM和音＆パッド' },
      { id: 'arp', label: '哀愁アルペジオ＆モチーフ' }
    ],
    explore: [
      { id: 'ambience', label: '荒廃施設アンビエンス' },
      { id: 'drums', label: 'ステルス・インダストリアル' },
      { id: 'bass', label: 'パルス・リースベース' },
      { id: 'ostinato', label: '緊張オスティナート' },
      { id: 'fxLead', label: 'ソナー＆不穏リード' }
    ],
    battle: [
      { id: 'drums', label: '高速ブレイク＆重打撃' },
      { id: 'bass', label: '重歪みリース＆サブ' },
      { id: 'riff', label: '攻撃リフ＆金属スタブ' },
      { id: 'lead', label: '哀愁ハイテンション・リード' },
      { id: 'choir', label: 'ダーク・フォルマントパッド' }
    ]
  };

  var TRACK_CONFIG = {
    daily: { bpm: 86, totalSteps: 256 },
    explore: { bpm: 116, totalSteps: 256 },
    battle: { bpm: 156, totalSteps: 256 }
  };

  // ============================================================================
  // Engine Factory
  // ============================================================================
  window.__AC_ENGINES__['bgm-baseline'] = {
    create: function (audioCtx, destinationNode) {
      if (!audioCtx || !destinationNode) {
        throw new Error('bgm-baseline requires valid audioCtx and destinationNode');
      }

      // Pre-computed shared buffers & waveshaper curves (allocated once per engine)
      var whiteNoiseBuf = createWhiteNoiseBuffer(audioCtx, 2.0);
      var pinkNoiseBuf = createPinkNoiseBuffer(audioCtx, 3.0);
      var hangarIR = createImpulseResponse(audioCtx, 2.4, 2.8, 0.35, 0x10203040);
      var arenaIR = createImpulseResponse(audioCtx, 1.35, 3.4, 0.48, 0x50607080);
      var softDriveCurve = createDriveCurve(16);
      var heavyDriveCurve = createHardIndustrialCurve(3.4);
      var drumPunchCurve = createHardIndustrialCurve(2.2);

      // Local bindings for module constants & helpers
      var m2f = midiToFreq;
      var trackConfig = TRACK_CONFIG;
      var dailyChords = DAILY_CHORDS;
      var dailyArpA = DAILY_ARP_A;
      var dailyArpB = DAILY_ARP_B;
      var dailyMelodyB = DAILY_MELODY_B;
      var exploreBars = EXPLORE_BARS;
      var exploreSonar = EXPLORE_SONAR;
      var exploreLeadB = EXPLORE_LEAD_B;
      var battleBars = BATTLE_BARS;
      var battleLead = BATTLE_LEAD;

      // Master Bus -> ALWAYS connected strictly to destinationNode
      var masterHighpass = audioCtx.createBiquadFilter();
      masterHighpass.type = 'highpass';
      masterHighpass.frequency.value = 26; // Keep sub clean, remove DC rumble

      var masterComp = audioCtx.createDynamicsCompressor();
      masterComp.threshold.value = -13;
      masterComp.knee.value = 10;
      masterComp.ratio.value = 4.2;
      masterComp.attack.value = 0.004;
      masterComp.release.value = 0.14;

      var masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.84;

      masterHighpass.connect(masterComp);
      masterComp.connect(masterGain);
      masterGain.connect(destinationNode);

      // Persistent part enabled states across track switches
      var partStates = {};
      for (var tId in TRACK_PART_DEFS) {
        if (Object.prototype.hasOwnProperty.call(TRACK_PART_DEFS, tId)) {
          partStates[tId] = {};
          var pList = TRACK_PART_DEFS[tId];
          for (var pi = 0; pi < pList.length; pi++) {
            partStates[tId][pList[pi].id] = true;
          }
        }
      }

      var currentSession = null;
      var sessionCounter = 0;

      // ========================================================================
      // Synthesis Primitives
      // ========================================================================
      function playKick(time, dest, opts) {
        opts = opts || {};
        var pitchStart = opts.pitchStart || 145;
        var pitchEnd = opts.pitchEnd || 42;
        var decay = opts.decay || 0.24;
        var vol = opts.vol || 0.7;
        var drive = opts.drive || false;
        var clickVol = opts.clickVol !== undefined ? opts.clickVol : 0.18;

        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(pitchStart, time);
        osc.frequency.exponentialRampToValueAtTime(pitchEnd, time + 0.055);
        osc.frequency.exponentialRampToValueAtTime(Math.max(28, pitchEnd * 0.82), time + decay);

        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        var outNode = dest;
        if (drive) {
          var shaper = audioCtx.createWaveShaper();
          shaper.curve = drumPunchCurve;
          shaper.connect(dest);
          outNode = shaper;
        }

        osc.connect(gain);
        gain.connect(outNode);
        osc.start(time);
        osc.stop(time + decay + 0.03);

        // Mechanical attack transient click
        if (clickVol > 0.001) {
          var cOsc = audioCtx.createOscillator();
          var cGain = audioCtx.createGain();
          cOsc.type = 'triangle';
          cOsc.frequency.setValueAtTime(opts.clickFreq || 1200, time);
          cOsc.frequency.exponentialRampToValueAtTime(160, time + 0.018);
          cGain.gain.setValueAtTime(clickVol * vol, time);
          cGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);
          cOsc.connect(cGain);
          cGain.connect(outNode);
          cOsc.start(time);
          cOsc.stop(time + 0.025);
        }
      }

      function playSnare(time, dest, revSend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.45;
        var decay = opts.decay || 0.18;
        var toneFreq = opts.toneFreq || 195;
        var noiseFreq = opts.noiseFreq || 2200;
        var metallic = opts.metallic || 0;

        // Body
        var body = audioCtx.createOscillator();
        var bodyGain = audioCtx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(toneFreq, time);
        body.frequency.exponentialRampToValueAtTime(toneFreq * 0.56, time + 0.07);
        bodyGain.gain.setValueAtTime(vol * 0.72, time);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + Math.min(0.11, decay));
        body.connect(bodyGain);
        bodyGain.connect(dest);
        body.start(time);
        body.stop(time + 0.13);

        // Filtered white noise burst
        var noise = audioCtx.createBufferSource();
        noise.buffer = whiteNoiseBuf;
        var hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = opts.hpFreq || 900;
        var bp = audioCtx.createBiquadFilter();
        bp.type = 'peaking';
        bp.frequency.value = noiseFreq;
        bp.Q.value = 1.4;
        bp.gain.value = 5;

        var nGain = audioCtx.createGain();
        nGain.gain.setValueAtTime(vol * 0.85, time);
        nGain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        noise.connect(hp);
        hp.connect(bp);
        bp.connect(nGain);
        nGain.connect(dest);

        if (revSend && opts.revAmt) {
          var rG = audioCtx.createGain();
          rG.gain.value = opts.revAmt;
          nGain.connect(rG);
          rG.connect(revSend);
        }

        noise.start(time, Math.abs((time * 7.13) % 1.2));
        noise.stop(time + decay + 0.03);

        // Industrial metallic snare ring
        if (metallic > 0) {
          var car = audioCtx.createOscillator();
          var mod = audioCtx.createOscillator();
          var modG = audioCtx.createGain();
          var mGain = audioCtx.createGain();
          car.type = 'sine';
          mod.type = 'square';
          car.frequency.value = opts.metalFreq || 540;
          mod.frequency.value = (opts.metalFreq || 540) * 1.414;
          modG.gain.setValueAtTime(420, time);
          modG.gain.exponentialRampToValueAtTime(20, time + decay * 0.8);
          mGain.gain.setValueAtTime(vol * metallic, time);
          mGain.gain.exponentialRampToValueAtTime(0.0001, time + decay * 0.85);
          mod.connect(modG);
          modG.connect(car.frequency);
          car.connect(mGain);
          mGain.connect(dest);
          car.start(time);
          mod.start(time);
          car.stop(time + decay + 0.02);
          mod.stop(time + decay + 0.02);
        }
      }

      function playHiHat(time, dest, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.16;
        var decay = opts.decay || 0.045;
        var hpFreq = opts.hpFreq || 6800;

        var noise = audioCtx.createBufferSource();
        noise.buffer = whiteNoiseBuf;
        var hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = hpFreq;
        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = opts.bpFreq || 9600;
        bp.Q.value = 1.2;

        var g = audioCtx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        noise.connect(hp);
        hp.connect(bp);
        bp.connect(g);
        g.connect(dest);

        noise.start(time, Math.abs((time * 13.37) % 1.4));
        noise.stop(time + decay + 0.02);
      }

      function playRimClick(time, dest, revSend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.22;
        var freq = opts.freq || 1180;

        var osc = audioCtx.createOscillator();
        var bp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, time);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.42, time + 0.018);

        bp.type = 'bandpass';
        bp.frequency.value = freq * 1.1;
        bp.Q.value = 3.2;

        g.gain.setValueAtTime(vol, time);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);

        osc.connect(bp);
        bp.connect(g);
        g.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          g.connect(rg);
          rg.connect(revSend);
        }

        osc.start(time);
        osc.stop(time + 0.04);
      }

      function playMetallicHit(time, dest, revSend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.24;
        var baseFreq = opts.freq || 390;
        var ratio = opts.ratio || 2.756;
        var decay = opts.decay || 0.55;

        var car = audioCtx.createOscillator();
        var mod = audioCtx.createOscillator();
        var modG = audioCtx.createGain();
        var bp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();

        car.type = 'sine';
        mod.type = 'sawtooth';
        car.frequency.value = baseFreq;
        mod.frequency.value = baseFreq * ratio;

        modG.gain.setValueAtTime(baseFreq * (opts.modIndex || 2.8), time);
        modG.gain.exponentialRampToValueAtTime(12, time + decay * 0.75);

        bp.type = 'bandpass';
        bp.frequency.value = opts.filterFreq || baseFreq * 2.2;
        bp.Q.value = opts.q || 2.4;

        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        mod.connect(modG);
        modG.connect(car.frequency);
        car.connect(bp);
        bp.connect(g);
        g.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          g.connect(rg);
          rg.connect(revSend);
        }

        car.start(time);
        mod.start(time);
        car.stop(time + decay + 0.04);
        mod.stop(time + decay + 0.04);
      }

      function playSubPulse(time, dur, freq, dest, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.38;

        var sub = audioCtx.createOscillator();
        var over = audioCtx.createOscillator();
        var overGain = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();

        sub.type = 'sine';
        over.type = 'triangle';
        sub.frequency.value = freq;
        over.frequency.value = freq * 2;
        overGain.gain.value = 0.22;

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(opts.cutoff || 280, time);
        lp.frequency.exponentialRampToValueAtTime(110, time + dur);

        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.015);
        g.gain.setValueAtTime(vol * 0.85, time + Math.max(0.02, dur * 0.65));
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        sub.connect(lp);
        over.connect(overGain);
        overGain.connect(lp);
        lp.connect(g);
        g.connect(dest);

        sub.start(time);
        over.start(time);
        sub.stop(time + dur + 0.04);
        over.stop(time + dur + 0.04);
      }

      function playReeseBass(time, dur, freq, dest, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.34;
        var detune = opts.detune || 11;
        var cutoffPeak = opts.cutoffPeak || 980;
        var cutoffBase = opts.cutoffBase || 170;
        var q = opts.q || 3.2;

        var osc1 = audioCtx.createOscillator();
        var osc2 = audioCtx.createOscillator();
        var sub = audioCtx.createOscillator();
        var subGain = audioCtx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        sub.type = 'sine';

        osc1.frequency.value = freq;
        osc2.frequency.value = freq;
        osc1.detune.value = -detune;
        osc2.detune.value = detune;
        sub.frequency.value = freq;
        subGain.gain.value = opts.subLevel !== undefined ? opts.subLevel : 0.65;

        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = q;
        lp.frequency.setValueAtTime(cutoffBase, time);
        lp.frequency.linearRampToValueAtTime(cutoffPeak, time + 0.018);
        lp.frequency.exponentialRampToValueAtTime(cutoffBase, time + Math.max(0.08, dur * 0.92));

        var g = audioCtx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.008);
        g.gain.setValueAtTime(vol * 0.88, time + Math.max(0.02, dur * 0.72));
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        var chain = lp;
        if (opts.heavyDrive) {
          var shaper = audioCtx.createWaveShaper();
          shaper.curve = heavyDriveCurve;
          var postLp = audioCtx.createBiquadFilter();
          postLp.type = 'lowpass';
          postLp.frequency.value = opts.postCutoff || 2200;
          lp.connect(shaper);
          shaper.connect(postLp);
          chain = postLp;
        } else if (opts.softDrive) {
          var sh = audioCtx.createWaveShaper();
          sh.curve = softDriveCurve;
          lp.connect(sh);
          chain = sh;
        }

        osc1.connect(lp);
        osc2.connect(lp);
        chain.connect(g);

        // Keep sub clean & punchy below distortion
        sub.connect(subGain);
        subGain.connect(g);
        g.connect(dest);

        osc1.start(time);
        osc2.start(time);
        sub.start(time);
        osc1.stop(time + dur + 0.04);
        osc2.stop(time + dur + 0.04);
        sub.stop(time + dur + 0.04);
      }

      function playColdFMChord(time, dur, midiNotes, dest, revSend, delaySend, opts) {
        opts = opts || {};
        var vol = (opts.vol || 0.16) / Math.sqrt(Math.max(1, midiNotes.length));
        var attack = opts.attack || 0.09;
        var release = opts.release || 0.7;
        var modRatio = opts.modRatio || 2.0;

        var chordBus = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(opts.cutoff || 2600, time);
        lp.frequency.exponentialRampToValueAtTime(opts.cutoffEnd || 900, time + dur + release);

        chordBus.gain.setValueAtTime(0.0001, time);
        chordBus.gain.linearRampToValueAtTime(1.0, time + attack);
        chordBus.gain.setValueAtTime(0.85, time + Math.max(attack + 0.02, dur * 0.75));
        chordBus.gain.exponentialRampToValueAtTime(0.0001, time + dur + release);

        chordBus.connect(lp);
        lp.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          lp.connect(rg);
          rg.connect(revSend);
        }
        if (delaySend && opts.delayAmt) {
          var dg = audioCtx.createGain();
          dg.gain.value = opts.delayAmt;
          lp.connect(dg);
          dg.connect(delaySend);
        }

        for (var i = 0; i < midiNotes.length; i++) {
          var freq = midiToFreq(midiNotes[i]);
          var car = audioCtx.createOscillator();
          var mod = audioCtx.createOscillator();
          var modG = audioCtx.createGain();
          var vG = audioCtx.createGain();

          car.type = 'sine';
          mod.type = 'sine';
          car.frequency.value = freq;
          car.detune.value = (i % 2 === 0 ? -4 : 4);
          mod.frequency.value = freq * modRatio;

          modG.gain.setValueAtTime(freq * (opts.modIndex || 1.4), time);
          modG.gain.exponentialRampToValueAtTime(Math.max(5, freq * 0.15), time + dur * 0.7);
          vG.gain.value = vol;

          mod.connect(modG);
          modG.connect(car.frequency);
          car.connect(vG);
          vG.connect(chordBus);

          car.start(time);
          mod.start(time);
          car.stop(time + dur + release + 0.05);
          mod.stop(time + dur + release + 0.05);
        }
      }

      function playArpPluck(time, dur, freq, dest, revSend, delaySend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.16;

        var car = audioCtx.createOscillator();
        var mod = audioCtx.createOscillator();
        var modG = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();

        car.type = opts.type || 'triangle';
        mod.type = 'sine';
        car.frequency.value = freq;
        mod.frequency.value = freq * (opts.modRatio || 3.0);

        modG.gain.setValueAtTime(freq * (opts.modIndex || 1.1), time);
        modG.gain.exponentialRampToValueAtTime(1, time + Math.min(0.18, dur));

        lp.type = 'lowpass';
        lp.Q.value = opts.q || 1.8;
        lp.frequency.setValueAtTime(opts.cutoffStart || 4200, time);
        lp.frequency.exponentialRampToValueAtTime(opts.cutoffEnd || 700, time + dur);

        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        mod.connect(modG);
        modG.connect(car.frequency);
        car.connect(lp);
        lp.connect(g);
        g.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          g.connect(rg);
          rg.connect(revSend);
        }
        if (delaySend && opts.delayAmt) {
          var dg = audioCtx.createGain();
          dg.gain.value = opts.delayAmt;
          g.connect(dg);
          dg.connect(delaySend);
        }

        car.start(time);
        mod.start(time);
        car.stop(time + dur + 0.04);
        mod.stop(time + dur + 0.04);
      }

      function playAcidRiff(time, dur, freq, dest, revSend, delaySend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.2;

        var osc1 = audioCtx.createOscillator();
        var osc2 = audioCtx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'square';
        osc1.frequency.value = freq;
        osc2.frequency.value = freq * 0.5;
        osc1.detune.value = 5;

        var o2G = audioCtx.createGain();
        o2G.gain.value = opts.subOct !== undefined ? opts.subOct : 0.35;

        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = opts.q || 5.5;
        lp.frequency.setValueAtTime(opts.cutoffPeak || 2800, time);
        lp.frequency.exponentialRampToValueAtTime(opts.cutoffBase || 260, time + Math.max(0.05, dur * 0.9));

        var shaper = audioCtx.createWaveShaper();
        shaper.curve = opts.heavy ? heavyDriveCurve : softDriveCurve;

        var g = audioCtx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        osc1.connect(lp);
        osc2.connect(o2G);
        o2G.connect(lp);
        lp.connect(shaper);
        shaper.connect(g);
        g.connect(dest);

        if (delaySend && opts.delayAmt) {
          var dg = audioCtx.createGain();
          dg.gain.value = opts.delayAmt;
          g.connect(dg);
          dg.connect(delaySend);
        }
        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          g.connect(rg);
          rg.connect(revSend);
        }

        osc1.start(time);
        osc2.start(time);
        osc1.stop(time + dur + 0.03);
        osc2.stop(time + dur + 0.03);
      }

      function playPowerStab(time, dur, midiNotes, dest, revSend, opts) {
        opts = opts || {};
        var vol = (opts.vol || 0.22) / Math.sqrt(Math.max(1, midiNotes.length));

        var bus = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 2.6;
        lp.frequency.setValueAtTime(3400, time);
        lp.frequency.exponentialRampToValueAtTime(620, time + dur);

        var shaper = audioCtx.createWaveShaper();
        shaper.curve = softDriveCurve;

        bus.gain.setValueAtTime(0.0001, time);
        bus.gain.linearRampToValueAtTime(1.0, time + 0.006);
        bus.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        bus.connect(lp);
        lp.connect(shaper);
        shaper.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          shaper.connect(rg);
          rg.connect(revSend);
        }

        for (var i = 0; i < midiNotes.length; i++) {
          var o = audioCtx.createOscillator();
          var g = audioCtx.createGain();
          o.type = 'sawtooth';
          o.frequency.value = midiToFreq(midiNotes[i]);
          o.detune.value = (i - 1) * 7;
          g.gain.value = vol;
          o.connect(g);
          g.connect(bus);
          o.start(time);
          o.stop(time + dur + 0.04);
        }
      }

      function playHeroicLead(time, dur, freq, prevFreq, dest, revSend, delaySend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.22;
        var glide = opts.glide && prevFreq ? 0.055 : 0;

        var osc1 = audioCtx.createOscillator();
        var osc2 = audioCtx.createOscillator();
        var vib = audioCtx.createOscillator();
        var vibGain = audioCtx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = opts.secondWave || 'sawtooth';

        if (glide > 0) {
          osc1.frequency.setValueAtTime(prevFreq, time);
          osc1.frequency.exponentialRampToValueAtTime(freq, time + glide);
          osc2.frequency.setValueAtTime(prevFreq, time);
          osc2.frequency.exponentialRampToValueAtTime(freq, time + glide);
        } else {
          osc1.frequency.setValueAtTime(freq, time);
          osc2.frequency.setValueAtTime(freq, time);
        }
        osc1.detune.value = -9;
        osc2.detune.value = 9;

        // Delayed expressive vibrato
        vib.type = 'sine';
        vib.frequency.value = opts.vibRate || 5.8;
        vibGain.gain.setValueAtTime(0, time);
        vibGain.gain.linearRampToValueAtTime(0, time + Math.min(0.11, dur * 0.4));
        vibGain.gain.linearRampToValueAtTime(opts.vibDepth || 14, time + Math.min(0.28, dur));
        vib.connect(vibGain);
        vibGain.connect(osc1.detune);
        vibGain.connect(osc2.detune);

        var lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = opts.q || 2.8;
        lp.frequency.setValueAtTime(opts.cutoffStart || 4200, time);
        lp.frequency.exponentialRampToValueAtTime(opts.cutoffEnd || 1500, time + dur);

        var g = audioCtx.createGain();
        var release = opts.release || 0.14;
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + (opts.attack || 0.015));
        g.gain.setValueAtTime(vol * 0.86, time + Math.max(0.02, dur * 0.8));
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur + release);

        osc1.connect(lp);
        osc2.connect(lp);
        lp.connect(g);
        g.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          g.connect(rg);
          rg.connect(revSend);
        }
        if (delaySend && opts.delayAmt) {
          var dg = audioCtx.createGain();
          dg.gain.value = opts.delayAmt;
          g.connect(dg);
          dg.connect(delaySend);
        }

        osc1.start(time);
        osc2.start(time);
        vib.start(time);
        osc1.stop(time + dur + release + 0.04);
        osc2.stop(time + dur + release + 0.04);
        vib.stop(time + dur + release + 0.04);
      }

      function playFormantChoir(time, dur, midiNotes, dest, revSend, opts) {
        opts = opts || {};
        var vol = (opts.vol || 0.24) / Math.sqrt(Math.max(1, midiNotes.length));
        var attack = opts.attack || 0.22;
        var release = opts.release || 0.45;

        var srcBus = audioCtx.createGain();
        srcBus.gain.setValueAtTime(0.0001, time);
        srcBus.gain.linearRampToValueAtTime(1.0, time + attack);
        srcBus.gain.setValueAtTime(0.9, time + Math.max(attack + 0.02, dur * 0.82));
        srcBus.gain.exponentialRampToValueAtTime(0.0001, time + dur + release);

        // Two dark vowel formant filters ("Ooh / Ah") in parallel
        var f1 = audioCtx.createBiquadFilter();
        f1.type = 'bandpass';
        f1.frequency.setValueAtTime(opts.f1 || 460, time);
        f1.frequency.linearRampToValueAtTime((opts.f1 || 460) * 1.15, time + dur);
        f1.Q.value = 3.8;

        var f2 = audioCtx.createBiquadFilter();
        f2.type = 'bandpass';
        f2.frequency.setValueAtTime(opts.f2 || 1050, time);
        f2.frequency.linearRampToValueAtTime((opts.f2 || 1050) * 1.12, time + dur);
        f2.Q.value = 4.2;

        var merge = audioCtx.createGain();
        merge.gain.value = 1.4;

        srcBus.connect(f1);
        srcBus.connect(f2);
        f1.connect(merge);
        f2.connect(merge);
        merge.connect(dest);

        if (revSend && opts.revAmt) {
          var rg = audioCtx.createGain();
          rg.gain.value = opts.revAmt;
          merge.connect(rg);
          rg.connect(revSend);
        }

        for (var i = 0; i < midiNotes.length; i++) {
          var freq = midiToFreq(midiNotes[i]);
          for (var d = -1; d <= 1; d += 2) {
            var osc = audioCtx.createOscillator();
            var vg = audioCtx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.value = freq;
            osc.detune.value = d * 8 + i * 1.5;
            vg.gain.value = vol * 0.55;
            osc.connect(vg);
            vg.connect(srcBus);
            osc.start(time);
            osc.stop(time + dur + release + 0.05);
          }
        }
      }

      function playSonarPing(time, freq, dest, revSend, delaySend, opts) {
        opts = opts || {};
        var vol = opts.vol || 0.14;
        var decay = opts.decay || 1.25;

        var osc = audioCtx.createOscillator();
        var harmonic = audioCtx.createOscillator();
        var hG = audioCtx.createGain();
        var g = audioCtx.createGain();

        osc.type = 'sine';
        harmonic.type = 'sine';
        osc.frequency.value = freq;
        harmonic.frequency.value = freq * 2.003;
        hG.gain.value = 0.25;

        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vol, time + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, time + decay);

        osc.connect(g);
        harmonic.connect(hG);
        hG.connect(g);
        g.connect(dest);

        if (revSend) {
          var rg = audioCtx.createGain();
          rg.gain.value = 0.7;
          g.connect(rg);
          rg.connect(revSend);
        }
        if (delaySend) {
          var dg = audioCtx.createGain();
          dg.gain.value = 0.65;
          g.connect(dg);
          dg.connect(delaySend);
        }

        osc.start(time);
        harmonic.start(time);
        osc.stop(time + decay + 0.05);
        harmonic.stop(time + decay + 0.05);
      }

      // ========================================================================
      // Continuous Ambient Bed Builders (Tracked & Stopped Cleanly)
      // ========================================================================
      function startHangarDrone(session, dest, revSend) {
        var now = audioCtx.currentTime;

        // Low F#1 / C#2 cold hangar turbine hum
        var osc1 = audioCtx.createOscillator();
        var osc2 = audioCtx.createOscillator();
        var lfo = audioCtx.createOscillator();
        var lfoG = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.value = midiToFreq(30); // F#1
        osc2.frequency.value = midiToFreq(37); // C#2
        osc1.detune.value = -5;
        osc2.detune.value = 4;

        lp.type = 'lowpass';
        lp.frequency.value = 185;
        lp.Q.value = 2.0;

        lfo.type = 'sine';
        lfo.frequency.value = 0.09;
        lfoG.gain.value = 65;
        lfo.connect(lfoG);
        lfoG.connect(lp.frequency);

        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.16, now + 1.2);

        osc1.connect(lp);
        osc2.connect(lp);
        lp.connect(g);
        g.connect(dest);

        // Filtered ventilation pink noise
        var noise = audioCtx.createBufferSource();
        noise.buffer = pinkNoiseBuf;
        noise.loop = true;
        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 520;
        bp.Q.value = 1.6;
        var nLfo = audioCtx.createOscillator();
        var nLfoG = audioCtx.createGain();
        nLfo.frequency.value = 0.06;
        nLfoG.gain.value = 210;
        nLfo.connect(nLfoG);
        nLfoG.connect(bp.frequency);

        var ng = audioCtx.createGain();
        ng.gain.setValueAtTime(0.0001, now);
        ng.gain.linearRampToValueAtTime(0.075, now + 1.5);

        noise.connect(bp);
        bp.connect(ng);
        ng.connect(dest);

        var revTap = audioCtx.createGain();
        revTap.gain.value = 0.45;
        ng.connect(revTap);
        revTap.connect(revSend);

        osc1.start(now);
        osc2.start(now);
        lfo.start(now);
        noise.start(now);
        nLfo.start(now);

        session.continuousNodes.push(osc1, osc2, lfo, noise, nLfo);
      }

      function startExploreAmbience(session, dest, revSend) {
        var now = audioCtx.currentTime;

        // Subterranean desolate facility rumble (D1 + Eb2 eerie dissonance)
        var sub = audioCtx.createOscillator();
        var eerie = audioCtx.createOscillator();
        var eerieG = audioCtx.createGain();
        var lp = audioCtx.createBiquadFilter();
        var g = audioCtx.createGain();

        sub.type = 'sawtooth';
        sub.frequency.value = midiToFreq(26); // D1
        eerie.type = 'sine';
        eerie.frequency.value = midiToFreq(51); // Eb3 ghostly harmonic
        eerieG.gain.value = 0.14;

        lp.type = 'lowpass';
        lp.frequency.value = 160;
        lp.Q.value = 2.8;

        var lfo = audioCtx.createOscillator();
        var lfoG = audioCtx.createGain();
        lfo.frequency.value = 0.14;
        lfoG.gain.value = 70;
        lfo.connect(lfoG);
        lfoG.connect(lp.frequency);

        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.15, now + 0.9);

        sub.connect(lp);
        lp.connect(g);
        eerie.connect(eerieG);
        eerieG.connect(g);
        g.connect(dest);

        // Cold metallic wind noise
        var noise = audioCtx.createBufferSource();
        noise.buffer = pinkNoiseBuf;
        noise.loop = true;
        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 780;
        bp.Q.value = 3.2;

        var wLfo = audioCtx.createOscillator();
        var wLfoG = audioCtx.createGain();
        wLfo.frequency.value = 0.11;
        wLfoG.gain.value = 360;
        wLfo.connect(wLfoG);
        wLfoG.connect(bp.frequency);

        var ng = audioCtx.createGain();
        ng.gain.setValueAtTime(0.0001, now);
        ng.gain.linearRampToValueAtTime(0.095, now + 1.0);

        noise.connect(bp);
        bp.connect(ng);
        ng.connect(dest);

        var revTap = audioCtx.createGain();
        revTap.gain.value = 0.55;
        ng.connect(revTap);
        revTap.connect(revSend);

        sub.start(now);
        eerie.start(now);
        lfo.start(now);
        noise.start(now);
        wLfo.start(now);

        session.continuousNodes.push(sub, eerie, lfo, noise, wLfo);
      }

      // ========================================================================
      // Per-Track Step Schedulers
      // ========================================================================
      function scheduleDailyStep(session, step, time, stepDur) {
        var bar = Math.floor(step / 16);       // 0..15
        var s = step % 16;                     // 0..15
        var chordIdx = Math.floor(bar / 2);    // 0..7
        var chord = DAILY_CHORDS[chordIdx];
        var parts = session.partGains;

        // 1. Drums: Minimal clinical garage beat
        if (s === 0 || s === 10 || (bar % 2 === 1 && s === 7)) {
          playKick(time, parts.drums.dry, {
            pitchStart: 118,
            pitchEnd: 40,
            decay: 0.24,
            vol: s === 0 ? 0.62 : 0.44,
            clickVol: 0.12
          });
        }
        if (s === 4 || s === 12) {
          playRimClick(time, parts.drums.dry, parts.drums.rev, {
            vol: 0.26,
            freq: s === 4 ? 1240 : 1080,
            revAmt: 0.45
          });
        }
        // Subtle ghost clicks & crisp micro-hats
        if (s % 2 === 0 || (bar % 2 === 1 && (s === 11 || s === 15))) {
          var accent = (s === 2 || s === 6 || s === 10 || s === 14);
          playHiHat(time, parts.drums.dry, {
            vol: accent ? 0.11 : 0.055,
            decay: accent ? 0.05 : 0.025,
            hpFreq: 7600
          });
        }
        if ((bar === 3 || bar === 7 || bar === 11 || bar === 15) && s === 14) {
          playMetallicHit(time, parts.drums.dry, parts.drums.rev, {
            freq: 460,
            ratio: 2.756,
            decay: 0.9,
            vol: 0.14,
            revAmt: 0.85
          });
        }

        // 2. Bass: Deep calm sub-pulse
        if (s === 0 || s === 6 || (bar % 2 === 1 && s === 12)) {
          var bassNote = chord.bass + (s === 12 ? 7 : 0);
          playSubPulse(time, stepDur * (s === 0 ? 5.5 : 3.5), midiToFreq(bassNote), parts.bass.dry, {
            vol: s === 0 ? 0.42 : 0.30,
            cutoff: 240
          });
        }

        // 3. Chords: Cold glassy FM chords on every 2-bar change + soft shimmer on bar+1
        if (bar % 2 === 0 && s === 0) {
          playColdFMChord(time, stepDur * 28, chord.notes, parts.chords.dry, parts.chords.rev, parts.chords.dly, {
            vol: 0.22,
            attack: 0.12,
            release: 1.1,
            modRatio: 2.0,
            modIndex: 1.35,
            cutoff: 2400,
            cutoffEnd: 850,
            revAmt: 0.65,
            delayAmt: 0.32
          });
        } else if (bar % 2 === 1 && s === 8) {
          // Soft upper harmonic echo chord
          playColdFMChord(time, stepDur * 8, chord.notes.slice(2), parts.chords.dry, parts.chords.rev, parts.chords.dly, {
            vol: 0.11,
            attack: 0.18,
            release: 0.9,
            modRatio: 3.0,
            modIndex: 0.9,
            cutoff: 2100,
            revAmt: 0.75,
            delayAmt: 0.45
          });
        }

        // 4. Arp & Melancholic Motif
        var stepIn32 = step % 32;
        var arpMap = bar < 8 ? DAILY_ARP_A : DAILY_ARP_B;
        if (arpMap[stepIn32] !== undefined) {
          playArpPluck(time, stepDur * 3.2, midiToFreq(arpMap[stepIn32]), parts.arp.dry, parts.arp.rev, parts.arp.dly, {
            vol: 0.15,
            type: 'triangle',
            modRatio: 2.0,
            modIndex: 0.9,
            cutoffStart: 3600,
            cutoffEnd: 900,
            revAmt: 0.55,
            delayAmt: 0.58
          });
        }

        // Bars 9-16: Lonely upper garage melody
        if (bar >= 8) {
          var melBar = DAILY_MELODY_B[bar - 8];
          if (melBar && melBar[s] !== undefined) {
            playArpPluck(time, stepDur * 5.5, midiToFreq(melBar[s]), parts.arp.dry, parts.arp.rev, parts.arp.dly, {
              vol: 0.14,
              type: 'sine',
              modRatio: 3.0,
              modIndex: 0.55,
              cutoffStart: 4200,
              cutoffEnd: 1200,
              revAmt: 0.72,
              delayAmt: 0.52
            });
          }
        }
      }

      function scheduleExploreStep(session, step, time, stepDur) {
        var bar = Math.floor(step / 16);
        var s = step % 16;
        var bData = EXPLORE_BARS[bar];
        var isSecondHalf = bar >= 8;
        var parts = session.partGains;

        // 1. Drums: Stealthy, driving industrial breaks
        var isKick = (s === 0 || s === 6 || s === 10 || (bar % 2 === 1 && s === 14));
        if (isKick) {
          playKick(time, parts.drums.dry, {
            pitchStart: 138,
            pitchEnd: 44,
            decay: 0.21,
            vol: s === 0 ? 0.68 : 0.52,
            drive: true,
            clickVol: 0.22
          });
        }
        if (s === 4 || s === 12) {
          playSnare(time, parts.drums.dry, parts.drums.rev, {
            vol: isSecondHalf ? 0.42 : 0.34,
            decay: 0.16,
            toneFreq: 185,
            noiseFreq: 2100,
            metallic: 0.24,
            revAmt: 0.38
          });
        } else if (isSecondHalf && (s === 7 || s === 15)) {
          // Ghost industrial snare ticks
          playSnare(time, parts.drums.dry, parts.drums.rev, {
            vol: 0.16,
            decay: 0.08,
            toneFreq: 210,
            metallic: 0.15,
            revAmt: 0.22
          });
        }

        // Driving 16th industrial hats
        var hatVol = (s % 4 === 2) ? 0.15 : (s % 2 === 0 ? 0.095 : 0.06);
        if (!isSecondHalf && s % 2 === 1 && s !== 15) {
          hatVol *= 0.5;
        }
        playHiHat(time, parts.drums.dry, {
          vol: hatVol,
          decay: (s === 2 || s === 10) ? 0.075 : 0.032,
          hpFreq: 6400
        });

        // Metallic hydraulic clangs on 4-bar phrases
        if ((bar % 4 === 3) && s === 14) {
          playMetallicHit(time, parts.drums.dry, parts.drums.rev, {
            freq: 320,
            ratio: 2.31,
            decay: 0.72,
            vol: 0.22,
            revAmt: 0.75
          });
        }

        // 2. Bass: Pulsing Reese / filtered dark bass
        var bassHit = (s === 0 || s === 3 || s === 6 || s === 8 || s === 11 || s === 14);
        if (bassHit) {
          var octBump = (s === 14 && bar % 2 === 1) ? 12 : 0;
          var phrygBump = (s === 11 && bar % 4 === 0) ? 1 : 0; // Creeping minor 2nd
          var freq = midiToFreq(bData.root + octBump + phrygBump);
          playReeseBass(time, stepDur * (s === 0 || s === 8 ? 2.6 : 1.7), freq, parts.bass.dry, {
            vol: isSecondHalf ? 0.36 : 0.30,
            detune: 11,
            cutoffPeak: isSecondHalf ? 1150 : 780,
            cutoffBase: 145,
            q: 3.6,
            softDrive: true
          });
        }

        // 3. Tense Ostinato Synth (16th-note creeping sequence)
        var ostIdx = s % 8;
        var ostPlay = isSecondHalf ? true : (s % 2 === 0 || s === 7 || s === 15);
        if (ostPlay) {
          var filterProgress = 750 + (bar / 15) * 1800 + (s % 4 === 0 ? 550 : 0);
          playAcidRiff(time, stepDur * 1.15, midiToFreq(bData.ost[ostIdx]), parts.ostinato.dry, parts.ostinato.rev, parts.ostinato.dly, {
            vol: isSecondHalf ? 0.145 : 0.105,
            subOct: 0.15,
            q: 4.8,
            cutoffPeak: filterProgress,
            cutoffBase: 280,
            delayAmt: 0.42,
            revAmt: 0.28
          });
        }

        // 4. Cold Pad Swells + Sonar Pings + Eerie Lead
        if (s === 0 && (bar % 2 === 0 || bar >= 12)) {
          playColdFMChord(time, stepDur * 24, bData.pad, parts.ambience.dry, parts.ambience.rev, null, {
            vol: 0.13,
            attack: 0.35,
            release: 0.9,
            modRatio: 1.5,
            modIndex: 0.85,
            cutoff: 1650,
            cutoffEnd: 620,
            revAmt: 0.72
          });
        }

        if (s === 0 && EXPLORE_SONAR[bar] !== undefined) {
          playSonarPing(time, midiToFreq(EXPLORE_SONAR[bar]), parts.fxLead.dry, parts.fxLead.rev, parts.fxLead.dly, {
            vol: 0.125,
            decay: 1.4
          });
        }

        // Haunted Phrygian Lead in Bars 9-16
        if (isSecondHalf) {
          var leadMap = EXPLORE_LEAD_B[bar - 8];
          if (leadMap && leadMap[s]) {
            var ev = leadMap[s];
            var freqL = midiToFreq(ev.n);
            playHeroicLead(time, stepDur * ev.d, freqL, session.lastLeadFreq, parts.fxLead.dry, parts.fxLead.rev, parts.fxLead.dly, {
              vol: 0.155,
              glide: true,
              secondWave: 'triangle',
              attack: 0.05,
              release: 0.35,
              cutoffStart: 2400,
              cutoffEnd: 880,
              q: 2.2,
              vibRate: 4.6,
              vibDepth: 11,
              revAmt: 0.65,
              delayAmt: 0.55
            });
            session.lastLeadFreq = freqL;
          }
        }
      }

      function scheduleBattleStep(session, step, time, stepDur) {
        var bar = Math.floor(step / 16);
        var s = step % 16;
        var bData = BATTLE_BARS[bar];
        var isChorus = bar >= 8;
        var isFillBar = (bar === 7 || bar === 15);
        var parts = session.partGains;

        // 1. High-Speed Aggressive Industrial Drums
        var isKick = (
          s === 0 || s === 6 || s === 10 ||
          (bar % 2 === 0 && s === 14) ||
          (bar % 2 === 1 && (s === 3 || s === 12))
        );
        // Double-kick machine-gun burst at end of 4-bar blocks
        if ((bar === 3 || bar === 11) && (s === 12 || s === 14 || s === 15)) {
          isKick = true;
        }
        if (isKick && !(isFillBar && s >= 12)) {
          playKick(time, parts.drums.dry, {
            pitchStart: 165,
            pitchEnd: 46,
            decay: 0.18,
            vol: s === 0 ? 0.78 : 0.64,
            drive: true,
            clickVol: 0.32,
            clickFreq: 1650
          });
        }

        // Cracking industrial snare + relentless fills at bars 8 & 16
        var isSnare = (s === 4 || s === 12);
        if (isFillBar && (s === 10 || s === 12 || s === 13 || s === 14 || s === 15)) {
          isSnare = true;
        }
        if (isSnare) {
          var fillRamp = (isFillBar && s >= 12) ? (0.42 + (s - 12) * 0.08) : 0.56;
          playSnare(time, parts.drums.dry, parts.drums.rev, {
            vol: fillRamp,
            decay: (isFillBar && s >= 12) ? 0.12 : 0.19,
            toneFreq: 215,
            noiseFreq: 2600,
            hpFreq: 1050,
            metallic: 0.36,
            metalFreq: 610,
            revAmt: 0.32
          });
        } else if (s === 7 || s === 15) {
          // Fast breakbeat ghost snares
          playSnare(time, parts.drums.dry, parts.drums.rev, {
            vol: 0.20,
            decay: 0.07,
            toneFreq: 240,
            metallic: 0.18,
            revAmt: 0.15
          });
        }

        // Razor-sharp 16th-note hats
        var openHat = (s === 2 || s === 10);
        playHiHat(time, parts.drums.dry, {
          vol: openHat ? 0.21 : (s % 2 === 0 ? 0.13 : 0.085),
          decay: openHat ? 0.085 : 0.028,
          hpFreq: openHat ? 5800 : 7500
        });

        // Heavy anvil / metallic crash accents on section hits
        if (s === 0 && (bar % 4 === 0)) {
          playMetallicHit(time, parts.drums.dry, parts.drums.rev, {
            freq: 290,
            ratio: 2.756,
            decay: 0.65,
            vol: 0.30,
            filterFreq: 1600,
            revAmt: 0.62
          });
        }

        // 2. Heavy Distorted Reese & Sub Bass
        var bassStep = (s === 0 || s === 2 || s === 4 || s === 6 || s === 8 || s === 10 || s === 12 || s === 14 || s === 15);
        if (bassStep) {
          var bNote = bData.root;
          if (s === 14) bNote += 12;
          else if (s === 15) bNote += 7;
          else if (s === 6 && !isChorus) bNote += 3;
          playReeseBass(time, stepDur * (s === 0 || s === 8 ? 1.9 : 1.15), midiToFreq(bNote), parts.bass.dry, {
            vol: (s === 0 || s === 8) ? 0.42 : 0.34,
            detune: 14,
            cutoffPeak: isChorus ? 1850 : 1450,
            cutoffBase: 190,
            q: 3.8,
            heavyDrive: true,
            postCutoff: 2400,
            subLevel: 0.72
          });
        }

        // 3. Aggressive 16th-Note Acid Riff & Industrial Power Stabs
        var riffPlay = (s % 2 === 0 || s === 3 || s === 7 || s === 11 || s === 15);
        if (riffPlay) {
          var rMidi = bData.riff[s % 8];
          playAcidRiff(time, stepDur * 0.95, midiToFreq(rMidi), parts.riff.dry, parts.riff.rev, parts.riff.dly, {
            vol: isChorus ? 0.16 : 0.19,
            subOct: 0.35,
            q: 5.8,
            cutoffPeak: (s % 4 === 0) ? 3400 : 2100,
            cutoffBase: 320,
            heavy: true,
            delayAmt: 0.24,
            revAmt: 0.16
          });
        }
        // Syncopated industrial synth stabs
        if (s === 0 || s === 6 || (isChorus && s === 10)) {
          playPowerStab(time, stepDur * 2.4, bData.stab, parts.riff.dry, parts.riff.rev, {
            vol: isChorus ? 0.21 : 0.17,
            revAmt: 0.38
          });
        }

        // 4. Fierce Melancholic AC Lead
        var leadBar = BATTLE_LEAD[bar];
        if (leadBar && leadBar[s]) {
          var ev = leadBar[s];
          var freq = midiToFreq(ev.n);
          playHeroicLead(time, stepDur * ev.d, freq, session.lastLeadFreq, parts.lead.dry, parts.lead.rev, parts.lead.dly, {
            vol: isChorus ? 0.23 : 0.185,
            glide: !!ev.g,
            secondWave: 'sawtooth',
            attack: 0.012,
            release: 0.15,
            cutoffStart: isChorus ? 4800 : 3800,
            cutoffEnd: 1550,
            q: 3.0,
            vibRate: 6.2,
            vibDepth: 16,
            revAmt: 0.42,
            delayAmt: 0.44
          });
          session.lastLeadFreq = freq;
        }

        // 5. Dark Formant Choir Pad (Monumental scale, fuller in Bars 9-16)
        if (s === 0) {
          playFormantChoir(time, stepDur * 15.5, bData.choir, parts.choir.dry, parts.choir.rev, {
            vol: isChorus ? 0.32 : 0.16,
            attack: isChorus ? 0.14 : 0.26,
            release: 0.35,
            f1: isChorus ? 520 : 410,
            f2: isChorus ? 1180 : 940,
            revAmt: 0.65
          });
        }
      }

      // ========================================================================
      // Session Lifecycle Management (Clean Start / Stop / Seamless Switching)
      // ========================================================================
      function stopCurrentSession() {
        if (!currentSession) return;
        var s = currentSession;
        currentSession = null;
        s.stopped = true;

        if (s.timerId !== null) {
          clearInterval(s.timerId);
          s.timerId = null;
        }

        var now = audioCtx.currentTime;
        // Quick click-free fade-out on the session bus
        try {
          s.sessionGain.gain.cancelScheduledValues(now);
          s.sessionGain.gain.setValueAtTime(Math.max(0.0001, s.sessionGain.gain.value), now);
          s.sessionGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
        } catch (e) {
          // Ignore automation edge errors
        }

        // Stop continuous oscillators/noise loops
        for (var i = 0; i < s.continuousNodes.length; i++) {
          try {
            s.continuousNodes[i].stop(now + 0.045);
          } catch (e2) {
            // Already stopped
          }
        }

        // Disconnect session bus after fade completes so FX tails never bleed
        setTimeout(function () {
          try {
            s.sessionGain.disconnect();
            s.reverbSend.disconnect();
            s.delaySend.disconnect();
          } catch (e3) {
            // Safe ignore
          }
        }, 70);
      }

      function createSession(trackId) {
        var cfg = trackConfig[trackId];
        var stepDur = 60 / cfg.bpm / 4; // 16th-note duration in seconds
        var now = audioCtx.currentTime;

        var sessionGain = audioCtx.createGain();
        sessionGain.gain.setValueAtTime(0.0001, now);
        sessionGain.gain.linearRampToValueAtTime(1.0, now + 0.025);
        sessionGain.connect(masterHighpass);

        // Per-session Convolver Reverb (reuses pre-built IR buffer; zero bleed on stop)
        var reverbSend = audioCtx.createGain();
        var convolver = audioCtx.createConvolver();
        convolver.buffer = (trackId === 'battle') ? arenaIR : hangarIR;
        var revWet = audioCtx.createGain();
        revWet.gain.value = (trackId === 'daily') ? 0.52 : (trackId === 'explore' ? 0.44 : 0.28);
        reverbSend.connect(convolver);
        convolver.connect(revWet);
        revWet.connect(sessionGain);

        // Per-session Tempo-Synced Stereo-like Feedback Delay (dotted 8th)
        var delaySend = audioCtx.createGain();
        var delayNode = audioCtx.createDelay(2.0);
        delayNode.delayTime.value = stepDur * 3; // Dotted 8th note
        var delayFb = audioCtx.createGain();
        delayFb.gain.value = (trackId === 'daily') ? 0.42 : (trackId === 'explore' ? 0.40 : 0.30);
        var delayLp = audioCtx.createBiquadFilter();
        delayLp.type = 'lowpass';
        delayLp.frequency.value = 2400;
        var delayWet = audioCtx.createGain();
        delayWet.gain.value = (trackId === 'daily') ? 0.42 : (trackId === 'explore' ? 0.36 : 0.25);

        delaySend.connect(delayNode);
        delayNode.connect(delayLp);
        delayLp.connect(delayFb);
        delayFb.connect(delayNode);
        delayLp.connect(delayWet);
        delayWet.connect(sessionGain);

        // Per-part dry + reverb + delay mute gates for clean live mute/unmute
        var partGains = {};
        var defs = TRACK_PART_DEFS[trackId];
        for (var i = 0; i < defs.length; i++) {
          var pId = defs[i].id;
          var initGain = partStates[trackId][pId] ? 1.0 : 0.0;
          var pDry = audioCtx.createGain();
          var pRev = audioCtx.createGain();
          var pDly = audioCtx.createGain();
          pDry.gain.value = initGain;
          pRev.gain.value = initGain;
          pDly.gain.value = initGain;
          pDry.connect(sessionGain);
          pRev.connect(reverbSend);
          pDly.connect(delaySend);
          partGains[pId] = { dry: pDry, rev: pRev, dly: pDly };
        }

        var session = {
          id: ++sessionCounter,
          trackId: trackId,
          stepDur: stepDur,
          totalSteps: cfg.totalSteps,
          currentStep: 0,
          nextNoteTime: now + 0.05,
          timerId: null,
          stopped: false,
          lastLeadFreq: null,
          sessionGain: sessionGain,
          reverbSend: reverbSend,
          delaySend: delaySend,
          partGains: partGains,
          continuousNodes: []
        };

        // Start continuous ambient beds where appropriate
        if (trackId === 'daily') {
          startHangarDrone(session, partGains.drone.dry, partGains.drone.rev);
        } else if (trackId === 'explore') {
          startExploreAmbience(session, partGains.ambience.dry, partGains.ambience.rev);
        }

        // High-precision lookahead scheduler
        var scheduleAheadTime = 0.12;
        var lookaheadMs = 25;
        var scheduleStepFn = (trackId === 'daily')
          ? scheduleDailyStep
          : (trackId === 'explore' ? scheduleExploreStep : scheduleBattleStep);

        function schedulerTick() {
          if (session.stopped) return;

          // Recover cleanly if tab was backgrounded
          if (session.nextNoteTime < audioCtx.currentTime - 0.4) {
            session.nextNoteTime = audioCtx.currentTime + 0.05;
          }

          while (session.nextNoteTime < audioCtx.currentTime + scheduleAheadTime) {
            scheduleStepFn(session, session.currentStep, session.nextNoteTime, session.stepDur);
            session.nextNoteTime += session.stepDur;
            session.currentStep = (session.currentStep + 1) % session.totalSteps;
          }
        }

        // Register session as active before running initial scheduler tick
        currentSession = session;

        // Run first tick immediately so playback starts tightly on cue
        schedulerTick();
        session.timerId = setInterval(schedulerTick, lookaheadMs);

        return session;
      }

      // ========================================================================
      // Public Engine Instance API
      // ========================================================================
      return {
        play: function (trackId) {
          if (!trackConfig[trackId]) {
            return;
          }
          if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
            audioCtx.resume();
          }
          stopCurrentSession();
          createSession(trackId);
        },

        stop: function () {
          stopCurrentSession();
        },

        getParts: function (trackId) {
          var defs = TRACK_PART_DEFS[trackId];
          if (!defs) return [];
          var res = [];
          for (var i = 0; i < defs.length; i++) {
            var p = defs[i];
            res.push({
              id: p.id,
              label: p.label,
              enabled: !!partStates[trackId][p.id]
            });
          }
          return res;
        },

        setPartEnabled: function (trackId, partId, enabled) {
          if (!partStates[trackId] || !(partId in partStates[trackId])) {
            return;
          }
          var flag = !!enabled;
          partStates[trackId][partId] = flag;
          if (currentSession && currentSession.trackId === trackId && currentSession.partGains[partId]) {
            var bus = currentSession.partGains[partId];
            var now = audioCtx.currentTime;
            var target = flag ? 1.0 : 0.0;
            var params = [bus.dry.gain, bus.rev.gain, bus.dly.gain];
            for (var i = 0; i < params.length; i++) {
              var gParam = params[i];
              gParam.cancelScheduledValues(now);
              gParam.setValueAtTime(gParam.value, now);
              gParam.linearRampToValueAtTime(target, now + 0.025);
            }
          }
        },

        meta: {
          summary: '素の Web Audio API のみで FM 合成・リースベース・フォルマントクワイア・手続き型 IR リバーブとテンポ同期ディレイを構築し、アーマードコア風の冷徹で重厚な SF メカ BGM 3種（各16小節ループ・5パート個別ミュート対応）をリアルタイム生成します。',
          notes: [
            '・daily（86 BPM / F#m / 16小節）: 格納庫の空調ノイズと低域タービンドローンを土台に、乾いた機械リムクリック＆ミニマルビート、深いサブパルス、ガラス質のコールド FM コード（F#m9→Dmaj7#11→Bm9→C#m7sus4）、後半に孤独な上声モチーフが重なる静謐なアセンブル曲。',
            '・explore（116 BPM / D Phrygian / 16小節）: Dペダルと短2度(Eb)の緊張感を軸に、ステルス感のあるインダストリアル・ブレイクビート、うねるリースベース、徐々にフィルターが開く16分オスティナート、残響ソナー音と後半の冷徹なフリジアン・リードで広大な荒廃施設の潜入感を演出。',
            '・battle（156 BPM / Em〜Phrygian Dominant / 16小節）: 歪みキック＆金属性スネアの高速ブレイク＋8/16小節目のフィル、非対称サチュレーションをかけた重厚リースベース、攻撃的な16分アシッドリフ＆パワーコードスタブ、ビブラート＆ポルタメント付き哀愁リード、後半に爆発する2バンド・フォルマントクワイアで高速 AC 戦の緊迫感と悲壮感を両立。'
          ].join('\n')
        }
      };
    }
  };
})();
