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

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.02 + vec2(2.7, 3.9);
      a *= 0.48;
    }
    return v;
  }

  // Smooth multi-layered refractive caustic network (like sunlight through clear curved glass/water)
  float glassCaustic(vec2 p, float t) {
    vec2 w = vec2(fbm3(p * 0.85 + vec2(t * 0.11, -t * 0.08)), fbm3(p * 0.85 + vec2(-t * 0.09, t * 0.13) + 4.1));
    vec2 q = p + (w - 0.5) * 1.65;
    float c1 = 1.0 - abs(sin(q.x * 2.1 + sin(q.y * 1.7 + t * 0.35)));
    float c2 = 1.0 - abs(sin(q.y * 2.6 - cos(q.x * 1.9 - t * 0.28)));
    vec2 q2 = mat2(0.76, -0.65, 0.65, 0.76) * q * 1.42;
    float c3 = 1.0 - abs(sin(q2.x * 1.9 + sin(q2.y * 2.1 + t * 0.22)));
    float net = pow(clamp(c1 * c2, 0.0, 1.0), 3.4) * 0.72 + pow(clamp(c3 * c1, 0.0, 1.0), 4.0) * 0.48;
    return clamp(net, 0.0, 1.0);
  }
`

// ---------------------------------------------------------------------------
// 1. Approach: Transparent Hyper-Refractive Ellis Crystal Sphere (0.68 -> 0.735)
// ---------------------------------------------------------------------------
const sphereVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

// Inside the crystal sphere: radial fisheye view of destination 46.5 Gly void
const ellisInteriorFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uApproach;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;
  varying vec3 vLocalDir;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    float edge = 1.0 - ndv;

    // Radial fisheye projection (r -> atan(r * k)) mapping curved view-normal onto destination universe
    vec2 disc = vViewNormal.xy;
    float r = length(disc);
    float k = mix(2.2, 3.1, uApproach);
    float rFisheye = atan(r * k) / atan(k);
    vec2 dir = r > 1e-4 ? disc / r : vec2(0.0);
    vec2 uvDest = dir * rFisheye;

    // Stark, eerie deep-void sky on the far side (#010207 linear)
    vec3 colVoid = vec3(0.0005, 0.0008, 0.0018);

    // Subtle undulating #2A0A06 CMB redshift glow deep inside the far universe
    vec2 drift = vec2(uTime * 0.008, -uTime * 0.006);
    float cmbNoise = fbm3(uvDest * 2.1 + drift);
    float cmbMask = smoothstep(0.28, 0.88, cmbNoise) * (1.0 - smoothstep(0.55, 1.0, rFisheye));
    vec3 colCmb = vec3(0.024, 0.0034, 0.0020); // linear #2A0A06
    vec3 colCmbCrest = vec3(0.055, 0.0085, 0.0032);
    vec3 destCmb = mix(colCmb, colCmbCrest, smoothstep(0.76, 0.96, cmbNoise)) * cmbMask;

    // Handful of ultra-distant dim stars warped radially by the fisheye lens
    vec2 starGrid = uvDest * 16.0;
    vec2 sId = floor(starGrid);
    vec2 sF = fract(starGrid) - 0.5;
    float sRand = hash12(sId);
    vec2 sOff = (vec2(hash12(sId + 7.1), hash12(sId + 13.7)) - 0.5) * 0.65;
    float sDist = length(sF - sOff);
    float sPoint = step(0.955, sRand) * exp(-sDist * sDist * 48.0) * (0.35 + 0.65 * fract(sRand * 19.3));
    vec3 destStars = mix(vec3(0.81, 0.90, 1.0), vec3(1.0, 0.91, 0.72), fract(sRand * 7.7)) * sPoint * 0.65;

    // Ultra-delicate internal glass caustic reflection near the curved wall
    float innerCaustic = glassCaustic(uvDest * 2.4 + vec2(0.0, uTime * 0.04), uTime * 0.55) * smoothstep(0.55, 0.96, edge);
    vec3 colRefr = mix(vec3(0.624, 0.816, 1.0), vec3(1.0, 0.914, 0.690), innerCaustic) * innerCaustic * 0.24;

    // Subtle glassy Fresnel rim blending smoothly into the concentric Einstein rings
    vec3 innerRim = vec3(0.812, 0.902, 1.0) * pow(edge, 5.2) * 0.26;

    vec3 col = colVoid + destCmb + destStars + colRefr + innerRim;
    gl_FragColor = vec4(col, uOpacity * 0.96);
  }
`

