import { useEffect, useRef } from 'react'
import { FLIGHT_STOPS } from '../../config/flightStops'
import { portfolioData } from '../../data/portfolioData'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const NAV_SECTIONS = FLIGHT_STOPS.map((stop) => ({
  id: stop.id,
  label: stop.label,
  progress: stop.t,
}))

export default function TopNav() {
  const act = usePortfolioStore((state) => state.act)
  const showTopNav = usePortfolioStore((state) => state.showTopNav)
  const isMuted = usePortfolioStore((state) => state.isMuted)
  const toggleMuted = usePortfolioStore((state) => state.toggleMuted)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const setTargetScrollProgress = usePortfolioStore(
    (state) => state.setTargetScrollProgress,
  )
  const headerRef = useRef(null)

  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    if (act !== 5 || activeSection !== 'contact') {
      el.style.opacity = ''
      el.style.visibility = ''
      return
    }

    let rafId = 0
    const syncOpacity = () => {
      const p = departureProgressRef.current
      const t = p <= 0.015 ? 0 : Math.min(1, (p - 0.015) / 0.045)
      const ease = t * t * (3 - 2 * t)
      const alpha = Math.max(0, 1 - ease)
      el.style.opacity = alpha.toFixed(3)
      el.style.visibility = alpha <= 0.01 ? 'hidden' : 'visible'
      rafId = requestAnimationFrame(syncOpacity)
    }

    rafId = requestAnimationFrame(syncOpacity)
    return () => {
      cancelAnimationFrame(rafId)
      el.style.opacity = ''
      el.style.visibility = ''
    }
  }, [act, activeSection])

  if (act < 4) {
    return null
  }

  const isVisible = act === 5 || showTopNav

  const handleSelectSection = (progress) => {
    if (!isVisible) return
    spaceAudio.playChime(587, 0.35)
    setTargetScrollProgress(progress)
  }

  const handleToggleAudio = () => {
    if (!isVisible) return
    const nextMuted = !usePortfolioStore.getState().isMuted
    toggleMuted()
    spaceAudio.setMuted(nextMuted)
  }

  return (
    <header
      ref={headerRef}
      aria-label="Primary portfolio navigation"
      className={`pointer-events-none fixed inset-x-0 top-0 z-50 select-none bg-gradient-to-b from-[#02030a]/95 via-[#02030a]/75 to-transparent pb-5 transition-all duration-[800ms] ease-out ${
        isVisible
          ? 'translate-y-0 opacity-100'
          : '-translate-y-1.5 opacity-0'
      }`}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-2 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-2 sm:px-8 sm:pt-[max(1.25rem,env(safe-area-inset-top))] sm:pb-3">
        {/* Left: Editorial name wordmark */}
        <button
          type="button"
          onClick={() => handleSelectSection(0)}
          disabled={!isVisible}
          className={`py-1 text-left font-mono text-xs font-medium uppercase tracking-[0.24em] text-slate-100 transition-colors duration-200 hover:text-[#38bdf8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-[13px] ${
            isVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {portfolioData.hero.name}
        </button>

        {/* Right utility controls (ordered first on small viewports, right-most on md+) */}
        <div
          className={`flex items-center gap-3 md:order-3 ${
            isVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <button
            type="button"
            onClick={handleToggleAudio}
            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
            aria-pressed={!isMuted}
            disabled={!isVisible}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-300 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
          >
            {isMuted ? (
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="m22 9-6 6" />
                <path d="m16 9 6 6" />
              </svg>
            ) : (
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>

          <a
            href={portfolioData.contact.github}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub profile (yay1503)"
            tabIndex={isVisible ? 0 : -1}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-300 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
              <path d="M9 18c-4.51 2-5-2-7-2" />
            </svg>
          </a>
        </div>

        {/* Center: Section jump links */}
        <nav
          aria-label="Section jump links"
          className={`flex w-full items-center justify-between gap-2 border-t border-slate-800/60 pt-2 md:order-2 md:w-auto md:justify-center md:gap-7 md:border-t-0 md:pt-0 lg:gap-9 ${
            isVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {NAV_SECTIONS.map((section) => {
            const isActive = activeSection === section.id
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => handleSelectSection(section.progress)}
                disabled={!isVisible}
                aria-current={isActive ? 'location' : undefined}
                className={`relative py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] drop-shadow-[0_1px_6px_rgba(3,5,12,0.95)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-[11px] sm:tracking-[0.20em] ${
                  isActive
                    ? 'font-medium text-white'
                    : 'font-normal text-slate-200 hover:text-white'
                }`}
              >
                {section.label}
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 bottom-0 h-px bg-[#38bdf8] transition-opacity duration-300 ${
                    isActive ? 'opacity-90' : 'opacity-0'
                  }`}
                />
              </button>
            )
          })}
        </nav>
      </div>
    </header>
  )
}
