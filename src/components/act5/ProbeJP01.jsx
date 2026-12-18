import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'

const SCRATCH_WORLD_POS = new THREE.Vector3()
const SCRATCH_LOCAL_BH = new THREE.Vector3()
const SCRATCH_INV_MAT = new THREE.Matrix4()
const SCRATCH_DIR = new THREE.Vector3()
const SCRATCH_AXIS_Y = new THREE.Vector3(0, 1, 0)
const SCRATCH_QUAT = new THREE.Quaternion()
const SCRATCH_WAKE_HEAD = new THREE.Vector3()
const SCRATCH_WAKE_TAIL = new THREE.Vector3()
const SCRATCH_WAKE_BACK = new THREE.Vector3()

// Quad positions at rear of main bus (~z = -0.26): NE, NW, SW, SE
const THRUSTER_QUADS = [
  { pos: [0.048, 0.034, -0.265], dir: [0.76, 0.65, 0] },
  { pos: [-0.048, 0.034, -0.265], dir: [-0.76, 0.65, 0] },
  { pos: [-0.048, -0.034, -0.265], dir: [-0.76, -0.65, 0] },
  { pos: [0.048, -0.034, -0.265], dir: [0.76, -0.65, 0] },
]

// Standoff offsets for 0.13-diameter Golden Record
const RECORD_STANDOFFS = [
  [0, 0.034, 0.034],
  [0, -0.034, 0.034],
  [0, -0.034, -0.034],
  [0, 0.034, -0.034],
]

// Bevelled dorsal spine ridge profile
function createChamferedSpineGeometry() {
  const shape = new THREE.Shape()
  shape.moveTo(-0.20, 0)
  shape.lineTo(0.22, 0)
  shape.lineTo(0.18, 0.022)
  shape.lineTo(-0.17, 0.026)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 2,
  })
  geom.translate(0, 0, -0.018)
  geom.rotateY(-Math.PI / 2)
  geom.computeVertexNormals()
  return geom
}

// Swept radiator fin profile (0.24 tall beveled blade at rear dorsal spine)
function createRadiatorGeometry() {
  const shape = new THREE.Shape()
  shape.moveTo(0.065, 0)
  shape.lineTo(-0.082, 0)
  shape.lineTo(-0.165, 0.24)
  shape.lineTo(-0.082, 0.24)
  shape.lineTo(0.028, 0.06)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.008,
    bevelEnabled: true,
    bevelThickness: 0.0022,
    bevelSize: 0.0022,
    bevelSegments: 2,
  })
  geom.translate(0, 0, -0.004)
  geom.rotateY(-Math.PI / 2)
  geom.computeVertexNormals()
  return geom
}

function createJp01LabelTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 512, 128)

  ctx.strokeStyle = 'rgba(207, 230, 255, 0.42)'
  ctx.lineWidth = 3
  ctx.strokeRect(18, 22, 476, 84)

  ctx.fillStyle = 'rgba(220, 228, 240, 0.72)'
  ctx.font = '600 64px "JetBrains Mono", "Consolas", monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('JP-01', 256, 66)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

// Deterministic seeded PRNG for reproducible procedural PBR textures
function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// 512x512 Hull Panel bump & roughness maps: recessed seams, hatches, micro-roughness (0.28 -> 0.48)
function createHullPanelMaps() {
  const size = 512
  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = size
  bumpCanvas.height = size
  const bCtx = bumpCanvas.getContext('2d')

  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = size
  roughCanvas.height = size
  const rCtx = roughCanvas.getContext('2d')

  const rng = createRng(912345)

  // Base metallic plate mid-tone (bump = 180, roughness ~ 0.36 -> 92)
  bCtx.fillStyle = 'rgb(180, 180, 180)'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(96, 96, 96)'
  rCtx.fillRect(0, 0, size, size)

  // Grid of aerospace hull plates with distinct per-panel roughness variation (0.28 -> 0.48 => 71..122)
  const cols = 8
  const rows = 8
  const cellW = size / cols
  const cellH = size / rows

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cellW
      const y = r * cellH
      const panelHeight = Math.round(166 + rng() * 34)
      const panelRough = Math.round(71 + rng() * 51) // 0.28 .. 0.48

      bCtx.fillStyle = `rgb(${panelHeight}, ${panelHeight}, ${panelHeight})`
      bCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4)

      rCtx.fillStyle = `rgb(${panelRough}, ${panelRough}, ${panelRough})`
      rCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4)

      // Occasional inset access hatch inside a panel
      if (rng() > 0.58) {
        const hw = Math.round(cellW * (0.34 + rng() * 0.22))
        const hh = Math.round(cellH * (0.32 + rng() * 0.22))
        const hx = Math.round(x + (cellW - hw) * (0.3 + rng() * 0.4))
        const hy = Math.round(y + (cellH - hh) * (0.3 + rng() * 0.4))
        const hatchRough = Math.round(72 + rng() * 44)
        bCtx.strokeStyle = 'rgb(70, 70, 70)'
        bCtx.lineWidth = 2
        bCtx.strokeRect(hx, hy, hw, hh)
        rCtx.fillStyle = `rgb(${hatchRough}, ${hatchRough}, ${hatchRough})`
        rCtx.fillRect(hx + 1, hy + 1, hw - 2, hh - 2)
        rCtx.strokeStyle = 'rgb(158, 158, 158)'
        rCtx.lineWidth = 2
        rCtx.strokeRect(hx, hy, hw, hh)
      }

      // Recessed panel seam lines
      bCtx.strokeStyle = 'rgb(42, 42, 42)'
      bCtx.lineWidth = 3
      bCtx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1)
      bCtx.strokeStyle = 'rgb(225, 225, 225)'
      bCtx.lineWidth = 1
      bCtx.strokeRect(x + 3.5, y + 3.5, cellW - 7, cellH - 7)

      rCtx.strokeStyle = 'rgb(168, 168, 168)'
      rCtx.lineWidth = 3
      rCtx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1)

      // Corner fastener rivets
      bCtx.fillStyle = 'rgb(90, 90, 90)'
      const pad = 7
      bCtx.fillRect(x + pad, y + pad, 2.5, 2.5)
      bCtx.fillRect(x + cellW - pad - 2.5, y + pad, 2.5, 2.5)
      bCtx.fillRect(x + pad, y + cellH - pad - 2.5, 2.5, 2.5)
      bCtx.fillRect(x + cellW - pad - 2.5, y + cellH - pad - 2.5, 2.5, 2.5)
    }
  }

  // Subtle brushed micro-grain overlay
  for (let i = 0; i < 900; i++) {
    const gx = Math.floor(rng() * size)
    const gy = Math.floor(rng() * size)
    const gw = 4 + Math.floor(rng() * 18)
    const bv = rng() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'
    bCtx.fillStyle = bv
    bCtx.fillRect(gx, gy, gw, 1)
    rCtx.fillStyle = bv
    rCtx.fillRect(gx, gy, gw, 1)
  }

  const hullBumpTex = new THREE.CanvasTexture(bumpCanvas)
  hullBumpTex.wrapS = THREE.RepeatWrapping
  hullBumpTex.wrapT = THREE.RepeatWrapping
  hullBumpTex.repeat.set(2, 2)
  hullBumpTex.anisotropy = 4
  hullBumpTex.needsUpdate = true

  const hullRoughnessTex = new THREE.CanvasTexture(roughCanvas)
  hullRoughnessTex.wrapS = THREE.RepeatWrapping
  hullRoughnessTex.wrapT = THREE.RepeatWrapping
  hullRoughnessTex.repeat.set(2, 2)
  hullRoughnessTex.anisotropy = 4
  hullRoughnessTex.needsUpdate = true

  return { hullBumpTex, hullRoughnessTex }
}

