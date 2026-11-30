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
  const legendRef = useRef(null)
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
      const dist = Math.abs(scrollProgressRef.current - 0.75)
      const fade =
        dist <= 0.08
          ? 1
          : Math.max(0, Math.min(1, 1 - (dist - 0.08) / 0.055))

      if (headerRef.current) {
        headerRef.current.style.opacity = String(fade)
      }
      if (legendRef.current) {
        legendRef.current.style.opacity = String(fade)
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
        className="mx-auto flex max-w-2xl flex-col items-center px-4 pt-28 text-center md:pt-[6.75rem]"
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
          <span className="text-[11px] font-normal uppercase tracking-[0.22em] text-slate-200/90">
            contributions in the last year
          </span>
        </div>

        <p className="mt-1.5 text-[11px] tracking-[0.06em] text-slate-300/80">
          365 days of GitHub activity · Outer edge: 1 year ago → Center: Today
        </p>
      </div>

      {/* Minimal Bottom-Left Visual Key */}
      <div
        ref={legendRef}
        className="fixed bottom-6 left-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] tracking-[0.08em] text-slate-300/85 sm:bottom-8 sm:left-9"
      >
        <span className="inline-flex items-center gap-1.5">
          <svg
            width="6"
            height="6"
            viewBox="0 0 6 6"
            aria-hidden="true"
            className="text-slate-500"
          >
            <circle cx="3" cy="3" r="2" fill="currentColor" />
          </svg>
          <span>Quiet day</span>
        </span>
        <span aria-hidden="true" className="text-slate-600">
          |
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg
            width="10"
            height="10"
            viewBox="0 0 12 12"
            aria-hidden="true"
            className="text-[#38bdf8]"
          >
            <path
              d="M6 0.5L7.1 4.9L11.5 6L7.1 7.1L6 11.5L4.9 7.1L0.5 6L4.9 4.9L6 0.5Z"
              fill="currentColor"
            />
          </svg>
          <span>Active commit day</span>
        </span>
        <span aria-hidden="true" className="text-slate-600">
          |
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg
            width="14"
            height="4"
            viewBox="0 0 14 4"
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id="streakKeyGrad"
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="2"
                x2="14"
                y2="2"
              >
                <stop offset="0%" stopColor="#7c3aed" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
            </defs>
            <line
              x1="0"
              y1="2"
              x2="14"
              y2="2"
              stroke="url(#streakKeyGrad)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          <span>Streak</span>
        </span>
      </div>
    </div>
  )
}
