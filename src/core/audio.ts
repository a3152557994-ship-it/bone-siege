// Procedural WebAudio SFX + ambient drone (zero asset bytes).
class Sfx {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  enabled = true;
  private noiseBuf: AudioBuffer | null = null;
  private last: Record<string, number> = {};
  private music: { stop: () => void } | null = null;

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.0;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 0.55 : 0;
  }

  private gate(key: string, minGap: number) {
    const now = performance.now();
    if ((this.last[key] || 0) + minGap > now) return false;
    this.last[key] = now;
    return true;
  }

  private noise(dur: number, f0: number, f1: number, q: number, gain: number, type: BiquadFilterType = 'bandpass', delay = 0) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const filt = c.createBiquadFilter();
    filt.type = type;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    filt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private tone(dur: number, f0: number, f1: number, gain: number, type: OscillatorType = 'sine', delay = 0) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private ok() {
    return this.enabled && this.ctx && this.master && this.noiseBuf;
  }

  swing() {
    if (!this.ok() || !this.gate('swing', 70)) return;
    this.noise(0.18, 900, 3800, 1.2, 0.35, 'bandpass');
  }
  hit(crit = false) {
    if (!this.ok() || !this.gate('hit', 35)) return;
    this.noise(0.09, 2400, 600, 0.9, crit ? 0.7 : 0.5, 'bandpass');
    this.tone(0.12, crit ? 220 : 160, 60, crit ? 0.5 : 0.35, 'triangle');
  }
  bone() {
    if (!this.ok() || !this.gate('bone', 45)) return;
    this.noise(0.07, 3200, 1400, 4, 0.35, 'bandpass');
    this.noise(0.05, 1800, 900, 6, 0.25, 'bandpass', 0.03);
  }
  gateHit() {
    if (!this.ok() || !this.gate('gate', 160)) return;
    this.tone(0.25, 90, 45, 0.5, 'sine');
    this.noise(0.15, 500, 200, 1, 0.3, 'lowpass');
  }
  hurt() {
    if (!this.ok() || !this.gate('hurt', 180)) return;
    this.tone(0.18, 300, 120, 0.35, 'sawtooth');
  }
  gem() {
    if (!this.ok() || !this.gate('gem', 40)) return;
    this.tone(0.08, 1300 + Math.random() * 300, 1900, 0.12, 'sine');
  }
  levelUp() {
    if (!this.ok()) return;
    [523, 659, 784, 1046].forEach((f, i) => this.tone(0.35, f, f * 1.01, 0.22, 'triangle', i * 0.07));
  }
  ultimate() {
    if (!this.ok()) return;
    this.tone(1.1, 120, 35, 0.9, 'sine');
    this.noise(1.0, 3000, 120, 0.7, 0.8, 'lowpass');
    this.tone(0.6, 880, 220, 0.25, 'square', 0.02);
  }
  fire() {
    if (!this.ok() || !this.gate('fire', 80)) return;
    this.noise(0.22, 600, 2400, 0.8, 0.3, 'bandpass');
  }
  boom() {
    if (!this.ok() || !this.gate('boom', 60)) return;
    this.noise(0.35, 1200, 80, 0.7, 0.55, 'lowpass');
    this.tone(0.3, 110, 40, 0.4, 'sine');
  }
  bossRoar() {
    if (!this.ok()) return;
    this.tone(1.4, 70, 45, 0.7, 'sawtooth');
    this.noise(1.2, 400, 150, 1.5, 0.5, 'bandpass');
  }
  victory() {
    if (!this.ok()) return;
    [392, 523, 659, 784, 1046].forEach((f, i) => this.tone(0.6, f, f, 0.22, 'triangle', i * 0.12));
  }
  defeat() {
    if (!this.ok()) return;
    [392, 330, 262, 196].forEach((f, i) => this.tone(0.6, f, f * 0.98, 0.25, 'triangle', i * 0.18));
  }

  startMusic() {
    if (!this.ok() || this.music) return;
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = 0.0;
    g.gain.linearRampToValueAtTime(0.11, c.currentTime + 2);
    g.connect(this.master!);
    const oscs: OscillatorNode[] = [];
    [55, 82.4, 110.5].forEach((f, i) => {
      const o = c.createOscillator();
      o.type = i === 2 ? 'triangle' : 'sawtooth';
      o.frequency.value = f;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 380;
      const lfo = c.createOscillator();
      lfo.frequency.value = 0.07 + i * 0.03;
      const lg = c.createGain();
      lg.gain.value = 140;
      lfo.connect(lg).connect(lp.frequency);
      o.connect(lp).connect(g);
      o.start();
      lfo.start();
      oscs.push(o, lfo);
    });
    // war drum pulse
    let alive = true;
    const beat = () => {
      if (!alive || !this.ok()) return;
      this.tone(0.3, 70, 40, 0.28, 'sine');
      this.noise(0.08, 300, 120, 1, 0.12, 'lowpass', 0.25);
      setTimeout(beat, 860);
    };
    beat();
    this.music = {
      stop: () => {
        alive = false;
        g.gain.linearRampToValueAtTime(0, c.currentTime + 0.8);
        setTimeout(() => oscs.forEach((o) => o.stop()), 900);
      },
    };
  }

  stopMusic() {
    this.music?.stop();
    this.music = null;
  }
}

export const sfx = new Sfx();
