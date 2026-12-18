import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'

const SCRATCH_POS = new THREE.Vector3()
const SCRATCH_QUAT = new THREE.Quaternion()
const SCRATCH_TAN = new THREE.Vector3()
const SCRATCH_MAT = new THREE.Matrix4()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const WORLD_UP = new THREE.Vector3(0, 1, 0)
const TUNNEL_FWD_REF = new THREE.Vector3(0, 0, -1)

const sharedNoiseGLSL = /* glsl */ `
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

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.03 + vec2(2.3, 4.1);
      a *= 0.5;
    }
    return v;
  }
`

// ---------------------------------------------------------------------------
// 1. Spherical Gravitational Lens Aperture (0.67 -> 0.705)
// ---------------------------------------------------------------------------
const apertureVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

// Outer lensing shell: Fresnel-bent star smears & razor-sharp shimmering Einstein ring
const lensShellFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uProgress;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);

    // View-space Fresnel lensing band peaking razor-sharp at the Einstein ring perimeter
    float einstein = exp(-pow((ndv - 0.105) / 0.046, 2.0));
    float innerHalo = exp(-pow((ndv - 0.24) / 0.12, 2.0)) * 0.42;
    float outerBend = pow(clamp(1.0 - ndv, 0.0, 1.0), 4.6);

    // Azimuthal angle around ring to stretch refracted starlight tangentially
    float az = atan(vLocalDir.y, vLocalDir.x);
    float swirl = fbm3(vec2(az * 4.5 + uTime * 0.25, ndv * 8.0 - uProgress * 4.0));
    float starArcs = pow(noise2D(vec2(az * 24.0 + swirl * 3.2 - uTime * 0.35, ndv * 14.0)), 6.0);
    float ringShimmer = 0.76 + 0.24 * sin(az * 6.0 - uTime * 1.8 + swirl * 4.0);

    vec3 colIce = vec3(0.624, 0.816, 1.0);     // #9FD0FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);    // #FFE9B0
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    float bandMix = sin(az * 2.0 + uTime * 0.45) * 0.5 + 0.5;
    vec3 ringCol = mix(colIce, colGold, bandMix * 0.52);
    ringCol = mix(ringCol, colViolet, smoothstep(0.18, 0.52, ndv) * 0.65);

    vec3 col =
      ringCol * (einstein * 1.18 * ringShimmer + innerHalo * 0.52) +
      colIce * (starArcs * outerBend * 1.35);

    float alpha = clamp((einstein * 0.92 + innerHalo * 0.38 + starArcs * outerBend * 0.55) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * 1.10, alpha);
  }
`

// Inner throat core: warped #040818 deep-space abyss pulling plasma filaments inward
const throatCoreFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uProgress;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);

    // Polar-pinch-free swirling planar coordinates pulled toward throat center
    float rPlanar = length(vLocalDir.xy);
    float swirlAngle = (1.0 - rPlanar) * 3.2 - uTime * 0.35 - uProgress * 2.4;
    float cs = cos(swirlAngle);
    float sn = sin(swirlAngle);
    vec2 sp = mat2(cs, -sn, sn, cs) * vLocalDir.xy * (2.6 + (1.0 - ndv) * 2.8);
    float warp = fbm3(sp + vec2(uTime * 0.14, -uProgress * 1.8));
    float filaments = smoothstep(0.48, 0.90, fbm3(sp * 1.7 + vec2(warp * 2.4, -warp * 1.6)));

    // True linear #040818 deep-space abyss pulling ice-blue, violet & faint gold plasma threads inward
    vec3 abyss = vec3(0.0012, 0.0024, 0.0085); // linear #040818
    vec3 colIce = vec3(0.624, 0.816, 1.0);     // #9FD0FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);    // #FFE9B0

    float edgeWrap = pow(clamp(1.0 - ndv, 0.0, 1.0), 3.4);
    float radialFade = smoothstep(0.08, 0.92, rPlanar);
    vec3 filCol = mix(colViolet, colIce, smoothstep(0.20, 0.85, edgeWrap + warp * 0.35));
    filCol = mix(filCol, colGold, smoothstep(0.76, 0.96, filaments * edgeWrap) * 0.45);

    vec3 col = abyss + filCol * filaments * radialFade * (0.14 + 0.68 * edgeWrap) + colIce * pow(edgeWrap, 2.8) * 0.32;
    gl_FragColor = vec4(col, uOpacity);
  }
`

