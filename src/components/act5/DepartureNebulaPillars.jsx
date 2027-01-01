import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const PROTOSTAR_COUNT = 72

// 12 broad, staggered diagonal Orion / Carina-inspired cosmic cloud banks
// (wide horizontal/diagonal aspect ratios — zero narrow vertical pillars)
const CLOUD_BANKS = [
  // Top-left sweeping diagonal bank (4 overlapping parallax layers)
  { id: 'tl-1', xStart: -0.68, xEnd: -1.04, yStart: 0.44, yEnd: 0.66, dStart: 76, dEnd: 28, w: 148, h: 58, rotZ: -0.34, seed: 1.7, palette: 0.0, dust: 0.82 },
  { id: 'tl-2', xStart: -0.44, xEnd: -0.78, yStart: 0.56, yEnd: 0.78, dStart: 94, dEnd: 42, w: 164, h: 62, rotZ: -0.28, seed: 4.3, palette: 0.35, dust: 0.74 },
  { id: 'tl-3', xStart: -0.82, xEnd: -1.16, yStart: 0.24, yEnd: 0.42, dStart: 112, dEnd: 56, w: 172, h: 66, rotZ: -0.40, seed: 8.1, palette: 0.82, dust: 0.70 },
  { id: 'tl-4', xStart: -0.32, xEnd: -0.62, yStart: 0.36, yEnd: 0.52, dStart: 132, dEnd: 72, w: 192, h: 68, rotZ: -0.24, seed: 12.6, palette: 0.55, dust: 0.56 },

  // Bottom-right sweeping diagonal bank (4 overlapping parallax layers)
  { id: 'br-1', xStart: 0.66, xEnd: 1.02, yStart: -0.42, yEnd: -0.64, dStart: 72, dEnd: 26, w: 152, h: 58, rotZ: -0.32, seed: 16.4, palette: 1.0, dust: 0.84 },
  { id: 'br-2', xStart: 0.42, xEnd: 0.76, yStart: -0.54, yEnd: -0.76, dStart: 90, dEnd: 38, w: 168, h: 64, rotZ: -0.26, seed: 21.8, palette: 0.22, dust: 0.76 },
  { id: 'br-3', xStart: 0.80, xEnd: 1.14, yStart: -0.20, yEnd: -0.38, dStart: 108, dEnd: 54, w: 178, h: 66, rotZ: -0.38, seed: 27.3, palette: 0.68, dust: 0.68 },
  { id: 'br-4', xStart: 0.28, xEnd: 0.58, yStart: -0.34, yEnd: -0.50, dStart: 128, dEnd: 70, w: 196, h: 70, rotZ: -0.22, seed: 33.1, palette: 0.42, dust: 0.54 },

  // Deep enveloping diagonal background cloud horizon (4 broad soft sheets)
  { id: 'bg-1', xStart: -0.18, xEnd: -0.34, yStart: 0.14, yEnd: 0.22, dStart: 148, dEnd: 92, w: 230, h: 86, rotZ: -0.30, seed: 39.5, palette: 0.18, dust: 0.58 },
  { id: 'bg-2', xStart: 0.24, xEnd: 0.42, yStart: -0.10, yEnd: -0.18, dStart: 162, dEnd: 106, w: 245, h: 92, rotZ: -0.25, seed: 44.9, palette: 0.88, dust: 0.52 },
  { id: 'bg-3', xStart: -0.52, xEnd: -0.68, yStart: -0.28, yEnd: -0.38, dStart: 174, dEnd: 118, w: 225, h: 82, rotZ: -0.22, seed: 51.2, palette: 0.60, dust: 0.48 },
  { id: 'bg-4', xStart: 0.50, xEnd: 0.66, yStart: 0.30, yEnd: 0.42, dStart: 184, dEnd: 128, w: 228, h: 84, rotZ: -0.35, seed: 57.7, palette: 0.30, dust: 0.46 },
]

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const quadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Orion / Carina-inspired broad diagonal volumetric cloud bank shader:
// Zero hard quad edges, sculptural dark #060812 dust lanes, ionized teal (#2BB8B0), amber-gold (#E8A34A), and muted violet (#4C3785)
const cloudBankFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uPalette;
  uniform float uDustWeight;

  varying vec2 vUv;

  // WebGL2-safe hash (zero sin precision artifacts)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbmCloud(vec2 p) {
    float val = 0.0;
    float amp = 0.50;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    #ifdef IS_BG
    for (int i = 0; i < 3; i++) {
    #else
    for (int i = 0; i < 4; i++) {
    #endif
      val += amp * noise2D(p);
      p = rot * p * 2.08 + vec2(2.7, 3.9);
      amp *= 0.49;
    }
    return val;
  }

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;

    // Ultra-soft elliptical radial falloff ensures zero hard rectangular quad borders
    vec2 ell = vec2(p.x * 0.96, p.y * 1.18);
    float r = length(ell);
    if (r >= 0.98) discard;
    float radialEnv = pow(max(0.0, 1.0 - r), 2.15) * (1.0 - smoothstep(0.60, 0.98, r));

    // Broad horizontal domain warping produces sprawling cosmic cloud banks & billowing dust shelves
    vec2 drift = vec2(uTime * 0.0032, -uTime * 0.0020);
    vec2 q = vec2(
      fbmCloud(p * vec2(1.8, 2.4) + vec2(uSeed, 1.3) + drift),
      fbmCloud(p * vec2(1.8, 2.4) + vec2(5.1, -uSeed) - drift * 0.7)
    );
    vec2 warp = (q - 0.5) * 1.35;
    float f = fbmCloud(p * vec2(2.3, 3.1) + warp + vec2(uSeed * 0.7, uSeed * 0.4));
    float ridgeNoise = fbmCloud(p * vec2(4.2, 5.4) - warp * 0.85 + vec2(2.1, 7.3));

    // Derive directional upper/leading shelf lighting cheaply from warp offset (eliminates extra fLit FBM)
    float litBias = clamp((0.52 - warp.y * 0.55 - warp.x * 0.25) * 1.35 + (ridgeNoise - f) * 1.65, 0.0, 1.0);
    float ridge = litBias * smoothstep(0.30, 0.76, f);

    float cloudBody = smoothstep(0.28, 0.82, f) * radialEnv;
    float dustCore = smoothstep(0.46, 0.88, f * (1.0 - ridge * 0.45)) * radialEnv * uDustWeight;
    float brightCrest = clamp((ridge * 1.15 + smoothstep(0.62, 0.92, ridgeNoise) * 0.42) * smoothstep(0.22, 0.74, f) * radialEnv, 0.0, 1.0);

    vec3 colDust   = vec3(0.024, 0.031, 0.071); // #060812 dense sculptural dust lanes
    vec3 colTeal   = vec3(0.169, 0.722, 0.690); // #2BB8B0 deep cosmic teal
    vec3 colAmber  = vec3(0.910, 0.639, 0.290); // #E8A34A warm amber-gold
    vec3 colViolet = vec3(0.298, 0.216, 0.522); // #4C3785 muted violet

    vec3 primaryIon = mix(colAmber, colTeal, smoothstep(0.22, 0.78, uPalette));
    vec3 secondaryIon = mix(colTeal, colViolet, 0.58);
    vec3 ionizedCol = mix(secondaryIon, primaryIon, clamp(brightCrest * 1.25 + q.x * 0.35, 0.0, 1.0));

    // Blend moody violet/teal haze -> dark dust lanes -> luminous ionized ridges (keeps #02030A space deep)
    vec3 gasCol = mix(colViolet * 0.55, primaryIon * 0.42, clamp(q.y * 0.85, 0.0, 1.0));
    vec3 col = mix(gasCol, colDust, clamp(dustCore * 1.12, 0.0, 0.94));
    col += ionizedCol * brightCrest * 1.08;
    col += mix(colAmber, colTeal, uPalette) * smoothstep(0.72, 0.98, f * radialEnv) * 0.14;

    float alpha = clamp((cloudBody * 0.58 + dustCore * 0.52 + brightCrest * 0.44) * uOpacity, 0.0, 0.88);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

const protostarVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mvPos.z);
    float twinkle = 0.78 + 0.22 * sin(uTime * 2.2 + aPhase * 6.28318);
    gl_PointSize = clamp(aSize * uPixelRatio * (185.0 / dist), 2.5, 22.0);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = uOpacity * twinkle;
  }
`

const protostarFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    float core = exp(-r * r * 36.0);
    float halo = exp(-r * r * 7.5) * 0.34;
    float spikeX = exp(-abs(d.y) * 26.0) * exp(-d.x * d.x * 5.0);
    float spikeY = exp(-abs(d.x) * 26.0) * exp(-d.y * d.y * 5.0);
    float spikes = (spikeX + spikeY) * 0.48;

    float alpha = clamp((core + halo + spikes) * vAlpha, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    vec3 col = mix(vColor, vec3(1.0), core * 0.65);
    gl_FragColor = vec4(col * (1.28 + core * 0.9), alpha);
  }
`

export default function DepartureNebulaPillars() {
  const rootGroupRef = useRef(null)
  const bankMeshRefs = useRef([])
  const bankMatRefs = useRef([])
  const protostarRef = useRef(null)
  const protostarMatRef = useRef(null)

  const bankUniforms = useMemo(
    () =>
      CLOUD_BANKS.map((cfg) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: cfg.seed },
        uPalette: { value: cfg.palette },
        uDustWeight: { value: cfg.dust },
      })),
    [],
  )

  // ~72 newborn sparkling stars embedded strictly inside the glowing top-left, bottom-right, and deep crests
  const { protostarGeo, protostarUniforms } = useMemo(() => {
    const rng = createRng(782411)
    const positions = new Float32Array(PROTOSTAR_COUNT * 3)
    const colors = new Float32Array(PROTOSTAR_COUNT * 3)
    const sizes = new Float32Array(PROTOSTAR_COUNT)
    const phases = new Float32Array(PROTOSTAR_COUNT)

    const colGold = new THREE.Color('#FFF6E4')
    const colBlue = new THREE.Color('#CFE6FF')
    const colTeal = new THREE.Color('#7AECE6')
    const tmp = new THREE.Color()

    for (let i = 0; i < PROTOSTAR_COUNT; i++) {
      const bank = CLOUD_BANKS[i % CLOUD_BANKS.length]
      const xFrac = (bank.xStart + bank.xEnd) * 0.5 + (rng() - 0.5) * 0.72
      const yFrac = (bank.yStart + bank.yEnd) * 0.5 + (rng() - 0.5) * 0.34
      // Store normalized screen placement encoded cleanly into vertex position? We'll place inside a camera-relative group or world!
      positions[i * 3 + 0] = xFrac * 62.0
      positions[i * 3 + 1] = yFrac * 38.0
      positions[i * 3 + 2] = (rng() - 0.5) * 28.0

      const pick = rng()
      if (pick < 0.52) tmp.copy(colGold)
      else if (pick < 0.80) tmp.copy(colBlue)
      else tmp.copy(colTeal)
      colors[i * 3 + 0] = tmp.r
      colors[i * 3 + 1] = tmp.g
      colors[i * 3 + 2] = tmp.b
      sizes[i] = 1.6 + Math.pow(rng(), 2.2) * 3.0
      phases[i] = rng()
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    return {
      protostarGeo: geo,
      protostarUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uPixelRatio: { value: 1 } },
    }
  }, [])

  useEffect(() => {
    const mats = bankMatRefs.current.slice()
    const psMat = protostarMatRef.current
    return () => {
      protostarGeo.dispose()
      mats.forEach((m) => m?.dispose())
      psMat?.dispose()
    }
  }, [protostarGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const inWindow = act === 5 && !reduced && dep >= 0.47 && dep <= 0.60
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (departureLightRigRef.current.activePhase === 'nebula') {
        departureLightRigRef.current.key.intensity = 0
        departureLightRigRef.current.fill.intensity = 0
        departureLightRigRef.current.activePhase = ''
      }
      return
    }

    const phaseOp =
      smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[0] - 0.008, DEPARTURE_PHASES.NEBULA_PILLARS[0] + 0.018, dep) *
      (1.0 - smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[1] - 0.014, DEPARTURE_PHASES.NEBULA_PILLARS[1] + 0.016, dep))

    const pNorm = THREE.MathUtils.clamp(
      (dep - DEPARTURE_PHASES.NEBULA_PILLARS[0]) /
        (DEPARTURE_PHASES.NEBULA_PILLARS[1] - DEPARTURE_PHASES.NEBULA_PILLARS[0]),
      0,
      1,
    )

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    for (let i = 0; i < CLOUD_BANKS.length; i++) {
      const cfg = CLOUD_BANKS[i]
      const mesh = bankMeshRefs.current[i]
      const mat = bankMatRefs.current[i]
      const dist = THREE.MathUtils.lerp(cfg.dStart, cfg.dEnd, pNorm)
      const halfH = dist * tanHalf
      const halfW = halfH * aspect
      const xFrac = THREE.MathUtils.lerp(cfg.xStart, cfg.xEnd, pNorm)
      const yFrac = THREE.MathUtils.lerp(cfg.yStart, cfg.yEnd, pNorm)

      if (mesh) {
        mesh.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, dist)
          .addScaledVector(SCRATCH_RIGHT, xFrac * halfW)
          .addScaledVector(SCRATCH_UP, yFrac * halfH)
        mesh.quaternion.copy(state.camera.quaternion)
        mesh.rotateZ(cfg.rotZ)
        mesh.scale.set(cfg.w, cfg.h, 1)
      }
      if (mat) {
        mat.uniforms.uTime.value = t
        // Gently soften near sheets as they pass closely past the camera lens
        const passFade = smoothstep(14.0, 36.0, dist)
        mat.uniforms.uOpacity.value = phaseOp * (0.68 + 0.32 * passFade)
      }
    }

    if (protostarRef.current && protostarMatRef.current) {
      protostarRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, THREE.MathUtils.lerp(98.0, 62.0, pNorm))
      protostarRef.current.quaternion.copy(state.camera.quaternion)
      protostarMatRef.current.uniforms.uTime.value = t
      protostarMatRef.current.uniforms.uOpacity.value = phaseOp * 0.92
      protostarMatRef.current.uniforms.uPixelRatio.value = pr
    }

    // Subtle warm amber (top-left) and cool teal (bottom-right) cloud bounce via fixed Act 5 rig
    const rig = departureLightRigRef.current
    if (phaseOp > 0.001) {
      rig.activePhase = 'nebula'
      rig.key.x = state.camera.position.x + SCRATCH_FWD.x * 6.5 - SCRATCH_RIGHT.x * 6.5 + SCRATCH_UP.x * 4.5
      rig.key.y = state.camera.position.y + SCRATCH_FWD.y * 6.5 - SCRATCH_RIGHT.y * 6.5 + SCRATCH_UP.y * 4.5
      rig.key.z = state.camera.position.z + SCRATCH_FWD.z * 6.5 - SCRATCH_RIGHT.z * 6.5 + SCRATCH_UP.z * 4.5
      rig.key.color = '#E8A34A'
      rig.key.intensity = phaseOp * 3.6
      rig.key.distance = 48
      rig.key.decay = 1.2
      rig.fill.x = state.camera.position.x + SCRATCH_FWD.x * 6.5 + SCRATCH_RIGHT.x * 6.5 - SCRATCH_UP.x * 4.5
      rig.fill.y = state.camera.position.y + SCRATCH_FWD.y * 6.5 + SCRATCH_RIGHT.y * 6.5 - SCRATCH_UP.y * 4.5
      rig.fill.z = state.camera.position.z + SCRATCH_FWD.z * 6.5 + SCRATCH_RIGHT.z * 6.5 - SCRATCH_UP.z * 4.5
      rig.fill.color = '#2BB8B0'
      rig.fill.intensity = phaseOp * 3.8
      rig.fill.distance = 48
      rig.fill.decay = 1.2
    } else if (rig.activePhase === 'nebula') {
      rig.key.intensity = 0
      rig.fill.intensity = 0
      rig.activePhase = ''
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-nebula-clouds" visible={false}>
      {/* 12 broad, depth-sorted diagonal cosmic cloud bank sheets */}
      {CLOUD_BANKS.map((cfg, idx) => (
        <mesh
          key={cfg.id}
          ref={(el) => {
            bankMeshRefs.current[idx] = el
          }}
          frustumCulled={false}
          renderOrder={idx < 8 ? 0 : -1}
        >
          <planeGeometry args={[1, 1]} />
          <shaderMaterial
            ref={(el) => {
              bankMatRefs.current[idx] = el
            }}
            defines={cfg.id.startsWith('bg-') ? { IS_BG: 1 } : undefined}
            vertexShader={quadVertexShader}
            fragmentShader={cloudBankFragmentShader}
            uniforms={bankUniforms[idx]}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}

      {/* ~72 sparkling newborn stars embedded inside the glowing cloud crests */}
      <points ref={protostarRef} geometry={protostarGeo} frustumCulled={false} renderOrder={1}>
        <shaderMaterial
          ref={protostarMatRef}
          vertexShader={protostarVertexShader}
          fragmentShader={protostarFragmentShader}
          uniforms={protostarUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  )
}
