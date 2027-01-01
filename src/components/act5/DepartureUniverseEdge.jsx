import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_CENTER = new THREE.Vector3()

// Deep opaque-feeling cosmic volume core backing so the universe reads as a self-contained radiant jewel
const backingVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const backingFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.003) discard;
    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);

    // Deep ink-indigo cosmic void interior so cosmic-web filaments & 8,000 supercluster nodes blaze with huge contrast
    vec3 coreBg = vec3(0.008, 0.010, 0.032);   // deep cosmic navy-violet void
    vec3 warmCore = vec3(0.022, 0.018, 0.048); // rich indigo-violet center (no milky tan wash)
    vec3 rimDark = vec3(0.035, 0.006, 0.002);  // deep ember backing behind CMB rim

    vec3 col = mix(coreBg, warmCore, pow(ndv, 1.5));
    col = mix(rimDark, col, smoothstep(0.04, 0.36, ndv));
    float alpha = smoothstep(0.0, 0.12, ndv) * uOpacity;
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Radiant Millennium-Simulation / Laniakea 3D Cosmic Web & glowing 46.5 Gly Surface of Last Scattering (CMB Rim)
const webVertexShader = /* glsl */ `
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

const webFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  // WebGL2-safe hash (zero sin precision artifacts)
  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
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
    for (int i = 0; i < 3; i++) {
      val += amp * noise3D(p);
      p = p * 2.06 + vec3(3.1, 7.4, 2.3);
      amp *= 0.48;
    }
    return val;
  }

  float fbm3D_2(vec3 p) {
    float val = 0.56 * noise3D(p);
    p = p * 2.12 + vec3(3.1, 7.4, 2.3);
    val += 0.30 * noise3D(p);
    return val;
  }

  // Returns vec2(voronoiWallDist, closestNodeDist) for blazing Laniakea / Millennium-Simulation filaments
  vec2 voronoiWeb(vec3 x) {
    vec3 n = floor(x);
    vec3 f = fract(x);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int k = -1; k <= 1; k++) {
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 o = hash33(n + g);
          vec3 r = g + o - f;
          float d = dot(r, r);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
    }
    return vec2(sqrt(d2) - sqrt(d1), sqrt(d1));
  }

  void main() {
    if (uOpacity <= 0.003) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    if (ndv <= 0.002) discard;
    float fresnel = 1.0 - ndv;

    // Single-stage organic domain warp reused across density/tint masks (avoids redundant fbm3D calls)
    vec3 drift = vec3(uTime * 0.004, -uTime * 0.003, uTime * 0.002);
    vec3 w1 = vec3(
      fbm3D(vLocalDir * 3.1 + drift) - 0.5,
      fbm3D(vLocalDir * 3.1 + vec3(4.3, 1.7, 9.2) - drift) - 0.5,
      fbm3D(vLocalDir * 3.1 + vec3(2.1, 8.5, 3.6) + drift * 0.6) - 0.5
    );
    vec3 p1 = vLocalDir * 4.8 + w1 * 1.85;
    vec3 p2 = vLocalDir * 9.8 - w1 * 1.15;

    // Primary 27-cell Voronoi web + lightweight 2-octave ridged FBM fine detail layer (eliminates 2nd 27-cell Voronoi)
    vec2 webA = voronoiWeb(p1);
    float fineN = fbm3D_2(p2);
    float fineRidge = 1.0 - abs(fineN * 2.0 - 1.0);

    float densityMask = smoothstep(0.18, 0.72, 0.5 + w1.x * 0.85 + w1.y * 0.35);
    float fineMask = smoothstep(0.28, 0.82, fineN);

    // Crisp lacy Millennium-Simulation / Laniakea filaments with dark cosmic voids between highways
    float filA = (exp(-webA.x * 36.0) * 0.92 + exp(-webA.x * 13.0) * 0.18) * mix(0.08, 1.0, densityMask);
    float filB = (pow(clamp(fineRidge, 0.0, 1.0), 6.0) * 0.68 + pow(clamp(fineRidge, 0.0, 1.0), 2.5) * 0.14) * fineMask;
    float nodes = exp(-webA.y * 14.0) * 1.45 * mix(0.25, 1.0, densityMask) + pow(clamp(fineN * 1.25, 0.0, 1.0), 6.0) * 0.58 * fineMask;
    float webDensity = clamp(filA + filB + nodes, 0.0, 1.85);

    // Vivid Millennium-Simulation palette: blazing white-gold knots, rich star-blue bridges, deep violet transition, ember-red CMB rim
    vec3 colWhiteGold = vec3(1.0, 0.965, 0.894);   // #FFF6E4
    vec3 colGold      = vec3(1.0, 0.78, 0.34);     // rich golden-amber (never chalk beige)
    vec3 colStarBlue  = vec3(0.28, 0.68, 1.0);     // vivid electric star-blue #7CC4FF pushed richer
    vec3 colViolet    = vec3(0.420, 0.240, 0.920); // deep cosmic violet #6B4CE6
    vec3 colCmbDeep   = vec3(0.784, 0.243, 0.106); // #C83E1B ember-red
    vec3 colCmbLimb   = vec3(1.0, 0.549, 0.259);   // #FF8C42 burnt-amber glowing limb

    float innerFocus = smoothstep(0.08, 0.76, ndv);
    float tintNoise = clamp(0.5 + w1.z * 0.95, 0.0, 1.0);
    // Distinct blue star-forming filaments weaving alongside golden supercluster ridges
    float isGoldRidge = smoothstep(0.38, 0.68, tintNoise + nodes * 0.28);
    vec3 innerHue = mix(colStarBlue, colGold, isGoldRidge);
    innerHue = mix(innerHue, colWhiteGold, clamp(nodes * 0.62, 0.0, 0.88));

    // Mid-shell transition through vivid cosmic violet (#6B4CE6)
    float violetZone = smoothstep(0.28, 0.64, fresnel) * (1.0 - smoothstep(0.68, 0.92, fresnel));
    vec3 webCol = mix(innerHue, colViolet, violetZone * 0.82);
    float outerRedZone = smoothstep(0.56, 0.92, fresnel);
    webCol = mix(webCol, colCmbDeep, outerRedZone * 0.85);

    // Subtle deep violet/navy inner scatter so interior never blows out into milky beige
    float innerCoreGlow = pow(ndv, 2.0) * 0.16 + pow(ndv, 5.0) * 0.12;
    vec3 volCol = mix(colViolet * 0.42, mix(colStarBlue * 0.55, colGold * 0.65, 0.48), innerFocus) * innerCoreGlow;

    // Luminous 46.5 Gly Surface of Last Scattering (CMB Horizon Rim)
    float cmbMottle = fbm3D_2(vLocalDir * 6.4 + drift * 1.4);
    float cmbTex = mix(0.52, 1.28, clamp(cmbMottle * 0.68 + fineN * 0.32, 0.0, 1.0));

    float limbBand = exp(-pow((ndv - 0.14) / 0.105, 2.0));
    float razorLimb = exp(-pow((ndv - 0.058) / 0.036, 2.0));
    float outerHalo = pow(fresnel, 3.4) * smoothstep(0.0, 0.14, ndv);
    vec3 cmbCol = (
      colCmbDeep * (limbBand * 0.95 + outerHalo * 0.55) +
      colCmbLimb * (razorLimb * 1.25 + limbBand * 0.34)
    ) * cmbTex;

    vec3 finalCol = volCol + webCol * webDensity * (0.44 + 0.58 * innerFocus) + cmbCol;
    float alpha = clamp((innerCoreGlow * 0.42 + webDensity * 0.56 + limbBand * 0.72 + razorLimb * 0.88) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(finalCol * uOpacity, alpha);
  }
`

