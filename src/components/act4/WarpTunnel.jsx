import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { journeyTimelineRef } from '../../store/usePortfolioStore'

const STREAK_COUNT = 1500
const WARP_START = 1.0
const WARP_DURATION = 2.0
const TUNNEL_LENGTH = 46

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const warpVertexShader = /* glsl */ `
  uniform float uTravelDist;
  uniform float uStretch;
  uniform float uTintShift;
  uniform float uOpacity;

  attribute vec4 aStreak; // (angle, radius, zOffset, speedFactor)
  attribute vec2 aQuadUv; // (across [0..1], along [0..1])
  attribute float aSeed;

  varying vec2 vUv;
  varying float vColorMix;
  varying float vAlpha;

  void main() {
    float angle = aStreak.x;
    float radius = aStreak.y;
    float zOffset = aStreak.z;
    float speedFactor = aStreak.w;

    // Loop streaks endlessly toward the camera (+Z) along the tunnel cylinder
    float z = -mod(zOffset - uTravelDist * speedFactor, ${TUNNEL_LENGTH.toFixed(1)});

    float streakLen = (0.28 + aSeed * 0.45) * (0.2 + uStretch * 9.5);
    float halfWidth = 0.011 + aSeed * 0.014;

    float along = aQuadUv.y; // 0 = tail (+Z toward camera? Wait: 0 = tail behind, 1 = leading tip toward camera)
    float across = aQuadUv.x - 0.5;

    vec2 radialDir = vec2(cos(angle), sin(angle));
    vec2 tangentDir = vec2(-radialDir.y, radialDir.x);

    vec3 centerPos = vec3(radialDir * radius, z);
    // Stretch along Z: leading edge (along = 1) ahead toward camera (+Z), tail stretching into -Z
    float zLocal = (along - 0.5) * streakLen;
    vec3 worldPos = centerPos + vec3(tangentDir * across * halfWidth * 2.0, zLocal);

    // Fade streaks smoothly at far tunnel entry and right near camera lens
    float farFade = smoothstep(-${TUNNEL_LENGTH.toFixed(1)}, -${(TUNNEL_LENGTH - 8).toFixed(1)}, worldPos.z);
    float nearFade = 1.0 - smoothstep(-3.2, -0.4, worldPos.z);

    vUv = aQuadUv;
    vColorMix = clamp(uTintShift + (aSeed - 0.5) * 0.25, 0.0, 1.0);
    vAlpha = uOpacity * farFade * nearFade * (0.55 + aSeed * 0.45);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`

const warpFragmentShader = /* glsl */ `
  uniform vec3 uBlue;
  uniform vec3 uViolet;
  uniform vec3 uCoreTip;

  varying vec2 vUv;
  varying float vColorMix;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    // Razor-crisp centerline across quad width
    float acrossDist = abs(vUv.x - 0.5) * 2.0;
    float widthMask = exp(-acrossDist * acrossDist * 5.2);

    // Taper smoothly from dim tail (y = 0) to bright leading tip (y = 1)
    float along = clamp(vUv.y, 0.0, 1.0);
    float tailFade = pow(along, 1.65) * (1.0 - smoothstep(0.9, 1.0, along));
    float dTip = (along - 0.9) / 0.09;
    float tipGlow = exp(-dTip * dTip);

    vec3 baseTint = mix(uBlue, uViolet, vColorMix);
    vec3 color = mix(baseTint * 1.35, uCoreTip, tipGlow * 0.65);

    float alpha = widthMask * (tailFade * 0.85 + tipGlow * 0.75) * vAlpha;
    gl_FragColor = vec4(color * alpha, alpha);
  }
`

