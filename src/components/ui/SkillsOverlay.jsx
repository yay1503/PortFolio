import { useEffect, useRef, useState } from 'react'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export default function SkillsOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const [entered, setEntered] = useState(false)
  const headerRef = useRef(null)

  const isSkillsActive = activeSection === 'skills' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncScrollFade = () => {
      if (headerRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.25)
        const fade = dist <= 0.07 ? 1 : Math.max(0, Math.min(1, 1 - (dist - 0.07) / 0.06))
        headerRef.current.style.opacity = String(fade)
      }
      rafId = requestAnimationFrame(syncScrollFade)
    }

    rafId = requestAnimationFrame(syncScrollFade)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showHeader = entered && isSkillsActive

  return (
    <div
      aria-hidden={!isSkillsActive}
      className={`pointer-events-none fixed inset-x-0 top-0 z-10 select-none transition-opacity duration-700 ease-out ${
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
  )
}
