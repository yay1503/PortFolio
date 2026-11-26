import { Canvas } from '@react-three/fiber'
import { Bloom, EffectComposer } from '@react-three/postprocessing'

export default function App() {
  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <Canvas
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [0, 0, 6], fov: 45 }}
      >
        <color attach="background" args={['#03050c']} />

        {/* Temporary HDR sphere to verify selective bloom */}
        <mesh position={[0, 0, 0]}>
          <sphereGeometry args={[0.16, 32, 32]} />
          <meshBasicMaterial color={[2, 2, 2]} toneMapped={false} />
        </mesh>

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
