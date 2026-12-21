import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

// Upper-left midground sweep position calibrated to 55s Departure curve (0.21 -> 0.31)
const BINARY_CENTER = new THREE.Vector3(172.0, 50.0, -242.0)
const GIANT_LOCAL = new THREE.Vector3(-17.0, -2.5, 0.0)
const GIANT_RADIUS = 12.6
const COMPANION_LOCAL = new THREE.Vector3(16.5, 4.5, 4.0)
const COMPANION_RADIUS = 1.65
const SHARD_COUNT = 45

const SHARD_DUMMY = new THREE.Object3D()
const SCRATCH_BINARY_WORLD = new THREE.Vector3()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Shared WebGL2-Safe 3D Noise GLSL (zero sin precision artifacts)
// ---------------------------------------------------------------------------
const sharedNoiseGLSL = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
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

  float noise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x),
        u.y
      ),
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x),
        u.y
      ),
      u.z
    );
  }

  float fbm3D(vec3 p) {
    float val = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      val += amp * noise3D(p);
      p = p * 2.08 + vec3(3.7, 8.1, 2.9);
      amp *= 0.49;
    }
    return val;
  }

  float fbm2D(vec2 p) {
    float val = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.04 + vec2(3.1, 1.7);
      amp *= 0.48;
    }
    return val;
  }
`

// ---------------------------------------------------------------------------
// 1. Blue-White Supergiant Shaders (Turbulent Plasma + Coronal Fresnel Glow)
// ---------------------------------------------------------------------------
const starVertexShader = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const giantSurfaceFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);

    vec3 p = vLocalDir * 3.1 + vec3(uTime * 0.07, -uTime * 0.04, uTime * 0.05);
    float warp = fbm3D(p) - 0.5;
    float gran = fbm3D(p * 1.9 + vec3(warp * 2.1, -warp * 1.4, 2.3));
    float flare = fbm3D(p * 3.4 - vec3(uTime * 0.14, warp * 1.8, 0.0));

    // Stretch slight tidal hot spot toward the companion star (+X side)
    float tidalPull = smoothstep(0.35, 0.96, dot(vLocalDir, normalize(vec3(0.95, 0.22, 0.12))));

    vec3 colDark = vec3(0.102, 0.306, 0.541);  // #1A4E8A cooler magnetic lanes
    vec3 colMid  = vec3(0.361, 0.784, 1.0);    // #5CC8FF mid-plasma
    vec3 colHot  = vec3(0.922, 0.969, 1.0);    // #EBF7FF hot convection cells

    float heat = clamp(gran * 0.72 + flare * 0.38 + tidalPull * 0.28, 0.0, 1.0);
    vec3 col = mix(colDark, colMid, smoothstep(0.18, 0.58, heat));
    col = mix(col, colHot, smoothstep(0.54, 0.90, heat));

    // Bright edge corona lift & crisp HDR convection bloom
    float limb = pow(1.0 - ndv, 2.4);
    col = mix(col, colHot, limb * 0.58);
    float hdr = 1.05 + smoothstep(0.58, 0.95, heat) * 0.85 + tidalPull * 0.45 + limb * 0.45;

    gl_FragColor = vec4(col * hdr, uOpacity);
  }
`

const coronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(-n, v), 0.0, 1.0);

    float wisp = fbm3D(vLocalDir * 3.8 + vec3(uTime * 0.08, -uTime * 0.06, 1.5));
    // Continuous radial coronal falloff: brightest hugging star limb, fading smoothly to 0.0 at outer shell edge
    float softCorona = pow(ndv, 3.8);
    float innerFlare = pow(ndv, 7.2) * 0.85;

    vec3 colOuter = vec3(0.24, 0.62, 1.0);
    vec3 colInner = vec3(0.922, 0.969, 1.0); // #EBF7FF
    vec3 col = mix(colOuter, colInner, clamp(innerFlare * 1.15 + wisp * 0.25, 0.0, 1.0));

    float alpha = clamp((softCorona * 0.72 + innerFlare * 0.65) * mix(0.75, 1.25, wisp) * uOpacity, 0.0, 0.92);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.55, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Compact Companion Mini-Accretion Disc & Precessing Relativistic Jets
