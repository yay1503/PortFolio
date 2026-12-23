import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../config/flightStops'
import { portfolioData } from '../data/portfolioData'
import { useOrreryStore } from '../store/useOrreryStore'
import { scrollProgressRef, usePortfolioStore } from '../store/usePortfolioStore'
import { spaceAudio } from '../utils/spaceAudio'

// Module-level scratch math objects (zero allocations inside useFrame)
const UP_VEC = new THREE.Vector3(0, 1, 0)
const LOOK_MAT = new THREE.Matrix4()
const TMP_QUAT = new THREE.Quaternion()
const TMP_STAGE_QUAT = new THREE.Quaternion()
const TMP_WORLD_POS = new THREE.Vector3()
const TMP_A = new THREE.Vector3()
const TMP_B = new THREE.Vector3()
const TMP_MID = new THREE.Vector3()
const WHITE_COL = new THREE.Color('#FFFFFF')

// Sculpted 3D volumetric constellations scaled generously (~1.42x–1.55x)
// and spread organically across ~80% of the 1440x900 viewport
const CLUSTERS = [
  {
    id: 'languages',
    label: 'LANGUAGES',
    accent: '#E8F4FF',
    anchor: new THREE.Vector3(-8.75, 0.88, 1.35),
    scale: 1.44,
    headerY: 2.52,
    depthRadius: 1.72,
    rotSpeed: 0.13,
    rotAxis: new THREE.Vector3(0.24, 0.96, 0.14).normalize(),
    initEuler: [0.22, -0.35, 0.10],
    shape: 'geodesic',
    nodes: {
      // Widened 3D bipyramid star-lattice across front, mid, and back z
      python: { pos: [0.0, 0.10, 0.84], labelDy: 25 },
      rust: { pos: [0.0, 1.72, 0.08], labelDy: -22 },
      dart: { pos: [0.0, -1.72, -0.08], labelDy: 24 },
      'js-ts': { pos: [1.66, 0.56, 0.76], labelDy: -22 },
      cpp: { pos: [-1.62, 0.62, -0.80], labelDy: -22 },
      c: { pos: [-1.56, -0.68, 0.82], labelDy: 24 },
      sql: { pos: [1.64, -0.64, -0.86], labelDy: 24 },
    },
    edges: [
      ['rust', 'js-ts'],
      ['rust', 'cpp'],
      ['rust', 'c'],
      ['rust', 'sql'],
      ['dart', 'js-ts'],
      ['dart', 'cpp'],
      ['dart', 'c'],
      ['dart', 'sql'],
      ['js-ts', 'sql'],
      ['sql', 'cpp'],
      ['cpp', 'c'],
      ['c', 'js-ts'],
      ['python', 'rust'],
      ['python', 'js-ts'],
      ['python', 'c'],
      ['python', 'dart'],
    ],
  },
  {
    id: 'frontend',
    label: 'FRONTEND',
    accent: '#5CC8FF',
    anchor: new THREE.Vector3(-0.85, 2.02, -0.25),
    scale: 1.44,
    headerY: 2.26,
    depthRadius: 1.45,
    rotSpeed: 0.145,
    rotAxis: new THREE.Vector3(-0.30, 0.92, 0.25).normalize(),
    initEuler: [0.28, 0.42, -0.18],
    shape: 'prism',
    nodes: {
      react: { pos: [0.0, 1.08, 0.56], labelDy: -22 },
      tailwind: { pos: [-1.34, -0.64, 0.80], labelDy: 24 },
      flutter: { pos: [1.30, -0.46, -0.98], labelDy: -22 },
    },
    edges: [
      ['react', 'tailwind'],
      ['tailwind', 'flutter'],
      ['flutter', 'react'],
    ],
  },
  {
    id: 'backend',
    label: 'BACKEND',
    accent: '#9B8CFF',
    anchor: new THREE.Vector3(9.40, 1.15, -1.45),
    scale: 1.50,
    headerY: 2.22,
    depthRadius: 1.45,
    rotSpeed: 0.155,
    rotAxis: new THREE.Vector3(0.28, 0.88, -0.38).normalize(),
    initEuler: [-0.20, -0.25, 0.16],
    shape: 'gyro',
    nodes: {
      nodejs: { pos: [-1.24, 0.42, 0.74], labelDy: -22 },
      express: { pos: [1.24, -0.42, -0.74], labelDy: 24 },
    },
    edges: [['nodejs', 'express']],
  },
  {
    id: 'aiml',
    label: 'AI / ML',
    accent: '#FFB347',
    anchor: new THREE.Vector3(-5.35, -4.85, 0.85),
    scale: 1.48,
    headerY: 2.18,
    depthRadius: 1.35,
    rotSpeed: 0.115,
    rotAxis: new THREE.Vector3(0.32, 0.93, 0.16).normalize(),
    initEuler: [0.18, 0.55, 0.08],
    shape: 'octa-neural',
    nodes: {
      pytorch: { pos: [0.0, 0.98, 0.70], labelDy: -22 },
      'scikit-learn': { pos: [-1.30, -0.50, 0.64], labelDy: 24 },
      huggingface: { pos: [1.30, -0.50, -0.86], labelDy: 24 },
    },
    edges: [
      ['pytorch', 'scikit-learn'],
      ['scikit-learn', 'huggingface'],
      ['huggingface', 'pytorch'],
    ],
  },
  {
    id: 'databases',
    label: 'DATABASES',
    accent: '#FF6B2B',
    anchor: new THREE.Vector3(2.85, -3.95, -1.25),
    scale: 1.38,
    headerY: 2.30,
    depthRadius: 1.78,
    rotSpeed: 0.105,
    rotAxis: new THREE.Vector3(-0.22, 0.96, -0.18).normalize(),
    initEuler: [0.24, -0.18, -0.06],
    shape: 'vault',
    nodes: {
      // Widened (+18-20%) data-vault vertices with staggered heights for collision-free rotation
      postgresql: { pos: [-1.54, 0.88, 0.72], labelDy: -22 },
      mysql: { pos: [1.54, 0.88, -0.72], labelDy: -22 },
      mongodb: { pos: [-1.64, -0.12, -0.92], labelDy: 24 },
      firebase: { pos: [1.64, -0.04, 0.92], labelDy: 24 },
      neon: { pos: [0.0, -1.14, 0.78], labelDy: 24 },
    },
    edges: [
      ['postgresql', 'mysql'],
      ['postgresql', 'mongodb'],
      ['mysql', 'firebase'],
      ['mongodb', 'neon'],
      ['firebase', 'neon'],
      ['postgresql', 'firebase'],
      ['mysql', 'mongodb'],
    ],
  },
  {
    id: 'deploy',
    label: 'DEPLOY & INFRA',
    accent: '#7B93FF',
    anchor: new THREE.Vector3(10.85, -5.05, -2.05),
    scale: 1.42,
    headerY: 2.42,
    depthRadius: 1.76,
    rotSpeed: 0.125,
    rotAxis: new THREE.Vector3(0.20, 0.95, 0.24).normalize(),
    initEuler: [0.16, 0.30, -0.12],
    shape: 'octa-relay',
    nodes: {
      // Widened (+18-20%) octahedral relay vertices with staggered y to keep Docker/Render clear
      git: { pos: [0.0, 1.54, 0.0], labelDy: -22 },
      github: { pos: [-1.62, 0.16, 0.82], labelDy: -22 },
      vercel: { pos: [1.62, -0.04, -0.82], labelDy: -22 },
      docker: { pos: [-0.88, -1.04, -1.04], labelDy: 24 },
      render: { pos: [0.88, -0.88, 1.04], labelDy: 24 },
    },
    edges: [
      ['git', 'github'],
      ['git', 'vercel'],
      ['git', 'docker'],
      ['git', 'render'],
      ['github', 'render'],
      ['render', 'vercel'],
      ['vercel', 'docker'],
      ['docker', 'github'],
    ],
  },
]

