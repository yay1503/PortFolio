class PlungeAudioEngine {
  constructor() {
    this.ctx = null
    this.masterGain = null
    this.droneOsc = null
    this.droneFilter = null
    this.droneGain = null
    this.enabled = false
    this.silenced = false
    this.lastBeatTs = 0
  }

  isEnabled() {
    return this.enabled
  }

  ensureGraph() {
    if (this.ctx || typeof window === 'undefined') return
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return

    const ctx = new AudioCtx()
    const masterGain = ctx.createGain()
    masterGain.gain.value = 0
    masterGain.connect(ctx.destination)

    // Subtle lowpass-filtered sub-bass drone that rises softly during approach
    const droneOsc = ctx.createOscillator()
    droneOsc.type = 'triangle'
    droneOsc.frequency.value = 42

    const droneFilter = ctx.createBiquadFilter()
    droneFilter.type = 'lowpass'
    droneFilter.frequency.value = 110

    const droneGain = ctx.createGain()
    droneGain.gain.value = 0

    droneOsc.connect(droneFilter)
    droneFilter.connect(droneGain)
    droneGain.connect(masterGain)
    droneOsc.start()

    this.ctx = ctx
    this.masterGain = masterGain
    this.droneOsc = droneOsc
    this.droneFilter = droneFilter
    this.droneGain = droneGain
  }

  setEnabled(nextEnabled) {
    this.enabled = Boolean(nextEnabled)
    if (!this.enabled) {
      this.suspendAndSilence()
      return false
    }

    this.ensureGraph()
    if (!this.ctx || !this.masterGain) return false
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
    this.silenced = false
    this.lastBeatTs = 0
    const now = this.ctx.currentTime
    this.masterGain.gain.cancelScheduledValues(now)
    this.masterGain.gain.setTargetAtTime(0.32, now, 0.08)
    return true
  }

  toggle() {
    return this.setEnabled(!this.enabled)
  }

  triggerHeartbeatPulse(baseFreq, intensity) {
    if (!this.ctx || !this.masterGain || !this.enabled || this.silenced) return
    const now = this.ctx.currentTime

    const scheduleThump = (offsetSec, freqMul, peakGain) => {
      const t0 = now + offsetSec
      const osc = this.ctx.createOscillator()
      const filter = this.ctx.createBiquadFilter()
      const gain = this.ctx.createGain()

      osc.type = 'sine'
      osc.frequency.setValueAtTime(baseFreq * freqMul * 1.18, t0)
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(32, baseFreq * freqMul * 0.72),
        t0 + 0.16,
      )

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(140 + intensity * 90, t0)

      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.022)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18)

      osc.connect(filter)
      filter.connect(gain)
      gain.connect(this.masterGain)

      osc.start(t0)
      osc.stop(t0 + 0.2)
    }

    // Classic lub-dub filtered heartbeat cadence (50-65 Hz range)
    const vol = 0.26 + intensity * 0.34
    scheduleThump(0, 1.0, vol)
    scheduleThump(0.145, 0.92, vol * 0.7)
  }

  update(plungeProgress) {
    if (!this.enabled || !this.ctx || !this.masterGain) return

    const now = this.ctx.currentTime
    // Hard silence right across the 0.69 cut to black (gain -> 0 over 0.05s)
    if (plungeProgress >= 0.69) {
      if (!this.silenced) {
        this.silenced = true
        this.masterGain.gain.cancelScheduledValues(now)
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now)
        this.masterGain.gain.linearRampToValueAtTime(0, now + 0.05)
        if (this.droneGain) {
          this.droneGain.gain.cancelScheduledValues(now)
          this.droneGain.gain.setValueAtTime(this.droneGain.gain.value, now)
          this.droneGain.gain.linearRampToValueAtTime(0, now + 0.05)
        }
      }
      return
    }

    if (this.silenced) {
      this.silenced = false
      this.masterGain.gain.cancelScheduledValues(now)
      this.masterGain.gain.setTargetAtTime(0.32, now, 0.06)
    }

    const activeT = Math.max(0, Math.min(1, plungeProgress / 0.67))
    // Sub-bass drone rises gently as camera plunges toward 0.67
    if (this.droneOsc && this.droneFilter && this.droneGain) {
      const droneFreq = 40 + activeT * 42
      const filterFreq = 85 + activeT * 145
      const droneAmp = activeT > 0.02 ? 0.06 + activeT * 0.2 : 0.02
      this.droneOsc.frequency.setTargetAtTime(droneFreq, now, 0.08)
      this.droneFilter.frequency.setTargetAtTime(filterFreq, now, 0.08)
      this.droneGain.gain.setTargetAtTime(droneAmp, now, 0.08)
    }

    // Rhythmic heartbeat (50 -> 65 Hz, ~56 BPM -> ~132 BPM across 0.0 -> 0.67)
    const bpm = 56 + activeT * 76
    const beatIntervalMs = 60000 / bpm
    const perfNow = performance.now()
    if (this.lastBeatTs === 0 || perfNow - this.lastBeatTs >= beatIntervalMs) {
      this.lastBeatTs = perfNow
      const pulseFreq = 50 + activeT * 15
      this.triggerHeartbeatPulse(pulseFreq, activeT)
    }
  }

  suspendAndSilence() {
    this.enabled = false
    if (!this.ctx) return
    const now = this.ctx.currentTime
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(now)
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now)
      this.masterGain.gain.linearRampToValueAtTime(0, now + 0.05)
    }
    if (this.ctx.state === 'running') {
      setTimeout(() => {
        if (!this.enabled && this.ctx?.state === 'running') {
          this.ctx.suspend().catch(() => {})
        }
      }, 65)
    }
  }

  dispose() {
    this.enabled = false
    if (!this.ctx) return
    try {
      this.droneOsc?.stop()
    } catch {
      // Ignore already-stopped oscillator
    }
    if (this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {})
    }
    this.ctx = null
    this.masterGain = null
    this.droneOsc = null
    this.droneFilter = null
    this.droneGain = null
  }
}

export const plungeAudio = new PlungeAudioEngine()
