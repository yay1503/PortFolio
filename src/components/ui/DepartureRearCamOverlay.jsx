import { useEffect, useRef } from 'react'
import {
  departureProgressRef,
  homeGalaxyScreenRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

import { DEPARTURE_PHASES } from '../../utils/departureTimeline'

export default function DepartureRearCamOverlay() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const rootRef = useRef(null)
  const lineRef = useRef(null)
  const ringRef = useRef(null)
  const labelRef = useRef(null)

  const isEligible = act === 5 && activeSection === 'contact' && selectedPlanet === null

  useEffect(() => {
    let rafId = 0

    const sync = () => {
      const dep = isEligible ? departureProgressRef.current : 0
      const u = isEligible ? scrollProgressRef.current : 0
      const active = isEligible && u >= 0.99 && dep >= DEPARTURE_PHASES.REAR_CAM[0] && dep < DEPARTURE_PHASES.REAR_CAM[1]

      if (rootRef.current) {
        rootRef.current.style.opacity = active ? '1' : '0'
        rootRef.current.style.visibility = active ? 'visible' : 'hidden'
      }

      const gal = homeGalaxyScreenRef.current
      if (active && gal.visible && lineRef.current && ringRef.current && labelRef.current) {
        const gx = gal.x
        const gy = gal.y
        const ex = gx - 42
        const ey = gy - 30
        const tx = ex - 54

        ringRef.current.setAttribute('cx', gx.toFixed(1))
        ringRef.current.setAttribute('cy', gy.toFixed(1))
        lineRef.current.setAttribute(
          'points',
          `${(gx - 8).toFixed(1)},${(gy - 6).toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)} ${tx.toFixed(1)},${ey.toFixed(1)}`,
        )
        labelRef.current.setAttribute('x', (tx - 6).toFixed(1))
        labelRef.current.setAttribute('y', (ey + 3.5).toFixed(1))
      }

      rafId = requestAnimationFrame(sync)
    }

    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isEligible])

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 select-none overflow-hidden"
      style={{ opacity: 0, visibility: 'hidden' }}
    >
      {/* Very faint horizontal sensor scanlines */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to bottom, rgba(255,255,255,0.032) 0px, rgba(255,255,255,0.032) 1px, transparent 1px, transparent 3px)',
          opacity: 0.65,
        }}
      />

      {/* Minimal corner telemetry label cleanly cleared below Top-Left HUD */}
      <div className="pointer-events-none absolute left-4 top-[calc(7vh+86px)] flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-[#CFE6FF]/75 sm:left-8">
        <span className="h-1.5 w-1.5 rounded-full bg-[#FFB347]/80" />
        <span>REAR CAM · OPT-02</span>
      </div>

      {/* Crisp hairline callout pointing to distant spiral galaxy labelled HOME */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        <circle
          ref={ringRef}
          cx="520"
          cy="450"
          r="9"
          fill="none"
          stroke="rgba(207, 230, 255, 0.45)"
          strokeWidth="0.9"
        />
        <polyline
          ref={lineRef}
          points="512,444 478,420 424,420"
          fill="none"
          stroke="rgba(207, 230, 255, 0.6)"
          strokeWidth="0.9"
        />
        <text
          ref={labelRef}
          x="418"
          y="423.5"
          textAnchor="end"
          fill="rgba(235, 244, 255, 0.85)"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
          fontSize="10"
          letterSpacing="3"
        >
          HOME
        </text>
      </svg>
    </div>
  )
}
