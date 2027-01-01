import { useEffect, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  FXAA,
  LensDistortion,
  Noise,
  SMAA,
  Vignette,
} from '@react-three/postprocessing'
import * as THREE from 'three'
import Act1Scene from './components/act1/Act1Scene'
import Act2Scene from './components/act2/Act2Scene'
import CosmicBackdrop from './components/act3/CosmicBackdrop'
import DeepSpaceField from './components/act3/DeepSpaceField'
import DistantGalaxy from './components/act3/DistantGalaxy'
import ShootingStar from './components/act3/ShootingStar'
import Act4Scene from './components/act4/Act4Scene'
import AboutPlanet from './components/act5/AboutPlanet'
import BlackHole from './components/act5/BlackHole'
import BlackHoleForeshadow from './components/act5/BlackHoleForeshadow'
import DepartureEdgeHaze from './components/act5/DepartureEdgeHaze'
import DepartureBinarySystem from './components/act5/DepartureBinarySystem'
import DepartureRingedSystem from './components/act5/DepartureRingedSystem'
import DepartureNebulaPillars from './components/act5/DepartureNebulaPillars'
import DepartureCollidingGalaxies from './components/act5/DepartureCollidingGalaxies'
import DepartureUniverseEdge from './components/act5/DepartureUniverseEdge'
import DepartureForegroundDust from './components/act5/DepartureForegroundDust'
import DepartureGradeEffect from './components/act5/DepartureGradeEffect'
import DepartureLandmarks from './components/act5/DepartureLandmarks'
import DepartureStarfield from './components/act5/DepartureStarfield'
import DepartureWormhole from './components/act5/DepartureWormhole'
import DepartureSystem from './components/act5/DepartureSystem'
import DistantRepoGalaxy from './components/act5/DistantRepoGalaxy'
import FlightController from './components/act5/FlightController'
import GravitationalLensing from './components/act5/GravitationalLensing'
import LocalSpaceField from './components/act5/LocalSpaceField'
import OrbitOfWork from './components/act5/OrbitOfWork'
import ProjectsHorizon3D from './components/ProjectsHorizon3D'
import EducationAstrolabe3D from './components/EducationAstrolabe3D'
import StardustSystem from './components/shared/StardustSystem'
import Act1Overlay from './components/ui/Act1Overlay'
import Act3Overlay from './components/ui/Act3Overlay'
import AboutOverlay from './components/ui/AboutOverlay'
import ActivityOverlay from './components/ui/ActivityOverlay'
import ContactOverlay from './components/ui/ContactOverlay'
import DepartureEndingOverlay from './components/ui/DepartureEndingOverlay'
import DepartureHUD from './components/ui/DepartureHUD'
import DepartureRearCamOverlay from './components/ui/DepartureRearCamOverlay'
import { usePrefersReducedMotion } from './utils/reducedMotion'
import { DEPARTURE_PHASES } from './utils/departureTimeline'
import EducationOverlay from './components/ui/EducationOverlay'
import ProjectsHorizonHUD from './components/ProjectsHorizonHUD'
import SkillsOrrery from './components/SkillsOrrery'
import SkillsOrrery3D from './components/SkillsOrrery3D'
import TopNav from './components/ui/TopNav'
import {
  departureProgressRef,
  journeyTimelineRef,
  liveHoldProgressRef,
  supernovaTimelineRef,
  usePortfolioStore,
} from './store/usePortfolioStore'
import { useOrreryStore } from './store/useOrreryStore'

const BG_SPACE_COLOR = new THREE.Color('#02030a')
const BG_PURE_BLACK = new THREE.Color('#000000')

