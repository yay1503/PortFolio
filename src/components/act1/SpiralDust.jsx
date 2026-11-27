import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

const PARTICLE_COUNT = 1800

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const spiralVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uHoldProgress;
  uniform float uPixelRatio;

  attribute vec3 aColor;
  attribute vec4 aSeed;

  varying vec3 vColor;
  varying float vBrightness;

  void main() {
    float h = clamp(uHoldProgress, 0.0, 1.0);
    float pull = pow(h, 1.65);

    // Gentle 3D ambient drift at idle
    float idlePhase = aSeed.x + uTime * (0.12 + aSeed.y * 0.14);
    vec3 driftPos = position;
    driftPos.x += sin(idlePhase) * 0.16;
    driftPos.y += cos(idlePhase * 0.83 + aSeed.w * 6.28318) * 0.14;
    driftPos.z += sin(idlePhase * 0.67 + aSeed.x) * 0.16;

    // Logarithmic inward spiral as uHoldProgress -> 1
    float r0 = max(length(driftPos.xy), 0.001);
    float angle0 = atan(driftPos.y, driftPos.x);

    float contract = mix(1.0, exp(-2.8 - aSeed.w * 1.2), pull);
    float r = r0 * contract;

    float logRatio = log(max(r0, 0.15) / max(r, 0.04));
    float angularTwist =
      pull * (3.2 + 1.8 * logRatio) +
      uTime * (0.4 * pull + 1.75 * pull * pull);

    float angle = angle0 + angularTwist;
    float z = driftPos.z * (1.0 - pull * 0.92);

    vec3 finalPos = vec3(cos(angle) * r, sin(angle) * r, z);
    vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);

    float inwardFactor = clamp(1.0 - r / r0, 0.0, 1.0);
    vColor = aColor;
    vBrightness =
      (0.38 + aSeed.w * 0.34) * (1.0 + pull * 1.35 + inwardFactor * 1.05);

    float baseSize = aSeed.z * 22.0 * uPixelRatio * (1.0 + pull * 0.35);
    gl_PointSize = clamp(baseSize / max(-mvPosition.z, 0.6), 1.5, 16.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const spiralFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vBrightness;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float falloff = exp(-dist * dist * 4.2) * smoothstep(1.0, 0.18, dist);
    float alpha = falloff * vBrightness;

    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`

export default function SpiralDust({ holdProgressRef }) {
  const gl = useThree((state) => state.gl)
  const materialRef = useRef(null)
  const geometryRef = useRef(null)

  const { positions, colors, seeds } = useMemo(() => {
    const rand = createSeededRandom(15032026)
    const posArray = new Float32Array(PARTICLE_COUNT * 3)
    const colArray = new Float32Array(PARTICLE_COUNT * 3)
    const seedArray = new Float32Array(PARTICLE_COUNT * 4)

    const coolWhite = new THREE.Color('#dce8ff')
    const electricBlue = new THREE.Color('#38bdf8')
    const subtleViolet = new THREE.Color('#7c3aed')
    const tempColor = new THREE.Color()

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Wide 3D radial distribution leaving clear negative space right around the core
      const angle = rand() * Math.PI * 2
      const radius = 0.75 + Math.pow(rand(), 0.75) * 4.9
      const z = (rand() - 0.5) * 4.6

      posArray[i * 3] = Math.cos(angle) * radius
      posArray[i * 3 + 1] = Math.sin(angle) * radius * 0.78
      posArray[i * 3 + 2] = z

      const paletteRoll = rand()
      if (paletteRoll < 0.52) {
        tempColor.copy(coolWhite)
      } else if (paletteRoll < 0.82) {
        tempColor.copy(electricBlue)
      } else {
        tempColor.copy(subtleViolet)
      }

      const shade = 0.75 + rand() * 0.35
      colArray[i * 3] = tempColor.r * shade
      colArray[i * 3 + 1] = tempColor.g * shade
      colArray[i * 3 + 2] = tempColor.b * shade

      seedArray[i * 4] = rand() * Math.PI * 2
      seedArray[i * 4 + 1] = 0.4 + rand() * 0.8
      seedArray[i * 4 + 2] = 0.65 + rand() * 0.95
      seedArray[i * 4 + 3] = rand()
    }

    return {
      positions: posArray,
      colors: colArray,
      seeds: seedArray,
    }
  }, [])

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uHoldProgress: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
    }),
    [gl],
  )

  useEffect(() => {
    const geometry = geometryRef.current
    const material = materialRef.current
    return () => {
      geometry?.dispose()
      material?.dispose()
    }
  }, [])

  useFrame((state) => {
    if (!materialRef.current) return
    materialRef.current.uniforms.uTime.value = state.clock.elapsedTime
    materialRef.current.uniforms.uHoldProgress.value = holdProgressRef
      ? holdProgressRef.current
      : 0
    materialRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
  })

  return (
    <points frustumCulled={false}>
      <bufferGeometry ref={geometryRef}>
        <bufferAttribute
          attach="attributes-position"
          args={[positions, 3]}
        />
        <bufferAttribute
          attach="attributes-aColor"
          args={[colors, 3]}
        />
        <bufferAttribute
          attach="attributes-aSeed"
          args={[seeds, 4]}
        />
      </bufferGeometry>
      <shaderMaterial
        ref={materialRef}
        uniforms={uniforms}
        vertexShader={spiralVertexShader}
        fragmentShader={spiralFragmentShader}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </points>
  )
}
