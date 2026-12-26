import { useEffect, useRef, useState } from 'react'
import SectionHeader from '../SectionHeader'
import { portfolioData } from '../../data/portfolioData'
import {
  blackHoleUniformsRef,
  departureProgressRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'

const CHAMFER_OUTER_CLIP =
  'polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px)'
const CHAMFER_INNER_CLIP =
  'polygon(13.5px 0, 100% 0, 100% calc(100% - 13.5px), calc(100% - 13.5px) 100%, 0 100%, 0 13.5px)'

function ArrowUpRightIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M3 9L9 3M4 3h5v5" />
    </svg>
  )
}

function ArrowDownRightIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M3 3l6 6M9 4v5H4" />
    </svg>
  )
}

function ChamferModule({ children, className = '', ariaLabel, testId }) {
  return (
    <div
      aria-label={ariaLabel}
      data-testid={testId}
      className={`relative p-px ${className}`}
      style={{
        clipPath: CHAMFER_OUTER_CLIP,
        backgroundColor: 'rgba(148, 163, 184, 0.22)',
      }}
    >
      <div
        className="relative h-full w-full"
        style={{
          clipPath: CHAMFER_INNER_CLIP,
          backgroundColor: 'rgba(5, 7, 13, 0.88)',
        }}
      >
        {children}
      </div>

      {/* Sharp 6px corner L-brackets on the two 90° corners (top-right & bottom-left) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 h-[6px] w-[6px] border-t border-r border-[#E6C280]/65"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-[6px] w-[6px] border-b border-l border-[#E6C280]/65"
      />
    </div>
  )
}

export default function ContactOverlay() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const contactPhase = usePortfolioStore((state) => state.contactPhase)
  const setContactPhase = usePortfolioStore((state) => state.setContactPhase)
  const setTargetScrollProgress = usePortfolioStore(
    (state) => state.setTargetScrollProgress,
  )
  const beginDeparture = usePortfolioStore((state) => state.beginDeparture)

  const [entered, setEntered] = useState(false)
  const [copied, setCopied] = useState(false)

  const wrapperRef = useRef(null)
  const leftModuleRef = useRef(null)
  const rightModuleRef = useRef(null)
  const scrollCueRef = useRef(null)
  const emailLinkRef = useRef(null)
  const copyBtnRef = useRef(null)
  const githubLinkRef = useRef(null)
  const linkedinLinkRef = useRef(null)
  const departureBtnRef = useRef(null)
  const lockedHiddenRef = useRef(false)
  const copyTimerRef = useRef(null)

  const contact = portfolioData.contact
  const githubDisplay = contact.github.replace(/^https?:\/\//, '')
  const hasRealLinkedin =
    typeof contact.linkedin === 'string' &&
    contact.linkedin.trim().length > 0 &&
    !/your-handle|example\.com/i.test(contact.linkedin)
  const linkedinDisplay = hasRealLinkedin
    ? contact.linkedin.replace(/^https?:\/\//, '')
    : ''

  const isContactActive = activeSection === 'contact' && selectedPlanet === null
  const showPhaseSkip = isContactActive && contactPhase >= 2 && contactPhase <= 4

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    let rafId = 0

    const tick = () => {
      const u = scrollProgressRef.current
      const dep = departureProgressRef.current

      // Lock ContactOverlay strictly hidden once dep >= 0.028 with hysteresis (unlocks only when dep < 0.018)
      if (!lockedHiddenRef.current && dep >= 0.028) {
        lockedHiddenRef.current = true
      } else if (lockedHiddenRef.current && dep < 0.018) {
        lockedHiddenRef.current = false
      }

      const isLockedHidden = lockedHiddenRef.current || !isContactActive || u < 0.88
      const wakeT = dep <= 0.025 ? 0 : Math.min(1, (dep - 0.025) / 0.015)
      const wakeEase = wakeT * wakeT * (3 - 2 * wakeT)
      const revealFade =
        u <= 0.86 ? 0 : Math.max(0, Math.min(1, (u - 0.86) / 0.08))

      if (wrapperRef.current) {
        wrapperRef.current.style.opacity = isLockedHidden ? '0' : '1'
        wrapperRef.current.style.visibility = isLockedHidden ? 'hidden' : 'visible'
        wrapperRef.current.style.pointerEvents = 'none'
      }

      const fade = isLockedHidden ? 0 : revealFade * (1 - wakeEase)
      const slideY = isLockedHidden ? 10 : (1 - revealFade) * 8 + wakeEase * 10
      const visible = !isLockedHidden && fade > 0.005

      if (leftModuleRef.current) {
        leftModuleRef.current.style.opacity = fade.toFixed(3)
        leftModuleRef.current.style.visibility = visible ? 'visible' : 'hidden'
        leftModuleRef.current.style.transform = `translate3d(0, ${slideY.toFixed(2)}px, 0)`
      }

      if (rightModuleRef.current) {
        rightModuleRef.current.style.opacity = fade.toFixed(3)
        rightModuleRef.current.style.visibility = visible ? 'visible' : 'hidden'
        rightModuleRef.current.style.transform = `translate3d(0, ${slideY.toFixed(2)}px, 0)`
      }

      if (scrollCueRef.current) {
        scrollCueRef.current.style.opacity = fade.toFixed(3)
        scrollCueRef.current.style.visibility = visible ? 'visible' : 'hidden'
        scrollCueRef.current.style.transform = `translate3d(0, ${(wakeEase * 6).toFixed(2)}px, 0)`
      }

      const restInteractive = !isLockedHidden && wakeEase < 0.25
      const pe = restInteractive ? 'auto' : 'none'
      if (emailLinkRef.current) emailLinkRef.current.style.pointerEvents = pe
      if (copyBtnRef.current) copyBtnRef.current.style.pointerEvents = pe
      if (githubLinkRef.current) githubLinkRef.current.style.pointerEvents = pe
      if (linkedinLinkRef.current) linkedinLinkRef.current.style.pointerEvents = pe
      if (departureBtnRef.current) {
        departureBtnRef.current.style.pointerEvents =
          restInteractive && dep < 0.025 ? 'auto' : 'none'
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isContactActive])

  const handleCopyEmail = async () => {
    let didCopy = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(contact.email)
        didCopy = true
      }
    } catch {
      didCopy = false
    }

    if (!didCopy) {
      try {
        const tempInput = document.createElement('textarea')
        tempInput.value = contact.email
        tempInput.setAttribute('readonly', '')
        tempInput.style.position = 'fixed'
        tempInput.style.opacity = '0'
        tempInput.style.left = '-9999px'
        document.body.appendChild(tempInput)
        tempInput.select()
        didCopy = document.execCommand('copy')
        document.body.removeChild(tempInput)
      } catch {
        didCopy = false
      }
    }

    if (didCopy) {
      setCopied(true)
      spaceAudio.playChime(784, 0.25)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
      }, 1500)
    } else {
      window.location.href = `mailto:${contact.email}`
    }
  }

  const handleInitiateDeparture = () => {
    if (!isContactActive) return
    spaceAudio.playChime(330, 0.4)
    beginDeparture()
  }

  const handleSkipToContact = () => {
    setContactPhase(1)
    blackHoleUniformsRef.current.massScale = 1.2
    blackHoleUniformsRef.current.spinSpeed = 1.0
    blackHoleUniformsRef.current.drainProgress = 0.0
    setTargetScrollProgress(1.0)
    spaceAudio.playChime(587, 0.3)
  }

  const showSection = entered && isContactActive

  return (
    <div
      ref={wrapperRef}
      aria-hidden={!isContactActive}
      className={`pointer-events-none fixed inset-0 z-20 select-none transition-opacity duration-300 ease-out ${showSection ? 'opacity-100' : 'opacity-0'
        }`}
    >
      {/* Unified top-left section header (hidden on mobile where TopNav wraps to 2 rows) */}
      <SectionHeader
        index="06"
        section="CONTACT"
        subtitle="LAST TRANSMISSION // OPEN CHANNEL"
        className="hidden md:flex"
      />

      {/* Cockpit floor dock: stacks cleanly on mobile (< 768px), splits to bottom-left & bottom-right on desktop */}
      <div className="pointer-events-none fixed inset-x-4 bottom-[56px] flex flex-col gap-3 md:inset-x-9 md:bottom-[60px] md:flex-row md:items-end md:justify-between md:gap-8">
        {/* Bottom-Left Module — COMMS // CH-06 */}
        <section ref={leftModuleRef} className="w-full md:w-[420px]">
          <ChamferModule
            ariaLabel="Contact Jay Patil"
            testId="comms-module"
          >
            {/* Instrument Header Bar */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block h-[5px] w-[5px] shrink-0 bg-[#E6C280]"
                />
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-[#CBD5E1]">
                  COMMS // CH-06
                </span>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#E6C280]/90">
                SIGNAL: OPEN
              </span>
            </div>

            {/* Body */}
            <div className="px-4 pt-3.5 pb-4 sm:px-5">
              <h2 className="font-sans text-[1.375rem] font-bold leading-[1.15] tracking-[-0.02em] text-[#F8FAFC] sm:text-[1.5rem]">
                Last Transmission
              </h2>
              <p className="mt-1.5 font-sans text-[13px] leading-[1.45] text-[#94A3B8]">
                Open to ML systems, full-stack engineering, and research
                collaborations.
              </p>

              {/* Recessed Channel Rows */}
              <div className="mt-3.5 flex flex-col gap-2">
                {/* EMAIL */}
                <div className="flex items-center gap-3 rounded-none border border-white/[0.08] bg-white/[0.025] px-3 py-2">
                  <span className="w-[52px] shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-[#94A3B8]">
                    EMAIL
                  </span>
                  <a
                    ref={emailLinkRef}
                    href={`mailto:${contact.email}`}
                    tabIndex={showSection ? 0 : -1}
                    className="min-w-0 flex-1 truncate font-mono text-[12px] tracking-[0.01em] text-[#F8FAFC] transition-colors duration-200 hover:text-[#E6C280] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280]"
                  >
                    {contact.email}
                  </a>
                  <button
                    ref={copyBtnRef}
                    type="button"
                    onClick={handleCopyEmail}
                    disabled={!showSection}
                    aria-live="polite"
                    className={`shrink-0 cursor-pointer rounded-none border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280] ${copied
                      ? 'border-[#E6C280]/65 bg-[#E6C280]/[0.10] text-[#E6C280]'
                      : 'border-white/[0.14] bg-transparent text-[#CBD5E1] hover:border-[#E6C280]/55 hover:text-[#E6C280]'
                      }`}
                  >
                    {copied ? 'COPIED' : 'COPY'}
                  </button>
                </div>

                {/* GITHUB */}
                <a
                  ref={githubLinkRef}
                  href={contact.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={showSection ? 0 : -1}
                  className="group flex items-center gap-3 rounded-none border border-white/[0.08] bg-white/[0.025] px-3 py-2 transition-colors duration-200 hover:border-[#E6C280]/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280]"
                >
                  <span className="w-[52px] shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-[#94A3B8]">
                    GITHUB
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] tracking-[0.01em] text-[#F8FAFC] transition-colors duration-200 group-hover:text-[#E6C280]">
                    {githubDisplay}
                  </span>
                  <span className="shrink-0 text-[#94A3B8] transition-colors duration-200 group-hover:text-[#E6C280]">
                    <ArrowUpRightIcon />
                  </span>
                </a>

                {/* LINKEDIN — included only when portfolioData.js has a real non-placeholder URL */}
                {hasRealLinkedin && (
                  <a
                    ref={linkedinLinkRef}
                    href={contact.linkedin}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={showSection ? 0 : -1}
                    className="group flex items-center gap-3 rounded-none border border-white/[0.08] bg-white/[0.025] px-3 py-2 transition-colors duration-200 hover:border-[#E6C280]/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280]"
                  >
                    <span className="w-[52px] shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-[#94A3B8]">
                      LINKEDIN
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] tracking-[0.01em] text-[#F8FAFC] transition-colors duration-200 group-hover:text-[#E6C280]">
                      {linkedinDisplay}
                    </span>
                    <span className="shrink-0 text-[#94A3B8] transition-colors duration-200 group-hover:text-[#E6C280]">
                      <ArrowUpRightIcon />
                    </span>
                  </a>
                )}
              </div>
            </div>
          </ChamferModule>
        </section>

        {/* Bottom-Right Module — NAV // SLINGSHOT */}
        <section ref={rightModuleRef} className="w-full md:w-[320px]">
          <ChamferModule
            ariaLabel="Departure controls"
            testId="nav-slingshot-module"
          >
            {/* Instrument Header Bar */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-[#CBD5E1]">
                NAV // SLINGSHOT
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#94A3B8]">
                ACT 05
              </span>
            </div>

            {/* Segmented Diagonal Hazard Accent Bar */}
            <div
              aria-hidden="true"
              className="mx-4 mt-3.5 h-[4px] w-auto"
              style={{
                background:
                  'repeating-linear-gradient(-45deg, rgba(230, 194, 128, 0.35) 0 6px, transparent 6px 11px)',
              }}
            />

            {/* Hardware Action Switch */}
            <div className="px-4 pt-3 pb-4">
              <button
                ref={departureBtnRef}
                type="button"
                data-testid="begin-departure-btn"
                onClick={handleInitiateDeparture}
                tabIndex={showSection ? 0 : -1}
                className="flex w-full cursor-pointer items-center justify-center gap-3 rounded-none border border-[#E6C280]/48 bg-[#E6C280]/[0.06] px-4 py-3 font-mono text-[12px] font-medium uppercase tracking-[0.18em] text-[#E6C280] transition-colors duration-200 hover:border-[#FFF4D6] hover:bg-[#E6C280]/[0.14] hover:text-[#FFF4D6] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFF4D6]"
              >
                <span>INITIATE DEPARTURE</span>
                <ArrowDownRightIcon />
              </button>
            </div>
          </ChamferModule>
        </section>
      </div>

      {/* Minimal Bottom-Center Scroll Cue (desktop only, cleanly centered between modules) */}
      <div
        ref={scrollCueRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-5 hidden flex-col items-center gap-2 md:flex"
        style={{ opacity: 0 }}
      >
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#94A3B8]/75">
          SCROLL TO CROSS EVENT HORIZON
        </span>
        <span className="relative block h-7 w-px overflow-hidden bg-white/[0.18]">
          <span className="block h-3 w-full bg-gradient-to-b from-transparent via-[#E6C280] to-transparent animate-[horizonGlint_2.6s_cubic-bezier(0.22,1,0.36,1)_infinite] motion-reduce:animate-none" />
        </span>
      </div>

      {/* Subtle Skip / Return control — shown only during Phases 2–4 */}
      {showPhaseSkip && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 flex justify-center">
          <button
            type="button"
            onClick={handleSkipToContact}
            className="pointer-events-auto cursor-pointer rounded-none border border-white/[0.18] bg-[#02030a]/80 px-4 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-[#94A3B8] transition-colors duration-200 hover:border-[#E6C280]/60 hover:text-[#F8FAFC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E6C280]"
          >
            Skip to contact
          </button>
        </div>
      )}
    </div>
  )
}
