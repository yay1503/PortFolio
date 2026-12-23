import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { STOP_BY_ID } from '../config/flightStops'
import { portfolioData } from '../data/portfolioData'
import { scrollProgressRef, usePortfolioStore } from '../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../utils/reducedMotion'
import { spaceAudio } from '../utils/spaceAudio'

const PROJECTS_STOP_T = STOP_BY_ID.projects.t
const SCRAMBLE_GLYPHS = '0123456789ABCDEF/'
const DECODE_DURATION_MS = 220

const WORLD_ACCENTS = {
  'gpt-from-scratch': '#F59E0B', // molten amber (lava)
  'sentiment-predictor': '#5CC8FF', // glacial ice-blue (ice)
  genesis: '#A78BFA', // stellar violet (ringed)
  backendbase: '#38BDF8', // deep cyan (ocean)
  cheiron: '#E6C280', // champagne gold (ringed)
  'my-notes': '#38BDF8', // deep cyan (ocean)
}

function getProjectAccent(project) {
  if (!project) return '#F59E0B'
  if (WORLD_ACCENTS[project.id]) return WORLD_ACCENTS[project.id]
  if (project.planetType === 'lava') return '#F59E0B'
  if (project.planetType === 'ice') return '#5CC8FF'
  if (project.planetType === 'ocean') return '#38BDF8'
  return '#E6C280'
}

function formatIndex(idx) {
  return String(idx + 1).padStart(2, '0')
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function useTelemetryDecode(targetText, triggerKey) {
  const [display, setDisplay] = useState(targetText)
  const mountedRef = useRef(false)

  useEffect(() => {
    if (!mountedRef.current || getPrefersReducedMotion()) {
      mountedRef.current = true
      setDisplay(targetText)
      return undefined
    }

    let rafId = 0
    const start = performance.now()
    const chars = targetText.split('')

    const step = (now) => {
      const t = Math.min(1, (now - start) / DECODE_DURATION_MS)
      if (t >= 1) {
        setDisplay(targetText)
        return
      }
      const settledCount = Math.floor(t * chars.length)
      let out = ''
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i]
        if (ch === ' ' || ch === '·' || ch === '/' || i < settledCount) {
          out += ch
        } else {
          const idx = Math.floor((now * 0.08 + i * 7.3) % SCRAMBLE_GLYPHS.length)
          out += SCRAMBLE_GLYPHS[idx]
        }
      }
      setDisplay(out)
      rafId = requestAnimationFrame(step)
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [targetText, triggerKey])

  return display
}

function ChevronIcon({ direction = 'left', className = 'h-5 w-5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
    >
      {direction === 'left' ? (
        <path d="M15 5L8 12L15 19" />
      ) : (
        <path d="M9 5L16 12L9 19" />
      )}
    </svg>
  )
}

function ArrowUpRightIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.45}
      strokeLinecap="square"
      aria-hidden="true"
      className={className}
    >
      <path d="M4.5 11.5L11.5 4.5" />
      <path d="M5.75 4.5H11.5V10.25" />
    </svg>
  )
}