// 512x512 Crinkled Kapton Gold Foil faceted Voronoi normal map (tileable)
function createFoilCrinkleNormalMap() {
  const size = 512
  const cells = 18
  const rng = createRng(774411)
  const ptsX = new Float32Array(cells * cells)
  const ptsY = new Float32Array(cells * cells)

  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = cy * cells + cx
      ptsX[idx] = cx + 0.14 + rng() * 0.72
      ptsY[idx] = cy + 0.14 + rng() * 0.72
    }
  }

  const heights = new Float32Array(size * size)
  const invSize = cells / size
  for (let y = 0; y < size; y++) {
    const gy = y * invSize
    const cy0 = Math.floor(gy)
    for (let x = 0; x < size; x++) {
      const gx = x * invSize
      const cx0 = Math.floor(gx)

      let d1 = 99
      let d2 = 99
      let cellTilt = 0
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cy0 + oy + cells) % cells
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx0 + ox + cells) % cells
          const pIdx = ny * cells + nx
          let px = ptsX[pIdx]
          let py = ptsY[pIdx]
          if (cx0 + ox < 0) px -= cells
          else if (cx0 + ox >= cells) px += cells
          if (cy0 + oy < 0) py -= cells
          else if (cy0 + oy >= cells) py += cells

          const dx = gx - px
          const dy = gy - py
          const dist = Math.hypot(dx, dy)
          if (dist < d1) {
            d2 = d1
            d1 = dist
            // Crisp flat-facet slope variation per Voronoi crinkle cell
            cellTilt = ((nx * 73856093 ^ ny * 19349663) & 255) / 255.0
          } else if (dist < d2) {
            d2 = dist
          }
        }
      }

      // Combine sharp Voronoi fold ridges with secondary crinkle ripples
      const ridge = Math.min(1, (d2 - d1) * 1.9)
      const secondary = 0.5 + 0.5 * Math.sin((gx * 3.1 + gy * 2.3 + cellTilt * 6.283))
      heights[y * size + x] = ridge * 0.68 + cellTilt * 0.22 + secondary * 0.10
    }
  }

  const data = new Uint8Array(size * size * 4)
  const strength = 5.4
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size
    const yp = (y + 1) % size
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size
      const xp = (x + 1) % size
      const dX = (heights[y * size + xp] - heights[y * size + xm]) * strength
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * strength
      const invLen = 1.0 / Math.hypot(dX, dY, 1.0)
      const idx = (y * size + x) * 4
      data[idx] = Math.max(0, Math.min(255, Math.round((-dX * invLen * 0.5 + 0.5) * 255)))
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((-dY * invLen * 0.5 + 0.5) * 255)))
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((invLen * 0.5 + 0.5) * 255)))
      data[idx + 3] = 255
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(2, 2)
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

// 512x512 Brushed Radial Dish normal & roughness maps (concentric lathe grooves + 6 radial gore seams)
function createBrushedRadialDishMaps() {
  const size = 512
  const half = size * 0.5
  const heights = new Float32Array(size * size)
  const roughData = new Uint8Array(size * size * 4)

  for (let y = 0; y < size; y++) {
    const dy = (y - half) / half
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half
      const r = Math.hypot(dx, dy)
      const theta = Math.atan2(dy, dx)

      // Concentric spun-metal brushing rings
      const rings =
        Math.sin(r * 195.0) * 0.35 +
        Math.sin(r * 410.0 + 1.3) * 0.20 +
        Math.cos(r * 88.0 + theta * 2.0) * 0.10

      // 6 subtle radial panel gore seams matching rear ribs
      const sector = Math.abs(Math.sin(theta * 3.0))
      const seam = sector < 0.032 ? -0.65 * (1.0 - sector / 0.032) : 0.0

      const h = 0.5 + rings * 0.25 + seam * 0.45
      heights[y * size + x] = h

      const roughVal = Math.max(
        48,
        Math.min(138, Math.round((0.22 + (rings * 0.04) + (seam < 0 ? 0.20 : 0.0) + r * 0.06) * 255)),
      )
      const rIdx = (y * size + x) * 4
      roughData[rIdx] = roughVal
      roughData[rIdx + 1] = roughVal
      roughData[rIdx + 2] = roughVal
      roughData[rIdx + 3] = 255
    }
  }

  const normData = new Uint8Array(size * size * 4)
  const strength = 2.6
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1)
    const yp = Math.min(size - 1, y + 1)
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1)
      const xp = Math.min(size - 1, x + 1)
      const dX = (heights[y * size + xp] - heights[y * size + xm]) * strength
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * strength
      const invLen = 1.0 / Math.hypot(dX, dY, 1.0)
      const idx = (y * size + x) * 4
      normData[idx] = Math.max(0, Math.min(255, Math.round((-dX * invLen * 0.5 + 0.5) * 255)))
      normData[idx + 1] = Math.max(0, Math.min(255, Math.round((-dY * invLen * 0.5 + 0.5) * 255)))
      normData[idx + 2] = Math.max(0, Math.min(255, Math.round((invLen * 0.5 + 0.5) * 255)))
      normData[idx + 3] = 255
    }
  }

  const dishNormalTex = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat)
  dishNormalTex.generateMipmaps = true
  dishNormalTex.minFilter = THREE.LinearMipmapLinearFilter
  dishNormalTex.magFilter = THREE.LinearFilter
  dishNormalTex.anisotropy = 4
  dishNormalTex.needsUpdate = true

  const dishRoughnessTex = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat)
  dishRoughnessTex.generateMipmaps = true
  dishRoughnessTex.minFilter = THREE.LinearMipmapLinearFilter
  dishRoughnessTex.magFilter = THREE.LinearFilter
  dishRoughnessTex.anisotropy = 4
  dishRoughnessTex.needsUpdate = true

  return { dishNormalTex, dishRoughnessTex }
}

