import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import {
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  DEPARTURE_PHASE5_START,
  smoothstep,
} from './departurePath'

const DUST_COUNT = 180
const BOX_W = 14.0
const BOX_H = 9.0
const BOX_D = 18.0

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const dustVertexShader = /* glsl */ `
  attribute vec3 aSeedPos;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;

  uniform float uTravel;
  uniform float uOpacity;
  uniform float uPixelRatio;
  uniform vec3 uCamPos;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform vec3 uCamFwd;

  varying float vAlpha;
  varying float vBlur;
  varying vec3 vColor;

  void main() {
    // Wrap motes continuously through a camera-relative 3D box rushing past the lens
    float localX = aSeedPos.x * ${BOX_W.toFixed(1)};
    float localY = aSeedPos.y * ${BOX_H.toFixed(1)};
    float speedMult = mix(0.65, 1.85, fract(aPhase * 3.17));
    float zWrapped = fract(aSeedPos.z + 0.5 - uTravel * speedMult) - 0.5;
    float localZ = (zWrapped + 0.5) * ${BOX_D.toFixed(1)} + 1.2;

    // Slight gentle lateral drift so motes never look locked on rails
    localX += sin(uTravel * 2.0 + aPhase * 6.28318) * 0.18;
    localY += cos(uTravel * 1.6 + aPhase * 4.71238) * 0.12;

    vec3 worldPos =
      uCamPos +
      uCamRight * localX +
      uCamUp * localY +
      uCamFwd * localZ;

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    float dist = max(0.8, -mvPos.z);

    // Near/far soft depth fade so motes whisper past without popping at box boundaries
    float depthNorm = clamp(localZ / ${BOX_D.toFixed(1)}, 0.0, 1.0);
    float nearFade = smoothstep(0.0, 0.18, depthNorm);
    float farFade = 1.0 - smoothstep(0.62, 1.0, depthNorm);

    // Closer motes soften subtly into delicate out-of-focus specks (no large grey discs)
    vBlur = 1.0 - smoothstep(0.05, 0.58, depthNorm);
    float pointSize = aSize * uPixelRatio * (11.5 / dist) * (1.0 + vBlur * 0.85);
    gl_PointSize = clamp(pointSize, 1.5, 16.0);
    gl_Position = projectionMatrix * mvPos;

    vAlpha = uOpacity * nearFade * farFade * (0.30 + 0.70 * fract(aPhase * 7.13));
    vColor = aColor;
  }
`

const dustFragmentShader = /* glsl */ `
  varying float vAlpha;
  varying float vBlur;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    // Pure ultra-soft Gaussian bokeh falloff tapering completely to 0 before disc edge
    float edgeKill = pow(max(0.0, 1.0 - r), 2.2);
    float gauss = exp(-r * r * mix(6.5, 3.8, vBlur));
    float alpha = gauss * edgeKill * vAlpha * 0.22;
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`

export default function DepartureForegroundDust() {
  const pointsRef = useRef(null)
  const matRef = useRef(null)

  const { geometry, uniforms } = useMemo(() => {
    const rng = createRng(602214)
    const positions = new Float32Array(DUST_COUNT * 3)
    const seedPos = new Float32Array(DUST_COUNT * 3)
    const sizes = new Float32Array(DUST_COUNT)
    const phases = new Float32Array(DUST_COUNT)
    const colors = new Float32Array(DUST_COUNT * 3)

    const palette = [
      [0.812, 0.902, 1.0],   // #CFE6FF pale blue
      [0.910, 0.894, 0.863], // #E8E4DC warm starlight dust
      [1.0, 0.851, 0.541],   // #FFD98A faint amber mote
    ]

    for (let i = 0; i < DUST_COUNT; i++) {
      seedPos[i * 3 + 0] = rng() - 0.5
      seedPos[i * 3 + 1] = rng() - 0.5
      seedPos[i * 3 + 2] = rng() - 0.5

      positions[i * 3 + 0] = 0
      positions[i * 3 + 1] = 0
      positions[i * 3 + 2] = 0

      // Power-law size distribution: mostly subtle specks, few softer bokeh motes
      sizes[i] = 1.2 + Math.pow(rng(), 2.2) * 3.0
      phases[i] = rng()

      const cPick = rng() < 0.55 ? palette[0] : rng() < 0.82 ? palette[1] : palette[2]
      colors[i * 3 + 0] = cPick[0]
      colors[i * 3 + 1] = cPick[1]
      colors[i * 3 + 2] = cPick[2]
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aSeedPos', new THREE.BufferAttribute(seedPos, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))

    const uni = {
      uTravel: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: 1 },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
    }

    return { geometry: geo, uniforms: uni }
  }, [])

  useEffect(() => {
    const mat = matRef.current
    return () => {
      geometry.dispose()
      mat?.dispose()
    }
  }, [geometry])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const isRearCam = dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END

    // Active across 0.39 -> 0.76 (fading out before 46.5 Gly & paused cleanly during Rear Cam optical dish shot)
    const fadeIn = smoothstep(DEPARTURE_PHASE4_START, 0.43, dep)
    const fadeOut = 1.0 - smoothstep(0.69, 0.76, dep)
    const opacity =
      act === 5 && !getPrefersReducedMotion() && !isRearCam && dep >= DEPARTURE_PHASE4_START && dep <= 0.76
        ? fadeIn * fadeOut
        : 0.0

    if (pointsRef.current) {
      pointsRef.current.visible = opacity > 0.004
    }
    if (!matRef.current || opacity <= 0.004) return

    const uni = matRef.current.uniforms
    const normT = Math.max(0, (dep - DEPARTURE_PHASE4_START) / (0.76 - DEPARTURE_PHASE4_START))
    uni.uTravel.value = normT * 14.5 + Math.pow(normT, 1.8) * 18.0
    uni.uOpacity.value = opacity
    uni.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5)
    uni.uCamPos.value.copy(state.camera.position)
    uni.uCamRight.value.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    uni.uCamUp.value.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    uni.uCamFwd.value.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
  })

  return (
    <points
      ref={pointsRef}
      name="departure-foreground-dust"
      geometry={geometry}
      frustumCulled={false}
      renderOrder={9}
      visible={false}
    >
      <shaderMaterial
        ref={matRef}
        vertexShader={dustVertexShader}
        fragmentShader={dustFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </points>
  )
}
