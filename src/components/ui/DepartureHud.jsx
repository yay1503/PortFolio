import { useEffect, useRef } from 'react'
import {
  departureProgressRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

export default function DepartureHud() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const skipToContact = usePortfolioStore((state) => state.skipToContact)
  const stepDepartureBack = usePortfolioStore((state) => state.stepDepartureBack)

  const topBarRef = useRef(null)
  const bottomBarRef = useRef(null)
  const controlsWrapRef = useRef(null)
  const backBtnRef = useRef(null)
  const skipBtnRef = useRef(null)

  const isEligible = act === 5 && activeSection === 'contact' && selectedPlanet === null

  useEffect(() => {
    let rafId = 0

    const sync = () => {
      const p = isEligible ? departureProgressRef.current : 0
      const u = isEligible ? scrollProgressRef.current : 0

      // Phase 1 Wake (0.00 -> 0.07): slide in 7vh letterbox bars cleanly & reversibly
      const barT = u >= 0.96 ? Math.max(0, Math.min(1, p / 0.07)) : 0
      const barEase = barT * barT * (3 - 2 * barT)

      if (topBarRef.current) {
        topBarRef.current.style.transform = `translate3d(0, ${((barEase - 1) * 100).toFixed(2)}%, 0)`
        topBarRef.current.style.opacity = barEase > 0.005 ? '1' : '0'
      }
      if (bottomBarRef.current) {
        bottomBarRef.current.style.transform = `translate3d(0, ${((1 - barEase) * 100).toFixed(2)}%, 0)`
        bottomBarRef.current.style.opacity = barEase > 0.005 ? '1' : '0'
      }

      // Small, always-accessible "Back ↑" and "Skip to contact" controls once departureProgress > 0.02
      const controlsFade = isEligible && p > 0.02 ? Math.min(1, (p - 0.02) / 0.04) : 0
      const controlsActive = controlsFade > 0.08
      if (controlsWrapRef.current) {
        controlsWrapRef.current.style.opacity = controlsFade.toFixed(3)
        controlsWrapRef.current.style.transform = `translate3d(0, ${((1 - controlsFade) * 8).toFixed(2)}px, 0)`
      }
      if (backBtnRef.current) {
        backBtnRef.current.style.pointerEvents = controlsActive ? 'auto' : 'none'
      }
      if (skipBtnRef.current) {
        skipBtnRef.current.style.pointerEvents = controlsActive ? 'auto' : 'none'
      }

      rafId = requestAnimationFrame(sync)
    }

    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isEligible])

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40 select-none overflow-hidden"
      aria-hidden={!isEligible}
    >
      {/* Top cinematic letterbox bar (~7% viewport height) */}
      <div
        ref={topBarRef}
        className="pointer-events-none fixed inset-x-0 top-0 h-[7vh] bg-black"
        style={{ transform: 'translate3d(0, -100%, 0)', opacity: 0 }}
      />

      {/* Bottom cinematic letterbox bar (~7% viewport height) */}
      <div
        ref={bottomBarRef}
        className="pointer-events-none fixed inset-x-0 bottom-0 h-[7vh] bg-black"
        style={{ transform: 'translate3d(0, 100%, 0)', opacity: 0 }}
      />

      {/* Small Back ↑ & Skip to contact controls visible inside bottom bar / margin when departureProgress > 0.02 */}
      <div
        ref={controlsWrapRef}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex h-[7vh] items-center justify-center gap-3"
        style={{ opacity: 0 }}
      >
        <button
          ref={backBtnRef}
          type="button"
          data-testid="departure-back-btn"
          onClick={() => {
            spaceAudio.playChime(440, 0.25)
            stepDepartureBack()
          }}
          className="pointer-events-none cursor-pointer rounded-full border border-slate-400/25 bg-[#040712]/75 px-3.5 py-1 text-[10px] font-medium uppercase tracking-[0.2em] text-slate-300/90 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/55 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
        >
          Back ↑
        </button>
        <button
          ref={skipBtnRef}
          type="button"
          data-testid="departure-skip-btn"
          onClick={() => {
            spaceAudio.playChime(587, 0.35)
            skipToContact()
          }}
          className="pointer-events-none cursor-pointer rounded-full border border-slate-400/25 bg-[#040712]/75 px-3.5 py-1 text-[10px] font-medium uppercase tracking-[0.2em] text-slate-300/90 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/55 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
        >
          Skip to contact
        </button>
      </div>
    </div>
  )
}