export default function WarpTunnel() {
  const groupRef = useRef(null)
  const meshRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)

  const camera = useThree((state) => state.camera)
  const travelDistRef = useRef(0)
  const warmedRef = useRef(false)

  const { positions, streaks, quadUvs, seeds, indices } = useMemo(() => {
    const rand = createSeededRandom(4042026)
    const vertCount = STREAK_COUNT * 4
    const posArray = new Float32Array(vertCount * 3)
    const streakArray = new Float32Array(vertCount * 4)
    const uvArray = new Float32Array(vertCount * 2)
    const seedArray = new Float32Array(vertCount)
    const indexArray = new Uint32Array(STREAK_COUNT * 6)

    for (let i = 0; i < STREAK_COUNT; i++) {
      const angle = rand() * Math.PI * 2
      // Keep central cylinder clear around target galaxy, dense outer tunnel
      const radius = 0.95 + Math.pow(rand(), 0.78) * 5.4
      const zOffset = rand() * TUNNEL_LENGTH
      const speedFactor = 0.72 + rand() * 0.68
      const seedVal = rand()

      const vBase = i * 4
      const uvs = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]

      for (let v = 0; v < 4; v++) {
        const vi = vBase + v
        streakArray[vi * 4] = angle
        streakArray[vi * 4 + 1] = radius
        streakArray[vi * 4 + 2] = zOffset
        streakArray[vi * 4 + 3] = speedFactor

        uvArray[vi * 2] = uvs[v][0]
        uvArray[vi * 2 + 1] = uvs[v][1]
        seedArray[vi] = seedVal
      }

      const iBase = i * 6
      indexArray[iBase] = vBase
      indexArray[iBase + 1] = vBase + 1
      indexArray[iBase + 2] = vBase + 2
      indexArray[iBase + 3] = vBase
      indexArray[iBase + 4] = vBase + 2
      indexArray[iBase + 5] = vBase + 3
    }

    return {
      positions: posArray,
      streaks: streakArray,
      quadUvs: uvArray,
      seeds: seedArray,
      indices: indexArray,
    }
  }, [])

  const uniforms = useMemo(
    () => ({
      uTravelDist: { value: 0 },
      uStretch: { value: 0 },
      uTintShift: { value: 0 },
      uOpacity: { value: 0 },
      uBlue: { value: new THREE.Color('#38bdf8') },
      uViolet: { value: new THREE.Color('#7c3aed') },
      uCoreTip: { value: new THREE.Color(1.9, 2.05, 2.55) },
    }),
    [],
  )

  useEffect(() => {
    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((_, delta) => {
    if (!groupRef.current || !meshRef.current || !matRef.current) return

    // Lock tunnel directly to camera's forward axis
    groupRef.current.position.copy(camera.position)
    groupRef.current.quaternion.copy(camera.quaternion)

    if (!warmedRef.current) {
      warmedRef.current = true
      meshRef.current.visible = true
      matRef.current.uniforms.uOpacity.value = 0
      return
    }

    const t = journeyTimelineRef.current.time
    const dt = Math.min(delta, 0.1)

    if (t < WARP_START || t >= WARP_START + WARP_DURATION) {
      meshRef.current.visible = false
      matRef.current.uniforms.uOpacity.value = 0
      return
    }

    meshRef.current.visible = true
    const rawWarp = Math.max(0, Math.min(1, (t - WARP_START) / WARP_DURATION))
    const ramp = rawWarp * rawWarp * (3 - 2 * rawWarp)

    // Smoothly accelerate speed & stretch from 0 to peak over the 2s warp
    const speed = 4.0 + Math.pow(rawWarp, 1.55) * 44.0
    travelDistRef.current += speed * dt

    const fadeIn = THREE.MathUtils.smoothstep(t, WARP_START, WARP_START + 0.25)

    matRef.current.uniforms.uTravelDist.value = travelDistRef.current
    matRef.current.uniforms.uStretch.value = Math.pow(ramp, 1.25)
    matRef.current.uniforms.uTintShift.value = ramp
    matRef.current.uniforms.uOpacity.value = fadeIn
  })

  return (
    <group ref={groupRef} name="warp-tunnel">
      <mesh ref={meshRef} frustumCulled={false} renderOrder={6}>
        <bufferGeometry ref={geoRef}>
          <bufferAttribute
            attach="attributes-position"
            args={[positions, 3]}
          />
          <bufferAttribute
            attach="attributes-aStreak"
            args={[streaks, 4]}
          />
          <bufferAttribute
            attach="attributes-aQuadUv"
            args={[quadUvs, 2]}
          />
          <bufferAttribute
            attach="attributes-aSeed"
            args={[seeds, 1]}
          />
          <bufferAttribute
            attach="index"
            args={[indices, 1]}
          />
        </bufferGeometry>
        <shaderMaterial
          ref={matRef}
          uniforms={uniforms}
          vertexShader={warpVertexShader}
          fragmentShader={warpFragmentShader}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
