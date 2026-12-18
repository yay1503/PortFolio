import { useEffect, useRef, useState } from 'react'
import { portfolioData } from '../../data/portfolioData'
import {
  departureProgressRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { departureAudio } from '../../utils/departureAudio'
import { usePrefersReducedMotion } from '../../utils/reducedMotion'
import { spaceAudio } from '../../utils/spaceAudio'

const END_MESSAGE = 'TRANSMISSION ENDED'

export default function DepartureEndingOverlay() {
  const act = usePortfolioStore((state) => state.act)
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const replayDeparture = usePortfolioStore((state) => state.replayDeparture)

  const [revealed, setRevealed] = useState(false)
  const [pingActive, setPingActive] = useState(false)
  const [charCount, setCharCount] = useState(0)
  const [flickering, setFlickering] = useState(false)
  const [linksVisible, setLinksVisible] = useState(false)
  const [copied, setCopied] = useState(false)

  const copyTimerRef = useRef(null)
  const revealedRef = useRef(false)
  const pingRef = useRef(false)
  const reducedMotion = usePrefersReducedMotion()

  const isEligible = act === 5 && activeSection === 'contact' && selectedPlanet === null
  const contact = portfolioData.contact
  const githubDisplay = contact.github.replace(/^https?:\/\//, '')

  // Threshold monitor (zero React re-renders per scroll frame; updates discrete booleans only at thresholds)
  useEffect(() => {
    let rafId = 0

    const sync = () => {
      const dep = isEligible ? departureProgressRef.current : 0
      const u = isEligible ? scrollProgressRef.current : 0
      const shouldReveal = isEligible && u >= 0.99 && dep >= 0.91
      const shouldHide = !isEligible || u < 0.98 || dep < 0.87

      if (shouldReveal && !revealedRef.current) {
        revealedRef.current = true
        setRevealed(true)
      } else if (shouldHide && revealedRef.current) {
        revealedRef.current = false
        setRevealed(false)
        setCharCount(0)
        setFlickering(false)
        setLinksVisible(false)
      }

      const nextPing = isEligible && u >= 0.99 && dep >= 0.95
      if (nextPing !== pingRef.current) {
        pingRef.current = nextPing
        setPingActive(nextPing)
      }

      rafId = requestAnimationFrame(sync)
    }

    rafId = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(rafId)
  }, [isEligible])

  // Typewriter "TRANSMISSION ENDED" at 60ms/letter, brief subtle flicker on completion, then fade links in
  useEffect(() => {
    if (!revealed) return undefined

    if (reducedMotion) {
      setCharCount(END_MESSAGE.length)
      setFlickering(false)
      const t = setTimeout(() => {
        setLinksVisible(true)
        departureAudio.playEndClick()
      }, 280)
      return () => clearTimeout(t)
    }

    let count = 0
    let flickerTimer = null
    let linksTimer = null

    const typeInterval = setInterval(() => {
      count += 1
      setCharCount(count)
      if (count >= END_MESSAGE.length) {
        clearInterval(typeInterval)
        departureAudio.playEndClick()
        setFlickering(true)
        flickerTimer = setTimeout(() => {
          setFlickering(false)
          linksTimer = setTimeout(() => {
            setLinksVisible(true)
          }, 180)
        }, 260)
      }
    }, 60)

    return () => {
      clearInterval(typeInterval)
      if (flickerTimer) clearTimeout(flickerTimer)
      if (linksTimer) clearTimeout(linksTimer)
    }
  }, [revealed, reducedMotion])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCopyEmail = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(contact.email)
      } else {
        const tmp = document.createElement('textarea')
        tmp.value = contact.email
        tmp.setAttribute('readonly', '')
        tmp.style.position = 'absolute'
        tmp.style.left = '-9999px'
        document.body.appendChild(tmp)
        tmp.select()
        document.execCommand('copy')
        document.body.removeChild(tmp)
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

  if (!isEligible || !revealed) {
    return null
  }

  const typedText = END_MESSAGE.slice(0, charCount)
  const isTypingDone = charCount >= END_MESSAGE.length

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center px-6 select-none overflow-hidden transition-colors duration-700 ${
        reducedMotion ? 'bg-black/95' : ''
      }`}
      aria-live="polite"
    >
      <style>{`
        @keyframes sonarPing8s {
          0% {
            transform: translate(-50%, -50%) scale(0.02);
            opacity: 0;
          }
          8% {
            opacity: 0.28;
          }
          48% {
            transform: translate(-50%, -50%) scale(1.25);
            opacity: 0;
          }
          100% {
            transform: translate(-50%, -50%) scale(1.25);
            opacity: 0;
          }
        }
        @keyframes transmissionFlicker {
          0% { opacity: 1; }
          30% { opacity: 0.32; }
          55% { opacity: 0.92; }
          75% { opacity: 0.45; }
          100% { opacity: 1; }
        }
      `}</style>

      {/* 8-second lonely sonar ping ring expanding from exact center */}
      {pingActive && !reducedMotion && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 h-[72vmax] w-[72vmax] rounded-full border border-[#CFE6FF]/35"
          style={{
            animation: 'sonarPing8s 8s cubic-bezier(0.18, 0.7, 0.35, 1) infinite',
          }}
        />
      )}

      {/* Centered typewriter heading & quiet final contact channels */}
      <div className="relative z-10 flex max-w-xl flex-col items-center text-center">
        <h2
          className="font-mono text-base font-medium uppercase tracking-[0.28em] text-[#E6EEF8] sm:text-xl"
          style={{
            animation: flickering ? 'transmissionFlicker 260ms linear 1' : undefined,
          }}
        >
          {typedText}
          {!isTypingDone && (
            <span
              aria-hidden="true"
              className="ml-1 inline-block h-[1.05em] w-[0.55em] translate-y-[0.14em] bg-[#CFE6FF]/75"
            />
          )}
        </h2>

        <div
          className={`mt-9 flex flex-col items-center gap-4 transition-all duration-700 ease-out ${
            linksVisible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
          }`}
        >
          {/* Email + Copy ("Signal copied") */}
          <div
            className={`flex flex-wrap items-center justify-center gap-3 rounded-full border border-[#FFB347]/30 bg-[#050811]/85 px-5 py-2 backdrop-blur-md ${
              linksVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <a
              href={`mailto:${contact.email}`}
              className="font-mono text-xs tracking-[0.04em] text-slate-100 transition-colors hover:text-[#FFB347] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB347] sm:text-sm"
            >
              {contact.email}
            </a>
            <button
              type="button"
              onClick={handleCopyEmail}
              className="cursor-pointer rounded-full border border-[#FFB347]/40 bg-[#FFB347]/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[#FFD98A] transition-colors duration-200 hover:bg-[#FFB347]/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB347]"
            >
              {copied ? 'Signal copied' : 'Copy'}
            </button>
          </div>

          {/* GitHub + Replay */}
          <div
            className={`flex flex-wrap items-center justify-center gap-3 ${
              linksVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <a
              href={contact.github}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full border border-[#7B61FF]/40 bg-[#050811]/80 px-4 py-1.5 font-mono text-xs tracking-[0.04em] text-[#DDE6F5] backdrop-blur-md transition-colors duration-200 hover:border-[#7B61FF]/75 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#7B61FF]"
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
              >
                <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                <path d="M9 18c-4.51 2-5-2-7-2" />
              </svg>
              <span>{githubDisplay}</span>
            </a>

            <button
              type="button"
              data-testid="departure-replay-btn"
              onClick={() => {
                spaceAudio.playChime(587, 0.35)
                replayDeparture()
              }}
              className="cursor-pointer rounded-full border border-slate-400/25 bg-[#050811]/80 px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-slate-300/90 backdrop-blur-md transition-colors duration-200 hover:border-[#38bdf8]/60 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
            >
              Replay ↺
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