// ---------------------------------------------------------------------------
const miniDiscVertexShader = /* glsl */ `
  varying vec2 vLocalXY;
  void main() {
    vLocalXY = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const miniDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vLocalXY;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;
    float r = length(vLocalXY);
    float rn = (r - 2.2) / (9.4 - 2.2);
    if (rn <= 0.0 || rn >= 1.0) discard;

    float ang = atan(vLocalXY.y, vLocalXY.x);
    float swirl = ang - log(max(0.2, r)) * 3.8 + uTime * 2.2;
    float streaks = fbm2D(vec2(cos(swirl) * 2.6 + r * 0.45, sin(swirl) * 2.6));
    float fine = 0.72 + 0.28 * sin(swirl * 3.0 + streaks * 4.2);

    float edge = smoothstep(0.0, 0.08, rn) * (1.0 - smoothstep(0.62, 1.0, rn));
    float hotInner = exp(-rn * 3.6);

    vec3 colWhite = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 colAmber = vec3(1.0, 0.702, 0.278); // #FFB347
    vec3 colDeep  = vec3(0.76, 0.24, 0.06);

    vec3 col = mix(colDeep, colAmber, smoothstep(0.0, 0.72, 1.0 - rn));
    col = mix(col, colWhite, clamp(hotInner * 1.15 + streaks * 0.25, 0.0, 1.0));

    float alpha = clamp(edge * mix(0.45, 1.15, streaks * fine) * uOpacity, 0.0, 0.95);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (1.35 + hotInner * 1.45), alpha);
  }
`

const jetVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const jetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uCoreMode; // 0.0 = #7B61FF violet sheath, 1.0 = #CFE6FF blazing core

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;
    float axial = clamp(vUv.y, 0.0, 1.0);
    if (axial >= 0.996) discard;

    float ndv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
    float radialSoft = pow(clamp(ndv, 0.0, 1.0), uCoreMode > 0.5 ? 1.75 : 2.55);

    float flow = uTime * (3.6 + uCoreMode * 1.5);
    float n1 = noise2D(vec2(vUv.x * 5.0, axial * 8.5 - flow));
    float n2 = noise2D(vec2(vUv.x * 11.0 + 2.4, axial * 17.0 - flow * 1.5));
    float plasma = mix(0.68, 1.32, n1 * 0.62 + n2 * 0.38);

    float launch = smoothstep(0.0, 0.04, axial);
    float tipFade = pow(max(0.0, 1.0 - axial), uCoreMode > 0.5 ? 1.35 : 1.72) * (1.0 - smoothstep(0.75, 1.0, axial));

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colIceBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col = uCoreMode > 0.5
      ? mix(colIceBlue, colWhite, exp(-axial * 3.8) * 0.85)
      : mix(colViolet, colIceBlue, exp(-axial * 4.2) * 0.42);

    float hdr = uCoreMode > 0.5 ? 1.65 : 1.15;
    float dens = uCoreMode > 0.5 ? 0.68 : 0.36;
    float alpha = clamp(dens * radialSoft * launch * tipFade * plasma * uOpacity, 0.0, 0.92);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * hdr, alpha);
  }