function PostEffects() {
  const size = useThree((state) => state.size)
  const isMobile = size.width < 768
  const reducedMotion = usePrefersReducedMotion()
  const chromaticRef = useRef(null)
  const bloomRef = useRef(null)
  const noiseRef = useRef(null)
  const vignetteRef = useRef(null)
  const lensRef = useRef(null)
  const intensityRef = useRef(0)

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const activeAct = usePortfolioStore.getState().act

    let targetIntensity = 0
    if (activeAct === 1) {
      targetIntensity = liveHoldProgressRef.current
      intensityRef.current = targetIntensity
    } else if (activeAct === 2) {
      const { phase, elapsed } = supernovaTimelineRef.current
      if (phase === 'collapse') {
        targetIntensity = Math.max(0, 1 - elapsed / 0.35)
      } else if (phase === 'detonate') {
        const sinceDetonate = Math.max(0, elapsed - 0.85)
        targetIntensity =
          sinceDetonate < 0.45 ? Math.exp(-5.0 * (sinceDetonate / 0.45)) * 0.55 : 0
      } else {
        targetIntensity = 0
      }
      intensityRef.current = THREE.MathUtils.damp(
        intensityRef.current,
        targetIntensity,
        14,
        dt,
      )
    } else if (activeAct === 4) {
      const jt = journeyTimelineRef.current.time
      if (jt >= 1.0 && jt <= 3.0) {
        const warpNorm = (jt - 1.0) / 2.0
        targetIntensity = Math.pow(warpNorm, 1.3) * 1.15
      } else if (jt > 3.0 && jt <= 3.4) {
        const coolNorm = (jt - 3.0) / 0.4
        targetIntensity = Math.pow(Math.max(0, 1 - coolNorm), 2.0) * 0.9
      } else {
        targetIntensity = 0
      }
      intensityRef.current = THREE.MathUtils.damp(
        intensityRef.current,
        targetIntensity,
        10,
        dt,
      )
    } else {
      intensityRef.current = THREE.MathUtils.damp(intensityRef.current, 0, 10, dt)
    }

    const hold = intensityRef.current
    const holdSq = hold * hold

    const dep = activeAct === 5 ? departureProgressRef.current : 0
    const isDeparture = activeAct === 5 && dep > 0.01
    // Smooth Departure grading gate: strictly 0.0 on Stops 0-5 & Contact Rest, 1.0 during Departure
    const gradeWeight = activeAct === 5 ? THREE.MathUtils.smoothstep(dep, 0.01, 0.07) : 0
    const silenceFade =
      activeAct === 5 && dep >= 0.86
        ? 1 - THREE.MathUtils.smoothstep(dep, 0.86, 0.92)
        : 1
    const depEffectWeight = gradeWeight * silenceFade

    // Calm Wormhole-phase Chromatic Aberration (~60% softer) for subtle optical prism dispersion
    const whCaMask =
      activeAct === 5 && dep >= DEPARTURE_PHASES.WORMHOLE[0] && dep <= 0.80
        ? THREE.MathUtils.smoothstep(dep, DEPARTURE_PHASES.WORMHOLE[0], 0.71) *
        (1 - THREE.MathUtils.smoothstep(dep, 0.79, 0.80))
        : 0
    const releaseCa =
      activeAct === 5 && dep >= DEPARTURE_PHASES.BINARY_STAR[0]
        ? THREE.MathUtils.smoothstep(dep, DEPARTURE_PHASES.BINARY_STAR[0], 0.36) *
        0.0014 *
        (1 - 0.62 * whCaMask) *
        (1 - THREE.MathUtils.smoothstep(dep, 0.785, 0.799))
        : 0
    const wormholeCa =
      activeAct === 5 && dep >= DEPARTURE_PHASES.WORMHOLE[0] && dep <= 0.799
        ? THREE.MathUtils.smoothstep(dep, DEPARTURE_PHASES.WORMHOLE[0], 0.735) *
        (1 - THREE.MathUtils.smoothstep(dep, 0.785, 0.798)) *
        0.00032
        : 0
    // Dynamic selective Bloom boost (+0.20) during Slingshot ignition (0.175 -> 0.22) & Wormhole exit flash (0.788 -> 0.802)
    const slingshotBloomBoost =
      activeAct === 5 && !reducedMotion && dep >= 0.175 && dep <= 0.22
        ? Math.sin(THREE.MathUtils.clamp((dep - 0.175) / 0.045, 0, 1) * Math.PI) * 0.20
        : 0
    const exitBloomBoost =
      activeAct === 5 && !reducedMotion && dep >= 0.788 && dep <= 0.802
        ? Math.sin(THREE.MathUtils.clamp((dep - 0.788) / 0.014, 0, 1) * Math.PI) * 0.20
        : 0
    const isLookBack = activeAct === 5 && dep >= DEPARTURE_PHASES.REAR_CAM[0] && dep < DEPARTURE_PHASES.REAR_CAM[1]

    // Gate Bloom strictly: exact original Stops 0-5 defaults when dep <= 0.01,
    // smoothly blending to cinema threshold (0.90) & dynamic boost during Departure
    if (bloomRef.current) {
      const origIntensity = isMobile ? 0.72 : 0.9
      const depBaseIntensity = isMobile ? 0.68 : 0.75
      const blendedBase = THREE.MathUtils.lerp(origIntensity, depBaseIntensity, gradeWeight)
      const depIntensity = Math.min(
        0.95,
        (blendedBase + slingshotBloomBoost + exitBloomBoost) * (isDeparture ? 0.35 + 0.65 * silenceFade : 1.0),
      )
      bloomRef.current.intensity = activeAct === 5 ? depIntensity : origIntensity

      const lm = bloomRef.current.luminanceMaterial?.uniforms
      if (lm) {
        lm.threshold.value = activeAct === 5 ? THREE.MathUtils.lerp(0.72, 0.90, gradeWeight) : 0.72
        lm.smoothing.value = activeAct === 5 ? THREE.MathUtils.lerp(0.22, 0.20, gradeWeight) : 0.22
      }
    }

    // Transition scene background cleanly to pure #000000 right on wormhole exit (0.785 -> 0.799)
    if (state.scene.background instanceof THREE.Color) {
      const voidT =
        activeAct === 5
          ? reducedMotion
            ? THREE.MathUtils.smoothstep(dep, 0.02, 0.25)
            : THREE.MathUtils.smoothstep(dep, 0.785, 0.799)
          : 0
      state.scene.background.lerpColors(BG_SPACE_COLOR, BG_PURE_BLACK, voidT)
    }

    // Departure Noise: strictly 0 on Stops 0-5 (dep <= 0.01) and at Ending (dep >= 0.88)
    const targetNoise = activeAct === 5
      ? (reducedMotion ? 0.012 : isLookBack ? 0.028 : 0.025) * depEffectWeight
      : 0.025

    if (chromaticRef.current && !isMobile && !reducedMotion) {
      // Strictly (0, 0) on Stops 0-5 & Contact Rest (dep <= 0.01) and Ending (dep >= 0.88)
      const ca = isLookBack
        ? 0.0004
        : activeAct === 5
          ? (0.0003 * depEffectWeight) + releaseCa + wormholeCa
          : holdSq * 0.0085
      chromaticRef.current.offset.set(ca, ca)
    }

    if (noiseRef.current?.blendMode?.opacity) {
      noiseRef.current.blendMode.opacity.value = targetNoise
    }

    if (vignetteRef.current) {
      if (activeAct === 5) {
        if (reducedMotion) {
          vignetteRef.current.offset = 0.45
          vignetteRef.current.darkness = 0.32 * depEffectWeight
        } else if (isLookBack) {
          vignetteRef.current.offset = 0.46
          vignetteRef.current.darkness = 0.28
        } else if (dep >= DEPARTURE_PHASES.BINARY_STAR[0]) {
          const vigT = THREE.MathUtils.smoothstep(dep, DEPARTURE_PHASES.BINARY_STAR[0], 0.36)
          vignetteRef.current.offset = 0.45 - vigT * 0.06
          vignetteRef.current.darkness = (0.32 + vigT * 0.08) * depEffectWeight
        } else {
          vignetteRef.current.offset = 0.45
          vignetteRef.current.darkness = 0.32 * depEffectWeight
        }
      } else {
        vignetteRef.current.offset = Math.max(0.06, 0.45 - hold * 0.34)
        vignetteRef.current.darkness = Math.min(0.96, 0.32 + hold * 0.60)
      }
    }

    if (lensRef.current) {
      const bend = reducedMotion ? 0 : -holdSq * 0.2
      lensRef.current.distortion.set(bend, bend)
    }
  })

  return (
    <EffectComposer multisampling={0} resolutionScale={isMobile ? 0.5 : 1}>
      <GravitationalLensing />
      <Bloom
        ref={bloomRef}
        mipmapBlur
        luminanceThreshold={0.72}
        luminanceSmoothing={0.22}
        intensity={isMobile ? 0.72 : 0.9}
        radius={isMobile ? 0.32 : 0.38}
        levels={isMobile ? 4 : 6}
        resolutionScale={0.5}
      />
      <LensDistortion
        ref={lensRef}
        distortion={[0, 0]}
        principalPoint={[0, 0]}
        focalLength={[1, 1]}
      />
      {!isMobile && !reducedMotion && (
        <ChromaticAberration
          ref={chromaticRef}
          radialModulation
          modulationOffset={0.18}
          offset={[0.0, 0.0]}
        />
      )}
      {isMobile ? <FXAA /> : <SMAA />}
      <DepartureGradeEffect />
      <Noise ref={noiseRef} opacity={0} premultiply />
      <Vignette ref={vignetteRef} offset={0.45} darkness={0} />
    </EffectComposer>
  )
}

