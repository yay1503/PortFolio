import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  blackHoleScreenRef,
  blackHoleUniformsRef,
  plungeProgressRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { plungeAudio } from '../../utils/plungeAudio'
import { spaceAudio } from '../../utils/spaceAudio'

const BEAM_COLORS = {
  email: '#FFB347',
  github: '#7B61FF',
}

export default function ContactOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const contactPhase = usePortfolioStore((state) => state.contactPhase)
  const setContactPhase = usePortfolioStore((state) => state.setContactPhase)
  const setTargetScrollProgress = usePortfolioStore(
    (state) => state.setTargetScrollProgress,
  )
  const startPlunge = usePortfolioStore((state) => state.startPlunge)

  const [entered, setEntered] = useState(false)
  const [copied, setCopied] = useState(false)
  const [plungeSoundOn, setPlungeSoundOn] = useState(false)

  const panelRef = useRef(null)
  const plungeWrapRef = useRef(null)
  const plungeBtnRef = useRef(null)
  const audioWrapRef = useRef(null)
  const audioBtnRef = useRef(null)
  const emailBeaconRef = useRef(null)
  const githubSatelliteRef = useRef(null)
  const beamSvgRef = useRef(null)
  const beamGlowPathRef = useRef(null)
  const beamCorePathRef = useRef(null)
  const beamTipDotRef = useRef(null)
  const beamGradRef = useRef(null)
  const beamStopStartRef = useRef(null)
  const beamStopEndRef = useRef(null)
  const orbitSvgRef = useRef(null)
  const orbitPathRef = useRef(null)
  const orbitDotRef = useRef(null)
  const hoveredChannelRef = useRef(null)
  const beamOpacityRef = useRef(0)
  const copyTimerRef = useRef(null)

  const contact = portfolioData.contact
  const githubDisplay = contact.github.replace(/^https?:\/\//, '')
  const isContactActive = activeSection === 'contact' && selectedPlanet === null
  const showPhaseSkip = isContactActive && contactPhase >= 2 && contactPhase <= 4

  useEffect(() => {
    const el = githubSatelliteRef.current
    if (!el) return

    const syncOrbitShape = () => {
      const w = Math.max(120, Math.round(el.offsetWidth))
      const h = Math.max(48, Math.round(el.offsetHeight))
      const pad = 2
      const r = Math.max(12, h / 2 - pad)
      const x0 = r + pad
      const x1 = w - r - pad
      const yTop = pad
      const yBot = h - pad
      const d = `M ${x0} ${yTop} L ${x1} ${yTop} A ${r} ${r} 0 0 1 ${x1} ${yBot} L ${x0} ${yBot} A ${r} ${r} 0 0 1 ${x0} ${yTop} Z`
      orbitSvgRef.current?.setAttribute('viewBox', `0 0 ${w} ${h}`)
      orbitPathRef.current?.setAttribute('d', d)
    }

    syncOrbitShape()
    const ro = new ResizeObserver(syncOrbitShape)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      blackHoleUniformsRef.current.discBrightness = 1.0
      plungeAudio.dispose()
    }
  }, [])

  useEffect(() => {
    if (!isContactActive) {
      hoveredChannelRef.current = null
      blackHoleUniformsRef.current.discBrightness = 1.0
    }
  }, [isContactActive])

  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()

    const tick = (now) => {
      const dt = Math.min((now - lastTs) / 1000, 0.1)
      lastTs = now
      const u = scrollProgressRef.current
      const p = plungeProgressRef.current
      const commitT = p <= 0.001 ? 0 : Math.min(1, p / 0.10)
      const commitEase = commitT * commitT * (3 - 2 * commitT)

      const revealFade =
        u <= 0.88 ? 0 : Math.max(0, Math.min(1, (u - 0.88) / 0.08))

      // Smoothly reveal at Stop 5 (0.88 -> 0.96) and dim/slide away during Commitment (0.0 -> 0.10)
      if (panelRef.current) {
        const fade = revealFade * (1 - commitEase)
        const slideY = (1 - revealFade) * 16 + commitEase * 24
        panelRef.current.style.opacity = fade.toFixed(3)
        panelRef.current.style.transform = `translate3d(0, ${slideY.toFixed(2)}px, 0)`
      }

      if (plungeWrapRef.current) {
        const promptFade = revealFade * (1 - Math.min(1, p / 0.06))
        plungeWrapRef.current.style.opacity = promptFade.toFixed(3)
        plungeWrapRef.current.style.transform = `translate3d(0, ${(Math.min(1, p / 0.08) * 14).toFixed(2)}px, 0)`
      }

      if (audioWrapRef.current) {
        const soundFade = revealFade * (1 - Math.min(1, p / 0.06))
        audioWrapRef.current.style.opacity = soundFade.toFixed(3)
      }

      const restInteractive = isContactActive && u >= 0.88 && commitEase < 0.45
      if (emailBeaconRef.current) {
        emailBeaconRef.current.style.pointerEvents = restInteractive ? 'auto' : 'none'
      }
      if (githubSatelliteRef.current) {
        githubSatelliteRef.current.style.pointerEvents = restInteractive ? 'auto' : 'none'
      }
      if (plungeBtnRef.current) {
        plungeBtnRef.current.style.pointerEvents =
          isContactActive && u >= 0.88 && p <= 0.02 ? 'auto' : 'none'
      }
      if (audioBtnRef.current) {
        audioBtnRef.current.style.pointerEvents =
          isContactActive && u >= 0.88 && p <= 0.02 ? 'auto' : 'none'
      }
      plungeAudio.update(p)
      if (!restInteractive && hoveredChannelRef.current) {
        hoveredChannelRef.current = null
        blackHoleUniformsRef.current.discBrightness = 1.0
      }

      // Continuous violet dot orbiting the GitHub Satellite perimeter
      if (orbitPathRef.current && orbitDotRef.current) {
        const totalLen = orbitPathRef.current.getTotalLength()
        if (totalLen > 0) {
          const progress = ((now * 0.00018) % 1 + 1) % 1
          const pt = orbitPathRef.current.getPointAtLength(progress * totalLen)
          orbitDotRef.current.setAttribute('cx', pt.x.toFixed(2))
          orbitDotRef.current.setAttribute('cy', pt.y.toFixed(2))
        }
      }

      // Hover Light Beam connecting hovered channel rim to live Black Hole center
      const hovered = hoveredChannelRef.current
      const bh = blackHoleScreenRef.current
      const targetBeamOp =
        hovered && bh.visible && u >= 0.88 && commitEase < 0.45 ? 1 : 0
      beamOpacityRef.current +=
        (targetBeamOp - beamOpacityRef.current) * Math.min(1, dt * 12)

      if (beamSvgRef.current) {
        if (beamOpacityRef.current <= 0.01) {
          beamSvgRef.current.style.opacity = '0'
        } else {
          const activeEl =
            hovered === 'email'
              ? emailBeaconRef.current
              : hovered === 'github'
                ? githubSatelliteRef.current
                : null

          if (activeEl) {
            const rect = activeEl.getBoundingClientRect()
            const x1 = rect.left + 4
            const y1 = rect.top + rect.height * 0.5
            const x2 = bh.x
            const y2 = bh.y
            const midX = (x1 + x2) * 0.5
            const ctrlY = (y1 + y2) * 0.5 - Math.abs(x1 - x2) * 0.09
            const dAttr = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${midX.toFixed(1)} ${ctrlY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`
            const color = BEAM_COLORS[hovered] || BEAM_COLORS.email

            beamGlowPathRef.current?.setAttribute('d', dAttr)
            beamGlowPathRef.current?.setAttribute('stroke', color)
            beamCorePathRef.current?.setAttribute('d', dAttr)
            beamTipDotRef.current?.setAttribute('cx', x1.toFixed(1))
            beamTipDotRef.current?.setAttribute('cy', y1.toFixed(1))
            beamTipDotRef.current?.setAttribute('fill', color)
            beamGradRef.current?.setAttribute('x1', x1.toFixed(1))
            beamGradRef.current?.setAttribute('y1', y1.toFixed(1))
            beamGradRef.current?.setAttribute('x2', x2.toFixed(1))
            beamGradRef.current?.setAttribute('y2', y2.toFixed(1))
            beamStopStartRef.current?.setAttribute('stop-color', color)
            beamStopEndRef.current?.setAttribute('stop-color', color)
            beamSvgRef.current.style.opacity = beamOpacityRef.current.toFixed(3)
          }
        }
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isContactActive])

  const handleChannelEnter = (channel) => {
    if (!isContactActive) return
    hoveredChannelRef.current = channel
    blackHoleUniformsRef.current.discBrightness = 1.15
    spaceAudio.playChime(channel === 'email' ? 660 : 528, 0.18)
  }

  const handleChannelLeave = (channel) => {
    if (hoveredChannelRef.current === channel) {
      hoveredChannelRef.current = null
      blackHoleUniformsRef.current.discBrightness = 1.0
    }
  }

  const handleCopyEmail = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(contact.email)
      } else {
        const tempInput = document.createElement('textarea')
        tempInput.value = contact.email
        tempInput.setAttribute('readonly', '')
        tempInput.style.position = 'absolute'
        tempInput.style.left = '-9999px'
        document.body.appendChild(tempInput)
        tempInput.select()
        document.execCommand('copy')
        document.body.removeChild(tempInput)
      }
      setCopied(true)
      spaceAudio.playChime(784, 0.3)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
      }, 2500)
    } catch {
      // Fallback: open mail client if clipboard is strictly blocked
      window.location.href = `mailto:${contact.email}`
    }
  }

  const handleSkipToContact = () => {
    setContactPhase(1)
    blackHoleUniformsRef.current.massScale = 1.2
    blackHoleUniformsRef.current.spinSpeed = 1.0
    blackHoleUniformsRef.current.drainProgress = 0.0
    setTargetScrollProgress(1.0)
    spaceAudio.playChime(587, 0.3)
  }

  const showSection = entered && isContactActive
  const interactiveCls = showSection
    ? 'pointer-events-auto'
    : 'pointer-events-none'

  return (
    <div
      aria-hidden={!isContactActive}
      className={`pointer-events-none fixed inset-0 z-20 select-none transition-opacity duration-700 ease-out ${
        showSection ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Interactive Hover Light Beam connecting Email Beacon / GitHub Satellite to Black Hole center */}
      <svg
        ref={beamSvgRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full"
        style={{ opacity: 0 }}
      >
        <defs>
          <filter id="contact-beam-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient
            ref={beamGradRef}
            id="contact-beam-grad"
            gradientUnits="userSpaceOnUse"
            x1="800"
            y1="450"
            x2="547"
            y2="450"
          >
            <stop
              ref={beamStopStartRef}
              offset="0%"
              stopColor="#FFB347"
              stopOpacity="0.95"
            />
            <stop offset="65%" stopColor="#FFF6E4" stopOpacity="0.55" />
            <stop
              ref={beamStopEndRef}
              offset="100%"
              stopColor="#FFB347"
              stopOpacity="0.08"
            />
          </linearGradient>
        </defs>
        <path
          ref={beamGlowPathRef}
          d="M 800 450 Q 675 420 547 450"
          fill="none"
          stroke="#FFB347"
          strokeOpacity="0.32"
          strokeWidth="4"
          filter="url(#contact-beam-glow)"
        />
        <path
          ref={beamCorePathRef}
          d="M 800 450 Q 675 420 547 450"
          fill="none"
          stroke="url(#contact-beam-grad)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle
          ref={beamTipDotRef}
          cx="800"
          cy="450"
          r="3.2"
          fill="#FFB347"
          filter="url(#contact-beam-glow)"
        />
      </svg>

      {/* Right-half editorial contact container (left: ~54% to 92% on desktop) */}
      <div className="flex h-full w-full items-center px-5 pt-20 pb-10 sm:px-9">
        <section
          ref={panelRef}
          aria-label="Contact Jay Patil"
          className="w-full md:ml-[58%] md:w-[34%]"
        >
          {/* Header */}
          <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
            06 / CONTACT
          </p>
          <h2 className="mt-3 text-[2rem] font-semibold leading-[1.06] tracking-[-0.03em] text-slate-50 sm:text-[2.65rem]">
            LAST TRANSMISSION
          </h2>
          <p className="mt-2.5 text-sm font-normal tracking-[0.015em] text-slate-300/80 sm:text-[15px]">
            Before the signal fades.
          </p>

          {/* Email Beacon — tilted amber oval with pulsing outer ring */}
          <div className="mt-8 sm:mt-10">
            <div
              ref={emailBeaconRef}
              onMouseEnter={() => handleChannelEnter('email')}
              onMouseLeave={() => handleChannelLeave('email')}
              onFocus={() => handleChannelEnter('email')}
              onBlur={() => handleChannelLeave('email')}
              data-testid="email-beacon"
              className={`group relative inline-flex w-full max-w-[490px] -rotate-[1.6deg] items-center justify-between gap-4 rounded-full border border-[#FFB347]/70 bg-[#050814]/82 px-5 py-3.5 shadow-[0_0_28px_rgba(255,179,71,0.12)] backdrop-blur-md transition-[border-color,box-shadow,transform] duration-300 hover:border-[#FFB347] hover:shadow-[0_0_36px_rgba(255,179,71,0.22)] sm:px-7 sm:py-4 ${interactiveCls}`}
            >
              {/* Slow pulsing outer amber oval ring */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-[7px] rounded-full border border-[#FFB347]/40 animate-[beaconPulse_3.4s_ease-in-out_infinite]"
              />

              <a
                href={`mailto:${contact.email}`}
                tabIndex={showSection ? 0 : -1}
                className="min-w-0 truncate text-sm font-medium tracking-[0.01em] text-slate-100 transition-colors duration-200 hover:text-[#FFF6E4] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB347] sm:text-[17px]"
              >
                {contact.email}
              </a>

              <button
                type="button"
                onClick={handleCopyEmail}
                disabled={!showSection}
                aria-live="polite"
                className="relative shrink-0 cursor-pointer rounded-full border border-[#FFB347]/55 bg-[#FFB347]/12 px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[#FFD98A] transition-all duration-200 hover:border-[#FFB347] hover:bg-[#FFB347]/24 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB347]"
              >
                {copied ? 'Signal copied' : 'Copy'}
              </button>
            </div>
          </div>

          {/* GitHub Satellite — cool silver-white pill inside orbiting violet ring */}
          <div className="mt-7 sm:mt-8">
            <div
              ref={githubSatelliteRef}
              onMouseEnter={() => handleChannelEnter('github')}
              onMouseLeave={() => handleChannelLeave('github')}
              onFocus={() => handleChannelEnter('github')}
              onBlur={() => handleChannelLeave('github')}
              data-testid="github-satellite"
              className={`relative inline-flex items-center p-[8px] ${interactiveCls}`}
            >
              {/* Thin violet orbit ring + continuous perimeter-orbiting dot (1:1 CSS px coordinates) */}
              <svg
                ref={orbitSvgRef}
                aria-hidden="true"
                viewBox="0 0 280 62"
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              >
                <path
                  ref={orbitPathRef}
                  d="M 31 2 L 249 2 A 29 29 0 0 1 249 60 L 31 60 A 29 29 0 0 1 31 2 Z"
                  fill="none"
                  stroke="#7B61FF"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />
                <circle
                  ref={orbitDotRef}
                  cx="31"
                  cy="2"
                  r="3.2"
                  fill="#DDE6F5"
                  stroke="#7B61FF"
                  strokeWidth="1.5"
                />
              </svg>

              <a
                href={contact.github}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={showSection ? 0 : -1}
                className="relative inline-flex items-center gap-3 rounded-full border border-[#DDE6F5]/40 bg-[#070c1a]/82 px-5 py-2.5 text-sm font-medium tracking-[0.02em] text-[#DDE6F5] backdrop-blur-md transition-all duration-200 hover:border-[#DDE6F5]/75 hover:bg-[#0c1329]/90 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7B61FF] sm:px-6 sm:py-3 sm:text-[15px]"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0 text-[#DDE6F5]"
                >
                  <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                  <path d="M9 18c-4.51 2-5-2-7-2" />
                </svg>
                <span>{githubDisplay}</span>
              </a>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom-left unobtrusive Web Audio plunge soundscape toggle (OFF by default) */}
      <div
        ref={audioWrapRef}
        className="pointer-events-none fixed bottom-7 left-5 sm:left-9"
        style={{ opacity: 0 }}
      >
        <button
          ref={audioBtnRef}
          type="button"
          data-testid="plunge-audio-toggle"
          aria-pressed={plungeSoundOn}
          onClick={() => {
            if (!isContactActive) return
            const next = plungeAudio.toggle()
            setPlungeSoundOn(next)
          }}
          tabIndex={showSection ? 0 : -1}
          className="pointer-events-none cursor-pointer rounded-full border border-slate-300/18 bg-[#040712]/65 px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-slate-300/75 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/45 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
        >
          Sound: {plungeSoundOn ? 'On' : 'Off'}
        </button>
      </div>

      {/* Bottom-center subtle trigger at rest (`plungeProgress === 0`) */}
      <div
        ref={plungeWrapRef}
        className="pointer-events-none fixed inset-x-0 bottom-7 flex justify-center"
        style={{ opacity: 0 }}
      >
        <button
          ref={plungeBtnRef}
          type="button"
          data-testid="cross-horizon-btn"
          onClick={() => {
            if (!isContactActive) return
            spaceAudio.playChime(293, 0.45)
            startPlunge()
          }}
          tabIndex={showSection ? 0 : -1}
          className="pointer-events-none cursor-pointer rounded-full border border-slate-300/20 bg-[#040712]/65 px-5 py-2 text-[11px] font-medium uppercase tracking-[0.22em] text-slate-300/80 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/50 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
        >
          Cross the event horizon ↓
        </button>
      </div>

      {/* Subtle Skip / Return control — shown only during Phases 2–4 */}
      {showPhaseSkip && (
        <div className="pointer-events-none fixed inset-x-0 bottom-7 flex justify-center">
          <button
            type="button"
            onClick={handleSkipToContact}
            className="pointer-events-auto cursor-pointer rounded-full border border-slate-400/25 bg-[#040712]/70 px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-300 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/55 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
          >
            Skip to contact
          </button>
        </div>
      )}
    </div>
  )
}
