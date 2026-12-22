import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  skillsFocusTargetRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { STOP_BY_ID } from '../../config/flightStops'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const AMBIENT_STARS_PER_CLUSTER = 52
const SCRATCH_CAM_OFF = new THREE.Vector3()
const SCRATCH_LOOK_OFF = new THREE.Vector3()

// Wide loose triangle facing Stop 1 camera (~1.65x larger cluster spread)
const CLUSTER_ANCHORS = [
  new THREE.Vector3(-6.2, -1.6, 0.55), // AI / ML & Languages (left)
  new THREE.Vector3(0.0, 1.15, -1.35), // Web & Backend (top center)
  new THREE.Vector3(6.2, -1.45, 0.6), // Databases & Mobile (right)
]

// Stacked vertical layout for narrow portrait viewports (390x844)
const MOBILE_CLUSTER_ANCHORS = [
  new THREE.Vector3(0.0, 2.75, 0.15),
  new THREE.Vector3(0.0, -0.55, -0.25),
  new THREE.Vector3(0.0, -3.95, 0.15),
]

// High-contrast category title styling per cluster id
const TITLE_STYLES = {
  aiml: {
    color: '#bae6fd',
    glow: '0 0 18px rgba(56, 189, 248, 0.55)',
    nebulaSecondary: '#1d4ed8',
  },
  web: {
    color: '#e9d5ff',
    glow: '0 0 18px rgba(167, 139, 250, 0.65)',
    nebulaSecondary: '#6d28d9',
  },
  'data-mobile': {
    color: '#fed7aa',
    glow: '0 0 18px rgba(255, 94, 26, 0.55)',
    nebulaSecondary: '#c2410c',
  },
}

// 1.65x scaled constellation star coordinates & edge topology
const CLUSTER_LAYOUTS = [
  {
    nodes: [
      [-2.1, 0.85, 0.38],
      [-0.15, 1.85, -0.42],
      [1.68, 0.22, 0.42],
      [-0.72, -1.35, -0.32],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [1, 3],
    ],
    labelY: 3.55,
  },
  {
    nodes: [
      [-2.18, 0.42, 0.35],
      [-0.42, 1.72, -0.45],
      [1.22, 0.88, 0.35],
      [2.12, -0.98, -0.3],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [0, 2],
    ],
    labelY: 3.1,
  },
  {
    nodes: [
      [-1.52, 1.42, 0.38],
      [0.88, 1.72, -0.42],
      [-0.72, -0.68, -0.35],
      [1.82, -1.02, 0.42],
    ],
    edges: [
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 3],
      [1, 3],
    ],
    labelY: 3.55,
  },
]

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pushSegment(arr, ax, ay, az, bx, by, bz) {
  arr.push(ax, ay, az, bx, by, bz)
}

// AI / ML background: subtle geometric neural-network node-and-layer lattice
function buildNeuralLatticeGeometry() {
  const verts = []
  const layers = [
    { x: -2.4, ys: [-1.15, 0.0, 1.15] },
    { x: -0.8, ys: [-1.55, -0.52, 0.52, 1.55] },
    { x: 0.8, ys: [-1.55, -0.52, 0.52, 1.55] },
    { x: 2.4, ys: [-0.85, 0.85] },
  ]

  for (let l = 0; l < layers.length - 1; l++) {
    const curr = layers[l]
    const next = layers[l + 1]
    for (let i = 0; i < curr.ys.length; i++) {
      for (let j = 0; j < next.ys.length; j++) {
        pushSegment(verts, curr.x, curr.ys[i], 0, next.x, next.ys[j], 0)
      }
    }
  }

  const r = 0.09
  layers.forEach((layer) => {
    layer.ys.forEach((y) => {
      pushSegment(verts, layer.x, y + r, 0, layer.x + r, y, 0)
      pushSegment(verts, layer.x + r, y, 0, layer.x, y - r, 0)
      pushSegment(verts, layer.x, y - r, 0, layer.x - r, y, 0)
      pushSegment(verts, layer.x - r, y, 0, layer.x, y + r, 0)
    })
  })

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.computeBoundingSphere()
  return geo
}

// Web & Backend background: faint tilted concentric orbital rings
function buildOrbitalRingsGeometry() {
  const verts = []
  const rings = [
    { radius: 1.45, tiltX: 1.08, tiltY: 0.25, tiltZ: -0.22, segs: 64 },
    { radius: 2.25, tiltX: 1.24, tiltY: -0.32, tiltZ: 0.34, segs: 72 },
    { radius: 3.05, tiltX: 1.15, tiltY: 0.14, tiltZ: -0.42, segs: 80 },
  ]

  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  const euler = new THREE.Euler()

  rings.forEach((ring) => {
    euler.set(ring.tiltX, ring.tiltY, ring.tiltZ)
    for (let i = 0; i < ring.segs; i++) {
      const a0 = (i / ring.segs) * Math.PI * 2
      const a1 = ((i + 1) / ring.segs) * Math.PI * 2
      p0.set(Math.cos(a0) * ring.radius, 0, Math.sin(a0) * ring.radius).applyEuler(euler)
      p1.set(Math.cos(a1) * ring.radius, 0, Math.sin(a1) * ring.radius).applyEuler(euler)
      pushSegment(verts, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z)
    }
  })

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.computeBoundingSphere()
  return geo
}

