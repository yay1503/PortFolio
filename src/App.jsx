import { Canvas } from '@react-three/fiber'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import Act1Scene from './components/act1/Act1Scene'
import { usePortfolioStore } from './store/usePortfolioStore'

export default function App() {
  const act = usePortfolioStore((state) => state.act)

  return (
    <div
      style={{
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

        <EffectComposer>
          <Bloom
            mipmapBlur
            luminanceThreshold={1.1}
            intensity={0.85}
          />
        </EffectComposer>
      </Canvas>
    </div>
  )
}