// Two razor-sharp concentric Einstein rings + subtle glass-like dispersion strictly on the thin rim
const ellisRimFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;

  ${sharedNoiseGLSL}

  float ringBand(float edge, float center, float width) {
    return exp(-pow((edge - center) / max(0.002, width), 2.0));
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float edge = 1.0 - clamp(abs(dot(n, v)), 0.0, 1.0);

    // Azimuthal smear for bent distant galaxy arcs wrapping smoothly around the crystal rim
    float az = atan(vViewNormal.y, vViewNormal.x);
    float swirl = fbm3(vec2(cos(az) * 1.8 + 3.0, sin(az) * 1.8 + 3.0 + uTime * 0.08));
    float arcMod = 0.68 + 0.32 * sin(az * 2.0 + swirl * 3.8 + uTime * 0.28);
    float fineArc = 0.45 + 0.55 * smoothstep(0.32, 0.85, fbm3(vec2(cos(az) * 4.2 - uTime * 0.06, sin(az) * 4.2)));

    // Chromatic glass dispersion STRICTLY on the thin primary Einstein ring (edge ≈ 0.90)
    float rBandR = ringBand(edge, 0.907, 0.017);
    float rBandG = ringBand(edge, 0.900, 0.017);
    float rBandB = ringBand(edge, 0.892, 0.017);
    vec3 primaryRing = vec3(
      rBandR * mix(1.0, 0.96, arcMod),
      rBandG * mix(0.92, 0.95, arcMod),
      rBandB * mix(0.76, 1.0, 1.0 - arcMod * 0.55)
    );

    // Second finer concentric Einstein ring (edge ≈ 0.805)
    float innerRing = ringBand(edge, 0.805, 0.011) * (0.55 + 0.45 * fineArc);
    vec3 colGold = vec3(1.0, 0.914, 0.690);   // #FFE9B0
    vec3 colIce = vec3(0.812, 0.902, 1.0);    // #CFE6FF
    vec3 secondaryCol = mix(colIce, colGold, arcMod * 0.58) * innerRing * 0.82;

    // Subtle smeared golden/ice galaxy arcs clinging between the two rings
    float arcGlow = exp(-pow((edge - 0.855) / 0.042, 2.0)) * fineArc * 0.28;
    vec3 galaxyArcs = mix(colGold, colIce, 0.5 + 0.5 * sin(az * 3.0 - 0.6)) * arcGlow;

    vec3 col = primaryRing * (0.95 + 0.35 * fineArc) * 1.15 + secondaryCol + galaxyArcs;
    float alpha = clamp((max(rBandR, max(rBandG, rBandB)) * 0.95 + innerRing * 0.68 + arcGlow) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Subtle outer warping halo bending faint star smears tangentially around the crystal sphere
const ellisHaloFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(-n, v), 0.0, 1.0);
    float az = atan(vViewNormal.y, vViewNormal.x);

    // Thin curved optical warp threads drifting right outside the sphere perimeter
    float ringEnv = exp(-pow((ndv - 0.26) / 0.16, 2.0)) * smoothstep(0.02, 0.14, ndv);
    float warpThreads = pow(noise2D(vec2(cos(az) * 6.0 + 1.5, sin(az) * 6.0 + ndv * 8.0 - uTime * 0.12)), 4.0);
    vec3 col = mix(vec3(0.624, 0.816, 1.0), vec3(1.0, 0.914, 0.690), 0.35 + 0.35 * sin(az * 2.0));
    float alpha = clamp((ringEnv * 0.16 + ringEnv * warpThreads * 0.28) * uOpacity, 0.0, 0.45);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * 0.95, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Throat Transit: Glass-Like Relativistic Caustic Sheets (0.728 -> 0.795)
// ---------------------------------------------------------------------------
const throatVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Deep ink-black/midnight-navy interior with delicate flowing pale-gold & ice-blue caustic curtains
const causticThroatFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uOpacity;
  uniform float uVoidOpen;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.x, 0.0, 1.0);
    float angle = vUv.y * 6.2831853;

    // Seamless periodic wrapping around tube circumference (no UV seam)
    vec2 wrapCoord = vec2(cos(angle) * 2.4 + 4.0, sin(angle) * 2.4 + 4.0);
    float flow = along * 7.2 - uScroll * 10.5 - uTime * 0.18;

    // Two offset glass-like caustic curtain layers scrolling gently for true refractive depth
    float cLayerA = glassCaustic(wrapCoord * 1.1 + vec2(flow * 0.85, flow * 0.35), uTime * 0.75);
    float cLayerB = glassCaustic(wrapCoord * 1.65 + vec2(-flow * 0.55, flow * 0.92) + 3.2, uTime * 0.52);

    float entryFade = smoothstep(0.0, 0.14, along);
    // Gradually open the quiet destination void from far end toward camera across transit
    float destClear = smoothstep(mix(0.86, 0.36, uVoidOpen), mix(1.0, 0.72, uVoidOpen), along);

    // True linear #02040C ink-black/midnight-navy base + pale-gold & ice-blue refractive caustics
    vec3 colBase = vec3(0.0006, 0.0012, 0.0038);
    vec3 colIce = vec3(0.624, 0.816, 1.0);     // #9FD0FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);    // #FFE9B0
    vec3 colCmbHint = vec3(0.022, 0.0032, 0.0018);

    vec3 causticCol = colIce * (cLayerA * 0.72 + cLayerB * 0.25) + colGold * (cLayerB * 0.44 + cLayerA * 0.14);
    float curtainAlpha = (cLayerA * 0.52 + cLayerB * 0.36) * (1.0 - destClear * 0.82);

    vec3 col = mix(colBase + causticCol * 0.78, colCmbHint * 0.45, destClear * 0.85);
    float alpha = clamp(entryFade * (0.86 + 0.14 * curtainAlpha) * (1.0 - destClear * 0.45) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

// Secondary inner shimmering caustic ribbon veil for glassy parallax depth inside throat
const causticVeilFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uOpacity;
  uniform float uVoidOpen;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.x, 0.0, 1.0);
    float angle = vUv.y * 6.2831853 + along * 0.85;
    vec2 wrapCoord = vec2(cos(angle) * 2.0 + 2.5, sin(angle) * 2.0 + 2.5);
    float flow = along * 6.0 - uScroll * 13.5 - uTime * 0.26;

    float veil = glassCaustic(wrapCoord * 1.35 + vec2(flow * 0.9, -flow * 0.38), uTime * 0.92);
    float ridge = smoothstep(0.32, 0.92, veil);
    float entryFade = smoothstep(0.02, 0.18, along);
    float farFade = 1.0 - smoothstep(mix(0.76, 0.30, uVoidOpen), mix(0.98, 0.65, uVoidOpen), along);

    vec3 colIce = vec3(0.624, 0.816, 1.0);   // #9FD0FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);  // #FFE9B0
    vec3 col = mix(colIce, colGold, clamp(smoothstep(0.45, 0.95, veil) * 0.65, 0.0, 1.0));

    float alpha = clamp(ridge * 0.36 * entryFade * farFade * uOpacity, 0.0, 0.55);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.05, alpha);
  }
