import * as THREE from 'three'
import { create } from 'zustand'
import { STOP_BY_ID } from '../config/flightStops'
import { departureAudio } from '../utils/departureAudio'
import { getPrefersReducedMotion } from '../utils/reducedMotion'
import { spaceAudio } from '../utils/spaceAudio'

export const liveHoldProgressRef = { current: 0 }

export const supernovaTimelineRef = {
  current: {
    phase: 'idle', // 'idle' | 'collapse' | 'freeze' | 'detonate' | 'embers'
    elapsed: 0,
  },
}

export const journeyTimelineRef = {
  current: {
    phase: 'idle', // 'idle' | 'departure' | 'warp' | 'arrival' | 'dive'
    time: 0, // 0 -> 8.8s (departure 0-1, warp 1-3, arrival 3-6.8, dive 6.8-8.8)
  },
}

export const galaxyTargetRef = {
  current: new THREE.Vector3(9.5, 5.5, -15),
}

export const scrollProgressRef = { current: 0 }

export const departureProgressRef = { current: 0 }

export const departureAutoPlayRef = { current: false }

export const homeGalaxyScreenRef = {
  current: {
    x: 520,
    y: 450,
    visible: false,
  },
}

export const skillsFocusTargetRef = {
  current: {
    camOffset: new THREE.Vector3(),
    lookOffset: new THREE.Vector3(),
  },
}

export const activityCounterRef = {
  current: {
    count: 0,
    replaying: false,
    currentDate: '',
  },
}

export const activityScrubRef = {
  current: {
    active: false,
    progress: 1,
  },
}

export const activityFocusTargetRef = {
  current: {
    camOffset: new THREE.Vector3(),
    lookOffset: new THREE.Vector3(),
  },
}

export const educationFocusTargetRef = {
  current: {
    camOffset: new THREE.Vector3(),
    lookOffset: new THREE.Vector3(),
  },
}

export const distantGalaxyHoverRef = {
  current: {
    cancelClose: null,
    scheduleClose: null,
  },
}

export const educationMissionRef = {
  current: {
    docked: false,
    cgpa: 0,
    cgpaProgress: 0,
    introActive: false,
    introInterrupted: false,
    introStageIdx: null,
    cardOpacity: [1, 1, 1],
  },
}

export const educationScreenAnchorsRef = {
  current: {
    nebula: { x: 465, y: 455, visible: false },
    protostar: { x: 700, y: 460, visible: false },
    star: { x: 975, y: 475, visible: false },
    launchTag: { x: 450, y: 270, visible: false },
    hereTag: { x: 975, y: 185, visible: false },
  },
}

export const blackHoleUniformsRef = {
  current: {
    spinSpeed: 1.0,
    discBrightness: 1.0,
    massScale: 1.2,
    blueshift: 0.0,
    flareColor: new THREE.Color('#38bdf8'),
    flareIntensity: 0.0,
    drainProgress: 0.0,
  },
}

export const blackHoleScreenRef = {
  current: {
    x: 547,
    y: 450,
    radiusPx: 189,
    visible: false,
  },
}

const STAGE_IDS = ['school', 'junior-college', 'iit-jodhpur']

