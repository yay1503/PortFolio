import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { galaxyTargetRef } from '../../store/usePortfolioStore'

const GALAXY_COUNT = 1200

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const galaxyVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uFade;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    vColor = aColor;
    vAlpha = aAlpha * uFade;

    gl_PointSize = clamp((aSize * 28.0 * uPixelRatio) / depth, 1.0, 5.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const galaxyFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float falloff = exp(-dist * dist * 4.6) * smoothstep(1.0, 0.12, dist);
    float alpha = falloff * vAlpha;

    gl_FragColor = vec4(vColor, alpha);
  }
`

export default function DistantGalaxy() {
  const gl = useThree((state) => state.gl)

  const anchorRef = useRef(null)
  const spinRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)
  const fadeRef = useRef(0)

  const { positions, colors, sizes, alphas } = useMemo(() => {
    const rand = createSeededRandom(900315)
    const posArray = new Float32Array(GALAXY_COUNT * 3)
    const colArray = new Float32Array(GALAXY_COUNT * 3)
    const sizeArray = new Float32Array(GALAXY_COUNT)
    const alphaArray = new Float32Array(GALAXY_COUNT)

    const warmCore = new THREE.Color('#fff2d6')
    const midBlue = new THREE.Color('#60a5fa')
    const armViolet = new THREE.Color('#7c3aed')
    const temp = new THREE.Color()

    const maxRadius = 2.85

    for (let i = 0; i < GALAXY_COUNT; i++) {
      const isCore = rand() < 0.18
      let r
      let theta

      if (isCore) {
        r = Math.pow(rand(), 1.6) * 0.42
        theta = rand() * Math.PI * 2
      } else {
        const armIndex = i % 2
        r = 0.18 + Math.pow(rand(), 1.15) * (maxRadius - 0.18)
        const baseTheta = armIndex * Math.PI + 3.05 * Math.log(1 + r * 3.4)
        const armScatter = (rand() + rand() - 1) * (0.28 + r * 0.18)
        theta = baseTheta + armScatter
      }

      const zThickness = (rand() - 0.5) * 0.16 * Math.exp(-r * 0.55)
      posArray[i * 3] = Math.cos(theta) * r
      posArray[i * 3 + 1] = Math.sin(theta) * r
      posArray[i * 3 + 2] = zThickness

      const radialT = Math.min(1, r / maxRadius)
      if (radialT < 0.35) {
        temp.copy(warmCore).lerp(midBlue, radialT / 0.35)
      } else {
        temp.copy(midBlue).lerp(armViolet, (radialT - 0.35) / 0.65)
      }

      const brightness = isCore ? 0.78 + rand() * 0.18 : 0.44 + (1 - radialT) * 0.34
      colArray[i * 3] = temp.r * brightness
      colArray[i * 3 + 1] = temp.g * brightness
      colArray[i * 3 + 2] = temp.b * brightness

      sizeArray[i] = isCore ? 0.78 + rand() * 0.55 : 0.52 + rand() * 0.58
      alphaArray[i] = isCore
        ? 0.62 + rand() * 0.25
        : (0.34 + rand() * 0.36) * (1 - radialT * 0.55)
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      alphas: alphaArray,
    }
  }, [])

  const uniforms = useMemo(
    () => ({
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
    }),
    [gl],
  )

  useEffect(() => {
    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)

    if (fadeRef.current < 1) {
      fadeRef.current = Math.min(1, fadeRef.current + dt / 1.4)
    }

    if (anchorRef.current) {
      const fovRad = THREE.MathUtils.degToRad(state.camera.fov)
      const dist = state.camera.position.z - -15
      const visibleHeight = 2 * Math.tan(fovRad * 0.5) * dist
      const aspect = state.size.width / Math.max(1, state.size.height)
      const visibleWidth = visibleHeight * aspect

      const targetX = Math.min(9.5, visibleWidth * 0.36)
      const targetY = Math.min(5.5, visibleHeight * 0.32)
      anchorRef.current.position.x = targetX
      anchorRef.current.position.y = targetY
      galaxyTargetRef.current.set(targetX, targetY, -15)
    }

    if (spinRef.current) {
      spinRef.current.rotation.z += dt * 0.045
    }

    if (matRef.current) {
      matRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
      matRef.current.uniforms.uFade.value = fadeRef.current
    }
  })

  return (
    <group
      ref={anchorRef}
      name="distant-galaxy"
      position={[8.2, 4.8, -15]}
      rotation={[1.05, 0.36, -0.42]}
    >
      <points ref={spinRef} frustumCulled={false} renderOrder={2}>
        <bufferGeometry ref={geoRef}>
          <bufferAttribute
            attach="attributes-position"
            args={[positions, 3]}
          />
          <bufferAttribute
            attach="attributes-aColor"
            args={[colors, 3]}
          />
          <bufferAttribute
            attach="attributes-aSize"
            args={[sizes, 1]}
          />
          <bufferAttribute
            attach="attributes-aAlpha"
            args={[alphas, 1]}
          />
        </bufferGeometry>
        <shaderMaterial
          ref={matRef}
          uniforms={uniforms}
          vertexShader={galaxyVertexShader}
          fragmentShader={galaxyFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  )
}