// Shared GPU depth-attenuated wireframe & orbital ring shader:
// Front edges render crisp (1.0x), rear edges attenuate softly (0.28x)
const depthEdgeVertexShader = /* glsl */ `
  uniform vec3 uClusterCenterView;
  uniform float uDepthRadius;
  varying float vDepthT;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float relZ = mvPos.z - uClusterCenterView.z;
    vDepthT = clamp((relZ / max(uDepthRadius, 0.001)) * 0.5 + 0.5, 0.0, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`

const depthEdgeFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vDepthT;

  void main() {
    float depthFade = mix(0.28, 1.08, vDepthT);
    float alpha = clamp(uOpacity * depthFade, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    vec3 col = uColor * mix(0.65, 1.18, vDepthT);
    gl_FragColor = vec4(col, alpha);
  }
`

// Parametric GPU Quadratic Bezier tube shader — tracks continuously rotating 3D stars dead-center
// with zero CPU geometry rebuilds or per-frame allocations!
const beamVertexShader = /* glsl */ `
  attribute float aT;
  attribute float aAngle;

  uniform vec3 uP0;
  uniform vec3 uP1;
  uniform vec3 uP2;
  uniform float uRadius;

  varying float vAlong;

  vec3 safeNorm(vec3 v, vec3 fallback) {
    float l = length(v);
    return l > 0.0001 ? v / l : fallback;
  }

  void main() {
    vAlong = aT;
    float omt = 1.0 - aT;
    vec3 pos = omt * omt * uP0 + 2.0 * omt * aT * uP1 + aT * aT * uP2;
    vec3 tangent = safeNorm(2.0 * omt * (uP1 - uP0) + 2.0 * aT * (uP2 - uP1), vec3(1.0, 0.0, 0.0));
    vec3 refUp = abs(tangent.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
    vec3 normal = safeNorm(cross(tangent, refUp), vec3(0.0, 1.0, 0.0));
    vec3 binormal = safeNorm(cross(tangent, normal), vec3(0.0, 0.0, 1.0));
    vec3 offset = (normal * cos(aAngle) + binormal * sin(aAngle)) * uRadius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos + offset, 1.0);
  }
`

// Delicate, razor-thin astronomical starlight filament shader (single-star hover / lock ONLY)
const beamFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uActive;
  uniform float uSeed;
  uniform float uGlobalFade;
  uniform float uPulseDir;
  uniform vec3 uSourceColor;
  uniform vec3 uColor;

  varying float vAlong;

  void main() {
    float weight = uActive * uGlobalFade;
    if (weight <= 0.004) discard;

    float along = clamp(vAlong, 0.0, 1.0);
    float edgeFade = smoothstep(0.0, 0.09, along) * smoothstep(1.0, 0.91, along);

    // Gradient fading from warm starlight white-gold at source toward target's muted astronomical tint
    float gradT = uPulseDir >= 0.0 ? along : (1.0 - along);
    vec3 threadCol = mix(uSourceColor, uColor, smoothstep(0.0, 0.95, gradT));

    // Single subtle, bright pinpoint pulse gliding smoothly outward from the hovered star
    float phase = fract(uTime * 0.44 + uSeed);
    float travel = uPulseDir >= 0.0 ? phase : (1.0 - phase);
    float dPulse = abs(along - travel);
    dPulse = min(dPulse, 1.0 - dPulse);
    float pulse = exp(-dPulse * dPulse * 145.0);
    float tailDist = (travel - along) * uPulseDir;
    float tail = tailDist > 0.0 ? exp(-tailDist * tailDist * 46.0) * 0.28 : 0.0;

    float alpha = clamp((0.52 + pulse * 0.44 + tail) * edgeFade * weight, 0.0, 0.68);
    if (alpha <= 0.004) discard;

    vec3 col = threadCol * 0.95 + mix(threadCol, vec3(1.0, 0.98, 0.94), 0.72) * (pulse * 1.15 + tail * 0.55);
    gl_FragColor = vec4(col, alpha);
  }
`

// Shared unit parametric tube geometry evaluated along a Bezier curve in vertex shader
function createUnitBeamGeometry(axialSegs = 32, radialSegs = 6) {
  const ringVerts = radialSegs + 1
  const aT = []
  const aAngle = []
  const positions = []
  const indices = []

  for (let i = 0; i <= axialSegs; i++) {
    const t = i / axialSegs
    for (let j = 0; j < ringVerts; j++) {
      const ang = (j / radialSegs) * Math.PI * 2
      aT.push(t)
      aAngle.push(ang)
      positions.push(t, Math.cos(ang), Math.sin(ang))
    }
  }

  for (let i = 0; i < axialSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringVerts + j
      const b = a + 1
      const c = (i + 1) * ringVerts + j
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1))
  geo.setAttribute('aAngle', new THREE.Float32BufferAttribute(aAngle, 1))
  geo.setIndex(indices)
  // Large bounding sphere prevents premature frustum culling of vertex-displaced beams
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 30)
  return geo
}

