import { DEPARTURE_PHASES } from './departureTimeline'

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

class DepartureAudioEngine {
  constructor() {
    this.ctx = null
    this.enabled = false
    this.initialized = false

    this.masterGain = null
    this.subOsc = null
    this.subGain = null

    this.toneOsc = null
    this.toneFilter = null
    this.toneGain = null

    this.noiseSource = null
    this.noiseFilter = null
    this.noiseGain = null

    this.etherealOscA = null
    this.etherealOscB = null
    this.etherealGain = null

    this.lastLightOsc = null
    this.lastLightGain = null

    this.lastDep = 0
  }

  ensureGraph() {
    if (this.initialized || typeof window === 'undefined') return
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return

    const ctx = new AudioCtx()
    this.ctx = ctx

    const master = ctx.createGain()
    master.gain.value = 0
    master.connect(ctx.destination)
    this.masterGain = master

    // 1. Sub-hum oscillator (Wake 0.00->0.07 & Slingshot low-end roar)
    const subOsc = ctx.createOscillator()
    subOsc.type = 'sine'
    subOsc.frequency.value = 48
    const subGain = ctx.createGain()
    subGain.gain.value = 0
    subOsc.connect(subGain)
    subGain.connect(master)
    subOsc.start()
    this.subOsc = subOsc
    this.subGain = subGain

    // 2. Filtered rising velocity/tension tone (Entry -> Release -> Thinning)
    const toneOsc = ctx.createOscillator()
    toneOsc.type = 'triangle'
    toneOsc.frequency.value = 72
    const toneFilter = ctx.createBiquadFilter()
    toneFilter.type = 'lowpass'
    toneFilter.frequency.value = 260
    toneFilter.Q.value = 1.4
    const toneGain = ctx.createGain()
    toneGain.gain.value = 0
    toneOsc.connect(toneFilter)
    toneFilter.connect(toneGain)
    toneGain.connect(master)
    toneOsc.start()
    this.toneOsc = toneOsc
    this.toneFilter = toneFilter
    this.toneGain = toneGain

    // 3. Looping brown/pink filtered noise (Slingshot whoosh -> ignition roar -> filter close)
    const bufLen = Math.floor(ctx.sampleRate * 2.5)
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    let lastOut = 0
    for (let i = 0; i < bufLen; i++) {
      const w = Math.random() * 2 - 1
      lastOut = (lastOut + 0.03 * w) / 1.03
      data[i] = lastOut * 2.8
    }
    const noiseSrc = ctx.createBufferSource()
    noiseSrc.buffer = noiseBuf
    noiseSrc.loop = true
    const noiseFilter = ctx.createBiquadFilter()
    noiseFilter.type = 'lowpass'
    noiseFilter.frequency.value = 140
    noiseFilter.Q.value = 0.8
    const noiseGain = ctx.createGain()
    noiseGain.gain.value = 0
    noiseSrc.connect(noiseFilter)
    noiseFilter.connect(noiseGain)
    noiseGain.connect(master)
    noiseSrc.start()
    this.noiseSource = noiseSrc
    this.noiseFilter = noiseFilter
    this.noiseGain = noiseGain

    // 4. Faint high ethereal drone (Phase 7 The Edge: 0.68 -> 0.79)
    const ethGain = ctx.createGain()
    ethGain.gain.value = 0
    const ethA = ctx.createOscillator()
    ethA.type = 'sine'
    ethA.frequency.value = 432
    const ethB = ctx.createOscillator()
    ethB.type = 'sine'
    ethB.frequency.value = 648
    const ethBTrim = ctx.createGain()
    ethBTrim.gain.value = 0.35
    ethA.connect(ethGain)
    ethB.connect(ethBTrim)
    ethBTrim.connect(ethGain)
    ethGain.connect(master)
    ethA.start()
    ethB.start()
    this.etherealOscA = ethA
    this.etherealOscB = ethB
    this.etherealGain = ethGain

    // 5. Soft fading tone (Phase 8 Last Light: 0.79 -> 0.88)
    const llOsc = ctx.createOscillator()
    llOsc.type = 'sine'
    llOsc.frequency.value = 260
    const llGain = ctx.createGain()
    llGain.gain.value = 0
    llOsc.connect(llGain)
    llGain.connect(master)
    llOsc.start()
    this.lastLightOsc = llOsc
    this.lastLightGain = llGain

    this.initialized = true
  }

