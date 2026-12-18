/* ==========================================================================
   SECTOR CLEAR — audio.js
   Procedural Web Audio API synthesizer:
   Weapon-specific shots, suppressor filter, enclosed-room vs hallway reverb,
   footsteps, stairwell climb, brass casings, doors/breaches, feedback, UI
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});

  class TacticalAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.noiseBuffer = null;
      this.volume = 0.7;
      this.muted = false;
      this.unlocked = false;
      this.heartbeatTimer = 0;
    }

    unlock() {
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
          this.master = this.ctx.createGain();
          this.master.gain.value = this.muted ? 0 : this.volume;
          this.master.connect(this.ctx.destination);
          this.noiseBuffer = this._createNoiseBuffer(1.2);
        } catch (_err) {
          this.ctx = null;
          return;
        }
      }

      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(function () {});
      }
      this.unlocked = true;
    }

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, Number(v) || 0));
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(
          this.muted ? 0 : this.volume,
          this.ctx.currentTime,
          0.02
        );
      }
    }

    setMuted(m) {
      this.muted = !!m;
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(
          this.muted ? 0 : this.volume,
          this.ctx.currentTime,
          0.02
        );
      }
    }

    _ready() {
      if (!this.ctx || !this.master || this.muted || this.volume <= 0.001) return false;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(function () {});
      }
      return true;
    }

    _createNoiseBuffer(seconds) {
      const rate = this.ctx.sampleRate;
      const len = Math.floor(rate * seconds);
      const buf = this.ctx.createBuffer(1, len, rate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buf;
    }

    _noiseNode(duration) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = duration > 1.0;
      return src;
    }

    playWeaponShot(weaponId, suppressed, insideRoom, distanceScale) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const distGain = distanceScale != null ? Math.max(0.05, Math.min(1, distanceScale)) : 1.0;
      const pitchVar = 0.94 + Math.random() * 0.12;

      const profiles = {
        mp9s: { bodyHz: 155, crackHz: 2400, decay: 0.11, punch: 0.52, boom: 0.28 },
        m4a1: { bodyHz: 125, crackHz: 1950, decay: 0.16, punch: 0.72, boom: 0.48 },
        m1014: { bodyHz: 84, crackHz: 1300, decay: 0.25, punch: 0.92, boom: 0.78 },
        usp45: { bodyHz: 175, crackHz: 2700, decay: 0.095, punch: 0.45, boom: 0.22 },
        mk18: { bodyHz: 118, crackHz: 2100, decay: 0.155, punch: 0.74, boom: 0.5 },
      };
      const p = profiles[weaponId] || profiles.m4a1;

      const bus = this.ctx.createGain();
      bus.gain.setValueAtTime(distGain, now);
      bus.connect(this.master);

      if (suppressed) {
        // Low-pass sharp mechanical bolt "thwip" + dampened gas puff
        const noise = this._noiseNode(0.12);
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1150 * pitchVar, now);
        lp.frequency.exponentialRampToValueAtTime(340, now + 0.075);

        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.32 * p.punch, now + 0.004);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

        noise.connect(lp);
        lp.connect(ng);
        ng.connect(bus);
        noise.start(now);
        noise.stop(now + 0.09);

        // Mechanical bolt click/thump
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(p.bodyHz * 1.35 * pitchVar, now);
        osc.frequency.exponentialRampToValueAtTime(58, now + 0.045);

        const og = this.ctx.createGain();
        og.gain.setValueAtTime(0.28, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        osc.connect(og);
        og.connect(bus);
        osc.start(now);
        osc.stop(now + 0.055);
      } else {
        // Unsuppressed transient crack + low body thump + room/hallway echo
        const noise = this._noiseNode(p.decay + 0.15);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(p.crackHz * pitchVar, now);
        bp.Q.value = 0.75;

        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.68 * p.punch, now + 0.003);
        ng.gain.exponentialRampToValueAtTime(0.001, now + p.decay);

        noise.connect(bp);
        bp.connect(ng);
        ng.connect(bus);
        noise.start(now);
        noise.stop(now + p.decay + 0.03);

        // High-frequency crisp muzzle snap
        const snap = this._noiseNode(0.05);
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(2800 * pitchVar, now);
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.36 * p.punch, now);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        snap.connect(hp);
        hp.connect(sg);
        sg.connect(bus);
        snap.start(now);
        snap.stop(now + 0.045);

        // Low body thump
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.bodyHz * pitchVar, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + p.decay * 0.7);
        const og = this.ctx.createGain();
        og.gain.setValueAtTime(0.55 * p.boom, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + p.decay * 0.75);
        osc.connect(og);
        og.connect(bus);
        osc.start(now);
        osc.stop(now + p.decay * 0.8);

        // Spatial room slapback vs hallway dark echo tail
        const delayTime = insideRoom ? 0.042 : 0.095;
        const tailLen = insideRoom ? 0.14 : 0.28;
        const echoNoise = this._noiseNode(tailLen);
        const echoFilter = this.ctx.createBiquadFilter();
        echoFilter.type = insideRoom ? 'bandpass' : 'lowpass';
        echoFilter.frequency.setValueAtTime(insideRoom ? 1250 : 680, now + delayTime);
        const eg = this.ctx.createGain();
        eg.gain.setValueAtTime(0.001, now + delayTime);
        eg.gain.linearRampToValueAtTime(
          (insideRoom ? 0.22 : 0.18) * p.punch,
          now + delayTime + 0.015
        );
        eg.gain.exponentialRampToValueAtTime(0.001, now + delayTime + tailLen);
        echoNoise.connect(echoFilter);
        echoFilter.connect(eg);
        eg.connect(bus);
        echoNoise.start(now + delayTime);
        echoNoise.stop(now + delayTime + tailLen + 0.02);
      }

      // Delayed brass casing / shotgun shell clink
      if (distGain > 0.45) {
        this.playCasingClink(weaponId === 'm1014', 0.18 + Math.random() * 0.12);
      }
    }

    playCasingClink(isShell, delaySec) {
      if (!this._ready()) return;
      const t = this.ctx.currentTime + (delaySec || 0.2);
      const osc = this.ctx.createOscillator();
      osc.type = isShell ? 'triangle' : 'sine';
      const baseHz = isShell ? 1450 : 4100 + Math.random() * 900;
      osc.frequency.setValueAtTime(baseHz, t);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.82, t + 0.045);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(isShell ? 0.045 : 0.032, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.06);
    }

    playFootstep(sprinting) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const noise = this._noiseNode(0.06);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime((sprinting ? 460 : 320) * (0.9 + Math.random() * 0.2), now);

      const g = this.ctx.createGain();
      const peak = sprinting ? 0.11 : 0.055;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

      noise.connect(lp);
      lp.connect(g);
      g.connect(this.master);
      noise.start(now);
      noise.stop(now + 0.06);
    }

    playStairClimbStep(stepIndex) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      const hz = 78 + (stepIndex % 2) * 10;
      osc.frequency.setValueAtTime(hz, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.09);

      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.14, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(og);
      og.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.12);

      const noise = this._noiseNode(0.08);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(360, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.08, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      noise.connect(lp);
      lp.connect(ng);
      ng.connect(this.master);
      noise.start(now);
      noise.stop(now + 0.08);
    }

    playDoorQuiet() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      // Subtle hinge latch + wood creak
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(295, now + 0.09);
      osc.frequency.linearRampToValueAtTime(190, now + 0.18);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640, now);
      bp.Q.value = 4.2;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.07, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      osc.connect(bp);
      bp.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.2);
    }

    playDoorBreach() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;

      // Heavy boot kick impact
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(135, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.55, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(og);
      og.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.23);

      // Resonant wooden crunch/splinter burst
      const noise = this._noiseNode(0.28);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.24);
      bp.Q.value = 1.1;

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.55, now + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      noise.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      noise.start(now);
      noise.stop(now + 0.27);
    }

    playReload(isDry, totalDuration) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const dur = Math.max(0.6, totalDuration || (isDry ? 1.7 : 1.15));
      // Mag release click, fresh mag seat thump, and (dry only) heavy bolt/slide rack near end
      const stages = isDry
        ? [
            { t: 0.05, hz: 760, endHz: 280, gain: 0.08, type: 'square', len: 0.036 },
            { t: dur * 0.44, hz: 540, endHz: 210, gain: 0.11, type: 'triangle', len: 0.048 },
            { t: dur * 0.74, hz: 1380, endHz: 420, gain: 0.12, type: 'square', len: 0.042 },
            { t: dur * 0.84, hz: 1120, endHz: 320, gain: 0.13, type: 'sawtooth', len: 0.052 },
          ]
        : [
            { t: 0.05, hz: 820, endHz: 310, gain: 0.075, type: 'square', len: 0.032 },
            { t: dur * 0.56, hz: 620, endHz: 240, gain: 0.105, type: 'triangle', len: 0.045 },
          ];
      stages.forEach((st) => {
        const t = now + st.t;
        const osc = this.ctx.createOscillator();
        osc.type = st.type;
        osc.frequency.setValueAtTime(st.hz, t);
        osc.frequency.exponentialRampToValueAtTime(st.endHz, t + st.len);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(st.gain, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + st.len + 0.008);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t);
        osc.stop(t + st.len + 0.012);
      });
    }

    playLowAmmoCue(remaining, threshold) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime + 0.014;
      const urgency = 1 - Math.min(1, Math.max(0, (remaining - 1) / Math.max(1, threshold)));
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      const baseHz = 1850 + urgency * 750;
      osc.frequency.setValueAtTime(baseHz, now);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.62, now + 0.032);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.042 + urgency * 0.04, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.042);
    }

    playSlideLock() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime + 0.018;
      // Distinct metallic bolt/slide lock-back ping on final round
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(2450, now);
      osc.frequency.exponentialRampToValueAtTime(840, now + 0.036);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.05);
    }

    playMagCheck() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      // Quiet tactile mag-unseat and re-seat clicks
      [
        { offset: 0.01, hz: 920, end: 420, gain: 0.055 },
        { offset: 0.22, hz: 680, end: 290, gain: 0.075 },
      ].forEach((c) => {
        const t = now + c.offset;
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(c.hz, t);
        osc.frequency.exponentialRampToValueAtTime(c.end, t + 0.028);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(c.gain, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.034);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t);
        osc.stop(t + 0.038);
      });
    }

    playDryFire() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1650, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.02);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.03);
    }

    playWallPenetrate(material) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const isWood = material === 'wood';
      const noise = this._noiseNode(0.09);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isWood ? 1150 : 680, now);
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.11, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      noise.start(now);
      noise.stop(now + 0.09);
    }

    playLightClick(turningOn) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(turningOn ? 1900 : 1200, now);
      osc.frequency.exponentialRampToValueAtTime(turningOn ? 900 : 620, now + 0.022);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.028);
    }

    playHitMarker(kind) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      if (kind === 'headshot') {
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(2150, now);
        osc.frequency.exponentialRampToValueAtTime(980, now + 0.065);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.18, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        osc.connect(g);
        g.connect(this.master);
        osc.start(now);
        osc.stop(now + 0.08);
      } else if (kind === 'armor') {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.055);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        osc.connect(g);
        g.connect(this.master);
        osc.start(now);
        osc.stop(now + 0.065);
      } else {
        // Crisp muted hitmarker tick
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1320, now);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.035);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.12, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.connect(g);
        g.connect(this.master);
        osc.start(now);
        osc.stop(now + 0.045);
      }
    }

    playCivilianPenalty() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.setValueAtTime(155, now + 0.11);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 650;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.27);
    }

    playPlayerHurt() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.19);
    }

    playKillCamStart() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      // Deep muted cinematic sub-drop signaling Kill Cam cut
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(92, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.42);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.34, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.48);
    }

    playKillCamImpact() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      // Sharp ballistic crack + hollow thud as fatal tracer reaches operator
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.22);

      const noise = this._noiseNode(0.11);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450, now);
      bp.Q.value = 1.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      noise.start(now);
      noise.stop(now + 0.1);
    }

    playUiClick(heavy) {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(heavy ? 640 : 1120, now);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 280 : 540, now + 0.03);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(heavy ? 0.11 : 0.065, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.04);
    }

    playStairwellUnlock() {
      if (!this._ready()) return;
      const now = this.ctx.currentTime;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        const t = now + i * 0.085;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.11, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    }

    updateLowHealthHeartbeat(dt, hp, maxHp, active) {
      if (!active || hp <= 0 || hp / maxHp >= 0.35 || !this._ready()) {
        this.heartbeatTimer = 0;
        return;
      }
      const urgency = 1 - hp / (maxHp * 0.35);
      const period = 0.95 - urgency * 0.38;
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = period;
        const now = this.ctx.currentTime;
        const beat = (offset, amp) => {
          const osc = this.ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(62, now + offset);
          osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.09);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(amp * (0.08 + urgency * 0.09), now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.11);
          osc.connect(g);
          g.connect(this.master);
          osc.start(now + offset);
          osc.stop(now + offset + 0.12);
        };
        beat(0, 1.0);
        beat(0.16, 0.65);
      }
    }
  }

  SC.Audio = new TacticalAudio();
})(typeof window !== 'undefined' ? window : globalThis);