function createStarGlowTexture() {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)')
  g.addColorStop(0.18, 'rgba(255,255,255,0.72)')
  g.addColorStop(0.42, 'rgba(240,246,255,0.24)')
  g.addColorStop(0.72, 'rgba(220,234,255,0.06)')
  g.addColorStop(1.0, 'rgba(220,234,255,0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

// Distant diagonal Milky Way / deep-space nebula wash (domain-warped FBM, sine-free PCG-style hash)
const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uGlobalFade;
  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (uGlobalFade <= 0.004) discard;
    vec2 centered = vUv * 2.0 - 1.0;
    vec2 p = centered * vec2(1.65, 1.05);

    // Ultra-slow cosmic cloud drift
    float t = uTime * 0.012;
    vec2 drift = vec2(t, -t * 0.45);

    // Domain-warped FBM for organic wispy galactic dust structure
    vec2 q = vec2(
      fbm(p * 1.45 + drift),
      fbm(p * 1.45 + vec2(5.2, 1.3) - drift * 0.6)
    );
    float cloud = fbm(p * 1.65 + 1.65 * q + drift * 0.5);
    float wisp = fbm(p * 3.1 - 1.2 * q + vec2(2.4, -3.1));

    // Soft diagonal Milky Way band sweeping lower-left -> upper-right
    float diag = dot(centered, vec2(0.56, -0.83)) + (q.x - 0.5) * 0.42;
    float band = exp(-diag * diag * 3.4);

    // Secondary soft cross-pocket behind upper-center & lower-right
    float pocket = smoothstep(0.28, 0.82, cloud) * (0.32 + 0.68 * band);

    // Ultra-soft radial edge falloff so quad boundaries are 100% invisible
    float edgeMask = smoothstep(1.02, 0.18, length(centered * vec2(0.95, 1.02)));

    vec3 navy = vec3(0.055, 0.125, 0.285);   // deep moody space navy (#071026 lifted for blend)
    vec3 indigo = vec3(0.115, 0.075, 0.265); // dark cosmic indigo (#120C29 lifted for blend)
    vec3 warmDust = vec3(0.185, 0.115, 0.088); // faint warm dust hint (#1D1310 lifted for blend)

    vec3 col = mix(navy, indigo, smoothstep(0.30, 0.78, wisp));
    float warmMask = smoothstep(0.52, 0.88, cloud) * exp(-dot(centered - vec2(-0.18, -0.32), centered - vec2(-0.18, -0.32)) * 2.4);
    col = mix(col, warmDust, warmMask * 0.62);

    float density = clamp(pocket * edgeMask, 0.0, 1.0);
    float alpha = density * 0.27 * uGlobalFade;
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// Near-field out-of-focus bokeh dust motes drifting across midground & foreground Z
const dustVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aSeed;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uPixelRatio;

  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vColor = aColor;
    vec3 pos = position;
    float t = uTime * 0.16 + aSeed * 6.28318;
    pos.x += sin(t * 0.75 + aSeed * 3.1) * 0.32;
    pos.y += cos(t * 0.58 + aSeed * 2.7) * 0.26;
    pos.z += sin(t * 0.42 + aSeed * 5.0) * 0.22;

    float twinkle = 0.78 + 0.22 * sin(uTime * 0.85 + aSeed * 12.56);
    vAlpha = aAlpha * twinkle;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(-mvPos.z, 1.5);
    gl_PointSize = clamp(aSize * uPixelRatio * (22.0 / dist), 1.5, 16.0);
    gl_Position = projectionMatrix * mvPos;
  }
