import { useEffect, useRef } from 'react'
import {
  departureProgressRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { departureAudio } from '../../utils/departureAudio'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { usePrefersReducedMotion } from '../../utils/reducedMotion'
import { spaceAudio } from '../../utils/spaceAudio'

function formatVelocity(dep) {
  if (dep >= 0.89) return '—'
  if (dep < DEPARTURE_PHASES.SLINGSHOT[0]) {
    const v = Math.max(0, (dep - 0.025) / 0.085) * 0.02
    return `${v.toFixed(2)}c`
  }
  if (dep < DEPARTURE_PHASES.BINARY_STAR[0]) {
    const t = (dep - DEPARTURE_PHASES.SLINGSHOT[0]) / 0.10
    const ease = t * t * (3 - 2 * t)
    const v = 0.02 + ease * 0.29
    return `${v.toFixed(2)}c`
  }
  if (dep < DEPARTURE_PHASES.WORMHOLE[1]) {
    const t = (dep - DEPARTURE_PHASES.BINARY_STAR[0]) / 0.59
    const ease = 1 - Math.pow(1 - t, 1.85)
    const v = 0.31 + ease * 0.68
    return `${v.toFixed(2)}c`
  }
  return '0.99c'
}

function formatDistanceFromHome(dep, timeMs) {
  // Smooth progression across 0.05 -> 0.86 (46.5 Gly locked at 0.83, flickers to — at 0.86)
  if (dep >= 0.862) return '—'
  if (dep >= 0.852) {
    const pulse = Math.sin(timeMs * 0.032 + dep * 220)
    return pulse > 0.1 ? '46.5 Gly' : '—'
  }
  if (dep >= 0.83) {
    return '46.5 Gly'
  }
  if (dep < DEPARTURE_PHASES.ENTRY[0]) {
    return '0.00 LY'
  }
  if (dep < DEPARTURE_PHASES.BINARY_STAR[0]) {
    const t = (dep - DEPARTURE_PHASES.ENTRY[0]) / (DEPARTURE_PHASES.BINARY_STAR[0] - DEPARTURE_PHASES.ENTRY[0])
    const ly = Math.pow(t, 2.2) * 120.0
    return `${ly < 10 ? ly.toFixed(2) : ly.toFixed(1)} LY`
  }
  if (dep < DEPARTURE_PHASES.RINGED_PLANET[0]) {
    const t = (dep - DEPARTURE_PHASES.BINARY_STAR[0]) / (DEPARTURE_PHASES.RINGED_PLANET[0] - DEPARTURE_PHASES.BINARY_STAR[0])
    const ly = 120.0 + Math.pow(t, 1.6) * 830.0
    return `${ly.toFixed(1)} LY`
  }
  if (dep < DEPARTURE_PHASES.REAR_CAM[0]) {
    const t = (dep - DEPARTURE_PHASES.RINGED_PLANET[0]) / (DEPARTURE_PHASES.REAR_CAM[0] - DEPARTURE_PHASES.RINGED_PLANET[0])
    const kly = 1.0 + Math.pow(t, 1.8) * 99.0
    return `${kly.toFixed(kly >= 100 ? 0 : 1)} kLY`
  }
  if (dep < DEPARTURE_PHASES.NEBULA_PILLARS[0]) {
    const t = (dep - DEPARTURE_PHASES.REAR_CAM[0]) / (DEPARTURE_PHASES.NEBULA_PILLARS[0] - DEPARTURE_PHASES.REAR_CAM[0])
    const kly = 100 + t * 880
    return `${Math.round(kly)} kLY`
  }
  if (dep < DEPARTURE_PHASES.COLLIDING_GALAXIES[0]) {
    const t = (dep - DEPARTURE_PHASES.NEBULA_PILLARS[0]) / (DEPARTURE_PHASES.COLLIDING_GALAXIES[0] - DEPARTURE_PHASES.NEBULA_PILLARS[0])
    const mly = 1.0 + Math.pow(t, 1.5) * 11.5
    return `${mly.toFixed(1)} MLY`
  }
  if (dep < DEPARTURE_PHASES.WORMHOLE[0]) {
    const t = (dep - DEPARTURE_PHASES.COLLIDING_GALAXIES[0]) / (DEPARTURE_PHASES.WORMHOLE[0] - DEPARTURE_PHASES.COLLIDING_GALAXIES[0])
    const mly = 12.5 + Math.pow(t, 1.9) * 977.5
    return `${mly >= 100 ? Math.round(mly) : mly.toFixed(1)} MLY`
  }
  const t = Math.min(1, (dep - DEPARTURE_PHASES.WORMHOLE[0]) / (0.83 - DEPARTURE_PHASES.WORMHOLE[0]))
  const gly = 1.0 + Math.pow(t, 1.35) * 45.5
  return `${gly.toFixed(1)} Gly`
}

function getSignalBarsState(dep, timeMs) {
  if (dep <= 0.848) {
    return { bars: 3, lost: false, flickerAlpha: [1, 1, 1] }
  }
  if (dep >= 0.884) {
    return { bars: 0, lost: true, flickerAlpha: [0.12, 0.12, 0.12] }
  }

  const pulse = Math.sin(timeMs * 0.026 + dep * 110) * 0.5 + 0.5
  if (dep < 0.860) {
    const b3 = pulse > 0.42 ? 0.72 : 0.14
    return { bars: 2, lost: false, flickerAlpha: [1, 1, b3] }
  }
  if (dep < 0.872) {
    const b2 = pulse > 0.52 ? 0.65 : 0.14
    return { bars: 1, lost: false, flickerAlpha: [1, b2, 0.14] }
  }
  const b1 = pulse > 0.58 ? 0.62 : 0.14
  return { bars: b1 > 0.3 ? 1 : 0, lost: false, flickerAlpha: [b1, 0.12, 0.12] }
}

function CornerBrackets() {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 h-2 w-2 border-t border-l border-[#E8E4DC]/35"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 h-2 w-2 border-t border-r border-[#E8E4DC]/35"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-2 w-2 border-b border-l border-[#E8E4DC]/35"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 h-2 w-2 border-b border-r border-[#E8E4DC]/35"
      />
    </>
  )
}

export default function DepartureHUD() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const isMuted = usePortfolioStore((state) => state.isMuted)
  const toggleMuted = usePortfolioStore((state) => state.toggleMuted)
  const skipToContact = usePortfolioStore((state) => state.skipToContact)
  const stepDepartureBack = usePortfolioStore((state) => state.stepDepartureBack)
  const reducedMotion = usePrefersReducedMotion()

  const topBarRef = useRef(null)
  const bottomBarRef = useRef(null)
  const telemetryWrapRef = useRef(null)
  const topLeftBoxRef = useRef(null)
  const topRightBoxRef = useRef(null)
  const velSpanRef = useRef(null)
  const distSpanRef = useRef(null)
  const signalTextRef = useRef(null)
  const bar1Ref = useRef(null)
  const bar2Ref = useRef(null)
  const bar3Ref = useRef(null)
  const controlsWrapRef = useRef(null)
  const backBtnRef = useRef(null)
  const skipBtnRef = useRef(null)
  const soundWrapRef = useRef(null)
  const soundBtnRef = useRef(null)

  const isEligible = act === 5 && activeSection === 'contact' && selectedPlanet === null

  useEffect(() => {
    let rafId = 0

    const sync = (now) => {
      const p = isEligible ? departureProgressRef.current : 0
      const u = isEligible ? scrollProgressRef.current : 0

      // Drive optional Web Audio soundscape smoothly at 60fps
      if (isEligible) {
        departureAudio.update(p, now * 0.001, reducedMotion)
      } else {
        departureAudio.update(0, now * 0.001, reducedMotion)
      }

      // Wake (0.02 -> 0.05): slide in 7vh bars; ENDING (0.91 -> 0.935): slide smoothly back out
      const showCinematics = !reducedMotion
      const barIn = showCinematics && u >= 0.96 ? Math.max(0, Math.min(1, (p - 0.02) / 0.03)) : 0
      const barOut = p >= DEPARTURE_PHASES.ENDING[0]
        ? 1 - Math.max(0, Math.min(1, (p - DEPARTURE_PHASES.ENDING[0]) / 0.025))
        : 1
      const barT = barIn * barOut
      const barEase = barT * barT * (3 - 2 * barT)

      if (topBarRef.current) {
        topBarRef.current.style.transform = `translate3d(0, ${((barEase - 1) * 100).toFixed(2)}%, 0)`
        topBarRef.current.style.opacity = barEase > 0.005 ? '1' : '0'
      }
      if (bottomBarRef.current) {
        bottomBarRef.current.style.transform = `translate3d(0, ${((1 - barEase) * 100).toFixed(2)}%, 0)`
        bottomBarRef.current.style.opacity = barEase > 0.005 ? '1' : '0'
      }

      // Corner Telemetry HUD active across 0.02 -> 0.922 (clean silence across 0.91 -> 1.00)
      const hudIn = showCinematics && isEligible && p > 0.02 ? Math.min(1, (p - 0.02) / 0.025) : 0
      const hudOut = p >= 0.905 ? 1 - Math.min(1, (p - 0.905) / 0.017) : 1
      const hudFade = hudIn * hudOut

      const topSafeOffsetPx = barEase * 12
      if (telemetryWrapRef.current) {
        telemetryWrapRef.current.style.opacity = hudFade.toFixed(3)
      }
      if (topLeftBoxRef.current) {
        topLeftBoxRef.current.style.transform = `translate3d(0, ${topSafeOffsetPx.toFixed(1)}px, 0)`
      }
      if (topRightBoxRef.current) {
        topRightBoxRef.current.style.transform = `translate3d(0, ${topSafeOffsetPx.toFixed(1)}px, 0)`
      }

      if (hudFade > 0.01) {
        if (velSpanRef.current) {
          velSpanRef.current.textContent = formatVelocity(p)
        }
        if (distSpanRef.current) {
          distSpanRef.current.textContent = formatDistanceFromHome(p, now)
        }
        const sig = getSignalBarsState(p, now)
        if (signalTextRef.current) {
          signalTextRef.current.textContent = sig.lost ? 'SIGNAL LOST' : 'SIGNAL'
          signalTextRef.current.style.color = sig.lost
            ? 'rgba(255, 179, 71, 0.94)'
            : 'rgba(232, 228, 220, 0.60)'
        }
        if (bar1Ref.current) bar1Ref.current.style.opacity = sig.flickerAlpha[0].toFixed(2)
        if (bar2Ref.current) bar2Ref.current.style.opacity = sig.flickerAlpha[1].toFixed(2)
        if (bar3Ref.current) bar3Ref.current.style.opacity = sig.flickerAlpha[2].toFixed(2)
      }

      // Bottom-left "Back ↑" and "Skip to contact" controls across 0.02 -> 0.92 (also available at ending under reduced motion)
      const controlsFade = reducedMotion
        ? isEligible && p > 0.02
          ? 1
          : 0
        : hudFade
      const controlsActive = controlsFade > 0.08
      const bottomLift = -(barEase * 56)
      if (controlsWrapRef.current) {
        controlsWrapRef.current.style.opacity = controlsFade.toFixed(3)
        controlsWrapRef.current.style.transform = `translate3d(0, ${(bottomLift + (1 - controlsFade) * 6).toFixed(2)}px, 0)`
      }
      if (backBtnRef.current) {
        backBtnRef.current.style.pointerEvents = controlsActive && !reducedMotion ? 'auto' : 'none'
        backBtnRef.current.style.display = reducedMotion ? 'none' : ''
      }
      if (skipBtnRef.current) {
        skipBtnRef.current.style.pointerEvents = controlsActive ? 'auto' : 'none'
      }

      // Bottom-right "Sound: Off / On" toggle on Stop 5 (u >= 0.88) and throughout Departure (p <= 0.92)
      const soundReveal = isEligible && u >= 0.88 ? Math.min(1, (u - 0.88) / 0.08) : 0
      const soundOut = reducedMotion ? (p > 0.1 ? 0 : 1) : p >= 0.88 ? 1 - Math.min(1, (p - 0.88) / 0.04) : 1
      const soundFade = soundReveal * soundOut
      const soundActive = soundFade > 0.08
      if (soundWrapRef.current) {
        soundWrapRef.current.style.opacity = soundFade.toFixed(3)
        soundWrapRef.current.style.transform = `translate3d(0, ${bottomLift.toFixed(2)}px, 0)`
      }
      if (soundBtnRef.current) {
        soundBtnRef.current.style.pointerEvents = soundActive ? 'auto' : 'none'
      }

      rafId = requestAnimationFrame(sync)
    }

    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isEligible, reducedMotion])

  useEffect(() => {
    return () => {
      departureAudio.dispose()
    }
  }, [])

  const handleToggleSound = () => {
    const nextMuted = !usePortfolioStore.getState().isMuted
    toggleMuted()
    departureAudio.setEnabled(!nextMuted, departureProgressRef.current)
    if (!nextMuted) {
      spaceAudio.playChime(528, 0.2)
    }
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40 select-none overflow-hidden"
      aria-hidden={!isEligible}
    >
      {/* Top cinematic letterbox bar (~7% viewport height) */}
      <div
        ref={topBarRef}
        className="pointer-events-none fixed inset-x-0 top-0 h-[7vh] bg-black"
        style={{ transform: 'translate3d(0, -100%, 0)', opacity: 0 }}
      />

      {/* Bottom cinematic letterbox bar (~7% viewport height) */}
      <div
        ref={bottomBarRef}
        className="pointer-events-none fixed inset-x-0 bottom-0 h-[7vh] bg-black"
        style={{ transform: 'translate3d(0, 100%, 0)', opacity: 0 }}
      />

      {/* Corner Telemetry HUD (active 0.02 -> 0.92) */}
      <div
        ref={telemetryWrapRef}
        className="pointer-events-none fixed inset-x-0 top-[7vh] z-40 flex items-start justify-between px-4 sm:px-8"
        style={{ opacity: 0 }}
      >
        {/* Top-Left Telemetry inside thin corner bracket frame */}
        <div
          ref={topLeftBoxRef}
          data-testid="departure-telemetry-left"
          className="relative px-3.5 py-2.5 font-mono text-[10px] leading-relaxed tracking-[0.22em] text-[#E8E4DC]/65"
          style={{ textShadow: '0 1px 8px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.95)' }}
        >
          <CornerBrackets />
          <div className="uppercase text-[#E8E4DC]/75">PROBE JP-01 · OUTBOUND</div>
          <div className="mt-1 flex items-center justify-between gap-5">
            <span className="uppercase text-[#E8E4DC]/50">VELOCITY</span>
            <span
              ref={velSpanRef}
              data-testid="departure-velocity"
              className="tabular-nums text-[#E8E4DC]/85"
            >
              0.00c
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-5">
            <span className="uppercase text-[#E8E4DC]/50">DISTANCE FROM HOME</span>
            <span
              ref={distSpanRef}
              data-testid="departure-distance"
              className="tabular-nums text-[#E8E4DC]/85"
            >
              0.00 LY
            </span>
          </div>
        </div>

        {/* Top-Right Signal Indicator inside thin corner bracket frame */}
        <div
          ref={topRightBoxRef}
          data-testid="departure-telemetry-right"
          className="relative flex items-center gap-3.5 px-4 py-2.5 font-mono text-[11px] tracking-[0.22em] text-[#E8E4DC]/60"
        >
          <CornerBrackets />
          <span
            ref={signalTextRef}
            data-testid="departure-signal-status"
            className="whitespace-nowrap uppercase transition-colors duration-150"
          >
            SIGNAL
          </span>
          <span
            className="inline-flex items-end gap-[3px] pb-[1px]"
            aria-hidden="true"
          >
            <span
              ref={bar1Ref}
              className="inline-block h-[6px] w-[3px] bg-[#E8E4DC]/80 transition-opacity duration-75"
            />
            <span
              ref={bar2Ref}
              className="inline-block h-[10px] w-[3px] bg-[#E8E4DC]/80 transition-opacity duration-75"
            />
            <span
              ref={bar3Ref}
              className="inline-block h-[14px] w-[3px] bg-[#E8E4DC]/80 transition-opacity duration-75"
            />
          </span>
        </div>
      </div>

      {/* Bottom-Left subtle Back ↑ & Skip to contact controls (pointer-events-auto while departureProgress > 0.02) */}
      <div
        ref={controlsWrapRef}
        className="pointer-events-none fixed bottom-4 left-4 z-50 flex items-center gap-2.5 sm:bottom-5 sm:left-8"
        style={{ opacity: 0 }}
      >
        <button
          ref={backBtnRef}
          type="button"
          data-testid="departure-back-btn"
          onClick={() => {
            spaceAudio.playChime(440, 0.25)
            stepDepartureBack()
          }}
          className="pointer-events-none cursor-pointer rounded-sm border border-[#E8E4DC]/20 bg-[#050811]/70 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#E8E4DC]/65 backdrop-blur-sm transition-colors duration-200 hover:border-[#E8E4DC]/50 hover:text-[#E8E4DC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E8E4DC]/60"
        >
          Back ↑
        </button>
        <button
          ref={skipBtnRef}
          type="button"
          data-testid="departure-skip-btn"
          onClick={() => {
            spaceAudio.playChime(587, 0.35)
            skipToContact()
          }}
          className="pointer-events-none cursor-pointer rounded-sm border border-[#E8E4DC]/20 bg-[#050811]/70 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#E8E4DC]/65 backdrop-blur-sm transition-colors duration-200 hover:border-[#E8E4DC]/50 hover:text-[#E8E4DC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E8E4DC]/60"
        >
          Skip to contact
        </button>
      </div>

      {/* Bottom-Right subtle Sound: Off / On toggle (Stop 5 & Departure) */}
      <div
        ref={soundWrapRef}
        className="pointer-events-none fixed right-4 bottom-4 z-50 sm:right-8 sm:bottom-5"
        style={{ opacity: 0 }}
      >
        <button
          ref={soundBtnRef}
          type="button"
          data-testid="departure-sound-btn"
          aria-pressed={!isMuted}
          onClick={handleToggleSound}
          className="pointer-events-none cursor-pointer rounded-sm border border-[#E8E4DC]/20 bg-[#050811]/70 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#E8E4DC]/65 backdrop-blur-sm transition-colors duration-200 hover:border-[#E8E4DC]/50 hover:text-[#E8E4DC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E8E4DC]/60"
        >
          {isMuted ? 'Sound: Off' : 'Sound: On'}
        </button>
      </div>
    </div>
  )
}
