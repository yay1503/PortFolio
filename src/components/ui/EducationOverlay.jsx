import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  educationFocusTargetRef,
  educationMissionRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const SCHOOL = portfolioData.education[0]
const COLLEGE = portfolioData.education[1]
const IITJ = portfolioData.education[2]
const TIMELINE_DOTS = [
  { idx: 0, label: 'School', accent: '#94a3b8' },
  { idx: 1, label: 'Higher Secondary', accent: '#2dd4bf' },
  { idx: 2, label: 'IIT Jodhpur', accent: '#f59e0b' },
]
const TARGET_CGPA = IITJ?.cgpa ?? 8.85
const CGPA_SCALE = IITJ?.cgpaScale ?? 10
const ORBIT_RADIUS = 44
const ORBIT_CIRCUMFERENCE = 2 * Math.PI * ORBIT_RADIUS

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

        {/* Faint orbital track */}
        <circle
          cx="56"
          cy="56"
          r={ORBIT_RADIUS}
          fill="none"
          stroke="rgba(248, 250, 252, 0.14)"
          strokeWidth="1.5"
          strokeDasharray="3 4"
        />

        {/* Golden progress arc swept as planet travels to 88.5% */}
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

        {/* Orbiting glowing golden planet */}
        <g ref={planetRef} transform={`translate(${initPx}, ${initPy})`}>
          <circle cx="0" cy="0" r="10" fill={`url(#${gradId}-glow)`} opacity="0.65" />
          <circle cx="0" cy="0" r="4.5" fill="#fde68a" stroke="#f59e0b" strokeWidth="1" />
        </g>
      </svg>

      {/* Center CGPA readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          ref={valueRef}
          className="text-xl font-semibold tabular-nums tracking-[-0.02em] text-[#fde68a] drop-shadow-[0_0_12px_rgba(245,158,11,0.45)]"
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

  const wrapRef = useRef(null)
  const cardRefs = useRef([null, null, null])
  const cgpaAnimRef = useRef(0)
  const desktopArcRef = useRef(null)
  const desktopPlanetRef = useRef(null)
  const desktopValueRef = useRef(null)

  const isEducationActive =
    activeSection === 'education' && selectedPlanet === null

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

  // Sync scroll proximity opacity + orbital CGPA gauge count-up at 60fps once docked
  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()

    const syncHud = (now) => {
      const dt = Math.min((now - lastTs) / 1000, 0.1)
      lastTs = now

      const dist = Math.abs(scrollProgressRef.current - 0.8)
      const fade =
        dist <= 0.06
          ? 1
          : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))

      if (wrapRef.current) {
        wrapRef.current.style.opacity = String(fade)
      }

      const cardOps = educationMissionRef.current.cardOpacity ?? [1, 1, 1]
      for (let i = 0; i < 3; i++) {
        const cardEl = cardRefs.current[i]
        if (cardEl) {
          const op = cardOps[i] ?? 1
          cardEl.style.opacity = String(op)
          cardEl.style.transform = `translate3d(0, ${((1 - op) * 14).toFixed(1)}px, 0)`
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
            onTouchStart={(e) => e.stopPropagation()}
            className="pointer-events-auto h-full w-full overflow-y-auto px-5 pt-28 pb-8"
          >
            <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8]">
              05 / EDUCATION
            </p>
            <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[#f8fafc]">
              Academic Trajectory
            </h2>

            {/* Mobile vertical glowing flight line from LAUNCH down to YOU ARE HERE */}
            <div className="relative mt-5 pl-6">
              <div
                aria-hidden="true"
                className="absolute top-2 bottom-2 left-[7px] w-[2px] rounded-full bg-gradient-to-b from-[#94a3b8] via-[#2dd4bf] via-[#7c3aed] to-[#f59e0b]"
              />

              <div className="space-y-4">
                {portfolioData.education.map((edu, idx) => {
                  const isOpen = mobileExpandedId === edu.id
                  const bullets = edu.highlights ?? edu.details ?? []
                  const isStar = edu.planetType === 'star'

                  return (
                    <div key={edu.id} className="relative">
                      <span
                        aria-hidden="true"
                        className="absolute top-4 -left-[22px] h-3 w-3 rounded-full border border-[#03050c]"
                        style={{
                          backgroundColor: edu.color,
                          boxShadow: `0 0 10px ${edu.color}`,
                        }}
                      />

                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          spaceAudio.playChime(620, 0.22)
                          setMobileExpandedId(isOpen ? null : edu.id)
                        }}
                        className={`w-full rounded-xl border bg-[#03050c]/82 p-4 text-left backdrop-blur-md transition-colors ${
                          isStar
                            ? 'border-[#f59e0b]/45'
                            : 'border-slate-200/12'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[9.5px] font-semibold uppercase tracking-[0.22em]"
                            style={{ color: edu.accentColor || edu.color }}
                          >
                            {idx === 0
                              ? 'LAUNCH'
                              : idx === 2
                                ? 'YOU ARE HERE'
                                : edu.stage}
                            {' · '}
                            {edu.years}
                          </span>
                          <span className="rounded-full border border-slate-200/15 bg-slate-800/70 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[#f8fafc]">
                            {edu.cgpa
                              ? `${edu.cgpa.toFixed(2)} / ${edu.cgpaScale}`
                              : edu.result}
                          </span>
                        </div>

                        <h3 className="mt-1.5 text-sm font-semibold text-[#f8fafc]">
                          {edu.institution}
                        </h3>
                        <p className="mt-0.5 text-[11px] font-medium text-[#bae6fd]/85">
                          {edu.subtitle}
                        </p>

                        {isOpen && (
                          <div className="mt-2.5 space-y-2 border-t border-slate-800/80 pt-2.5">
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
        <div ref={wrapRef} className="relative h-full w-full">
          {/* Top-left minimal section eyebrow */}
          <div className="fixed top-20 left-6 sm:top-24 sm:left-9">
            <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
              05 / EDUCATION
            </p>
            <p className="mt-1 text-xs font-normal tracking-[0.12em] text-slate-300/80">
              Hover a milestone card or world to inspect
            </p>
          </div>

          {/* 3 Floating Glass Cards positioned cleanly beneath each trajectory stop */}
          <div className="pointer-events-none fixed inset-x-0 bottom-16 mx-auto grid max-w-7xl grid-cols-[1fr_1fr_1.45fr] items-end gap-5 px-6 sm:bottom-20 sm:px-9 lg:gap-7">
            {/* Stop 1: School */}
            {SCHOOL && (
              <article
                ref={(el) => {
                  cardRefs.current[0] = el
                }}
                onMouseEnter={() => handleCardEnter(0)}
                onMouseLeave={() => handleCardLeave(0)}
                className={`${cardPtr} rounded-2xl border bg-[#03050c]/78 p-4 backdrop-blur-md transition-all duration-300 ${
                  hoveredEducationIdx === 0
                    ? 'border-[#94a3b8]/60 bg-[#050a18]/90 shadow-[0_14px_40px_rgba(3,5,12,0.9)]'
                    : 'border-slate-200/12'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9.5px] font-medium uppercase tracking-[0.26em] text-[#94a3b8]">
                    {SCHOOL.years}
                  </span>
                  <span className="rounded-full border border-[#94a3b8]/35 bg-[#94a3b8]/12 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-slate-100">
                    {SCHOOL.result}
                  </span>
                </div>

                <h3 className="mt-2 text-base font-semibold leading-snug tracking-[-0.01em] text-[#f8fafc] lg:text-lg">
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

            {/* Stop 2: Junior College */}
            {COLLEGE && (
              <article
                ref={(el) => {
                  cardRefs.current[1] = el
                }}
                onMouseEnter={() => handleCardEnter(1)}
                onMouseLeave={() => handleCardLeave(1)}
                className={`${cardPtr} mb-3 rounded-2xl border bg-[#03050c]/78 p-4 backdrop-blur-md transition-all duration-300 ${
                  hoveredEducationIdx === 1
                    ? 'border-[#2dd4bf]/60 bg-[#050a18]/90 shadow-[0_14px_40px_rgba(3,5,12,0.9)]'
                    : 'border-slate-200/12'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9.5px] font-medium uppercase tracking-[0.26em] text-[#2dd4bf]">
                    {COLLEGE.years}
                  </span>
                  <span className="rounded-full border border-[#2dd4bf]/40 bg-[#2dd4bf]/12 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#a7f3d0]">
                    {COLLEGE.result}
                  </span>
                </div>

                <h3 className="mt-2 text-base font-semibold leading-snug tracking-[-0.01em] text-[#f8fafc] lg:text-lg">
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

            {/* Stop 3: IIT Jodhpur Larger Hero Card + Orbital CGPA Gauge */}
            {IITJ && (
              <article
                ref={(el) => {
                  cardRefs.current[2] = el
                }}
                onMouseEnter={() => handleCardEnter(2)}
                onMouseLeave={() => handleCardLeave(2)}
                className={`${cardPtr} rounded-2xl border bg-[#040814]/86 p-5 backdrop-blur-md transition-all duration-300 ${
                  hoveredEducationIdx === 2
                    ? 'border-[#f59e0b]/70 bg-[#060b1a]/94 shadow-[0_18px_50px_rgba(245,158,11,0.16)]'
                    : 'border-[#f59e0b]/35 shadow-[0_14px_40px_rgba(3,5,12,0.88)]'
                }`}
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <span className="text-[9.5px] font-semibold uppercase tracking-[0.26em] text-[#fde68a]">
                      {IITJ.years}
                    </span>

                    <h3 className="mt-1.5 text-xl font-semibold tracking-[-0.02em] text-[#f8fafc] lg:text-2xl">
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

                  {/* Circular Orbital CGPA Gauge */}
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
            className={`${cardPtr} fixed bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-200/12 bg-[#03050c]/82 px-3.5 py-1.5 backdrop-blur-md`}
          >
            {TIMELINE_DOTS.map((dot, idx) => {
              const isActive =
                focusedEducationStage === dot.idx ||
                (focusedEducationStage === null && hoveredEducationIdx === dot.idx)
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
                        isActive ? 'scale-125' : 'scale-100 opacity-70 group-hover:opacity-100'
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