export const usePortfolioStore = create((set) => ({
  act: 1,
  isHolding: false,
  holdProgress: 0,
  isMuted: true,
  supernovaPhase: 'idle',
  journeyPhase: 'idle',
  showTopNav: false,
  activeSection: 'about',
  targetScrollProgress: null,
  selectedPlanet: null,
  pendingPlanetId: null,
  activeProjectId: 'gpt-from-scratch',
  focusedConstellation: null,
  focusedActivityMonth: null,
  hoveredDistantRepo: null,
  hoveredEducationIdx: null,
  hoveredStage: null,
  hoveredSatelliteIdx: null,
  focusedEducationStage: null,
  contactPhase: 1,

  setAct: (act) => {
    if (act === 4) {
      journeyTimelineRef.current.phase = 'departure'
      journeyTimelineRef.current.time = 0
      scrollProgressRef.current = 0
      departureProgressRef.current = 0
      departureAutoPlayRef.current = false
      skillsFocusTargetRef.current.camOffset.set(0, 0, 0)
      skillsFocusTargetRef.current.lookOffset.set(0, 0, 0)
      activityFocusTargetRef.current.camOffset.set(0, 0, 0)
      activityFocusTargetRef.current.lookOffset.set(0, 0, 0)
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
      activityScrubRef.current.active = false
      activityScrubRef.current.progress = 1
      educationMissionRef.current.docked = false
      educationMissionRef.current.cgpa = 0
      educationMissionRef.current.cgpaProgress = 0
      educationMissionRef.current.introActive = false
      educationMissionRef.current.introInterrupted = false
      educationMissionRef.current.introStageIdx = null
      educationMissionRef.current.cardOpacity = [1, 1, 1]
      set({
        act: 4,
        journeyPhase: 'departure',
        showTopNav: false,
        activeSection: 'about',
        targetScrollProgress: null,
        selectedPlanet: null,
        pendingPlanetId: null,
        focusedConstellation: null,
        focusedActivityMonth: null,
        hoveredDistantRepo: null,
        hoveredEducationIdx: null,
        hoveredStage: null,
        hoveredSatelliteIdx: null,
        focusedEducationStage: null,
      })
      return
    }
    if (act === 5) {
      scrollProgressRef.current = 0
      departureProgressRef.current = 0
      departureAutoPlayRef.current = false
      skillsFocusTargetRef.current.camOffset.set(0, 0, 0)
      skillsFocusTargetRef.current.lookOffset.set(0, 0, 0)
      activityFocusTargetRef.current.camOffset.set(0, 0, 0)
      activityFocusTargetRef.current.lookOffset.set(0, 0, 0)
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
      activityScrubRef.current.active = false
      activityScrubRef.current.progress = 1
      educationMissionRef.current.docked = false
      educationMissionRef.current.cgpa = 0
      educationMissionRef.current.cgpaProgress = 0
      educationMissionRef.current.introActive = false
      educationMissionRef.current.introInterrupted = false
      educationMissionRef.current.introStageIdx = null
      educationMissionRef.current.cardOpacity = [1, 1, 1]
      set({
        act: 5,
        showTopNav: true,
        activeSection: 'about',
        focusedConstellation: null,
        focusedActivityMonth: null,
        hoveredDistantRepo: null,
        hoveredEducationIdx: null,
        hoveredStage: null,
        hoveredSatelliteIdx: null,
        focusedEducationStage: null,
      })
      return
    }
    set({ act })
  },
  setIsHolding: (isHolding) => set({ isHolding }),
  setHoldProgress: (holdProgress) =>
    set({ holdProgress: Math.max(0, Math.min(1, holdProgress)) }),
  setSupernovaPhase: (supernovaPhase) => set({ supernovaPhase }),
  setJourneyPhase: (journeyPhase) => set({ journeyPhase }),
  setShowTopNav: (showTopNav) => set({ showTopNav }),
  setActiveSection: (activeSection) => set({ activeSection }),
  setTargetScrollProgress: (progress) => {
    if (progress !== null) {
      departureAutoPlayRef.current = false
      skillsFocusTargetRef.current.camOffset.set(0, 0, 0)
      skillsFocusTargetRef.current.lookOffset.set(0, 0, 0)
      activityFocusTargetRef.current.camOffset.set(0, 0, 0)
      activityFocusTargetRef.current.lookOffset.set(0, 0, 0)
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
      if (educationMissionRef.current.introActive) {
        educationMissionRef.current.introActive = false
        educationMissionRef.current.introInterrupted = true
        educationMissionRef.current.introStageIdx = null
        educationMissionRef.current.docked = true
        educationMissionRef.current.cardOpacity = [1, 1, 1]
      }
    }
    set({
      targetScrollProgress:
        progress === null ? null : Math.max(0, Math.min(2, progress)),
      ...(progress !== null
        ? {
            selectedPlanet: null,
            focusedConstellation: null,
            focusedActivityMonth: null,
            hoveredDistantRepo: null,
            hoveredEducationIdx: null,
            hoveredStage: null,
            hoveredSatelliteIdx: null,
            focusedEducationStage: null,
          }
        : {}),
    })
  },
  beginDeparture: () => {
    const reduced = getPrefersReducedMotion()
    departureAutoPlayRef.current = !reduced
    set({
      targetScrollProgress: reduced ? 1.96 : 1.09,
      selectedPlanet: null,
      focusedConstellation: null,
      focusedActivityMonth: null,
      hoveredDistantRepo: null,
      hoveredEducationIdx: null,
      hoveredStage: null,
      hoveredSatelliteIdx: null,
      focusedEducationStage: null,
    })
  },
  skipToContact: () => {
    departureAutoPlayRef.current = false
    set({
      targetScrollProgress: 1.0,
      selectedPlanet: null,
    })
  },
  stepDepartureBack: () => {
    departureAutoPlayRef.current = false
    const cur = departureProgressRef.current
    const targetDep = cur <= 0.16 ? 0 : cur - 0.12
    set({
      targetScrollProgress: 1.0 + targetDep,
      selectedPlanet: null,
    })
  },
  replayDeparture: () => {
    departureAutoPlayRef.current = false
    set({
      targetScrollProgress: 1.0,
      selectedPlanet: null,
      focusedConstellation: null,
      focusedActivityMonth: null,
      hoveredDistantRepo: null,
      hoveredEducationIdx: null,
      hoveredStage: null,
      hoveredSatelliteIdx: null,
      focusedEducationStage: null,
    })
  },
  setSelectedPlanet: (selectedPlanet) => set({ selectedPlanet }),
  setPendingPlanetId: (pendingPlanetId) => set({ pendingPlanetId }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setFocusedConstellation: (focusedConstellation) =>
    set({ focusedConstellation }),
  setFocusedActivityMonth: (focusedActivityMonth) =>
    set({ focusedActivityMonth }),
  setHoveredDistantRepo: (hoveredDistantRepo) => set({ hoveredDistantRepo }),
  setHoveredEducationIdx: (hoveredEducationIdx) =>
    set({
      hoveredEducationIdx,
      hoveredStage:
        hoveredEducationIdx === null
          ? null
          : STAGE_IDS[hoveredEducationIdx] ?? null,
    }),
  setHoveredStage: (hoveredStage) => {
    const idx = hoveredStage === null ? null : STAGE_IDS.indexOf(hoveredStage)
    set({
      hoveredStage,
      hoveredEducationIdx: idx !== null && idx >= 0 ? idx : null,
    })
  },
  setHoveredSatelliteIdx: (hoveredSatelliteIdx) => set({ hoveredSatelliteIdx }),
  setFocusedEducationStage: (focusedEducationStage) =>
    set({
      focusedEducationStage,
      hoveredEducationIdx: focusedEducationStage,
      hoveredStage:
        focusedEducationStage === null
          ? null
          : STAGE_IDS[focusedEducationStage] ?? null,
    }),
  setContactPhase: (contactPhase) => set({ contactPhase }),
  flyToProject: (projectId) => {
    skillsFocusTargetRef.current.camOffset.set(0, 0, 0)
    skillsFocusTargetRef.current.lookOffset.set(0, 0, 0)
    activityFocusTargetRef.current.camOffset.set(0, 0, 0)
    activityFocusTargetRef.current.lookOffset.set(0, 0, 0)
    educationFocusTargetRef.current.camOffset.set(0, 0, 0)
    educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
    educationMissionRef.current.introActive = false
    educationMissionRef.current.introInterrupted = true
    set({
      pendingPlanetId: projectId,
      selectedPlanet: null,
      focusedConstellation: null,
      focusedActivityMonth: null,
      hoveredDistantRepo: null,
      hoveredEducationIdx: null,
      hoveredStage: null,
      hoveredSatelliteIdx: null,
      focusedEducationStage: null,
      targetScrollProgress: STOP_BY_ID.projects.t,
    })
  },
  toggleMuted: () =>
    set((state) => {
      const nextMuted = !state.isMuted
      spaceAudio.setMuted(nextMuted)
      departureAudio.setEnabled(!nextMuted, departureProgressRef.current)
      return { isMuted: nextMuted }
    }),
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
    journeyTimelineRef.current.phase = 'idle'
    journeyTimelineRef.current.time = 0
    scrollProgressRef.current = 0
    departureProgressRef.current = 0
    departureAutoPlayRef.current = false
    set({
      act: 3,
      isHolding: false,
      holdProgress: 0,
      supernovaPhase: 'idle',
      journeyPhase: 'idle',
      showTopNav: false,
      activeSection: 'about',
      targetScrollProgress: null,
      selectedPlanet: null,
    })
  },
}))
