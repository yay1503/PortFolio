import { create } from 'zustand'

// Lightweight shared state between SkillsOrrery3D (inside R3F Canvas) and SkillsOrrery HUD overlay
export const useOrreryStore = create((set) => ({
  filter: 'all', // 'all' | 'frontend' | 'backend' | 'aiml' | 'databases' | 'deploy'
  hovered: null, // { kind: 'lang' | 'skill' | 'deploy', id: string } | null
  locked: null,  // { kind: 'lang' | 'skill' | 'deploy', id: string } | null

  setFilter: (filter) => set({ filter, hovered: null, locked: null }),
  setHovered: (hovered) => set({ hovered }),
  clearHoverFor: (id) =>
    set((state) => (state.hovered?.id === id ? { hovered: null } : state)),
  toggleLocked: (selection) =>
    set((state) =>
      state.locked?.id === selection.id
        ? { locked: null }
        : { locked: selection },
    ),
  unlock: () => set({ locked: null }),
  reset: () => set({ filter: 'all', hovered: null, locked: null }),
}))