`

// Quiet pitch-black/faint-red destination void expanding steadily ahead at center of throat
const destinationCapFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uVoidOpen;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    // Quiet destination void with subtle #2A0A06 CMB hint and sparse distant stars
    vec3 voidCol = vec3(0.0005, 0.0005, 0.0008);
    float cmb = smoothstep(0.32, 0.88, fbm3(d * 2.2 + vec2(uTime * 0.006, -uTime * 0.004)));
    vec3 colCmb = vec3(0.020, 0.0028, 0.0016) * cmb * (1.0 - r * 0.45);

    vec2 sg = d * 12.0;
    vec2 sId = floor(sg);
    vec2 sF = fract(sg) - 0.5;
    float sRand = hash12(sId);
    float star = step(0.962, sRand) * exp(-dot(sF, sF) * 56.0) * 0.48;
    vec3 colStar = vec3(0.81, 0.90, 1.0) * star;

    // Thin pale-gold/ice inner aperture rim hugging the expanding destination opening
    float rimPos = mix(0.36, 0.72, uVoidOpen);
    float apertureRim = exp(-pow((r - rimPos) / 0.065, 2.0)) * (1.0 - uVoidOpen * 0.65);
    vec3 colRim = mix(vec3(0.624, 0.816, 1.0), vec3(1.0, 0.914, 0.690), 0.42) * apertureRim * 0.58;

    float edgeFade = 1.0 - smoothstep(0.76, 1.0, r);
    vec3 col = voidCol + colCmb + colStar + colRim;
    float alpha = clamp((0.88 + apertureRim * 0.12) * edgeFade * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

// ---------------------------------------------------------------------------
// 3. Clean Exit: Expanding Einstein Ring & Soft 0.25s Pale-Blue Lens Bloom
// ---------------------------------------------------------------------------
const exitRingFragmentShader = /* glsl */ `
  uniform float uProgress;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    float ringR = mix(0.18, 0.94, uProgress);
    float thick = mix(0.035, 0.018, uProgress);
    float bandR = exp(-pow((r - (ringR + 0.008)) / thick, 2.0));
    float bandG = exp(-pow((r - ringR) / thick, 2.0));
    float bandB = exp(-pow((r - (ringR - 0.008)) / thick, 2.0));
    vec3 col = vec3(bandR * 0.92, bandG * 0.96, bandB * 1.0) * 1.25;
    float alpha = clamp(max(bandR, max(bandG, bandB)) * (1.0 - smoothstep(0.86, 1.0, r)) * uOpacity * 0.85, 0.0, 1.0);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col, alpha);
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
    // Brief, soft pale-blue lens bloom (#CFE6FF, never a harsh solid white flash)
    gl_FragColor = vec4(vec3(0.812, 0.902, 1.0), clamp(uFlash * 0.42, 0.0, 0.45));
  }
