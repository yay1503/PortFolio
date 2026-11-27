import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  liveHoldProgressRef,
  supernovaTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import CameraRig from './CameraRig'
import ShockwaveRing from './ShockwaveRing'

const COLLAPSE_DURATION = 0.35
const FREEZE_END = 0.85
const FLASH_DURATION = 0.45

const START_SCALE = 0.12
const PINPRICK_SCALE = 0.008

const START_COLOR = new THREE.Color(0.71, 2.6, 5.31)
const PINPRICK_COLOR = new THREE.Color(3.2, 4.2, 6.5)
const HALO_START_COLOR = new THREE.Color(0.22, 0.62, 1.0)

const haloVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPosition.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const haloFragmentShader = /* glsl */ `
  uniform float uPulse;
  uniform vec3 uColor;

  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float ndotv = max(dot(N, V), 0.0);

    float innerGlow = pow(ndotv, 3.5) * 0.42;
    float outerMist = pow(ndotv, 8.0) * 0.38;
    float alpha = (innerGlow + outerMist) * uPulse;

    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`

const flashVertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const flashFragmentShader = /* glsl */ `
  uniform float uIntensity;

  void main() {
    if (uIntensity <= 0.001) {
      discard;
    }
    gl_FragColor = vec4(vec3(1.45, 1.48, 1.55) * uIntensity, uIntensity);
  }
`

export default function Act2Scene() {
  const coreMeshRef = useRef(null)
  const coreGeoRef = useRef(null)
  const coreMatRef = useRef(null)

  const haloMeshRef = useRef(null)
  const haloGeoRef = useRef(null)
  const haloMatRef = useRef(null)

  const flashMeshRef = useRef(null)
  const flashGeoRef = useRef(null)
  const flashMatRef = useRef(null)

  const elapsedRef = useRef(0)
  const phaseRef = useRef('collapse')
  const detonatedRef = useRef(false)

  const haloUniforms = useMemo(
    () => ({
      uPulse: { value: 1.15 },
      uColor: { value: HALO_START_COLOR.clone() },
    }),
    [],
  )

  const flashUniforms = useMemo(
    () => ({
      uIntensity: { value: 0 },
    }),
    [],
  )

  useEffect(() => {
    liveHoldProgressRef.current = 0
    supernovaTimelineRef.current.phase = 'collapse'
    supernovaTimelineRef.current.elapsed = 0

    const coreGeo = coreGeoRef.current
    const coreMat = coreMatRef.current
    const haloGeo = haloGeoRef.current
    const haloMat = haloMatRef.current
    const flashGeo = flashGeoRef.current
    const flashMat = flashMatRef.current

    return () => {
      coreGeo?.dispose()
      coreMat?.dispose()
      haloGeo?.dispose()
      haloMat?.dispose()
      flashGeo?.dispose()
      flashMat?.dispose()
    }
  }, [])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.12)
    elapsedRef.current += dt
    const t = elapsedRef.current
    supernovaTimelineRef.current.elapsed = t

    if (t < COLLAPSE_DURATION) {
      // 0.0s - 0.35s: rapid collapse to razor-sharp 0.008 pinprick
      const raw = t / COLLAPSE_DURATION
      const eased = 1 - Math.pow(1 - raw, 3)

      const scale = THREE.MathUtils.lerp(START_SCALE, PINPRICK_SCALE, eased)
      if (coreMeshRef.current) {
        coreMeshRef.current.visible = true
        coreMeshRef.current.position.set(0, 0, 0)
        coreMeshRef.current.scale.setScalar(scale)
      }
      if (coreMatRef.current) {
        coreMatRef.current.color
          .copy(START_COLOR)
          .lerp(PINPRICK_COLOR, eased)
      }
      if (haloMeshRef.current) {
        haloMeshRef.current.visible = true
        haloMeshRef.current.scale.setScalar(
          THREE.MathUtils.lerp(0.75, 0.02, eased),
        )
      }
      if (haloMatRef.current) {
        haloMatRef.current.uniforms.uPulse.value = 1.15 * (1 - eased)
      }
      if (flashMeshRef.current) {
        flashMeshRef.current.visible = false
      }
    } else if (t < FREEZE_END) {
      // 0.35s - 0.85s: 0.5s dead-still silence before detonation
      if (phaseRef.current !== 'freeze') {
        phaseRef.current = 'freeze'
        supernovaTimelineRef.current.phase = 'freeze'
        usePortfolioStore.getState().setSupernovaPhase('freeze')
      }

      if (coreMeshRef.current) {
        coreMeshRef.current.visible = true
        coreMeshRef.current.position.set(0, 0, 0)
        coreMeshRef.current.scale.setScalar(PINPRICK_SCALE)
      }
      if (coreMatRef.current) {
        coreMatRef.current.color.copy(PINPRICK_COLOR)
      }
      if (haloMeshRef.current) {
        haloMeshRef.current.visible = false
      }
      if (flashMeshRef.current) {
        flashMeshRef.current.visible = false
      }
    } else {
      // >= 0.85s: Detonation (white flash + shockwave + camera shake)
      if (!detonatedRef.current) {
        detonatedRef.current = true
        phaseRef.current = 'detonate'
        supernovaTimelineRef.current.phase = 'detonate'
        usePortfolioStore.getState().setSupernovaPhase('detonate')
        console.log('DETONATE')
      }

      if (coreMeshRef.current) {
        coreMeshRef.current.visible = false
      }
      if (haloMeshRef.current) {
        haloMeshRef.current.visible = false
      }

      const sinceDetonate = t - FREEZE_END
      if (flashMeshRef.current && flashMatRef.current) {
        if (sinceDetonate < FLASH_DURATION) {
          const norm = sinceDetonate / FLASH_DURATION
          const flash = Math.exp(-6.0 * norm) * (1 - norm * norm)
          flashMeshRef.current.visible = true
          flashMatRef.current.uniforms.uIntensity.value = flash
        } else {
          flashMeshRef.current.visible = false
          flashMatRef.current.uniforms.uIntensity.value = 0
        }
      }
    }
  })

  return (
    <group name="act-2-scene" position={[0, 0, 0]}>
      <CameraRig />

      {/* Collapsed star pinprick & collapsing halo */}
      <mesh ref={coreMeshRef} scale={START_SCALE}>
        <sphereGeometry ref={coreGeoRef} args={[1, 32, 32]} />
        <meshBasicMaterial
          ref={coreMatRef}
          color={[0.71, 2.6, 5.31]}
          toneMapped={false}
        />
      </mesh>

      <mesh ref={haloMeshRef} scale={0.75}>
        <sphereGeometry ref={haloGeoRef} args={[1, 32, 32]} />
        <shaderMaterial
          ref={haloMatRef}
          uniforms={haloUniforms}
          vertexShader={haloVertexShader}
          fragmentShader={haloFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Expanding shockwave ring */}
      <ShockwaveRing />

      {/* Fullscreen white detonation flash quad */}
      <mesh
        ref={flashMeshRef}
        visible={false}
        frustumCulled={false}
        renderOrder={999}
      >
        <planeGeometry ref={flashGeoRef} args={[2, 2]} />
        <shaderMaterial
          ref={flashMatRef}
          uniforms={flashUniforms}
          vertexShader={flashVertexShader}
          fragmentShader={flashFragmentShader}
          transparent
          depthTest={false}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
