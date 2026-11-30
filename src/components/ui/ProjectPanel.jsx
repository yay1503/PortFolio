import { useEffect, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import { usePortfolioStore } from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const PLANET_ACCENTS = {
  lava: {
    label: 'LAVA WORLD',
    badgeClass: 'border-[#ff5e1a]/45 text-[#ffb28f] bg-[#ff5e1a]/12',
    glowClass: 'from-[#ff5e1a]/20 via-[#7c3aed]/10 to-transparent',
  },
  ice: {
    label: 'CRYSTAL ICE WORLD',
    badgeClass: 'border-[#38bdf8]/45 text-[#bae6fd] bg-[#38bdf8]/12',
    glowClass: 'from-[#38bdf8]/20 via-[#7c3aed]/10 to-transparent',
  },
  ringed: {
    label: 'RINGED GAS GIANT',
    badgeClass: 'border-[#7c3aed]/50 text-[#ddd6fe] bg-[#7c3aed]/15',
    glowClass: 'from-[#7c3aed]/22 via-[#38bdf8]/10 to-transparent',
  },
  ocean: {
    label: 'OCEAN WORLD',
    badgeClass: 'border-[#38bdf8]/45 text-[#a5f3fc] bg-[#38bdf8]/12',
    glowClass: 'from-[#38bdf8]/20 via-[#7c3aed]/10 to-transparent',
  },
}

export default function ProjectPanel() {
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const setSelectedPlanet = usePortfolioStore(
    (state) => state.setSelectedPlanet,
  )
  const [landed, setLanded] = useState(false)

  const project =
    selectedPlanet === null
      ? null
      : typeof selectedPlanet === 'string'
        ? (portfolioData.projects.find((p) => p.id === selectedPlanet) ?? null)
        : selectedPlanet

  useEffect(() => {
    if (!project) {
      setLanded(false)
      return undefined
    }
    const raf = requestAnimationFrame(() => setLanded(true))
    return () => cancelAnimationFrame(raf)
  }, [project])

  useEffect(() => {
    if (!project) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        spaceAudio.playChime(440, 0.25)
        setSelectedPlanet(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [project, setSelectedPlanet])

  if (!project) return null

  const currentIdx = portfolioData.projects.findIndex(
    (p) => p.id === project.id,
  )
  const accent = PLANET_ACCENTS[project.planetType] ?? PLANET_ACCENTS.ocean

  const handleClose = () => {
    spaceAudio.playChime(440, 0.25)
    setSelectedPlanet(null)
  }

  const handleSwitchProject = (nextProject) => {
    if (nextProject.id === project.id) return
    spaceAudio.playChime(587, 0.35)
    setSelectedPlanet(nextProject)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-panel-title"
      onClick={handleClose}
      onWheel={(e) => e.stopPropagation()}
      className={`pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#03050c]/75 px-4 py-8 backdrop-blur-md transition-opacity duration-[850ms] ease-out sm:px-8 ${
        landed ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200/15 bg-[#050914]/92 p-6 shadow-[0_24px_80px_rgba(3,5,12,0.95)] transition-all duration-[850ms] ease-out sm:p-8 ${
          landed ? 'translate-y-0 scale-100' : 'translate-y-6 scale-95'
        }`}
      >
        {/* Subtle atmospheric horizon glow */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b ${accent.glowClass}`}
        />

        {/* Top bar: world badge + Return to orbit button */}
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-[10.5px] font-medium uppercase tracking-[0.26em] text-[#38bdf8]">
              0{currentIdx >= 0 ? currentIdx + 1 : 1} / SURFACE
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.18em] ${accent.badgeClass}`}
            >
              {accent.label}
            </span>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="cursor-pointer rounded-full border border-slate-200/15 bg-[#03050c]/80 px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-200 transition-colors hover:border-[#38bdf8]/60 hover:text-[#38bdf8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
          >
            ← Back to Orbit
          </button>
        </div>

        {/* Project editorial details */}
        <div className="relative mt-6">
          <h2
            id="project-panel-title"
            className="text-2xl font-semibold tracking-[-0.02em] text-[#f8fafc] sm:text-3xl"
          >
            {project.title}
          </h2>

          <p className="mt-2 text-sm font-medium text-[#bae6fd]/90 sm:text-[15px]">
            {project.tagline}
          </p>

          <p className="mt-4 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
            {project.description}
          </p>

          {/* Tools / Stack pills */}
          <div className="mt-5 flex flex-wrap gap-2">
            {project.tools.map((tool) => (
              <span
                key={tool}
                className="rounded-full border border-slate-700/80 bg-[#081024] px-3 py-1 text-[11px] font-medium tracking-[0.04em] text-slate-200"
              >
                {tool}
              </span>
            ))}
          </div>

          {/* Primary GitHub & optional Live links */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a
              href={project.github}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full border border-[#38bdf8]/60 bg-[#38bdf8]/15 px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.18em] text-[#f8fafc] transition-colors hover:bg-[#38bdf8]/25 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
            >
              <span>View on GitHub</span>
              <span aria-hidden="true">↗</span>
            </a>

            {project.live && (
              <a
                href={project.live}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200/20 bg-transparent px-5 py-2.5 text-xs font-medium uppercase tracking-[0.18em] text-slate-200 transition-colors hover:border-[#38bdf8]/50 hover:text-[#38bdf8]"
              >
                <span>Live Demo</span>
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
        </div>

        {/* Direct switching across all 6 project worlds without returning to orbit */}
        <div className="relative mt-7 border-t border-slate-800/90 pt-4">
          <p className="mb-2.5 text-[9.5px] font-medium uppercase tracking-[0.22em] text-slate-400">
            Jump to another world
          </p>
          <div className="flex flex-wrap gap-1.5">
            {portfolioData.projects.map((p) => {
              const isCurrent = p.id === project.id
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSwitchProject(p)}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                    isCurrent
                      ? 'border-[#38bdf8]/60 bg-[#38bdf8]/15 text-[#bae6fd]'
                      : 'border-slate-700/75 bg-[#040814] text-slate-300/85 hover:border-[#38bdf8]/45 hover:text-white'
                  }`}
                >
                  {p.title}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
