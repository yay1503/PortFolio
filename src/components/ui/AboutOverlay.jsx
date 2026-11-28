import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const MOON_ACCENTS = ['#bae6fd', '#e2e8f0', '#fde68a', '#c4b5fd']

function getMonogram(name) {
  if (!name) return 'JP'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

export default function AboutOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const about = portfolioData.about
  const monogram = getMonogram(about.name)

  const [entered, setEntered] = useState(false)
  const [imgFailed, setImgFailed] = useState(false)

  const panelRef = useRef(null)
  const cueRef = useRef(null)

  const isAboutActive = activeSection === 'about' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncScrollFade = () => {
      const u = scrollProgressRef.current

      if (panelRef.current) {
        // Stay full opacity near Stop 0, then smoothly dissolve as camera leaves toward Skills
        const fade =
          u <= 0.025 ? 1 : Math.max(0, Math.min(1, 1 - (u - 0.025) / 0.09))
        const lift = u <= 0.025 ? 0 : Math.min(18, ((u - 0.025) / 0.09) * 18)
        panelRef.current.style.opacity = String(fade)
        panelRef.current.style.transform = `translate3d(0, ${-lift.toFixed(2)}px, 0)`
      }

      if (cueRef.current) {
        // Fade out the "Scroll to explore" cue right as the user scrolls past Stop 0
        const cueFade =
          u <= 0.006 ? 1 : Math.max(0, Math.min(1, 1 - (u - 0.006) / 0.036))
        cueRef.current.style.opacity = String(cueFade)
      }

      rafId = requestAnimationFrame(syncScrollFade)
    }

    rafId = requestAnimationFrame(syncScrollFade)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showSection = entered && isAboutActive

  return (
    <div
      aria-hidden={!isAboutActive}
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-700 ease-out ${
        showSection ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Desktop: floats cleanly on the right half; Mobile: stacks cleanly in lower viewport */}
      <div className="mx-auto flex h-full w-full max-w-7xl flex-col justify-end px-4 pt-24 pb-11 sm:px-9 md:flex-row md:items-center md:justify-end md:pt-20 md:pb-16">
        <section
          ref={panelRef}
          aria-label="About Jay Patil"
          className="w-full max-h-[calc(100vh-10rem)] overflow-y-auto rounded-2xl border border-slate-200/10 bg-[#03050c]/78 px-4 py-4 backdrop-blur-md md:max-h-none md:w-[47%] md:max-w-[548px] md:overflow-visible md:border-slate-200/[0.08] md:bg-[#03050c]/58 md:px-8 md:py-8 lg:w-[45%]"
        >
          {/* Section eyebrow */}
          <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
            01 / ABOUT
          </p>

          {/* Identity row: photo or automatic JP monogram + name & title */}
          <div className="mt-2.5 flex items-center gap-3.5 sm:gap-4 md:mt-5">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#38bdf8]/40 bg-[#070d1f] sm:h-14 sm:w-14">
              {!imgFailed && about.photo ? (
                <img
                  src={about.photo}
                  alt={about.name}
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span
                  aria-label={`${about.name} monogram`}
                  className="text-xs font-semibold tracking-[0.14em] text-[#38bdf8] sm:text-base"
                >
                  {monogram}
                </span>
              )}
            </div>

            <div className="min-w-0">
              <h1 className="text-[1.375rem] font-semibold tracking-[-0.025em] text-slate-50 sm:text-[2rem] sm:leading-[1.15]">
                {about.name}
              </h1>
              <p className="mt-0.5 text-[11.5px] font-normal tracking-[0.02em] text-slate-300/90 sm:mt-1 sm:text-[13px]">
                {about.title}
              </p>
            </div>
          </div>

          {/* Bio paragraph */}
          <p className="mt-3 max-w-[52ch] text-[12.5px] leading-[1.56] text-slate-200/90 md:mt-6 md:text-[15px] md:leading-[1.7]">
            {about.bio}
          </p>

          {/* Subtle italicized quote */}
          <blockquote className="mt-2.5 text-[11.5px] italic leading-relaxed tracking-[0.01em] text-slate-400 md:mt-5 md:text-[13px]">
            &ldquo;{about.quote}&rdquo;
          </blockquote>

          {/* Compact pill row for the 4 moon facts */}
          <ul
            aria-label="Highlights"
            className="mt-3 flex flex-wrap gap-1.5 md:mt-6 md:gap-2"
          >
            {about.moons.map((moon, idx) => (
              <li key={moon.label}>
                <span
                  title={moon.detail}
                  tabIndex={isAboutActive ? 0 : -1}
                  className={`inline-flex items-center gap-1.5 rounded-full border border-slate-700/75 bg-[#060b18]/85 px-2.5 py-1 text-[10.5px] font-medium tracking-[0.03em] text-slate-200 transition-colors duration-200 hover:border-[#38bdf8]/55 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-[11px] ${
                    isAboutActive ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: MOON_ACCENTS[idx % MOON_ACCENTS.length],
                    }}
                  />
                  <span>{moon.label}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Bottom-center subtle scroll cue */}
      <div
        ref={cueRef}
        className="pointer-events-none fixed inset-x-0 bottom-3.5 z-10 flex flex-col items-center gap-1 sm:bottom-6"
      >
        <span className="text-[10px] font-normal uppercase tracking-[0.28em] text-slate-400">
          Scroll to explore
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="text-[#38bdf8]/80"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </div>
    </div>
  )
}
