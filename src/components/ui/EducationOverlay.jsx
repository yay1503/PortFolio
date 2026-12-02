import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  educationMissionRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const TARGET_CGPA =
  portfolioData.education.find((e) => e.id === 'iit-jodhpur')?.cgpa ?? 8.85
const CGPA_SCALE =
  portfolioData.education.find((e) => e.id === 'iit-jodhpur')?.cgpaScale ?? 10

export default function EducationOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const [entered, setEntered] = useState(false)
  const headerRef = useRef(null)
  const cgpaWrapRef = useRef(null)
  const cgpaValueRef = useRef(null)

  const isEducationActive =
    activeSection === 'education' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncHud = () => {
      const dist = Math.abs(scrollProgressRef.current - 0.8)
      const fade =
        dist <= 0.06
          ? 1
          : Math.max(0, Math.min(1, 1 - (dist - 0.06) / 0.05))

      if (headerRef.current) {
        headerRef.current.style.opacity = String(fade)
      }

      const { docked, cgpa } = educationMissionRef.current
      if (cgpaWrapRef.current) {
        cgpaWrapRef.current.style.opacity = docked ? String(fade) : '0'
        cgpaWrapRef.current.style.transform = docked
          ? 'translate3d(0, 0, 0)'
          : 'translate3d(0, 6px, 0)'
      }
      if (cgpaValueRef.current) {
        cgpaValueRef.current.textContent = cgpa.toFixed(2)
      }

      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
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

        {/* Live CGPA count-up revealed as starship docks at IIT Jodhpur */}
        <div
          ref={cgpaWrapRef}
          style={{ opacity: 0 }}
          className="mt-3 inline-flex items-baseline gap-2.5 rounded-full border border-[#f59e0b]/40 bg-[#03050c]/82 px-4 py-1.5 backdrop-blur-md transition-all duration-500 ease-out"
        >
          <span className="text-[9.5px] font-medium uppercase tracking-[0.22em] text-[#fde68a]">
            IIT Jodhpur CGPA
          </span>
          <span className="text-sm font-semibold tabular-nums text-[#f8fafc] sm:text-base">
            <span ref={cgpaValueRef}>{TARGET_CGPA.toFixed(2)}</span>
            <span className="ml-1 text-[11px] font-normal text-slate-400">
              / {CGPA_SCALE}
            </span>
          </span>
        </div>
      </div>
    </div>
  )
}
