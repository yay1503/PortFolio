import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  galaxyTargetRef,
  journeyTimelineRef,
} from '../../store/usePortfolioStore'

const STAR_COUNT = 12000
const GALAXY_RADIUS = 12.6

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const galaxyStarsVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform float uScaleAdjust;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float twinkle = 0.88 + 0.16 * sin(uTime * 2.1 + aPhase);
    vColor = aColor;
    vBrightness = aBrightness * twinkle;
    vAlpha = uFade;

    float ptSize = (aSize * 165.0 * uPixelRatio * uScaleAdjust) / depth;
    gl_PointSize = clamp(ptSize, 1.1, 12.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const galaxyStarsFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float core = exp(-dist * dist * 6.5);
    float halo = smoothstep(1.0, 0.12, dist) * 0.18;
    float radial = core + halo;

    vec3 hdrColor = vColor * vBrightness;
    float alpha = clamp(radial * vAlpha, 0.0, 1.0);

    gl_FragColor = vec4(hdrColor, alpha);
  }
`

const discVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uCoreGold;
  uniform vec3 uArmBlue;
  uniform vec3 uArmViolet;
  uniform vec3 uPinkCloud;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash22(i).x;
    float b = hash22(i + vec2(1.0, 0.0)).x;
    float c = hash22(i + vec2(0.0, 1.0)).x;
    float d = hash22(i + vec2(1.0, 1.0)).x;
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.04 + vec2(13.7, 29.3);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = max(length(centered), 0.0001);
    if (r > 0.96) discard;

    float angle = atan(centered.y, centered.x);
    vec2 dir = centered / r;

    // 2-arm logarithmic spiral wave matching star distribution
    float spiralPhase = angle - 2.85 * log(1.0 + r * 5.2);
    float armWave = 0.5 + 0.5 * cos(spiralPhase * 2.0);
    float armFocus = pow(armWave, 2.3);

    float gasNoise = fbm(centered * 4.2 + vec2(uTime * 0.012, -uTime * 0.01));
    float pinkNoise = fbm(dir * 4.8 + vec2(r * 5.5, 3.1));

    // Warm golden-white bulge glow (kept restrained so bloom stays local to core)
    float coreGlow = exp(-r * r * 26.0) * 0.68;
    float outerFade = 1.0 - smoothstep(0.45, 0.94, r);

    vec3 armColor = mix(uArmBlue, uArmViolet, smoothstep(0.16, 0.82, r));
    float pinkMask = smoothstep(0.55, 0.82, pinkNoise) * armFocus * smoothstep(0.1, 0.52, r);
    armColor = mix(armColor, uPinkCloud, pinkMask * 0.78);

    vec3 color = uCoreGold * coreGlow + armColor * armFocus * (0.24 + 0.36 * gasNoise) * outerFade;
    float alpha = clamp((coreGlow * 0.72 + armFocus * gasNoise * 0.38 * outerFade) * uFade, 0.0, 1.0);

    gl_FragColor = vec4(color, alpha);
  }
`

const dustLaneFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uDustBrown;
  uniform vec3 uDustNavy;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash22(i).x;
    float b = hash22(i + vec2(1.0, 0.0)).x;
    float c = hash22(i + vec2(0.0, 1.0)).x;
    float d = hash22(i + vec2(1.0, 1.0)).x;
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.08 + vec2(19.3, 7.9);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = max(length(centered), 0.0001);
    if (r > 0.94 || r < 0.04) discard;

    float angle = atan(centered.y, centered.x);
    vec2 dir = centered / r;

    // Carve dark dust ribbons along the inner edges of the spiral arms
    float dustPhase = angle - 2.85 * log(1.0 + r * 5.2) + 0.55;
    float laneWave = 0.5 + 0.5 * cos(dustPhase * 2.0);
    float laneBand = pow(laneWave, 3.0);

    float wisp = fbm(centered * 6.2 + dir * 1.6 + vec2(uTime * 0.008));
    float radialMask = smoothstep(0.04, 0.16, r) * (1.0 - smoothstep(0.5, 0.92, r));

    float density = laneBand * smoothstep(0.26, 0.72, wisp) * radialMask;
    vec3 dustColor = mix(uDustBrown, uDustNavy, smoothstep(0.2, 0.78, r));

    float alpha = density * 0.84 * uFade;
    if (alpha <= 0.005) discard;

    gl_FragColor = vec4(dustColor, alpha);
  }
