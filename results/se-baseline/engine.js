(function () {
  'use strict';

  window.__AC_ENGINES__ = window.__AC_ENGINES__ || {};

  // ---------------------------------------------------------------------------
  // Utility helpers
  // ---------------------------------------------------------------------------
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function createNoiseBuffer(audioCtx, durationSec, type) {
    var sampleRate = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sampleRate * durationSec));
    var buffer = audioCtx.createBuffer(2, length, sampleRate);

    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      if (type === 'pink') {
        var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (var i = 0; i < length; i++) {
          var white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
          b6 = white * 0.115926;
        }
      } else {
        for (var j = 0; j < length; j++) {
          data[j] = Math.random() * 2 - 1;
        }
      }
    }
    return buffer;
  }

  // Procedural industrial hangar / metallic megastructure impulse response
  function createIndustrialIR(audioCtx, durationSec) {
    var sampleRate = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sampleRate * durationSec));
    var buffer = audioCtx.createBuffer(2, length, sampleRate);

    // Distinct early metallic reflections (in seconds)
    var earlyTaps = [0.011, 0.023, 0.037, 0.053, 0.079, 0.112];

    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      var lpState = 0;
      for (var i = 0; i < length; i++) {
        var t = i / sampleRate;
        var decay = Math.exp(-t * 4.2);
        var white = Math.random() * 2 - 1;
        // Darken tail progressively like damp concrete & rusted steel
        var alpha = clamp(0.45 - t * 0.35, 0.08, 0.45);
        lpState = lpState + alpha * (white - lpState);
        data[i] = lpState * decay * 0.55;
      }
      for (var k = 0; k < earlyTaps.length; k++) {
        var offset = Math.floor((earlyTaps[k] + ch * 0.0023) * sampleRate);
        if (offset < length) {
          var tapGain = 0.55 / (k + 1);
          data[offset] += (k % 2 === 0 ? 1 : -1) * tapGain;
        }
      }
    }
    return buffer;
  }

  function createSaturationCurve(drive, asymmetric) {
    var samples = 1024;
    var curve = new Float32Array(samples);
    for (var i = 0; i < samples; i++) {
      var x = (i * 2) / (samples - 1) - 1;
      var shaped = x * drive + (asymmetric ? 0.12 * x * x : 0);
      curve[i] = Math.tanh(shaped);
    }
    return curve;
  }

  function createHardClipCurve(drive) {
    var samples = 1024;
    var curve = new Float32Array(samples);
    for (var i = 0; i < samples; i++) {
      var x = ((i * 2) / (samples - 1) - 1) * drive;
      // Slight metallic wavefold near peak + hard saturation
      if (x > 1) {
        curve[i] = 1 - Math.min(0.2, (x - 1) * 0.12);
      } else if (x < -1) {
        curve[i] = -1 + Math.min(0.2, (-x - 1) * 0.12);
      } else {
        curve[i] = x - (x * x * x) / 3;
      }
    }
    return curve;
  }

  function createPanner(audioCtx, pan) {
    if (typeof audioCtx.createStereoPanner === 'function') {
      var p = audioCtx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return audioCtx.createGain();
  }

  // ---------------------------------------------------------------------------
  // Engine registration
  // ---------------------------------------------------------------------------
  window.__AC_ENGINES__['se-baseline'] = {
    create: function (audioCtx, destinationNode) {
      var targetOut = destinationNode || audioCtx.destination;

      // Master bus with gentle peak control to prevent clipping on rapid triggers
      var masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.92;

      var masterComp = audioCtx.createDynamicsCompressor();
      masterComp.threshold.value = -10;
      masterComp.knee.value = 12;
      masterComp.ratio.value = 6;
      masterComp.attack.value = 0.002;
      masterComp.release.value = 0.14;

      masterGain.connect(masterComp);
      masterComp.connect(targetOut);

      // Shared industrial space reverb bus
      var reverbSend = audioCtx.createGain();
      reverbSend.gain.value = 0.28;

      var convolver = audioCtx.createConvolver();
      convolver.buffer = createIndustrialIR(audioCtx, 0.95);

      var reverbHP = audioCtx.createBiquadFilter();
      reverbHP.type = 'highpass';
      reverbHP.frequency.value = 140;

      var reverbLP = audioCtx.createBiquadFilter();
      reverbLP.type = 'lowpass';
      reverbLP.frequency.value = 3600;

      reverbSend.connect(convolver);
      convolver.connect(reverbHP);
      reverbHP.connect(reverbLP);
      reverbLP.connect(masterGain);

      // Pre-computed shared buffers & waveshaper curves
      var whiteNoiseBuf = createNoiseBuffer(audioCtx, 4.0, 'white');
      var pinkNoiseBuf = createNoiseBuffer(audioCtx, 5.0, 'pink');
      var warmDriveCurve = createSaturationCurve(3.4, true);
      var heavyCrunchCurve = createHardClipCurve(5.5);

      // Active one-shot voice tracking for clean stopAll()
      var activeVoices = new Set();

      function registerVoice(endTimeSec) {
        var sources = [];
        var nodes = [];
        var timers = [];
        var cleaned = false;

        var voiceBus = audioCtx.createGain();
        voiceBus.gain.value = 1.0;
        voiceBus.connect(masterGain);
        nodes.push(voiceBus);

        var voice = {
          bus: voiceBus,
          addSource: function (src) {
            sources.push(src);
            return src;
          },
          addNode: function (node) {
            nodes.push(node);
            return node;
          },
          addTimer: function (id) {
            timers.push(id);
            return id;
          },
          stop: function () {
            if (cleaned) return;
            cleaned = true;
            activeVoices.delete(voice);

            for (var i = 0; i < timers.length; i++) {
              clearTimeout(timers[i]);
            }
            var now = audioCtx.currentTime;
            try {
              voiceBus.gain.cancelScheduledValues(now);
              voiceBus.gain.setValueAtTime(voiceBus.gain.value, now);
              voiceBus.gain.linearRampToValueAtTime(0.0001, now + 0.012);
            } catch (e) {}

            for (var s = 0; s < sources.length; s++) {
              try {
                sources[s].stop(now + 0.015);
              } catch (e) {}
            }
            setTimeout(function () {
              for (var n = 0; n < nodes.length; n++) {
                try {
                  nodes[n].disconnect();
                } catch (e) {}
              }
            }, 35);
          }
        };

        activeVoices.add(voice);

        // Auto-cleanup slightly after expected voice completion
        var delayMs = Math.max(50, Math.ceil((endTimeSec - audioCtx.currentTime + 0.15) * 1000));
        var autoTimer = setTimeout(function () {
          if (cleaned) return;
          cleaned = true;
          activeVoices.delete(voice);
          for (var n = 0; n < nodes.length; n++) {
            try {
              nodes[n].disconnect();
            } catch (e) {}
          }
        }, delayMs);
        timers.push(autoTimer);

        return voice;
      }

      // -----------------------------------------------------------------------
      // 1. MECH: Heavy Mecha Joint Actuation -> Boost Ignition & Thruster Jet
      // -----------------------------------------------------------------------
      function playMech() {
        var now = audioCtx.currentTime;
        var pitchVar = randRange(0.96, 1.04);
        var voice = registerVoice(now + 1.68);
        var out = voice.bus;

        // Send partial energy to industrial space
        var wet = voice.addNode(audioCtx.createGain());
        wet.gain.value = 0.42;
        out.connect(wet);
        wet.connect(reverbSend);

        // --- Stage A (0.00s - 0.22s): Servo Whine + Hydraulic Pressurization ---
        var servoOsc1 = voice.addSource(audioCtx.createOscillator());
        var servoOsc2 = voice.addSource(audioCtx.createOscillator());
        servoOsc1.type = 'sawtooth';
        servoOsc2.type = 'triangle';
        servoOsc1.frequency.setValueAtTime(145 * pitchVar, now);
        servoOsc1.frequency.exponentialRampToValueAtTime(410 * pitchVar, now + 0.17);
        servoOsc2.frequency.setValueAtTime(293 * pitchVar, now);
        servoOsc2.frequency.exponentialRampToValueAtTime(815 * pitchVar, now + 0.17);

        // Mechanical torque ripple (AM modulation pre-envelope to avoid gate clicks)
        var servoLfo = voice.addSource(audioCtx.createOscillator());
        var servoLfoGain = voice.addNode(audioCtx.createGain());
        var servoModGain = voice.addNode(audioCtx.createGain());
        servoLfo.frequency.setValueAtTime(52, now);
        servoLfo.frequency.linearRampToValueAtTime(86, now + 0.18);
        servoLfoGain.gain.value = 0.28;
        servoModGain.gain.value = 1.0;

        var servoFilter = voice.addNode(audioCtx.createBiquadFilter());
        servoFilter.type = 'bandpass';
        servoFilter.frequency.setValueAtTime(620 * pitchVar, now);
        servoFilter.frequency.exponentialRampToValueAtTime(1750 * pitchVar, now + 0.18);
        servoFilter.Q.value = 2.6;

        var servoGain = voice.addNode(audioCtx.createGain());
        servoGain.gain.setValueAtTime(0.0001, now);
        servoGain.gain.linearRampToValueAtTime(0.24, now + 0.03);
        servoGain.gain.setValueAtTime(0.22, now + 0.15);
        servoGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

        servoOsc1.connect(servoFilter);
        servoOsc2.connect(servoFilter);
        servoFilter.connect(servoModGain);
        servoLfo.connect(servoLfoGain);
        servoLfoGain.connect(servoModGain.gain);
        servoModGain.connect(servoGain);
        servoGain.connect(out);

        servoOsc1.start(now);
        servoOsc2.start(now);
        servoLfo.start(now);
        servoOsc1.stop(now + 0.24);
        servoOsc2.stop(now + 0.24);
        servoLfo.stop(now + 0.24);

        // Hydraulic hiss during joint movement
        var hydSrc = voice.addSource(audioCtx.createBufferSource());
        hydSrc.buffer = whiteNoiseBuf;
        var hydBP = voice.addNode(audioCtx.createBiquadFilter());
        hydBP.type = 'bandpass';
        hydBP.frequency.setValueAtTime(2100, now);
        hydBP.frequency.exponentialRampToValueAtTime(3800, now + 0.16);
        hydBP.Q.value = 3.5;

        var hydGain = voice.addNode(audioCtx.createGain());
        hydGain.gain.setValueAtTime(0.0001, now);
        hydGain.gain.linearRampToValueAtTime(0.16, now + 0.025);
        hydGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

        hydSrc.connect(hydBP);
        hydBP.connect(hydGain);
        hydGain.connect(out);
        hydSrc.start(now, randRange(0, 1.5), 0.22);

        // --- Heavy Vent Latch Clunk (t + 0.145s) ---
        var latchTime = now + 0.145;
        var latchThud = voice.addSource(audioCtx.createOscillator());
        latchThud.type = 'triangle';
        latchThud.frequency.setValueAtTime(140 * pitchVar, latchTime);
        latchThud.frequency.exponentialRampToValueAtTime(42 * pitchVar, latchTime + 0.085);

        var latchThudGain = voice.addNode(audioCtx.createGain());
        latchThudGain.gain.setValueAtTime(0.0001, latchTime);
        latchThudGain.gain.linearRampToValueAtTime(0.45, latchTime + 0.004);
        latchThudGain.gain.exponentialRampToValueAtTime(0.0001, latchTime + 0.10);

        latchThud.connect(latchThudGain);
        latchThudGain.connect(out);
        latchThud.start(latchTime);
        latchThud.stop(latchTime + 0.11);

        // Metallic lock partials
        var latchFreqs = [340, 628, 1085, 1890];
        for (var lf = 0; lf < latchFreqs.length; lf++) {
          var lOsc = voice.addSource(audioCtx.createOscillator());
          lOsc.type = lf % 2 === 0 ? 'square' : 'sine';
          lOsc.frequency.setValueAtTime(latchFreqs[lf] * pitchVar, latchTime);
          lOsc.frequency.exponentialRampToValueAtTime(latchFreqs[lf] * 0.94 * pitchVar, latchTime + 0.07);

          var lGain = voice.addNode(audioCtx.createGain());
          lGain.gain.setValueAtTime(0.0001, latchTime);
          lGain.gain.linearRampToValueAtTime(0.11 / (lf * 0.55 + 1), latchTime + 0.003);
          lGain.gain.exponentialRampToValueAtTime(0.0001, latchTime + 0.055 + (3 - lf) * 0.015);

          lOsc.connect(lGain);
          lGain.connect(out);
          lOsc.start(latchTime);
          lOsc.stop(latchTime + 0.12);
        }

        // --- Stage B (0.20s - 0.50s): High-Pressure Boost Ignition Punch ---
        var ignTime = now + 0.20;

        // Sub-bass combustion punch
        var subOsc = voice.addSource(audioCtx.createOscillator());
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(165 * pitchVar, ignTime);
        subOsc.frequency.exponentialRampToValueAtTime(34 * pitchVar, ignTime + 0.28);

        var subDrive = voice.addNode(audioCtx.createWaveShaper());
        subDrive.curve = warmDriveCurve;

        var subGain = voice.addNode(audioCtx.createGain());
        subGain.gain.setValueAtTime(0.0001, ignTime);
        subGain.gain.linearRampToValueAtTime(0.85, ignTime + 0.012);
        subGain.gain.exponentialRampToValueAtTime(0.18, ignTime + 0.18);
        subGain.gain.exponentialRampToValueAtTime(0.0001, ignTime + 0.44);

        subOsc.connect(subDrive);
        subDrive.connect(subGain);
        subGain.connect(out);
        subOsc.start(ignTime);
        subOsc.stop(ignTime + 0.46);

        // Ignition combustion burst
        var burstSrc = voice.addSource(audioCtx.createBufferSource());
        burstSrc.buffer = whiteNoiseBuf;
        var burstBP = voice.addNode(audioCtx.createBiquadFilter());
        burstBP.type = 'bandpass';
        burstBP.frequency.setValueAtTime(1250, ignTime);
        burstBP.frequency.exponentialRampToValueAtTime(280, ignTime + 0.24);
        burstBP.Q.value = 1.2;

        var burstDrive = voice.addNode(audioCtx.createWaveShaper());
        burstDrive.curve = warmDriveCurve;

        var burstGain = voice.addNode(audioCtx.createGain());
        burstGain.gain.setValueAtTime(0.0001, ignTime);
        burstGain.gain.linearRampToValueAtTime(0.72, ignTime + 0.009);
        burstGain.gain.exponentialRampToValueAtTime(0.0001, ignTime + 0.28);

        burstSrc.connect(burstBP);
        burstBP.connect(burstDrive);
        burstDrive.connect(burstGain);
        burstGain.connect(out);
        burstSrc.start(ignTime, randRange(0, 1.5), 0.30);

        // --- Stage C (0.21s - 1.55s): Sustained High-Pressure Thruster Jet ---
        var jetSrc = voice.addSource(audioCtx.createBufferSource());
        jetSrc.buffer = pinkNoiseBuf;
        jetSrc.loop = true;

        // Low roaring exhaust core
        var jetLowLP = voice.addNode(audioCtx.createBiquadFilter());
        jetLowLP.type = 'lowpass';
        jetLowLP.frequency.setValueAtTime(520, ignTime);
        jetLowLP.frequency.exponentialRampToValueAtTime(160, ignTime + 1.25);
        jetLowLP.Q.value = 2.8;

        var jetDrive = voice.addNode(audioCtx.createWaveShaper());
        jetDrive.curve = warmDriveCurve;

        var jetLowGain = voice.addNode(audioCtx.createGain());
        jetLowGain.gain.setValueAtTime(0.0001, ignTime);
        jetLowGain.gain.linearRampToValueAtTime(0.62, ignTime + 0.045);
        jetLowGain.gain.setValueAtTime(0.56, ignTime + 0.42);
        jetLowGain.gain.exponentialRampToValueAtTime(0.0001, ignTime + 1.30);

        jetSrc.connect(jetLowLP);
        jetLowLP.connect(jetDrive);
        jetDrive.connect(jetLowGain);
        jetLowGain.connect(out);

        // High-velocity supersonic air wash with turbulence modulation
        var jetHiSrc = voice.addSource(audioCtx.createBufferSource());
        jetHiSrc.buffer = whiteNoiseBuf;
        jetHiSrc.loop = true;

        var jetHiBP = voice.addNode(audioCtx.createBiquadFilter());
        jetHiBP.type = 'bandpass';
        jetHiBP.frequency.setValueAtTime(2200, ignTime);
        jetHiBP.frequency.exponentialRampToValueAtTime(740, ignTime + 1.22);
        jetHiBP.Q.value = 1.1;

        var turbLfo = voice.addSource(audioCtx.createOscillator());
        turbLfo.type = 'triangle';
        turbLfo.frequency.setValueAtTime(34, ignTime);
        turbLfo.frequency.linearRampToValueAtTime(19, ignTime + 1.2);
        var turbDepth = voice.addNode(audioCtx.createGain());
        turbDepth.gain.value = 240;
        turbLfo.connect(turbDepth);
        turbDepth.connect(jetHiBP.frequency);

        var jetHiGain = voice.addNode(audioCtx.createGain());
        jetHiGain.gain.setValueAtTime(0.0001, ignTime);
        jetHiGain.gain.linearRampToValueAtTime(0.36, ignTime + 0.035);
        jetHiGain.gain.setValueAtTime(0.30, ignTime + 0.36);
        jetHiGain.gain.exponentialRampToValueAtTime(0.0001, ignTime + 1.26);

        jetHiSrc.connect(jetHiBP);
        jetHiBP.connect(jetHiGain);
        jetHiGain.connect(out);

        // Jet turbine whine spindown
        var turbOsc = voice.addSource(audioCtx.createOscillator());
        turbOsc.type = 'sawtooth';
        turbOsc.frequency.setValueAtTime(1520 * pitchVar, ignTime);
        turbOsc.frequency.exponentialRampToValueAtTime(640 * pitchVar, ignTime + 1.15);

        var turbBP = voice.addNode(audioCtx.createBiquadFilter());
        turbBP.type = 'bandpass';
        turbBP.frequency.setValueAtTime(1520 * pitchVar, ignTime);
        turbBP.frequency.exponentialRampToValueAtTime(640 * pitchVar, ignTime + 1.15);
        turbBP.Q.value = 5.0;

        var turbGain = voice.addNode(audioCtx.createGain());
        turbGain.gain.setValueAtTime(0.0001, ignTime);
        turbGain.gain.linearRampToValueAtTime(0.09, ignTime + 0.05);
        turbGain.gain.exponentialRampToValueAtTime(0.0001, ignTime + 1.15);

        turbOsc.connect(turbBP);
        turbBP.connect(turbGain);
        turbGain.connect(out);

        jetSrc.start(ignTime, randRange(0, 1.0));
        jetHiSrc.start(ignTime, randRange(0, 1.0));
        turbLfo.start(ignTime);
        turbOsc.start(ignTime);

        jetSrc.stop(ignTime + 1.34);
        jetHiSrc.stop(ignTime + 1.30);
        turbLfo.stop(ignTime + 1.30);
        turbOsc.stop(ignTime + 1.20);

        // --- Post-Burn Pneumatic Relief Valve (t + 1.08s) ---
        var ventTime = now + 1.08;
        var ventSrc = voice.addSource(audioCtx.createBufferSource());
        ventSrc.buffer = whiteNoiseBuf;

        var ventHP = voice.addNode(audioCtx.createBiquadFilter());
        ventHP.type = 'bandpass';
        ventHP.frequency.setValueAtTime(4400, ventTime);
        ventHP.frequency.exponentialRampToValueAtTime(2600, ventTime + 0.36);
        ventHP.Q.value = 3.2;

        var ventGain = voice.addNode(audioCtx.createGain());
        ventGain.gain.setValueAtTime(0.0001, ventTime);
        ventGain.gain.linearRampToValueAtTime(0.14, ventTime + 0.02);
        ventGain.gain.exponentialRampToValueAtTime(0.0001, ventTime + 0.42);

        ventSrc.connect(ventHP);
        ventHP.connect(ventGain);
        ventGain.connect(out);
        ventSrc.start(ventTime, randRange(0, 1.5), 0.45);
      }

      // -----------------------------------------------------------------------
      // 2. PHYSICS: Large Kinetic Cannon / Pile Bunker Armor Impact & Debris
      // -----------------------------------------------------------------------
      function playPhysics() {
        var now = audioCtx.currentTime;
        var pitchVar = randRange(0.95, 1.05);
        var voice = registerVoice(now + 2.15);
        var out = voice.bus;

        // Industrial hall echo send
        var wet = voice.addNode(audioCtx.createGain());
        wet.gain.value = 0.55;
        out.connect(wet);
        wet.connect(reverbSend);

        // --- Layer 1: Hyper-Transient Kinetic Crack & Armor Puncture (0.00s - 0.06s) ---
        var crackSrc = voice.addSource(audioCtx.createBufferSource());
        crackSrc.buffer = whiteNoiseBuf;
        var crackHP = voice.addNode(audioCtx.createBiquadFilter());
        crackHP.type = 'highpass';
        crackHP.frequency.value = 950;

        var crackDrive = voice.addNode(audioCtx.createWaveShaper());
        crackDrive.curve = heavyCrunchCurve;

        var crackGain = voice.addNode(audioCtx.createGain());
        crackGain.gain.setValueAtTime(0.85, now);
        crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

        crackSrc.connect(crackHP);
        crackHP.connect(crackDrive);
        crackDrive.connect(crackGain);
        crackGain.connect(out);
        crackSrc.start(now, randRange(0, 1.5), 0.06);

        // FM Pile-Bunker Metallic Spike Rip
        var fmCarrier = voice.addSource(audioCtx.createOscillator());
        var fmMod = voice.addSource(audioCtx.createOscillator());
        var fmDepth = voice.addNode(audioCtx.createGain());

        fmCarrier.type = 'sawtooth';
        fmCarrier.frequency.setValueAtTime(540 * pitchVar, now);
        fmCarrier.frequency.exponentialRampToValueAtTime(72 * pitchVar, now + 0.09);

        fmMod.type = 'square';
        fmMod.frequency.setValueAtTime(817 * pitchVar, now);
        fmMod.frequency.exponentialRampToValueAtTime(210 * pitchVar, now + 0.08);

        fmDepth.gain.setValueAtTime(1600, now);
        fmDepth.gain.exponentialRampToValueAtTime(20, now + 0.09);

        var fmGain = voice.addNode(audioCtx.createGain());
        fmGain.gain.setValueAtTime(0.55, now);
        fmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

        fmMod.connect(fmDepth);
        fmDepth.connect(fmCarrier.frequency);
        fmCarrier.connect(fmGain);
        fmGain.connect(out);

        fmCarrier.start(now);
        fmMod.start(now);
        fmCarrier.stop(now + 0.14);
        fmMod.stop(now + 0.14);

        // --- Layer 2: Massive Sub-Bass Shockwave & Armor Crush ---
        var subOsc = voice.addSource(audioCtx.createOscillator());
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(140 * pitchVar, now);
        subOsc.frequency.exponentialRampToValueAtTime(29 * pitchVar, now + 0.42);

        var subDrive = voice.addNode(audioCtx.createWaveShaper());
        subDrive.curve = warmDriveCurve;

        var subGain = voice.addNode(audioCtx.createGain());
        subGain.gain.setValueAtTime(0.0001, now);
        subGain.gain.linearRampToValueAtTime(0.95, now + 0.006);
        subGain.gain.exponentialRampToValueAtTime(0.24, now + 0.18);
        subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

        subOsc.connect(subDrive);
        subDrive.connect(subGain);
        subGain.connect(out);
        subOsc.start(now);
        subOsc.stop(now + 0.58);

        // Heavy distorted low-mid hull crush
        var crushSrc = voice.addSource(audioCtx.createBufferSource());
        crushSrc.buffer = pinkNoiseBuf;
        var crushLP = voice.addNode(audioCtx.createBiquadFilter());
        crushLP.type = 'lowpass';
        crushLP.frequency.setValueAtTime(1100, now);
        crushLP.frequency.exponentialRampToValueAtTime(125, now + 0.48);
        crushLP.Q.value = 3.2;

        var crushDrive = voice.addNode(audioCtx.createWaveShaper());
        crushDrive.curve = heavyCrunchCurve;

        var crushGain = voice.addNode(audioCtx.createGain());
        crushGain.gain.setValueAtTime(0.75, now);
        crushGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

        crushSrc.connect(crushLP);
        crushLP.connect(crushDrive);
        crushDrive.connect(crushGain);
        crushGain.connect(out);
        crushSrc.start(now, randRange(0, 1.5), 0.58);

        // --- Layer 3: Modal Heavy Steel Plate Clang & Structural Warp ---
        var modes = [
          { f: 228, amp: 0.26, dec: 0.92, pan: -0.25 },
          { f: 394, amp: 0.22, dec: 0.78, pan: 0.30 },
          { f: 671, amp: 0.19, dec: 0.64, pan: -0.40 },
          { f: 1038, amp: 0.15, dec: 0.46, pan: 0.45 },
          { f: 1585, amp: 0.12, dec: 0.34, pan: -0.20 },
          { f: 2340, amp: 0.09, dec: 0.24, pan: 0.35 },
          { f: 3490, amp: 0.06, dec: 0.16, pan: 0.0 }
        ];

        for (var m = 0; m < modes.length; m++) {
          var md = modes[m];
          var mOsc = voice.addSource(audioCtx.createOscillator());
          mOsc.type = m < 2 ? 'triangle' : 'sine';
          var f0 = md.f * pitchVar * randRange(0.985, 1.015);
          mOsc.frequency.setValueAtTime(f0, now);
          // Subtle downward pitch sag mimics heavy steel plate buckling
          mOsc.frequency.exponentialRampToValueAtTime(f0 * 0.94, now + md.dec);

          var mGain = voice.addNode(audioCtx.createGain());
          mGain.gain.setValueAtTime(0.0001, now);
          mGain.gain.linearRampToValueAtTime(md.amp, now + 0.004);
          mGain.gain.exponentialRampToValueAtTime(0.0001, now + md.dec);

          var mPan = voice.addNode(createPanner(audioCtx, md.pan));

          mOsc.connect(mGain);
          mGain.connect(mPan);
          mPan.connect(out);
          mOsc.start(now);
          mOsc.stop(now + md.dec + 0.02);
        }

        // --- Layer 4: Metal Shearing / Tearing Bursts (0.05s - 0.42s) ---
        var tearTimes = [0.055, 0.125, 0.21, 0.31];
        for (var tr = 0; tr < tearTimes.length; tr++) {
          var tStart = now + tearTimes[tr] + randRange(-0.01, 0.015);
          var tSrc = voice.addSource(audioCtx.createBufferSource());
          tSrc.buffer = whiteNoiseBuf;

          var tBP = voice.addNode(audioCtx.createBiquadFilter());
          tBP.type = 'bandpass';
          tBP.frequency.setValueAtTime(randRange(1100, 2600), tStart);
          tBP.frequency.exponentialRampToValueAtTime(randRange(550, 950), tStart + 0.11);
          tBP.Q.value = 5.5;

          var tGain = voice.addNode(audioCtx.createGain());
          tGain.gain.setValueAtTime(0.0001, tStart);
          tGain.gain.linearRampToValueAtTime(0.26 * (1 - tr * 0.18), tStart + 0.01);
          tGain.gain.exponentialRampToValueAtTime(0.0001, tStart + 0.13);

          var tPan = voice.addNode(createPanner(audioCtx, randRange(-0.6, 0.6)));
          tSrc.connect(tBP);
          tBP.connect(tGain);
          tGain.connect(tPan);
          tPan.connect(out);
          tSrc.start(tStart, randRange(0, 1.5), 0.15);
        }

        // --- Layer 5: Scattered Metal Debris & Shrapnel Clatter (0.18s - 1.95s) ---
        var debrisCount = 12;
        var cursor = 0.18;
        for (var d = 0; d < debrisCount; d++) {
          cursor += randRange(0.045, 0.11 + d * 0.018);
          var dTime = now + cursor;
          if (dTime > now + 1.88) break;

          var dPanVal = randRange(-0.85, 0.85);
          var baseFreq = randRange(1350, 4400);
          var baseAmp = randRange(0.05, 0.13) * Math.max(0.28, 1 - d / (debrisCount + 2));

          // Schedule primary impact + quieter bounce
          var bounces = d < 7 ? 2 : 1;
          for (var b = 0; b < bounces; b++) {
            var bTime = dTime + b * randRange(0.048, 0.095);
            var bAmp = baseAmp * (b === 0 ? 1 : 0.42);
            var bDur = randRange(0.028, 0.075) * (b === 0 ? 1 : 0.7);
            var bPan = voice.addNode(createPanner(audioCtx, dPanVal));

            // Two inharmonic metallic partials per shrapnel piece
            var p1 = voice.addSource(audioCtx.createOscillator());
            var p2 = voice.addSource(audioCtx.createOscillator());
            p1.type = 'triangle';
            p2.type = 'sine';
            p1.frequency.setValueAtTime(baseFreq * (b === 0 ? 1 : 1.04), bTime);
            p2.frequency.setValueAtTime(baseFreq * randRange(1.42, 1.78), bTime);

            var pGain = voice.addNode(audioCtx.createGain());
            pGain.gain.setValueAtTime(0.0001, bTime);
            pGain.gain.linearRampToValueAtTime(bAmp, bTime + 0.002);
            pGain.gain.exponentialRampToValueAtTime(0.0001, bTime + bDur);

            p1.connect(pGain);
            p2.connect(pGain);
            pGain.connect(bPan);
            bPan.connect(out);

            p1.start(bTime);
            p2.start(bTime);
            p1.stop(bTime + bDur + 0.01);
            p2.stop(bTime + bDur + 0.01);

            // Crisp micro-clink noise impulse on primary hit
            if (b === 0) {
              var clinkSrc = voice.addSource(audioCtx.createBufferSource());
              clinkSrc.buffer = whiteNoiseBuf;
              var clinkHP = voice.addNode(audioCtx.createBiquadFilter());
              clinkHP.type = 'highpass';
              clinkHP.frequency.value = 3200;
              var clinkGain = voice.addNode(audioCtx.createGain());
              clinkGain.gain.setValueAtTime(bAmp * 0.9, bTime);
              clinkGain.gain.exponentialRampToValueAtTime(0.0001, bTime + 0.014);

              clinkSrc.connect(clinkHP);
              clinkHP.connect(clinkGain);
              clinkGain.connect(bPan);
              clinkSrc.start(bTime, randRange(0, 1.5), 0.02);
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3. UI: Lock-On Acquisition / FCS Confirmation / Military Sci-Fi HUD
      // -----------------------------------------------------------------------
      function playUI() {
        var now = audioCtx.currentTime;
        var voice = registerVoice(now + 0.45);
        var out = voice.bus;

        // Crisp high-pass & presence polish so UI always cuts cleanly through combat
        var uiBus = voice.addNode(audioCtx.createBiquadFilter());
        uiBus.type = 'highpass';
        uiBus.frequency.value = 320;

        var uiPresence = voice.addNode(audioCtx.createBiquadFilter());
        uiPresence.type = 'peaking';
        uiPresence.frequency.value = 2400;
        uiPresence.Q.value = 1.4;
        uiPresence.gain.value = 3.5;

        uiBus.connect(uiPresence);
        uiPresence.connect(out);

        // --- Stage 1: Rapid FCS Telemetry Seek Micro-Pulses (3 tight chirps) ---
        var seekFreqs = [1320, 1760, 2349.3]; // E6, A6, D7
        for (var i = 0; i < seekFreqs.length; i++) {
          var t = now + i * 0.023;

          var sOsc = voice.addSource(audioCtx.createOscillator());
          sOsc.type = 'triangle';
          sOsc.frequency.setValueAtTime(seekFreqs[i], t);

          var sHarm = voice.addSource(audioCtx.createOscillator());
          sHarm.type = 'square';
          sHarm.frequency.setValueAtTime(seekFreqs[i] * 2, t);

          var sHarmGain = voice.addNode(audioCtx.createGain());
          sHarmGain.gain.value = 0.14;

          var sEnv = voice.addNode(audioCtx.createGain());
          sEnv.gain.setValueAtTime(0.0001, t);
          sEnv.gain.linearRampToValueAtTime(0.24, t + 0.002);
          sEnv.gain.setValueAtTime(0.22, t + 0.012);
          sEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.019);

          sOsc.connect(sEnv);
          sHarm.connect(sHarmGain);
          sHarmGain.connect(sEnv);
          sEnv.connect(uiBus);

          sOsc.start(t);
          sHarm.start(t);
          sOsc.stop(t + 0.022);
          sHarm.stop(t + 0.022);
        }

        // --- Stage 2: Hard FCS Lock-On Confirmation Chord (t + 0.075s) ---
        var lockTime = now + 0.075;

        // Micro cockpit relay switch transient
        var clickSrc = voice.addSource(audioCtx.createBufferSource());
        clickSrc.buffer = whiteNoiseBuf;
        var clickBP = voice.addNode(audioCtx.createBiquadFilter());
        clickBP.type = 'bandpass';
        clickBP.frequency.value = 5200;
        clickBP.Q.value = 2.0;
        var clickGain = voice.addNode(audioCtx.createGain());
        clickGain.gain.setValueAtTime(0.28, lockTime);
        clickGain.gain.exponentialRampToValueAtTime(0.0001, lockTime + 0.007);

        clickSrc.connect(clickBP);
        clickBP.connect(clickGain);
        clickGain.connect(uiBus);
        clickSrc.start(lockTime, randRange(0, 1.5), 0.01);

        // Main lock tone + metallic overtone + crisp sub-body
        var lockTones = [
          { freq: 880, type: 'triangle', amp: 0.16 },   // A5 body
          { freq: 1760, type: 'sine', amp: 0.34 },      // A6 primary lock
          { freq: 2637, type: 'sine', amp: 0.18 },      // E7 crisp fifth
          { freq: 3520, type: 'triangle', amp: 0.07 }   // A7 edge shimmer
        ];

        // Quick FM bite on lock attack (first 12ms)
        var biteMod = voice.addSource(audioCtx.createOscillator());
        biteMod.type = 'sine';
        biteMod.frequency.value = 3520;
        var biteDepth = voice.addNode(audioCtx.createGain());
        biteDepth.gain.setValueAtTime(420, lockTime);
        biteDepth.gain.exponentialRampToValueAtTime(1, lockTime + 0.015);
        biteMod.connect(biteDepth);
        biteMod.start(lockTime);
        biteMod.stop(lockTime + 0.02);

        for (var lt = 0; lt < lockTones.length; lt++) {
          var cfg = lockTones[lt];
          var osc = voice.addSource(audioCtx.createOscillator());
          osc.type = cfg.type;
          osc.frequency.setValueAtTime(cfg.freq, lockTime);
          if (lt === 1) {
            biteDepth.connect(osc.frequency);
          }

          var env = voice.addNode(audioCtx.createGain());
          env.gain.setValueAtTime(0.0001, lockTime);
          env.gain.linearRampToValueAtTime(cfg.amp, lockTime + 0.0025);
          env.gain.setValueAtTime(cfg.amp * 0.92, lockTime + 0.068);
          env.gain.exponentialRampToValueAtTime(0.0001, lockTime + 0.125);

          // Secondary confirmation echo pulse (classic digital reticle lock-verify)
          var echoTime = lockTime + 0.145;
          env.gain.setValueAtTime(0.0001, echoTime);
          env.gain.linearRampToValueAtTime(cfg.amp * 0.44, echoTime + 0.003);
          env.gain.exponentialRampToValueAtTime(0.0001, echoTime + 0.11);

          osc.connect(env);
          env.connect(uiBus);
          osc.start(lockTime);
          osc.stop(lockTime + 0.27);
        }
      }

      // -----------------------------------------------------------------------
      // 4. ENV: Ruined Megastructure / Wasteland Wind & Low-Frequency Ambience
      // -----------------------------------------------------------------------
      var envActive = false;
      var envSession = null;
      var envSessionsAll = new Set();

      function teardownEnvSession(session, immediate) {
        if (!session || session.disconnected) return;
        session.stopped = true;

        if (session.creakInterval) {
          clearInterval(session.creakInterval);
          session.creakInterval = null;
        }
        if (session.fadeTimer) {
          clearTimeout(session.fadeTimer);
          session.fadeTimer = null;
        }

        var now = audioCtx.currentTime;
        var fadeSec = immediate ? 0.015 : 0.65;
        try {
          session.envGain.gain.cancelScheduledValues(now);
          session.envGain.gain.setValueAtTime(Math.max(0.0001, session.envGain.gain.value), now);
          session.envGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
        } catch (e) {}

        var stopAt = now + fadeSec + 0.015;
        for (var i = 0; i < session.sources.length; i++) {
          try {
            session.sources[i].stop(stopAt);
          } catch (e) {}
        }
        session.groanSources.forEach(function (gSrc) {
          try {
            gSrc.stop(stopAt);
          } catch (e) {}
        });
        session.groanSources.clear();

        session.fadeTimer = setTimeout(function () {
          session.disconnected = true;
          envSessionsAll.delete(session);
          for (var n = 0; n < session.nodes.length; n++) {
            try {
              session.nodes[n].disconnect();
            } catch (e) {}
          }
        }, Math.ceil((fadeSec + 0.06) * 1000));
      }

      function triggerDistantGroan(session) {
        if (!session || session.stopped || audioCtx.state !== 'running') return;
        var now = audioCtx.currentTime;
        var dur = randRange(1.8, 3.2);
        var base = randRange(58, 96);

        var osc = audioCtx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(base, now);
        osc.frequency.linearRampToValueAtTime(base * randRange(0.84, 0.93), now + dur);

        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(base * 2.5, now);
        bp.frequency.linearRampToValueAtTime(base * 1.4, now + dur);
        bp.Q.value = 9.0;

        var g = audioCtx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.06, now + dur * 0.35);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        var pan = createPanner(audioCtx, randRange(-0.75, 0.75));
        osc.connect(bp);
        bp.connect(g);
        g.connect(pan);
        pan.connect(session.envGain);

        session.groanSources.add(osc);
        osc.start(now);
        osc.stop(now + dur + 0.05);
        osc.onended = function () {
          session.groanSources.delete(osc);
          try {
            osc.disconnect();
            bp.disconnect();
            g.disconnect();
            pan.disconnect();
          } catch (e) {}
        };
      }

      function startEnv() {
        var now = audioCtx.currentTime;
        var session = {
          stopped: false,
          disconnected: false,
          sources: [],
          groanSources: new Set(),
          nodes: [],
          envGain: null,
          creakInterval: null,
          fadeTimer: null
        };
        envSessionsAll.add(session);

        var envGain = audioCtx.createGain();
        envGain.gain.setValueAtTime(0.0001, now);
        envGain.gain.linearRampToValueAtTime(0.72, now + 0.85);
        envGain.connect(masterGain);
        session.envGain = envGain;
        session.nodes.push(envGain);

        var envWet = audioCtx.createGain();
        envWet.gain.value = 0.50;
        envWet.connect(reverbSend);
        envGain.connect(envWet);
        session.nodes.push(envWet);

        // --- Layer 1: Deep Megastructure Sub-Rumble / Distant Industrial Reactor ---
        var drone1 = audioCtx.createOscillator();
        var drone2 = audioCtx.createOscillator();
        var drone3 = audioCtx.createOscillator();
        drone1.type = 'sine';
        drone2.type = 'triangle';
        drone3.type = 'sawtooth';
        drone1.frequency.value = 41.5;
        drone2.frequency.value = 62.2;
        drone3.frequency.value = 83.4;

        var droneLP = audioCtx.createBiquadFilter();
        droneLP.type = 'lowpass';
        droneLP.frequency.value = 130;
        droneLP.Q.value = 1.6;

        var droneGain = audioCtx.createGain();
        droneGain.gain.value = 0.22;

        // Slow structural breathing LFO
        var droneLfo = audioCtx.createOscillator();
        droneLfo.frequency.value = 0.085;
        var droneLfoDepth = audioCtx.createGain();
        droneLfoDepth.gain.value = 0.065;
        droneLfo.connect(droneLfoDepth);
        droneLfoDepth.connect(droneGain.gain);

        drone1.connect(droneLP);
        drone2.connect(droneLP);
        drone3.connect(droneLP);
        droneLP.connect(droneGain);
        droneGain.connect(envGain);

        session.sources.push(drone1, drone2, drone3, droneLfo);
        session.nodes.push(droneLP, droneGain, droneLfoDepth);

        // --- Layer 2: Low Hollow Wind Tunnel Drone ---
        var windLowSrc = audioCtx.createBufferSource();
        windLowSrc.buffer = pinkNoiseBuf;
        windLowSrc.loop = true;

        var windLowBP = audioCtx.createBiquadFilter();
        windLowBP.type = 'bandpass';
        windLowBP.frequency.value = 230;
        windLowBP.Q.value = 3.0;

        var windLowLfo = audioCtx.createOscillator();
        windLowLfo.frequency.value = 0.068;
        var windLowLfoDepth = audioCtx.createGain();
        windLowLfoDepth.gain.value = 105;
        windLowLfo.connect(windLowLfoDepth);
        windLowLfoDepth.connect(windLowBP.frequency);

        var windLowGain = audioCtx.createGain();
        windLowGain.gain.value = 0.58;

        windLowSrc.connect(windLowBP);
        windLowBP.connect(windLowGain);
        windLowGain.connect(envGain);

        session.sources.push(windLowSrc, windLowLfo);
        session.nodes.push(windLowBP, windLowLfoDepth, windLowGain);

        // --- Layer 3: Whistling Wind & Dust Gusts Through Steel Girders ---
        var windHiSrc = audioCtx.createBufferSource();
        windHiSrc.buffer = whiteNoiseBuf;
        windHiSrc.loop = true;

        var windHiBP = audioCtx.createBiquadFilter();
        windHiBP.type = 'bandpass';
        windHiBP.frequency.value = 780;
        windHiBP.Q.value = 4.6;

        var windHiFreqLfo = audioCtx.createOscillator();
        windHiFreqLfo.frequency.value = 0.11;
        var windHiFreqDepth = audioCtx.createGain();
        windHiFreqDepth.gain.value = 340;
        windHiFreqLfo.connect(windHiFreqDepth);
        windHiFreqDepth.connect(windHiBP.frequency);

        var windHiGain = audioCtx.createGain();
        windHiGain.gain.value = 0.13;

        var windGustLfo = audioCtx.createOscillator();
        windGustLfo.frequency.value = 0.055;
        var windGustDepth = audioCtx.createGain();
        windGustDepth.gain.value = 0.085;
        windGustLfo.connect(windGustDepth);
        windGustDepth.connect(windHiGain.gain);

        // Stereo drift for wind gusts
        var windPan = createPanner(audioCtx, 0);
        if (windPan.pan) {
          var panLfo = audioCtx.createOscillator();
          panLfo.frequency.value = 0.043;
          var panDepth = audioCtx.createGain();
          panDepth.gain.value = 0.55;
          panLfo.connect(panDepth);
          panDepth.connect(windPan.pan);
          session.sources.push(panLfo);
          session.nodes.push(panDepth);
          panLfo.start(now);
        }

        windHiSrc.connect(windHiBP);
        windHiBP.connect(windHiGain);
        windHiGain.connect(windPan);
        windPan.connect(envGain);

        session.sources.push(windHiSrc, windHiFreqLfo, windGustLfo);
        session.nodes.push(windHiBP, windHiFreqDepth, windHiGain, windGustDepth, windPan);

        // --- Layer 4: Fine Sand / Industrial Grit Hiss ---
        var dustSrc = audioCtx.createBufferSource();
        dustSrc.buffer = whiteNoiseBuf;
        dustSrc.loop = true;

        var dustBP = audioCtx.createBiquadFilter();
        dustBP.type = 'bandpass';
        dustBP.frequency.value = 3400;
        dustBP.Q.value = 1.4;

        var dustGain = audioCtx.createGain();
        dustGain.gain.value = 0.032;

        // Swell grit with the wind gusts
        var dustGustDepth = audioCtx.createGain();
        dustGustDepth.gain.value = 0.022;
        windGustLfo.connect(dustGustDepth);
        dustGustDepth.connect(dustGain.gain);

        dustSrc.connect(dustBP);
        dustBP.connect(dustGain);
        dustGain.connect(envGain);

        session.sources.push(dustSrc);
        session.nodes.push(dustBP, dustGain, dustGustDepth);

        // --- Layer 5: Hollow Metallic Duct Resonance ---
        var ductBP = audioCtx.createBiquadFilter();
        ductBP.type = 'bandpass';
        ductBP.frequency.value = 312;
        ductBP.Q.value = 14;

        var ductGain = audioCtx.createGain();
        ductGain.gain.value = 0.14;

        windLowSrc.connect(ductBP);
        ductBP.connect(ductGain);
        ductGain.connect(envGain);
        session.nodes.push(ductBP, ductGain);

        // Start all continuous sources
        drone1.start(now);
        drone2.start(now);
        drone3.start(now);
        droneLfo.start(now);
        windLowSrc.start(now, 0.2);
        windLowLfo.start(now);
        windHiSrc.start(now, 1.3);
        windHiFreqLfo.start(now);
        windGustLfo.start(now);
        dustSrc.start(now, 2.1);

        // Occasional distant structural metal groan deep in the background
        session.creakInterval = setInterval(function () {
          if (Math.random() < 0.65) {
            triggerDistantGroan(session);
          }
        }, 5200);

        return session;
      }

      // -----------------------------------------------------------------------
      // Public Engine API
      // -----------------------------------------------------------------------
      return {
        trigger: function (id) {
          if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
            try { audioCtx.resume(); } catch (e) {}
          }
          if (id === 'mech') {
            playMech();
          } else if (id === 'physics') {
            playPhysics();
          } else if (id === 'ui') {
            playUI();
          }
        },

        setEnv: function (enabled) {
          var next = !!enabled;
          if (next === envActive) return;
          envActive = next;

          if (envActive) {
            if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
              try { audioCtx.resume(); } catch (e) {}
            }
            if (envSession) {
              teardownEnvSession(envSession, false);
            }
            envSession = startEnv();
          } else {
            if (envSession) {
              teardownEnvSession(envSession, false);
              envSession = null;
            }
          }
        },

        stopAll: function () {
          // Stop all active one-shot voices
          activeVoices.forEach(function (voice) {
            voice.stop();
          });
          activeVoices.clear();

          // Immediately halt all active & fading environment loops
          envActive = false;
          envSession = null;
          envSessionsAll.forEach(function (sess) {
            teardownEnvSession(sess, true);
          });
        },

        meta: {
          summary:
            '重厚な鋼鉄感と荒廃SFの空気感を、多層レイヤー合成・非調和モーダル共鳴・ウェーブシェイパー歪み・手続き型インダストリアル残響（Convolver IR）のみで構築した素の Web Audio API 効果音エンジンです。',
          notes: [
            '・mech（機械SE）: サーボ駆動（ノコギリ波＋三角波スイープ＋AMトルク変調）と油圧ヒス→金属ラッチ噛み込み→高圧点火サブパンチ（非対称サチュレーション）→乱流モジュレーション付き二層スラスター噴射＋タービン降下音→排気リリーフバルブ音までを時系列で合成。',
            '・physics（物理SE）: 装甲貫通クラック＋FMパイルバンカー金属裂傷→ハードクリップ歪み付き重低音衝撃波→7本の非調和モーダル共鳴（わずかなピッチ低下で鉄板の座屈を表現）→鋼板引き裂きバースト→ステレオ定位＋バウンド付きの金属破片クラッターを段階的にスケジューリング。',
            '・env（環境SE）: 遠方の巨大構造物を思わせる低周波リアクター唸り（3発振器＋極低速LFO）＋低域ダクト風＋ステレオ揺らぎを伴う鉄骨の風切り音＆砂塵ヒス＋高Q金属ダクト共鳴＋周期的に遠くで響く構造物の金属軋みをフェード付きループで構成。',
            '・ui（UI SE）: ミリタリーSF HUD/FCS を想定した超高速テレメトリ捕捉3連パルス→コックピットリレークリック＋アタックFMエッジ付き硬質ロックオン和音（A6+E7+A5）＋確認用マイクロエコーを、中低域カットとプレゼンス強調で戦闘音に埋もれない明瞭な音像に調整。'
          ].join('\n')
        }
      };
    }
  };
})();