`

// ---------------------------------------------------------------------------
// 3. Swirling Gravitational Plasma Bridge (Giant -> Companion Accretion Disc)
// ---------------------------------------------------------------------------
const bridgeVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const bridgeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;
    float along = clamp(vUv.x, 0.0, 1.0); // 0.0 supergiant -> 1.0 companion disc
    float ndv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
    float softEdge = pow(clamp(ndv, 0.0, 1.0), 1.45);

    // Spiraling heated plasma filaments siphoning into the compact companion
    float twist = vUv.y * 6.28318 + along * 8.5 - uTime * 2.4;
    float n1 = fbm2D(vec2(along * 5.2 - uTime * 1.45, twist * 0.45));
    float n2 = noise2D(vec2(along * 12.0 - uTime * 2.6, twist * 0.85));
    float strands = smoothstep(0.24, 0.88, n1 * 0.68 + n2 * 0.36);

    float endFade = smoothstep(0.0, 0.09, along) * smoothstep(1.0, 0.88, along);

    vec3 colCyan = vec3(0.533, 0.784, 1.0);   // #88C8FF pulled from blue supergiant
    vec3 colGold = vec3(1.0, 0.914, 0.690);   // #FFE9B0 superheated arriving at companion disc
    vec3 colWhite = vec3(1.0, 0.98, 0.92);

    vec3 col = mix(colCyan, colGold, smoothstep(0.22, 0.86, along));
    col = mix(col, colWhite, clamp(strands * 0.55 * along, 0.0, 0.8));

    float alpha = clamp((0.32 + strands * 0.88) * softEdge * endFade * uOpacity, 0.0, 0.94);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (1.35 + strands * 0.85), alpha);
  }
`

// ---------------------------------------------------------------------------
// 4. Backlit Monolithic Ice-Shard Belt Shader (#070B14 dark faces, blazing rims)
// ---------------------------------------------------------------------------
const shardVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const shardFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uBinaryWorld;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 toStar = normalize(uBinaryWorld - vWorldPos);
    vec3 toComp = normalize((uBinaryWorld + vec3(32.0, 7.0, 4.0)) - vWorldPos);

    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 3.2);
    float backBlue = pow(max(0.0, dot(n, toStar)), 1.6);
    float backGold = pow(max(0.0, dot(n, toComp)), 2.0);
    vec3 halfV = normalize(toStar + v);
    float iceSpec = pow(max(0.0, dot(n, halfV)), 26.0);

    vec3 colMoody = vec3(0.027, 0.043, 0.078);   // #070B14 dark crystalline face
    vec3 colFacet = vec3(0.075, 0.125, 0.215);   // subtle glacial subsurface sheen
    vec3 colIceRim = vec3(0.624, 0.816, 1.0);    // #9FD0FF blazing ice-blue rim
    vec3 colIceHot = vec3(0.922, 0.969, 1.0);    // #EBF7FF crystalline glint
    vec3 colGoldRim = vec3(1.0, 0.851, 0.541);   // #FFD98A companion warm rim

    vec3 col =
      colMoody +
      colFacet * (backBlue * 0.65) +
      colIceRim * (fresnel * (0.28 + 1.15 * backBlue)) +
      colGoldRim * (fresnel * (0.10 + 0.82 * backGold)) +
      colIceHot * iceSpec * 1.45;

    gl_FragColor = vec4(col, uOpacity);
  }