export default function ProjectsHorizonHUD() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const activeProjectId = usePortfolioStore((state) => state.activeProjectId)
  const setActiveProjectId = usePortfolioStore((state) => state.setActiveProjectId)
  const pendingPlanetId = usePortfolioStore((state) => state.pendingPlanetId)
  const setPendingPlanetId = usePortfolioStore((state) => state.setPendingPlanetId)

  const [entered, setEntered] = useState(false)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const [indicator, setIndicator] = useState({ x: 0, width: 0, ready: false })
  const [hoveredBtn, setHoveredBtn] = useState(null)
  const wrapRef = useRef(null)
  const railTrackRef = useRef(null)
  const railItemRefs = useRef([])

  const projects = portfolioData.projects
  const isProjectsActive = activeSection === 'projects' && selectedPlanet === null

  const activeIndex = useMemo(() => {
    const idx = projects.findIndex((p) => p.id === activeProjectId)
    return idx >= 0 ? idx : 0
  }, [projects, activeProjectId])

  const activeProject = projects[activeIndex] ?? projects[0]
  const accent = getProjectAccent(activeProject)
  const totalFormatted = formatIndex(projects.length - 1)
  const indexCode = `${formatIndex(activeIndex)} / ${totalFormatted}`
  const decodedIndex = useTelemetryDecode(indexCode, activeProject.id)
  const decodedLabel = useTelemetryDecode('ORBITAL DOSSIER', activeProject.id)
  const statusText = activeProject.live ? 'LIVE DEPLOYMENT' : 'OPEN SOURCE · GITHUB'

  const selectByIndex = useCallback(
    (nextIdx) => {
      const wrapped = ((nextIdx % projects.length) + projects.length) % projects.length
      const target = projects[wrapped]
      if (!target || target.id === activeProjectId) return
      setActiveProjectId(target.id)
      spaceAudio.playChime(500 + wrapped * 34, 0.22)
    },
    [projects, activeProjectId, setActiveProjectId],
  )

  const measureIndicator = useCallback(() => {
    const track = railTrackRef.current
    const btn = railItemRefs.current[activeIndex]
    if (!track || !btn) return
    const trackRect = track.getBoundingClientRect()
    const btnRect = btn.getBoundingClientRect()
    if (btnRect.width <= 0) return
    setIndicator({
      x: btnRect.left - trackRect.left,
      width: btnRect.width,
      ready: true,
    })
  }, [activeIndex])

  useLayoutEffect(() => {
    measureIndicator()
    const raf = requestAnimationFrame(measureIndicator)
    return () => cancelAnimationFrame(raf)
  }, [measureIndicator, isMobile, isProjectsActive])

  useEffect(() => {
    const track = railTrackRef.current
    if (!track || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureIndicator)
      return () => window.removeEventListener('resize', measureIndicator)
    }
    const ro = new ResizeObserver(() => measureIndicator())
    ro.observe(track)
    window.addEventListener('resize', measureIndicator)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measureIndicator)
    }
  }, [measureIndicator, isMobile])

  // Handle cross-stop deep links from SkillsOrrery (flyToProject sets pendingPlanetId)
  useEffect(() => {
    if (!pendingPlanetId) return
    const exists = projects.some((p) => p.id === pendingPlanetId)
    if (exists) {
      setActiveProjectId(pendingPlanetId)
    }
    setPendingPlanetId(null)
  }, [pendingPlanetId, projects, setActiveProjectId, setPendingPlanetId])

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

  // Scroll-driven opacity fade (zero React re-renders)
  useEffect(() => {
    let rafId = 0
    const syncScrollFade = () => {
      if (wrapRef.current) {
        const dist = Math.abs(scrollProgressRef.current - PROJECTS_STOP_T)
        const fade = dist <= 0.06 ? 1 : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))
        wrapRef.current.style.opacity = String(fade)
      }
      rafId = requestAnimationFrame(syncScrollFade)
    }
    rafId = requestAnimationFrame(syncScrollFade)
    return () => cancelAnimationFrame(rafId)
  }, [])

  // ArrowLeft / ArrowRight keyboard navigation while PROJECTS stop is active
  useEffect(() => {
    if (!isProjectsActive) return undefined

    const onKeyDown = (event) => {
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) {
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        selectByIndex(activeIndex + 1)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        selectByIndex(activeIndex - 1)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isProjectsActive, activeIndex, selectByIndex])

  const showOverlay = entered && isProjectsActive
  const interact = showOverlay ? 'pointer-events-auto' : 'pointer-events-none'

  return (
    <div
      aria-hidden={!isProjectsActive}
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showOverlay ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div ref={wrapRef} className="relative h-full w-full">
        {/* Top-left section marker dynamically tinted to the active world */}
        <div className="fixed top-20 left-6 hidden md:block sm:top-24 sm:left-9">
          <p
            className="font-mono text-[10.5px] font-medium uppercase tracking-[0.30em] transition-colors duration-500 sm:text-[11px]"
            style={{ color: accent }}
          >
            03 / PROJECTS
          </p>
          <p className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.22em] text-[#94A3B8]">
            ORBITAL ARCHIVE // SELECT HORIZON
          </p>
        </div>

        {/* Desktop Minimal Edge-Mounted Flank Navigation Buttons (‹ / ›) */}
        {!isMobile && (
          <>
            <button
              type="button"
              data-testid="projects-prev"
              aria-label="Previous project"
              tabIndex={showOverlay ? 0 : -1}
              onClick={() => selectByIndex(activeIndex - 1)}
              className={`${interact} fixed top-[224px] left-5 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-[#02030a]/45 text-[#94A3B8] transition-all duration-200 hover:-translate-x-0.5 hover:border-white/30 hover:bg-[#02030a]/75 hover:text-[#FFFFFF] focus-visible:outline-none focus-visible:ring-1 lg:left-8`}
              style={{ '--tw-ring-color': accent }}
            >
              <ChevronIcon direction="left" className="h-5 w-5" />
            </button>

            <button
              type="button"
              data-testid="projects-next"
              aria-label="Next project"
              tabIndex={showOverlay ? 0 : -1}
              onClick={() => selectByIndex(activeIndex + 1)}
              className={`${interact} fixed top-[224px] right-5 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-[#02030a]/45 text-[#94A3B8] transition-all duration-200 hover:translate-x-0.5 hover:border-white/30 hover:bg-[#02030a]/75 hover:text-[#FFFFFF] focus-visible:outline-none focus-visible:ring-1 lg:right-8`}
              style={{ '--tw-ring-color': accent }}
            >
              <ChevronIcon direction="right" className="h-5 w-5" />
            </button>
          </>
        )}

        {/* Asymmetric Borderless 2-Column Widescreen Spacecraft HUD */}
        {/* Anchored cleanly inside upper dark sky (desktop ~148px..338px) well above sweeping rings (~380px) */}
        <div
          className={
            isMobile
              ? 'fixed inset-x-0 top-[106px] flex flex-col items-stretch px-5'
              : 'fixed inset-x-0 top-[138px] flex items-center justify-center px-20 lg:top-[144px] lg:px-24'
          }
        >
          {isMobile && (
            <p
              className="mb-2 font-mono text-[9.5px] font-medium uppercase tracking-[0.30em] transition-colors duration-500"
              style={{ color: accent }}
            >
              03 / PROJECTS
            </p>
          )}

          <div className="relative mx-auto w-full max-w-[1120px]">
            {/* Invisible soft radial dark star-scrim so stray stars/mobile rings never cut through typography */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-x-10 -inset-y-12 -z-10 md:-inset-x-24 md:-inset-y-16"
              style={{
                background: isMobile
                  ? 'linear-gradient(to bottom, rgba(2, 3, 10, 0.88) 0%, rgba(2, 3, 10, 0.82) 72%, rgba(2, 3, 10, 0.0) 100%)'
                  : 'radial-gradient(ellipse at center, rgba(2, 3, 10, 0.84) 0%, rgba(2, 3, 10, 0.48) 54%, transparent 82%)',
              }}
            />

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[minmax(0,54%)_minmax(0,42%)] md:items-center md:justify-between md:gap-10">
              {/* LEFT COLUMN (~54%): Coordinate eyebrow, bold display title, tagline & tactile buttons */}
              <div className="min-w-0">
                <p
                  data-testid="projects-hud-eyebrow"
                  className="font-mono text-[10.5px] font-medium uppercase tracking-[0.28em] tabular-nums transition-colors duration-500 md:text-[11px]"
                  style={{ color: accent }}
                >
                  <span>{decodedIndex}</span>
                  <span className="mx-2.5 text-white/25">·</span>
                  <span className="text-[#CBD5E1]/90">{decodedLabel}</span>
                </p>

                <div
                  key={activeProject.id}
                  className="motion-safe:animate-[dossierEnter_180ms_cubic-bezier(0.22,1,0.36,1)]"
                >
                  <h2
                    data-testid="projects-hud-title"
                    className="mt-2 text-[32px] font-bold leading-[1.04] tracking-[-0.03em] text-[#F8FAFC] sm:text-[38px] md:mt-2.5 md:text-[44px] lg:text-[52px]"
                  >
                    {activeProject.title}
                  </h2>

                  <p className="mt-2 max-w-[52ch] text-[13.5px] font-normal leading-snug text-[#CBD5E1] md:mt-2.5 md:text-[16px] lg:text-[17px]">
                    {activeProject.tagline}
                  </p>

                  {/* Tactile hairline-bordered action buttons with subtle accent hover illumination */}
                  <div className="mt-3 flex flex-wrap items-center gap-3 md:mt-5 md:gap-3.5">
                    {activeProject.github && (
                      <a
                        href={activeProject.github}
                        target="_blank"
                        rel="noopener noreferrer"
                        tabIndex={showOverlay ? 0 : -1}
                        data-testid="projects-github-link"
                        onMouseEnter={() => setHoveredBtn('github')}
                        onMouseLeave={() => setHoveredBtn(null)}
                        className={`${interact} group inline-flex cursor-pointer items-center gap-2 rounded-[2px] border px-4 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.20em] text-[#F8FAFC] transition-all duration-200 focus-visible:outline-none focus-visible:ring-1 md:px-5 md:py-2.5 md:text-[11px]`}
                        style={{
                          borderColor:
                            hoveredBtn === 'github'
                              ? hexToRgba(accent, 0.78)
                              : 'rgba(255, 255, 255, 0.16)',
                          backgroundColor:
                            hoveredBtn === 'github'
                              ? hexToRgba(accent, 0.10)
                              : 'rgba(2, 3, 10, 0.35)',
                          boxShadow:
                            hoveredBtn === 'github'
                              ? `0 0 18px ${hexToRgba(accent, 0.24)}`
                              : 'none',
                          '--tw-ring-color': accent,
                        }}
                      >
                        <span>VIEW ON GITHUB</span>
                        <ArrowUpRightIcon
                          className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        />
                      </a>
                    )}

                    {activeProject.live && (
                      <a
                        href={activeProject.live}
                        target="_blank"
                        rel="noopener noreferrer"
                        tabIndex={showOverlay ? 0 : -1}
                        data-testid="projects-live-link"
                        onMouseEnter={() => setHoveredBtn('live')}
                        onMouseLeave={() => setHoveredBtn(null)}
                        className={`${interact} group inline-flex cursor-pointer items-center gap-2 rounded-[2px] border px-4 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.20em] text-[#F8FAFC] transition-all duration-200 focus-visible:outline-none focus-visible:ring-1 md:px-5 md:py-2.5 md:text-[11px]`}
                        style={{
                          borderColor:
                            hoveredBtn === 'live'
                              ? hexToRgba(accent, 0.78)
                              : 'rgba(255, 255, 255, 0.16)',
                          backgroundColor:
                            hoveredBtn === 'live'
                              ? hexToRgba(accent, 0.10)
                              : 'rgba(2, 3, 10, 0.35)',
                          boxShadow:
                            hoveredBtn === 'live'
                              ? `0 0 18px ${hexToRgba(accent, 0.24)}`
                              : 'none',
                          '--tw-ring-color': accent,
                        }}
                      >
                        <span>LIVE DEPLOYMENT</span>
                        <ArrowUpRightIcon
                          className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        />
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN (~42%): Borderless specs panel with 1px left rule & minimal 8px corner ticks */}
              <div
                key={`spec-${activeProject.id}`}
                className="relative border-t border-white/10 pt-2.5 md:border-t-0 md:border-l md:py-2 md:pt-2 md:pl-8 motion-safe:animate-[dossierEnter_180ms_cubic-bezier(0.22,1,0.36,1)]"
              >
                {/* Minimal 8px corner ticks (desktop) */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-[-1px] hidden h-2 w-2 border-t border-l transition-colors duration-500 md:block"
                  style={{ borderColor: hexToRgba(accent, 0.72) }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 left-[-1px] hidden h-2 w-2 border-b border-l transition-colors duration-500 md:block"
                  style={{ borderColor: hexToRgba(accent, 0.72) }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 right-0 hidden h-2 w-2 border-t border-r border-white/22 md:block"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 right-0 hidden h-2 w-2 border-b border-r border-white/22 md:block"
                />

                <p className="line-clamp-3 text-[12.5px] leading-[1.52] text-[#CBD5E1]/90 md:line-clamp-none md:text-[14.5px] md:leading-[1.65] md:text-[#94A3B8]">
                  {activeProject.description}
                </p>

                {/* Structured monospace telemetry rows */}
                <dl className="mt-2.5 divide-y divide-white/[0.10] border-t border-white/[0.10] font-mono text-[10.5px] md:mt-5 md:divide-white/[0.08] md:border-white/[0.08] md:text-[11.5px]">
                  <div className="flex items-baseline gap-3 py-1.5 md:py-2.5">
                    <dt className="w-[74px] shrink-0 uppercase tracking-[0.18em] text-[#94A3B8] md:w-[84px] md:text-[#64748B]">
                      STACK <span className="text-white/25">//</span>
                    </dt>
                    <dd className="min-w-0 leading-relaxed text-[#F1F5F9] md:text-[#E2E8F0]">
                      {activeProject.tools.map((tool, i) => (
                        <span key={tool}>
                          {i > 0 && <span className="mx-1.5 text-[#94A3B8] md:text-[#64748B]">·</span>}
                          <span>{tool}</span>
                        </span>
                      ))}
                    </dd>
                  </div>

                  <div className="flex items-baseline gap-3 py-1.5 md:py-2.5">
                    <dt className="w-[74px] shrink-0 uppercase tracking-[0.18em] text-[#94A3B8] md:w-[84px] md:text-[#64748B]">
                      STATUS <span className="text-white/25">//</span>
                    </dt>
                    <dd
                      className="min-w-0 uppercase tracking-[0.14em] transition-colors duration-500"
                      style={{ color: accent }}
                    >
                      {statusText}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </div>

        {/* Deep Cinematic Floor Scrim — melts bright sunlit rings/limbs cleanly into dark contrast */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 bottom-0 h-[168px]"
          style={{
            background:
              'linear-gradient(to top, rgba(2, 3, 10, 0.96) 0%, rgba(2, 3, 10, 0.78) 45%, rgba(2, 3, 10, 0.0) 100%)',
          }}
        />

        {/* High-Contrast Bottom Horizon Coordinate Rail */}
        <nav
          aria-label="Project worlds"
          className="fixed inset-x-0 bottom-0 z-20 pb-[max(1.35rem,env(safe-area-inset-bottom))] sm:pb-7"
        >
          {isMobile ? (
            /* Mobile (<768px): compact prev/next buttons + numbered 01-06 coordinate ticks */
            <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2 px-5">
              <button
                type="button"
                data-testid="projects-prev"
                aria-label="Previous project"
                tabIndex={showOverlay ? 0 : -1}
                onClick={() => selectByIndex(activeIndex - 1)}
                className={`${interact} flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center text-[#CBD5E1] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1`}
                style={{ '--tw-ring-color': accent }}
              >
                <ChevronIcon direction="left" className="h-4.5 w-4.5" />
              </button>

              <div
                ref={railTrackRef}
                className="relative flex flex-1 items-center justify-between overflow-hidden border-t border-white/14"
              >
                <span
                  data-testid="projects-active-bar"
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 h-[2px]"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translateX(${indicator.x}px)`,
                    backgroundColor: accent,
                    boxShadow: `0 0 12px ${hexToRgba(accent, 0.95)}, 0 1px 4px ${hexToRgba(accent, 0.8)}`,
                    opacity: indicator.ready ? 1 : 0,
                    transition:
                      'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), width 420ms cubic-bezier(0.22, 1, 0.36, 1), background-color 420ms ease, box-shadow 420ms ease',
                  }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 h-10"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translateX(${indicator.x}px)`,
                    background: `radial-gradient(ellipse at 50% 0%, ${hexToRgba(accent, 0.30)} 0%, ${hexToRgba(accent, 0.08)} 52%, transparent 80%)`,
                    opacity: indicator.ready ? 1 : 0,
                    transition:
                      'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), width 420ms cubic-bezier(0.22, 1, 0.36, 1), background 420ms ease',
                  }}
                />

                {projects.map((project, idx) => {
                  const isActive = project.id === activeProject.id
                  return (
                    <button
                      key={project.id}
                      ref={(el) => {
                        railItemRefs.current[idx] = el
                      }}
                      type="button"
                      data-testid={`projects-rail-${project.id}`}
                      aria-current={isActive ? 'true' : undefined}
                      aria-label={`${formatIndex(idx)} ${project.title}`}
                      tabIndex={showOverlay ? 0 : -1}
                      onClick={() => selectByIndex(idx)}
                      className={`${interact} relative flex flex-1 cursor-pointer justify-center pt-3.5 pb-1 font-mono text-[12px] tabular-nums transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 ${
                        isActive ? 'font-semibold text-[#FFFFFF]' : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                      }`}
                      style={
                        isActive
                          ? { textShadow: `0 0 12px ${hexToRgba(accent, 0.55)}`, '--tw-ring-color': accent }
                          : { '--tw-ring-color': accent }
                      }
                    >
                      {formatIndex(idx)}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                data-testid="projects-next"
                aria-label="Next project"
                tabIndex={showOverlay ? 0 : -1}
                onClick={() => selectByIndex(activeIndex + 1)}
                className={`${interact} flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center text-[#CBD5E1] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1`}
                style={{ '--tw-ring-color': accent }}
              >
                <ChevronIcon direction="right" className="h-4.5 w-4.5" />
              </button>
            </div>
          ) : (
            /* Desktop (>=768px): crisp high-contrast coordinate rail with gliding luminous bar */
            <div className="mx-auto max-w-[1380px] px-6 lg:px-10">
              <div
                ref={railTrackRef}
                className="relative flex items-center justify-between gap-2 border-t border-white/14 lg:gap-4"
              >
                <span
                  data-testid="projects-active-bar"
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-[1px] left-0 h-[2px]"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translateX(${indicator.x}px)`,
                    backgroundColor: accent,
                    boxShadow: `0 0 14px ${hexToRgba(accent, 0.95)}, 0 1px 6px ${hexToRgba(accent, 0.72)}`,
                    opacity: indicator.ready ? 1 : 0,
                    transition:
                      'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), width 420ms cubic-bezier(0.22, 1, 0.36, 1), background-color 420ms ease, box-shadow 420ms ease',
                  }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 h-12"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translateX(${indicator.x}px)`,
                    background: `radial-gradient(ellipse at 50% 0%, ${hexToRgba(accent, 0.28)} 0%, ${hexToRgba(accent, 0.08)} 55%, transparent 82%)`,
                    opacity: indicator.ready ? 1 : 0,
                    transition:
                      'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), width 420ms cubic-bezier(0.22, 1, 0.36, 1), background 420ms ease',
                  }}
                />

                {projects.map((project, idx) => {
                  const isActive = project.id === activeProject.id
                  return (
                    <button
                      key={project.id}
                      ref={(el) => {
                        railItemRefs.current[idx] = el
                      }}
                      type="button"
                      data-testid={`projects-rail-${project.id}`}
                      aria-current={isActive ? 'true' : undefined}
                      tabIndex={showOverlay ? 0 : -1}
                      onClick={() => selectByIndex(idx)}
                      className={`${interact} group relative flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap px-2 pt-4 pb-1 font-mono text-[11.5px] uppercase tracking-[0.06em] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 md:text-[12px] lg:gap-2.5 lg:px-3 lg:text-[12.5px] lg:tracking-[0.09em]`}
                      style={{ '--tw-ring-color': accent }}
                    >
                      <span
                        className="tabular-nums transition-colors duration-300"
                        style={{
                          color: isActive ? accent : 'rgba(148, 163, 184, 0.85)',
                          textShadow: isActive ? `0 0 10px ${hexToRgba(accent, 0.55)}` : 'none',
                        }}
                      >
                        {formatIndex(idx)}
                      </span>
                      <span
                        className={`transition-colors duration-200 ${
                          isActive
                            ? 'font-semibold text-[#FFFFFF]'
                            : 'font-normal text-[#94A3B8] group-hover:text-[#E2E8F0]'
                        }`}
                        style={
                          isActive
                            ? { textShadow: `0 0 14px ${hexToRgba(accent, 0.42)}, 0 1px 4px rgba(2, 3, 10, 0.95)` }
                            : { textShadow: '0 1px 3px rgba(2, 3, 10, 0.9)' }
                        }
                      >
                        {project.title}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </nav>
      </div>
    </div>
  )
}