`

const dustFragmentShader = /* glsl */ `
  uniform float uGlobalFade;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float soft = smoothstep(1.0, 0.0, d);
    soft = soft * soft;
    float alpha = soft * vAlpha * uGlobalFade;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`

function mulberry32(seed) {
  let s = seed >>> 0
  return () => {
    s += 0x6d2b79f5
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function createNebulaMistTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0.0, 'rgba(255,255,255,0.85)')
  g.addColorStop(0.28, 'rgba(240,245,255,0.46)')
  g.addColorStop(0.62, 'rgba(210,224,255,0.12)')
  g.addColorStop(1.0, 'rgba(200,218,255,0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createParallaxDustGeometry(count) {
  const rand = mulberry32(15032026)
  const positions = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)
  const seeds = new Float32Array(count)
  const colors = new Float32Array(count * 3)
  const palette = [
    new THREE.Color('#E8F4FF'),
    new THREE.Color('#9ED4FF'),
    new THREE.Color('#B5AEFF'),
    new THREE.Color('#FFD9A6'),
  ]

  for (let i = 0; i < count; i++) {
    positions[i * 3 + 0] = (rand() - 0.5) * 30.0
    positions[i * 3 + 1] = (rand() - 0.5) * 18.0
    positions[i * 3 + 2] = -3.8 + rand() * 10.2 // midground & foreground depth spread
    sizes[i] = 2.8 + rand() * 5.6
    alphas[i] = 0.25 + rand() * 0.20
    seeds[i] = rand()
    const col = palette[Math.floor(rand() * palette.length)]
    colors[i * 3 + 0] = col.r
    colors[i * 3 + 1] = col.g
    colors[i * 3 + 2] = col.b
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geo.computeBoundingSphere()
  return geo
}

function pushRingVerts(verts, rx, rz, y, segs, tiltX = 0, tiltZ = 0) {
  const cx = Math.cos(tiltX)
  const sx = Math.sin(tiltX)
  const cz = Math.cos(tiltZ)
  const sz = Math.sin(tiltZ)
  const rot = (x0, y0, z0) => {
    const y1 = y0 * cx - z0 * sx
    const z1 = y0 * sx + z0 * cx
    return [x0 * cz - y1 * sz, x0 * sz + y1 * cz, z1]
  }
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const p0 = rot(Math.cos(a0) * rx, y, Math.sin(a0) * rz)
    const p1 = rot(Math.cos(a1) * rx, y, Math.sin(a1) * rz)
    verts.push(...p0, ...p1)
  }
}

function buildLocalWireframeGeometry(cluster) {
  const verts = []
  cluster.edges.forEach(([aId, bId]) => {
    const a = cluster.nodes[aId]?.pos
    const b = cluster.nodes[bId]?.pos
    if (a && b) verts.push(a[0], a[1], a[2], b[0], b[1], b[2])
  })

  if (cluster.shape === 'geodesic') {
    // Delicate geodesic equatorial band wrapping the widened bipyramid core
    pushRingVerts(verts, 1.76, 1.32, 0.0, 36, 0.14, -0.08)
  } else if (cluster.shape === 'prism') {
    // 3D triangular prism rear frame + connecting struts
    const back = [
      [0.0, 1.08, -0.78],
      [-1.30, -0.62, -0.68],
      [1.26, -0.46, 0.88],
    ]
    const fronts = [
      cluster.nodes.react.pos,
      cluster.nodes.tailwind.pos,
      cluster.nodes.flutter.pos,
    ]
    for (let i = 0; i < 3; i++) {
      const n = (i + 1) % 3
      verts.push(...back[i], ...back[n], ...fronts[i], ...back[i])
    }
    // Delicate double-ring orbital prism hoops
    pushRingVerts(verts, 1.55, 1.55, 0.0, 40, 1.02, 0.34)
    pushRingVerts(verts, 1.24, 1.24, 0.0, 36, -0.78, 0.56)
  } else if (cluster.shape === 'octa-neural') {
    // Full 3D neural octahedron lattice (top/bottom + 4 mid nodes)
    const apexUp = [0.0, 1.18, -0.48]
    const apexDn = [0.0, -1.16, 0.56]
    const midA = [-1.18, 0.12, -0.72]
    const midB = [1.18, 0.12, 0.72]
    const core = [0.0, 0.0, 0.0]
    Object.values(cluster.nodes).forEach((nd) => {
      verts.push(...nd.pos, ...apexUp, ...nd.pos, ...apexDn, ...nd.pos, ...core)
    })
    verts.push(...apexUp, ...midA, ...apexUp, ...midB, ...apexDn, ...midA, ...apexDn, ...midB, ...midA, ...midB)
  } else if (cluster.shape === 'vault') {
    // 3 multi-tier widened cylindrical data-vault rings + 6 vertical ribs + 2 tilted containment bands
    const ys = [0.94, 0.0, -0.94]
    const rx = 1.72
    const rz = 1.14
    ys.forEach((y) => pushRingVerts(verts, rx, rz, y, 36))
    pushRingVerts(verts, 1.84, 1.30, 0.0, 36, 0.28, -0.18)
    pushRingVerts(verts, 1.80, 1.26, 0.0, 36, -0.26, 0.20)
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2
      verts.push(Math.cos(a) * rx, ys[0], Math.sin(a) * rz, Math.cos(a) * rx, ys[2], Math.sin(a) * rz)
    }
  } else if (cluster.shape === 'octa-relay') {
    // Delicate widened equatorial relay ring around the 3D octahedron diamond
    pushRingVerts(verts, 1.82, 1.82, 0.0, 44, 0.22, -0.14)
    pushRingVerts(verts, 1.36, 1.36, 0.0, 32, 1.24, 0.42)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.computeBoundingSphere()
  return geo
}

export default function SkillsOrrery3D() {
  const size = useThree((state) => state.size)
  const dpr = useThree((state) => state.viewport.dpr)
  const isMobile = size.width < 768

  const activeSection = usePortfolioStore((state) => state.activeSection)
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const hovered = useOrreryStore((state) => state.hovered)
  const locked = useOrreryStore((state) => state.locked)
  const setHovered = useOrreryStore((state) => state.setHovered)
  const clearHoverFor = useOrreryStore((state) => state.clearHoverFor)
  const toggleLocked = useOrreryStore((state) => state.toggleLocked)

  const rootRef = useRef(null)
  const stageRef = useRef(null)
  const nebulaRef = useRef(null)
  const nebulaMatRef = useRef(null)
  const dustRef = useRef(null)
  const dustMatRef = useRef(null)
  const mistSpriteRefs = useRef({})
  const clusterRefs = useRef({})
  const localLineMatRefs = useRef({})
  const ringMatRefs = useRef([])
  const carrierRefs = useRef([])
  const starGroupRefs = useRef({})
  const starMeshRefs = useRef({})
  const glowSpriteRefs = useRef({})
  const labelDomRefs = useRef({})
  const beamMeshRefs = useRef([])
  const beamMatRefs = useRef([])
  const beamWeightRef = useRef([])
  const clusterAngleRef = useRef({})
  const clusterSpeedRef = useRef({})
  const clusterQuatRef = useRef(null)
  const clusterCenterViewRef = useRef(null)
  if (clusterQuatRef.current === null) {
    clusterQuatRef.current = Object.fromEntries(
      CLUSTERS.map((cl) => [cl.id, new THREE.Quaternion()]),
    )
  }
  if (clusterCenterViewRef.current === null) {
    clusterCenterViewRef.current = Object.fromEntries(
      CLUSTERS.map((cl) => [cl.id, new THREE.Vector3()]),
    )
  }
  const parallaxRef = useRef({ x: 0, y: 0, rx: 0, ry: 0 })
  const globalFadeRef = useRef(0)

  const skillsStop = STOP_BY_ID.skills
  const orrery = portfolioData.skillsOrrery
  const activeSelection = locked || hovered
  const isSkillsActive = !isMobile && activeSection === 'skills' && selectedPlanet === null

  const baseQuat = useMemo(() => {
    LOOK_MAT.lookAt(skillsStop.cameraPos, skillsStop.sectionPos, UP_VEC)
    return new THREE.Quaternion().setFromRotationMatrix(LOOK_MAT)
  }, [skillsStop])

  const sceneData = useMemo(() => {
    const glowTex = createStarGlowTexture()
    const mistTex = createNebulaMistTexture()
    const beamGeo = createUnitBeamGeometry(32, 6)
    const dustGeo = createParallaxDustGeometry(isMobile ? 40 : 100)
    const nebulaUniforms = {
      uTime: { value: 0 },
      uGlobalFade: { value: 0 },
    }
    const dustUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(dpr || 1, 1.5) },
      uGlobalFade: { value: 0 },
    }

    const metaById = new Map()
    orrery.languages.forEach((l) => metaById.set(l.id, { ...l, kind: 'lang', clusterId: 'languages' }))
    orrery.sectors.forEach((sec) => {
      sec.nodes.forEach((n) => metaById.set(n.id, { ...n, kind: 'skill', clusterId: sec.id }))
    })
    orrery.deployment.nodes.forEach((d) => metaById.set(d.id, { ...d, kind: 'deploy', clusterId: 'deploy' }))

    const nodeMetaMap = new Map()
    const clusterDefs = CLUSTERS.map((cl, clIdx) => {
      const wireGeo = buildLocalWireframeGeometry(cl)
      const initQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(cl.initEuler[0], cl.initEuler[1], cl.initEuler[2]),
      )
      const centerViewUniform = { value: new THREE.Vector3() }
      // Blend wireframe 40% toward pure white so edges catch delicate silver starlight
      const wireCol = new THREE.Color(cl.accent).lerp(WHITE_COL, 0.40)
      const wireUniforms = {
        uClusterCenterView: centerViewUniform,
        uDepthRadius: { value: cl.depthRadius * cl.scale },
        uColor: { value: wireCol },
        uOpacity: { value: 0.26 },
      }
      const ringUniforms =
        cl.shape === 'gyro'
          ? [
              {
                uClusterCenterView: centerViewUniform,
                uDepthRadius: { value: cl.depthRadius * cl.scale },
                uColor: { value: wireCol.clone() },
                uOpacity: { value: 0.28 },
              },
              {
                uClusterCenterView: centerViewUniform,
                uDepthRadius: { value: cl.depthRadius * cl.scale },
                uColor: { value: wireCol.clone() },
                uOpacity: { value: 0.28 },
              },
            ]
          : null
      const nodes = Object.entries(cl.nodes).map(([id, cfg]) => {
        const meta = metaById.get(id)
        const localPos = new THREE.Vector3(cfg.pos[0], cfg.pos[1], cfg.pos[2])
        const rec = {
          id,
          name: meta?.name ?? id,
          kind: meta?.kind ?? 'skill',
          clusterId: cl.id,
          accent: cl.accent,
          localPos,
          labelDy: cfg.labelDy ?? 19,
        }
        nodeMetaMap.set(id, { cluster: cl, localPos })
        return rec
      })
      return {
        ...cl,
        phase: cl.phase ?? clIdx * 1.05,
        initQuat,
        centerViewUniform,
        wireUniforms,
        ringUniforms,
        wireGeo,
        nodes,
      }
    })

    // Demand-driven razor-thin starlight filaments (single-star hover / lock ONLY; zero on filter pills)
    const beams = []
    orrery.connections.languageToSkills.forEach((conn, idx) => {
      const toMeta = metaById.get(conn.to)
      const targetCluster = toMeta ? CLUSTERS.find((c) => c.id === toMeta.clusterId) : null
      if (!targetCluster || !nodeMetaMap.has(conn.from) || !nodeMetaMap.has(conn.to)) return
      beams.push({
        key: `${conn.from}->${conn.to}`,
        fromId: conn.from,
        toId: conn.to,
        sectorId: toMeta.clusterId,
        isDeployArc: false,
        radius: 0.0125,
        color: new THREE.Color(targetCluster.accent),
        seed: (idx * 0.19) % 1.0,
      })
    })

    orrery.connections.deploymentToSectors.forEach((rel, idx) => {
      const secCluster = CLUSTERS.find((c) => c.id === rel.sectorId)
      if (!secCluster || !nodeMetaMap.has(rel.nodeId)) return
      beams.push({
        key: `dep:${rel.nodeId}->${rel.sectorId}`,
        fromId: rel.nodeId,
        toId: null,
        sectorId: rel.sectorId,
        isDeployArc: true,
        radius: 0.011,
        color: new THREE.Color('#7B93FF'),
        seed: ((idx + 3) * 0.17) % 1.0,
      })
    })

    const beamUniforms = beams.map((b) => ({
      uP0: { value: new THREE.Vector3() },
      uP1: { value: new THREE.Vector3() },
      uP2: { value: new THREE.Vector3() },
      uRadius: { value: b.radius },
      uTime: { value: 0 },
      uActive: { value: 0 },
      uSeed: { value: b.seed },
      uGlobalFade: { value: 0 },
      uPulseDir: { value: 1.0 },
      uSourceColor: { value: new THREE.Color('#FFF6E4') },
      uColor: { value: b.color },
    }))

    return {
      glowTex,
      mistTex,
      beamGeo,
      dustGeo,
      nebulaUniforms,
      dustUniforms,
      clusterDefs,
      beams,
      beamUniforms,
      metaById,
      nodeMetaMap,
    }
  }, [orrery, isMobile, dpr])

  const {
    activeIds,
    activeClusters,
    activeBeamKeys,
    activeBeamDirs,
    hasFocus,
  } = useMemo(() => {
    const ids = new Set()
    const clusters = new Set()
    const beamKeys = new Set()
    const beamDirs = new Map()

    if (activeSelection) {
      const selMeta = sceneData.metaById.get(activeSelection.id)
      if (selMeta) {
        ids.add(activeSelection.id)
        clusters.add(selMeta.clusterId)

        if (activeSelection.kind === 'lang') {
          sceneData.beams.forEach((b) => {
            if (!b.isDeployArc && b.fromId === activeSelection.id) {
              ids.add(b.toId)
              clusters.add(b.sectorId)
              beamKeys.add(b.key)
              beamDirs.set(b.key, 1.0)
            }
          })
        } else if (activeSelection.kind === 'skill') {
          sceneData.beams.forEach((b) => {
            if (!b.isDeployArc && b.toId === activeSelection.id) {
              ids.add(b.fromId)
              clusters.add('languages')
              beamKeys.add(b.key)
              beamDirs.set(b.key, -1.0)
            }
          })
        } else if (activeSelection.kind === 'deploy') {
          sceneData.beams.forEach((b) => {
            if (b.isDeployArc && b.fromId === activeSelection.id) {
              clusters.add(b.sectorId)
              beamKeys.add(b.key)
              beamDirs.set(b.key, 1.0)
            }
          })
          sceneData.clusterDefs.forEach((cl) => {
            if (cl.id !== 'deploy' && clusters.has(cl.id)) {
              cl.nodes.forEach((n) => ids.add(n.id))
            }
          })
        }
      }
    }

    return {
      activeIds: ids,
      activeClusters: clusters,
      activeBeamKeys: beamKeys,
      activeBeamDirs: beamDirs,
      hasFocus: Boolean(activeSelection),
    }
  }, [activeSelection, sceneData])

  // Dispose custom GPU resources cleanly on unmount
  useEffect(() => {
    const lMats = Object.values(localLineMatRefs.current)
    const rMats = ringMatRefs.current.slice()
    const bMats = beamMatRefs.current.slice()
    const nebMat = nebulaMatRef.current
    const dstMat = dustMatRef.current
    return () => {
      sceneData.glowTex.dispose()
      sceneData.mistTex.dispose()
      sceneData.beamGeo.dispose()
      sceneData.dustGeo.dispose()
      sceneData.clusterDefs.forEach((cl) => cl.wireGeo.dispose())
      lMats.forEach((m) => m?.dispose())
      rMats.forEach((m) => m?.dispose())
      bMats.forEach((m) => m?.dispose())
      nebMat?.dispose()
      dstMat?.dispose()
    }
  }, [sceneData])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const act = usePortfolioStore.getState().act
    const dist = Math.abs(scrollProgressRef.current - 0.2)
    const show = !isMobile && act === 5 && dist <= 0.14

    if (rootRef.current) {
      rootRef.current.visible = show
    }
    if (!show) {
      globalFadeRef.current = 0
      return
    }

    const targetFade = dist <= 0.055 ? 1 : Math.max(0, 1 - (dist - 0.055) / 0.075)
    globalFadeRef.current = THREE.MathUtils.damp(globalFadeRef.current, targetFade, 6.5, dt)
    const gFade = globalFadeRef.current
    const elapsed = state.clock.elapsedTime

    // Stronger mouse-driven 3D stage parallax (±0.45 X, ±0.28 Y, ±0.08 rad yaw/pitch)
    const px = state.pointer.x
    const py = state.pointer.y
    const pRef = parallaxRef.current
    pRef.x = THREE.MathUtils.damp(pRef.x, px * 0.45, 3.6, dt)
    pRef.y = THREE.MathUtils.damp(pRef.y, py * 0.28, 3.6, dt)
    pRef.rx = THREE.MathUtils.damp(pRef.rx, -py * 0.075, 3.6, dt)
    pRef.ry = THREE.MathUtils.damp(pRef.ry, px * 0.08, 3.6, dt)

    if (stageRef.current) {
      stageRef.current.position.set(pRef.x, pRef.y, 0)
      stageRef.current.rotation.set(pRef.rx, pRef.ry, 0)
      TMP_STAGE_QUAT.copy(stageRef.current.quaternion)
    } else {
      TMP_STAGE_QUAT.identity()
    }

    // Distant nebula wash drifts gently at 0.35x parallax
    if (nebulaRef.current) {
      nebulaRef.current.position.set(-pRef.x * 0.35, -pRef.y * 0.35, -14.0)
    }
    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = elapsed
      nebulaMatRef.current.uniforms.uGlobalFade.value = gFade
    }

    // Near-field bokeh space dust shifts at ~1.8x stronger cursor parallax
    if (dustRef.current) {
      dustRef.current.position.set(pRef.x * 1.8, pRef.y * 1.8, 0)
      dustRef.current.rotation.set(pRef.rx * 0.55, pRef.ry * 0.55, 0)
    }
    if (dustMatRef.current) {
      dustMatRef.current.uniforms.uTime.value = elapsed
      dustMatRef.current.uniforms.uGlobalFade.value = gFade
    }

    const hoveredClusterId = activeSelection ? sceneData.metaById.get(activeSelection.id)?.clusterId : null
    const cameraMat = state.camera.matrixWorldInverse

    // Update each sculpted 3D constellation
    for (let i = 0; i < sceneData.clusterDefs.length; i++) {
      const cl = sceneData.clusterDefs[i]
      const grp = clusterRefs.current[cl.id]
      if (!grp) continue

      // Continuous slow 3D rotation around tilted axis; damp speed smoothly to 0.02 when hovered/locked
      const isSlowed = hoveredClusterId === cl.id
      const targetSpeed = isSlowed ? 0.02 : cl.rotSpeed
      const curSpeed = THREE.MathUtils.damp(clusterSpeedRef.current[cl.id] ?? cl.rotSpeed, targetSpeed, 5.0, dt)
      clusterSpeedRef.current[cl.id] = curSpeed

      const angle = (clusterAngleRef.current[cl.id] ?? 0) + curSpeed * dt
      clusterAngleRef.current[cl.id] = angle

      const q = clusterQuatRef.current[cl.id]
      TMP_QUAT.setFromAxisAngle(cl.rotAxis, angle)
      q.copy(TMP_QUAT).multiply(cl.initQuat)
      grp.quaternion.copy(q)

      // Subtle slow vertical float around staggered anchor
      const dy = Math.sin(elapsed * 0.48 + cl.phase) * 0.09
      grp.position.set(cl.anchor.x, cl.anchor.y + dy, cl.anchor.z)

      // Compute cluster center in camera view-space for GLSL wireframe/ring depth attenuation
      const cView = clusterCenterViewRef.current[cl.id]
      grp.getWorldPosition(cView)
      cView.applyMatrix4(cameraMat)

      const lineMat = localLineMatRefs.current[cl.id]
      const isClPrimary = activeClusters.has(cl.id)
      const mistSprite = mistSpriteRefs.current[cl.id]
      if (mistSprite && mistSprite.material) {
        const targetMistOp = (hasFocus ? (isClPrimary ? 0.15 : 0.03) : 0.125) * gFade
        mistSprite.material.opacity = THREE.MathUtils.damp(mistSprite.material.opacity, targetMistOp, 6.0, dt)
      }
      const lineBaseOp = hasFocus ? (isClPrimary ? 0.36 : 0.055) : 0.26
      const lineTargetOp = lineBaseOp * gFade
      if (lineMat) {
        lineMat.uniforms.uClusterCenterView.value.copy(cView)
        lineMat.uniforms.uOpacity.value = THREE.MathUtils.damp(lineMat.uniforms.uOpacity.value, lineTargetOp, 8.0, dt)
      }

      // Update BACKEND gyroscope ring materials & orbital carrier micro-nodes
      if (cl.id === 'backend') {
        const ringBaseOp = hasFocus ? (isClPrimary ? 0.38 : 0.055) : 0.28
        const ringTargetOp = ringBaseOp * gFade
        for (let r = 0; r < ringMatRefs.current.length; r++) {
          const rm = ringMatRefs.current[r]
          if (!rm) continue
          rm.uniforms.uClusterCenterView.value.copy(cView)
          rm.uniforms.uOpacity.value = THREE.MathUtils.damp(rm.uniforms.uOpacity.value, ringTargetOp, 8.0, dt)
        }
        const c0 = carrierRefs.current[0]
        const c1 = carrierRefs.current[1]
        if (c0) {
          const t0 = elapsed * 0.72
          c0.position.set(Math.cos(t0) * 1.56, Math.sin(t0) * 1.56, 0)
        }
        if (c1) {
          const t1 = -elapsed * 0.58 + 1.8
          c1.position.set(Math.cos(t1) * 1.24, Math.sin(t1) * 1.24, 0)
        }
      }

      // Live 3D depth fading per star (front bright/larger, back softly dimmed/smaller)
      const invDepth = 1 / Math.max(cl.depthRadius * cl.scale, 0.001)
      for (let j = 0; j < cl.nodes.length; j++) {
        const nd = cl.nodes[j]
        const mesh = starMeshRefs.current[nd.id]
        const sprite = glowSpriteRefs.current[nd.id]
        const labelEl = labelDomRefs.current[nd.id]

        // Transform local star offset by live cluster rotation + scale + stage parallax rotation
        TMP_WORLD_POS.copy(nd.localPos).multiplyScalar(cl.scale).applyQuaternion(q).applyQuaternion(TMP_STAGE_QUAT)
        const depthT = THREE.MathUtils.clamp(TMP_WORLD_POS.z * invDepth * 0.5 + 0.5, 0, 1) // 0=back, 1=front

        const isSelected = activeSelection?.id === nd.id
        const isLit = !hasFocus || activeIds.has(nd.id)

        const depthScale = THREE.MathUtils.lerp(0.82, 1.08, depthT)
        if (mesh) {
          const targetScale = isSelected ? 1.40 : isLit ? depthScale : 0.68
          const s = THREE.MathUtils.damp(mesh.scale.x, targetScale, 9.0, dt)
          mesh.scale.setScalar(s)
        }

        if (sprite && sprite.material) {
          const depthHalo = THREE.MathUtils.lerp(0.28, 0.74, depthT)
          const op = (isSelected ? 0.88 : isLit ? depthHalo : 0.11) * gFade
          sprite.material.opacity = THREE.MathUtils.damp(sprite.material.opacity, op, 8.0, dt)
        }

        // Decouple label readability from heavy 3D depth dimming (0.76–1.0 at rest)
        if (labelEl) {
          const depthLabel = THREE.MathUtils.lerp(0.76, 1.0, depthT)
          const targetLabelOp = isSelected ? 1.0 : isLit ? depthLabel : 0.18
          labelEl.style.opacity = targetLabelOp.toFixed(2)
        }
      }
    }

    // Demand-driven live GPU Bezier beams locked dead-center to continuously rotating stars
    for (let i = 0; i < sceneData.beams.length; i++) {
      const b = sceneData.beams[i]
      const mat = beamMatRefs.current[i]
      const mesh = beamMeshRefs.current[i]
      if (!mat || !mesh) continue

      // Razor-thin filaments ONLY when a specific star is hovered or click-locked!
      const targetAct = activeSelection && activeBeamKeys.has(b.key) ? 1.0 : 0.0
      const nextAct = THREE.MathUtils.damp(beamWeightRef.current[i] ?? 0, targetAct, 10.0, dt)
      beamWeightRef.current[i] = nextAct
      mesh.visible = nextAct > 0.01 && gFade > 0.01
      if (!mesh.visible) continue
      mat.uniforms.uPulseDir.value = activeBeamDirs.get(b.key) ?? 1.0

      const fromRec = sceneData.nodeMetaMap.get(b.fromId)
      const fromGrp = fromRec ? clusterRefs.current[fromRec.cluster.id] : null
      if (!fromRec || !fromGrp) continue

      TMP_A.copy(fromRec.localPos)
        .multiplyScalar(fromRec.cluster.scale)
        .applyQuaternion(fromGrp.quaternion)
        .add(fromGrp.position)

      if (b.isDeployArc) {
        const secGrp = clusterRefs.current[b.sectorId]
        if (!secGrp) continue
        TMP_B.copy(secGrp.position)
      } else {
        const toRec = sceneData.nodeMetaMap.get(b.toId)
        const toGrp = toRec ? clusterRefs.current[toRec.cluster.id] : null
        if (!toRec || !toGrp) continue
        TMP_B.copy(toRec.localPos)
          .multiplyScalar(toRec.cluster.scale)
          .applyQuaternion(toGrp.quaternion)
          .add(toGrp.position)
      }

      TMP_MID.addVectors(TMP_A, TMP_B).multiplyScalar(0.5)
      TMP_MID.z += 1.45 + TMP_A.distanceTo(TMP_B) * 0.08
      if (b.fromId === 'js-ts' && b.toId === 'nodejs') {
        TMP_MID.y = -0.85
      } else if (b.fromId === 'js-ts' && b.toId === 'express') {
        TMP_MID.y = -2.10
      } else {
        TMP_MID.y += 0.45
      }

      mat.uniforms.uP0.value.copy(TMP_A)
      mat.uniforms.uP1.value.copy(TMP_MID)
      mat.uniforms.uP2.value.copy(TMP_B)
      mat.uniforms.uTime.value = elapsed
      mat.uniforms.uActive.value = nextAct
      mat.uniforms.uGlobalFade.value = gFade
    }
  })

  const makeHandlers = (kind, id) => ({
    onPointerOver: (e) => {
      e.stopPropagation()
      document.body.style.cursor = 'pointer'
      setHovered({ kind, id })
    },
    onPointerOut: (e) => {
      e.stopPropagation()
      document.body.style.cursor = ''
      clearHoverFor(id)
    },
    onClick: (e) => {
      e.stopPropagation()
      spaceAudio.playChime(528, 0.22)
      toggleLocked({ kind, id })
    },
  })

  return (
    <group
      ref={rootRef}
      name="skills-constellations-sculpted-3d"
      position={skillsStop.sectionPos}
      quaternion={baseQuat}
      visible={false}
    >
      <mesh
        ref={nebulaRef}
        position={[0, 0, -14.0]}
        renderOrder={-2}
      >
        <planeGeometry args={[56, 36]} />
        <shaderMaterial
          ref={nebulaMatRef}
          vertexShader={nebulaVertexShader}
          fragmentShader={nebulaFragmentShader}
          uniforms={sceneData.nebulaUniforms}
          transparent
          depthWrite={false}
        />
      </mesh>

      <points
        ref={dustRef}
        geometry={sceneData.dustGeo}
        renderOrder={3}
        frustumCulled={false}
      >
        <shaderMaterial
          ref={dustMatRef}
          vertexShader={dustVertexShader}
          fragmentShader={dustFragmentShader}
          uniforms={sceneData.dustUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      <group ref={stageRef}>
        {/* Demand-driven live GPU Bezier beams (strictly hidden at rest) */}
        {sceneData.beams.map((b, idx) => (
          <mesh
            key={b.key}
            ref={(el) => {
              beamMeshRefs.current[idx] = el
            }}
            geometry={sceneData.beamGeo}
            visible={false}
            frustumCulled={false}
            renderOrder={2}
          >
            <shaderMaterial
              ref={(el) => {
                beamMatRefs.current[idx] = el
              }}
              vertexShader={beamVertexShader}
              fragmentShader={beamFragmentShader}
              uniforms={sceneData.beamUniforms[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        ))}

        {/* 6 Sculpted Rotating 3D Constellations */}
        {sceneData.clusterDefs.map((cl) => {
          const isClPrimary = !hasFocus || activeClusters.has(cl.id)
          const hdrOffsetY = cl.headerY * cl.scale
          const mistScale = cl.scale * 4.55

          return (
            <group key={cl.id}>
              {/* Soft atmospheric nebula halo anchored behind each constellation */}
              <sprite
                ref={(el) => {
                  mistSpriteRefs.current[cl.id] = el
                }}
                position={[cl.anchor.x, cl.anchor.y, cl.anchor.z - 0.95]}
                scale={[mistScale, mistScale, 1]}
                renderOrder={-1}
              >
                <spriteMaterial
                  map={sceneData.mistTex}
                  color={cl.accent}
                  transparent
                  opacity={0.125}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </sprite>

              {/* Stationary upright header anchored cleanly above the cluster's bounding sphere */}
              {isSkillsActive && (
                <Html
                  position={[cl.anchor.x, cl.anchor.y + hdrOffsetY, cl.anchor.z]}
                  center
                  zIndexRange={[6, 0]}
                  style={{ pointerEvents: 'none' }}
                >
                  <div
                    className="whitespace-nowrap font-mono text-[12.5px] font-semibold uppercase tracking-[0.24em] transition-opacity duration-200"
                    style={{
                      color: cl.accent,
                      opacity: isClPrimary ? 0.92 : 0.18,
                      textShadow: '0 0 12px rgba(2,3,10,0.98), 0 1px 6px rgba(0,0,0,0.95)',
                    }}
                  >
                    {cl.label}
                  </div>
                </Html>
              )}

              {/* Rotating 3D Sculptural Volume */}
              <group
                ref={(el) => {
                  clusterRefs.current[cl.id] = el
                }}
                position={cl.anchor}
                scale={cl.scale}
              >
                {/* Depth-attenuated 3D wireframe lattice */}
                <lineSegments geometry={cl.wireGeo}>
                  <shaderMaterial
                    ref={(el) => {
                      localLineMatRefs.current[cl.id] = el
                    }}
                    vertexShader={depthEdgeVertexShader}
                    fragmentShader={depthEdgeFragmentShader}
                    uniforms={cl.wireUniforms}
                    transparent
                    depthWrite={false}
                    blending={THREE.AdditiveBlending}
                  />
                </lineSegments>

                {/* BACKEND: 3D intersecting gyroscope rings + orbital carrier micro-nodes */}
                {cl.shape === 'gyro' && (
                  <>
                    <group rotation={[1.08, 0.28, -0.34]}>
                      <mesh>
                        <torusGeometry args={[1.56, 0.013, 8, 64]} />
                        <shaderMaterial
                          ref={(el) => {
                            ringMatRefs.current[0] = el
                          }}
                          vertexShader={depthEdgeVertexShader}
                          fragmentShader={depthEdgeFragmentShader}
                          uniforms={cl.ringUniforms[0]}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                        />
                      </mesh>
                      <mesh
                        ref={(el) => {
                          carrierRefs.current[0] = el
                        }}
                      >
                        <sphereGeometry args={[0.048, 10, 10]} />
                        <meshBasicMaterial color={[1.15, 1.05, 1.8]} toneMapped={false} />
                      </mesh>
                    </group>

                    <group rotation={[0.42, -0.52, 0.62]}>
                      <mesh>
                        <torusGeometry args={[1.24, 0.011, 8, 56]} />
                        <shaderMaterial
                          ref={(el) => {
                            ringMatRefs.current[1] = el
                          }}
                          vertexShader={depthEdgeVertexShader}
                          fragmentShader={depthEdgeFragmentShader}
                          uniforms={cl.ringUniforms[1]}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                        />
                      </mesh>
                      <mesh
                        ref={(el) => {
                          carrierRefs.current[1] = el
                        }}
                      >
                        <sphereGeometry args={[0.040, 10, 10]} />
                        <meshBasicMaterial color={[1.15, 1.05, 1.8]} toneMapped={false} />
                      </mesh>
                    </group>
                  </>
                )}

                {/* Star Nodes */}
                {cl.nodes.map((nd) => {
                  const isSelected = activeSelection?.id === nd.id
                  const isLit = !hasFocus || activeIds.has(nd.id)
                  const isDim = hasFocus && !isLit
                  const c = new THREE.Color(nd.accent)
                  // White-hot astronomical star core tinted slightly by its family color
                  const coreR = (0.86 + c.r * 0.14) * 1.6
                  const coreG = (0.88 + c.g * 0.12) * 1.6
                  const coreB = (0.90 + c.b * 0.10) * 1.6
                  const radius = nd.kind === 'lang' ? 0.132 : nd.kind === 'deploy' ? 0.118 : 0.122
                  const handlers = makeHandlers(nd.kind, nd.id)

                  return (
                    <group
                      key={nd.id}
                      ref={(el) => {
                        starGroupRefs.current[nd.id] = el
                      }}
                      position={nd.localPos}
                    >
                      {/* Generous invisible hit sphere for effortless raycast picking */}
                      <mesh {...handlers}>
                        <sphereGeometry args={[0.44, 12, 12]} />
                        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                      </mesh>

                      {/* White-hot star core (HDR toneMapped={false}) */}
                      <mesh
                        ref={(el) => {
                          starMeshRefs.current[nd.id] = el
                        }}
                      >
                        {nd.kind === 'deploy' ? (
                          <octahedronGeometry args={[radius, 0]} />
                        ) : (
                          <sphereGeometry args={[radius, 18, 18]} />
                        )}
                        <meshBasicMaterial
                          color={
                            isDim
                              ? [c.r * 0.24, c.g * 0.24, c.b * 0.24]
                              : [coreR, coreG, coreB]
                          }
                          toneMapped={false}
                        />
                      </mesh>

                      {/* Feathered additive radial glow halo in the family's astronomical tint */}
                      <sprite
                        ref={(el) => {
                          glowSpriteRefs.current[nd.id] = el
                        }}
                        scale={[1.08, 1.08, 1]}
                      >
                        <spriteMaterial
                          map={sceneData.glowTex}
                          color={nd.accent}
                          transparent
                          opacity={isDim ? 0.11 : 0.56}
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                        />
                      </sprite>

                      {/* Selection reticle ring */}
                      {isSelected && (
                        <mesh>
                          <torusGeometry args={[0.30, 0.014, 8, 32]} />
                          <meshBasicMaterial color={[1.65, 1.65, 1.65]} toneMapped={false} />
                        </mesh>
                      )}

                      {/* Upright depth-faded label staying cleanly outside the star at every rotation angle */}
                      {isSkillsActive && (
                        <Html
                          position={[0, 0, 0]}
                          center
                          zIndexRange={[10, 0]}
                          style={{ pointerEvents: 'none' }}
                        >
                          <div
                            ref={(el) => {
                              labelDomRefs.current[nd.id] = el
                            }}
                            className="whitespace-nowrap rounded-full px-1.5 py-[1px] font-sans text-[13.5px] font-medium tracking-[0.01em]"
                            style={{
                              transform: `translateY(${nd.labelDy}px)`,
                              color: isSelected ? '#FFFFFF' : '#F1F5F9',
                              backgroundColor: 'rgba(2, 3, 10, 0.45)',
                              backdropFilter: 'blur(3px)',
                              opacity: isDim ? 0.18 : isSelected ? 1 : 0.92,
                              fontWeight: isSelected ? 600 : 500,
                              textShadow: '0 0 10px rgba(2,3,10,0.98), 0 1px 4px rgba(0,0,0,0.95)',
                            }}
                          >
                            {nd.name}
                          </div>
                        </Html>
                      )}
                    </group>
                  )
                })}
              </group>
            </group>
          )
        })}
      </group>
    </group>
  )
}