// High-contrast procedural starfield + Black Hole accretion reflection equirectangular texture for PMREMGenerator
function createProceduralSpaceEnvTexture() {
  const w = 256
  const h = 128
  const data = new Uint8Array(w * h * 4)

  let rng = 48151623
  const nextRand = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0
    return rng / 4294967296
  }

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1)
    const elev = (v - 0.5) * Math.PI
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      const az = u * Math.PI * 2
      const idx = (y * w + x) * 4

      // Deep navy celestial ambient fill
      const skyMix = Math.max(0, Math.sin(elev) * 0.5 + 0.5)
      let r = 10 + skyMix * 28
      let g = 16 + skyMix * 46
      let b = 36 + skyMix * 92

      // Warm gold accretion horizon band on Black Hole hemisphere
      const horizonBand = Math.exp(-Math.pow((elev - 0.06) / 0.25, 2))
      const frontAz = Math.max(0, Math.cos(az - 0.55))
      const goldBand = horizonBand * Math.pow(frontAz, 1.65)
      r += goldBand * 235
      g += goldBand * 180
      b += goldBand * 90

      // Sharp white-gold crescent highlight for crisp metallic bevel & Golden Record reflections
      const specAz = Math.pow(Math.max(0, Math.cos(az - 1.05)), 10)
      const specEl = Math.exp(-Math.pow((elev - 0.28) / 0.16, 2))
      const glint = specAz * specEl
      r += glint * 255
      g += glint * 242
      b += glint * 210

      // Subtle violet cosmic counter-fill on dark hemisphere
      const counterAz = Math.pow(Math.max(0, Math.cos(az - 3.9)), 2.2) * Math.exp(-elev * elev * 1.4)
      r += counterAz * 48
      g += counterAz * 38
      b += counterAz * 105

      data[idx] = Math.min(255, Math.round(r))
      data[idx + 1] = Math.min(255, Math.round(g))
      data[idx + 2] = Math.min(255, Math.round(b))
      data[idx + 3] = 255
    }
  }

  // Embed ~280 crisp pinpoint procedural stars into the starfield IBL reflection map
  for (let s = 0; s < 280; s++) {
    const sx = Math.floor(nextRand() * w)
    const sy = Math.floor(nextRand() * h)
    const idx = (sy * w + sx) * 4
    const bright = 135 + Math.floor(nextRand() * 120)
    data[idx] = Math.min(255, data[idx] + Math.round(bright * 0.85))
    data[idx + 1] = Math.min(255, data[idx + 1] + Math.round(bright * 0.92))
    data[idx + 2] = Math.min(255, data[idx + 2] + bright)
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

function createGoldenRecordTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  const half = size * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = (x - half) / half
      const dy = (y - half) / half
      const r = Math.hypot(dx, dy)
      const angle = Math.atan2(dy, dx)
      const grooves =
        r > 0.22 && r < 0.95
          ? 0.55 + 0.38 * Math.sin(r * 170.0) + 0.07 * Math.sin(angle * 4.0)
          : r <= 0.22
            ? 0.85
            : 0.45
      const v = Math.max(0, Math.min(255, Math.round(grooves * 255)))
      data[idx] = v
      data[idx + 1] = v
      data[idx + 2] = v
      data[idx + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.needsUpdate = true
  return tex
}

// Adds a crisp Fresnel/rim highlight on hull bevels & dish edges so the probe never collapses to flat black
function applyProbeFresnelRim(material, rimColorRgb, intensity) {
  material.customProgramCacheKey = () => `probe-fresnel-${rimColorRgb.join('-')}-${intensity}`
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 probeFView = normalize(vViewPosition);
      float probeFNdv = clamp(abs(dot(normalize(vNormal), probeFView)), 0.0, 1.0);
      float probeFRim = pow(1.0 - probeFNdv, 2.75);
      gl_FragColor.rgb += vec3(${rimColorRgb[0].toFixed(3)}, ${rimColorRgb[1].toFixed(3)}, ${rimColorRgb[2].toFixed(3)}) * probeFRim * ${intensity.toFixed(3)};
      #include <dithering_fragment>
      `,
    )
  }
}

const plumeVertexShader = /* glsl */ `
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

// 3-layer volumetric additive plasma plume:
// uLayer = 0 (#FFFFFF white core), uLayer = 1 (#CFE6FF pale-blue inner cone), uLayer = 2 (#7B61FF violet outer sheath)
const plumeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uIgnitionFlash;
  uniform float uLayer;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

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

  void main() {
    float axial = clamp(vUv.y, 0.0, 1.0);
    vec3 viewDir = normalize(vViewPos);
    float ndv = abs(dot(normalize(vNormalView), viewDir));

    // Concentric radial softness eliminates flat geometric cone silhouettes
    float rimPow = uLayer < 0.5 ? 1.35 : (uLayer < 1.5 ? 1.75 : 2.35);
    float rimSoft = pow(clamp(ndv, 0.0, 1.0), rimPow);

    float flow = uTime * (11.0 + uThrottle * 15.0);
    float n1 = noise2D(vec2(vUv.x * 9.0, axial * 7.5 - flow));
    float n2 = noise2D(vec2(vUv.x * 18.0 + 3.7, axial * 14.0 - flow * 1.4));
    float streakNoise = mix(0.75, 1.25, n1 * 0.62 + n2 * 0.38);

    float headFade = smoothstep(0.0, 0.04, axial);
    float tailExp = uLayer < 0.5 ? 1.85 : (uLayer < 1.5 ? 1.45 : 2.05);
    float tailFade = pow(max(0.0, 1.0 - axial), tailExp);

    // Animated standing + pulsing shock-diamond nodes along plume length
    float pulseWave = 0.80 + 0.20 * sin(uTime * 16.0 - axial * 8.0);
    float diamondFreq = mix(22.0, 30.0, uThrottle);
    float diamondWave = max(0.0, cos(axial * diamondFreq - uTime * 3.5));
    float shockDiamonds = pow(diamondWave, 5.5) * (1.0 - smoothstep(0.12, 0.84, axial)) * pulseWave;

    float activeWeight = smoothstep(0.01, 0.08, uThrottle + uIgnitionFlash);

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colPaleBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0); // #7B61FF

    vec3 col;
    float alpha;
    float bloomBoost;

    if (uLayer < 0.5) {
      // Layer 0: Crisp #FFFFFF core + intense shock-diamond hot spots
      float baseCore = (0.55 + 1.05 * uThrottle + 1.8 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      float diamondCore = shockDiamonds * (1.0 + 1.4 * uThrottle + 1.5 * uIgnitionFlash) * rimSoft;
      col = mix(colPaleBlue, colWhite, 0.82 + 0.18 * exp(-axial * 3.5));
      alpha = clamp((baseCore + diamondCore) * 0.96, 0.0, 1.0);
      bloomBoost = 1.9 + uThrottle * 1.1 + uIgnitionFlash * 1.8;
    } else if (uLayer < 1.5) {
      // Layer 1: #CFE6FF pale-blue inner cone with animated shock-diamond pulses
      float innerBody = (0.42 + 0.90 * uThrottle + 1.2 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      float diamondInner = shockDiamonds * (0.72 + 1.15 * uThrottle) * rimSoft;
      col = mix(colPaleBlue, colWhite, clamp(shockDiamonds * 0.45 + exp(-axial * 6.0) * 0.3, 0.0, 1.0));
      alpha = clamp((innerBody + diamondInner) * 0.62, 0.0, 0.85);
      bloomBoost = 1.4 + uThrottle * 0.7 + uIgnitionFlash * 1.1;
    } else {
      // Layer 2: Faint #7B61FF violet outer sheath
      float sheathBody = (0.28 + 0.62 * uThrottle + 0.9 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      col = mix(colViolet, colPaleBlue, 0.18 + 0.35 * uIgnitionFlash);
      alpha = clamp(sheathBody * 0.24, 0.0, 0.32);
      bloomBoost = 1.15;
    }

    gl_FragColor = vec4(col * bloomBoost, alpha * activeWeight);
  }
`

const shockRingFragmentShader = /* glsl */ `
  uniform float uProgress;
  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = length(centered);
    float ringRadius = mix(0.18, 0.92, uProgress);
    float thickness = mix(0.12, 0.03, uProgress);
    float band = exp(-pow((r - ringRadius) / max(thickness, 0.01), 2.0));
    float fade = (1.0 - smoothstep(0.15, 1.0, uProgress)) * (1.0 - smoothstep(0.85, 1.0, r));
    float alpha = band * fade;
    vec3 col = mix(vec3(0.812, 0.902, 1.0), vec3(1.0), 1.0 - uProgress);
    gl_FragColor = vec4(col * 2.4, alpha);
  }
`

// Horizontal #9FD0FF anamorphic streak flare + bright Golden Record specular glint flash
const recordGlintFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    // Wide crisp horizontal #9FD0FF anamorphic cinema lens streak
    float horiz = exp(-d.x * d.x * 3.4) * exp(-d.y * d.y * 44.0);
    // Crisp bright circular gold-white flash on the record face
    float r2 = d.x * d.x * 26.0 + d.y * d.y * 22.0;
    float flash = exp(-r2) + exp(-r2 * 5.0) * 1.45;
    float alpha = clamp((horiz * 0.85 + flash * 0.98) * clamp(uIntensity, 0.0, 1.35), 0.0, 1.0);
    if (alpha <= 0.004) discard;

    vec3 iceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 goldFlash = vec3(1.0, 0.945, 0.78);
    vec3 col = mix(iceBlue, goldFlash, clamp(flash * 0.82, 0.0, 1.0));
    col = mix(col, vec3(1.0), exp(-r2 * 6.5));
    gl_FragColor = vec4(col * 2.5, alpha);
  }
`

// Wide horizontal anamorphic engine thruster lens-flare streak (#9FD0FF)
const streakFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float horiz = exp(-d.x * d.x * 2.8);
    float vert = exp(-d.y * d.y * 42.0);
    float core = exp(-(d.x * d.x * 22.0 + d.y * d.y * 46.0));
    float halo = exp(-(d.x * d.x * 4.5 + d.y * d.y * 9.0)) * 0.16;
    float alpha = clamp((horiz * vert * 0.78 + core * 0.92 + halo) * clamp(uIntensity, 0.0, 1.25), 0.0, 1.0);
    if (alpha <= 0.004) discard;

    vec3 iceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 violetEdge = vec3(0.482, 0.380, 1.0);
    vec3 col = mix(violetEdge, iceBlue, 0.55 + horiz * 0.45);
    col = mix(col, vec3(1.0), core * 0.88);
    gl_FragColor = vec4(col * 2.1, alpha);
  }
`

const puffFragmentShader = /* glsl */ `
  uniform float uLife;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    float axial = clamp(vUv.y, 0.0, 1.0);
    float ndv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
    float edge = pow(clamp(ndv, 0.0, 1.0), 1.4);
    float axialMask = smoothstep(0.0, 0.08, axial) * pow(max(0.0, 1.0 - axial), 1.65);
    float env = sin(clamp(uLife, 0.0, 1.0) * 3.14159265);
    float alpha = axialMask * edge * env * 0.92;
    vec3 col = mix(vec3(0.48, 0.78, 1.0), vec3(0.95, 0.98, 1.0), 1.0 - axial * 0.7);
    gl_FragColor = vec4(col * 1.85, alpha);
  }
`

// Short, soft, volumetric ion wake directly behind the engine bell (#FFFFFF -> #9FD0FF -> #7B61FF -> 0%)
const ionWakeVertexShader = /* glsl */ `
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

const ionWakeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uIgnitionFlash;
  uniform float uSheetMode; // 0.0 = volumetric tapered cone shell, 1.0 = soft crossed inner ribbon

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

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

  void main() {
    float wakeWeight = smoothstep(0.02, 0.12, uThrottle + uIgnitionFlash);
    if (wakeWeight <= 0.004) discard;

    // axial: 0.0 at engine bell mouth -> 1.0 at soft vanished wake tip
    float axial = clamp(1.0 - vUv.y, 0.0, 1.0);
    if (axial >= 0.995) discard;

    vec3 viewDir = normalize(vViewPos);
    float ndv = abs(dot(normalize(vNormalView), viewDir));

    // Feathered lateral envelope so there are NEVER hard geometric edges or pole silhouettes
    float lateral = 1.0;
    if (uSheetMode < 0.5) {
      lateral = pow(clamp(ndv, 0.0, 1.0), 2.35);
    } else {
      float across = abs(vUv.x - 0.5) * 2.0;
      float edgeSoft = exp(-across * across * (3.2 + axial * 1.4)) * (1.0 - smoothstep(0.76, 1.0, across));
      lateral = edgeSoft * pow(clamp(ndv, 0.0, 1.0), 0.55);
    }

    // Gentle turbulent ionized exhaust flow scrolling downstream
    float flow = uTime * (6.2 + uThrottle * 9.0);
    float n1 = noise2D(vec2(vUv.x * 6.0 + axial * 1.8, axial * 5.2 - flow));
    float n2 = noise2D(vec2(vUv.x * 13.0 - 2.4, axial * 10.5 - flow * 1.45));
    float wisps = mix(0.62, 1.24, n1 * 0.62 + n2 * 0.38);

    // Smooth feathered nozzle launch and long graceful fade-out to exact 0% opacity
    float headFade = smoothstep(0.0, 0.065, axial);
    float tailFade = pow(max(0.0, 1.0 - axial), 1.95) * (1.0 - smoothstep(0.72, 1.0, axial));

    // Color ramp: #FFFFFF core -> #9FD0FF ice-blue -> #7B61FF violet -> 0%
    vec3 colWhite = vec3(1.0, 1.0, 1.0);       // #FFFFFF
    vec3 colIceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col = mix(colWhite, colIceBlue, smoothstep(0.02, 0.28, axial));
    col = mix(col, colViolet, smoothstep(0.28, 0.78, axial));

    // Slight bright core ribbon down centerline near the bell
    float coreHot = exp(-axial * 5.6) * (uSheetMode > 0.5 ? 1.0 : 0.75);
    float hdr = mix(0.72, 1.65, coreHot) + uIgnitionFlash * 0.75;

    float baseDensity = uSheetMode < 0.5 ? 0.52 : 0.62;
    float alpha = clamp(baseDensity * lateral * headFade * tailFade * wisps * (0.56 + 0.44 * min(1.1, uThrottle)) * wakeWeight, 0.0, 0.82);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * hdr, alpha);
  }