// ---------------------------------------------------------------------------
// 2. Dual-Layer Concentric Caustic Tunnel Shaders (0.695 -> 0.756)
// ---------------------------------------------------------------------------
const tunnelVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Outer layer: deep midnight-indigo #05091A space-time ribs & distorted star-smears
const outerTunnelFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uOpacity;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.x, 0.0, 1.0);
    float angle = vUv.y * 6.2831853;

    // Seamless periodic horizontal wrapping around circumference
    vec2 pWrap = vec2(cos(angle) * 2.6 + 5.0, sin(angle) * 2.6 + 5.0);
    float flow = along * 10.0 - uScroll * 18.0 - uTime * 0.55;

    float warp = fbm3(vec2(pWrap.x + flow * 0.16, pWrap.y + flow * 0.12));
    float ribs = 0.5 + 0.5 * sin(along * 40.0 - uScroll * 42.0 + warp * 4.8);
    float waveBand = pow(ribs, 2.4);

    // Delicate razor-thin longitudinal star-smears rushing past midnight-indigo walls
    float colIdx = floor(vUv.y * 140.0);
    float colFrac = fract(vUv.y * 140.0) - 0.5;
    float rowPos = (along - uScroll * 3.1) * 10.0;
    float streakSeed = hash12(vec2(colIdx, floor(rowPos)));
    float streakPos = fract(rowPos);
    float thinLine = exp(-pow(colFrac / 0.14, 2.0));
    float starSmear = step(0.955, streakSeed) * exp(-pow((streakPos - 0.5) / 0.24, 2.0)) * thinLine;

    // Fade gently at entry & blaze softly into bright white-blue #E6F4FF horizon at far end
    float entryFade = smoothstep(0.0, 0.12, along);
    float horizonFog = pow(smoothstep(0.42, 0.98, along), 1.65);

    // True linear #05091A midnight-indigo base for dramatic space-time contrast
    vec3 colBase = vec3(0.0016, 0.0030, 0.0110); // linear #05091A
    vec3 colIndigo = vec3(0.018, 0.028, 0.088);
    vec3 colViolet = vec3(0.28, 0.19, 0.68);
    vec3 colIce = vec3(0.624, 0.816, 1.0);       // #9FD0FF
    vec3 colHorizon = vec3(0.902, 0.957, 1.0);   // #E6F4FF

    vec3 col = mix(colBase, colIndigo, waveBand * 0.68 + warp * 0.28);
    col = mix(col, colViolet, waveBand * 0.24 * (1.0 - horizonFog));
    col += colIce * starSmear * 0.85 * (1.0 - horizonFog * 0.45);
    col = mix(col, colHorizon, horizonFog * 0.94);

    float alpha = clamp(entryFade * (0.94 + 0.06 * horizonFog) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

// Inner layer: delicate domain-warped FBM additive caustic light filaments scrolling faster for parallax
const innerCausticFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uOpacity;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.x, 0.0, 1.0);
    float angle = vUv.y * 6.2831853 + along * 2.4 - uScroll * 1.8;

    vec2 p = vec2(cos(angle) * 1.8 + along * 3.5 - uScroll * 14.0, sin(angle) * 1.8 + along * 1.6 - uTime * 0.32);
    float q = fbm3(p);
    float r = fbm3(p * 1.8 + vec2(q * 2.8, -q * 1.9));
    float caustic = pow(smoothstep(0.46, 0.92, r), 1.65);

    float entryFade = smoothstep(0.0, 0.16, along);
    float horizonFog = smoothstep(0.55, 0.98, along);

    vec3 colIce = vec3(0.624, 0.816, 1.0);       // #9FD0FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);    // #7B61FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);      // #FFE9B0
    vec3 colHorizon = vec3(0.902, 0.957, 1.0);   // #E6F4FF

    vec3 col = mix(colViolet, colIce, clamp(q * 1.35, 0.0, 1.0));
    col = mix(col, colGold, smoothstep(0.76, 0.96, caustic) * 0.38);
    col = mix(col, colHorizon, horizonFog * 0.72);

    float alpha = clamp((caustic * 0.48 + horizonFog * 0.38) * entryFade * uOpacity, 0.0, 0.82);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.15, alpha);
  }
`

const tunnelHorizonCapFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;
    float glow = exp(-r * r * 2.4);
    float core = exp(-r * r * 6.5);
    vec3 col = mix(vec3(0.624, 0.816, 1.0), vec3(0.92, 0.97, 1.0), clamp(glow * 1.15, 0.0, 1.0));
    col = mix(col, vec3(1.0, 1.0, 1.0), core * 0.85);
    float alpha = clamp((glow * 0.95 + core * 0.45) * (1.0 - smoothstep(0.78, 1.0, r)) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col * 1.35, alpha);
  }
`