`

export default function HeroGalaxy() {
  const gl = useThree((state) => state.gl)

  const rootRef = useRef(null)
  const spinRef = useRef(null)

  const starsGeoRef = useRef(null)
  const starsMatRef = useRef(null)
  const nebulaGeoRef = useRef(null)
  const nebulaMatRef = useRef(null)
  const dustGeoRef = useRef(null)
  const dustMatRef = useRef(null)

  const fadeRef = useRef(0)
  const warmedRef = useRef(false)

  const { positions, colors, sizes, brightnesses, phases } = useMemo(() => {
    const rand = createSeededRandom(20260408)
    const posArray = new Float32Array(STAR_COUNT * 3)
    const colArray = new Float32Array(STAR_COUNT * 3)
    const sizeArray = new Float32Array(STAR_COUNT)
    const brightArray = new Float32Array(STAR_COUNT)
    const phaseArray = new Float32Array(STAR_COUNT)

    const goldCore = new THREE.Color('#fff2cc')
    const warmAmber = new THREE.Color('#f6b76b')
    const electricBlue = new THREE.Color('#38bdf8')
    const deepViolet = new THREE.Color('#7c3aed')
    const pinkCloud = new THREE.Color('#f472b6')
    const starWhite = new THREE.Color('#eef4ff')
    const temp = new THREE.Color()

    // 24 distributed soft pink H-II star-forming pockets tucked along the spiral arms
    const cloudHubs = []
    for (let h = 0; h < 24; h++) {
      const arm = h % 2
      const hr = 1.9 + rand() * 7.6
      const hTheta =
        arm * Math.PI +
        2.85 * Math.log(1 + hr * 0.42) +
        (rand() - 0.5) * 0.35
      cloudHubs.push({
        x: Math.cos(hTheta) * hr,
        y: Math.sin(hTheta) * hr,
        spread: 0.65 + rand() * 0.75,
      })
    }

    for (let i = 0; i < STAR_COUNT; i++) {
      const roll = rand()
      let x = 0
      let y = 0
      let z = 0

      if (roll < 0.16) {
        // Warm golden-white galactic core (> 1.4 HDR on hero core stars for selective bloom)
        const r = Math.pow(rand(), 1.45) * 2.2
        const theta = rand() * Math.PI * 2
        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() - 0.5) * 0.75 * Math.exp(-r * 0.65)

        temp.copy(goldCore).lerp(warmAmber, rand() * 0.42)
        const isHeroCore = rand() < 0.25
        sizeArray[i] = isHeroCore ? 0.85 + rand() * 0.55 : 0.38 + rand() * 0.42
        brightArray[i] = isHeroCore
          ? 1.45 + rand() * 0.55
          : 0.45 + rand() * 0.45
      } else if (roll < 0.26) {
        // Soft pink/magenta (#f472b6) star-forming clouds along spiral arms (non-blown-out)
        const hub = cloudHubs[i % cloudHubs.length]
        const localR = Math.pow(rand(), 0.75) * hub.spread
        const localAngle = rand() * Math.PI * 2
        x = hub.x + Math.cos(localAngle) * localR
        y = hub.y + Math.sin(localAngle) * localR
        z = (rand() - 0.5) * 0.22

        temp.copy(pinkCloud).lerp(starWhite, rand() * 0.18)
        sizeArray[i] = 0.75 + rand() * 0.65
        brightArray[i] = 0.28 + rand() * 0.32
      } else {
        // Sweeping logarithmic spiral arms with organic outer feathering
        const armIdx = rand() < 0.82 ? i % 2 : (i % 2) + 0.5
        const r = 1.05 + Math.pow(rand(), 1.25) * (GALAXY_RADIUS - 1.05)
        const baseTheta =
          armIdx * Math.PI + 2.85 * Math.log(1 + r * 0.42)
        const scatter = (rand() + rand() - 1) * (0.34 + r * 0.11)
        const theta = baseTheta + scatter

        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() - 0.5) * 0.36 * Math.exp(-r * 0.12)

        const radialT = Math.min(1, (r - 1.05) / (GALAXY_RADIUS - 1.05))
        if (radialT < 0.45) {
          temp.copy(starWhite).lerp(electricBlue, 0.45 + radialT * 1.1)
        } else {
          temp.copy(electricBlue).lerp(deepViolet, (radialT - 0.45) / 0.55)
        }

        const outerFade = 1 - Math.pow(radialT, 2.2) * 0.72
        const isBrightKnot = rand() < 0.05
        sizeArray[i] = isBrightKnot ? 0.9 + rand() * 0.55 : 0.38 + rand() * 0.48
        brightArray[i] = isBrightKnot
          ? (1.15 + rand() * 0.45) * outerFade
          : (0.42 + rand() * 0.45) * outerFade
      }

      posArray[i * 3] = x
      posArray[i * 3 + 1] = y
      posArray[i * 3 + 2] = z

      colArray[i * 3] = temp.r
      colArray[i * 3 + 1] = temp.g
      colArray[i * 3 + 2] = temp.b

      phaseArray[i] = rand() * Math.PI * 2
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      brightnesses: brightArray,
      phases: phaseArray,
    }
  }, [])

  const starUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
      uScaleAdjust: { value: 1 },
    }),
    [gl],
  )

  const nebulaUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFade: { value: 0 },
      uCoreGold: { value: new THREE.Color('#ffebb3') },
      uArmBlue: { value: new THREE.Color('#38bdf8') },
      uArmViolet: { value: new THREE.Color('#7c3aed') },
      uPinkCloud: { value: new THREE.Color('#f472b6') },
    }),
    [],
  )

  const dustUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFade: { value: 0 },
      uDustBrown: { value: new THREE.Color('#140805') },
      uDustNavy: { value: new THREE.Color('#03050c') },
    }),
    [],
  )

  useEffect(() => {
    const starsGeo = starsGeoRef.current
    const starsMat = starsMatRef.current
    const nebulaGeo = nebulaGeoRef.current
    const nebulaMat = nebulaMatRef.current
    const dustGeo = dustGeoRef.current
    const dustMat = dustMatRef.current

    return () => {
      starsGeo?.dispose()
      starsMat?.dispose()
      nebulaGeo?.dispose()
      nebulaMat?.dispose()
      dustGeo?.dispose()
      dustMat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const jt = journeyTimelineRef.current.time

    if (!warmedRef.current) {
      warmedRef.current = true
      if (rootRef.current) rootRef.current.visible = true
      if (starsMatRef.current) starsMatRef.current.uniforms.uFade.value = 0
      if (nebulaMatRef.current) nebulaMatRef.current.uniforms.uFade.value = 0
      if (dustMatRef.current) dustMatRef.current.uniforms.uFade.value = 0
      return
    }

    if (jt < 3.0) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    if (rootRef.current) {
      rootRef.current.visible = true
      rootRef.current.position.copy(galaxyTargetRef.current)

      const aspect = state.size.width / Math.max(1, state.size.height)
      const baseScale = aspect < 1 ? 0.56 : 1.05
      const arrivalZoom =
        jt < 4.5 ? THREE.MathUtils.lerp(0.86, 1.0, (jt - 3.0) / 1.5) : 1.0
      rootRef.current.scale.setScalar(baseScale * arrivalZoom)

      if (starsMatRef.current) {
        starsMatRef.current.uniforms.uScaleAdjust.value =
          aspect < 1 ? 0.72 : 1.0
      }
    }

    fadeRef.current = Math.min(1, (jt - 3.0) / 0.45)

    if (spinRef.current) {
      spinRef.current.rotation.z += dt * 0.032
    }

    if (starsMatRef.current) {
      starsMatRef.current.uniforms.uTime.value = time
      starsMatRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
      starsMatRef.current.uniforms.uFade.value = fadeRef.current
    }

    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = time
      nebulaMatRef.current.uniforms.uFade.value = fadeRef.current
    }

    if (dustMatRef.current) {
      dustMatRef.current.uniforms.uTime.value = time
      dustMatRef.current.uniforms.uFade.value = fadeRef.current
    }
  })

  return (
    <group
      ref={rootRef}
      name="hero-galaxy"
      visible={false}
      rotation={[0.96, 0.24, -0.32]}
    >
      <group ref={spinRef}>
        {/* Volumetric galactic core & spiral arm gas */}
        <mesh renderOrder={3}>
          <planeGeometry ref={nebulaGeoRef} args={[25, 25]} />
          <shaderMaterial
            ref={nebulaMatRef}
            uniforms={nebulaUniforms}
            vertexShader={discVertexShader}
            fragmentShader={nebulaDiscFragmentShader}
            transparent
            depthWrite={false}
            side={THREE.DoubleSide}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Absorptive dark dust lanes cutting across the luminous core & arms */}
        <mesh position={[0, 0, 0.05]} renderOrder={6}>
          <planeGeometry ref={dustGeoRef} args={[25, 25]} />
          <shaderMaterial
            ref={dustMatRef}
            uniforms={dustUniforms}
            vertexShader={discVertexShader}
            fragmentShader={dustLaneFragmentShader}
            transparent
            depthWrite={false}
            side={THREE.DoubleSide}
            blending={THREE.NormalBlending}
            toneMapped={false}
          />
        </mesh>

        {/* 12,000 spiral stars + golden core + pink H-II clusters */}
        <points frustumCulled={false} renderOrder={5}>
          <bufferGeometry ref={starsGeoRef}>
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
              attach="attributes-aBrightness"
              args={[brightnesses, 1]}
            />
            <bufferAttribute
              attach="attributes-aPhase"
              args={[phases, 1]}
            />
          </bufferGeometry>
          <shaderMaterial
            ref={starsMatRef}
            uniforms={starUniforms}
            vertexShader={galaxyStarsVertexShader}
            fragmentShader={galaxyStarsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      </group>
    </group>
  )
}
