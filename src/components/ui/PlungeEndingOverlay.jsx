import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  plungeProgressRef,
  prefersReducedMotion,
  replayReturnActiveRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { plungeAudio } from '../../utils/plungeAudio'
import { spaceAudio } from '../../utils/spaceAudio'

const ENDING_TITLE = 'TRANSMISSION ENDED'

export default function PlungeEndingOverlay() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const replayTransmission = usePortfolioStore(
    (state) => state.replayTransmission,
  )

  const [copied, setCopied] = useState(false)

  const sigWrapRef = useRef(null)
  const bar1Ref = useRef(null)
  const bar2Ref = useRef(null)
  const bar3Ref = useRef(null)
  const sigTextRef = useRef(null)

  const titleWrapRef = useRef(null)
  const titleTextRef = useRef(null)
  const caretRef = useRef(null)
  const actionsWrapRef = useRef(null)
  const copyTimerRef = useRef(null)

  const contact = portfolioData.contact
  const githubDisplay = contact.github.replace(/^https?:\/\//, '')
  const isContactActive = activeSection === 'contact' && selectedPlanet === null

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    let rafId = 0

    const setBarState = (el, active, warn = false) => {
      if (!el) return
      el.style.opacity = active ? '1' : '0.22'
      el.style.backgroundColor = active
        ? warn
          ? '#FFB347'
          : '#38bdf8'
        : '#334155'
    }

    const syncEndingHud = (now) => {
      const p = plungeProgressRef.current
      const reduced = prefersReducedMotion()
      const active =
        act === 5 && isContactActive && !replayReturnActiveRef.current

      if (!active || p < 0.74) {
        if (sigWrapRef.current) sigWrapRef.current.style.opacity = '0'
        if (titleWrapRef.current) titleWrapRef.current.style.opacity = '0'
        if (actionsWrapRef.current) {
          actionsWrapRef.current.style.opacity = '0'
          actionsWrapRef.current.style.pointerEvents = 'none'
        }
        rafId = requestAnimationFrame(syncEndingHud)
        return
      }

      // 1. Signal-strength bars flickering down 3 -> 1 -> 0 (SIGNAL LOST) across 0.76 -> 0.84
      if (sigWrapRef.current) {
        const sigFade = reduced
          ? 1
          : Math.max(0, Math.min(1, (p - 0.75) / 0.03))
        sigWrapRef.current.style.opacity = sigFade.toFixed(3)

        if (reduced || p >= 0.825) {
          setBarState(bar1Ref.current, false)
          setBarState(bar2Ref.current, false)
          setBarState(bar3Ref.current, false)
          if (sigTextRef.current) {
            sigTextRef.current.textContent = 'SIGNAL LOST'
            sigTextRef.current.style.color = 'rgba(248, 113, 113, 0.82)'
          }
        } else if (p < 0.79) {
          const flicker3 = Math.sin(now * 0.025) > -0.2
          setBarState(bar1Ref.current, true)
          setBarState(bar2Ref.current, true)
          setBarState(bar3Ref.current, flicker3)
          if (sigTextRef.current) {
            sigTextRef.current.textContent = 'WEAK SIGNAL'
            sigTextRef.current.style.color = 'rgba(148, 163, 184, 0.85)'
          }
        } else {
          const flicker1 = Math.sin(now * 0.035) > 0.1
          setBarState(bar1Ref.current, flicker1, true)
          setBarState(bar2Ref.current, false)
          setBarState(bar3Ref.current, false)
          if (sigTextRef.current) {
            sigTextRef.current.textContent = 'SIGNAL FADING'
            sigTextRef.current.style.color = 'rgba(255, 179, 71, 0.85)'
          }
        }
      }

      // 2. "TRANSMISSION ENDED" types in cleanly across 0.84 -> 0.92 centered below the 7% Black Hole
      if (titleWrapRef.current && titleTextRef.current) {
        const titleFade = reduced
          ? 1
          : Math.max(0, Math.min(1, (p - 0.835) / 0.02))
        titleWrapRef.current.style.opacity = titleFade.toFixed(3)
        const typeProgress = reduced
          ? 1
          : Math.max(0, Math.min(1, (p - 0.84) / 0.078))
        const chars = Math.min(
          ENDING_TITLE.length,
          Math.floor(typeProgress * ENDING_TITLE.length + 0.02),
        )
        const nextText = ENDING_TITLE.slice(0, chars)
        if (titleTextRef.current.textContent !== nextText) {
          titleTextRef.current.textContent = nextText
        }
        if (caretRef.current) {
          const typingNow = !reduced && typeProgress > 0 && typeProgress < 0.99
          caretRef.current.style.opacity = typingNow
            ? Math.sin(now * 0.012) > 0
              ? '1'
              : '0'
            : '0'
        }
      }

      // 3. Final Email, GitHub, and Replay transmission controls fade in across 0.92 -> 1.00
      if (actionsWrapRef.current) {
        const linksT = reduced
          ? 1
          : Math.max(0, Math.min(1, (p - 0.92) / 0.06))
        const ease = linksT * linksT * (3 - 2 * linksT)
        actionsWrapRef.current.style.opacity = ease.toFixed(3)
        actionsWrapRef.current.style.transform = `translate3d(0, ${((1 - ease) * 10).toFixed(2)}px, 0)`
        actionsWrapRef.current.style.pointerEvents = ease > 0.35 ? 'auto' : 'none'
      }

      rafId = requestAnimationFrame(syncEndingHud)
    }

    rafId = requestAnimationFrame(syncEndingHud)
    return () => cancelAnimationFrame(rafId)
  }, [act, isContactActive])

  const handleCopyEmail = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(contact.email)
      } else {
        const tempInput = document.createElement('textarea')
        tempInput.value = contact.email
        tempInput.setAttribute('readonly', '')
        tempInput.style.position = 'absolute'
        tempInput.style.left = '-9999px'
        document.body.appendChild(tempInput)
        tempInput.select()
        document.execCommand('copy')
        document.body.removeChild(tempInput)
      }
      setCopied(true)
      spaceAudio.playChime(784, 0.3)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
      }, 2500)
    } catch {
      window.location.href = `mailto:${contact.email}`
    }
  }

  const handleReplay = () => {
    plungeAudio.suspendAndSilence()
    spaceAudio.playChime(587, 0.35)
    replayTransmission()
  }

  if (act !== 5) return null

  return (
    <div
      data-testid="plunge-ending-overlay"
      className="pointer-events-none fixed inset-0 z-30 select-none"
    >
      {/* Top-right Signal Strength Indicator (flickers 3 -> 1 -> SIGNAL LOST across 0.76 -> 0.84) */}
      <div
        ref={sigWrapRef}
        data-testid="ending-signal-indicator"
        className="pointer-events-none fixed top-6 right-6 flex items-center gap-3 sm:top-8 sm:right-9"
        style={{ opacity: 0 }}
      >
        <div className="flex items-end gap-1" aria-hidden="true">
          <span
            ref={bar1Ref}
            className="h-2 w-1 rounded-[1px] bg-slate-600 transition-colors duration-150"
          />
          <span
            ref={bar2Ref}
            className="h-3 w-1 rounded-[1px] bg-slate-600 transition-colors duration-150"
          />
          <span
            ref={bar3Ref}
            className="h-4 w-1 rounded-[1px] bg-slate-600 transition-colors duration-150"
          />
        </div>
        <span
          ref={sigTextRef}
          data-testid="ending-signal-status"
          className="font-mono text-[10px] font-medium uppercase tracking-[0.26em] text-slate-400"
        >
          SIGNAL LOST
        </span>
      </div>

      {/* Centered Editorial Epilogue below the distant ~7% Black Hole */}
      <div className="pointer-events-none fixed inset-x-0 top-[56%] flex flex-col items-center px-6 text-center">
        <div
          ref={titleWrapRef}
          data-testid="ending-title"
          className="pointer-events-none flex items-center justify-center"
          style={{ opacity: 0 }}
        >
          <span
            ref={titleTextRef}
            className="font-mono text-sm font-medium uppercase tracking-[0.36em] text-slate-100 sm:text-base"
          />
          <span
            ref={caretRef}
            aria-hidden="true"
            className="ml-1 inline-block h-4 w-[1.5px] bg-[#38bdf8]"
            style={{ opacity: 0 }}
          />
        </div>

        {/* Email + Copy ("Signal copied"), GitHub link, and Replay Transmission (0.92 -> 1.00) */}
        <div
          ref={actionsWrapRef}
          data-testid="ending-actions"
          className="pointer-events-none mt-7 flex flex-col items-center gap-4 sm:mt-8"
          style={{ opacity: 0 }}
        >
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-full border border-slate-300/18 bg-[#040712]/80 px-5 py-2.5 backdrop-blur-md">
            <a
              href={`mailto:${contact.email}`}
              className="text-xs font-medium tracking-[0.02em] text-slate-200 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-sm"
            >
              {contact.email}
            </a>
            <button
              type="button"
              data-testid="ending-copy-btn"
              onClick={handleCopyEmail}
              aria-live="polite"
              className="cursor-pointer rounded-full border border-[#FFB347]/45 bg-[#FFB347]/12 px-3 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-[#FFD98A] transition-colors hover:border-[#FFB347] hover:bg-[#FFB347]/25 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB347]"
            >
              {copied ? 'Signal copied' : 'Copy'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-5">
            <a
              href={contact.github}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="ending-github-link"
              className="inline-flex items-center gap-2 rounded-full border border-[#DDE6F5]/25 bg-[#050914]/75 px-4 py-1.5 text-xs font-medium tracking-[0.04em] text-[#DDE6F5] transition-colors hover:border-[#7B61FF]/70 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7B61FF]"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="shrink-0"
              >
                <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                <path d="M9 18c-4.51 2-5-2-7-2" />
              </svg>
              <span>{githubDisplay}</span>
            </a>

            <button
              type="button"
              data-testid="replay-transmission-btn"
              onClick={handleReplay}
              className="cursor-pointer rounded-full border border-slate-400/20 bg-transparent px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-slate-300/85 transition-colors hover:border-[#38bdf8]/55 hover:text-[#38bdf8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
            >
              Replay transmission ↺
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
