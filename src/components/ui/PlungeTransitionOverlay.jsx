import { useEffect, useRef } from 'react'
import {
  plungeProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export default function PlungeTransitionOverlay() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const whiteOutRef = useRef(null)
  const blackOutRef = useRef(null)

  useEffect(() => {
    const whiteEl = whiteOutRef.current
    const blackEl = blackOutRef.current
    if (!whiteEl || !blackEl) return

    if (act !== 5 || activeSection !== 'contact') {
      whiteEl.style.opacity = '0'
      blackEl.style.opacity = '0'
      return
    }

    let rafId = 0
    const syncOverlay = () => {
      const p = plungeProgressRef.current

      if (p < 0.66) {
        whiteEl.style.opacity = '0'
        blackEl.style.opacity = '0'
      } else if (p < 0.70) {
        // Single slow, smooth white-out swell (0.66 -> 0.685) holding at 1.0 until the 0.70 cut
        const t = Math.max(0, Math.min(1, (p - 0.66) / (0.685 - 0.66)))
        const smooth = t * t * (3 - 2 * t)
        whiteEl.style.opacity = smooth.toFixed(4)
        blackEl.style.opacity = '0'
      } else {
        // Crisp hard cut to pure #000000 silence at 0.70
        whiteEl.style.opacity = '0'
        blackEl.style.opacity = '1'
      }

      rafId = requestAnimationFrame(syncOverlay)
    }

    rafId = requestAnimationFrame(syncOverlay)
    return () => {
      cancelAnimationFrame(rafId)
      whiteEl.style.opacity = '0'
      blackEl.style.opacity = '0'
    }
  }, [act, activeSection])

  if (act !== 5) return null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-40">
      <div
        ref={whiteOutRef}
        data-testid="plunge-whiteout"
        className="pointer-events-none fixed inset-0 bg-white"
        style={{ opacity: 0 }}
      />
      <div
        ref={blackOutRef}
        data-testid="plunge-blackout"
        className="pointer-events-none fixed inset-0 bg-black"
        style={{ opacity: 0 }}
      />
    </div>
  )
}