// Databases & Mobile background: minimal wireframe stacked-disc cylinder silhouette
function buildDatabaseCylinderGeometry() {
  const verts = []
  const rx = 1.65
  const ry = 0.42
  const discYs = [1.45, 0.5, -0.45, -1.4]
  const segs = 56

  discYs.forEach((cy) => {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const x0 = Math.cos(a0) * rx
      const y0 = cy + Math.sin(a0) * ry
      const z0 = Math.sin(a0) * 0.25
      const x1 = Math.cos(a1) * rx
      const y1 = cy + Math.sin(a1) * ry
      const z1 = Math.sin(a1) * 0.25
      pushSegment(verts, x0, y0, z0, x1, y1, z1)
    }
  })

  const topY = discYs[0]
  const botY = discYs[discYs.length - 1]
  const wallAngles = [0, Math.PI, -Math.PI * 0.5, -Math.PI * 0.25, -Math.PI * 0.75]
  wallAngles.forEach((ang) => {
    const wx = Math.cos(ang) * rx
    const wyOff = Math.sin(ang) * ry
    const wz = Math.sin(ang) * 0.25
    pushSegment(verts, wx, topY + wyOff, wz, wx, botY + wyOff, wz)
  })

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.computeBoundingSphere()
  return geo
}

function buildAmbientStarsGeometry(seed) {
  const rand = createSeededRandom(seed)
  const positions = new Float32Array(AMBIENT_STARS_PER_CLUSTER * 3)
  const sizes = new Float32Array(AMBIENT_STARS_PER_CLUSTER)
  const alphas = new Float32Array(AMBIENT_STARS_PER_CLUSTER)
  const phases = new Float32Array(AMBIENT_STARS_PER_CLUSTER)

  for (let i = 0; i < AMBIENT_STARS_PER_CLUSTER; i++) {
    const theta = rand() * Math.PI * 2
    const radius = 0.65 + Math.pow(rand(), 0.7) * 3.15
    positions[i * 3] = Math.cos(theta) * radius * 1.18
    positions[i * 3 + 1] = Math.sin(theta) * radius * 0.92
    positions[i * 3 + 2] = -0.3 - rand() * 1.25

    sizes[i] = 0.45 + rand() * 0.75
    alphas[i] = 0.22 + rand() * 0.36
    phases[i] = rand() * Math.PI * 2
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  geo.computeBoundingSphere()
  return geo
}

const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uHoverBoost;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.04 + vec2(13.7, -9.1);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = vUv - vec2(0.5);
    float r = length(p) * 2.0;
    if (r >= 0.99) discard;

    float edgeFade = 1.0 - smoothstep(0.16, 0.96, r);
    float radial = pow(max(0.0, edgeFade), 1.55);

    vec2 baseUv = p * 3.1 + vec2(uSeed * 5.3, -uSeed * 3.7);
    vec2 drift = vec2(uTime * 0.012, -uTime * 0.009);
    vec2 warp = vec2(
      fbm4(baseUv + drift),
      fbm4(baseUv + vec2(4.2, -2.8) - drift * 0.8)
    );

    float n1 = fbm4(baseUv * 1.15 + (warp - 0.5) * 1.1 + drift * 0.5);
    float n2 = fbm4(baseUv * 2.05 - warp * 0.65);
    float cloud = smoothstep(0.24, 0.84, mix(n1, n2, 0.42));

    float peakOpacity = mix(0.15, 0.21, uHoverBoost);
    float alpha = radial * cloud * peakOpacity * uOpacity;
    if (alpha <= 0.001) discard;

    vec3 col = mix(uColorB, uColorA, smoothstep(0.25, 0.8, n2));
    gl_FragColor = vec4(col * alpha, alpha);
  }
`

const ambientStarVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;

  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float twinkle = 0.78 + 0.22 * sin(uTime * 1.6 + aPhase);
    vAlpha = aAlpha * twinkle;

    float ptSize = (aSize * 46.0 * uPixelRatio) / depth;
    gl_PointSize = clamp(ptSize, 1.0, 3.6 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const ambientStarFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying float vAlpha;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    float falloff = exp(-d2 * 24.0);
    float alpha = falloff * vAlpha * uOpacity;
    if (alpha <= 0.004) discard;

    vec3 col = mix(vec3(0.88, 0.93, 1.0), uColor, 0.3);
    gl_FragColor = vec4(col * 0.85, clamp(alpha, 0.0, 1.0));
  }
`

const lineVertexShader = /* glsl */ `
  attribute float aEdgeT;
  attribute float aEdgeStart;
  attribute float aEdgeEnd;
  attribute vec2 aNodePair;

  varying float vEdgeT;
  varying float vEdgeStart;
  varying float vEdgeEnd;
  varying vec2 vNodePair;

  void main() {
    vEdgeT = aEdgeT;
    vEdgeStart = aEdgeStart;
    vEdgeEnd = aEdgeEnd;
    vNodePair = aNodePair;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const lineFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uDrawProgress;
  uniform float uOpacity;
  uniform float uHoverBoost;
  uniform float uHoveredNode;
  uniform float uTime;

  varying float vEdgeT;
  varying float vEdgeStart;
  varying float vEdgeEnd;
  varying vec2 vNodePair;

  void main() {
    if (uOpacity <= 0.004) discard;

    float span = max(0.001, vEdgeEnd - vEdgeStart);
    float drawn = clamp((uDrawProgress - vEdgeStart) / span, 0.0, 1.0);
    if (drawn <= 0.002 || vEdgeT > drawn) discard;

    float distFromTip = max(0.0, drawn - vEdgeT);
    float activeDraw = step(0.002, drawn) * (1.0 - smoothstep(0.96, 1.0, drawn));
    float tipGlow = exp(-distFromTip * distFromTip * 220.0) * activeDraw;

    float flow = 0.5 + 0.5 * sin((vEdgeT - uTime * 0.55) * 6.28318);
    float settled = smoothstep(0.92, 1.0, drawn);

    // Highlight edges directly connected to the hovered star; dim unrelated edges
    float hasNodeHover = step(0.0, uHoveredNode);
    float isConnected = step(abs(vNodePair.x - uHoveredNode), 0.1) + step(abs(vNodePair.y - uHoveredNode), 0.1);
    isConnected = clamp(isConnected, 0.0, 1.0);
    float edgeFocus = mix(1.0, mix(0.28, 1.35, isConnected), hasNodeHover * uHoverBoost);

    float baseIntensity = (mix(1.08, 2.05, uHoverBoost * isConnected) + flow * 0.28 * settled + tipGlow * 1.85) * edgeFocus;
    vec3 finalColor = mix(uColor, vec3(1.0), 0.28 * uHoverBoost * isConnected + 0.62 * tipGlow) * baseIntensity;
    float alpha = (0.62 + 0.36 * uHoverBoost * isConnected + 0.35 * tipGlow) * uOpacity * mix(1.0, mix(0.32, 1.0, isConnected), hasNodeHover * uHoverBoost);

    gl_FragColor = vec4(finalColor, clamp(alpha, 0.0, 1.0));
  }
`

const pulseVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uDrawProgress;

  attribute vec3 aEndPos;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aEdgeEnd;

  varying float vAlpha;

  void main() {
    float edgeReady = smoothstep(aEdgeEnd, min(1.0, aEdgeEnd + 0.07), uDrawProgress);
    float t = fract(uTime * aSpeed + aPhase);

    float arcFade = sin(t * 3.14159265);
    vAlpha = edgeReady * pow(max(0.0, arcFade), 0.65);

    vec3 worldLocal = mix(position, aEndPos, t);
    vec4 mvPosition = modelViewMatrix * vec4(worldLocal, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float ptSize = (180.0 * uPixelRatio) / depth;
    gl_PointSize = clamp(ptSize, 6.0, 18.0 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const pulseFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHoverBoost;

  varying float vAlpha;

  void main() {
    float alpha = vAlpha * uOpacity;
    if (alpha <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    float core = exp(-d2 * 44.0);
    float halo = exp(-d2 * 10.0) * 0.45;
    float shape = core + halo;
    if (shape <= 0.01) discard;

    vec3 col = mix(uColor, vec3(1.0), 0.65 + 0.25 * core);
    float hdrGain = mix(2.35, 3.25, uHoverBoost);
    gl_FragColor = vec4(col * hdrGain, clamp(shape * alpha, 0.0, 1.0));
  }
`

const haloVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`

const haloFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uTime;
  uniform float uPhase;
  uniform float uWeightGain;

  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.004) discard;

    float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
    float coreFalloff = pow(ndotv, 4.4);
    float pulse = 0.92 + 0.08 * sin(uTime * 2.1 + uPhase);

    vec3 col = mix(uColor, vec3(1.0), 0.24 + 0.42 * uHover);
    float hdrGain = (1.35 * uWeightGain + 1.55 * uHover) * pulse;
    float alpha = coreFalloff * (0.72 + 0.28 * uHover) * uOpacity;

    gl_FragColor = vec4(col * hdrGain, clamp(alpha, 0.0, 1.0));
  }
`

function buildConstellationLineGeometry(nodes, edges) {
  const vertexCount = edges.length * 2
  const positions = new Float32Array(vertexCount * 3)
  const edgeT = new Float32Array(vertexCount)
  const edgeStart = new Float32Array(vertexCount)
  const edgeEnd = new Float32Array(vertexCount)
  const nodePairs = new Float32Array(vertexCount * 2)

  const totalEdges = Math.max(1, edges.length)
  const slot = 1.0 / totalEdges

  edges.forEach(([aIdx, bIdx], idx) => {
    const a = nodes[aIdx]
    const b = nodes[bIdx]
    const base = idx * 6

    positions[base] = a[0]
    positions[base + 1] = a[1]
    positions[base + 2] = a[2]
    positions[base + 3] = b[0]
    positions[base + 4] = b[1]
    positions[base + 5] = b[2]

    const start = idx * slot
    const end = (idx + 1) * slot

    edgeT[idx * 2] = 0
    edgeT[idx * 2 + 1] = 1
    edgeStart[idx * 2] = start
    edgeStart[idx * 2 + 1] = start
    edgeEnd[idx * 2] = end
    edgeEnd[idx * 2 + 1] = end

    nodePairs[idx * 4] = aIdx
    nodePairs[idx * 4 + 1] = bIdx
    nodePairs[idx * 4 + 2] = aIdx
    nodePairs[idx * 4 + 3] = bIdx
  })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aEdgeT', new THREE.BufferAttribute(edgeT, 1))
  geometry.setAttribute('aEdgeStart', new THREE.BufferAttribute(edgeStart, 1))
  geometry.setAttribute('aEdgeEnd', new THREE.BufferAttribute(edgeEnd, 1))
  geometry.setAttribute('aNodePair', new THREE.BufferAttribute(nodePairs, 2))
  geometry.computeBoundingSphere()
  return geometry
}

function buildEdgePulseGeometry(nodes, edges, clusterSeed) {
  const pulseCount = edges.length
  const startPositions = new Float32Array(pulseCount * 3)
  const endPositions = new Float32Array(pulseCount * 3)
  const phases = new Float32Array(pulseCount)
  const speeds = new Float32Array(pulseCount)
  const edgeEnds = new Float32Array(pulseCount)

  const totalEdges = Math.max(1, edges.length)
  const slot = 1.0 / totalEdges

  edges.forEach(([aIdx, bIdx], idx) => {
    const reverse = idx % 2 === 1
    const a = nodes[reverse ? bIdx : aIdx]
    const b = nodes[reverse ? aIdx : bIdx]

    startPositions[idx * 3] = a[0]
    startPositions[idx * 3 + 1] = a[1]
    startPositions[idx * 3 + 2] = a[2]

    endPositions[idx * 3] = b[0]
    endPositions[idx * 3 + 1] = b[1]
    endPositions[idx * 3 + 2] = b[2]

    phases[idx] = ((idx * 0.37 + clusterSeed * 0.23) % 1 + 1) % 1
    speeds[idx] = 0.42 + (idx % 3) * 0.08
    edgeEnds[idx] = (idx + 1) * slot
  })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(startPositions, 3))
  geometry.setAttribute('aEndPos', new THREE.BufferAttribute(endPositions, 3))
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
  geometry.setAttribute('aEdgeEnd', new THREE.BufferAttribute(edgeEnds, 1))
  geometry.computeBoundingSphere()
  return geometry
}

export default function SkillsConstellations() {
  // Old 3-constellation wireframe clusters disabled for the upcoming Celestial Telemetry Orrery overlay.
  // Camera positioning, scroll navigation, and starfield remain intact.
  return null
}

function LegacySkillsConstellationsDisabled() {
  const gl = useThree((state) => state.gl)
  const focusedConstellation = usePortfolioStore(
    (state) => state.focusedConstellation,
  )
  const setFocusedConstellation = usePortfolioStore(
    (state) => state.setFocusedConstellation,
  )
  const flyToProject = usePortfolioStore((state) => state.flyToProject)

  const rootRef = useRef(null)
  const parallaxRef = useRef(null)
  const clusterRefs = useRef([])
  const starGroupRefs = useRef({})
  const coreMatRefs = useRef({})
  const haloMatRefs = useRef({})
  const lineMatRefs = useRef([])
  const pulseMatRefs = useRef([])
  const nebulaMatRefs = useRef([])
  const artworkMatRefs = useRef([])
  const ambientMatRefs = useRef([])
  const titleDomRefs = useRef([])
  const microLabelRefs = useRef({})

  const drawProgressRef = useRef(0)
  const proximityOpacityRef = useRef(0)
  const hoverBoostRefs = useRef([0, 0, 0])
  const clusterFocusOpacityRefs = useRef([1, 1, 1])
  const starFocusOpacityRefs = useRef({})
  const starScaleRefs = useRef({})
  const hoverCloseTimerRef = useRef(null)

  const [hoveredSkill, setHoveredSkill] = useState(null)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const hoveredSkillRef = useRef(null)
  const labelsVisibleRef = useRef(false)

  useEffect(() => {
    hoveredSkillRef.current = hoveredSkill
  }, [hoveredSkill])

  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current)
    }
  }, [])

  // Exact Stop 1 camera target & orientation from single source of truth
  const { stop1Pos, rootQuaternion } = useMemo(() => {
    const stop = STOP_BY_ID.skills
    const m = new THREE.Matrix4()
    m.lookAt(stop.cameraPos, stop.lookAt, UP_VECTOR)
    return {
      stop1Pos: stop.sectionPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Shared geometries, per-cluster nebula/artwork/ambient geometries + materials
  const resources = useMemo(() => {
    const coreGeo = new THREE.SphereGeometry(0.112, 22, 22)
    const haloGeo = new THREE.SphereGeometry(0.38, 22, 22)
    const hitGeo = new THREE.SphereGeometry(0.56, 12, 12)
    const clusterHitGeo = new THREE.CircleGeometry(3.25, 24)
    const nebulaGeo = new THREE.PlaneGeometry(9.4, 8.2)
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    const artworkBuilders = [
      buildNeuralLatticeGeometry,
      buildOrbitalRingsGeometry,
      buildDatabaseCylinderGeometry,
    ]

    const constellations = portfolioData.constellations.map((group, cIdx) => {
      const layout = CLUSTER_LAYOUTS[cIdx % CLUSTER_LAYOUTS.length]
      const anchor = CLUSTER_ANCHORS[cIdx % CLUSTER_ANCHORS.length]
      const themeColor = new THREE.Color(group.color)
      const titleStyle = TITLE_STYLES[group.id] ?? {
        color: '#f8fafc',
        glow: '0 0 16px rgba(248, 250, 252, 0.4)',
        nebulaSecondary: group.color,
      }

      const lineGeometry = buildConstellationLineGeometry(
        layout.nodes,
        layout.edges,
      )
      const pulseGeometry = buildEdgePulseGeometry(
        layout.nodes,
        layout.edges,
        cIdx + 1,
      )
      const artworkGeometry = artworkBuilders[cIdx % artworkBuilders.length]()
      const ambientGeometry = buildAmbientStarsGeometry(9100 + cIdx * 7919)

      const lineUniforms = {
        uColor: { value: themeColor.clone() },
        uDrawProgress: { value: 0 },
        uOpacity: { value: 0 },
        uHoverBoost: { value: 0 },
        uHoveredNode: { value: -1 },
        uTime: { value: 0 },
      }

      const pulseUniforms = {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
        uDrawProgress: { value: 0 },
        uColor: { value: themeColor.clone() },
        uOpacity: { value: 0 },
        uHoverBoost: { value: 0 },
      }

      const nebulaUniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: 1.7 + cIdx * 2.9 },
        uHoverBoost: { value: 0 },
        uColorA: { value: themeColor.clone() },
        uColorB: { value: new THREE.Color(titleStyle.nebulaSecondary) },
      }

      const ambientUniforms = {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
        uColor: { value: themeColor.clone() },
        uOpacity: { value: 0 },
      }

      const nodes = group.skills.map((skill, sIdx) => {
        const coords = layout.nodes[sIdx % layout.nodes.length]
        const weight = skill.weight ?? 1.25
        const baseScale = 0.72 + (weight - 1.0) * 0.85
        const weightGain = 0.84 + (weight - 1.0) * 0.52
        const hdrCoreColor = themeColor
          .clone()
          .lerp(new THREE.Color('#ffffff'), 0.48)
          .multiplyScalar(1.65 * weightGain)

        const labelOffsetY = -(0.34 + baseScale * 0.22)

        return {
          key: `${group.id}-${skill.name}`,
          skill,
          position: coords,
          baseScale,
          labelOffsetY,
          hdrCoreColor,
          haloUniforms: {
            uColor: { value: themeColor.clone() },
            uOpacity: { value: 0 },
            uHover: { value: 0 },
            uTime: { value: 0 },
            uPhase: { value: cIdx * 2.1 + sIdx * 1.37 },
            uWeightGain: { value: weightGain },
          },
        }
      })

      return {
        group,
        anchor,
        titleStyle,
        labelY: layout.labelY,
        lineGeometry,
        pulseGeometry,
        artworkGeometry,
        ambientGeometry,
        lineUniforms,
        pulseUniforms,
        nebulaUniforms,
        ambientUniforms,
        nodes,
      }
    })

    return {
      coreGeo,
      haloGeo,
      hitGeo,
      clusterHitGeo,
      nebulaGeo,
      hitMat,
      constellations,
    }
  }, [gl])

  // Dispose every geometry and material on unmount
  useEffect(() => {
    const {
      coreGeo,
      haloGeo,
      hitGeo,
      clusterHitGeo,
      nebulaGeo,
      hitMat,
      constellations,
    } = resources
    const cMats = Object.values(coreMatRefs.current)
    const hMats = Object.values(haloMatRefs.current)
    const lMats = [...lineMatRefs.current]
    const pMats = [...pulseMatRefs.current]
    const nMats = [...nebulaMatRefs.current]
    const aMats = [...artworkMatRefs.current]
    const sMats = [...ambientMatRefs.current]

    return () => {
      document.body.style.cursor = 'auto'
      coreGeo.dispose()
      haloGeo.dispose()
      hitGeo.dispose()
      clusterHitGeo.dispose()
      nebulaGeo.dispose()
      hitMat.dispose()
      constellations.forEach((c) => {
        c.lineGeometry.dispose()
        c.pulseGeometry.dispose()
        c.artworkGeometry.dispose()
        c.ambientGeometry.dispose()
      })
      cMats.forEach((m) => m?.dispose())
      hMats.forEach((m) => m?.dispose())
      lMats.forEach((m) => m?.dispose())
      pMats.forEach((m) => m?.dispose())
      nMats.forEach((m) => m?.dispose())
      aMats.forEach((m) => m?.dispose())
      sMats.forEach((m) => m?.dispose())
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const {
      act,
      activeSection,
      selectedPlanet,
      focusedConstellation: focusedId,
    } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop1 = Math.abs(u - STOP_BY_ID.skills.t)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop1, 0.08, 0.17)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
      const responsiveScale = THREE.MathUtils.lerp(0.46, 1.0, desktopMix)
      rootRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.06 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
      if (!nextLabelsVisible && hoveredSkillRef.current !== null) {
        document.body.style.cursor = 'auto'
        setHoveredSkill(null)
      }
    }

    // Sequential one-by-one line reveal (~1.85s) when Stop 1 ('skills') is active
    if (activeSection === 'skills') {
      drawProgressRef.current = Math.min(1, drawProgressRef.current + dt / 1.85)
    } else if (distFromStop1 > 0.17) {
      drawProgressRef.current = 0
    }

    // Compute camera focus zoom offset in world space when a group is clicked
    const focusedIdx =
      focusedId !== null
        ? resources.constellations.findIndex((c) => c.group.id === focusedId)
        : -1

    if (focusedIdx >= 0) {
      const desktopAnchor = CLUSTER_ANCHORS[focusedIdx]
      const mobileAnchor = MOBILE_CLUSTER_ANCHORS[focusedIdx]
      const scale = THREE.MathUtils.lerp(0.46, 1.0, desktopMix)

      const ax =
        THREE.MathUtils.lerp(mobileAnchor.x, desktopAnchor.x, desktopMix) *
        scale
      const ay =
        THREE.MathUtils.lerp(mobileAnchor.y, desktopAnchor.y, desktopMix) *
        scale
      const az =
        THREE.MathUtils.lerp(mobileAnchor.z, desktopAnchor.z, desktopMix) *
        scale

      // Shift lookAt slightly right on desktop so focused constellation frames on the left
      // beside the compact side detail list on the right
      const sideOffsetX = THREE.MathUtils.lerp(0, 2.05, desktopMix)
      const sideOffsetY = THREE.MathUtils.lerp(-0.95, 0.15, desktopMix)
      const zoomDist = THREE.MathUtils.lerp(4.2, 5.6, desktopMix)

      SCRATCH_LOOK_OFF.set(ax + sideOffsetX, ay + sideOffsetY, az).applyQuaternion(
        rootQuaternion,
      )
      SCRATCH_CAM_OFF.set(
        ax + sideOffsetX * 0.85,
        ay + sideOffsetY * 0.65,
        az + zoomDist,
      ).applyQuaternion(rootQuaternion)

      skillsFocusTargetRef.current.lookOffset.copy(SCRATCH_LOOK_OFF)
      skillsFocusTargetRef.current.camOffset.copy(SCRATCH_CAM_OFF)
    } else {
      skillsFocusTargetRef.current.lookOffset.set(0, 0, 0)
      skillsFocusTargetRef.current.camOffset.set(0, 0, 0)
    }

    if (!shouldRender) return

    // Smooth mouse parallax shift & subtle 3D tilt (reduced slightly while zoomed in)
    if (parallaxRef.current) {
      const parallaxAmp = focusedIdx >= 0 ? 0.35 : 1.0
      const px = THREE.MathUtils.clamp(state.pointer.x, -1, 1) * parallaxAmp
      const py = THREE.MathUtils.clamp(state.pointer.y, -1, 1) * parallaxAmp
      const pGroup = parallaxRef.current
      pGroup.position.x = THREE.MathUtils.damp(pGroup.position.x, px * 0.42, 4.5, dt)
      pGroup.position.y = THREE.MathUtils.damp(pGroup.position.y, py * 0.28, 4.5, dt)
      pGroup.rotation.y = THREE.MathUtils.damp(pGroup.rotation.y, px * 0.09, 4.5, dt)
      pGroup.rotation.x = THREE.MathUtils.damp(pGroup.rotation.x, -py * 0.065, 4.5, dt)
    }

    const activeHover = hoveredSkillRef.current
    const anyStarHovered = activeHover !== null

    for (let cIdx = 0; cIdx < resources.constellations.length; cIdx++) {
      const cData = resources.constellations[cIdx]
      const isClusterHovered =
        anyStarHovered && activeHover.clusterIdx === cIdx
      const isFocusedCluster = focusedIdx === -1 || focusedIdx === cIdx

      const clusterGroup = clusterRefs.current[cIdx]
      if (clusterGroup) {
        const mobileAnchor =
          MOBILE_CLUSTER_ANCHORS[cIdx % MOBILE_CLUSTER_ANCHORS.length]
        const ax = THREE.MathUtils.lerp(
          mobileAnchor.x,
          cData.anchor.x,
          desktopMix,
        )
        const ay = THREE.MathUtils.lerp(
          mobileAnchor.y,
          cData.anchor.y,
          desktopMix,
        )
        const az = THREE.MathUtils.lerp(
          mobileAnchor.z,
          cData.anchor.z,
          desktopMix,
        )
        const floatFreq = 0.52 + cIdx * 0.14
        const floatPhase = cIdx * 2.17
        clusterGroup.position.set(
          ax,
          ay + Math.sin(time * floatFreq + floatPhase) * 0.15,
          az,
        )
      }

      // Focus dimming: dim non-hovered constellations to ~0.25 (or non-focused groups to 0.18)
      const targetClusterFocus = !isFocusedCluster
        ? 0.18
        : anyStarHovered && !isClusterHovered
          ? 0.25
          : 1.0
      clusterFocusOpacityRefs.current[cIdx] = THREE.MathUtils.damp(
        clusterFocusOpacityRefs.current[cIdx],
        targetClusterFocus,
        8,
        dt,
      )
      const clusterAlpha = proximityOpacity * clusterFocusOpacityRefs.current[cIdx]

      hoverBoostRefs.current[cIdx] = THREE.MathUtils.damp(
        hoverBoostRefs.current[cIdx],
        isClusterHovered ? 1 : 0,
        8,
        dt,
      )
      const hoverBoost = hoverBoostRefs.current[cIdx]

      const nebulaMat = nebulaMatRefs.current[cIdx]
      if (nebulaMat) {
        nebulaMat.uniforms.uTime.value = time
        nebulaMat.uniforms.uOpacity.value = clusterAlpha
        nebulaMat.uniforms.uHoverBoost.value = hoverBoost
      }

      const artworkMat = artworkMatRefs.current[cIdx]
      if (artworkMat) {
        const artFade = THREE.MathUtils.clamp(
          (drawProgressRef.current - 0.05) / 0.6,
          0.35,
          1,
        )
        artworkMat.opacity =
          clusterAlpha * artFade * (0.12 + 0.04 * hoverBoost)
      }

      const ambientMat = ambientMatRefs.current[cIdx]
      if (ambientMat) {
        ambientMat.uniforms.uTime.value = time
        ambientMat.uniforms.uPixelRatio.value = pr
        ambientMat.uniforms.uOpacity.value = clusterAlpha
      }

      const lineMat = lineMatRefs.current[cIdx]
      if (lineMat) {
        lineMat.uniforms.uDrawProgress.value = drawProgressRef.current
        lineMat.uniforms.uOpacity.value = clusterAlpha
        lineMat.uniforms.uHoverBoost.value = hoverBoost
        lineMat.uniforms.uHoveredNode.value = isClusterHovered
          ? activeHover.skillIdx
          : -1
        lineMat.uniforms.uTime.value = time
      }

      const pulseMat = pulseMatRefs.current[cIdx]
      if (pulseMat) {
        pulseMat.uniforms.uTime.value = time
        pulseMat.uniforms.uPixelRatio.value = pr
        pulseMat.uniforms.uDrawProgress.value = drawProgressRef.current
        pulseMat.uniforms.uOpacity.value = clusterAlpha
        pulseMat.uniforms.uHoverBoost.value = hoverBoost
      }

      const titleEl = titleDomRefs.current[cIdx]
      if (titleEl) {
        const hoveredTopStar =
          isClusterHovered &&
          (cData.nodes[activeHover.skillIdx]?.position[1] ?? 0) > 1.2
        const baseTitleOpacity = !isFocusedCluster
          ? 0.14
          : hoveredTopStar
            ? 0.15
            : anyStarHovered && !isClusterHovered
              ? 0.25
              : isClusterHovered
                ? 1.0
                : 0.9
        titleEl.style.opacity = String(proximityOpacity * baseTitleOpacity)
      }

      for (let sIdx = 0; sIdx < cData.nodes.length; sIdx++) {
        const node = cData.nodes[sIdx]
        const isStarHovered =
          isClusterHovered && activeHover.skillIdx === sIdx

        // Flare hovered star larger & brighter; smoothly dim all other stars to ~0.25
        const targetStarFocus = !isFocusedCluster
          ? 0.18
          : anyStarHovered && !isStarHovered
            ? 0.25
            : 1.0
        const prevStarFocus = starFocusOpacityRefs.current[node.key] ?? 1.0
        const nextStarFocus = THREE.MathUtils.damp(
          prevStarFocus,
          targetStarFocus,
          8,
          dt,
        )
        starFocusOpacityRefs.current[node.key] = nextStarFocus

        const targetScale = isStarHovered
          ? node.baseScale * 1.72
          : anyStarHovered
            ? node.baseScale * 0.92
            : node.baseScale
        const prevScale = starScaleRefs.current[node.key] ?? node.baseScale
        const nextScale = THREE.MathUtils.damp(prevScale, targetScale, 10, dt)
        starScaleRefs.current[node.key] = nextScale

        const starGroup = starGroupRefs.current[node.key]
        if (starGroup) {
          starGroup.scale.setScalar(nextScale)
        }

        const starAlpha = proximityOpacity * nextStarFocus

        const coreMat = coreMatRefs.current[node.key]
        if (coreMat) {
          coreMat.opacity = starAlpha
        }

        const haloMat = haloMatRefs.current[node.key]
        if (haloMat) {
          haloMat.uniforms.uOpacity.value = starAlpha
          haloMat.uniforms.uHover.value = isStarHovered ? 1 : 0
          haloMat.uniforms.uTime.value = time
        }

        const labelEl = microLabelRefs.current[node.key]
        if (labelEl) {
          const labelAlpha =
            starAlpha *
            THREE.MathUtils.clamp((drawProgressRef.current - 0.12) / 0.45, 0, 1) *
            (isStarHovered ? 1.0 : 0.94)
          labelEl.style.opacity = String(labelAlpha)
        }
      }
    }
  })

  const clearHoverTimer = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = null
    }
  }

  const scheduleHoverClose = () => {
    clearHoverTimer()
    hoverCloseTimerRef.current = setTimeout(() => {
      document.body.style.cursor = 'auto'
      setHoveredSkill(null)
    }, 220)
  }

  const handleStarOver = (e, clusterIdx, skillIdx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    clearHoverTimer()

    const prev = hoveredSkillRef.current
    if (prev && prev.clusterIdx === clusterIdx && prev.skillIdx === skillIdx) {
      return
    }

    document.body.style.cursor = 'pointer'
    spaceAudio.playChime(640, 0.3)
    setHoveredSkill({ clusterIdx, skillIdx })
  }

  const handleStarOut = (e) => {
    e.stopPropagation()
    scheduleHoverClose()
  }

  const handleStarClick = (e, clusterIdx, skillIdx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    clearHoverTimer()
    setHoveredSkill((prev) => {
      const same =
        prev && prev.clusterIdx === clusterIdx && prev.skillIdx === skillIdx
      if (same) {
        document.body.style.cursor = 'auto'
        return null
      }
      spaceAudio.playChime(640, 0.3)
      return { clusterIdx, skillIdx }
    })
  }

  const handleFocusGroup = (groupId) => {
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    clearHoverTimer()
    setHoveredSkill(null)
    document.body.style.cursor = 'auto'
    spaceAudio.playChime(528, 0.35)
    setFocusedConstellation(
      focusedConstellation === groupId ? null : groupId,
    )
  }

  const handleProjectPillClick = (e, projectId) => {
    e.stopPropagation()
    clearHoverTimer()
    setHoveredSkill(null)
    document.body.style.cursor = 'auto'
    spaceAudio.playChime(587, 0.35)
    flyToProject(projectId)
  }

  return (
    <group
      ref={rootRef}
      name="skills-constellations"
      position={stop1Pos}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={parallaxRef}>
        {resources.constellations.map((cData, cIdx) => {
          const {
            group,
            anchor,
            titleStyle,
            labelY,
            lineGeometry,
            pulseGeometry,
            artworkGeometry,
            ambientGeometry,
            lineUniforms,
            pulseUniforms,
            nebulaUniforms,
            ambientUniforms,
            nodes,
          } = cData

          const isGroupFocused =
            focusedConstellation === null ||
            focusedConstellation === group.id

          return (
            <group
              key={group.id}
              ref={(el) => {
                clusterRefs.current[cIdx] = el
              }}
              position={[anchor.x, anchor.y, anchor.z]}
            >
              {/* 1. Soft colored procedural fBm nebula behind each cluster */}
              <mesh
                position={[0, 0.15, -1.6]}
                geometry={resources.nebulaGeo}
                renderOrder={2}
              >
                <shaderMaterial
                  ref={(el) => {
                    nebulaMatRefs.current[cIdx] = el
                  }}
                  uniforms={nebulaUniforms}
                  vertexShader={nebulaVertexShader}
                  fragmentShader={nebulaFragmentShader}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </mesh>

              {/* Clickable background disc hitbox for zooming into the constellation */}
              <mesh
                position={[0, 0.15, -0.6]}
                geometry={resources.clusterHitGeo}
                material={resources.hitMat}
                onClick={(e) => {
                  e.stopPropagation()
                  handleFocusGroup(group.id)
                }}
              />

              {/* 2. Faint thematic background line artwork slightly behind stars */}
              <lineSegments
                position={[0, 0.15, -0.85]}
                geometry={artworkGeometry}
                renderOrder={4}
              >
                <lineBasicMaterial
                  ref={(el) => {
                    artworkMatRefs.current[cIdx] = el
                  }}
                  color={group.color}
                  transparent
                  opacity={0}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </lineSegments>

              {/* 3. Unnamed dim ambient background stars scattered around cluster */}
              <points geometry={ambientGeometry} renderOrder={5}>
                <shaderMaterial
                  ref={(el) => {
                    ambientMatRefs.current[cIdx] = el
                  }}
                  uniforms={ambientUniforms}
                  vertexShader={ambientStarVertexShader}
                  fragmentShader={ambientStarFragmentShader}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </points>

              {/* Clickable high-contrast category title above the constellation cluster */}
              {labelsVisible && isGroupFocused && (
                <Html
                  position={[0, labelY, 0]}
                  center
                  zIndexRange={[10, 0]}
                  style={{ pointerEvents: 'auto' }}
                >
                  <div
                    ref={(el) => {
                      titleDomRefs.current[cIdx] = el
                    }}
                    style={{ opacity: 0 }}
                    className="whitespace-nowrap text-center transition-opacity duration-300"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleFocusGroup(group.id)
                      }}
                      className="cursor-pointer rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.26em] transition-transform duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-xs"
                      style={{
                        color: titleStyle.color,
                        textShadow: `${titleStyle.glow}, 0 2px 10px rgba(3, 5, 12, 0.98)`,
                      }}
                    >
                      {group.name}
                    </button>
                  </div>
                </Html>
              )}

              {/* Self-drawing glowing constellation lines */}
              <lineSegments geometry={lineGeometry} renderOrder={7}>
                <shaderMaterial
                  ref={(el) => {
                    lineMatRefs.current[cIdx] = el
                  }}
                  uniforms={lineUniforms}
                  vertexShader={lineVertexShader}
                  fragmentShader={lineFragmentShader}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </lineSegments>

              {/* Travelling HDR data-packet pulses along completed edges */}
              <points geometry={pulseGeometry} renderOrder={8}>
                <shaderMaterial
                  ref={(el) => {
                    pulseMatRefs.current[cIdx] = el
                  }}
                  uniforms={pulseUniforms}
                  vertexShader={pulseVertexShader}
                  fragmentShader={pulseFragmentShader}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </points>

              {/* Interactive HDR skill star nodes */}
              {nodes.map((node, sIdx) => {
                const isStarHovered =
                  hoveredSkill !== null &&
                  hoveredSkill.clusterIdx === cIdx &&
                  hoveredSkill.skillIdx === sIdx

                const linkedProjects = node.skill.projects ?? []

                return (
                  <group key={node.key} position={node.position}>
                    <group
                      ref={(el) => {
                        starGroupRefs.current[node.key] = el
                      }}
                      scale={node.baseScale}
                    >
                      {/* Crisp HDR star core (selective bloom) */}
                      <mesh geometry={resources.coreGeo} renderOrder={9}>
                        <meshBasicMaterial
                          ref={(el) => {
                            coreMatRefs.current[node.key] = el
                          }}
                          color={node.hdrCoreColor}
                          transparent
                          opacity={0}
                          toneMapped={false}
                        />
                      </mesh>

                      {/* Soft additive corona halo */}
                      <mesh geometry={resources.haloGeo} renderOrder={8}>
                        <shaderMaterial
                          ref={(el) => {
                            haloMatRefs.current[node.key] = el
                          }}
                          uniforms={node.haloUniforms}
                          vertexShader={haloVertexShader}
                          fragmentShader={haloFragmentShader}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                          toneMapped={false}
                        />
                      </mesh>
                    </group>

                    {/* Soft invisible hover hitbox */}
                    <mesh
                      geometry={resources.hitGeo}
                      material={resources.hitMat}
                      onPointerOver={(e) => handleStarOver(e, cIdx, sIdx)}
                      onPointerOut={handleStarOut}
                      onClick={(e) => handleStarClick(e, cIdx, sIdx)}
                    />

                    {/* Crisp pure-white skill label cleanly below the star's bloom glow */}
                    {labelsVisible && isGroupFocused && !isStarHovered && (
                      <Html
                        position={[0, node.labelOffsetY, 0]}
                        center
                        zIndexRange={[5, 0]}
                        style={{ pointerEvents: 'none' }}
                      >
                        <div
                          ref={(el) => {
                            microLabelRefs.current[node.key] = el
                          }}
                          style={{ opacity: 0 }}
                          className="whitespace-nowrap rounded-full bg-[#03050c]/55 px-2 py-0.5 text-[11px] font-medium tracking-[0.04em] text-[#f8fafc] drop-shadow-[0_2px_8px_rgba(3,5,12,0.98)] sm:text-[12.5px]"
                        >
                          {node.skill.name}
                        </div>
                      </Html>
                    )}

                    {/* Floating hover card with clickable project pills */}
                    {labelsVisible && isStarHovered && (
                      <Html
                        position={[0, Math.abs(node.labelOffsetY) + 0.16, 0]}
                        center
                        zIndexRange={[60, 0]}
                        style={{ pointerEvents: 'auto' }}
                      >
                        <div
                          onPointerEnter={clearHoverTimer}
                          onPointerLeave={scheduleHoverClose}
                          className="w-max max-w-[270px] -translate-y-[44%] rounded-xl border bg-[#03050c]/96 px-4 py-3 text-left shadow-2xl backdrop-blur-md"
                          style={{ borderColor: `${group.color}70` }}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: group.color }}
                            />
                            <span className="text-sm font-semibold tracking-[0.02em] text-[#f8fafc]">
                              {node.skill.name}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11.5px] leading-snug text-slate-300">
                            {node.skill.usedIn}
                          </p>

                          {linkedProjects.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-2">
                              {linkedProjects.map((proj) => (
                                <button
                                  key={proj.id}
                                  type="button"
                                  onClick={(e) =>
                                    handleProjectPillClick(e, proj.id)
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#38bdf8]/40 bg-[#081226]/90 px-2.5 py-0.5 text-[10.5px] font-medium text-[#bae6fd] transition-colors duration-150 hover:border-[#38bdf8] hover:bg-[#38bdf8]/20 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
                                >
                                  <span>{proj.title}</span>
                                  <svg
                                    width="10"
                                    height="10"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M5 12h14" />
                                    <path d="m12 5 7 7-7 7" />
                                  </svg>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </Html>
                    )}
                  </group>
                )
              })}
            </group>
          )
        })}
      </group>
    </group>
  )
}
