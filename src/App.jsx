import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  LensDistortion,
  Vignette,
} from '@react-three/postprocessing'
import Act1Scene from './components/act1/Act1Scene'
import Act1Overlay from './components/ui/Act1Overlay'
import {
  liveHoldProgressRef,
  usePortfolioStore,
} from './store/usePortfolioStore'

function PostEffects() {
  const chromaticRef = useRef(null)
  const vignetteRef = useRef(null)
  const lensRef = useRef(null)

  useFrame(() => {
    const activeAct = usePortfolioStore.getState().act
    const hold = activeAct === 1 ? liveHoldProgressRef.current : 0
    const holdSq = hold * hold

    if (chromaticRef.current) {
      const ca = 0.0003 + holdSq * 0.0085
      chromaticRef.current.offset.set(ca, ca)
    }

    if (vignetteRef.current) {
      vignetteRef.current.offset = 0.45 - hold * 0.22
      vignetteRef.current.darkness = 0.32 + hold * 0.5
    }

    if (lensRef.current) {
      const bend = -holdSq * 0.22
      lensRef.current.distortion.set(bend, bend)
    }
  })

  return (
    <EffectComposer>
      <Bloom mipmapBlur luminanceThreshold={1.1} intensity={0.85} />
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
      <Vignette ref={vignetteRef} offset={0.45} darkness={0.32} />
    </EffectComposer>
  )
}

export default function App() {
  const act = usePortfolioStore((state) => state.act)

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
      >
        <color attach="background" args={['#03050c']} />

        {act === 1 && <Act1Scene />}

        <PostEffects />
      </Canvas>

      {act === 1 && <Act1Overlay />}
    </div>
  )
}
