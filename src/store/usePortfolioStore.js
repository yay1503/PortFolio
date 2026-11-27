import { create } from 'zustand'

export const liveHoldProgressRef = { current: 0 }

export const usePortfolioStore = create((set) => ({
  act: 1,
  isHolding: false,
  holdProgress: 0,
  isMuted: true,

  setAct: (act) => set({ act }),
  setIsHolding: (isHolding) => set({ isHolding }),
  setHoldProgress: (holdProgress) =>
    set({ holdProgress: Math.max(0, Math.min(1, holdProgress)) }),
  toggleMuted: () => set((state) => ({ isMuted: !state.isMuted })),
  skipIntro: () => {
    liveHoldProgressRef.current = 0
    set({ act: 3, isHolding: false, holdProgress: 0 })
  },
}))