// ---------------------------------------------------------------------------
// 3. Exit Shockwave Ring & Single Smooth 0.35s Pale-Blue/White Bloom
// ---------------------------------------------------------------------------
const exitShockVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const exitShockFragmentShader = /* glsl */ `
  uniform float uProgress;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    float ringR = mix(0.06, 0.92, uProgress);
    float thick = mix(0.11, 0.035, uProgress);
    float band = exp(-pow((r - ringR) / max(0.01, thick), 2.0));
    float innerWash = exp(-pow(r / max(0.05, ringR + 0.12), 2.0)) * 0.28 * (1.0 - uProgress);
    float edgeFade = 1.0 - smoothstep(0.84, 1.0, r);

    vec3 col = mix(vec3(0.624, 0.816, 1.0), vec3(0.95, 0.985, 1.0), band);
    float alpha = clamp((band * 0.92 + innerWash) * edgeFade * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.85, alpha);
  }
`

const exitBloomVertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const exitBloomFragmentShader = /* glsl */ `
  uniform float uFlash;
  void main() {
    if (uFlash <= 0.002) discard;
    // One smooth pale-blue (#EAF6FF) -> pure white (#FFFFFF) bloom pulse (zero flicker)
    vec3 col = mix(vec3(0.918, 0.965, 1.0), vec3(1.0, 1.0, 1.0), uFlash);
    gl_FragColor = vec4(col, clamp(uFlash, 0.0, 1.0));
  }
`

