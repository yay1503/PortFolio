import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const BEACON_TS = [0.16, 0.39, 0.62, 0.84]

export default function ExperienceOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const [entered, setEntered] = useState(false)
  const [nearestIdx, setNearestIdx] = useState(1)
  const headerRef = useRef(null)
  const nearestIdxRef = useRef(1)

  const isExperienceActive =
    activeSection === 'experience' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncScroll = () => {
      const u = scrollProgressRef.current
      if (headerRef.current) {
        const dist = Math.abs(u - 0.75)
        const fade =
          dist <= 0.08
            ? 1
            : Math.max(0, Math.min(1, 1 - (dist - 0.08) / 0.055))
        headerRef.current.style.opacity = String(fade)
      }

      // Track nearest milestone index for compact mobile card fallback
      const shipT = Math.max(0, Math.min(1, (u - 0.68) / 0.13))
      let bestIdx = 0
      let bestDist = Infinity
      for (let i = 0; i < BEACON_TS.length; i++) {
        const d = Math.abs(shipT - BEACON_TS[i])
        if (d < bestDist) {
          bestDist = d
          bestIdx = i
        }
      }
      if (bestIdx !== nearestIdxRef.current) {
        nearestIdxRef.current = bestIdx
        setNearestIdx(bestIdx)
      }

      rafId = requestAnimationFrame(syncScroll)
    }

    rafId = requestAnimationFrame(syncScroll)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showOverlay = entered && isExperienceActive
  const activeMilestone = portfolioData.milestones[nearestIdx]

  return (
    <div
      aria-hidden={!isExperienceActive}
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showOverlay ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        ref={headerRef}
        className="mx-auto flex h-full max-w-2xl flex-col items-center justify-between px-4 pt-24 pb-6 text-center md:justify-start md:pt-[5.25rem]"
      >
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
            04 / EXPERIENCE
          </p>
          <p className="mt-1.5 text-xs font-normal tracking-[0.16em] text-slate-300/85 sm:text-[13px]">
            Scroll to pilot along milestones
          </p>
        </div>

        {/* Clean single-card milestone readout on small portrait viewports */}
        {activeMilestone && (
          <article className="w-full rounded-2xl border border-slate-200/10 bg-[#03050c]/86 px-5 py-4 text-left shadow-2xl backdrop-blur-md md:hidden">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#38bdf8]">
                {activeMilestone.date}
              </span>
              <span className="text-[10px] tracking-[0.04em] text-slate-400">
                {activeMilestone.role}
              </span>
            </div>
            <h3 className="mt-1.5 text-sm font-semibold text-[#f8fafc]">
              {activeMilestone.title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">
              {activeMilestone.achievement}
            </p>
          </article>
        )}
      </div>
    </div>
  )
}
