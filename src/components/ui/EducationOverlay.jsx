import { useEffect, useRef, useState } from 'react'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export default function EducationOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const [entered, setEntered] = useState(false)
  const headerRef = useRef(null)

  const isEducationActive =
    activeSection === 'education' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncScrollFade = () => {
      if (headerRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.8)
        const fade =
          dist <= 0.06
            ? 1
            : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))
        headerRef.current.style.opacity = String(fade)
      }
      rafId = requestAnimationFrame(syncScrollFade)
    }

    rafId = requestAnimationFrame(syncScrollFade)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showHeader = entered && isEducationActive

  return (
    <div
      aria-hidden={!isEducationActive}
      className={`pointer-events-none fixed inset-x-0 top-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showHeader ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        ref={headerRef}
        className="mx-auto flex max-w-2xl flex-col items-center px-4 pt-24 text-center md:pt-[5.25rem]"
      >
        <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
          05 / EDUCATION
        </p>
        <p className="mt-1.5 text-xs font-normal tracking-[0.14em] text-slate-300/85 sm:text-[13px]">
          From school foundations to IIT Jodhpur
        </p>
      </div>
    </div>
  )
}
