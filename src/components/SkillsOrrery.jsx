import { useEffect, useMemo, useRef, useState } from 'react'
import { portfolioData } from '../data/portfolioData'
import { useOrreryStore } from '../store/useOrreryStore'
import { scrollProgressRef, usePortfolioStore } from '../store/usePortfolioStore'
import { spaceAudio } from '../utils/spaceAudio'

function CornerBrackets() {
  return (
    <>
      <span aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-2 w-2 border-t border-l border-[#E8E4DC]/35" />
      <span aria-hidden="true" className="pointer-events-none absolute top-0 right-0 h-2 w-2 border-t border-r border-[#E8E4DC]/35" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 h-2 w-2 border-b border-l border-[#E8E4DC]/35" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 h-2 w-2 border-b border-r border-[#E8E4DC]/35" />
    </>
  )
}

export default function SkillsOrrery() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const flyToProject = usePortfolioStore((state) => state.flyToProject)

  const hovered = useOrreryStore((state) => state.hovered)
  const locked = useOrreryStore((state) => state.locked)
  const toggleLocked = useOrreryStore((state) => state.toggleLocked)
  const unlock = useOrreryStore((state) => state.unlock)
  const reset = useOrreryStore((state) => state.reset)

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  const [entered, setEntered] = useState(false)
  const wrapperRef = useRef(null)

  const isSkillsActive = activeSection === 'skills' && selectedPlanet === null
  const activeSelection = locked || hovered
  const orrery = portfolioData.skillsOrrery

  const { nodeById, projectMap } = useMemo(() => {
    const nMap = new Map()
    orrery.languages.forEach((l) =>
      nMap.set(l.id, { ...l, kind: 'lang', categoryLabel: 'LANGUAGE', accent: '#E8F4FF' }),
    )
    orrery.sectors.forEach((sec) => {
      sec.nodes.forEach((n) =>
        nMap.set(n.id, {
          ...n,
          kind: 'skill',
          sectorId: sec.id,
          categoryLabel: sec.label === 'DATABASES' ? 'DATABASE' : sec.label,
          accent: sec.accent,
        }),
      )
    })
    orrery.deployment.nodes.forEach((d) =>
      nMap.set(d.id, {
        ...d,
        kind: 'deploy',
        categoryLabel: 'DEPLOY',
        accent: orrery.deployment.accent,
      }),
    )

    const pMap = new Map()
    portfolioData.projects.forEach((p) => pMap.set(p.id, p))
    return { nodeById: nMap, projectMap: pMap }
  }, [orrery])

  const selectedNode = activeSelection ? nodeById.get(activeSelection.id) : null

  const connectedLabels = useMemo(() => {
    if (!selectedNode) return []
    if (selectedNode.kind === 'lang') {
      return (selectedNode.connectsTo || []).map((id) => nodeById.get(id)?.name).filter(Boolean)
    }
    if (selectedNode.kind === 'skill') {
      return (selectedNode.languages || []).map((id) => nodeById.get(id)?.name).filter(Boolean)
    }
    if (selectedNode.kind === 'deploy') {
      return (selectedNode.connectsToSectors || [])
        .map((sid) => orrery.sectors.find((s) => s.id === sid)?.label)
        .filter(Boolean)
    }
    return []
  }, [selectedNode, nodeById, orrery.sectors])

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!isSkillsActive) {
      reset()
    }
  }, [isSkillsActive, reset])

  useEffect(() => {
    if (!locked) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') unlock()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [locked, unlock])

  useEffect(() => {
    let rafId = 0
    const sync = () => {
      if (wrapperRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.2)
        const fade = dist <= 0.055 ? 1 : Math.max(0, Math.min(1, 1 - (dist - 0.055) / 0.045))
        wrapperRef.current.style.opacity = isSkillsActive && entered ? fade.toFixed(3) : '0'
      }
      rafId = requestAnimationFrame(sync)
    }
    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isSkillsActive, entered])

  const interactive = isSkillsActive && entered

  const handleProjectClick = (projectId) => {
    spaceAudio.playChime(587, 0.35)
    unlock()
    flyToProject(projectId)
  }

  return (
    <div
      ref={wrapperRef}
      aria-hidden={!isSkillsActive}
      className="pointer-events-none fixed inset-0 z-10 flex flex-col select-none transition-opacity duration-500 ease-out"
      style={{ opacity: 0 }}
    >
      {/* Minimal Top Centered Header */}
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-[7.5rem] text-center sm:pt-[4.85rem]">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#F8FAFC] sm:text-2xl md:text-[1.75rem]">
          My Universe of Skills
        </h2>
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.26em] text-[#E8E4DC]/65 sm:text-[10.5px]">
          {isMobile ? 'TAP A SKILL TO TRACE STACK' : 'HOVER A STAR TO TRACE STACK'}
        </p>
      </div>

      {/* MOBILE FALLBACK (< 768px): Clean stacked telemetry layout */}
      {isMobile && (
        <div
          className={`mx-auto mt-3 w-full max-w-md flex-1 space-y-3 overflow-y-auto px-4 pb-28 ${interactive ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
        >
          <section className="rounded-xl border border-white/10 bg-[#040814]/82 p-3 backdrop-blur-md">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[#E8F4FF]/85">
              // LANGUAGES
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orrery.languages.map((lang) => {
                const isSelected = activeSelection?.id === lang.id
                return (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => {
                      spaceAudio.playChime(528, 0.22)
                      toggleLocked({ kind: 'lang', id: lang.id })
                    }}
                    className="cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px]"
                    style={{
                      borderColor: isSelected ? '#E8F4FF' : 'rgba(232,244,255,0.28)',
                      backgroundColor: isSelected ? 'rgba(232,244,255,0.14)' : 'rgba(8,14,28,0.8)',
                      color: '#F8FAFF',
                    }}
                  >
                    {lang.name}
                  </button>
                )
              })}
            </div>
          </section>

          {orrery.sectors.map((sector) => (
            <section
              key={sector.id}
              className="rounded-xl border border-white/10 bg-[#040814]/82 p-3 backdrop-blur-md"
            >
              <div
                className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em]"
                style={{ color: sector.accent }}
              >
                  // {sector.label}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sector.nodes.map((node) => {
                  const isSelected = activeSelection?.id === node.id
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => {
                        spaceAudio.playChime(528, 0.22)
                        toggleLocked({ kind: 'skill', id: node.id })
                      }}
                      className="cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px]"
                      style={{
                        borderColor: isSelected ? sector.accent : `${sector.accent}44`,
                        backgroundColor: isSelected ? `${sector.accent}22` : 'rgba(8,14,28,0.8)',
                        color: '#F1F5F9',
                      }}
                    >
                      {node.name}
                    </button>
                  )
                })}
              </div>
            </section>
          ))}

          <section className="rounded-xl border border-white/10 bg-[#040814]/82 p-3 backdrop-blur-md">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[#7B93FF]/85">
              // DEPLOY
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orrery.deployment.nodes.map((dep) => {
                const isSelected = activeSelection?.id === dep.id
                return (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() => {
                      spaceAudio.playChime(528, 0.22)
                      toggleLocked({ kind: 'deploy', id: dep.id })
                    }}
                    className="cursor-pointer rounded-sm border px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.12em]"
                    style={{
                      borderColor: isSelected ? '#7B93FF' : 'rgba(123,147,255,0.32)',
                      backgroundColor: isSelected ? 'rgba(123,147,255,0.15)' : 'rgba(8,14,28,0.8)',
                      color: isSelected ? '#EEF2FF' : '#C7D2FE',
                    }}
                  >
                    {dep.name}
                  </button>
                )
              })}
            </div>
          </section>
        </div>
      )}

      {/* Sleek Bottom-Right Telemetry Readout Card (populates when a 3D star is hovered/locked) */}
      {selectedNode && (
        <aside
          aria-live="polite"
          data-testid="orrery-readout"
          className={`fixed right-4 bottom-4 z-30 w-[calc(100vw-2rem)] max-w-[320px] rounded-sm border border-[#CFE6FF]/20 bg-[#03050C]/90 px-4 py-3 backdrop-blur-md sm:right-6 sm:bottom-6 sm:w-[310px] ${interactive ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
        >
          <CornerBrackets />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: selectedNode.accent }}
              />
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-[#F8FAFC]">
                {selectedNode.name}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {locked?.id === selectedNode.id && (
                <button
                  type="button"
                  onClick={unlock}
                  className="cursor-pointer font-mono text-[8.5px] uppercase tracking-[0.18em] text-[#E8F4FF] hover:text-white"
                  title="Unlock selection"
                >
                  PINNED ×
                </button>
              )}
              <span
                className="rounded-sm border px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.18em]"
                style={{
                  borderColor: `${selectedNode.accent}55`,
                  color: selectedNode.accent,
                }}
              >
                {selectedNode.categoryLabel}
              </span>
            </div>
          </div>

          <p className="mt-1.5 text-[11.5px] leading-snug text-slate-300">
            {selectedNode.detail}
          </p>

          {connectedLabels.length > 0 && (
            <div className="mt-2 border-t border-white/10 pt-1.5 font-mono text-[9.5px] tracking-[0.06em] text-[#E8E4DC]/65">
              <span className="uppercase tracking-[0.16em] text-[#E8E4DC]/45">LINKS: </span>
              {connectedLabels.join(' · ')}
            </div>
          )}

          {(selectedNode.projects?.length ?? 0) > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
              {selectedNode.projects.map((pid) => {
                const proj = projectMap.get(pid)
                if (!proj) return null
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => handleProjectClick(pid)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#5CC8FF]/40 bg-[#081226]/90 px-2.5 py-0.5 font-mono text-[10px] text-[#CBEBFF] transition-colors hover:border-[#5CC8FF] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#5CC8FF]"
                  >
                    <span>{proj.title}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                )
              })}
            </div>
          )}
        </aside>
      )}
    </div>
  )
}
