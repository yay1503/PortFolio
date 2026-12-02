import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  educationFocusTargetRef,
  educationMissionRef,
  educationScreenAnchorsRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const SCHOOL = portfolioData.education[0]
const COLLEGE = portfolioData.education[1]
const IITJ = portfolioData.education[2]
const TARGET_CGPA = IITJ?.cgpa ?? 8.85
const CGPA_SCALE = IITJ?.cgpaScale ?? 10
const ORBIT_RADIUS = 44
const ORBIT_CIRCUMFERENCE = 2 * Math.PI * ORBIT_RADIUS

const TIMELINE_DOTS = [
  { idx: 0, label: 'School', accent: '#64748b' },
  { idx: 1, label: 'Higher Secondary', accent: '#2dd4bf' },
  { idx: 2, label: 'IIT Jodhpur', accent: '#f59e0b' },
]

function OrbitalCgpaGauge({
  arcRef,
  planetRef,
  valueRef,
  gradId,
  initialFull = false,
}) {
  const targetRatio = Math.max(0, Math.min(1, TARGET_CGPA / CGPA_SCALE))
  const initRatio = initialFull ? targetRatio : 0
  const initDash = ORBIT_CIRCUMFERENCE * (1 - initRatio)
  const initAngle = -Math.PI / 2 + initRatio * Math.PI * 2
  const initPx = 56 + Math.cos(initAngle) * ORBIT_RADIUS
  const initPy = 56 + Math.sin(initAngle) * ORBIT_RADIUS

  return (
    <div
      className="relative flex h-[112px] w-[112px] shrink-0 items-center justify-center"
      aria-label={`CGPA ${TARGET_CGPA} out of ${CGPA_SCALE}`}
    >
      <svg viewBox="0 0 112 112" className="h-full w-full overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#fde68a" />
          </linearGradient>
          <radialGradient id={`${gradId}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="55%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle
          cx="56"
          cy="56"
          r={ORBIT_RADIUS}
          fill="none"
          stroke="rgba(248, 250, 252, 0.14)"
          strokeWidth="1.5"
          strokeDasharray="3 4"
        />

        <circle
          ref={arcRef}
          cx="56"
          cy="56"
          r={ORBIT_RADIUS}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={ORBIT_CIRCUMFERENCE}
          strokeDashoffset={initDash}
          transform="rotate(-90 56 56)"
        />

        <g ref={planetRef} transform={`translate(${initPx}, ${initPy})`}>
          <circle
            cx="0"
            cy="0"
            r="10"
            fill={`url(#${gradId}-glow)`}
            opacity="0.7"
          />
          <circle
            cx="0"
            cy="0"
            r="4.5"
            fill="#fde68a"
            stroke="#f59e0b"
            strokeWidth="1"
          />
        </g>
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          ref={valueRef}
          className="text-xl font-semibold tabular-nums tracking-[-0.02em] text-[#fde68a] drop-shadow-[0_0_14px_rgba(245,158,11,0.55)]"
        >
          {initialFull ? TARGET_CGPA.toFixed(2) : '0.00'}
        </span>
        <span className="text-[9.5px] font-medium uppercase tracking-[0.2em] text-slate-400">
          / {CGPA_SCALE}
        </span>
      </div>
    </div>
  )
}

function MobileStageOrb({ planetType }) {
  if (planetType === 'moon') {
    return (
      <span className="relative flex h-6 w-6 items-center justify-center rounded-full border border-[#64748b]/50 bg-[#0d1424] shadow-[0_0_12px_rgba(100,116,139,0.35)]">
        <span className="h-1 w-1 -translate-x-1 -translate-y-0.5 rounded-full bg-slate-300/80" />
        <span className="h-0.5 w-0.5 translate-x-1 translate-y-1 rounded-full bg-slate-200/75" />
      </span>
    )
  }
  if (planetType === 'ringed') {
    return (
      <span className="relative flex h-6 w-6 items-center justify-center rounded-full border border-[#2dd4bf]/60 bg-[#0f172a] shadow-[0_0_16px_rgba(45,212,191,0.45)]">
        <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b] shadow-[0_0_8px_#f59e0b]" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-2 w-8 -rotate-12 rounded-full border border-[#7c3aed]/70"
        />
      </span>
    )
  }
  return (
    <span className="relative flex h-7 w-7 items-center justify-center rounded-full border border-[#fde68a]/70 bg-gradient-to-br from-[#fef3c7] via-[#f59e0b] to-[#ea580c] shadow-[0_0_20px_rgba(245,158,11,0.65)]" />
  )
}

export default function EducationOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const hoveredEducationIdx = usePortfolioStore(
    (state) => state.hoveredEducationIdx,
  )
  const setHoveredEducationIdx = usePortfolioStore(
    (state) => state.setHoveredEducationIdx,
  )
  const hoveredSatelliteIdx = usePortfolioStore(
    (state) => state.hoveredSatelliteIdx,
  )
  const focusedEducationStage = usePortfolioStore(
    (state) => state.focusedEducationStage,
  )
  const setFocusedEducationStage = usePortfolioStore(
    (state) => state.setFocusedEducationStage,
  )

  const [entered, setEntered] = useState(false)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const [mobileExpandedId, setMobileExpandedId] = useState('iit-jodhpur')

  const isMobileRef = useRef(isMobile)
  const wrapRef = useRef(null)
  const cardRefs = useRef([null, null, null])
  const leaderPathRefs = useRef([null, null, null])
  const leaderCardDotRefs = useRef([null, null, null])
  const leaderObjDotRefs = useRef([null, null, null])
  const launchTagRef = useRef(null)
  const hereTagRef = useRef(null)

  const cgpaAnimRef = useRef(0)
  const desktopArcRef = useRef(null)
  const desktopPlanetRef = useRef(null)
  const desktopValueRef = useRef(null)

  const isEducationActive =
    activeSection === 'education' && selectedPlanet === null

  useEffect(() => {
    isMobileRef.current = isMobile
  }, [isMobile])

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const syncViewport = () => setIsMobile(mq.matches)
    syncViewport()
    mq.addEventListener('change', syncViewport)
    return () => mq.removeEventListener('change', syncViewport)
  }, [])

  // Sync scroll fade, intro reveals, SVG leader lines, stage tags & CGPA counter at 60fps
  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()
    const anchorKeys = ['nebula', 'protostar', 'star']

    const syncHud = (now) => {
      const dt = Math.min((now - lastTs) / 1000, 0.1)
      lastTs = now

      if (isMobileRef.current) {
        rafId = requestAnimationFrame(syncHud)
        return
      }

      const dist = Math.abs(scrollProgressRef.current - 0.8)
      const fade =
        dist <= 0.06
          ? 1
          : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))

      if (wrapRef.current) {
        wrapRef.current.style.opacity = String(fade)
      }

      const cardOps = educationMissionRef.current.cardOpacity ?? [1, 1, 1]
      const anchors = educationScreenAnchorsRef.current

      for (let i = 0; i < 3; i++) {
        const cardEl = cardRefs.current[i]
        const op = cardOps[i] ?? 1
        if (cardEl) {
          cardEl.style.opacity = String(op)
          cardEl.style.transform = `translate3d(0, ${((1 - op) * 14).toFixed(1)}px, 0)`
        }

        const pathEl = leaderPathRefs.current[i]
        const cDotEl = leaderCardDotRefs.current[i]
        const oDotEl = leaderObjDotRefs.current[i]
        const anchor = anchors[anchorKeys[i]]

        if (cardEl && pathEl && anchor && anchor.visible && fade > 0.05 && op > 0.1) {
          const rect = cardEl.getBoundingClientRect()
          const x1 = rect.left + rect.width * 0.5
          const y1 = rect.top
          const x2 = anchor.x
          const y2 = anchor.y

          if (y1 > y2 + 12) {
            const midY = y1 + (y2 - y1) * 0.52
            pathEl.setAttribute(
              'd',
              `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
            )
            pathEl.style.opacity = String(op * fade)
            if (cDotEl) {
              cDotEl.setAttribute('cx', x1.toFixed(1))
              cDotEl.setAttribute('cy', y1.toFixed(1))
              cDotEl.style.opacity = String(op * fade)
            }
            if (oDotEl) {
              oDotEl.setAttribute('cx', x2.toFixed(1))
              oDotEl.setAttribute('cy', y2.toFixed(1))
              oDotEl.style.opacity = String(op * fade * 0.8)
            }
          } else {
            pathEl.style.opacity = '0'
            if (cDotEl) cDotEl.style.opacity = '0'
            if (oDotEl) oDotEl.style.opacity = '0'
          }
        } else {
          if (pathEl) pathEl.style.opacity = '0'
          if (cDotEl) cDotEl.style.opacity = '0'
          if (oDotEl) oDotEl.style.opacity = '0'
        }
      }

      if (launchTagRef.current) {
        const lt = anchors.launchTag
        const showLt = lt && lt.visible && fade > 0.1
        launchTagRef.current.style.opacity = showLt ? String(cardOps[0] * fade) : '0'
        if (lt) {
          launchTagRef.current.style.transform = `translate3d(${lt.x.toFixed(1)}px, ${lt.y.toFixed(1)}px, 0) translate(-50%, -100%)`
        }
      }

      if (hereTagRef.current) {
        const ht = anchors.hereTag
        const showHt = ht && ht.visible && fade > 0.1
        hereTagRef.current.style.opacity = showHt ? String(cardOps[2] * fade) : '0'
        if (ht) {
          hereTagRef.current.style.transform = `translate3d(${ht.x.toFixed(1)}px, ${ht.y.toFixed(1)}px, 0) translate(-50%, -100%)`
        }
      }

      const { docked, cgpaProgress, cgpa } = educationMissionRef.current
      const targetRatio = Math.max(0, Math.min(1, TARGET_CGPA / CGPA_SCALE))
      let liveRatio = 0
      let liveCgpa = 0

      if (docked) {
        if (cgpaProgress > 0 || cgpa > 0) {
          liveRatio = Math.max(0, Math.min(targetRatio, cgpaProgress))
          liveCgpa = Math.max(0, Math.min(TARGET_CGPA, cgpa))
        } else {
          if (cgpaAnimRef.current < 1) {
            cgpaAnimRef.current = Math.min(1, cgpaAnimRef.current + dt / 1.15)
          }
          const eased = 1 - Math.pow(1 - cgpaAnimRef.current, 3)
          liveRatio = targetRatio * eased
          liveCgpa = TARGET_CGPA * eased
        }
      } else {
        cgpaAnimRef.current = 0
      }

      if (desktopArcRef.current) {
        desktopArcRef.current.setAttribute(
          'stroke-dashoffset',
          String(ORBIT_CIRCUMFERENCE * (1 - liveRatio)),
        )
      }
      if (desktopPlanetRef.current) {
        const angle = -Math.PI / 2 + liveRatio * Math.PI * 2
        const px = 56 + Math.cos(angle) * ORBIT_RADIUS
        const py = 56 + Math.sin(angle) * ORBIT_RADIUS
        desktopPlanetRef.current.setAttribute(
          'transform',
          `translate(${px.toFixed(2)}, ${py.toFixed(2)})`,
        )
      }
      if (desktopValueRef.current) {
        desktopValueRef.current.textContent = liveCgpa.toFixed(2)
      }

      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showOverlay = entered && isEducationActive
  const cardPtr = showOverlay ? 'pointer-events-auto' : 'pointer-events-none'

  const handleCardEnter = (idx) => {
    if (!showOverlay) return
    if (hoveredEducationIdx !== idx) {
      setHoveredEducationIdx(idx)
      spaceAudio.playChime(620, 0.25)
    }
  }

  const handleCardLeave = (idx) => {
    if (hoveredEducationIdx === idx && focusedEducationStage !== idx) {
      setHoveredEducationIdx(null)
    }
  }

  const handleTimelineDotClick = (idx) => {
    if (!showOverlay) return
    educationMissionRef.current.introActive = false
    educationMissionRef.current.introInterrupted = true
    educationMissionRef.current.introStageIdx = null
    educationMissionRef.current.docked = true
    educationMissionRef.current.cardOpacity = [1, 1, 1]

    if (focusedEducationStage === idx) {
      setFocusedEducationStage(null)
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
    } else {
      setFocusedEducationStage(idx)
      spaceAudio.playStellarHum(idx)
    }
  }

  const handleOverviewReset = () => {
    educationMissionRef.current.introActive = false
    educationMissionRef.current.introInterrupted = true
    educationMissionRef.current.introStageIdx = null
    setFocusedEducationStage(null)
    educationFocusTargetRef.current.camOffset.set(0, 0, 0)
    educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
  }

  return (
    <div
      aria-hidden={!isEducationActive}
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showOverlay ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {isMobile ? (
        isEducationActive && (
          <div
            key="education-mobile"
            onTouchStart={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            style={{ touchAction: 'pan-y' }}
            className="pointer-events-auto h-full w-full overflow-x-hidden overflow-y-auto px-5 pt-28 pb-10"
          >
            <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8]">
              05 / EDUCATION
            </p>
            <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[#f8fafc]">
              Stellar Nursery Trajectory
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Tap any stage to inspect milestones
            </p>

            {/* Mobile vertical stack: Dark Nebula -> Protostar -> Blazing Star with vertical glowing blue-to-gold gas stream */}
            <div className="relative mt-6 pl-9">
              {/* Soft outer vertical gas glow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-3 bottom-3 left-[10px] w-2.5 rounded-full bg-gradient-to-b from-[#64748b]/45 via-[#2dd4bf]/50 via-[#7c3aed]/45 to-[#f59e0b]/60 blur-[5px]"
              />
              {/* Crisp core vertical blue-to-gold gas stream */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-3 bottom-3 left-[13.5px] w-[2.5px] rounded-full bg-gradient-to-b from-[#64748b] via-[#2dd4bf] via-[#7c3aed] to-[#f59e0b]"
              />

              <div className="space-y-4">
                {portfolioData.education.map((edu, idx) => {
                  const isOpen = mobileExpandedId === edu.id
                  const bullets = edu.highlights ?? edu.details ?? []
                  const isStar = edu.planetType === 'star'
                  const isProtostar = edu.planetType === 'ringed'

                  const borderTone = isStar
                    ? 'border-[#f59e0b]/55'
                    : isProtostar
                      ? 'border-[#2dd4bf]/50'
                      : 'border-[#64748b]/50'

                  const tagLabel =
                    idx === 0
                      ? 'LAUNCH · DARK NEBULA'
                      : idx === 1
                        ? 'PROTOSTAR'
                        : 'YOU ARE HERE · BLAZING STAR'

                  return (
                    <div key={edu.id} className="relative">
                      {/* Stage 3D-inspired orb marker riding on the vertical gas stream */}
                      <span
                        aria-hidden="true"
                        className="absolute top-4 -left-[35px] flex items-center justify-center"
                      >
                        <MobileStageOrb planetType={edu.planetType} />
                      </span>

                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          spaceAudio.playStellarHum(idx)
                          setMobileExpandedId(isOpen ? null : edu.id)
                        }}
                        className={`w-full rounded-2xl border ${borderTone} bg-[#060a16]/75 p-4 text-left backdrop-blur-md transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[9px] font-semibold uppercase tracking-[0.22em]"
                            style={{
                              color: isStar
                                ? '#fde68a'
                                : isProtostar
                                  ? '#2dd4bf'
                                  : '#94a3b8',
                            }}
                          >
                            {tagLabel}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                              isStar
                                ? 'border-[#f59e0b]/45 bg-[#f59e0b]/15 text-[#fde68a]'
                                : isProtostar
                                  ? 'border-[#2dd4bf]/45 bg-[#2dd4bf]/15 text-[#99f6e4]'
                                  : 'border-[#60a5fa]/40 bg-[#3b82f6]/15 text-[#bfdbfe]'
                            }`}
                          >
                            {edu.cgpa
                              ? `${edu.cgpa.toFixed(2)} / ${edu.cgpaScale}`
                              : edu.result}
                          </span>
                        </div>

                        <p className="mt-1 text-[9.5px] font-medium uppercase tracking-[0.22em] text-slate-400">
                          {edu.years}
                        </p>
                        <h3 className="mt-1 text-base font-semibold tracking-[-0.015em] text-[#f8fafc]">
                          {edu.institution}
                        </h3>
                        <p className="mt-0.5 text-[11px] font-medium text-[#bae6fd]/85">
                          {edu.subtitle}
                        </p>

                        {isOpen && (
                          <div className="mt-3 space-y-2.5 border-t border-slate-200/10 pt-2.5">
                            <p className="text-[11.5px] leading-relaxed text-slate-300/90">
                              {edu.summary}
                            </p>
                            {isStar && (
                              <div className="flex justify-center py-1">
                                <OrbitalCgpaGauge
                                  gradId="mobileCgpaGrad"
                                  initialFull
                                />
                              </div>
                            )}
                            {bullets.length > 0 && (
                              <ul className="space-y-1 text-[11px] text-slate-300/85">
                                {bullets.map((line) => (
                                  <li key={line} className="flex gap-1.5">
                                    <span style={{ color: edu.color }}>·</span>
                                    <span>{line}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )
      ) : (
        <div key="education-desktop" ref={wrapRef} className="relative h-full w-full">
          {/* Faint SVG Connecting Leader Lines of Light (each card -> its 3D object) */}
          <svg
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 h-full w-full overflow-visible"
          >
            <defs>
              <linearGradient id="leaderGrad0" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#64748b" stopOpacity="0.06" />
              </linearGradient>
              <linearGradient id="leaderGrad1" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.08" />
              </linearGradient>
              <linearGradient id="leaderGrad2" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#fde68a" stopOpacity="0.1" />
              </linearGradient>
            </defs>

            {[
              { stroke: 'url(#leaderGrad0)', dot: '#94a3b8' },
              { stroke: 'url(#leaderGrad1)', dot: '#2dd4bf' },
              { stroke: 'url(#leaderGrad2)', dot: '#f59e0b' },
            ].map((cfg, idx) => (
              <g key={`leader-${idx}`}>
                <path
                  ref={(el) => {
                    leaderPathRefs.current[idx] = el
                  }}
                  fill="none"
                  stroke={cfg.stroke}
                  strokeWidth="1.15"
                  strokeDasharray="3 3"
                  style={{ opacity: 0 }}
                />
                <circle
                  ref={(el) => {
                    leaderCardDotRefs.current[idx] = el
                  }}
                  r="2.5"
                  fill={cfg.dot}
                  style={{ opacity: 0 }}
                />
                <circle
                  ref={(el) => {
                    leaderObjDotRefs.current[idx] = el
                  }}
                  r="2"
                  fill={cfg.dot}
                  style={{ opacity: 0 }}
                />
              </g>
            ))}
          </svg>

          {/* Top-left eyebrow */}
          <div className="fixed top-20 left-6 sm:top-24 sm:left-9">
            <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
              05 / EDUCATION
            </p>
            <p className="mt-1 text-xs font-normal tracking-[0.12em] text-slate-300/80">
              Hover a milestone card or celestial body to inspect
            </p>
          </div>

          {/* Crisp Stage Tags Anchored Above Dark Nebula (LAUNCH) & Blazing Star (YOU ARE HERE) */}
          <div
            ref={launchTagRef}
            style={{ opacity: 0 }}
            className="pointer-events-none fixed top-0 left-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#64748b]/40 bg-[#060a16]/75 px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.26em] text-slate-200 backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#94a3b8]" />
            LAUNCH
          </div>

          <div
            ref={hereTagRef}
            style={{ opacity: 0 }}
            className="pointer-events-none fixed top-0 left-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#f59e0b]/50 bg-[#060a16]/82 px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.24em] text-[#fde68a] shadow-[0_0_16px_rgba(245,158,11,0.3)] backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f59e0b]" />
            YOU ARE HERE
          </div>

          {/* 3 Frosted Glass Cards cleanly positioned below the 3 objects */}
          <div className="pointer-events-none fixed inset-x-0 bottom-16 mx-auto grid max-w-7xl grid-cols-[1fr_1fr_1.48fr] items-end gap-5 px-6 sm:bottom-18 sm:px-9 lg:gap-7">
            {/* Dark Nebula Card (Left) */}
            {SCHOOL && (
              <article
                ref={(el) => {
                  cardRefs.current[0] = el
                }}
                tabIndex={showOverlay ? 0 : -1}
                onMouseEnter={() => handleCardEnter(0)}
                onMouseLeave={() => handleCardLeave(0)}
                onFocus={() => handleCardEnter(0)}
                onBlur={() => handleCardLeave(0)}
                className={`${cardPtr} rounded-2xl border bg-[#060a16]/70 p-4 backdrop-blur-md transition-all duration-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#94a3b8] ${
                  hoveredEducationIdx === 0
                    ? 'border-[#94a3b8]/75 bg-[#081022]/85 shadow-[0_14px_40px_rgba(3,5,12,0.9)]'
                    : 'border-[#64748b]/45 shadow-[0_12px_32px_rgba(3,5,12,0.8)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9.5px] font-medium uppercase tracking-[0.26em] text-[#94a3b8]">
                    {SCHOOL.years}
                  </span>
                  <span className="rounded-full border border-[#60a5fa]/40 bg-[#3b82f6]/15 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#bfdbfe]">
                    {SCHOOL.result}
                  </span>
                </div>

                <h3 className="mt-2 text-base font-semibold leading-snug tracking-[-0.015em] text-[#f8fafc] lg:text-lg">
                  {SCHOOL.institution}
                </h3>
                <p className="mt-0.5 text-[11px] font-medium text-slate-300/85">
                  {SCHOOL.subtitle}
                </p>
                <p className="mt-2 text-[11.5px] leading-relaxed text-slate-300/80">
                  {SCHOOL.summary}
                </p>

                <div
                  className={`grid transition-all duration-300 ease-out ${
                    hoveredEducationIdx === 0
                      ? 'mt-2.5 grid-rows-[1fr] opacity-100'
                      : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <ul className="overflow-hidden space-y-1 border-t border-slate-200/10 pt-2 text-[11px] text-slate-300/90">
                    {(SCHOOL.details ?? []).map((item) => (
                      <li key={item} className="flex gap-1.5">
                        <span aria-hidden="true" className="text-[#94a3b8]">
                          ·
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            )}

            {/* Protostar Card (Center) */}
            {COLLEGE && (
              <article
                ref={(el) => {
                  cardRefs.current[1] = el
                }}
                tabIndex={showOverlay ? 0 : -1}
                onMouseEnter={() => handleCardEnter(1)}
                onMouseLeave={() => handleCardLeave(1)}
                onFocus={() => handleCardEnter(1)}
                onBlur={() => handleCardLeave(1)}
                className={`${cardPtr} mb-3 rounded-2xl border bg-[#060a16]/70 p-4 backdrop-blur-md transition-all duration-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#2dd4bf] ${
                  hoveredEducationIdx === 1
                    ? 'border-[#2dd4bf]/80 bg-[#081022]/85 shadow-[0_14px_40px_rgba(3,5,12,0.9)]'
                    : 'border-[#2dd4bf]/45 shadow-[0_12px_32px_rgba(3,5,12,0.8)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9.5px] font-medium uppercase tracking-[0.26em] text-[#2dd4bf]">
                    {COLLEGE.years}
                  </span>
                  <span className="rounded-full border border-[#2dd4bf]/45 bg-[#2dd4bf]/15 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#99f6e4] shadow-[0_0_14px_rgba(45,212,191,0.22)]">
                    {COLLEGE.result}
                  </span>
                </div>

                <h3 className="mt-2 text-base font-semibold leading-snug tracking-[-0.015em] text-[#f8fafc] lg:text-lg">
                  {COLLEGE.institution}
                </h3>
                <p className="mt-0.5 text-[11px] font-medium text-[#99f6e4]/85">
                  {COLLEGE.subtitle}
                </p>
                <p className="mt-2 text-[11.5px] leading-relaxed text-slate-300/80">
                  {COLLEGE.summary}
                </p>

                <div
                  className={`grid transition-all duration-300 ease-out ${
                    hoveredEducationIdx === 1
                      ? 'mt-2.5 grid-rows-[1fr] opacity-100'
                      : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <ul className="overflow-hidden space-y-1 border-t border-slate-200/10 pt-2 text-[11px] text-slate-300/90">
                    {(COLLEGE.details ?? []).map((item) => (
                      <li key={item} className="flex gap-1.5">
                        <span aria-hidden="true" className="text-[#2dd4bf]">
                          ·
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            )}

            {/* Blazing Star Hero Card (Right) */}
            {IITJ && (
              <article
                ref={(el) => {
                  cardRefs.current[2] = el
                }}
                tabIndex={showOverlay ? 0 : -1}
                onMouseEnter={() => handleCardEnter(2)}
                onMouseLeave={() => handleCardLeave(2)}
                onFocus={() => handleCardEnter(2)}
                onBlur={() => handleCardLeave(2)}
                className={`${cardPtr} rounded-2xl border bg-[#060a16]/72 p-5 backdrop-blur-md transition-all duration-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f59e0b] ${
                  hoveredEducationIdx === 2
                    ? 'border-[#f59e0b]/80 bg-[#080d1e]/90 shadow-[0_18px_50px_rgba(245,158,11,0.18)]'
                    : 'border-[#f59e0b]/45 shadow-[0_14px_40px_rgba(3,5,12,0.88)]'
                }`}
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <span className="text-[9.5px] font-semibold uppercase tracking-[0.26em] text-[#fde68a]">
                      {IITJ.years}
                    </span>

                    <h3 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em] text-[#f8fafc] lg:text-[28px]">
                      {IITJ.institution}
                    </h3>

                    <p className="mt-0.5 text-xs font-medium text-[#fcd34d]/90">
                      {IITJ.subtitle}
                    </p>

                    <ul className="mt-3 space-y-1.5 text-[11px] leading-snug text-slate-300/90">
                      {(IITJ.highlights ?? []).map((item, hIdx) => {
                        const isBulletHighlighted = hoveredSatelliteIdx === hIdx
                        return (
                          <li
                            key={item}
                            className={`flex gap-1.5 rounded-md px-1.5 py-0.5 transition-all duration-200 ${
                              isBulletHighlighted
                                ? 'bg-[#f59e0b]/18 text-[#fef3c7] ring-1 ring-[#f59e0b]/55 shadow-[0_0_16px_rgba(245,158,11,0.25)]'
                                : ''
                            }`}
                          >
                            <span aria-hidden="true" className="text-[#f59e0b]">
                              ·
                            </span>
                            <span>{item}</span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>

                  {/* Glowing 8.85 / 10 CGPA Counter & Orbital Gauge Synced with 3D Ring */}
                  <div className="flex flex-col items-center gap-1">
                    <OrbitalCgpaGauge
                      arcRef={desktopArcRef}
                      planetRef={desktopPlanetRef}
                      valueRef={desktopValueRef}
                      gradId="desktopCgpaGrad"
                    />
                    <span className="text-[9px] font-medium uppercase tracking-[0.22em] text-slate-400">
                      CGPA
                    </span>
                  </div>
                </div>
              </article>
            )}
          </div>

          {/* Minimal Always-Visible Bottom 3-Dot Timeline Strip + Overview Reset */}
          <div
            role="toolbar"
            aria-label="Stellar nursery stages"
            className={`${cardPtr} fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-200/12 bg-[#060a16]/80 px-3.5 py-1.5 backdrop-blur-md`}
          >
            {TIMELINE_DOTS.map((dot, idx) => {
              const isActive =
                focusedEducationStage === dot.idx ||
                (focusedEducationStage === null &&
                  hoveredEducationIdx === dot.idx)
              return (
                <div key={dot.idx} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleTimelineDotClick(dot.idx)}
                    aria-pressed={focusedEducationStage === dot.idx}
                    className={`group flex cursor-pointer items-center gap-2 rounded-full px-2 py-0.5 text-[10.5px] font-medium tracking-[0.14em] transition-colors ${
                      isActive
                        ? 'text-[#f8fafc]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full transition-transform duration-200 ${
                        isActive
                          ? 'scale-125'
                          : 'scale-100 opacity-70 group-hover:opacity-100'
                      }`}
                      style={{
                        backgroundColor: dot.accent,
                        boxShadow: isActive ? `0 0 10px ${dot.accent}` : 'none',
                      }}
                    />
                    <span>{dot.label}</span>
                  </button>
                  {idx < TIMELINE_DOTS.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="h-px w-4 bg-slate-500/35"
                    />
                  )}
                </div>
              )
            })}

            {focusedEducationStage !== null && (
              <>
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-3.5 w-px bg-slate-500/30"
                />
                <button
                  type="button"
                  onClick={handleOverviewReset}
                  className="cursor-pointer rounded-full border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.16em] text-[#bae6fd] transition-colors hover:bg-[#38bdf8]/22"
                >
                  Overview
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
