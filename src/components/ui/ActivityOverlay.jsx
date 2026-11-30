import { useEffect, useRef, useState } from 'react'
import githubActivity from '../../data/githubActivity.json'
import {
  activityCounterRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export default function ActivityOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const [entered, setEntered] = useState(false)
  const headerRef = useRef(null)
  const counterValueRef = useRef(null)

  const isActivityActive =
    activeSection === 'activity' && selectedPlanet === null

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    let rafId = 0

    const syncHud = () => {
      if (headerRef.current) {
        const dist = Math.abs(scrollProgressRef.current - 0.75)
        const fade =
          dist <= 0.08
            ? 1
            : Math.max(0, Math.min(1, 1 - (dist - 0.08) / 0.055))
        headerRef.current.style.opacity = String(fade)
      }

      if (counterValueRef.current) {
        counterValueRef.current.textContent = String(
          activityCounterRef.current.count,
        )
      }

      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
    return () => cancelAnimationFrame(rafId)
  }, [])

  const showOverlay = entered && isActivityActive

  return (
    <div
      aria-hidden={!isActivityActive}
      className={`pointer-events-none fixed inset-x-0 top-0 z-10 select-none transition-opacity duration-500 ease-out ${
        showOverlay ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        ref={headerRef}
        className="mx-auto flex max-w-2xl flex-col items-center px-4 pt-24 text-center md:pt-[5.25rem]"
      >
        <p className="text-[10px] font-medium uppercase tracking-[0.32em] text-[#38bdf8] sm:text-[11px]">
          04 / ORBIT OF WORK
        </p>

        <div className="mt-1.5 flex items-baseline gap-2.5">
          <span
            ref={counterValueRef}
            className="text-2xl font-semibold tabular-nums tracking-[-0.02em] text-[#f8fafc] drop-shadow-[0_2px_12px_rgba(3,5,12,0.95)] sm:text-3xl"
          >
            0
          </span>
          <span className="text-[11px] font-normal uppercase tracking-[0.22em] text-slate-300/85">
            contributions in the last year
          </span>
        </div>

        <p className="mt-1 text-[10.5px] tracking-[0.14em] text-slate-400">
          Longest streak {githubActivity.longestStreak} days · Peak{' '}
          {githubActivity.busiestDay.count} on {githubActivity.busiestDay.date}
        </p>
      </div>
    </div>
  )
}
