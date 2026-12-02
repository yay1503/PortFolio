class SpaceAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.rumbleGain = null;
    this.isMuted = true;
  }

  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : 0.35;
    this.masterGain.connect(this.ctx.destination);
  }

  setMuted(muted) {
    this.isMuted = muted;
    if (!muted) this.init();
    if (this.ctx?.state === 'suspended') this.ctx.resume();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.35, this.ctx.currentTime, 0.15);
    }
  }

  // Deep warp rumble (filtered brown noise + low sub-bass sine)
  startWarpRumble(duration = 2.0) {
    if (this.isMuted) return;
    this.init();
    const now = this.ctx.currentTime;

    // Brown noise buffer
    const bufferSize = this.ctx.sampleRate * duration;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 3.0;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(90, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + duration * 0.75);
    filter.frequency.exponentialRampToValueAtTime(60, now + duration);

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(42, now);
    sub.frequency.exponentialRampToValueAtTime(68, now + duration * 0.8);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.6, now + duration * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    sub.connect(gain);
    gain.connect(this.masterGain);

    noise.start(now);
    sub.start(now);
    noise.stop(now + duration);
    sub.stop(now + duration);
  }

  // Soft cosmic chime for hovers, clicks, or "Transmission received"
  playChime(freq = 528, duration = 0.6) {
    if (this.isMuted) return;
    this.init();
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc.stop(now + duration);
  }

  // Subtle low sine + triangle hum rising by Stellar Nursery stage (110Hz -> 146Hz -> 196Hz)
  playStellarHum(stageIndex = 0) {
    if (this.isMuted) return;
    this.init();
    if (this.ctx?.state === 'suspended') this.ctx.resume();

    const freqs = [110, 146, 196];
    const baseFreq = freqs[Math.max(0, Math.min(2, stageIndex))] ?? 110;
    const now = this.ctx.currentTime;
    const duration = 0.8;

    const sineOsc = this.ctx.createOscillator();
    const triOsc = this.ctx.createOscillator();
    sineOsc.type = 'sine';
    triOsc.type = 'triangle';

    sineOsc.frequency.setValueAtTime(baseFreq * 0.97, now);
    sineOsc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.22);
    triOsc.frequency.setValueAtTime(baseFreq * 0.97, now);
    triOsc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.22);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);

    const triGain = this.ctx.createGain();
    triGain.gain.value = 0.28;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.14, now + 0.18);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    sineOsc.connect(filter);
    triOsc.connect(triGain);
    triGain.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);

    sineOsc.start(now);
    triOsc.start(now);
    sineOsc.stop(now + duration + 0.02);
    triOsc.stop(now + duration + 0.02);
  }
}

export const spaceAudio = new SpaceAudioEngine();