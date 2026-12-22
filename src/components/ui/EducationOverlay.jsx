import { useEffect, useMemo, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  educationMissionRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const STAGE_IDS = ['school', 'junior-college', 'iit-jodhpur']

const CHAMPAGNE = '#E6C280'
const STARLIGHT = '#FFF4D6'

const STAGE_TAGS = {
  'iit-jodhpur': 'ACTIVE ORBIT',
  'junior-college': 'STAGE 02',
  school: 'LAUNCH',
}

function parseScoreTelemetry(edu) {
  if (typeof edu.cgpa === 'number') {
    const scale = edu.cgpaScale ?? 10
    const pct = Math.max(0, Math.min(100, (edu.cgpa / scale) * 100))
    return {
      label: 'CGPA',
      value: `${edu.cgpa.toFixed(2)} / ${scale}`,
      shortValue: `${edu.cgpa.toFixed(2)}/${scale}`,
      pct,
    }
  }
  const numeric = parseFloat(String(edu.result ?? '0').replace(/[^0-9.]/g, ''))
  const pct = Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 0
  return {
    label: 'AGGREGATE',
    value: edu.result ?? '—',
    shortValue: edu.result ?? '—',
    pct,
  }
}

function LinearTelemetryBar({ label, value, pct, animated }) {
  const ticks = [0, 20, 40, 60, 80, 100]
  return (
    <div className="mt-5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-mono text-[10px] uppercase tracking-[0.26em] text-[#94A3B8]">
          {label}
        </span>
        <span className="font-mono text-2xl font-medium tabular-nums tracking-[-0.02em] text-[#FFF4D6] sm:text-[26px]">
          {value}
        </span>
      </div>

      {/* Sleek 2px champagne-gold telemetry bar + crisp #FFF4D6 leading tip + hairline ticks */}
      <div className="relative mt-2.5 h-[2px] w-full bg-white/10">
        <div
          className="relative h-full transition-all duration-700 ease-out"
          style={{
            width: animated ? `${pct}%` : '0%',
            backgroundColor: CHAMPAGNE,
            boxShadow: '0 0 10px rgba(230, 194, 128, 0.55)',
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-0 h-[6px] w-[3px] -translate-y-1/2 rounded-[1px]"
            style={{
              backgroundColor: STARLIGHT,
              boxShadow: '0 0 8px rgba(255, 244, 214, 0.9)',
            }}
          />
        </div>
        {ticks.map((t) => (
          <span
            key={t}
            aria-hidden="true"
            className="pointer-events-none absolute top-[-3px] h-[8px] w-px bg-white/16"
            style={{ left: `${t}%` }}
          />
        ))}
      </div>
    </div>
  )
}

export default function EducationOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const focusedEducationStage = usePortfolioStore((state) => state.focusedEducationStage)
  const setFocusedEducationStage = usePortfolioStore((state) => state.setFocusedEducationStage)
  const hoveredStage = usePortfolioStore((state) => state.hoveredStage)
  const setHoveredStage = usePortfolioStore((state) => state.setHoveredStage)

  const [entered, setEntered] = useState(false)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const wrapRef = useRef(null)

  const isEducationActive = activeSection === 'education' && selectedPlanet === null

  // Most recent first: IIT Jodhpur -> Deep Global School -> Anand Ashram
  const orderedStages = useMemo(() => [...portfolioData.education].reverse(), [])

  // Default expanded stage: IIT Jodhpur
  const activeEducationId =
    focusedEducationStage !== null && STAGE_IDS[focusedEducationStage]
      ? STAGE_IDS[focusedEducationStage]
      : 'iit-jodhpur'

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

  // Smooth scroll-based opacity fade on desktop (zero React re-renders)
  useEffect(() => {
    if (isMobile) return undefined
    let rafId = 0
    const sync = () => {
      if (wrapRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.8)
        const fade = dist <= 0.06 ? 1 : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))
        wrapRef.current.style.opacity = String(fade)
      }
      rafId = requestAnimationFrame(sync)
    }
    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isMobile])

  const showOverlay = entered && isEducationActive
  const rowPtr = showOverlay ? 'pointer-events-auto' : 'pointer-events-none'

  const handleSelect = (edu) => {
    const idx = STAGE_IDS.indexOf(edu.id)
    if (idx < 0) return
    educationMissionRef.current.docked = true
    educationMissionRef.current.cardOpacity = [1, 1, 1]
    setFocusedEducationStage(idx)
    spaceAudio.playStellarHum(idx)
  }

  const handleHoverEnter = (edu) => {
    if (!showOverlay) return
    setHoveredStage(edu.id)
  }

  const handleHoverLeave = (edu) => {
    if (usePortfolioStore.getState().hoveredStage === edu.id) {
      setHoveredStage(null)
    }
  }

  const renderFlightLog = (mobileMode) => (
    <div className={mobileMode ? 'relative w-full' : 'relative w-full max-w-[600px]'}>
      {/* Invisible borderless radial contrast scrim keeping bright background stars off typography */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-28 -inset-y-24 -z-10"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(2, 3, 10, 0.62) 0%, rgba(2, 3, 10, 0.28) 55%, transparent 80%)',
        }}
      />

      {/* Single vertical 1px hairline timeline spine */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-2 bottom-2 left-[5px] w-px bg-white/10"
      />

      <div className="divide-y divide-white/10">
        {orderedStages.map((edu) => {
          const isExpanded = activeEducationId === edu.id
          const isHovered = hoveredStage === edu.id
          const tag = STAGE_TAGS[edu.id] ?? edu.stage
          const score = parseScoreTelemetry(edu)
          const bullets = edu.highlights ?? edu.details ?? []

          return (
            <section
              key={edu.id}
              data-testid={`edu-stage-${edu.id}`}
              aria-expanded={isExpanded}
              onMouseEnter={mobileMode ? undefined : () => handleHoverEnter(edu)}
              onMouseLeave={mobileMode ? undefined : () => handleHoverLeave(edu)}
              className="relative pl-8 transition-colors duration-300"
            >
              {/* Unified champagne-gold active spine dot; muted silver brightening on hover */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-[1px] h-[9px] w-[9px] rounded-full transition-all duration-300"
                style={{
                  top: isExpanded ? '26px' : '22px',
                  backgroundColor: isExpanded
                    ? CHAMPAGNE
                    : isHovered
                      ? 'rgba(230, 194, 128, 0.72)'
                      : 'rgba(148, 163, 184, 0.42)',
                  boxShadow: isExpanded
                    ? '0 0 10px rgba(230, 194, 128, 0.7)'
                    : isHovered
                      ? '0 0 8px rgba(230, 194, 128, 0.35)'
                      : 'none',
                  transform: isExpanded ? 'scale(1.1)' : isHovered ? 'scale(1.0)' : 'scale(0.84)',
                }}
              />

              {isExpanded ? (
                /* Expanded Borderless Mission Dossier */
                <div className="py-5 sm:py-6">
                  <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-[#E6C280]">
                    {edu.years}
                    <span className="mx-2 text-white/25">·</span>
                    {tag}
                  </p>

                  <h3 className="mt-2.5 text-[26px] font-semibold leading-tight tracking-[-0.025em] text-[#F8FAFC] sm:text-[32px]">
                    {edu.institution}
                  </h3>

                  <p className="mt-1 text-[13.5px] font-medium tracking-[0.01em] text-[#CBD5E1]">
                    {edu.subtitle}
                  </p>

                  <LinearTelemetryBar
                    label={score.label}
                    value={score.value}
                    pct={score.pct}
                    animated={showOverlay}
                  />

                  <p className="mt-5 max-w-[54ch] text-[13.5px] leading-relaxed text-[#CBD5E1]/90">
                    {edu.summary}
                  </p>

                  {bullets.length > 0 && (
                    <ul className="mt-4 space-y-2 text-[12.5px] leading-relaxed text-[#CBD5E1]/85">
                      {bullets.map((line) => (
                        <li key={line} className="flex items-start gap-2.5">
                          <span
                            aria-hidden="true"
                            className="mt-[1px] shrink-0 font-mono text-xs text-[#E6C280]"
                          >
                            —
                          </span>
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                /* Collapsed Single-Line Editorial Row */
                <button
                  type="button"
                  data-testid={`edu-toggle-${edu.id}`}
                  onClick={() => handleSelect(edu)}
                  className={`${rowPtr} group flex w-full cursor-pointer items-center justify-between gap-3 py-4 text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280]`}
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 sm:flex-nowrap">
                    <span className="shrink-0 font-mono text-[10px] tracking-[0.12em] text-[#94A3B8] transition-colors group-hover:text-[#CBD5E1]">
                      {edu.years}
                    </span>
                    <span aria-hidden="true" className="hidden text-white/18 sm:inline">
                      ·
                    </span>
                    <span className="truncate text-[14.5px] font-medium text-[#CBD5E1] transition-colors group-hover:text-[#F8FAFC]">
                      {edu.institution}
                    </span>
                    {!mobileMode && (
                      <>
                        <span aria-hidden="true" className="hidden text-white/18 md:inline">
                          ·
                        </span>
                        <span className="hidden truncate text-[12px] text-[#94A3B8] transition-colors group-hover:text-[#CBD5E1] md:inline">
                          {edu.subtitle}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="font-mono text-[12px] tabular-nums text-[#94A3B8] transition-colors group-hover:text-[#E6C280]">
                      {score.shortValue}
                    </span>
                    <span
                      aria-hidden="true"
                      className="font-mono text-sm text-[#94A3B8] transition-all duration-200 group-hover:rotate-90 group-hover:text-[#FFF4D6]"
                    >
                      +
                    </span>
                  </div>
                </button>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )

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
            className="pointer-events-auto h-full w-full overflow-x-hidden overflow-y-auto px-6 pt-32 pb-12"
          >
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.30em] text-[#E6C280]">
              05 / EDUCATION
            </p>
            <p className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.20em] text-[#94A3B8]">
              ACADEMIC TRAJECTORY // TAP STAGE TO INSPECT
            </p>

            <div className="mt-8">{renderFlightLog(true)}</div>
          </div>
        )
      ) : (
        <div key="education-desktop" ref={wrapRef} className="relative h-full w-full">
          {/* Top-left section marker & restrained monospace subtitle */}
          <div className="fixed top-20 left-6 sm:top-24 sm:left-9">
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.30em] text-[#E6C280] sm:text-[11px]">
              05 / EDUCATION
            </p>
            <p className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.22em] text-[#94A3B8]">
              ACADEMIC TRAJECTORY // SELECT STAGE TO INSPECT
            </p>
          </div>

          {/* Left ~45% remains 100% open (pointer-events-none) for EducationAstrolabe3D */}
          {/* Right ~52% hosts the vertically centered borderless Editorial Flight Log */}
          <div className="pointer-events-none fixed inset-y-0 right-8 flex w-[50vw] max-w-[600px] items-center lg:right-14 xl:right-20">
            {renderFlightLog(false)}
          </div>
        </div>
      )}
    </div>
  )
}
