import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

export default function SkillsOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const focusedConstellation = usePortfolioStore(
    (state) => state.focusedConstellation,
  )
  const setFocusedConstellation = usePortfolioStore(
    (state) => state.setFocusedConstellation,
  )
  const flyToProject = usePortfolioStore((state) => state.flyToProject)

  const [entered, setEntered] = useState(false)
  const headerRef = useRef(null)

  const isSkillsActive = activeSection === 'skills' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    if (!focusedConstellation) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setFocusedConstellation(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [focusedConstellation, setFocusedConstellation])

  useEffect(() => {
    let rafId = 0

    const syncScrollFade = () => {
      if (headerRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.25)
        const fade =
          dist <= 0.07
            ? 1
            : Math.max(0, Math.min(1, 1 - (dist - 0.07) / 0.06))
        headerRef.current.style.opacity = String(fade)
      }
      rafId = requestAnimationFrame(syncScrollFade)
    }

    rafId = requestAnimationFrame(syncScrollFade)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showHeader = entered && isSkillsActive && focusedConstellation === null
  const focusedGroup =
    focusedConstellation !== null
      ? portfolioData.constellations.find((c) => c.id === focusedConstellation)
      : null
  const showDetailPanel =
    entered && isSkillsActive && focusedGroup !== null && focusedGroup !== undefined

  const handleBackToAll = () => {
    spaceAudio.playChime(440, 0.25)
    setFocusedConstellation(null)
  }

  const handleProjectClick = (projectId) => {
    spaceAudio.playChime(587, 0.35)
    flyToProject(projectId)
  }

  return (
    <div
      aria-hidden={!isSkillsActive}
      className="pointer-events-none fixed inset-0 z-10 select-none"
    >
      {/* Top section heading (visible in overview mode) */}
      <div
        className={`fixed inset-x-0 top-0 transition-opacity duration-500 ease-out ${
          showHeader ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div
          ref={headerRef}
          className="mx-auto flex max-w-2xl flex-col items-center px-4 pt-24 text-center md:pt-[5.25rem]"
        >
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#f8fafc] drop-shadow-[0_2px_14px_rgba(3,5,12,0.95)] sm:text-2xl md:text-[1.75rem]">
            My Universe of Skills
          </h2>
          <p className="mt-1.5 text-[11px] font-normal uppercase tracking-[0.26em] text-slate-300/80 sm:text-xs">
            Hover a star to explore
          </p>
        </div>
      </div>

      {/* Focused Constellation compact side detail list (desktop right / mobile bottom) */}
      {focusedGroup && (
        <aside
          aria-label={`${focusedGroup.name} details`}
          className={`fixed inset-x-4 bottom-5 max-h-[50vh] overflow-y-auto rounded-2xl border border-slate-200/10 bg-[#03050c]/86 p-5 shadow-2xl backdrop-blur-md transition-opacity duration-500 ease-out md:inset-x-auto md:top-1/2 md:right-10 md:bottom-auto md:max-h-[76vh] md:w-[400px] md:-translate-y-1/2 md:p-7 lg:right-16 lg:w-[430px] ${
            showDetailPanel
              ? 'pointer-events-auto opacity-100'
              : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleBackToAll}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#070d1d]/85 px-3 py-1 text-[11px] font-medium tracking-[0.04em] text-slate-200 transition-colors duration-150 hover:border-[#38bdf8]/60 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
              <span>Back to all skills</span>
            </button>

            <span className="text-[11px] uppercase tracking-[0.18em] text-slate-400">
              {focusedGroup.skills.length} skills
            </span>
          </div>

          <h3
            className="mt-4 text-lg font-semibold tracking-[-0.015em] sm:text-xl"
            style={{ color: focusedGroup.color }}
          >
            {focusedGroup.name}
          </h3>

          <ul className="mt-4 divide-y divide-slate-800/75">
            {focusedGroup.skills.map((skill) => {
              const linkedProjects = skill.projects ?? []
              return (
                <li key={skill.name} className="py-3 first:pt-1 last:pb-0">
                  <div className="text-sm font-semibold text-[#f8fafc]">
                    {skill.name}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                    {skill.usedIn}
                  </p>

                  {linkedProjects.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {linkedProjects.map((proj) => (
                        <button
                          key={proj.id}
                          type="button"
                          onClick={() => handleProjectClick(proj.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#38bdf8]/40 bg-[#081226]/90 px-2.5 py-0.5 text-[10.5px] font-medium text-[#bae6fd] transition-colors duration-150 hover:border-[#38bdf8] hover:bg-[#38bdf8]/20 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
                        >
                          <span>{proj.title}</span>
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M5 12h14" />
                            <path d="m12 5 7 7-7 7" />
                          </svg>
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </aside>
      )}
    </div>
  )
}