`

export default function DepartureWormhole() {
  const apertureGroupRef = useRef(null)
  const interiorMatRef = useRef(null)
  const rimMatRef = useRef(null)
  const haloMatRef = useRef(null)
  const tunnelGroupRef = useRef(null)
  const throatMatRef = useRef(null)
  const veilMatRef = useRef(null)
  const destCapMatRef = useRef(null)
  const destCapMeshRef = useRef(null)
  const lightGoldRef = useRef(null)
  const lightBlueRef = useRef(null)
  const exitRingMeshRef = useRef(null)
  const exitRingMatRef = useRef(null)
  const bloomMeshRef = useRef(null)
  const bloomMatRef = useRef(null)

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  // Gentle curved concentric tubes keeping ProbeJP01 dead-center inside glass caustic walls
  const { outerTubeGeo, innerTubeGeo } = useMemo(() => {
    const spine = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, 0, 8.0),
        new THREE.Vector3(0.45, 0.22, -22.0),
        new THREE.Vector3(-0.75, -0.35, -54.0),
        new THREE.Vector3(0.55, 0.40, -86.0),
        new THREE.Vector3(0.0, 0.0, -112.0),
      ],
      false,
      'centripetal',
      0.5,
    )
    return {
      outerTubeGeo: new THREE.TubeGeometry(spine, 96, 13.8, 44, false),
      innerTubeGeo: new THREE.TubeGeometry(spine, 84, 10.6, 40, false),
    }
  }, [])

  const interiorUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uApproach: { value: 0 } }),
    [],
  )
  const rimUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const haloUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const throatUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uScroll: { value: 0 }, uOpacity: { value: 0 }, uVoidOpen: { value: 0 } }),
    [],
  )
  const veilUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uScroll: { value: 0 }, uOpacity: { value: 0 }, uVoidOpen: { value: 0 } }),
    [],
  )
  const destCapUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uVoidOpen: { value: 0 } }),
    [],
  )
  const exitRingUniforms = useMemo(
    () => ({ uProgress: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const bloomUniforms = useMemo(() => ({ uFlash: { value: 0 } }), [])

  useEffect(() => {
    const mats = [
      interiorMatRef.current,
      rimMatRef.current,
      haloMatRef.current,
      throatMatRef.current,
      veilMatRef.current,
      destCapMatRef.current,
      exitRingMatRef.current,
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
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.672 && dep <= 0.806
    const t = state.clock.elapsedTime

    // 1. Approach: Transparent Hyper-Refractive Crystal Sphere (0.675 -> 0.738, hero check at 0.70)
    const apertureOp = active
      ? smoothstep(0.675, 0.690, dep) * (1.0 - smoothstep(0.725, 0.739, dep))
      : 0.0
    if (apertureGroupRef.current) {
      apertureGroupRef.current.visible = apertureOp > 0.004
      if (apertureOp > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, 0.73, t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        // Sit directly ahead of ProbeJP01 and swell cleanly to enclose the camera by 0.73
        apertureGroupRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, 9.5)
        apertureGroupRef.current.quaternion.copy(state.camera.quaternion)
        const approachT = smoothstep(0.68, 0.735, dep)
        const swell = THREE.MathUtils.lerp(0.86, 1.85, Math.pow(approachT, 1.45))
        apertureGroupRef.current.scale.setScalar(swell)
      }
    }
    if (apertureOp > 0.004) {
      const approachP = THREE.MathUtils.clamp((dep - 0.68) / 0.05, 0, 1)
      if (interiorMatRef.current) {
        interiorMatRef.current.uniforms.uTime.value = t
        interiorMatRef.current.uniforms.uOpacity.value = apertureOp
        interiorMatRef.current.uniforms.uApproach.value = approachP
      }
      if (rimMatRef.current) {
        rimMatRef.current.uniforms.uTime.value = t
        rimMatRef.current.uniforms.uOpacity.value = apertureOp
      }
      if (haloMatRef.current) {
        haloMatRef.current.uniforms.uTime.value = t
        haloMatRef.current.uniforms.uOpacity.value = apertureOp
      }
    }

    // 2. Throat Transit: Glass-Like Relativistic Caustic Sheets (0.724 -> 0.794, hero check at 0.76)
    const tunnelOp = active
      ? smoothstep(0.724, 0.736, dep) * (1.0 - smoothstep(0.785, 0.795, dep))
      : 0.0
    if (tunnelGroupRef.current) {
      tunnelGroupRef.current.visible = tunnelOp > 0.004
      if (tunnelOp > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, Math.min(dep, 0.785), t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        SCRATCH_RIGHT.crossVectors(SCRATCH_TAN, WORLD_UP)
        if (SCRATCH_RIGHT.lengthSq() < 1e-5) SCRATCH_RIGHT.set(1, 0, 0)
        else SCRATCH_RIGHT.normalize()
        SCRATCH_UP.crossVectors(SCRATCH_RIGHT, SCRATCH_TAN).normalize()
        SCRATCH_MAT.makeBasis(SCRATCH_RIGHT, SCRATCH_UP, TUNNEL_FWD_REF.copy(SCRATCH_TAN).negate())
        tunnelGroupRef.current.position.copy(state.camera.position)
        tunnelGroupRef.current.quaternion.setFromRotationMatrix(SCRATCH_MAT)
      }
    }
    if (tunnelOp > 0.004) {
      const scrollPhase = THREE.MathUtils.clamp((dep - 0.724) / 0.070, 0, 1)
      const voidOpen = smoothstep(0.735, 0.790, dep)
      if (throatMatRef.current) {
        throatMatRef.current.uniforms.uTime.value = t
        throatMatRef.current.uniforms.uScroll.value = scrollPhase
        throatMatRef.current.uniforms.uOpacity.value = tunnelOp
        throatMatRef.current.uniforms.uVoidOpen.value = voidOpen
      }
      if (veilMatRef.current) {
        veilMatRef.current.uniforms.uTime.value = t
        veilMatRef.current.uniforms.uScroll.value = scrollPhase * 1.38
        veilMatRef.current.uniforms.uOpacity.value = tunnelOp
        veilMatRef.current.uniforms.uVoidOpen.value = voidOpen
      }
      if (destCapMatRef.current && destCapMeshRef.current) {
        destCapMatRef.current.uniforms.uTime.value = t
        destCapMatRef.current.uniforms.uOpacity.value = tunnelOp
        destCapMatRef.current.uniforms.uVoidOpen.value = voidOpen
        const capScale = THREE.MathUtils.lerp(36.0, 56.0, voidOpen)
        destCapMeshRef.current.scale.set(capScale, capScale, 1)
      }
    }

    // Dynamic shimmering pale-gold & ice-blue caustic reflection lights on ProbeJP01
    if (lightGoldRef.current && lightBlueRef.current) {
      const washEnv = active
        ? smoothstep(0.69, 0.732, dep) * (1.0 - smoothstep(0.785, 0.794, dep))
        : 0.0
      if (washEnv > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, Math.min(dep, 0.785), t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        lightGoldRef.current.position.copy(SCRATCH_POS).addScaledVector(WORLD_UP, 2.3)
        lightBlueRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, 2.8).addScaledVector(WORLD_UP, -1.7)
        const shimmer = 0.76 + 0.24 * Math.sin(t * 4.2 + dep * 48.0)
        lightGoldRef.current.intensity = washEnv * 5.2 * shimmer
        lightBlueRef.current.intensity = washEnv * 6.4 * (1.2 - shimmer * 0.35)
      } else {
        lightGoldRef.current.intensity = 0
        lightBlueRef.current.intensity = 0
      }
    }

    // 3. Clean Exit: Refracted Einstein Ring expands past viewport edges + soft 0.25s pale-blue bloom (0.786 -> 0.802)
    const exitP = THREE.MathUtils.clamp((dep - 0.786) / 0.015, 0, 1)
    const exitRingOp = active && dep >= 0.786 && dep <= 0.802 ? Math.sin(exitP * Math.PI) : 0.0
    if (exitRingMeshRef.current && exitRingMatRef.current) {
      exitRingMeshRef.current.visible = exitRingOp > 0.004
      if (exitRingOp > 0.004) {
        SCRATCH_TAN.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        exitRingMeshRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_TAN, 5.5)
        exitRingMeshRef.current.quaternion.copy(state.camera.quaternion)
        const s = THREE.MathUtils.lerp(4.2, 24.0, exitP)
        exitRingMeshRef.current.scale.set(s, s, 1)
        exitRingMatRef.current.uniforms.uProgress.value = exitP
        exitRingMatRef.current.uniforms.uOpacity.value = exitRingOp
      }
    }

    const flash =
      active && dep >= 0.789 && dep <= 0.801
        ? Math.sin(THREE.MathUtils.clamp((dep - 0.789) / 0.012, 0, 1) * Math.PI)
        : 0.0
    if (bloomMeshRef.current && bloomMatRef.current) {
      bloomMeshRef.current.visible = flash > 0.002
      bloomMatRef.current.uniforms.uFlash.value = flash
    }
  })

  return (
    <group name="departure-wormhole">
      {/* 1. Hyper-Refractive Ellis Crystal Sphere */}
      <group ref={apertureGroupRef} visible={false}>
        {/* Fisheye destination universe core */}
        <mesh renderOrder={3}>
          <sphereGeometry args={[10.4, 64, 44]} />
          <shaderMaterial
            ref={interiorMatRef}
            vertexShader={sphereVertexShader}
            fragmentShader={ellisInteriorFragmentShader}
            uniforms={interiorUniforms}
            transparent
            depthWrite
            toneMapped={false}
          />
        </mesh>
        {/* Two razor-sharp concentric Einstein rings with rim-only chromatic dispersion */}
        <mesh renderOrder={4}>
          <sphereGeometry args={[10.72, 64, 44]} />
          <shaderMaterial
            ref={rimMatRef}
            vertexShader={sphereVertexShader}
            fragmentShader={ellisRimFragmentShader}
            uniforms={rimUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.FrontSide}
            toneMapped={false}
          />
        </mesh>
        {/* Subtle outer tangential space-time warping halo */}
        <mesh renderOrder={2}>
          <sphereGeometry args={[12.5, 48, 32]} />
          <shaderMaterial
            ref={haloMatRef}
            vertexShader={sphereVertexShader}
            fragmentShader={ellisHaloFragmentShader}
            uniforms={haloUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. Glass-Like Relativistic Caustic Throat */}
      <group ref={tunnelGroupRef} visible={false}>
        <mesh geometry={outerTubeGeo} frustumCulled={false} renderOrder={1}>
          <shaderMaterial
            ref={throatMatRef}
            vertexShader={throatVertexShader}
            fragmentShader={causticThroatFragmentShader}
            uniforms={throatUniforms}
            transparent
            depthWrite={false}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
        <mesh geometry={innerTubeGeo} frustumCulled={false} renderOrder={2}>
          <shaderMaterial
            ref={veilMatRef}
            vertexShader={throatVertexShader}
            fragmentShader={causticVeilFragmentShader}
            uniforms={veilUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
        {/* Expanding destination 46.5 Gly void cap at throat end */}
        <mesh ref={destCapMeshRef} position={[0.0, 0.0, -108.0]} scale={[36, 36, 1]} renderOrder={3}>
          <planeGeometry args={[1, 1]} />
          <shaderMaterial
            ref={destCapMatRef}
            vertexShader={throatVertexShader}
            fragmentShader={destinationCapFragmentShader}
            uniforms={destCapUniforms}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Shimmering pale-gold & ice-blue caustic reflection lights on ProbeJP01 */}
      <pointLight ref={lightGoldRef} color="#FFE9B0" intensity={0} distance={24} decay={1.4} />
      <pointLight ref={lightBlueRef} color="#9FD0FF" intensity={0} distance={24} decay={1.4} />

      {/* 3. Expanding Refracted Einstein Exit Ring */}
      <mesh ref={exitRingMeshRef} frustumCulled={false} renderOrder={25} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={exitRingMatRef}
          vertexShader={throatVertexShader}
          fragmentShader={exitRingFragmentShader}
          uniforms={exitRingUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* 4. Soft Brief Pale-Blue Lens Bloom (#CFE6FF) */}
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
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