export default function DepartureWormhole() {
  const apertureGroupRef = useRef(null)
  const shellMatRef = useRef(null)
  const coreMatRef = useRef(null)
  const tunnelGroupRef = useRef(null)
  const outerTubeMatRef = useRef(null)
  const innerTubeMatRef = useRef(null)
  const lightKeyRef = useRef(null)
  const lightRimRef = useRef(null)
  const shockMeshRef = useRef(null)
  const shockMatRef = useRef(null)
  const capMatRef = useRef(null)
  const bloomMeshRef = useRef(null)
  const bloomMatRef = useRef(null)

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  // Build gentle curved concentric TubeGeometry tunnels oriented along local -Z
  const { outerTubeGeo, innerTubeGeo } = useMemo(() => {
    const spine = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, 0, 8.0),
        new THREE.Vector3(0.8, 0.4, -18.0),
        new THREE.Vector3(-1.4, -0.7, -48.0),
        new THREE.Vector3(1.2, 0.9, -82.0),
        new THREE.Vector3(0.0, 0.0, -112.0),
      ],
      false,
      'centripetal',
      0.5,
    )
    const outer = new THREE.TubeGeometry(spine, 96, 13.8, 40, false)
    const inner = new THREE.TubeGeometry(spine, 84, 9.6, 36, false)
    return { outerTubeGeo: outer, innerTubeGeo: inner }
  }, [])

  const shellUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uProgress: { value: 0 } }),
    [],
  )
  const coreUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uProgress: { value: 0 } }),
    [],
  )
  const outerUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uScroll: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const innerUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uScroll: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const shockUniforms = useMemo(
    () => ({ uProgress: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const bloomUniforms = useMemo(() => ({ uFlash: { value: 0 } }), [])

  useEffect(() => {
    const mats = [
      shellMatRef.current,
      coreMatRef.current,
      outerTubeMatRef.current,
      innerTubeMatRef.current,
      shockMatRef.current,
      capMatRef.current,
      bloomMatRef.current,
    ]
    return () => {
      outerTubeGeo.dispose()
      innerTubeGeo.dispose()
      mats.forEach((m) => m?.dispose())
    }
  }, [outerTubeGeo, innerTubeGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.66 && dep <= 0.775
    const t = state.clock.elapsedTime

    // 1. Spherical Refractive Aperture (0.665 -> 0.708, hero view at 0.69)
    const apertureOp = active
      ? smoothstep(0.665, 0.680, dep) * (1.0 - smoothstep(0.698, 0.709, dep))
      : 0.0
    if (apertureGroupRef.current) {
      apertureGroupRef.current.visible = apertureOp > 0.004
      if (apertureOp > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, 0.70, t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        // Sit directly ahead of ProbeJP01 along throat tangent so the Einstein ring frames it at 0.69
        apertureGroupRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, 11.5)
        apertureGroupRef.current.quaternion.copy(state.camera.quaternion)
        const approachSwell = THREE.MathUtils.lerp(0.88, 1.38, smoothstep(0.668, 0.705, dep))
        apertureGroupRef.current.scale.setScalar(approachSwell)
      }
    }
    if (shellMatRef.current && apertureOp > 0.004) {
      shellMatRef.current.uniforms.uTime.value = t
      shellMatRef.current.uniforms.uOpacity.value = apertureOp
      shellMatRef.current.uniforms.uProgress.value = THREE.MathUtils.clamp((dep - 0.67) / 0.035, 0, 1)
    }
    if (coreMatRef.current && apertureOp > 0.004) {
      coreMatRef.current.uniforms.uTime.value = t
      coreMatRef.current.uniforms.uOpacity.value = apertureOp
      coreMatRef.current.uniforms.uProgress.value = THREE.MathUtils.clamp((dep - 0.67) / 0.035, 0, 1)
    }

    // 2. Concentric Dual-Layer Caustic Tunnel (0.695 -> 0.758, hero view at 0.725)
    const tunnelOp = active
      ? smoothstep(0.696, 0.706, dep) * (1.0 - smoothstep(0.752, 0.759, dep))
      : 0.0
    if (tunnelGroupRef.current) {
      tunnelGroupRef.current.visible = tunnelOp > 0.004
      if (tunnelOp > 0.004) {
        const anchorDep = Math.min(dep, 0.74)
        sampleDepartureProbePose(departureCurve, warpedLut, anchorDep, t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        // Lock tunnel around camera sightline so ProbeJP01 always flies cleanly dead-center inside both curved walls
        SCRATCH_RIGHT.crossVectors(SCRATCH_TAN, WORLD_UP)
        if (SCRATCH_RIGHT.lengthSq() < 1e-5) SCRATCH_RIGHT.set(1, 0, 0)
        else SCRATCH_RIGHT.normalize()
        SCRATCH_UP.crossVectors(SCRATCH_RIGHT, SCRATCH_TAN).normalize()
        SCRATCH_MAT.makeBasis(SCRATCH_RIGHT, SCRATCH_UP, TUNNEL_FWD_REF.copy(SCRATCH_TAN).negate())
        tunnelGroupRef.current.position.copy(state.camera.position)
        tunnelGroupRef.current.quaternion.setFromRotationMatrix(SCRATCH_MAT)
      }
    }
    const scrollPhase = THREE.MathUtils.clamp((dep - 0.695) / 0.06, 0, 1)
    if (outerTubeMatRef.current && tunnelOp > 0.004) {
      outerTubeMatRef.current.uniforms.uTime.value = t
      outerTubeMatRef.current.uniforms.uScroll.value = scrollPhase
      outerTubeMatRef.current.uniforms.uOpacity.value = tunnelOp
    }
    if (innerTubeMatRef.current && tunnelOp > 0.004) {
      innerTubeMatRef.current.uniforms.uTime.value = t
      innerTubeMatRef.current.uniforms.uScroll.value = scrollPhase * 1.45
      innerTubeMatRef.current.uniforms.uOpacity.value = tunnelOp
    }
    if (capMatRef.current && tunnelOp > 0.004) {
      capMatRef.current.uniforms.uOpacity.value = tunnelOp
    }

    // Dynamic oscillating cool-blue & violet wormhole caustic wash lights on ProbeJP01
    if (lightKeyRef.current && lightRimRef.current) {
      const washActive = active && dep >= 0.68 && dep <= 0.758
      const washEnv = washActive
        ? smoothstep(0.68, 0.708, dep) * (1.0 - smoothstep(0.750, 0.758, dep))
        : 0.0
      if (washEnv > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, Math.min(dep, 0.74), t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        lightKeyRef.current.position.copy(SCRATCH_POS).addScaledVector(WORLD_UP, 2.2)
        lightRimRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, 3.0).addScaledVector(WORLD_UP, -1.6)
        const pulse = 0.8 + 0.2 * Math.sin(t * 7.5 + dep * 60.0)
        lightKeyRef.current.intensity = washEnv * 7.5 * pulse
        lightRimRef.current.intensity = washEnv * 5.8 * (1.15 - pulse * 0.35)
      } else {
        lightKeyRef.current.intensity = 0
        lightRimRef.current.intensity = 0
      }
    }

    // 3. Exit Shockwave Ring & Single Smooth 0.35s Pale-Blue/White Bloom (0.750 -> 0.764; clean emptiness by 0.765)
    const shockP = THREE.MathUtils.clamp((dep - 0.750) / 0.013, 0, 1)
    const shockOp = active && dep >= 0.750 && dep <= 0.763
      ? Math.sin(shockP * Math.PI)
      : 0.0
    if (shockMeshRef.current && shockMatRef.current) {
      shockMeshRef.current.visible = shockOp > 0.004
      if (shockOp > 0.004) {
        SCRATCH_TAN.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        shockMeshRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_TAN, 6.2)
        shockMeshRef.current.quaternion.copy(state.camera.quaternion)
        const s = THREE.MathUtils.lerp(4.0, 26.0, shockP)
        shockMeshRef.current.scale.set(s, s, 1)
        shockMatRef.current.uniforms.uProgress.value = shockP
        shockMatRef.current.uniforms.uOpacity.value = shockOp
      }
    }

    // Smooth single #EAF6FF -> #FFFFFF exit flash peaking at 0.755 and gone completely by 0.762
    const flashIn = smoothstep(0.751, 0.7555, dep)
    const flashOut = 1.0 - smoothstep(0.7565, 0.762, dep)
    const flash = active && dep >= 0.751 && dep <= 0.762 ? flashIn * flashOut : 0.0
    if (bloomMeshRef.current && bloomMatRef.current) {
      bloomMeshRef.current.visible = flash > 0.002
      bloomMatRef.current.uniforms.uFlash.value = flash
    }
  })

  return (
    <group name="departure-wormhole">
      {/* 1. Spherical Gravitational Lens Aperture */}
      <group ref={apertureGroupRef} visible={false}>
        <mesh renderOrder={3}>
          <sphereGeometry args={[10.4, 56, 38]} />
          <shaderMaterial
            ref={coreMatRef}
            vertexShader={apertureVertexShader}
            fragmentShader={throatCoreFragmentShader}
            uniforms={coreUniforms}
            transparent
            depthWrite
            toneMapped={false}
          />
        </mesh>
        <mesh renderOrder={4}>
          <sphereGeometry args={[11.6, 64, 42]} />
          <shaderMaterial
            ref={shellMatRef}
            vertexShader={apertureVertexShader}
            fragmentShader={lensShellFragmentShader}
            uniforms={shellUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.FrontSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. Dual-Layer Concentric Caustic Tunnel */}
      <group ref={tunnelGroupRef} visible={false}>
        <mesh geometry={outerTubeGeo} frustumCulled={false} renderOrder={1}>
          <shaderMaterial
            ref={outerTubeMatRef}
            vertexShader={tunnelVertexShader}
            fragmentShader={outerTunnelFragmentShader}
            uniforms={outerUniforms}
            transparent
            depthWrite={false}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
        <mesh geometry={innerTubeGeo} frustumCulled={false} renderOrder={2}>
          <shaderMaterial
            ref={innerTubeMatRef}
            vertexShader={tunnelVertexShader}
            fragmentShader={innerCausticFragmentShader}
            uniforms={innerUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
        {/* Glowing white-blue (#E6F4FF) horizon exit cap sealing the open far end of the tube */}
        <mesh position={[0.0, 0.0, -108.0]} renderOrder={3}>
          <planeGeometry args={[36, 36]} />
          <shaderMaterial
            ref={capMatRef}
            vertexShader={tunnelVertexShader}
            fragmentShader={tunnelHorizonCapFragmentShader}
            uniforms={outerUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Dynamic oscillating cool-blue & violet wormhole wash lights illuminating ProbeJP01 */}
      <pointLight ref={lightKeyRef} color="#9FD0FF" intensity={0} distance={24} decay={1.4} />
      <pointLight ref={lightRimRef} color="#7B61FF" intensity={0} distance={22} decay={1.4} />

      {/* 3. Fast Exit Shockwave Ring */}
      <mesh ref={shockMeshRef} frustumCulled={false} renderOrder={25} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={shockMatRef}
          vertexShader={exitShockVertexShader}
          fragmentShader={exitShockFragmentShader}
          uniforms={shockUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* 4. Single Smooth Pale-Blue/White Exit Bloom (#EAF6FF -> #FFFFFF) */}
      <mesh ref={bloomMeshRef} frustumCulled={false} renderOrder={99} visible={false}>
        <planeGeometry args={[2, 2]} />
        <shaderMaterial
          ref={bloomMatRef}
          vertexShader={exitBloomVertexShader}
          fragmentShader={exitBloomFragmentShader}
          uniforms={bloomUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