function DeparturePrecompiler() {
  const activeSection = usePortfolioStore((state) => state.activeSection)
  const { gl, scene, camera } = useThree()
  const compiledRef = useRef(false)

  useEffect(() => {
    if (compiledRef.current || activeSection !== 'contact') return
    if (departureProgressRef.current >= 0.005) return

    let cancelled = false
    const run = () => {
      if (cancelled || compiledRef.current || departureProgressRef.current >= 0.005) return
      compiledRef.current = true

      // Temporarily mark hidden Act 5 meshes/groups visible & unculled synchronously and bind a
      // 1x1 HalfFloat renderTarget matching EffectComposer (linear, no tone mapping) so every
      // material compiles with the exact cache key used during live rendering (zero flash).
      const prevVisible = []
      const prevCulled = []
      scene.traverse((obj) => {
        if (obj.isLight) return
        if (!obj.visible) {
          prevVisible.push(obj)
          obj.visible = true
        }
        if (obj.frustumCulled) {
          prevCulled.push(obj)
          obj.frustumCulled = false
        }
      })

      const prevRT = gl.getRenderTarget()
      const dummyRT = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
      })

      try {
        // Render 1x1 offscreen frame through the exact same path/renderTarget type as EffectComposer
        // so every material (including DoubleSide & PBR variants) hits the live program cache.
        gl.setRenderTarget(dummyRT)
        gl.render(scene, camera)
      } finally {
        gl.setRenderTarget(prevRT)
        dummyRT.dispose()
        for (let i = 0; i < prevVisible.length; i++) prevVisible[i].visible = false
        for (let i = 0; i < prevCulled.length; i++) prevCulled[i].frustumCulled = true
      }
    }

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 1200 })
      return () => {
        cancelled = true
        window.cancelIdleCallback?.(id)
      }
    }

    const timer = window.setTimeout(run, 350)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeSection, gl, scene, camera])

  return null
}

