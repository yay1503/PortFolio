import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  LensDistortion,
  Noise,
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
import DistantRepoGalaxy from './components/act5/DistantRepoGalaxy'
import FlightController from './components/act5/FlightController'
import GravitationalLensing from './components/act5/GravitationalLensing'
import LocalSpaceField from './components/act5/LocalSpaceField'
import OrbitOfWork from './components/act5/OrbitOfWork'
import PlungeRingReplay from './components/act5/PlungeRingReplay'
import ProjectWorlds from './components/act5/ProjectWorlds'
import SkillsConstellations from './components/act5/SkillsConstellations'
import StellarNursery from './components/act5/StellarNursery'
import StardustSystem from './components/shared/StardustSystem'
import Act1Overlay from './components/ui/Act1Overlay'
import Act3Overlay from './components/ui/Act3Overlay'
import AboutOverlay from './components/ui/AboutOverlay'
import ActivityOverlay from './components/ui/ActivityOverlay'
import ContactOverlay from './components/ui/ContactOverlay'
import EducationOverlay from './components/ui/EducationOverlay'
import PlungeRingHud from './components/ui/PlungeRingHud'
import ProjectPanel from './components/ui/ProjectPanel'
import ProjectsOverlay from './components/ui/ProjectsOverlay'
import SkillsOverlay from './components/ui/SkillsOverlay'
import TopNav from './components/ui/TopNav'
import {
  journeyTimelineRef,
  liveHoldProgressRef,
  plungeProgressRef,
  supernovaTimelineRef,
  usePortfolioStore,
} from './store/usePortfolioStore'

function PostEffects() {
  const chromaticRef = useRef(null)
  const vignetteRef = useRef(null)
  const lensRef = useRef(null)
  const intensityRef = useRef(0)

  useFrame((_, delta) => {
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
    } else if (activeAct === 5) {
      const whirlT = THREE.MathUtils.smoothstep(plungeProgressRef.current, 0.10, 0.35)
      targetIntensity = whirlT * 0.88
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

    const plungeWhirl =
      activeAct === 5
        ? THREE.MathUtils.smoothstep(plungeProgressRef.current, 0.10, 0.35)
        : 0

    if (chromaticRef.current) {
      const ca =
        activeAct === 5 && plungeWhirl > 0
          ? 0.0003 + plungeWhirl * plungeWhirl * 0.002
          : 0.0003 + holdSq * 0.0085
      chromaticRef.current.offset.set(ca, ca)
    }

    if (vignetteRef.current) {
      vignetteRef.current.offset = Math.max(0.14, 0.45 - hold * 0.34)
      vignetteRef.current.darkness = Math.min(0.88, 0.32 + hold * 0.62)
    }

    if (lensRef.current) {
      const bend = -holdSq * 0.2
      lensRef.current.distortion.set(bend, bend)
    }
  })

  return (
    <EffectComposer>
      <GravitationalLensing />
      <Bloom
        mipmapBlur
        luminanceThreshold={0.72}
        luminanceSmoothing={0.22}
        intensity={0.9}
        radius={0.38}
      />
      <LensDistortion
        ref={lensRef}
        distortion={[0, 0]}
        principalPoint={[0, 0]}
        focalLength={[1, 1]}
      />
      <ChromaticAberration
        ref={chromaticRef}
        radialModulation
        modulationOffset={0.18}
        offset={[0.0003, 0.0003]}
      />
      <Noise opacity={0.025} premultiply />
      <Vignette ref={vignetteRef} offset={0.45} darkness={0.32} />
    </EffectComposer>
  )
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
            <SkillsConstellations />
            <ProjectWorlds />
            <OrbitOfWork />
            <DistantRepoGalaxy />
            <StellarNursery />
            <BlackHoleForeshadow />
            <BlackHole />
            <PlungeRingReplay />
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
          <SkillsOverlay />
          <ProjectsOverlay />
          <ActivityOverlay />
          <EducationOverlay />
          <ContactOverlay />
          <PlungeRingHud />
          <ProjectPanel />
        </>
      )}
    </div>
  )
}
