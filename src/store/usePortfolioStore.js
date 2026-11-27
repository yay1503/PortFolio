import { create } from 'zustand'

export const liveHoldProgressRef = { current: 0 }

export const supernovaTimelineRef = {
  current: {
    phase: 'idle', // 'idle' | 'collapse' | 'freeze' | 'detonate' | 'embers'
    elapsed: 0,
  },
}

export const usePortfolioStore = create((set) => ({
  act: 1,
  isHolding: false,
  holdProgress: 0,
  isMuted: true,
  supernovaPhase: 'idle',

  setAct: (act) => set({ act }),
  setIsHolding: (isHolding) => set({ isHolding }),
  setHoldProgress: (holdProgress) =>
    set({ holdProgress: Math.max(0, Math.min(1, holdProgress)) }),
  setSupernovaPhase: (supernovaPhase) => set({ supernovaPhase }),
  toggleMuted: () => set((state) => ({ isMuted: !state.isMuted })),
  triggerSupernova: () => {
    supernovaTimelineRef.current.phase = 'collapse'
    supernovaTimelineRef.current.elapsed = 0
    set({
      act: 2,
      isHolding: false,
      holdProgress: 1,
      supernovaPhase: 'collapse',
    })
  },
  skipIntro: () => {
    liveHoldProgressRef.current = 0
    supernovaTimelineRef.current.phase = 'idle'
    supernovaTimelineRef.current.elapsed = 0
    set({
      act: 3,
      isHolding: false,
      holdProgress: 0,
      supernovaPhase: 'idle',
    })
  },
}))
