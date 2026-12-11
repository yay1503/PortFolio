import { useEffect, useRef } from 'react'
import {
  ringReplayHudRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export default function PlungeRingHud() {
  const act = usePortfolioStore((state) => state.act)
  const labelRef = useRef(null)

  useEffect(() => {
    const el = labelRef.current
    if (!el || act !== 5) return

    let rafId = 0
    const syncHud = () => {
      const hud = ringReplayHudRef.current
      if (!hud.visible || hud.opacity <= 0.01) {
        el.style.opacity = '0'
      } else {
        el.style.opacity = hud.opacity.toFixed(3)
        el.style.top = `${hud.topPx.toFixed(1)}px`
        el.style.color = hud.color
        el.style.textShadow = `0 0 18px ${hud.color}99, 0 2px 12px rgba(2, 3, 10, 0.95)`
        if (el.textContent !== hud.label) {
          el.textContent = hud.label
        }
      }
      rafId = requestAnimationFrame(syncHud)
    }

    rafId = requestAnimationFrame(syncHud)
    return () => cancelAnimationFrame(rafId)
  }, [act])

  if (act !== 5) return null

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 select-none"
    >
      <div
        ref={labelRef}
        data-testid="ring-replay-label"
        className="fixed left-1/2 -translate-x-1/2 -translate-y-1/2 text-xs font-semibold uppercase tracking-[0.42em] sm:text-sm"
        style={{ opacity: 0, top: '96px' }}
      />
    </div>
  )
}