`

const sharedQuadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export function createDefaultProbeState() {
  return {
    throttle: 0.3,
    timeScale: 1.0,
    trackBlackHole: true,
    dishTargetAngle: null,
    dishTargetPitch: null,
    recordGlint: 0.0,
    triggerIgnition: false,
    triggerPuffMask: 0,
  }
}

export default function ProbeJP01({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  blackHolePosition = STOP_BY_ID.contact.sectionPos,
  probeStateRef: externalStateRef,
  dishRef: externalDishRef,
  scienceBoomRef: externalScienceBoomRef,
  includeKeyLights = true,
  visible = true,
  children,
}) {
  const gl = useThree((state) => state.gl)
  const rootGroupRef = useRef(null)
  const internalDishRef = useRef(null)
  const internalBoomRef = useRef(null)
  const internalStateRef = useRef(createDefaultProbeState())

  const stateRef = externalStateRef || internalStateRef

  const beaconMatRef = useRef(null)
  const beaconLightRef = useRef(null)
  const plumeGroupRef = useRef(null)
  const plumeCoreMatRef = useRef(null)
  const plumeInnerMatRef = useRef(null)
  const plumeOuterMatRef = useRef(null)
  const ionWakeGroupRef = useRef(null)
  const ionWakeShellMatRef = useRef(null)
  const ionWakeSheetAMatRef = useRef(null)
  const ionWakeSheetBMatRef = useRef(null)
  const plumeLightRef = useRef(null)
  const shockRingMeshRef = useRef(null)
  const shockRingMatRef = useRef(null)
  const streakMatRef = useRef(null)
  const streakMeshRef = useRef(null)
  const recordGlintMeshRef = useRef(null)
  const recordGlintMatRef = useRef(null)
  const trussBracingRef = useRef(null)
  const rimLightRef = useRef(null)
  const rimLightTarget = useMemo(() => new THREE.Object3D(), [])

  const puffMeshRefs = useRef([null, null, null, null])
  const puffMatRefs = useRef([null, null, null, null])

  const animClockRef = useRef({
    beaconElapsed: 0,
    plumeElapsed: 0,
    prevThrottle: 0.3,
    ignitionElapsed: 99,
    puffElapsed: [99, 99, 99, 99],
    dishAngle: 0,
    dishPitch: 0,
    servoJitterPhase: 0,
  })

  // Procedural bevelled geometries, starfield PMREM envMap, and Fresnel-rimmed materials
  const assets = useMemo(() => {
    const spineGeo = createChamferedSpineGeometry()
    const radiatorGeo = createRadiatorGeometry()
    const jp01Tex = createJp01LabelTexture()
    const { hullBumpTex, hullRoughnessTex } = createHullPanelMaps()
    const foilNormalTex = createFoilCrinkleNormalMap()
    const { dishNormalTex, dishRoughnessTex } = createBrushedRadialDishMaps()
    const recordBumpTex = createGoldenRecordTexture()

    const rawEquirect = createProceduralSpaceEnvTexture()
    const pmremGen = new THREE.PMREMGenerator(gl)
    pmremGen.compileEquirectangularShader()
    const envRT = pmremGen.fromEquirectangular(rawEquirect)
    const envTex = envRT.texture

    const busMat = new THREE.MeshPhysicalMaterial({
      color: '#192130',
      metalness: 0.88,
      roughness: 1.0,
      roughnessMap: hullRoughnessTex,
      bumpMap: hullBumpTex,
      bumpScale: 0.0085,
      clearcoat: 0.48,
      clearcoatRoughness: 0.22,
      envMap: envTex,
      envMapIntensity: 2.0,
    })
    applyProbeFresnelRim(busMat, [1.0, 0.86, 0.56], 0.58)

    const trimMat = new THREE.MeshStandardMaterial({
      color: '#46546E',
      metalness: 0.88,
      roughness: 1.0,
      roughnessMap: hullRoughnessTex,
      bumpMap: hullBumpTex,
      bumpScale: 0.004,
      envMap: envTex,
      envMapIntensity: 1.95,
    })
    applyProbeFresnelRim(trimMat, [0.95, 0.88, 0.72], 0.48)

    const dishMat = new THREE.MeshPhysicalMaterial({
      color: '#3A4252',
      metalness: 0.86,
      roughness: 1.0,
      roughnessMap: dishRoughnessTex,
      normalMap: dishNormalTex,
      normalScale: new THREE.Vector2(0.85, 0.85),
      clearcoat: 0.58,
      clearcoatRoughness: 0.18,
      envMap: envTex,
      envMapIntensity: 2.25,
      side: THREE.DoubleSide,
    })
    applyProbeFresnelRim(dishMat, [1.0, 0.89, 0.62], 0.68)

    const starWindowMat = new THREE.MeshPhysicalMaterial({
      color: '#070A12',
      metalness: 0.28,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMap: envTex,
      envMapIntensity: 1.65,
    })

    const foilMat = new THREE.MeshStandardMaterial({
      color: '#C9A24A',
      metalness: 0.95,
      roughness: 0.22,
      normalMap: foilNormalTex,
      normalScale: new THREE.Vector2(1.45, 1.45),
      envMap: envTex,
      envMapIntensity: 2.1,
    })

    const rtgBodyMat = new THREE.MeshStandardMaterial({
      color: '#222B3B',
      metalness: 0.78,
      roughness: 0.36,
      envMap: envTex,
      envMapIntensity: 1.45,
    })
    applyProbeFresnelRim(rtgBodyMat, [1.0, 0.82, 0.48], 0.45)

    const bellMat = new THREE.MeshStandardMaterial({
      color: '#080B12',
      metalness: 0.45,
      roughness: 0.72,
      envMap: envTex,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
    })

    const goldenRecordMat = new THREE.MeshPhysicalMaterial({
      color: '#DFB93E',
      metalness: 1.0,
      roughness: 0.10,
      bumpMap: recordBumpTex,
      bumpScale: 0.004,
      clearcoat: 0.55,
      clearcoatRoughness: 0.06,
      envMap: envTex,
      envMapIntensity: 2.35,
      side: THREE.DoubleSide,
    })
    applyProbeFresnelRim(goldenRecordMat, [1.0, 0.92, 0.68], 0.55)

    const jp01DecalMat = new THREE.MeshBasicMaterial({
      map: jp01Tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })

    return {
      spineGeo,
      radiatorGeo,
      jp01Tex,
      hullBumpTex,
      hullRoughnessTex,
      foilNormalTex,
      dishNormalTex,
      dishRoughnessTex,
      recordBumpTex,
      rawEquirect,
      pmremGen,
      envRT,
      busMat,
      trimMat,
      dishMat,
      starWindowMat,
      foilMat,
      rtgBodyMat,
      bellMat,
      goldenRecordMat,
      jp01DecalMat,
    }
  }, [gl])

  // Pre-build thicker diagonal truss struts along 1.2-unit Science Boom (guaranteed >= 3-4px on screen)
  const trussTransforms = useMemo(() => {
    const bays = 8
    const boomLen = 1.2
    const bayLen = boomLen / bays
    const r = 0.022
    const vertices = [
      new THREE.Vector3(0, r, 0),
      new THREE.Vector3(-r * 0.866, -r * 0.5, 0),
      new THREE.Vector3(r * 0.866, -r * 0.5, 0),
    ]
    const list = []
    const up = new THREE.Vector3(0, 1, 0)
    const pA = new THREE.Vector3()
    const pB = new THREE.Vector3()
    const mid = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()

    for (let i = 0; i < bays; i++) {
      const z0 = i * bayLen
      const z1 = (i + 1) * bayLen
      for (let face = 0; face < 3; face++) {
        const va = vertices[face]
        const vb = vertices[(face + 1) % 3]
        const even = (i + face) % 2 === 0
        pA.set(va.x, va.y, even ? z0 : z1)
        pB.set(vb.x, vb.y, even ? z1 : z0)
        mid.addVectors(pA, pB).multiplyScalar(0.5)
        dir.subVectors(pB, pA)
        const len = dir.length()
        dir.normalize()
        quat.setFromUnitVectors(up, dir)
        scl.set(1, len, 1)
        const mat = new THREE.Matrix4().compose(mid, quat, scl)
        list.push(mat)
      }
    }
    return list
  }, [])

  useEffect(() => {
    if (!trussBracingRef.current) return
    trussTransforms.forEach((mat, i) => {
      trussBracingRef.current.setMatrixAt(i, mat)
    })
    trussBracingRef.current.instanceMatrix.needsUpdate = true
  }, [trussTransforms])

  useEffect(() => {
    const iwS = ionWakeShellMatRef.current
    const iwA = ionWakeSheetAMatRef.current
    const iwB = ionWakeSheetBMatRef.current
    return () => {
      assets.spineGeo.dispose()
      assets.radiatorGeo.dispose()
      assets.jp01Tex.dispose()
      assets.hullBumpTex.dispose()
      assets.hullRoughnessTex.dispose()
      assets.foilNormalTex.dispose()
      assets.dishNormalTex.dispose()
      assets.dishRoughnessTex.dispose()
      assets.recordBumpTex.dispose()
      assets.rawEquirect.dispose()
      assets.envRT.dispose()
      assets.pmremGen.dispose()
      assets.busMat.dispose()
      assets.trimMat.dispose()
      assets.dishMat.dispose()
      assets.starWindowMat.dispose()
      assets.foilMat.dispose()
      assets.rtgBodyMat.dispose()
      assets.bellMat.dispose()
      assets.goldenRecordMat.dispose()
      assets.jp01DecalMat.dispose()
      iwS?.dispose()
      iwA?.dispose()
      iwB?.dispose()
    }
  }, [assets])

  const plumeCoreUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uLayer: { value: 0 },
    }),
    [],
  )

  const plumeInnerUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uLayer: { value: 1 },
    }),
    [],
  )

  const plumeOuterUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uLayer: { value: 2 },
    }),
    [],
  )

  const ionWakeShellUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uSheetMode: { value: 0.0 },
    }),
    [],
  )

  const ionWakeSheetAUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uSheetMode: { value: 1.0 },
    }),
    [],
  )

  const ionWakeSheetBUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uSheetMode: { value: 1.0 },
    }),
    [],
  )

  const shockRingUniforms = useMemo(
    () => ({
      uProgress: { value: 1 },
    }),
    [],
  )

  const streakUniforms = useMemo(
    () => ({
      uIntensity: { value: 0.2 },
    }),
    [],
  )

  const recordGlintUniforms = useMemo(
    () => ({
      uIntensity: { value: 0.0 },
    }),
    [],
  )

  const puffUniformsList = useMemo(
    () =>
      THRUSTER_QUADS.map(() => ({
        uLife: { value: 0 },
      })),
    [],
  )

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const ctrl = stateRef.current
    const clocks = animClockRef.current
    const timeScale = THREE.MathUtils.clamp(ctrl.timeScale ?? 1.0, 0.02, 4.0)
    const scaledDt = dt * timeScale
    const throttle = THREE.MathUtils.clamp(ctrl.throttle ?? 0.3, 0, 1.5)

    if (ctrl.triggerIgnition || (clocks.prevThrottle < 0.12 && throttle >= 0.65)) {
      ctrl.triggerIgnition = false
      clocks.ignitionElapsed = 0
    }
    clocks.prevThrottle = throttle
    clocks.ignitionElapsed += scaledDt
    clocks.beaconElapsed += scaledDt
    clocks.plumeElapsed += scaledDt

    if (ctrl.triggerPuffMask) {
      for (let i = 0; i < 4; i++) {
        if ((ctrl.triggerPuffMask & (1 << i)) !== 0) {
          clocks.puffElapsed[i] = 0
        }
      }
      ctrl.triggerPuffMask = 0
    }

    // 1. Blinking #FFB347 amber beacon (30% bloom/radius so it never glares as a yellow blob)
    const beaconMod = clocks.beaconElapsed % 5.0
    const beaconRise = THREE.MathUtils.smoothstep(beaconMod, 0.0, 0.06)
    const beaconFall = 1.0 - THREE.MathUtils.smoothstep(beaconMod, 1.10, 1.24)
    const beaconOn = beaconMod < 1.26 ? beaconRise * beaconFall : 0.0
    if (beaconMatRef.current) {
      beaconMatRef.current.emissiveIntensity = 0.024 + beaconOn * 1.14
    }
    if (beaconLightRef.current) {
      beaconLightRef.current.intensity = beaconOn * 0.135
    }

    // 2. Science Boom damped spring flex (+/- 0.01 rad over 1.5s on ignition)
    const boomEl = externalScienceBoomRef?.current || internalBoomRef.current
    if (boomEl) {
      const tIgn = clocks.ignitionElapsed
      const flex =
        tIgn < 1.5
          ? Math.sin(tIgn * 18.5) * Math.exp(-tIgn * 2.8) * 0.01 * (1 - tIgn / 1.5)
          : 0
      boomEl.rotation.x = flex
    }

    // 3. High-Gain Dish tracking (full 360 gimbal with YXZ order so concave bowl aims cleanly at Black Hole)
    const dishEl = externalDishRef?.current || internalDishRef.current
    if (dishEl && rootGroupRef.current) {
      if (dishEl.rotation.order !== 'YXZ') {
        dishEl.rotation.order = 'YXZ'
      }
      let targetYaw = ctrl.dishTargetAngle ?? 0
      let targetPitch = ctrl.dishTargetPitch ?? 0.25

      if (ctrl.dishTargetAngle === null && ctrl.trackBlackHole && blackHolePosition) {
        rootGroupRef.current.updateWorldMatrix(true, false)
        SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
        SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
        const maxSweep = ctrl.dishMaxSweep ?? Math.PI
        targetYaw = THREE.MathUtils.clamp(
          Math.atan2(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z),
          -maxSweep,
          maxSweep,
        )
        const horiz = Math.max(0.001, Math.hypot(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z))
        targetPitch = THREE.MathUtils.clamp(
          Math.atan2(SCRATCH_LOCAL_BH.y, horiz),
          -0.65,
          0.95,
        )
      }

      clocks.servoJitterPhase += scaledDt * 29.0
      const jitter =
        Math.sin(clocks.servoJitterPhase) * 0.0045 *
        THREE.MathUtils.smoothstep(Math.sin(clocks.servoJitterPhase * 0.17), 0.3, 0.9)

      const deltaYaw = Math.atan2(Math.sin(targetYaw - clocks.dishAngle), Math.cos(targetYaw - clocks.dishAngle))
      const alpha = 1 - Math.exp(-5.0 * timeScale * dt)
      clocks.dishAngle += deltaYaw * alpha
      clocks.dishPitch = THREE.MathUtils.damp(clocks.dishPitch, targetPitch, 5.0 * timeScale, dt)
      dishEl.rotation.y = clocks.dishAngle + jitter
      dishEl.rotation.x = -clocks.dishPitch + jitter * 0.5
    }

    // 4. Keep sharp gold rim light aligned from the Black Hole side in probe local space
    if (rimLightRef.current && rootGroupRef.current && blackHolePosition) {
      rootGroupRef.current.getWorldPosition(SCRATCH_WORLD_POS)
      SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
      SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
      SCRATCH_DIR.copy(SCRATCH_LOCAL_BH).normalize()
      rimLightRef.current.position.set(
        SCRATCH_DIR.x * 3.5 - 0.5,
        SCRATCH_DIR.y * 2.2 + 1.5,
        SCRATCH_DIR.z * 3.5 - 1.1,
      )
      rimLightRef.current.target = rimLightTarget
      rimLightTarget.updateMatrixWorld()
    }

    // 5. 3-Layer Thruster Plume + 0.15s ignition flash + shock ring + anamorphic streak
    const ignFlash =
      clocks.ignitionElapsed < 0.15
        ? Math.sin((clocks.ignitionElapsed / 0.15) * Math.PI)
        : 0
    const burnEase = Math.pow(Math.min(1.2, throttle), 1.35)
    const plumeScaleZ = THREE.MathUtils.lerp(0.05, 1.9, burnEase) + ignFlash * 0.65
    const plumeScaleR = THREE.MathUtils.lerp(0.50, 1.0, Math.min(1.2, throttle)) + ignFlash * 0.35

    if (plumeGroupRef.current) {
      const active = throttle > 0.01 || ignFlash > 0.01
      plumeGroupRef.current.visible = active
      plumeGroupRef.current.scale.set(plumeScaleR, plumeScaleR, plumeScaleZ)
    }

    const syncPlumeMat = (mat) => {
      if (!mat) return
      mat.uniforms.uTime.value = clocks.plumeElapsed
      mat.uniforms.uThrottle.value = throttle
      mat.uniforms.uIgnitionFlash.value = ignFlash
    }
    syncPlumeMat(plumeCoreMatRef.current)
    syncPlumeMat(plumeInnerMatRef.current)
    syncPlumeMat(plumeOuterMatRef.current)

    // 5b. Short, soft, volumetric ion wake behind bell — strictly capped to <= 15.5% of screen width
    if (ionWakeGroupRef.current && rootGroupRef.current) {
      const wakeActive = throttle > 0.02 || ignFlash > 0.02
      ionWakeGroupRef.current.visible = wakeActive
      if (wakeActive) {
        let wakeLenZ = THREE.MathUtils.lerp(1.05, 1.95, Math.min(1.0, throttle)) + ignFlash * 0.45
        const wakeRad = THREE.MathUtils.lerp(0.95, 1.32, Math.min(1.0, throttle)) + ignFlash * 0.25

        // Project bell exit and wake tip in NDC to cap horizontal/screen-space length to ~15% of viewport width
        ionWakeGroupRef.current.getWorldPosition(SCRATCH_WAKE_HEAD)
        SCRATCH_WAKE_BACK.set(0, 0, -1).applyQuaternion(rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT)).normalize()
        SCRATCH_WAKE_TAIL.copy(SCRATCH_WAKE_HEAD).addScaledVector(SCRATCH_WAKE_BACK, wakeLenZ * 1.98)

        SCRATCH_WAKE_HEAD.project(state.camera)
        SCRATCH_WAKE_TAIL.project(state.camera)
        if (SCRATCH_WAKE_HEAD.z < 1 && SCRATCH_WAKE_TAIL.z < 1) {
          const aspect = state.size.width / Math.max(1, state.size.height)
          // Screen-width fraction (full width = 2.0 NDC)
          const dxFrac = Math.abs(SCRATCH_WAKE_TAIL.x - SCRATCH_WAKE_HEAD.x) * 0.5
          const dyFrac = Math.abs(SCRATCH_WAKE_TAIL.y - SCRATCH_WAKE_HEAD.y) * 0.5 / Math.max(aspect, 0.5)
          const screenWidthFrac = Math.hypot(dxFrac, dyFrac)
          const maxWidthFrac = 0.155 // <= ~15.5% screen width cap (inside 12-18%)
          if (screenWidthFrac > maxWidthFrac) {
            wakeLenZ *= maxWidthFrac / screenWidthFrac
          }
        }
        ionWakeGroupRef.current.scale.set(wakeRad, wakeRad, Math.max(0.42, wakeLenZ))
        syncPlumeMat(ionWakeShellMatRef.current)
        syncPlumeMat(ionWakeSheetAMatRef.current)
        syncPlumeMat(ionWakeSheetBMatRef.current)
      }
    }

    if (plumeLightRef.current) {
      // Sync #88C0FF engine bounce light directly to the shock-diamond shader pulse so it washes
      // the rear radiator fin, thruster quads, and bus underside dynamically
      const shockPulseWave = 0.80 + 0.20 * Math.sin(clocks.plumeElapsed * 16.0)
      const diamondPulse = Math.pow(Math.max(0, Math.cos(clocks.plumeElapsed * 3.5)), 5.0) * 0.65
      plumeLightRef.current.intensity = throttle * (2.65 * shockPulseWave + diamondPulse * 1.45) + ignFlash * 4.8
    }

    if (shockRingMeshRef.current && shockRingMatRef.current) {
      const ringActive = clocks.ignitionElapsed < 0.22
      shockRingMeshRef.current.visible = ringActive
      if (ringActive) {
        const p = clocks.ignitionElapsed / 0.22
        shockRingMatRef.current.uniforms.uProgress.value = p
        const s = THREE.MathUtils.lerp(0.14, 0.56, p)
        shockRingMeshRef.current.scale.set(s, s, 1)
      }
    }

    if (streakMeshRef.current && streakMatRef.current) {
      const streakInt = throttle * 0.52 + ignFlash * 0.95
      streakMeshRef.current.visible = streakInt > 0.015
      streakMatRef.current.uniforms.uIntensity.value = streakInt
      streakMeshRef.current.quaternion.copy(state.camera.quaternion)
      if (rootGroupRef.current) {
        rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT).invert()
        streakMeshRef.current.quaternion.premultiply(SCRATCH_QUAT)
      }
      const wScale = 0.58 + throttle * 0.36 + ignFlash * 0.72
      streakMeshRef.current.scale.set(wScale, 1 + ignFlash * 0.42, 1)
    }

    // Golden Record crescent glint + horizontal pale-blue anamorphic streak at closest pass
    if (recordGlintMeshRef.current && recordGlintMatRef.current) {
      const rg = THREE.MathUtils.clamp(ctrl.recordGlint ?? 0, 0, 1.5)
      recordGlintMeshRef.current.visible = rg > 0.01
      if (rg > 0.01) {
        recordGlintMatRef.current.uniforms.uIntensity.value = rg * 1.25
        recordGlintMeshRef.current.quaternion.copy(state.camera.quaternion)
        if (rootGroupRef.current) {
          rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT).invert()
          recordGlintMeshRef.current.quaternion.premultiply(SCRATCH_QUAT)
        }
        recordGlintMeshRef.current.scale.set(0.75 + rg * 0.85, 0.85 + rg * 0.5, 1)
      }
    }

    // 6. Attitude Thruster Quad Puffs
    for (let i = 0; i < 4; i++) {
      clocks.puffElapsed[i] += scaledDt
      const active = clocks.puffElapsed[i] < 0.12
      const mesh = puffMeshRefs.current[i]
      const mat = puffMatRefs.current[i]
      if (mesh && mat) {
        mesh.visible = active
        if (active) {
          const life = clocks.puffElapsed[i] / 0.12
          mat.uniforms.uLife.value = life
          const stretch = 0.5 + Math.sin(life * Math.PI) * 0.75
          mesh.scale.set(1, stretch, 1)
        }
      }
    }
  })

  const bhCenter = useMemo(
    () => (Array.isArray(blackHolePosition) ? blackHolePosition : [blackHolePosition.x, blackHolePosition.y, blackHolePosition.z]),
    [blackHolePosition],
  )

  return (
    <>
      {/* Dedicated gold key light & white-crescent accent from the Black Hole disc */}
      {includeKeyLights && (
        <>
          <pointLight
            position={bhCenter}
            color="#FFD98A"
            intensity={5.4}
            distance={160}
            decay={0}
          />
          <pointLight
            position={[bhCenter[0] - 1.6, bhCenter[1] + 2.4, bhCenter[2] + 0.8]}
            color="#FFF6E4"
            intensity={3.6}
            distance={160}
            decay={0}
          />
        </>
      )}

      <group
        ref={rootGroupRef}
        name="probe-jp01"
        position={position}
        rotation={rotation}
        scale={scale}
        visible={visible}
      >
        <hemisphereLight args={['#3B4F8A', '#0A1024', 1.35]} />
        <primitive object={rimLightTarget} position={[0, 0, 0]} />
        <directionalLight
          ref={rimLightRef}
          color="#FFE3A2"
          intensity={3.6}
          position={[-2.4, 1.4, 2.2]}
        />

        {/* ============================================================
            1. CHAMFERED & BEVELLED MAIN BUS (0.55 long, 8-sided tapered)
           ============================================================ */}
        <group position={[0, 0, 0.025]} scale={[1.0, 0.70, 1.0]}>
          <group rotation={[Math.PI / 2, 0, 0]}>
            {/* Core octagonal bus */}
            <mesh material={assets.busMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.088, 0.062, 0.50, 8, 1]} />
            </mesh>
            {/* Front & rear chamfered shoulder bevel collars */}
            <mesh material={assets.trimMat} position={[0, 0.265, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.078, 0.088, 0.030, 8, 1]} />
            </mesh>
            <mesh material={assets.trimMat} position={[0, -0.265, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.062, 0.052, 0.030, 8, 1]} />
            </mesh>
            {/* Amber identification stripe (#FFB347) near nose end */}
            <mesh position={[0, 0.215, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.087, 0.085, 0.015, 8, 1]} />
              <meshStandardMaterial
                color="#FFB347"
                emissive="#FFB347"
                emissiveIntensity={0.48}
                metalness={0.5}
                roughness={0.32}
              />
            </mesh>
            {/* Gunmetal structural seam collar at bus mid-frame */}
            <mesh material={assets.trimMat} position={[0, -0.04, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.077, 0.075, 0.022, 8, 1]} />
            </mesh>
            {/* Crinkled Kapton gold thermal foil blankets wrapped cleanly on aft & mid bus panels */}
            <mesh material={assets.foilMat} position={[0, -0.155, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.0725, 0.0660, 0.125, 8, 1]} />
            </mesh>
            <mesh material={assets.foilMat} position={[0, 0.042, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.0802, 0.0772, 0.058, 8, 1]} />
            </mesh>
          </group>
        </group>

        {/* Chamfered & bevelled extruded dorsal spine ridge */}
        <mesh geometry={assets.spineGeo} material={assets.trimMat} position={[0, 0.052, 0.01]} />

        {/* Subtle "JP-01" technical hull decals oriented to read forward and upright from behind */}
        <mesh
          material={assets.jp01DecalMat}
          position={[0.078, 0.01, 0.14]}
          rotation={[0, Math.PI / 2 - 0.05, 0]}
        >
          <planeGeometry args={[0.14, 0.035]} />
        </mesh>
        <mesh
          material={assets.jp01DecalMat}
          position={[-0.078, 0.01, 0.14]}
          rotation={[0, -Math.PI / 2 + 0.05, Math.PI]}
        >
          <planeGeometry args={[0.14, 0.035]} />
        </mesh>

        {/* ============================================================
            2. BEVELLED NOSE & SENSOR CAP
           ============================================================ */}
        <group position={[0, 0, 0.35]}>
          <group scale={[1.0, 0.70, 1.0]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.busMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.025, 0.080, 0.10, 8, 1]} />
            </mesh>
          </group>
          <mesh material={assets.trimMat} position={[0, 0, 0.068]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.008, 0.018, 0.05, 12]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0, 0, 0.12]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.004, 0.007, 0.12, 8]} />
          </mesh>
          <group position={[0, 0.026, 0.004]} rotation={[-0.45, 0, 0]}>
            <mesh material={assets.trimMat}>
              <boxGeometry args={[0.048, 0.014, 0.038]} />
            </mesh>
            <mesh material={assets.starWindowMat} position={[0, 0.004, 0]}>
              <boxGeometry args={[0.038, 0.008, 0.028]} />
            </mesh>
            <mesh position={[0.009, 0.009, 0.005]}>
              <sphereGeometry args={[0.0032, 10, 10]} />
              <meshBasicMaterial color={[0.45, 1.45, 1.85]} toneMapped={false} />
            </mesh>
          </group>
        </group>

        {/* ============================================================
            3. HIGH-GAIN DISH (0.40 dia concave bowl on motorized stalk)
           ============================================================ */}
        <group position={[0, 0.066, 0.165]}>
          <mesh material={assets.trimMat} position={[0, 0.046, 0]}>
            <cylinderGeometry args={[0.019, 0.025, 0.092, 12]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0, 0.092, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.016, 0.016, 0.048, 12]} />
          </mesh>

          <group
            ref={(node) => {
              internalDishRef.current = node
              if (externalDishRef) externalDishRef.current = node
            }}
            position={[0, 0.094, 0]}
          >
            <group rotation={[Math.PI / 2, 0, 0]}>
              {/* Concave spherical dish bowl (0.40 diameter, 0.082 deep) */}
              <mesh material={assets.dishMat} position={[0, 0.284, 0]}>
                <sphereGeometry
                  args={[0.284, 40, 14, 0, Math.PI * 2, Math.PI - 0.781, 0.781]}
                />
              </mesh>
              {/* Dish bevel rim torus */}
              <mesh material={assets.trimMat} position={[0, 0.082, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.20, 0.0068, 10, 44]} />
              </mesh>
              {/* 6 rear structural ribs */}
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <group key={`rib-${i}`} rotation={[0, (i * Math.PI) / 3, 0]}>
                  <mesh material={assets.trimMat} position={[0.10, 0.038, 0]} rotation={[0, 0, 0.38]}>
                    <boxGeometry args={[0.195, 0.0065, 0.0075]} />
                  </mesh>
                </group>
              ))}
              {/* 3-strut tripod supporting center feed horn */}
              {[0, 1, 2].map((i) => (
                <group key={`strut-${i}`} rotation={[0, (i * Math.PI * 2) / 3, 0]}>
                  <mesh material={assets.trimMat} position={[0.096, 0.145, 0]} rotation={[0, 0, 0.68]}>
                    <cylinderGeometry args={[0.0045, 0.0052, 0.225, 8]} />
                  </mesh>
                </group>
              ))}
              <mesh material={assets.trimMat} position={[0, 0.215, 0]}>
                <cylinderGeometry args={[0.018, 0.013, 0.042, 14]} />
              </mesh>
              <mesh material={assets.foilMat} position={[0, 0.238, 0]}>
                <cylinderGeometry args={[0.020, 0.017, 0.010, 14]} />
              </mesh>
            </group>
          </group>
        </group>

        {/* ============================================================
            4. THICKENED SCIENCE BOOM (3-4px minimum screen thickness struts)
           ============================================================ */}
        <group
          ref={(node) => {
            internalBoomRef.current = node
            if (externalScienceBoomRef) externalScienceBoomRef.current = node
          }}
          position={[-0.072, 0.024, 0.02]}
          rotation={[0.06, -Math.PI / 2, 0.61]}
        >
          {/* Three solid longitudinal longerons (>= 3-4px on screen) */}
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.trimMat} position={[0, 0.6, 0.022]}>
              <cylinderGeometry args={[0.0085, 0.0098, 1.2, 8]} />
            </mesh>
            <mesh material={assets.trimMat} position={[-0.019, 0.6, -0.011]}>
              <cylinderGeometry args={[0.0085, 0.0098, 1.2, 8]} />
            </mesh>
            <mesh material={assets.trimMat} position={[0.019, 0.6, -0.011]}>
              <cylinderGeometry args={[0.0085, 0.0098, 1.2, 8]} />
            </mesh>
          </group>
          {/* Triangular bay rings along boom */}
          {[0.3, 0.6, 0.9].map((bz) => (
            <mesh key={`boom-ring-${bz}`} material={assets.trimMat} position={[0, 0, bz]}>
              <torusGeometry args={[0.024, 0.0055, 6, 3]} />
            </mesh>
          ))}
          {/* Thickened instanced diagonal truss bracing (zero dotted aliasing) */}
          <instancedMesh
            ref={trussBracingRef}
            args={[null, null, trussTransforms.length]}
            material={assets.trimMat}
          >
            <cylinderGeometry args={[0.0062, 0.0062, 1, 6]} />
          </instancedMesh>
          {/* Tip instrument pods wrapped in crinkled gold foil (#C9A24A) */}
          <group position={[0, 0, 1.2]}>
            <mesh material={assets.foilMat}>
              <icosahedronGeometry args={[0.042, 1]} />
            </mesh>
            <mesh material={assets.foilMat} position={[0.024, 0.018, -0.044]}>
              <boxGeometry args={[0.034, 0.028, 0.046]} />
            </mesh>
            <mesh material={assets.trimMat} position={[-0.014, 0, 0.042]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.008, 0.012, 0.040, 8]} />
            </mesh>
          </group>
        </group>

        {/* ============================================================
            5. POWER BOOM + 3 DISTINCT FINNED RTG CYLINDERS
           ============================================================ */}
        <group position={[0.058, -0.024, -0.10]} rotation={[-0.54, Math.PI * 0.72, 0.48]}>
          <mesh material={assets.trimMat} position={[0, 0, 0.31]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.013, 0.016, 0.62, 10]} />
          </mesh>
          {[0.28, 0.43, 0.58].map((zOff, idx) => (
            <group key={`rtg-${idx}`} position={[0, 0, zOff]}>
              {/* Distinct nuclear RTG cylinder + chamfered end caps */}
              <mesh material={assets.rtgBodyMat} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.036, 0.036, 0.115, 16]} />
              </mesh>
              <mesh material={assets.trimMat} position={[0, 0, 0.060]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.024, 0.036, 0.014, 16]} />
              </mesh>
              <mesh material={assets.trimMat} position={[0, 0, -0.060]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.036, 0.024, 0.014, 16]} />
              </mesh>
              {/* 8 prominent radial cooling fin blades */}
              {[0, 1, 2, 3, 4, 5, 6, 7].map((finIdx) => (
                <group key={`fin-${finIdx}`} rotation={[0, 0, (finIdx * Math.PI) / 4]}>
                  <mesh material={assets.trimMat} position={[0.044, 0, 0]}>
                    <boxGeometry args={[0.024, 0.0055, 0.098]} />
                  </mesh>
                </group>
              ))}
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.037, 0.037, 0.014, 16, 1, true]} />
                <meshStandardMaterial
                  color="#7A240A"
                  emissive="#7A240A"
                  emissiveIntensity={1.25}
                  roughness={0.55}
                />
              </mesh>
            </group>
          ))}
        </group>

        {/* ============================================================
            6. BEVELLED RADIATOR FIN (0.24 tall swept tail blade)
           ============================================================ */}
        <group position={[0, 0.038, -0.25]}>
          <mesh geometry={assets.radiatorGeo} material={assets.busMat} />
          <mesh material={assets.trimMat} position={[0, 0.12, -0.008]} rotation={[-0.55, 0, 0]}>
            <boxGeometry args={[0.012, 0.275, 0.012]} />
          </mesh>
        </group>

        {/* ============================================================
            7. GOLDEN RECORD (0.13 dia polished gold + closest-pass glint)
           ============================================================ */}
        <group position={[0.098, 0.004, 0.05]} rotation={[0, 0.045, 0]}>
          <mesh material={assets.goldenRecordMat} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.065, 0.065, 0.005, 36]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0.0028, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.009, 0.009, 0.0025, 16]} />
          </mesh>
          {RECORD_STANDOFFS.map((st, idx) => (
            <mesh
              key={`standoff-${idx}`}
              material={assets.trimMat}
              position={[-0.010, st[1], st[2]]}
              rotation={[0, 0, Math.PI / 2]}
            >
              <cylinderGeometry args={[0.0026, 0.0026, 0.022, 8]} />
            </mesh>
          ))}
          {/* Closest-approach bright flash + wide horizontal #9FD0FF anamorphic lens streak */}
          <mesh ref={recordGlintMeshRef} position={[0.008, 0, 0]} visible={false}>
            <planeGeometry args={[1.15, 0.072]} />
            <shaderMaterial
              ref={recordGlintMatRef}
              vertexShader={sharedQuadVertexShader}
              fragmentShader={recordGlintFragmentShader}
              uniforms={recordGlintUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* ============================================================
            8. AFT PROPULSION DECK, ENGINE BELL & 3-LAYER ADDITIVE PLUME
           ============================================================ */}
        <group position={[0, 0, -0.325]}>
          <group position={[0, 0, 0]} scale={[1.0, 0.70, 1.0]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.trimMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.062, 0.044, 0.15, 8, 1]} />
            </mesh>
          </group>

          <group position={[0, 0, -0.105]}>
            <mesh material={assets.bellMat} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.025, 0.048, 0.065, 24, 1, true]} />
            </mesh>
            <mesh position={[0, 0, -0.032]}>
              <torusGeometry args={[0.048, 0.0032, 8, 28]} />
              <meshStandardMaterial color="#96A4BA" metalness={0.95} roughness={0.18} />
            </mesh>

            {/* 3-Layer Additive Plume: White Core + Pale-Blue Inner Cone + Violet Outer Sheath */}
            <group ref={plumeGroupRef} position={[0, 0, -0.034]}>
              {/* Layer 0: Tight white core (#FFFFFF) with intense shock-diamond pulses */}
              <mesh position={[0, 0, -0.17]} rotation={[-Math.PI / 2, 0, 0]}>
                <coneGeometry args={[0.030, 0.34, 24, 1, true]} />
                <shaderMaterial
                  ref={plumeCoreMatRef}
                  vertexShader={plumeVertexShader}
                  fragmentShader={plumeFragmentShader}
                  uniforms={plumeCoreUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Layer 1: Pale-blue inner cone (#CFE6FF) with animated shock diamonds */}
              <mesh position={[0, 0, -0.25]} rotation={[-Math.PI / 2, 0, 0]}>
                <coneGeometry args={[0.054, 0.50, 24, 1, true]} />
                <shaderMaterial
                  ref={plumeInnerMatRef}
                  vertexShader={plumeVertexShader}
                  fragmentShader={plumeFragmentShader}
                  uniforms={plumeInnerUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Layer 2: Faint violet outer sheath (#7B61FF) */}
              <mesh position={[0, 0, -0.32]} rotation={[-Math.PI / 2, 0, 0]}>
                <coneGeometry args={[0.086, 0.64, 24, 1, true]} />
                <shaderMaterial
                  ref={plumeOuterMatRef}
                  vertexShader={plumeVertexShader}
                  fragmentShader={plumeFragmentShader}
                  uniforms={plumeOuterUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>

            {/* Fixed dynamic #88C0FF engine bounce light behind bell washing fin, quads & bus underside */}
            <pointLight
              ref={plumeLightRef}
              color="#88C0FF"
              intensity={0.55}
              distance={3.8}
              decay={1.6}
              position={[0, 0, -0.11]}
            />

            <mesh ref={shockRingMeshRef} position={[0, 0, -0.036]} visible={false}>
              <planeGeometry args={[1, 1]} />
              <shaderMaterial
                ref={shockRingMatRef}
                vertexShader={sharedQuadVertexShader}
                fragmentShader={shockRingFragmentShader}
                uniforms={shockRingUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            {/* Short, soft, volumetric ion wake behind bell (#FFFFFF -> #9FD0FF -> #7B61FF -> 0%, capped ~12-18% screen width) */}
            <group ref={ionWakeGroupRef} position={[0, 0, -0.036]}>
              {/* Outer tapered volumetric wake envelope (zero hard silhouette) */}
              <mesh position={[0, 0, -0.62]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.044, 0.215, 1.24, 24, 1, true]} />
                <shaderMaterial
                  ref={ionWakeShellMatRef}
                  vertexShader={ionWakeVertexShader}
                  fragmentShader={ionWakeFragmentShader}
                  uniforms={ionWakeShellUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Soft crossed axial ribbon A */}
              <mesh position={[0, 0, -0.62]} rotation={[Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.26, 1.24]} />
                <shaderMaterial
                  ref={ionWakeSheetAMatRef}
                  vertexShader={ionWakeVertexShader}
                  fragmentShader={ionWakeFragmentShader}
                  uniforms={ionWakeSheetAUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Soft crossed axial ribbon B */}
              <mesh position={[0, 0, -0.62]} rotation={[Math.PI / 2, Math.PI / 2, 0]}>
                <planeGeometry args={[0.26, 1.24]} />
                <shaderMaterial
                  ref={ionWakeSheetBMatRef}
                  vertexShader={ionWakeVertexShader}
                  fragmentShader={ionWakeFragmentShader}
                  uniforms={ionWakeSheetBUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>

            {/* Wide horizontal #9FD0FF anamorphic thruster lens flare */}
            <mesh ref={streakMeshRef} position={[0, 0, -0.048]} visible={false}>
              <planeGeometry args={[1.38, 0.056]} />
              <shaderMaterial
                ref={streakMatRef}
                vertexShader={sharedQuadVertexShader}
                fragmentShader={streakFragmentShader}
                uniforms={streakUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
          </group>

          <mesh position={[0.038, 0.025, -0.04]}>
            <sphereGeometry args={[0.0042, 8, 8]} />
            <meshBasicMaterial color={[0.35, 1.15, 1.85]} toneMapped={false} />
          </mesh>
        </group>

        {/* 4 attitude-thruster quad clusters & 0.12s white-blue additive jet puffs */}
        {THRUSTER_QUADS.map((quad, i) => {
          SCRATCH_DIR.set(quad.dir[0], quad.dir[1], quad.dir[2]).normalize()
          SCRATCH_QUAT.setFromUnitVectors(SCRATCH_AXIS_Y, SCRATCH_DIR)
          const qRot = new THREE.Euler().setFromQuaternion(SCRATCH_QUAT)
          const qAngle = Math.atan2(quad.pos[1], quad.pos[0])
          return (
            <group key={`quad-${i}`} position={quad.pos}>
              <mesh material={assets.trimMat} rotation={[0, 0, qAngle]}>
                <boxGeometry args={[0.018, 0.014, 0.020]} />
              </mesh>
              <mesh material={assets.trimMat} position={[quad.dir[0] * 0.010, quad.dir[1] * 0.010, 0]} rotation={qRot}>
                <cylinderGeometry args={[0.0024, 0.0038, 0.009, 6]} />
              </mesh>
              <mesh
                ref={(el) => {
                  puffMeshRefs.current[i] = el
                }}
                visible={false}
                position={[quad.dir[0] * 0.052, quad.dir[1] * 0.052, 0]}
                rotation={qRot}
              >
                <cylinderGeometry args={[0.018, 0.003, 0.095, 10, 1, true]} />
                <shaderMaterial
                  ref={(el) => {
                    puffMatRefs.current[i] = el
                  }}
                  vertexShader={plumeVertexShader}
                  fragmentShader={puffFragmentShader}
                  uniforms={puffUniformsList[i]}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>
          )
        })}

        {/* ============================================================
            9. AMBER BEACON (#FFB347 blinking 1.2s ON every 5.0s, crisp 30% size)
           ============================================================ */}
        <group position={[0, 0.072, -0.08]}>
          <mesh>
            <sphereGeometry args={[0.002, 10, 10]} />
            <meshStandardMaterial
              ref={beaconMatRef}
              color="#FFB347"
              emissive="#FFB347"
              emissiveIntensity={0.03}
              toneMapped={false}
            />
          </mesh>
          <pointLight
            ref={beaconLightRef}
            color="#FFB347"
            intensity={0}
            distance={0.5}
            decay={2}
          />
        </group>

        {children}
      </group>
    </>
  )
}