// Crisp glowing outer Fresnel ember aura hugging the outside of the 46.5 Gly sphere
const auraFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.003) discard;
    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float glow = pow(ndv, 3.4) * 0.62;
    vec3 col = mix(vec3(0.784, 0.243, 0.106), vec3(1.0, 0.549, 0.259), pow(ndv, 2.0));
    gl_FragColor = vec4(col * glow * uOpacity, clamp(glow * uOpacity, 0.0, 1.0));
  }
`

const clusterPointsVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (135.0 / dist), 1.2, 11.5);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = aAlpha * uOpacity;
  }
`

const clusterPointsFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;

    float core = exp(-r2 * 15.0);
    float halo = exp(-r2 * 3.8) * 0.48;
    gl_FragColor = vec4(vColor * (core * 1.75 + halo), clamp((core + halo) * vAlpha, 0.0, 1.0));
  }
`

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// Build authentic 3D Voronoi-like cosmic-web filament & supercluster knot point cloud
function buildCosmicWebPoints(count) {
  const rng = createRng(4650019)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)

  // 48 deterministic supercluster hubs inside the sphere
  const HUB_COUNT = 48
  const hubs = []
  for (let i = 0; i < HUB_COUNT; i++) {
    const u = rng() * 2 - 1
    const theta = rng() * Math.PI * 2
    const sinPhi = Math.sqrt(Math.max(0, 1 - u * u))
    const r = 0.12 + Math.pow(rng(), 0.72) * 0.78
    hubs.push([
      sinPhi * Math.cos(theta) * r,
      u * r,
      sinPhi * Math.sin(theta) * r,
      r,
    ])
  }

  // Connect each hub to its 3-4 nearest neighbors to form organic cosmic-web filaments
  const edges = []
  const seen = new Set()
  for (let i = 0; i < HUB_COUNT; i++) {
    const dists = []
    for (let j = 0; j < HUB_COUNT; j++) {
      if (i === j) continue
      const dx = hubs[j][0] - hubs[i][0]
      const dy = hubs[j][1] - hubs[i][1]
      const dz = hubs[j][2] - hubs[i][2]
      dists.push([dx * dx + dy * dy + dz * dz, j])
    }
    dists.sort((a, b) => a[0] - b[0])
    const linkCount = i % 3 === 0 ? 4 : 3
    for (let k = 0; k < linkCount; k++) {
      const j = dists[k][1]
      const key = i < j ? `${i}-${j}` : `${j}-${i}`
      if (!seen.has(key) && dists[k][0] < 0.72) {
        seen.add(key)
        edges.push([i, j])
      }
    }
  }

  const colWhiteGold = new THREE.Color('#FFF6E4')
  const colGold = new THREE.Color('#FFD479')
  const colBlue = new THREE.Color('#7CC4FF')
  const colViolet = new THREE.Color('#6B4CE6')
  const colEmber = new THREE.Color('#C83E1B')
  const colAmber = new THREE.Color('#FF8C42')
  const tmpCol = new THREE.Color()

  const filLimit = Math.floor(count * 0.62)
  const knotLimit = Math.floor(count * 0.87)

  for (let i = 0; i < count; i++) {
    let x = 0
    let y = 0
    let z = 0
    let isKnot = false

    if (i < filLimit && edges.length > 0) {
      // Distribute along curved cosmic-web filament bridges
      const edge = edges[Math.floor(rng() * edges.length)]
      const a = hubs[edge[0]]
      const b = hubs[edge[1]]
      const t = rng()
      const sag = Math.sin(t * Math.PI) * 0.045
      const sx = (rng() + rng() - 1.0) * 0.036
      const sy = (rng() + rng() - 1.0) * 0.036
      const sz = (rng() + rng() - 1.0) * 0.036
      x = a[0] + (b[0] - a[0]) * t + sx + (a[2] - b[2]) * sag
      y = a[1] + (b[1] - a[1]) * t + sy + (b[0] - a[0]) * sag * 0.5
      z = a[2] + (b[2] - a[2]) * t + sz
    } else if (i < knotLimit) {
      // Tight radiant supercluster intersection knots
      isKnot = true
      const h = hubs[Math.floor(rng() * HUB_COUNT)]
      const spread = Math.pow(rng(), 1.8) * 0.068
      const u = rng() * 2 - 1
      const th = rng() * Math.PI * 2
      const sp = Math.sqrt(Math.max(0, 1 - u * u))
      x = h[0] + sp * Math.cos(th) * spread
      y = h[1] + u * spread
      z = h[2] + sp * Math.sin(th) * spread
    } else {
      // Scattered outer CMB/void clusters transitioning through violet -> ember-red
      const u = rng() * 2 - 1
      const th = rng() * Math.PI * 2
      const sp = Math.sqrt(Math.max(0, 1 - u * u))
      const r = 0.25 + Math.pow(rng(), 0.48) * 0.72
      x = sp * Math.cos(th) * r
      y = u * r
      z = sp * Math.sin(th) * r
    }

    const r = Math.min(0.975, Math.hypot(x, y, z))
    if (Math.hypot(x, y, z) > 0.975) {
      const s = 0.975 / Math.hypot(x, y, z)
      x *= s
      y *= s
      z *= s
    }

    positions[i * 3 + 0] = x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = z

    // Radial palette: blazing white-gold/blue interior -> cosmic violet -> ember-red/amber CMB rim
    const cPick = rng()
    if (r < 0.55) {
      tmpCol.copy(isKnot || cPick < 0.52 ? colWhiteGold : colGold)
      if (!isKnot && cPick > 0.62) {
        tmpCol.lerp(colBlue, 0.78)
      } else {
        tmpCol.lerp(colGold, r * 0.55)
      }
    } else if (r < 0.80) {
      const midT = (r - 0.55) / 0.25
      tmpCol.copy(cPick < 0.52 ? colBlue : colGold).lerp(colViolet, midT * 0.78)
    } else {
      const rimT = (r - 0.80) / 0.175
      tmpCol.copy(colViolet).lerp(cPick < 0.55 ? colEmber : colAmber, 0.45 + rimT * 0.55)
    }

    colors[i * 3 + 0] = tmpCol.r
    colors[i * 3 + 1] = tmpCol.g
    colors[i * 3 + 2] = tmpCol.b

    // Smoothly adjust cosmic web brightness so bright knots pop sharply without milky haze
    sizes[i] = isKnot
      ? 1.15 + Math.pow(rng(), 1.9) * 2.35
      : 0.56 + Math.pow(rng(), 2.2) * 1.65
    alphas[i] = isKnot
      ? 0.84 + rng() * 0.16
      : (0.46 + (1.0 - smoothstep(0.65, 0.98, r) * 0.30) * 0.46) * (0.68 + rng() * 0.32)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  return geo
}

export default function DepartureUniverseEdge() {
  const size = useThree((state) => state.size)
  const isMobile = size.width < 768

  const groupRef = useRef(null)
  const backingMatRef = useRef(null)
  const webMatRef = useRef(null)
  const auraMatRef = useRef(null)
  const clusterMatRef = useRef(null)

  const backingUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])
  const webUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const auraUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])
  const clusterUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])

  const clusterGeo = useMemo(
    () => buildCosmicWebPoints(isMobile ? 3000 : 8000),
    [isMobile],
  )

  useEffect(() => {
    const bMat = backingMatRef.current
    const wMat = webMatRef.current
    const aMat = auraMatRef.current
    const cMat = clusterMatRef.current
    return () => {
      clusterGeo.dispose()
      bMat?.dispose()
      wMat?.dispose()
      aMat?.dispose()
      cMat?.dispose()
    }
  }, [clusterGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    // Strictly hidden until exit bloom clears (dep >= 0.795) so universe sphere never appears inside tunnel ring
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.795 && dep <= 0.92

    if (groupRef.current) {
      groupRef.current.visible = active
    }
    if (!active) {
      if (departureLightRigRef.current.activePhase === 'universe') {
        departureLightRigRef.current.key.intensity = 0
        departureLightRigRef.current.activePhase = ''
      }
      return
    }

    // Fade cleanly in as wormhole exit glint clears (0.796 -> 0.812), hold bright & radiant,
    // shrink into a jewel marble (0.85 -> 0.90), and fade completely out by 0.905
    const fadeIn = smoothstep(0.796, 0.812, dep)
    const fadeOut = 1.0 - smoothstep(0.882, 0.905, dep)
    const opacity = fadeIn * fadeOut

    // 0.0 -> 0.45 across crossing (0.80 -> 0.85), then smooth pull-back into a tiny marble (0.85 -> 0.905)
    const crossT = THREE.MathUtils.clamp((dep - DEPARTURE_PHASES.UNIVERSE_EDGE[0]) / 0.05, 0, 1)
    const marbleT = THREE.MathUtils.clamp((dep - 0.85) / 0.055, 0, 1)
    const easeCross = Math.pow(crossT, 1.05)
    const easeMarble = Math.pow(marbleT, 1.25)

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()

    const dist = THREE.MathUtils.lerp(42.0, 52.0, easeCross) + easeMarble * 42.0
    const aspect = state.size.width / Math.max(1, state.size.height)
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const halfW = halfH * aspect

    // Crossing (0.80 -> 0.85): massive glowing sphere fills the left half so its red-gold limb arcs near center-left (~40%)
    // Marble (0.85 -> 0.905): shrinks down into a bright tiny jewel marble on the left
    const shellRadius =
      marbleT <= 0.001
        ? halfH * THREE.MathUtils.lerp(1.18, 0.72, easeCross)
        : halfH * THREE.MathUtils.lerp(0.72, 0.085, easeMarble)

    const leftOffset =
      marbleT <= 0.001
        ? -halfW * THREE.MathUtils.lerp(0.72, 0.62, easeCross)
        : -halfW * THREE.MathUtils.lerp(0.62, 0.44, easeMarble)

    const downOffset =
      marbleT <= 0.001
        ? -halfH * THREE.MathUtils.lerp(0.18, 0.08, easeCross)
        : -halfH * THREE.MathUtils.lerp(0.08, 0.02, easeMarble)

    SCRATCH_CENTER.copy(state.camera.position)
      .addScaledVector(SCRATCH_FWD, dist)
      .addScaledVector(SCRATCH_RIGHT, leftOffset)
      .addScaledVector(SCRATCH_UP, downOffset)

    if (groupRef.current) {
      groupRef.current.position.copy(SCRATCH_CENTER)
      groupRef.current.scale.setScalar(shellRadius)
      // Slow majestic cosmic rotation
      groupRef.current.rotation.set(0.26, state.clock.elapsedTime * 0.022 + crossT * 0.18 + marbleT * 0.24, -0.16)
    }

    if (backingMatRef.current) backingMatRef.current.uniforms.uOpacity.value = opacity
    if (webMatRef.current) {
      webMatRef.current.uniforms.uTime.value = state.clock.elapsedTime
      webMatRef.current.uniforms.uOpacity.value = opacity
    }
    if (auraMatRef.current) auraMatRef.current.uniforms.uOpacity.value = opacity
    if (clusterMatRef.current) {
      clusterMatRef.current.uniforms.uOpacity.value = opacity
      clusterMatRef.current.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5)
    }

    // Dynamic warm gold-white universe backlighting across ProbeJP01 via fixed Act 5 rig
    const lightEnv = smoothstep(0.798, 0.812, dep) * Math.pow(1.0 - smoothstep(0.825, 0.898, dep), 1.5)
    const rig = departureLightRigRef.current
    if (lightEnv > 0.001) {
      rig.activePhase = 'universe'
      rig.key.x = SCRATCH_CENTER.x
      rig.key.y = SCRATCH_CENTER.y
      rig.key.z = SCRATCH_CENTER.z
      rig.key.color = '#FFD98A'
      rig.key.intensity = lightEnv * 115.0
      rig.key.distance = 260
      rig.key.decay = 1.0
      rig.fill.intensity = 0
    } else if (rig.activePhase === 'universe') {
      rig.key.intensity = 0
      rig.activePhase = ''
    }
  })

  return (
    <group name="departure-universe-edge-root">
      <group ref={groupRef} name="departure-universe-edge" visible={false}>
        {/* Deep cosmic volume backing inside sphere so the universe reads as self-contained */}
        <mesh renderOrder={-2}>
          <sphereGeometry args={[0.985, 64, 48]} />
          <shaderMaterial
            ref={backingMatRef}
            vertexShader={backingVertexShader}
            fragmentShader={backingFragmentShader}
            uniforms={backingUniforms}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>

        {/* Blazing 3D Voronoi Cosmic Web & glowing 46.5 Gly Surface of Last Scattering (CMB Rim) */}
        <mesh renderOrder={-1}>
          <sphereGeometry args={[1.0, 72, 48]} />
          <shaderMaterial
            ref={webMatRef}
            vertexShader={webVertexShader}
            fragmentShader={webFragmentShader}
            uniforms={webUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* 8,000 desktop / 3,000 mobile additive GPU supercluster nodes along 3D Voronoi filaments */}
        <points geometry={clusterGeo} frustumCulled={false} renderOrder={-1}>
          <shaderMaterial
            ref={clusterMatRef}
            vertexShader={clusterPointsVertexShader}
            fragmentShader={clusterPointsFragmentShader}
            uniforms={clusterUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>

        {/* Soft outer ember-amber Fresnel aura hugging the 46.5 Gly horizon */}
        <mesh renderOrder={-2}>
          <sphereGeometry args={[1.14, 48, 36]} />
          <shaderMaterial
            ref={auraMatRef}
            vertexShader={backingVertexShader}
            fragmentShader={auraFragmentShader}
            uniforms={auraUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
      </group>
    </group>
  )
}
