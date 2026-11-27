import { useEffect, useRef } from 'react'
import { liveHoldProgressRef, usePortfolioStore } from '../../store/usePortfolioStore'

export default function Act1Overlay() {
  const isMuted = usePortfolioStore((state) => state.isMuted)
  const toggleMuted = usePortfolioStore((state) => state.toggleMuted)
  const skipIntro = usePortfolioStore((state) => state.skipIntro)

  const promptGroupRef = useRef(null)
  const progressBarRef = useRef(null)

  useEffect(() => {
    let rafId = 0

    const syncHud = () => {
      const p = liveHoldProgressRef.current
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${p})`
      }
      if (promptGroupRef.current) {
        const fadeOut = p >= 0.995 ? 0 : 1
        promptGroupRef.current.style.opacity = String(fadeOut)
      }
      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
    return () => cancelAnimationFrame(rafId)
  }, [])

  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none">
      {/* Top-right utility bar */}
      <div className="pointer-events-auto absolute top-5 right-5 flex items-center gap-4 sm:top-8 sm:right-9 sm:gap-6">
        <button
          type="button"
          onClick={toggleMuted}
          aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
          aria-pressed={!isMuted}
          className="flex h-10 w-10 items-center justify-center rounded-full text-slate-300 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
        >
          {isMuted ? (
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M11 5 6 9H2v6h4l5 4V5Z" />
              <path d="m22 9-6 6" />
              <path d="m16 9 6 6" />
            </svg>
          ) : (
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M11 5 6 9H2v6h4l5 4V5Z" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          )}
        </button>

        <button
          type="button"
          onClick={skipIntro}
          className="px-2 py-2.5 text-[11px] font-normal uppercase tracking-[0.24em] text-slate-300 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-xs"
        >
          Skip Intro
        </button>
      </div>

      {/* Centered editorial prompt & hairline progress below the star */}
      <div
        ref={promptGroupRef}
        className="absolute top-[63%] left-1/2 flex -translate-x-1/2 flex-col items-center gap-3.5 transition-opacity duration-500"
      >
        <p className="whitespace-nowrap text-[11px] font-light uppercase tracking-[0.34em] text-slate-300 sm:text-xs">
          Hold to Ignite
        </p>
        <div
          aria-hidden="true"
          className="h-[1.5px] w-36 overflow-hidden bg-slate-200/20 sm:w-44"
        >
          <div
            ref={progressBarRef}
            className="h-full w-full origin-left bg-[#38bdf8] will-change-transform"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>
    </div>
  )
}