  setEnabled(enabled, currentDep = 0) {
    this.enabled = Boolean(enabled)
    this.lastDep = currentDep
    if (!this.enabled) {
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime
        this.masterGain.gain.setTargetAtTime(0, now, 0.04)
        if (this.ctx.state === 'running') {
          setTimeout(() => {
            if (!this.enabled && this.ctx?.state === 'running') {
              this.ctx.suspend().catch(() => {})
            }
          }, 120)
        }
      }
      return
    }

    this.ensureGraph()
    if (!this.ctx) return
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
    this.masterGain?.gain.setTargetAtTime(0.28, this.ctx.currentTime, 0.08)
    this.update(currentDep, 0, false)
  }

  update(dep, _timeSec = 0, reducedMotion = false) {
    this.lastDep = dep
    if (!this.enabled || !this.initialized || !this.ctx) return
    if (this.ctx.state === 'suspended') return

    const now = this.ctx.currentTime
    const tc = 0.06

    // Reduced-motion path or Ending silence (0.91 -> 1.00): complete silence
    if (reducedMotion || dep <= 0.015 || dep >= DEPARTURE_PHASES.ENDING[0]) {
      this.subGain.gain.setTargetAtTime(0, now, 0.04)
      this.toneGain.gain.setTargetAtTime(0, now, 0.04)
      this.noiseGain.gain.setTargetAtTime(0, now, 0.04)
      this.etherealGain.gain.setTargetAtTime(0, now, 0.04)
      this.lastLightGain.gain.setTargetAtTime(0, now, 0.04)
      return
    }

    // 1. Sub-hum: Wake (0.015 -> 0.05) -> swells in Slingshot (0.11 -> 0.21) -> breathes softly under cosmic wonders -> fades before Ending
    const wakeIn = smoothstep(0.015, DEPARTURE_PHASES.REST_WAKE[1], dep)
    const slingshotRoar =
      smoothstep(DEPARTURE_PHASES.SLINGSHOT[0], 0.175, dep) *
      (1 - smoothstep(DEPARTURE_PHASES.SLINGSHOT[1], 0.28, dep))
    const harmonicBinary =
      smoothstep(DEPARTURE_PHASES.BINARY_STAR[0], 0.24, dep) *
      (1 - smoothstep(0.285, DEPARTURE_PHASES.BINARY_STAR[1], dep))
    const harmonicNebula =
      smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[0], 0.515, dep) *
      (1 - smoothstep(0.555, DEPARTURE_PHASES.NEBULA_PILLARS[1], dep))
    const harmonicGalaxies =
      smoothstep(DEPARTURE_PHASES.COLLIDING_GALAXIES[0], 0.615, dep) *
      (1 - smoothstep(0.655, DEPARTURE_PHASES.COLLIDING_GALAXIES[1], dep))
    const wonderResonance = Math.max(harmonicBinary, harmonicNebula, harmonicGalaxies)
    const endFade = 1 - smoothstep(DEPARTURE_PHASES.UNIVERSE_EDGE[0] + 0.04, DEPARTURE_PHASES.ENDING[0] - 0.004, dep)

    const subLvl = wakeIn * (0.11 + slingshotRoar * 0.26 + wonderResonance * 0.10) * endFade
    const subFreq = 46 + slingshotRoar * 18 + wonderResonance * 9 + smoothstep(DEPARTURE_PHASES.WORMHOLE[0], DEPARTURE_PHASES.WORMHOLE[1], dep) * 10
    this.subOsc.frequency.setTargetAtTime(subFreq, now, tc)
    this.subGain.gain.setTargetAtTime(subLvl, now, tc)

    // 2. Entry tension (0.05 -> 0.11) -> cosmic harmonic pad -> Wormhole rising refractive tension (0.68 -> 0.80)
    const entryRise = smoothstep(DEPARTURE_PHASES.ENTRY[0], DEPARTURE_PHASES.ENTRY[1], dep)
    const wormholeTension =
      smoothstep(DEPARTURE_PHASES.WORMHOLE[0], 0.785, dep) *
      (1 - smoothstep(0.792, DEPARTURE_PHASES.UNIVERSE_EDGE[0] + 0.015, dep))
    const rearCamCalm =
      1 - 0.45 * smoothstep(DEPARTURE_PHASES.REAR_CAM[0] - 0.005, DEPARTURE_PHASES.REAR_CAM[0] + 0.01, dep) *
      (1 - smoothstep(DEPARTURE_PHASES.REAR_CAM[1] - 0.01, DEPARTURE_PHASES.REAR_CAM[1] + 0.005, dep))

    const toneFreq = 68 + entryRise * 32 + wonderResonance * 24 + wormholeTension * 148
    const toneCutoff = (170 + entryRise * 200 + slingshotRoar * 360 + wonderResonance * 140 + wormholeTension * 680) * endFade
    const toneLvl = entryRise * (0.055 + wonderResonance * 0.045 + wormholeTension * 0.11) * rearCamCalm * endFade
    this.toneOsc.frequency.setTargetAtTime(toneFreq, now, tc)
    this.toneFilter.frequency.setTargetAtTime(Math.max(80, toneCutoff), now, tc)
    this.toneGain.gain.setTargetAtTime(toneLvl, now, tc)

    // 3. Gravitational whoosh (0.11 -> 0.175) -> ignition roar (0.175 -> 0.21) -> Wormhole rush (0.68 -> 0.80) -> fades out at edge
    const whooshIn = smoothstep(DEPARTURE_PHASES.SLINGSHOT[0] - 0.01, 0.165, dep)
    const ignitionPeak =
      smoothstep(0.175, 0.195, dep) *
      (1 - smoothstep(DEPARTURE_PHASES.SLINGSHOT[1], 0.27, dep))
    const noiseCut = (105 + whooshIn * 165 + ignitionPeak * 580 + wormholeTension * 460) * endFade
    const noiseLvl = whooshIn * (0.065 + ignitionPeak * 0.30 + wormholeTension * 0.14) * rearCamCalm * endFade
    this.noiseFilter.frequency.setTargetAtTime(Math.max(70, noiseCut), now, tc)
    this.noiseGain.gain.setTargetAtTime(noiseLvl, now, tc)

    // 4. Observable Universe Edge (0.80 -> 0.91): soft ethereal fifth swell fading smoothly into total silence
    const edgeIn = smoothstep(DEPARTURE_PHASES.UNIVERSE_EDGE[0] - 0.005, 0.835, dep)
    const edgeOut = 1 - smoothstep(0.855, DEPARTURE_PHASES.ENDING[0] - 0.004, dep)
    const ethLvl = edgeIn * edgeOut * 0.092
    this.etherealOscA.frequency.setTargetAtTime(432 + edgeIn * 10 - (1 - edgeOut) * 6, now, tc)
    this.etherealOscB.frequency.setTargetAtTime(648 + edgeIn * 15 - (1 - edgeOut) * 9, now, tc)
    this.etherealGain.gain.setTargetAtTime(ethLvl, now, tc)

    // 5. Last Light (0.845 -> 0.908): one delicate final fading sine tail before silence
    const llIn = smoothstep(0.845, 0.862, dep)
    const llOut = 1 - smoothstep(0.875, DEPARTURE_PHASES.ENDING[0] - 0.002, dep)
    const llLvl = llIn * llOut * 0.088
    const llFreq = 264 - smoothstep(0.845, DEPARTURE_PHASES.ENDING[0], dep) * 52
    this.lastLightOsc.frequency.setTargetAtTime(llFreq, now, tc)
    this.lastLightGain.gain.setTargetAtTime(llLvl, now, tc)
  }

  // One dry mechanical key click as "TRANSMISSION ENDED" finishes typing
  playEndClick() {
    if (!this.enabled || !this.ctx || !this.masterGain) return
    if (this.ctx.state === 'suspended') return
    const now = this.ctx.currentTime

    // Short filtered noise impulse (mechanical relay/key snap)
    const clickLen = Math.max(64, Math.floor(this.ctx.sampleRate * 0.018))
    const buf = this.ctx.createBuffer(1, clickLen, this.ctx.sampleRate)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < clickLen; i++) {
      const env = Math.exp(-i / (clickLen * 0.22))
      ch[i] = (Math.random() * 2 - 1) * env
    }

    const src = this.ctx.createBufferSource()
    src.buffer = buf

    const bp = this.ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(1850, now)
    bp.Q.setValueAtTime(2.2, now)

    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.45, now)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.022)

    src.connect(bp)
    bp.connect(g)
    g.connect(this.masterGain)
    src.start(now)
    src.stop(now + 0.024)
  }

  dispose() {
    if (!this.ctx) return
    try {
      this.subOsc?.stop()
      this.toneOsc?.stop()
      this.noiseSource?.stop()
      this.etherealOscA?.stop()
      this.etherealOscB?.stop()
      this.lastLightOsc?.stop()
      this.ctx.close().catch(() => {})
    } catch {
      // Ignore cleanup errors on closed AudioContext
    }
    this.ctx = null
    this.initialized = false
  }
}

export const departureAudio = new DepartureAudioEngine()