export default function App() {
  const act = usePortfolioStore((state) => state.act)
  const journeyPhase = usePortfolioStore((state) => state.journeyPhase)

  const showAct3Remnants =
    act === 3 ||
    (act === 4 && (journeyPhase === 'departure' || journeyPhase === 'warp'))

  return (
    <div
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
      }}
    >
      <Canvas
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [0, 0, 6], fov: 45 }}
        onPointerMissed={() => {
          const state = usePortfolioStore.getState()
          if (state.focusedConstellation !== null) {
            state.setFocusedConstellation(null)
          }
          if (useOrreryStore.getState().locked !== null) {
            useOrreryStore.getState().unlock()
          }
          if (state.focusedActivityMonth !== null) {
            state.setFocusedActivityMonth(null)
          }
        }}
      >
        <color attach="background" args={['#02030a']} />

        {act === 1 && <Act1Scene />}
        {act === 2 && <Act2Scene />}
        {showAct3Remnants && <CosmicBackdrop />}
        {(act === 3 || (act === 4 && (journeyPhase === 'departure' || journeyPhase === 'warp'))) && <DistantGalaxy />}
        {act === 3 && <ShootingStar />}
        {(act === 3 || act === 4) && <DeepSpaceField />}
        {(act === 2 || showAct3Remnants) && <StardustSystem />}
        {act === 4 && <Act4Scene />}
        {((act === 4 && journeyPhase === 'dive') || act === 5) && (
          <>
            <LocalSpaceField />
            <AboutPlanet />
          </>
        )}
        {act === 5 && (
          <>
            <FlightController />
            <SkillsOrrery3D />
            <ProjectsHorizon3D />
            <OrbitOfWork />
            <DistantRepoGalaxy />
            <EducationAstrolabe3D />
            <BlackHoleForeshadow />
            <BlackHole />
            <DepartureEdgeHaze />
            <DepartureUniverseEdge />
            <DepartureStarfield />
            <DepartureBinarySystem />
            <DepartureRingedSystem />
            <DepartureNebulaPillars />
            <DepartureCollidingGalaxies />
            <DepartureLandmarks />
            <DepartureWormhole />
            <DepartureForegroundDust />
            <DepartureSystem />
            <DeparturePrecompiler />
          </>
        )}

        <PostEffects />
      </Canvas>

      {act === 1 && <Act1Overlay />}
      {(act === 3 || act === 4) && <Act3Overlay />}
      {(act === 4 || act === 5) && <TopNav />}
      {act === 5 && (
        <>
          <AboutOverlay />
          <SkillsOrrery />
          <ProjectsHorizonHUD />
          <ActivityOverlay />
          <EducationOverlay />
          <ContactOverlay />
          <DepartureHUD />
          <DepartureRearCamOverlay />
          <DepartureEndingOverlay />
        </>
      )}
    </div>
  )
}
