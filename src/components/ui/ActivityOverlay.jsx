import { useEffect, useRef, useState } from 'react'
import githubActivity from '../../data/githubActivity.json'
import { portfolioData } from '../../data/portfolioData'
import {
  activityCounterRef,
  activityScrubRef,
  distantGalaxyHoverRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import MobileActivitySpiral from './MobileActivitySpiral'

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

function formatShortDate(isoDate) {
  if (!isoDate) return ''
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3) return isoDate
  const [y, m, d] = parts
  const mon = SHORT_MONTHS[(m || 1) - 1] ?? ''
  return `${mon} ${d}, ${y}`
}

export default function ActivityOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const focusedActivityMonth = usePortfolioStore(
    (state) => state.focusedActivityMonth,
  )
  const setFocusedActivityMonth = usePortfolioStore(
    (state) => state.setFocusedActivityMonth,
  )
  const hoveredDistantRepo = usePortfolioStore(
    (state) => state.hoveredDistantRepo,
  )
  const setHoveredDistantRepo = usePortfolioStore(
    (state) => state.setHoveredDistantRepo,
  )

  const [entered, setEntered] = useState(false)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const [mobileScrub, setMobileScrub] = useState(1)

  const hudWrapRef = useRef(null)
  const counterValueRef = useRef(null)
  const sliderInputRef = useRef(null)
  const sliderFillRef = useRef(null)
  const sliderThumbRef = useRef(null)
  const scrubDateRef = useRef(null)

  const isActivityActive =
    activeSection === 'activity' && selectedPlanet === null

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

  useEffect(() => {
    if (!focusedActivityMonth) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setFocusedActivityMonth(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [focusedActivityMonth, setFocusedActivityMonth])

  useEffect(() => {
    let rafId = 0

    const syncHud = () => {
      const dist = Math.abs(scrollProgressRef.current - 0.6)
      const fade =
        dist <= 0.065
          ? 1
          : Math.max(0, Math.min(1, 1 - (dist - 0.065) / 0.045))

      if (hudWrapRef.current) {
        hudWrapRef.current.style.opacity = String(fade)
      }

      const scrubProgress = Math.max(0, Math.min(1, activityScrubRef.current.progress))
      const pct = Math.round(scrubProgress * 100)

      if (counterValueRef.current) {
        const syncedTotal =
          scrubProgress >= 0.999
            ? portfolioData.githubStats.yearlyCommits
            : activityCounterRef.current.count
        counterValueRef.current.textContent = String(syncedTotal)
      }
      if (sliderInputRef.current && !activityScrubRef.current.active) {
        sliderInputRef.current.value = String(pct)
      }
      if (sliderFillRef.current) {
        sliderFillRef.current.style.width = `${pct}%`
      }
      if (sliderThumbRef.current) {
        sliderThumbRef.current.style.left = `${pct}%`
      }
      if (scrubDateRef.current) {
        const currentIso = activityCounterRef.current.currentDate
        scrubDateRef.current.textContent = currentIso
          ? `${formatShortDate(currentIso)} · ${pct}%`
          : `${pct}%`
      }

      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showOverlay = entered && isActivityActive
  const hudInteractiveClass = showOverlay
    ? 'pointer-events-auto'
    : 'pointer-events-none'

  const handleScrubInput = (event) => {
    const pct = Number(event.target.value)
    const nextProgress = Math.max(0, Math.min(1, pct / 100))
    activityScrubRef.current.active = true
    activityScrubRef.current.progress = nextProgress
    if (sliderFillRef.current) {
      sliderFillRef.current.style.width = `${pct}%`
    }
    if (sliderThumbRef.current) {
      sliderThumbRef.current.style.left = `${pct}%`
    }
  }

  const handleResetView = () => {
    spaceAudio.playChime(440, 0.25)
    setFocusedActivityMonth(null)
  }

  const stopHudPropagation = (event) => {
    event.stopPropagation()
  }

  return (
    <div
      aria-hidden={!isActivityActive}
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showOverlay ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {isMobile ? (
        isActivityActive && (
          <MobileActivitySpiral
            scrubProgress={mobileScrub}
            onScrubChange={setMobileScrub}
          />
        )
      ) : (
        <div ref={hudWrapRef} className="relative h-full w-full">
          {/* Top-left editorial header */}
          <div className="fixed top-20 left-6 sm:top-24 sm:left-9">
            <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
              04 / ACTIVITY
            </p>
            <h2 className="mt-1.5 text-xl font-semibold tracking-[-0.02em] text-[#f8fafc] drop-shadow-[0_2px_14px_rgba(3,5,12,0.95)] sm:text-2xl">
              Orbit of Work — 365 days of commits
            </h2>
            <p className="mt-1 text-[11px] tracking-[0.06em] text-slate-300/80">
              Drag spiral to tilt · Hover stars for exact count · Click a month
              to zoom
            </p>

            {focusedActivityMonth !== null && (
              <button
                type="button"
                onClick={handleResetView}
                onPointerDown={stopHudPropagation}
                className="pointer-events-auto mt-3 inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#38bdf8]/45 bg-[#03050c]/85 px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-[#bae6fd] backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
              >
                <span>← Reset view</span>
                <span className="text-slate-500">·</span>
                <span className="text-[#38bdf8]">{focusedActivityMonth}</span>
              </button>
            )}
          </div>

          {/* Stable upper-right floating preview card when hovering Distant Repo Galaxy */}
          {hoveredDistantRepo !== null && (
            <aside
              aria-label="Repository preview"
              onMouseEnter={() => distantGalaxyHoverRef.current.cancelClose?.()}
              onMouseLeave={() => distantGalaxyHoverRef.current.scheduleClose?.()}
              onPointerDown={stopHudPropagation}
              className="pointer-events-auto fixed top-[30.75rem] right-6 z-20 w-[300px] rounded-xl border border-[#38bdf8]/35 bg-[#03050c]/92 p-3.5 text-left shadow-[0_12px_36px_rgba(3,5,12,0.9)] backdrop-blur-md sm:right-9"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9.5px] font-medium uppercase tracking-[0.22em] text-[#38bdf8]">
                  Distant Repo Cluster
                </span>
                <span className="rounded-full border border-slate-200/15 bg-slate-800/60 px-2 py-0.5 text-[9.5px] font-medium text-slate-200">
                  {hoveredDistantRepo.repo.language}
                </span>
              </div>

              <h3 className="mt-1.5 text-sm font-semibold tracking-[-0.01em] text-[#f8fafc]">
                {hoveredDistantRepo.repo.name}
              </h3>

              <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-slate-300/85">
                {hoveredDistantRepo.repo.description}
              </p>

              <div className="mt-2.5 flex flex-wrap gap-1">
                {hoveredDistantRepo.clusters.map((repo) => (
                  <button
                    key={repo.name}
                    type="button"
                    onClick={() => {
                      distantGalaxyHoverRef.current.cancelClose?.()
                      spaceAudio.playChime(660, 0.3)
                      setHoveredDistantRepo({
                        ...hoveredDistantRepo,
                        activeIdx: repo.idx,
                        repo,
                      })
                    }}
                    className={`cursor-pointer rounded px-1.5 py-0.5 text-[9.5px] transition-colors ${
                      repo.idx === hoveredDistantRepo.activeIdx
                        ? 'bg-[#38bdf8]/20 text-[#bae6fd]'
                        : 'bg-slate-800/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {repo.name}
                  </button>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-slate-200/10 pt-2.5 text-[11px] font-medium">
                <a
                  href={hoveredDistantRepo.repo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#38bdf8] transition-colors hover:text-white"
                >
                  Open on GitHub ↗
                </a>
                <a
                  href="https://github.com/yay1503?tab=repositories"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10.5px] text-slate-300/80 transition-colors hover:text-[#38bdf8]"
                >
                  Browse all {hoveredDistantRepo.repoCountLabel} repos ↗
                </a>
              </div>
            </aside>
          )}

          {/* Bottom editorial HUD bar: stats card (left), time scrubber (center), GitHub link (right) */}
          <div className="pointer-events-none fixed inset-x-0 bottom-6 grid grid-cols-[1fr_auto_1fr] items-end gap-4 px-6 sm:bottom-8 sm:px-9">
            {/* Bottom-left compact glass stats card */}
            <aside
              aria-label="GitHub activity summary"
              className={`${hudInteractiveClass} justify-self-start rounded-xl border border-slate-200/12 bg-[#03050c]/78 px-4 py-3 backdrop-blur-md`}
              onPointerDown={stopHudPropagation}
            >
              <div className="flex items-center gap-4 lg:gap-5">
                <div>
                  <p className="text-[9px] font-medium uppercase tracking-[0.2em] text-slate-400">
                    Total
                  </p>
                  <p
                    ref={counterValueRef}
                    className="mt-0.5 text-lg font-semibold tabular-nums tracking-[-0.02em] text-[#f8fafc]"
                  >
                    0
                  </p>
                </div>
                <div className="h-7 w-px bg-slate-200/10" aria-hidden="true" />
                <div>
                  <p className="text-[9px] font-medium uppercase tracking-[0.2em] text-slate-400">
                    Busiest Day
                  </p>
                  <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#38bdf8]">
                    {githubActivity.busiestDay.count}{' '}
                    <span className="text-[11px] font-normal text-slate-300/80">
                      ({formatShortDate(githubActivity.busiestDay.date)})
                    </span>
                  </p>
                </div>
                <div className="h-7 w-px bg-slate-200/10" aria-hidden="true" />
                <div>
                  <p className="text-[9px] font-medium uppercase tracking-[0.2em] text-slate-400">
                    Longest Streak
                  </p>
                  <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#f8fafc]">
                    {githubActivity.longestStreak}d
                  </p>
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-3 border-t border-slate-200/10 pt-2 text-[10px] tracking-[0.06em] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                  Quiet day
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
                  Active commit day
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 rounded-full bg-gradient-to-r from-[#7c3aed] to-[#38bdf8]" />
                  Streak
                </span>
              </div>
            </aside>

            {/* Bottom-center sleek Time Scrubber Slider */}
            <div
              onPointerDown={stopHudPropagation}
              onWheel={stopHudPropagation}
              className={`${hudInteractiveClass} w-[240px] justify-self-center rounded-xl border border-slate-200/12 bg-[#03050c]/78 px-4 py-2.5 backdrop-blur-md lg:w-[320px]`}
            >
              <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-[0.18em]">
                <span className="text-slate-400">Year Scrubber</span>
                <span
                  ref={scrubDateRef}
                  className="font-medium tabular-nums text-[#bae6fd]"
                >
                  100%
                </span>
              </div>
              <div className="relative flex h-4 items-center">
                <div className="h-[3px] w-full overflow-hidden rounded-full bg-slate-700/60">
                  <div
                    ref={sliderFillRef}
                    className="h-full bg-gradient-to-r from-[#7c3aed] to-[#38bdf8]"
                    style={{ width: '100%' }}
                  />
                </div>
                <div
                  ref={sliderThumbRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#e0f2fe] bg-[#38bdf8] shadow-[0_0_10px_rgba(56,189,248,0.85)]"
                  style={{ left: '100%' }}
                />
                <input
                  ref={sliderInputRef}
                  type="range"
                  min="0"
                  max="100"
                  defaultValue="100"
                  aria-label="Scrub 365 days of GitHub activity"
                  onInput={handleScrubInput}
                  onChange={handleScrubInput}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </div>
            </div>

            {/* Bottom-right external GitHub profile link */}
            <a
              href="https://github.com/yay1503"
              target="_blank"
              rel="noopener noreferrer"
              onPointerDown={stopHudPropagation}
              className={`${hudInteractiveClass} inline-flex justify-self-end items-center gap-1.5 rounded-full border border-slate-200/15 bg-[#03050c]/78 px-4 py-2 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-200 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/60 hover:text-[#38bdf8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]`}
            >
              <span>View on GitHub</span>
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
