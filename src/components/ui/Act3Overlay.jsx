import { useEffect, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import { usePortfolioStore } from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

export default function Act3Overlay() {
  const act = usePortfolioStore((state) => state.act)
  const isMuted = usePortfolioStore((state) => state.isMuted)
  const toggleMuted = usePortfolioStore((state) => state.toggleMuted)
  const setAct = usePortfolioStore((state) => state.setAct)

  const [showRole, setShowRole] = useState(false)
  const [showCta, setShowCta] = useState(false)
  const [unmountedAfterFade, setUnmountedAfterFade] = useState(false)

  useEffect(() => {
    // Fade in role ~1.2s after "JAY PATIL" forms, followed by CTA
    const roleTimer = setTimeout(() => setShowRole(true), 2200)
    const ctaTimer = setTimeout(() => setShowCta(true), 2650)

    return () => {
      clearTimeout(roleTimer)
      clearTimeout(ctaTimer)
    }
  }, [])

  useEffect(() => {
    if (act !== 4) return undefined
    const hideTimer = setTimeout(() => setUnmountedAfterFade(true), 380)
    return () => clearTimeout(hideTimer)
  }, [act])

  if (unmountedAfterFade) {
    return null
  }

  const isDeparting = act >= 4

  const handleToggleAudio = () => {
    if (isDeparting) return
    const nextMuted = !usePortfolioStore.getState().isMuted
    toggleMuted()
    spaceAudio.setMuted(nextMuted)
  }

  const handleTravel = () => {
    if (isDeparting) return
    spaceAudio.playChime(528, 0.7)
    setAct(4)
  }

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-10 select-none transition-opacity duration-[350ms] ease-out ${
        isDeparting ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Top-right audio toggle */}
      <div
        className={`absolute top-5 right-5 sm:top-8 sm:right-9 ${
          isDeparting ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
      >
        <button
          type="button"
          onClick={handleToggleAudio}
          aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
          aria-pressed={!isMuted}
          disabled={isDeparting}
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
      </div>

      {/* Role and pulsing CTA centered below stardust name */}
      <div className="absolute top-[62%] left-1/2 flex w-full max-w-md -translate-x-1/2 flex-col items-center gap-6 px-6 text-center sm:top-[64%] sm:gap-7">
        <p
          className={`text-[11px] font-light uppercase tracking-[0.34em] text-slate-300 transition-all duration-700 sm:text-xs ${
            showRole ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
          }`}
        >
          {portfolioData.hero.role}
        </p>

        <div
          className={`transition-all duration-700 ${
            showCta && !isDeparting
              ? 'pointer-events-auto translate-y-0 opacity-100'
              : showCta
                ? 'pointer-events-none translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-2 opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={handleTravel}
            disabled={isDeparting}
            className="animate-[ctaPulse_3.2s_ease-in-out_infinite] rounded-full border border-[#38bdf8]/40 bg-[#03050c]/45 px-7 py-3 text-[11px] font-normal uppercase tracking-[0.28em] text-slate-100 transition-colors duration-200 hover:border-[#38bdf8]/85 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-xs"
          >
            {portfolioData.hero.cta}
          </button>
        </div>
      </div>
    </div>
  )
}