`

// Sharp-faceted crystalline ice/rock monolith geometry
function createIceShardGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 1)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const n1 = Math.sin(x * 3.8 + y * 2.1) * Math.cos(z * 3.2 - x * 1.9)
    const n2 = Math.cos(x * 6.3 - z * 5.2 + y * 4.1) * 0.35
    const disp = 0.72 + Math.abs(n1) * 0.38 + n2 * 0.18
    // Elongate vertically into crisp jagged monolith silhouettes
    pos.setXYZ(i, x * disp * 0.68, y * disp * 1.48, z * disp * 0.74)
  }
  const flatGeo = geo.toNonIndexed()
  geo.dispose()
  flatGeo.computeVertexNormals()
  return flatGeo
}

// Tapered plasma bridge curve siphoning from supergiant limb -> companion mini-accretion disc
function createPlasmaBridgeGeometry() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-5.2, -0.6, 1.0),
    new THREE.Vector3(1.2, 4.2, 3.8),
    new THREE.Vector3(8.5, 5.4, 4.8),
    new THREE.Vector3(13.8, 4.6, 4.0),
  ])
  const geo = new THREE.TubeGeometry(curve, 56, 1.65, 16, false)
  // Taper thickness from wider supergiant tidal siphon -> tight spiraling funnel into companion
  const pos = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  const center = new THREE.Vector3()
  const offset = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp(uv.getX(i), 0, 1)
    curve.getPointAt(t, center)
    offset.set(pos.getX(i) - center.x, pos.getY(i) - center.y, pos.getZ(i) - center.z)
    const taper = THREE.MathUtils.lerp(1.42, 0.34, Math.pow(t, 0.85))
    pos.setXYZ(i, center.x + offset.x * taper, center.y + offset.y * taper, center.z + offset.z * taper)
  }
  geo.computeVertexNormals()
  return geo
}

export default function DepartureBinarySystem() {
  const rootGroupRef = useRef(null)
  const giantMatRef = useRef(null)
  const coronaMatRef = useRef(null)
  const miniDiscMatRef = useRef(null)
  const bridgeMatRef = useRef(null)
  const companionAxisRef = useRef(null)
  const jetCoreAMatRef = useRef(null)
  const jetOuterAMatRef = useRef(null)
  const jetCoreBMatRef = useRef(null)
  const jetOuterBMatRef = useRef(null)
  const keyLightRef = useRef(null)
  const shardMeshRef = useRef(null)
  const shardMatRef = useRef(null)

  const bridgeGeo = useMemo(() => createPlasmaBridgeGeometry(), [])
  const shardGeo = useMemo(() => createIceShardGeometry(), [])

  const giantUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const coronaUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const miniDiscUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const bridgeUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const jetCoreAUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 1 } }), [])
  const jetOuterAUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 0 } }), [])
  const jetCoreBUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 1 } }), [])
  const jetOuterBUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 0 } }), [])
  const shardUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uBinaryWorld: { value: BINARY_CENTER.clone().add(GIANT_LOCAL) },
    }),
    [],
  )

  // Deterministic 45 crystalline ice monoliths flanking the 0.23 -> 0.30 flight corridor
  const shardMeta = useMemo(() => {
    const rng = createRng(994471)
    return Array.from({ length: SHARD_COUNT }, (_, i) => {
      const t = i / (SHARD_COUNT - 1)
      const cx = THREE.MathUtils.lerp(72, 132, t)
      const cy = THREE.MathUtils.lerp(15, 37, t)
      const cz = THREE.MathUtils.lerp(-178, -170, t)
      const angle = rng() * Math.PI * 2
      const ringDist = 4.6 + rng() * 14.5
      const base = 0.22 + Math.pow(rng(), 1.85) * 0.64
      return {
        pos: [
          cx + (rng() - 0.5) * 9.0,
          cy + Math.sin(angle) * ringDist * 0.72,
          cz + Math.cos(angle) * ringDist,
        ],
        scale: [
          base * (0.65 + rng() * 0.65),
          base * (0.85 + rng() * 0.95),
          base * (0.62 + rng() * 0.62),
        ],
        rot: [rng() * Math.PI, rng() * Math.PI, rng() * Math.PI],
        spin: [(rng() - 0.5) * 0.32, (rng() - 0.5) * 0.38, (rng() - 0.5) * 0.24],
      }
    })
  }, [])

  useEffect(() => {
    const mats = [
      giantMatRef.current,
      coronaMatRef.current,
      miniDiscMatRef.current,
      bridgeMatRef.current,
      jetCoreAMatRef.current,
      jetOuterAMatRef.current,
      jetCoreBMatRef.current,
      jetOuterBMatRef.current,
      shardMatRef.current,
    ]
    return () => {
      bridgeGeo.dispose()
      shardGeo.dispose()
      mats.forEach((m) => m?.dispose())
    }
  }, [bridgeGeo, shardGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const inWindow = act === 5 && !reduced && dep >= 0.20 && dep <= 0.33
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (keyLightRef.current) keyLightRef.current.intensity = 0
      return
    }

    const sysOp =
      smoothstep(DEPARTURE_PHASES.BINARY_STAR[0] - 0.006, DEPARTURE_PHASES.BINARY_STAR[0] + 0.022, dep) *
      (1.0 - smoothstep(DEPARTURE_PHASES.BINARY_STAR[1] - 0.015, DEPARTURE_PHASES.BINARY_STAR[1] + 0.018, dep))

    // Wash brilliant #9FD0FF blue-white key light across shuttle wings only during 0.21 -> 0.32
    if (keyLightRef.current) {
      const lightEnv = smoothstep(0.21, 0.235, dep) * (1.0 - smoothstep(0.295, 0.32, dep))
      keyLightRef.current.intensity = lightEnv * 5.2
    }

    const syncUni = (mat) => {
      if (!mat) return
      mat.uniforms.uTime.value = t
      mat.uniforms.uOpacity.value = sysOp
    }
    syncUni(giantMatRef.current)
    syncUni(coronaMatRef.current)
    syncUni(miniDiscMatRef.current)
    syncUni(bridgeMatRef.current)
    syncUni(jetCoreAMatRef.current)
    syncUni(jetOuterAMatRef.current)
    syncUni(jetCoreBMatRef.current)
    syncUni(jetOuterBMatRef.current)

    // Slowly precess compact companion relativistic jet axis
    if (companionAxisRef.current) {
      const sweepYaw = t * 0.44 + (dep - 0.25) * 9.0
      companionAxisRef.current.rotation.set(0.42 + Math.sin(t * 0.32) * 0.14, sweepYaw, -0.58)
    }

    // Backlit ice-shard monolith belt (0.23 -> 0.30, smooth fade edges)
    const shardOp = smoothstep(0.218, 0.238, dep) * (1.0 - smoothstep(0.292, 0.318, dep))
    if (shardMeshRef.current && shardMatRef.current) {
      shardMeshRef.current.visible = shardOp > 0.004
      if (shardOp > 0.004) {
        SCRATCH_BINARY_WORLD.copy(BINARY_CENTER).add(GIANT_LOCAL)
        shardMatRef.current.uniforms.uOpacity.value = shardOp
        shardMatRef.current.uniforms.uBinaryWorld.value.copy(SCRATCH_BINARY_WORLD)
        for (let i = 0; i < shardMeta.length; i++) {
          const m = shardMeta[i]
          SHARD_DUMMY.position.set(m.pos[0], m.pos[1], m.pos[2])
          SHARD_DUMMY.rotation.set(m.rot[0] + t * m.spin[0], m.rot[1] + t * m.spin[1], m.rot[2] + t * m.spin[2])
          SHARD_DUMMY.scale.set(m.scale[0], m.scale[1], m.scale[2])
          SHARD_DUMMY.updateMatrix()
          shardMeshRef.current.setMatrixAt(i, SHARD_DUMMY.matrix)
        }
        shardMeshRef.current.instanceMatrix.needsUpdate = true
      }
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-binary-system" visible={false}>
      {/* Dynamic #9FD0FF key light washing across shuttle wings during BINARY_STAR (0.21 -> 0.32) */}
      <pointLight
        ref={keyLightRef}
        position={[BINARY_CENTER.x - 10, BINARY_CENTER.y, BINARY_CENTER.z + 18]}
        color="#9FD0FF"
        intensity={0}
        distance={260}
        decay={0}
      />

      {/* Binary Star Pair positioned in upper-left midground sweep */}
      <group position={BINARY_CENTER}>
        {/* 1. Primary Blue-White Supergiant */}
        <group position={GIANT_LOCAL}>
          <mesh renderOrder={1}>
            <sphereGeometry args={[GIANT_RADIUS, 64, 42]} />
            <shaderMaterial
              ref={giantMatRef}
              vertexShader={starVertexShader}
              fragmentShader={giantSurfaceFragmentShader}
              uniforms={giantUniforms}
              transparent
              depthWrite
              toneMapped={false}
            />
          </mesh>
          {/* Soft additive coronal Fresnel shell */}
          <mesh renderOrder={0}>
            <sphereGeometry args={[GIANT_RADIUS * 1.62, 48, 32]} />
            <shaderMaterial
              ref={coronaMatRef}
              vertexShader={starVertexShader}
              fragmentShader={coronaFragmentShader}
              uniforms={coronaUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.BackSide}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* 2. Swirling Gravitational Plasma Bridge siphoning Giant -> Companion */}
        <mesh geometry={bridgeGeo} renderOrder={2}>
          <shaderMaterial
            ref={bridgeMatRef}
            vertexShader={bridgeVertexShader}
            fragmentShader={bridgeFragmentShader}
            uniforms={bridgeUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>

        {/* 3. Compact Accreting Companion + Mini-Accretion Disc + Precessing Relativistic Jets */}
        <group position={COMPANION_LOCAL}>
          {/* Blazing white-gold neutron star / white dwarf core */}
          <mesh renderOrder={3}>
            <sphereGeometry args={[COMPANION_RADIUS, 28, 20]} />
            <meshBasicMaterial color={[1.95, 1.88, 1.65]} toneMapped={false} />
          </mesh>

          <group ref={companionAxisRef} rotation={[0.42, 0, -0.58]}>
            {/* Tight white-gold mini-accretion disc */}
            <mesh rotation={[Math.PI / 2, 0, 0]} renderOrder={2}>
              <ringGeometry args={[2.2, 9.4, 72, 1]} />
              <shaderMaterial
                ref={miniDiscMatRef}
                vertexShader={miniDiscVertexShader}
                fragmentShader={miniDiscFragmentShader}
                uniforms={miniDiscUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            {/* +Y Relativistic Jet Beam */}
            <mesh position={[0, 42, 0]} renderOrder={2}>
              <cylinderGeometry args={[2.1, 0.24, 84, 16, 1, true]} />
              <shaderMaterial
                ref={jetOuterAMatRef}
                vertexShader={jetVertexShader}
                fragmentShader={jetFragmentShader}
                uniforms={jetOuterAUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[0, 41, 0]} renderOrder={3}>
              <cylinderGeometry args={[0.78, 0.10, 82, 12, 1, true]} />
              <shaderMaterial
                ref={jetCoreAMatRef}
                vertexShader={jetVertexShader}
                fragmentShader={jetFragmentShader}
                uniforms={jetCoreAUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            {/* -Y Opposing Relativistic Jet Beam */}
            <group rotation={[Math.PI, 0, 0]}>
              <mesh position={[0, 42, 0]} renderOrder={2}>
                <cylinderGeometry args={[2.1, 0.24, 84, 16, 1, true]} />
                <shaderMaterial
                  ref={jetOuterBMatRef}
                  vertexShader={jetVertexShader}
                  fragmentShader={jetFragmentShader}
                  uniforms={jetOuterBUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              <mesh position={[0, 41, 0]} renderOrder={3}>
                <cylinderGeometry args={[0.78, 0.10, 82, 12, 1, true]} />
                <shaderMaterial
                  ref={jetCoreBMatRef}
                  vertexShader={jetVertexShader}
                  fragmentShader={jetFragmentShader}
                  uniforms={jetCoreBUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>
          </group>
        </group>
      </group>

      {/* 4. Backlit Monolithic Ice-Shard Belt (45 instanced crystalline shards, 0.23 -> 0.30) */}
      <instancedMesh
        ref={shardMeshRef}
        geometry={shardGeo}
        args={[null, null, SHARD_COUNT]}
        frustumCulled={false}
        renderOrder={3}
        visible={false}
      >
        <shaderMaterial
          ref={shardMatRef}
          vertexShader={shardVertexShader}
          fragmentShader={shardFragmentShader}
          uniforms={shardUniforms}
          transparent
          depthWrite
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  )
}
