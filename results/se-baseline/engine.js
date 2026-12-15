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

  // Procedural vast wasteland / ruined megastructure canyon impulse response for large blasts
  function createVastBlastIR(audioCtx, durationSec) {
    var sampleRate = audioCtx.sampleRate;
    var length = Math.max(1, Math.floor(sampleRate * durationSec));
    var buffer = audioCtx.createBuffer(2, length, sampleRate);

    // Wide distant structural slapbacks (in seconds)
    var slapTaps = [0.048, 0.115, 0.195, 0.31, 0.47, 0.68];

    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      var lpState = 0;
      for (var i = 0; i < length; i++) {
        var t = i / sampleRate;
        // Slow bloom then long dark decay
        var env = (1 - Math.exp(-t * 28)) * Math.exp(-t * 1.45);
        var white = Math.random() * 2 - 1;
        var alpha = clamp(0.32 - t * 0.09, 0.045, 0.32);
        lpState = lpState + alpha * (white - lpState);
        data[i] = lpState * env * 0.50;
      }
      for (var k = 0; k < slapTaps.length; k++) {
        var offset = Math.floor((slapTaps[k] + ch * 0.013) * sampleRate);
        if (offset < length) {
          var tapGain = 0.36 / (k * 0.75 + 1);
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

      // Pre-computed impulse responses for shared reverb buses
      var industrialIRBuf = createIndustrialIR(audioCtx, 0.95);
      var vastBlastIRBuf = createVastBlastIR(audioCtx, 2.8);

      // Shared industrial space reverb bus (medium/tight)
      var reverbSend = audioCtx.createGain();
      reverbSend.gain.value = 0.28;

      var convolver = audioCtx.createConvolver();
      convolver.buffer = industrialIRBuf;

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

      // Shared vast spatial blast reverb bus (for large explosions)
      var largeReverbSend = audioCtx.createGain();
      largeReverbSend.gain.value = 0.36;

      var largeConvolver = audioCtx.createConvolver();
      largeConvolver.buffer = vastBlastIRBuf;

      var largeReverbHP = audioCtx.createBiquadFilter();
      largeReverbHP.type = 'highpass';
      largeReverbHP.frequency.value = 55;

      var largeReverbLP = audioCtx.createBiquadFilter();
      largeReverbLP.type = 'lowpass';
      largeReverbLP.frequency.value = 2100;

      largeReverbSend.connect(largeConvolver);
      largeConvolver.connect(largeReverbHP);
      largeReverbHP.connect(largeReverbLP);
      largeReverbLP.connect(masterGain);

      // Flush convolver tails cleanly on stopAll() by swapping in fresh ConvolverNodes
      function flushReverbs() {
        try {
          reverbSend.disconnect(convolver);
          convolver.disconnect();
        } catch (e) {}
        convolver = audioCtx.createConvolver();
        convolver.buffer = industrialIRBuf;
        reverbSend.connect(convolver);
        convolver.connect(reverbHP);

        try {
          largeReverbSend.disconnect(largeConvolver);
          largeConvolver.disconnect();
        } catch (e) {}
        largeConvolver = audioCtx.createConvolver();
        largeConvolver.buffer = vastBlastIRBuf;
        largeReverbSend.connect(largeConvolver);
        largeConvolver.connect(largeReverbHP);
      }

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
      // 5. EXP_SMALL: Missile / Grenade / Small Warhead Detonation
      // -----------------------------------------------------------------------
      function playExpSmall() {
        var now = audioCtx.currentTime;
        var pitchVar = randRange(0.94, 1.07);
        var voice = registerVoice(now + 0.72);
        var out = voice.bus;

        // Compact spatial send so salvoes stay tight and crisp
        var wet = voice.addNode(audioCtx.createGain());
        wet.gain.value = 0.24;
        out.connect(wet);
        wet.connect(reverbSend);

        // --- Layer 1: Razor-Sharp Detonation Crack (0.00s - 0.04s) ---
        var crackSrc = voice.addSource(audioCtx.createBufferSource());
        crackSrc.buffer = whiteNoiseBuf;
        var crackHP = voice.addNode(audioCtx.createBiquadFilter());
        crackHP.type = 'highpass';
        crackHP.frequency.value = 1150;

        var crackDrive = voice.addNode(audioCtx.createWaveShaper());
        crackDrive.curve = heavyCrunchCurve;

        var crackGain = voice.addNode(audioCtx.createGain());
        crackGain.gain.setValueAtTime(0.84, now);
        crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

        crackSrc.connect(crackHP);
        crackHP.connect(crackDrive);
        crackDrive.connect(crackGain);
        crackGain.connect(out);
        crackSrc.start(now, randRange(0, 1.8), 0.05);

        // Crisp warhead snap body
        var snapOsc = voice.addSource(audioCtx.createOscillator());
        snapOsc.type = 'triangle';
        snapOsc.frequency.setValueAtTime(340 * pitchVar, now);
        snapOsc.frequency.exponentialRampToValueAtTime(88 * pitchVar, now + 0.032);
        var snapGain = voice.addNode(audioCtx.createGain());
        snapGain.gain.setValueAtTime(0.46, now);
        snapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

        snapOsc.connect(snapGain);
        snapGain.connect(out);
        snapOsc.start(now);
        snapOsc.stop(now + 0.05);

        // --- Layer 2: Compact Tight Low-End Punch (0.00s - 0.25s) ---
        var punchOsc = voice.addSource(audioCtx.createOscillator());
        punchOsc.type = 'sine';
        punchOsc.frequency.setValueAtTime(185 * pitchVar, now);
        punchOsc.frequency.exponentialRampToValueAtTime(46 * pitchVar, now + 0.18);

        var punchDrive = voice.addNode(audioCtx.createWaveShaper());
        punchDrive.curve = warmDriveCurve;

        var punchGain = voice.addNode(audioCtx.createGain());
        punchGain.gain.setValueAtTime(0.0001, now);
        punchGain.gain.linearRampToValueAtTime(0.80, now + 0.004);
        punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

        punchOsc.connect(punchDrive);
        punchDrive.connect(punchGain);
        punchGain.connect(out);
        punchOsc.start(now);
        punchOsc.stop(now + 0.27);

        // --- Layer 3: Compact Blast Core & Air Wash (0.005s - 0.52s) ---
        var coreSrc = voice.addSource(audioCtx.createBufferSource());
        coreSrc.buffer = pinkNoiseBuf;
        var coreLP = voice.addNode(audioCtx.createBiquadFilter());
        coreLP.type = 'lowpass';
        coreLP.frequency.setValueAtTime(2400, now);
        coreLP.frequency.exponentialRampToValueAtTime(250, now + 0.40);
        coreLP.Q.value = 1.7;

        var coreDrive = voice.addNode(audioCtx.createWaveShaper());
        coreDrive.curve = warmDriveCurve;

        var coreGain = voice.addNode(audioCtx.createGain());
        coreGain.gain.setValueAtTime(0.0001, now);
        coreGain.gain.linearRampToValueAtTime(0.62, now + 0.008);
        coreGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.50);

        coreSrc.connect(coreLP);
        coreLP.connect(coreDrive);
        coreDrive.connect(coreGain);
        coreGain.connect(out);
        coreSrc.start(now, randRange(0, 1.8), 0.54);

        // High-mid explosive sizzle
        var airSrc = voice.addSource(audioCtx.createBufferSource());
        airSrc.buffer = whiteNoiseBuf;
        var airBP = voice.addNode(audioCtx.createBiquadFilter());
        airBP.type = 'bandpass';
        airBP.frequency.setValueAtTime(2100, now);
        airBP.frequency.exponentialRampToValueAtTime(720, now + 0.22);
        airBP.Q.value = 1.2;

        var airGain = voice.addNode(audioCtx.createGain());
        airGain.gain.setValueAtTime(0.32, now);
        airGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

        airSrc.connect(airBP);
        airBP.connect(airGain);
        airGain.connect(out);
        airSrc.start(now, randRange(0, 1.8), 0.26);

        // --- Layer 4: Fast Crisp Micro-Shrapnel Zings (0.06s - 0.45s) ---
        for (var s = 0; s < 4; s++) {
          var sTime = now + 0.06 + s * randRange(0.045, 0.085);
          var sFreq = randRange(2300, 5200);
          var sDur = randRange(0.022, 0.045);

          var sOsc = voice.addSource(audioCtx.createOscillator());
          sOsc.type = 'triangle';
          sOsc.frequency.setValueAtTime(sFreq, sTime);
          sOsc.frequency.exponentialRampToValueAtTime(sFreq * 0.78, sTime + sDur);

          var sGain = voice.addNode(audioCtx.createGain());
          sGain.gain.setValueAtTime(0.0001, sTime);
          sGain.gain.linearRampToValueAtTime(randRange(0.045, 0.085), sTime + 0.002);
          sGain.gain.exponentialRampToValueAtTime(0.0001, sTime + sDur);

          var sPan = voice.addNode(createPanner(audioCtx, randRange(-0.75, 0.75)));
          sOsc.connect(sGain);
          sGain.connect(sPan);
          sPan.connect(out);
          sOsc.start(sTime);
          sOsc.stop(sTime + sDur + 0.01);
        }
      }

      // -----------------------------------------------------------------------
      // 6. EXP_MEDIUM: Heavy Missile Direct Hit / MT & Armored Vehicle Blast
      // -----------------------------------------------------------------------
      function playExpMedium() {
        var now = audioCtx.currentTime;
        var pitchVar = randRange(0.95, 1.05);
        var voice = registerVoice(now + 1.80);
        var out = voice.bus;

        // Medium industrial space + subtle wide tail
        var wet = voice.addNode(audioCtx.createGain());
        wet.gain.value = 0.56;
        out.connect(wet);
        wet.connect(reverbSend);

        var wideWet = voice.addNode(audioCtx.createGain());
        wideWet.gain.value = 0.24;
        out.connect(wideWet);
        wideWet.connect(largeReverbSend);

        // --- Layer 1: Explosive Shock Crack & Armor Hull Breach (0.00s - 0.07s) ---
        var crackSrc = voice.addSource(audioCtx.createBufferSource());
        crackSrc.buffer = whiteNoiseBuf;
        var crackHP = voice.addNode(audioCtx.createBiquadFilter());
        crackHP.type = 'highpass';
        crackHP.frequency.value = 640;

        var crackDrive = voice.addNode(audioCtx.createWaveShaper());
        crackDrive.curve = heavyCrunchCurve;

        var crackGain = voice.addNode(audioCtx.createGain());
        crackGain.gain.setValueAtTime(0.90, now);
        crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.056);

        crackSrc.connect(crackHP);
        crackHP.connect(crackDrive);
        crackDrive.connect(crackGain);
        crackGain.connect(out);
        crackSrc.start(now, randRange(0, 1.5), 0.07);

        // Metallic breach FM rip
        var fmCar = voice.addSource(audioCtx.createOscillator());
        var fmMod = voice.addSource(audioCtx.createOscillator());
        var fmDepth = voice.addNode(audioCtx.createGain());
        fmCar.type = 'sawtooth';
        fmCar.frequency.setValueAtTime(360 * pitchVar, now);
        fmCar.frequency.exponentialRampToValueAtTime(64 * pitchVar, now + 0.075);
        fmMod.type = 'square';
        fmMod.frequency.setValueAtTime(545 * pitchVar, now);
        fmDepth.gain.setValueAtTime(950, now);
        fmDepth.gain.exponentialRampToValueAtTime(15, now + 0.075);

        var fmGain = voice.addNode(audioCtx.createGain());
        fmGain.gain.setValueAtTime(0.42, now);
        fmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

        fmMod.connect(fmDepth);
        fmDepth.connect(fmCar.frequency);
        fmCar.connect(fmGain);
        fmGain.connect(out);
        fmCar.start(now);
        fmMod.start(now);
        fmCar.stop(now + 0.11);
        fmMod.stop(now + 0.11);

        // --- Layer 2: Heavy Shockwave Sub-Drop (0.00s - 0.70s) ---
        var subOsc = voice.addSource(audioCtx.createOscillator());
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(148 * pitchVar, now);
        subOsc.frequency.exponentialRampToValueAtTime(31 * pitchVar, now + 0.46);

        var subDrive = voice.addNode(audioCtx.createWaveShaper());
        subDrive.curve = warmDriveCurve;

        var subGain = voice.addNode(audioCtx.createGain());
        subGain.gain.setValueAtTime(0.0001, now);
        subGain.gain.linearRampToValueAtTime(0.92, now + 0.007);
        subGain.gain.exponentialRampToValueAtTime(0.28, now + 0.22);
        subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

        subOsc.connect(subDrive);
        subDrive.connect(subGain);
        subGain.connect(out);
        subOsc.start(now);
        subOsc.stop(now + 0.70);

        // --- Layer 3: Roaring Fireball & Turbulent Pressure Wave (0.01s - 1.48s) ---
        var fireSrc = voice.addSource(audioCtx.createBufferSource());
        fireSrc.buffer = pinkNoiseBuf;
        fireSrc.loop = true;

        var fireLP = voice.addNode(audioCtx.createBiquadFilter());
        fireLP.type = 'lowpass';
        fireLP.frequency.setValueAtTime(1050, now);
        fireLP.frequency.exponentialRampToValueAtTime(145, now + 1.35);
        fireLP.Q.value = 2.4;

        // Turbulent flame flutter on filter cutoff
        var fireLfo = voice.addSource(audioCtx.createOscillator());
        fireLfo.type = 'triangle';
        fireLfo.frequency.setValueAtTime(17, now);
        fireLfo.frequency.linearRampToValueAtTime(8, now + 1.3);
        var fireLfoDepth = voice.addNode(audioCtx.createGain());
        fireLfoDepth.gain.setValueAtTime(110, now);
        fireLfoDepth.gain.exponentialRampToValueAtTime(18, now + 1.3);
        fireLfo.connect(fireLfoDepth);
        fireLfoDepth.connect(fireLP.frequency);

        var fireDrive = voice.addNode(audioCtx.createWaveShaper());
        fireDrive.curve = warmDriveCurve;

        var fireGain = voice.addNode(audioCtx.createGain());
        fireGain.gain.setValueAtTime(0.0001, now);
        fireGain.gain.linearRampToValueAtTime(0.76, now + 0.022);
        fireGain.gain.setValueAtTime(0.68, now + 0.16);
        fireGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.44);

        fireSrc.connect(fireLP);
        fireLP.connect(fireDrive);
        fireDrive.connect(fireGain);
        fireGain.connect(out);
        fireSrc.start(now, randRange(0, 1.5));
        fireLfo.start(now);
        fireSrc.stop(now + 1.48);
        fireLfo.stop(now + 1.48);

        // Mid-high blast expansion wash
        var washSrc = voice.addSource(audioCtx.createBufferSource());
        washSrc.buffer = whiteNoiseBuf;
        var washBP = voice.addNode(audioCtx.createBiquadFilter());
        washBP.type = 'bandpass';
        washBP.frequency.setValueAtTime(1650, now);
        washBP.frequency.exponentialRampToValueAtTime(320, now + 0.85);
        washBP.Q.value = 1.05;

        var washGain = voice.addNode(audioCtx.createGain());
        washGain.gain.setValueAtTime(0.0001, now);
        washGain.gain.linearRampToValueAtTime(0.44, now + 0.015);
        washGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.90);

        washSrc.connect(washBP);
        washBP.connect(washGain);
        washGain.connect(out);
        washSrc.start(now, randRange(0, 1.5), 0.94);

        // --- Layer 4: Secondary Fuel / Ammo Rupture (t + 0.14s) ---
        var popTime = now + randRange(0.125, 0.165);
        var popSrc = voice.addSource(audioCtx.createBufferSource());
        popSrc.buffer = whiteNoiseBuf;
        var popBP = voice.addNode(audioCtx.createBiquadFilter());
        popBP.type = 'bandpass';
        popBP.frequency.setValueAtTime(920, popTime);
        popBP.frequency.exponentialRampToValueAtTime(240, popTime + 0.34);
        popBP.Q.value = 2.0;

        var popDrive = voice.addNode(audioCtx.createWaveShaper());
        popDrive.curve = heavyCrunchCurve;

        var popGain = voice.addNode(audioCtx.createGain());
        popGain.gain.setValueAtTime(0.0001, popTime);
        popGain.gain.linearRampToValueAtTime(0.50, popTime + 0.012);
        popGain.gain.exponentialRampToValueAtTime(0.0001, popTime + 0.42);

        var popPan = voice.addNode(createPanner(audioCtx, randRange(-0.35, 0.35)));
        popSrc.connect(popBP);
        popBP.connect(popDrive);
        popDrive.connect(popGain);
        popGain.connect(popPan);
        popPan.connect(out);
        popSrc.start(popTime, randRange(0, 1.5), 0.45);

        // Armored hull clank partials on rupture
        var hullFreqs = [295, 512, 860];
        for (var hf = 0; hf < hullFreqs.length; hf++) {
          var hOsc = voice.addSource(audioCtx.createOscillator());
          hOsc.type = hf === 0 ? 'triangle' : 'sine';
          hOsc.frequency.setValueAtTime(hullFreqs[hf] * pitchVar, now + 0.01);
          hOsc.frequency.exponentialRampToValueAtTime(hullFreqs[hf] * 0.90 * pitchVar, now + 0.55);

          var hGain = voice.addNode(audioCtx.createGain());
          hGain.gain.setValueAtTime(0.0001, now + 0.01);
          hGain.gain.linearRampToValueAtTime(0.16 / (hf * 0.6 + 1), now + 0.016);
          hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48 - hf * 0.08);

          hOsc.connect(hGain);
          hGain.connect(out);
          hOsc.start(now + 0.01);
          hOsc.stop(now + 0.56);
        }

        // --- Layer 5: Scattered Armor Debris & Shrapnel (0.20s - 1.58s) ---
        var cursor = 0.20;
        for (var d = 0; d < 8; d++) {
          cursor += randRange(0.065, 0.14 + d * 0.015);
          var dTime = now + cursor;
          if (dTime > now + 1.52) break;

          var dPan = voice.addNode(createPanner(audioCtx, randRange(-0.82, 0.82)));
          var dFreq = randRange(950, 3200);
          var dAmp = randRange(0.055, 0.12) * Math.max(0.32, 1 - d * 0.09);

          for (var b = 0; b < 2; b++) {
            var bTime = dTime + b * randRange(0.055, 0.095);
            var bDur = randRange(0.035, 0.085) * (b === 0 ? 1 : 0.65);
            var p1 = voice.addSource(audioCtx.createOscillator());
            var p2 = voice.addSource(audioCtx.createOscillator());
            p1.type = 'triangle';
            p2.type = 'sine';
            p1.frequency.setValueAtTime(dFreq, bTime);
            p2.frequency.setValueAtTime(dFreq * randRange(1.45, 1.85), bTime);

            var pGain = voice.addNode(audioCtx.createGain());
            pGain.gain.setValueAtTime(0.0001, bTime);
            pGain.gain.linearRampToValueAtTime(dAmp * (b === 0 ? 1 : 0.40), bTime + 0.002);
            pGain.gain.exponentialRampToValueAtTime(0.0001, bTime + bDur);

            p1.connect(pGain);
            p2.connect(pGain);
            pGain.connect(dPan);
            dPan.connect(out);
            p1.start(bTime);
            p2.start(bTime);
            p1.stop(bTime + bDur + 0.01);
            p2.stop(bTime + bDur + 0.01);
          }
        }
      }

      // -----------------------------------------------------------------------
      // 7. EXP_LARGE: AC Destruction / Generator Sympathetic Detonation / Facility Blast
      // -----------------------------------------------------------------------
      function playExpLarge() {
        var now = audioCtx.currentTime;
        var pitchVar = randRange(0.96, 1.04);
        var voice = registerVoice(now + 3.70);
        var out = voice.bus;

        // Dual reverb send: industrial early reflections + vast 2.8s blast canyon tail
        var wet = voice.addNode(audioCtx.createGain());
        wet.gain.value = 0.65;
        out.connect(wet);
        wet.connect(reverbSend);

        var vastWet = voice.addNode(audioCtx.createGain());
        vastWet.gain.value = 0.96;
        out.connect(vastWet);
        vastWet.connect(largeReverbSend);

        // --- Layer 1 (0.00s - 0.07s): Core Overload Snap / Breach Pre-Transient ---
        var flashSrc = voice.addSource(audioCtx.createBufferSource());
        flashSrc.buffer = whiteNoiseBuf;
        var flashHP = voice.addNode(audioCtx.createBiquadFilter());
        flashHP.type = 'highpass';
        flashHP.frequency.value = 1400;
        var flashDrive = voice.addNode(audioCtx.createWaveShaper());
        flashDrive.curve = heavyCrunchCurve;
        var flashGain = voice.addNode(audioCtx.createGain());
        flashGain.gain.setValueAtTime(0.82, now);
        flashGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

        flashSrc.connect(flashHP);
        flashHP.connect(flashDrive);
        flashDrive.connect(flashGain);
        flashGain.connect(out);
        flashSrc.start(now, randRange(0, 1.5), 0.06);

        // Generator core discharge FM shriek into main blast
        var coreCar = voice.addSource(audioCtx.createOscillator());
        var coreMod = voice.addSource(audioCtx.createOscillator());
        var coreDepth = voice.addNode(audioCtx.createGain());
        coreCar.type = 'sawtooth';
        coreCar.frequency.setValueAtTime(980 * pitchVar, now);
        coreCar.frequency.exponentialRampToValueAtTime(75 * pitchVar, now + 0.14);
        coreMod.type = 'square';
        coreMod.frequency.setValueAtTime(1420 * pitchVar, now);
        coreMod.frequency.exponentialRampToValueAtTime(160 * pitchVar, now + 0.12);
        coreDepth.gain.setValueAtTime(1800, now);
        coreDepth.gain.exponentialRampToValueAtTime(30, now + 0.14);

        var coreGain = voice.addNode(audioCtx.createGain());
        coreGain.gain.setValueAtTime(0.42, now);
        coreGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

        coreMod.connect(coreDepth);
        coreDepth.connect(coreCar.frequency);
        coreCar.connect(coreGain);
        coreGain.connect(out);
        coreCar.start(now);
        coreMod.start(now);
        coreCar.stop(now + 0.19);
        coreMod.stop(now + 0.19);

        // Main cataclysm triggers 24ms after breach flash for colossal perceived scale
        var blastTime = now + 0.024;

        // --- Layer 2: Overwhelming Seismic Sub-Bass Shockwave & Heaving Rumble ---
        var seismicOsc = voice.addSource(audioCtx.createOscillator());
        seismicOsc.type = 'sine';
        seismicOsc.frequency.setValueAtTime(125 * pitchVar, blastTime);
        seismicOsc.frequency.exponentialRampToValueAtTime(24 * pitchVar, blastTime + 0.95);

        var seismicDrive = voice.addNode(audioCtx.createWaveShaper());
        seismicDrive.curve = warmDriveCurve;

        var seismicGain = voice.addNode(audioCtx.createGain());
        seismicGain.gain.setValueAtTime(0.0001, blastTime);
        seismicGain.gain.linearRampToValueAtTime(0.98, blastTime + 0.012);
        seismicGain.gain.setValueAtTime(0.76, blastTime + 0.24);
        seismicGain.gain.exponentialRampToValueAtTime(0.18, blastTime + 1.15);
        seismicGain.gain.exponentialRampToValueAtTime(0.0001, blastTime + 2.35);

        seismicOsc.connect(seismicDrive);
        seismicDrive.connect(seismicGain);
        seismicGain.connect(out);
        seismicOsc.start(blastTime);
        seismicOsc.stop(blastTime + 2.40);

        // Deep rolling sub-bass undulation / shockwave swell
        var swellOsc = voice.addSource(audioCtx.createOscillator());
        swellOsc.type = 'triangle';
        swellOsc.frequency.setValueAtTime(56 * pitchVar, blastTime);
        swellOsc.frequency.exponentialRampToValueAtTime(22 * pitchVar, blastTime + 2.50);

        var swellLP = voice.addNode(audioCtx.createBiquadFilter());
        swellLP.type = 'lowpass';
        swellLP.frequency.value = 115;

        var swellModGain = voice.addNode(audioCtx.createGain());
        swellModGain.gain.value = 1.0;

        var swellLfo = voice.addSource(audioCtx.createOscillator());
        swellLfo.type = 'sine';
        swellLfo.frequency.setValueAtTime(4.2, blastTime);
        swellLfo.frequency.linearRampToValueAtTime(1.5, blastTime + 2.4);
        var swellLfoDepth = voice.addNode(audioCtx.createGain());
        swellLfoDepth.gain.value = 0.34;
        swellLfo.connect(swellLfoDepth);
        swellLfoDepth.connect(swellModGain.gain);

        var swellEnv = voice.addNode(audioCtx.createGain());
        swellEnv.gain.setValueAtTime(0.0001, blastTime);
        swellEnv.gain.linearRampToValueAtTime(0.56, blastTime + 0.28);
        swellEnv.gain.setValueAtTime(0.46, blastTime + 0.95);
        swellEnv.gain.exponentialRampToValueAtTime(0.0001, blastTime + 2.75);

        swellOsc.connect(swellLP);
        swellLP.connect(swellModGain);
        swellModGain.connect(swellEnv);
        swellEnv.connect(out);
        swellOsc.start(blastTime);
        swellLfo.start(blastTime);
        swellOsc.stop(blastTime + 2.80);
        swellLfo.stop(blastTime + 2.80);

        // --- Layer 3: Colossal Fireball Furnace & Wide Shock Front (0.02s - 3.15s) ---
        var furnaceSrc = voice.addSource(audioCtx.createBufferSource());
        furnaceSrc.buffer = pinkNoiseBuf;
        furnaceSrc.loop = true;

        var furnaceLP = voice.addNode(audioCtx.createBiquadFilter());
        furnaceLP.type = 'lowpass';
        furnaceLP.frequency.setValueAtTime(1500, blastTime);
        furnaceLP.frequency.exponentialRampToValueAtTime(220, blastTime + 0.95);
        furnaceLP.frequency.exponentialRampToValueAtTime(88, blastTime + 2.90);
        furnaceLP.Q.value = 2.7;

        var furnaceLfo = voice.addSource(audioCtx.createOscillator());
        furnaceLfo.type = 'triangle';
        furnaceLfo.frequency.setValueAtTime(13, blastTime);
        furnaceLfo.frequency.linearRampToValueAtTime(4.5, blastTime + 2.8);
        var furnaceLfoDepth = voice.addNode(audioCtx.createGain());
        furnaceLfoDepth.gain.setValueAtTime(150, blastTime);
        furnaceLfoDepth.gain.exponentialRampToValueAtTime(14, blastTime + 2.8);
        furnaceLfo.connect(furnaceLfoDepth);
        furnaceLfoDepth.connect(furnaceLP.frequency);

        var furnaceCrunch = voice.addNode(audioCtx.createWaveShaper());
        furnaceCrunch.curve = heavyCrunchCurve;

        var furnaceGain = voice.addNode(audioCtx.createGain());
        furnaceGain.gain.setValueAtTime(0.0001, blastTime);
        furnaceGain.gain.linearRampToValueAtTime(0.86, blastTime + 0.028);
        furnaceGain.gain.setValueAtTime(0.74, blastTime + 0.45);
        furnaceGain.gain.exponentialRampToValueAtTime(0.16, blastTime + 1.75);
        furnaceGain.gain.exponentialRampToValueAtTime(0.0001, blastTime + 3.05);

        furnaceSrc.connect(furnaceLP);
        furnaceLP.connect(furnaceCrunch);
        furnaceCrunch.connect(furnaceGain);
        furnaceGain.connect(out);
        furnaceSrc.start(blastTime, randRange(0, 1.5));
        furnaceLfo.start(blastTime);
        furnaceSrc.stop(blastTime + 3.10);
        furnaceLfo.stop(blastTime + 3.10);

        // Wide supersonic air-displacement roar
        var shockSrc = voice.addSource(audioCtx.createBufferSource());
        shockSrc.buffer = whiteNoiseBuf;
        shockSrc.loop = true;

        var shockBP = voice.addNode(audioCtx.createBiquadFilter());
        shockBP.type = 'bandpass';
        shockBP.frequency.setValueAtTime(2400, blastTime);
        shockBP.frequency.exponentialRampToValueAtTime(210, blastTime + 2.10);
        shockBP.Q.value = 0.85;

        var shockGain = voice.addNode(audioCtx.createGain());
        shockGain.gain.setValueAtTime(0.0001, blastTime);
        shockGain.gain.linearRampToValueAtTime(0.56, blastTime + 0.02);
        shockGain.gain.exponentialRampToValueAtTime(0.0001, blastTime + 2.25);

        shockSrc.connect(shockBP);
        shockBP.connect(shockGain);
        shockGain.connect(out);
        shockSrc.start(blastTime, randRange(0, 1.5));
        shockSrc.stop(blastTime + 2.30);

        // --- Layer 4: Cascading Chain Explosions / Sympathetic Detonations ---
        var chains = [
          { delay: 0.21, pan: -0.62, amp: 0.62, f0: 118, dur: 0.72 },
          { delay: 0.48, pan: 0.58, amp: 0.54, f0: 102, dur: 0.78 },
          { delay: 0.84, pan: -0.44, amp: 0.44, f0: 94, dur: 0.82 },
          { delay: 1.24, pan: 0.68, amp: 0.34, f0: 86, dur: 0.75 }
        ];

        for (var c = 0; c < chains.length; c++) {
          var ch = chains[c];
          var cTime = blastTime + ch.delay + randRange(-0.025, 0.03);
          var cPan = voice.addNode(createPanner(audioCtx, ch.pan));

          // Secondary detonation punch
          var cOsc = voice.addSource(audioCtx.createOscillator());
          cOsc.type = 'sine';
          cOsc.frequency.setValueAtTime(ch.f0 * pitchVar, cTime);
          cOsc.frequency.exponentialRampToValueAtTime(28 * pitchVar, cTime + 0.32);

          var cOscGain = voice.addNode(audioCtx.createGain());
          cOscGain.gain.setValueAtTime(0.0001, cTime);
          cOscGain.gain.linearRampToValueAtTime(ch.amp * 0.82, cTime + 0.008);
          cOscGain.gain.exponentialRampToValueAtTime(0.0001, cTime + 0.44);

          cOsc.connect(cOscGain);
          cOscGain.connect(cPan);
          cOsc.start(cTime);
          cOsc.stop(cTime + 0.46);

          // Secondary blast burst
          var cSrc = voice.addSource(audioCtx.createBufferSource());
          cSrc.buffer = whiteNoiseBuf;
          var cBP = voice.addNode(audioCtx.createBiquadFilter());
          cBP.type = 'bandpass';
          cBP.frequency.setValueAtTime(randRange(850, 1450), cTime);
          cBP.frequency.exponentialRampToValueAtTime(180, cTime + ch.dur);
          cBP.Q.value = 1.6;

          var cDrive = voice.addNode(audioCtx.createWaveShaper());
          cDrive.curve = heavyCrunchCurve;

          var cGain = voice.addNode(audioCtx.createGain());
          cGain.gain.setValueAtTime(0.0001, cTime);
          cGain.gain.linearRampToValueAtTime(ch.amp, cTime + 0.012);
          cGain.gain.exponentialRampToValueAtTime(0.0001, cTime + ch.dur);

          cSrc.connect(cBP);
          cBP.connect(cDrive);
          cDrive.connect(cGain);
          cGain.connect(cPan);
          cPan.connect(out);
          cSrc.start(cTime, randRange(0, 1.5), ch.dur + 0.04);
        }

        // --- Layer 5: Collapsing Megastructure Steel Groan & Hull Buckling ---
        var groanModes = [
          { f: 128, amp: 0.22, dec: 2.05, pan: -0.35 },
          { f: 214, amp: 0.18, dec: 1.75, pan: 0.40 },
          { f: 356, amp: 0.14, dec: 1.40, pan: -0.50 },
          { f: 584, amp: 0.10, dec: 1.05, pan: 0.45 },
          { f: 890, amp: 0.07, dec: 0.78, pan: 0.0 }
        ];

        for (var gm = 0; gm < groanModes.length; gm++) {
          var gmd = groanModes[gm];
          var gStart = blastTime + 0.06 + gm * 0.015;
          var gOsc = voice.addSource(audioCtx.createOscillator());
          gOsc.type = gm < 2 ? 'sawtooth' : 'triangle';
          var gf0 = gmd.f * pitchVar;
          gOsc.frequency.setValueAtTime(gf0, gStart);
          // Heavy downward structural pitch collapse
          gOsc.frequency.exponentialRampToValueAtTime(gf0 * 0.82, gStart + gmd.dec);

          var gLP = voice.addNode(audioCtx.createBiquadFilter());
          gLP.type = 'lowpass';
          gLP.frequency.setValueAtTime(gf0 * 3.0, gStart);
          gLP.frequency.exponentialRampToValueAtTime(gf0 * 1.1, gStart + gmd.dec);

          var gEnv = voice.addNode(audioCtx.createGain());
          gEnv.gain.setValueAtTime(0.0001, gStart);
          gEnv.gain.linearRampToValueAtTime(gmd.amp, gStart + 0.06);
          gEnv.gain.exponentialRampToValueAtTime(0.0001, gStart + gmd.dec);

          var gPan = voice.addNode(createPanner(audioCtx, gmd.pan));
          gOsc.connect(gLP);
          gLP.connect(gEnv);
          gEnv.connect(gPan);
          gPan.connect(out);
          gOsc.start(gStart);
          gOsc.stop(gStart + gmd.dec + 0.04);
        }

        // --- Layer 6: Wide Heavy Debris Fallout Rain (0.45s - 3.30s) ---
        var dCursor = 0.46;
        for (var dr = 0; dr < 13; dr++) {
          dCursor += randRange(0.09, 0.22 + dr * 0.014);
          var drTime = blastTime + dCursor;
          if (drTime > blastTime + 3.25) break;

          var drPan = voice.addNode(createPanner(audioCtx, randRange(-0.90, 0.90)));
          var drFreq = randRange(580, 3100);
          var drAmp = randRange(0.05, 0.11) * Math.max(0.28, 1 - dr * 0.06);

          var bounces = dr < 8 ? 2 : 1;
          for (var db = 0; db < bounces; db++) {
            var dbTime = drTime + db * randRange(0.065, 0.12);
            var dbDur = randRange(0.045, 0.11) * (db === 0 ? 1 : 0.65);

            var dp1 = voice.addSource(audioCtx.createOscillator());
            var dp2 = voice.addSource(audioCtx.createOscillator());
            dp1.type = 'triangle';
            dp2.type = 'sine';
            dp1.frequency.setValueAtTime(drFreq, dbTime);
            dp2.frequency.setValueAtTime(drFreq * randRange(1.38, 1.82), dbTime);

            var dpGain = voice.addNode(audioCtx.createGain());
            dpGain.gain.setValueAtTime(0.0001, dbTime);
            dpGain.gain.linearRampToValueAtTime(drAmp * (db === 0 ? 1 : 0.42), dbTime + 0.003);
            dpGain.gain.exponentialRampToValueAtTime(0.0001, dbTime + dbDur);

            dp1.connect(dpGain);
            dp2.connect(dpGain);
            dpGain.connect(drPan);
            drPan.connect(out);
            dp1.start(dbTime);
            dp2.start(dbTime);
            dp1.stop(dbTime + dbDur + 0.01);
            dp2.stop(dbTime + dbDur + 0.01);
          }
        }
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
          } else if (id === 'exp_small') {
            playExpSmall();
          } else if (id === 'exp_medium') {
            playExpMedium();
          } else if (id === 'exp_large') {
            playExpLarge();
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

          // Flush residual reverb tails cleanly
          flushReverbs();
        },

        meta: {
          summary:
            '重厚な鋼鉄感と荒廃SFの空気感を、多層レイヤー合成・非調和モーダル共鳴・ウェーブシェイパー歪み・2系統の手続き型残響（インダストリアル／広大空間 Convolver IR）のみで構築した素の Web Audio API 効果音エンジンです。',
          notes: [
            '・mech（機械SE）: サーボ駆動（ノコギリ波＋三角波スイープ＋AMトルク変調）と油圧ヒス→金属ラッチ噛み込み→高圧点火サブパンチ（非対称サチュレーション）→乱流モジュレーション付き二層スラスター噴射＋タービン降下音→排気リリーフバルブ音までを時系列で合成。',
            '・physics（物理SE）: 装甲貫通クラック＋FMパイルバンカー金属裂傷→ハードクリップ歪み付き重低音衝撃波→7本の非調和モーダル共鳴（わずかなピッチ低下で鉄板の座屈を表現）→鋼板引き裂きバースト→ステレオ定位＋バウンド付きの金属破片クラッターを段階的にスケジューリング。',
            '・env（環境SE）: 遠方の巨大構造物を思わせる低周波リアクター唸り（3発振器＋極低速LFO）＋低域ダクト風＋ステレオ揺らぎを伴う鉄骨の風切り音＆砂塵ヒス＋高Q金属ダクト共鳴＋周期的に遠くで響く構造物の金属軋みをフェード付きループで構成。',
            '・ui（UI SE）: ミリタリーSF HUD/FCS を想定した超高速テレメトリ捕捉3連パルス→コックピットリレークリック＋アタックFMエッジ付き硬質ロックオン和音（A6+E7+A5）＋確認用マイクロエコーを、中低域カットとプレゼンス強調で戦闘音に埋もれない明瞭な音像に調整。',
            '・exp_small（小爆発）: ミサイル／グレネード弾頭向けに、ハードクリップ高域クラック＋タイトな弾頭スナップ＋コンパクトな低域パンチ（185→46Hz）＋素早く減衰する爆風コア＋4発の高域マイクロ破片ジンクで構成し、連射しても濁らないキレを重視。',
            '・exp_medium（中爆発）: 大型ミサイル直撃・MT撃破向けに、装甲貫通FMリップ＋重低音衝撃波（148→31Hz）＋炎の揺らぎLFO付き二層火球ロア＋時間差の燃料／弾薬二次誘爆ポップ＋鋼板クランク＋バウンド付きステレオ破片散乱を中規模残響と組み合わせて構築。',
            '・exp_large（大爆発）: AC撃破・ジェネレーター誘爆向けに、24ms先行のコア過負荷フラッシュ＆FM放電→圧倒的サイズミック衝撃波（125→24Hz）＋LFO変調でうねる超低周波圧力波→歪み付き巨大火球ファーネス→ステレオ4連鎖の誘爆シークエンス→ピッチ降下する巨大鉄骨座屈唸り→広範囲の重量破片降下を、専用2.8秒広大空間IRリバーブへ深く送って表現。'
          ].join('\n')
        }
      };
    }
  };
})();
