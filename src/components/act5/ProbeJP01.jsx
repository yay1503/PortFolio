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

// Quad attitude-thruster positions tucked cleanly around the wide rear transom & shoulder chines
const THRUSTER_QUADS = [
  { pos: [0.32, 0.052, -0.44], dir: [0.78, 0.62, 0] },
  { pos: [-0.32, 0.052, -0.44], dir: [-0.78, 0.62, 0] },
  { pos: [-0.30, -0.048, -0.46], dir: [-0.78, -0.62, 0] },
  { pos: [0.30, -0.048, -0.46], dir: [0.78, -0.62, 0] },
]

// Twin side-by-side ion thruster nacelle offsets on the wide rear transom
const NACELLE_OFFSETS = [-0.165, 0.165]

// ---------------------------------------------------------------------------
// Sculpted Interstellar Ranger-Class Lifting-Body Geometries
// ---------------------------------------------------------------------------

// Planform upper lifting-body fuselage (~1.20 long, 0.68 rear width, tapered hex wedge nose)
function createRangerHullGeo() {
  const shape = new THREE.Shape()
  // Viewed from +Y looking down: x = hull width, y maps to +Z after rotateX(-PI/2)
  shape.moveTo(-0.34, -0.58)  // rear port corner
  shape.lineTo(0.34, -0.58)   // rear starboard corner
  shape.lineTo(0.36, -0.18)   // wide rear shoulder chine
  shape.lineTo(0.28, 0.18)    // mid-forward cheek taper
  shape.lineTo(0.145, 0.50)   // chiseled nose cheek
  shape.lineTo(0.058, 0.61)   // flat stealth nose prow
  shape.lineTo(-0.058, 0.61)
  shape.lineTo(-0.145, 0.50)
  shape.lineTo(-0.28, 0.18)
  shape.lineTo(-0.36, -0.18)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.105,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.024,
    bevelSegments: 2,
  })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, 0.0525, 0)
  // Taper nose smoothly thinner vertically while giving rear hull commanding thickness
  const pos = geom.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const noseT = THREE.MathUtils.clamp((z - 0.08) / 0.56, 0, 1)
    const flankT = THREE.MathUtils.clamp((Math.abs(x) - 0.16) / 0.22, 0, 1)
    const vScale = THREE.MathUtils.lerp(1.0, 0.54, noseT * noseT) * THREE.MathUtils.lerp(1.0, 0.68, flankT)
    // Gentle nose droop & dorsal crown
    const crown = y > 0 ? (1.0 - noseT * 0.6) * 0.018 * (1.0 - flankT) : 0
    pos.setY(i, y * vScale + crown - noseT * 0.016)
  }
  geom.computeVertexNormals()
  return geom
}

// Raised faceted dorsal cockpit/spine carapace merging smoothly into rear transom
function createDorsalSpineGeo() {
  const shape = new THREE.Shape()
  shape.moveTo(-0.21, -0.56)
  shape.lineTo(0.21, -0.56)
  shape.lineTo(0.20, -0.08)
  shape.lineTo(0.14, 0.24)
  shape.lineTo(0.082, 0.43)
  shape.lineTo(-0.082, 0.43)
  shape.lineTo(-0.14, 0.24)
  shape.lineTo(-0.20, -0.08)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.064,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.028,
    bevelSegments: 2,
  })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, 0.064, 0)
  const pos = geom.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const fwdT = THREE.MathUtils.clamp((z - 0.12) / 0.34, 0, 1)
    pos.setY(i, y * THREE.MathUtils.lerp(1.0, 0.38, fwdT) + 0.036)
  }
  geom.computeVertexNormals()
  return geom
}

// Thick, beveled swept delta wing (~32° sweepback, side = +1 starboard, -1 port)
function createDeltaWingGeo(side) {
  const shape = new THREE.Shape()
  // Root sits recessed inside shoulder chine; sweeps back cleanly at ~32°
  shape.moveTo(side * 0.19, 0.25)
  shape.lineTo(side * 0.56, -0.18)
  shape.lineTo(side * 0.60, -0.45)
  shape.lineTo(side * 0.44, -0.56)
  shape.lineTo(side * 0.20, -0.54)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.044,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.014,
    bevelSegments: 2,
  })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, 0.022, 0)

  // Airfoil taper: thicker at root, razor-sleek at outer tip with gentle anhedral droop
  const pos = geom.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const spanT = THREE.MathUtils.clamp((Math.abs(x) - 0.20) / 0.40, 0, 1)
    const chordT = THREE.MathUtils.clamp((z + 0.56) / 0.80, 0, 1)
    const thickness = THREE.MathUtils.lerp(1.12, 0.42, spanT) * THREE.MathUtils.lerp(0.85, 1.0, Math.sin(chordT * Math.PI))
    const droop = -spanT * spanT * 0.052
    pos.setY(i, y * thickness + droop - 0.008)
  }
  geom.computeVertexNormals()
  return geom
}

// Cantilevered downturned stealth wingtip / finlet (side = +1 or -1)
function createWingletGeo(side) {
  const shape = new THREE.Shape()
  shape.moveTo(0.0, 0.0)
  shape.lineTo(-0.24, -0.02)
  shape.lineTo(-0.34, -0.115)
  shape.lineTo(-0.18, -0.115)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
  })
  geom.translate(0, 0, -0.008)
  geom.rotateY(-Math.PI / 2)
  geom.rotateZ(side * 0.36)
  geom.computeVertexNormals()
  return geom
}

// Dark ceramic heat-shield belly plate mirroring lifting-body planform
function createHeatShieldGeo() {
  const shape = new THREE.Shape()
  shape.moveTo(-0.31, -0.55)
  shape.lineTo(0.31, -0.55)
  shape.lineTo(0.33, -0.16)
  shape.lineTo(0.25, 0.19)
  shape.lineTo(0.13, 0.48)
  shape.lineTo(0.05, 0.58)
  shape.lineTo(-0.05, 0.58)
  shape.lineTo(-0.13, 0.48)
  shape.lineTo(-0.25, 0.19)
  shape.lineTo(-0.33, -0.16)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.008,
    bevelSegments: 1,
  })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, -0.074, 0)
  geom.computeVertexNormals()
  return geom
}

// ---------------------------------------------------------------------------
// Deterministic Procedural PBR Micro-Detail Textures (512x512, zero external assets)
// ---------------------------------------------------------------------------
function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function createJp01LabelTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 512, 128)

  ctx.strokeStyle = 'rgba(207, 230, 255, 0.48)'
  ctx.lineWidth = 3
  ctx.strokeRect(16, 20, 480, 88)

  ctx.fillStyle = 'rgba(232, 236, 244, 0.86)'
  ctx.font = '700 66px "JetBrains Mono", "Consolas", monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('JP-01', 256, 66)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

function createArmorPanelMaps() {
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
  bCtx.fillStyle = 'rgb(184, 184, 184)'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(90, 90, 90)'
  rCtx.fillRect(0, 0, size, size)

  const cols = 8
  const rows = 8
  const cellW = size / cols
  const cellH = size / rows

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cellW
      const y = r * cellH
      const panelHeight = Math.round(166 + rng() * 36)
      const panelRough = Math.round(68 + rng() * 52) // 0.27 -> 0.47 satin gunmetal micro-variation

      bCtx.fillStyle = `rgb(${panelHeight}, ${panelHeight}, ${panelHeight})`
      bCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4)

      rCtx.fillStyle = `rgb(${panelRough}, ${panelRough}, ${panelRough})`
      rCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4)

      // Occasional recessed service hatch
      if (rng() > 0.52) {
        const hw = Math.round(cellW * (0.34 + rng() * 0.24))
        const hh = Math.round(cellH * (0.30 + rng() * 0.24))
        const hx = Math.round(x + (cellW - hw) * (0.28 + rng() * 0.44))
        const hy = Math.round(y + (cellH - hh) * (0.28 + rng() * 0.44))
        const hatchRough = Math.round(62 + rng() * 48)
        bCtx.strokeStyle = 'rgb(52, 52, 52)'
        bCtx.lineWidth = 2.5
        bCtx.strokeRect(hx, hy, hw, hh)
        rCtx.fillStyle = `rgb(${hatchRough}, ${hatchRough}, ${hatchRough})`
        rCtx.fillRect(hx + 1, hy + 1, hw - 2, hh - 2)
      }

      // Recessed panel seam lines + bevel highlight lip
      bCtx.strokeStyle = 'rgb(36, 36, 36)'
      bCtx.lineWidth = 3
      bCtx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1)
      bCtx.strokeStyle = 'rgb(232, 232, 232)'
      bCtx.lineWidth = 1
      bCtx.strokeRect(x + 3.5, y + 3.5, cellW - 7, cellH - 7)

      rCtx.strokeStyle = 'rgb(172, 172, 172)'
      rCtx.lineWidth = 3
      rCtx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1)

      // Corner fastener rivets
      bCtx.fillStyle = 'rgb(84, 84, 84)'
      const pad = 7
      bCtx.fillRect(x + pad, y + pad, 2.5, 2.5)
      bCtx.fillRect(x + cellW - pad - 2.5, y + pad, 2.5, 2.5)
      bCtx.fillRect(x + pad, y + cellH - pad - 2.5, 2.5, 2.5)
      bCtx.fillRect(x + cellW - pad - 2.5, y + cellH - pad - 2.5, 2.5, 2.5)
    }
  }

  for (let i = 0; i < 1100; i++) {
    const gx = Math.floor(rng() * size)
    const gy = Math.floor(rng() * size)
    const gw = 5 + Math.floor(rng() * 20)
    const bv = rng() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'
    bCtx.fillStyle = bv
    bCtx.fillRect(gx, gy, gw, 1)
    rCtx.fillStyle = bv
    rCtx.fillRect(gx, gy, gw, 1)
  }

  const hullBumpTex = new THREE.CanvasTexture(bumpCanvas)
  hullBumpTex.wrapS = THREE.RepeatWrapping
  hullBumpTex.wrapT = THREE.RepeatWrapping
  hullBumpTex.repeat.set(1.6, 1.6)
  hullBumpTex.anisotropy = 4
  hullBumpTex.needsUpdate = true

  const hullRoughnessTex = new THREE.CanvasTexture(roughCanvas)
  hullRoughnessTex.wrapS = THREE.RepeatWrapping
  hullRoughnessTex.wrapT = THREE.RepeatWrapping
  hullRoughnessTex.repeat.set(1.6, 1.6)
  hullRoughnessTex.anisotropy = 4
  hullRoughnessTex.needsUpdate = true

  return { hullBumpTex, hullRoughnessTex }
}

// 512x512 dark ceramic TPS thermal-tile belly map (#0A0D13 staggered tiles)
function createThermalTileMaps() {
  const size = 512
  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = size
  bumpCanvas.height = size
  const bCtx = bumpCanvas.getContext('2d')

  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = size
  roughCanvas.height = size
  const rCtx = roughCanvas.getContext('2d')

  const rng = createRng(331188)
  bCtx.fillStyle = 'rgb(42, 42, 42)'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(185, 185, 185)'
  rCtx.fillRect(0, 0, size, size)

  const tileW = 32
  const tileH = 24
  for (let row = 0; row < size / tileH + 1; row++) {
    const offset = (row % 2) * (tileW / 2)
    for (let col = -1; col < size / tileW + 1; col++) {
      const x = col * tileW + offset
      const y = row * tileH
      const hVal = Math.round(160 + rng() * 52)
      const rVal = Math.round(138 + rng() * 68)
      bCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`
      bCtx.fillRect(x + 1.5, y + 1.5, tileW - 3, tileH - 3)
      rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`
      rCtx.fillRect(x + 1.5, y + 1.5, tileW - 3, tileH - 3)
    }
  }

  const tileBumpTex = new THREE.CanvasTexture(bumpCanvas)
  tileBumpTex.wrapS = THREE.RepeatWrapping
  tileBumpTex.wrapT = THREE.RepeatWrapping
  tileBumpTex.repeat.set(1.8, 2.2)
  tileBumpTex.anisotropy = 4
  tileBumpTex.needsUpdate = true

  const tileRoughTex = new THREE.CanvasTexture(roughCanvas)
  tileRoughTex.wrapS = THREE.RepeatWrapping
  tileRoughTex.wrapT = THREE.RepeatWrapping
  tileRoughTex.repeat.set(1.8, 2.2)
  tileRoughTex.anisotropy = 4
  tileRoughTex.needsUpdate = true

  return { tileBumpTex, tileRoughTex }
}

// 512x512 Crinkled Kapton Gold Foil faceted Voronoi normal map
function createFoilCrinkleNormalMap() {
  const size = 256
  const cells = 14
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
          const dist = Math.hypot(gx - px, gy - py)
          if (dist < d1) {
            d2 = d1
            d1 = dist
            cellTilt = ((nx * 73856093 ^ ny * 19349663) & 255) / 255.0
          } else if (dist < d2) {
            d2 = dist
          }
        }
      }
      const ridge = Math.min(1, (d2 - d1) * 1.9)
      heights[y * size + x] = ridge * 0.72 + cellTilt * 0.28
    }
  }

  const data = new Uint8Array(size * size * 4)
  const strength = 5.2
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

function createBrushedRadialDishMaps() {
  const size = 256
  const half = size * 0.5
  const heights = new Float32Array(size * size)
  const roughData = new Uint8Array(size * size * 4)

  for (let y = 0; y < size; y++) {
    const dy = (y - half) / half
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half
      const r = Math.hypot(dx, dy)
      const theta = Math.atan2(dy, dx)
      const rings = Math.sin(r * 140.0) * 0.35 + Math.sin(r * 280.0 + 1.3) * 0.20
      const sector = Math.abs(Math.sin(theta * 3.0))
      const seam = sector < 0.036 ? -0.6 * (1.0 - sector / 0.036) : 0.0
      heights[y * size + x] = 0.5 + rings * 0.25 + seam * 0.45
      const roughVal = Math.max(48, Math.min(138, Math.round((0.22 + rings * 0.04 + r * 0.06) * 255)))
      const rIdx = (y * size + x) * 4
      roughData[rIdx] = roughVal
      roughData[rIdx + 1] = roughVal
      roughData[rIdx + 2] = roughVal
      roughData[rIdx + 3] = 255
    }
  }

  const normData = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1)
    const yp = Math.min(size - 1, y + 1)
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1)
      const xp = Math.min(size - 1, x + 1)
      const dX = (heights[y * size + xp] - heights[y * size + xm]) * 2.6
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * 2.6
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

function createProceduralSpaceEnvTexture() {
  const w = 256
  const h = 128
  const data = new Uint8Array(w * h * 4)
  const rng = createRng(48151623)

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1)
    const elev = (v - 0.5) * Math.PI
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      const az = u * Math.PI * 2
      const idx = (y * w + x) * 4
      const skyMix = Math.max(0, Math.sin(elev) * 0.5 + 0.5)
      let r = 14 + skyMix * 36
      let g = 22 + skyMix * 56
      let b = 48 + skyMix * 112

      const horizonBand = Math.exp(-Math.pow((elev - 0.06) / 0.25, 2))
      const frontAz = Math.max(0, Math.cos(az - 0.55))
      const goldBand = horizonBand * Math.pow(frontAz, 1.55)
      r += goldBand * 245
      g += goldBand * 188
      b += goldBand * 98

      const specAz = Math.pow(Math.max(0, Math.cos(az - 1.05)), 9)
      const specEl = Math.exp(-Math.pow((elev - 0.28) / 0.16, 2))
      const glint = specAz * specEl
      r += glint * 255
      g += glint * 242
      b += glint * 214

      const counterAz = Math.pow(Math.max(0, Math.cos(az - 3.9)), 2.2) * Math.exp(-elev * elev * 1.4)
      r += counterAz * 58
      g += counterAz * 46
      b += counterAz * 124

      data[idx] = Math.min(255, Math.round(r))
      data[idx + 1] = Math.min(255, Math.round(g))
      data[idx + 2] = Math.min(255, Math.round(b))
      data[idx + 3] = 255
    }
  }

  for (let s = 0; s < 280; s++) {
    const sx = Math.floor(rng() * w)
    const sy = Math.floor(rng() * h)
    const idx = (sy * w + sx) * 4
    const bright = 140 + Math.floor(rng() * 115)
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
  const size = 128
  const data = new Uint8Array(size * size * 4)
  const half = size * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = (x - half) / half
      const dy = (y - half) / half
      const r = Math.hypot(dx, dy)
      const angle = Math.atan2(dy, dx)
      const grooves = r > 0.22 && r < 0.95 ? 0.55 + 0.38 * Math.sin(r * 130.0) + 0.07 * Math.sin(angle * 4.0) : 0.78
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

function applyProbeFresnelRim(material, rimColorRgb, intensity) {
  material.customProgramCacheKey = () => `ranger-fresnel-${rimColorRgb.join('-')}-${intensity}`
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 probeFView = normalize(vViewPosition);
      float probeFNdv = clamp(abs(dot(normalize(vNormal), probeFView)), 0.0, 1.0);
      float probeFRim = pow(1.0 - probeFNdv, 2.55);
      gl_FragColor.rgb += vec3(${rimColorRgb[0].toFixed(3)}, ${rimColorRgb[1].toFixed(3)}, ${rimColorRgb[2].toFixed(3)}) * probeFRim * ${intensity.toFixed(3)};
      #include <dithering_fragment>
      `,
    )
  }
}

// ---------------------------------------------------------------------------
// Twin Ion Thruster & Volumetric Wake Shaders (WebGL2-safe, zero reserved words)
// ---------------------------------------------------------------------------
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

    float rimPow = uLayer < 0.5 ? 1.3 : (uLayer < 1.5 ? 1.75 : 2.35);
    float rimSoft = pow(clamp(ndv, 0.0, 1.0), rimPow);

    float flow = uTime * (12.0 + uThrottle * 16.0);
    float n1 = noise2D(vec2(vUv.x * 8.0, axial * 7.2 - flow));
    float n2 = noise2D(vec2(vUv.x * 16.0 + 3.7, axial * 14.0 - flow * 1.4));
    float streakNoise = mix(0.76, 1.24, n1 * 0.62 + n2 * 0.38);

    float headFade = smoothstep(0.0, 0.045, axial);
    float tailExp = uLayer < 0.5 ? 1.85 : (uLayer < 1.5 ? 1.48 : 2.05);
    float tailFade = pow(max(0.0, 1.0 - axial), tailExp);

    float pulseFreq = mix(16.0, 34.0, smoothstep(0.35, 1.6, uThrottle));
    float pulseWave = 0.78 + 0.22 * sin(uTime * pulseFreq - axial * 10.0);
    float diamondFreq = mix(18.0, 36.0, smoothstep(0.0, 1.6, uThrottle));
    float diamondSpeed = mix(3.8, 12.5, smoothstep(0.35, 1.6, uThrottle));
    float diamondWave = max(0.0, cos(axial * diamondFreq - uTime * diamondSpeed));
    float shockDiamonds = pow(diamondWave, mix(5.2, 3.6, smoothstep(0.35, 1.6, uThrottle))) * (1.0 - smoothstep(0.10, 0.88, axial)) * pulseWave;

    float plumeWeight = smoothstep(0.01, 0.08, uThrottle + uIgnitionFlash);

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colIceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col;
    float alpha;
    float bloomBoost;

    if (uLayer < 0.5) {
      float baseCore = (0.58 + 1.08 * uThrottle + 1.8 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      float diamondCore = shockDiamonds * (1.05 + 1.4 * uThrottle + 1.5 * uIgnitionFlash) * rimSoft;
      col = mix(colIceBlue, colWhite, 0.82 + 0.18 * exp(-axial * 3.5));
      alpha = clamp((baseCore + diamondCore) * 0.96, 0.0, 1.0);
      bloomBoost = 1.9 + uThrottle * 1.15 + uIgnitionFlash * 1.8;
    } else if (uLayer < 1.5) {
      float innerBody = (0.46 + 0.92 * uThrottle + 1.2 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      float diamondInner = shockDiamonds * (0.76 + 1.18 * uThrottle) * rimSoft;
      col = mix(colIceBlue, colWhite, clamp(shockDiamonds * 0.45 + exp(-axial * 6.0) * 0.32, 0.0, 1.0));
      alpha = clamp((innerBody + diamondInner) * 0.65, 0.0, 0.88);
      bloomBoost = 1.45 + uThrottle * 0.72 + uIgnitionFlash * 1.1;
    } else {
      float sheathBody = (0.30 + 0.64 * uThrottle + 0.9 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
      col = mix(colViolet, colIceBlue, 0.20 + 0.35 * uIgnitionFlash);
      alpha = clamp(sheathBody * 0.28, 0.0, 0.36);
      bloomBoost = 1.2;
    }

    gl_FragColor = vec4(col * bloomBoost, alpha * plumeWeight);
  }
`

const ionWakeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uIgnitionFlash;
  uniform float uSheetMode;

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

    float axial = clamp(1.0 - vUv.y, 0.0, 1.0);
    if (axial >= 0.995) discard;

    vec3 viewDir = normalize(vViewPos);
    float ndv = abs(dot(normalize(vNormalView), viewDir));

    float lateral = 1.0;
    if (uSheetMode < 0.5) {
      lateral = pow(clamp(ndv, 0.0, 1.0), 2.35);
    } else {
      float across = abs(vUv.x - 0.5) * 2.0;
      float edgeSoft = exp(-across * across * (3.2 + axial * 1.4)) * (1.0 - smoothstep(0.76, 1.0, across));
      lateral = edgeSoft * pow(clamp(ndv, 0.0, 1.0), 0.55);
    }

    float flow = uTime * (6.2 + uThrottle * 9.0);
    float n1 = noise2D(vec2(vUv.x * 6.0 + axial * 1.8, axial * 5.2 - flow));
    float n2 = noise2D(vec2(vUv.x * 13.0 - 2.4, axial * 10.5 - flow * 1.45));
    float wisps = mix(0.62, 1.24, n1 * 0.62 + n2 * 0.38);

    float headFade = smoothstep(0.0, 0.065, axial);
    float tailFade = pow(max(0.0, 1.0 - axial), 1.95) * (1.0 - smoothstep(0.72, 1.0, axial));

    vec3 colWhite = vec3(1.0, 1.0, 1.0);       // #FFFFFF
    vec3 colIceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col = mix(colWhite, colIceBlue, smoothstep(0.02, 0.28, axial));
    col = mix(col, colViolet, smoothstep(0.28, 0.78, axial));

    float coreHot = exp(-axial * 5.6) * (uSheetMode > 0.5 ? 1.0 : 0.75);
    float hdr = mix(0.72, 1.65, coreHot) + uIgnitionFlash * 0.75;

    float baseDensity = uSheetMode < 0.5 ? 0.50 : 0.58;
    float alpha = clamp(baseDensity * lateral * headFade * tailFade * wisps * (0.56 + 0.44 * min(1.1, uThrottle)) * wakeWeight, 0.0, 0.80);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * hdr, alpha);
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
    vec3 col = mix(vec3(0.812, 0.902, 1.0), vec3(1.0), 1.0 - uProgress);
    gl_FragColor = vec4(col * 2.4, band * fade);
  }
`

const recordGlintFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float horiz = exp(-d.x * d.x * 3.4) * exp(-d.y * d.y * 44.0);
    float r2 = d.x * d.x * 26.0 + d.y * d.y * 22.0;
    float flash = exp(-r2) + exp(-r2 * 5.0) * 1.45;
    float alpha = clamp((horiz * 0.85 + flash * 0.98) * clamp(uIntensity, 0.0, 1.35), 0.0, 1.0);
    if (alpha <= 0.004) discard;
    vec3 col = mix(vec3(0.624, 0.816, 1.0), vec3(1.0, 0.945, 0.78), clamp(flash * 0.82, 0.0, 1.0));
    col = mix(col, vec3(1.0), exp(-r2 * 6.5));
    gl_FragColor = vec4(col * 2.5, alpha);
  }
`

const streakFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float horiz = exp(-d.x * d.x * 3.2);
    float vert = exp(-d.y * d.y * 46.0);
    float core = exp(-(d.x * d.x * 22.0 + d.y * d.y * 46.0));
    float halo = exp(-(d.x * d.x * 4.5 + d.y * d.y * 9.0)) * 0.14;
    float alpha = clamp((horiz * vert * 0.70 + core * 0.88 + halo) * clamp(uIntensity, 0.0, 1.25), 0.0, 1.0);
    if (alpha <= 0.004) discard;
    vec3 col = mix(vec3(0.482, 0.380, 1.0), vec3(0.624, 0.816, 1.0), 0.55 + horiz * 0.45);
    col = mix(col, vec3(1.0), core * 0.88);
    gl_FragColor = vec4(col * 2.05, alpha);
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
  bodyVisibleRef,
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
  const plumeGroupRefs = useRef([null, null])
  const plumeCoreMatRefs = useRef([null, null])
  const plumeInnerMatRefs = useRef([null, null])
  const plumeOuterMatRefs = useRef([null, null])
  const ionWakeGroupRefs = useRef([null, null])
  const ionWakeShellMatRefs = useRef([null, null])
  const ionWakeSheetAMatRefs = useRef([null, null])
  const ionWakeSheetBMatRefs = useRef([null, null])
  const plumeLightRef = useRef(null)
  const shockRingMeshRef = useRef(null)
  const shockRingMatRef = useRef(null)
  const streakMatRef = useRef(null)
  const streakMeshRef = useRef(null)
  const recordGlintMeshRef = useRef(null)
  const recordGlintMatRef = useRef(null)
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

  // Sculpted lifting-body geometries, procedural PBR armor & ceramic heat-shield maps, IBL envMap
  const assets = useMemo(() => {
    const hullGeo = createRangerHullGeo()
    const spineGeo = createDorsalSpineGeo()
    const wingRightGeo = createDeltaWingGeo(1)
    const wingLeftGeo = createDeltaWingGeo(-1)
    const wingletRightGeo = createWingletGeo(1)
    const wingletLeftGeo = createWingletGeo(-1)
    const heatShieldGeo = createHeatShieldGeo()

    const jp01Tex = createJp01LabelTexture()
    const { hullBumpTex, hullRoughnessTex } = createArmorPanelMaps()
    const { tileBumpTex, tileRoughTex } = createThermalTileMaps()
    const foilNormalTex = createFoilCrinkleNormalMap()
    const { dishNormalTex, dishRoughnessTex } = createBrushedRadialDishMaps()
    const recordBumpTex = createGoldenRecordTexture()

    const rawEquirect = createProceduralSpaceEnvTexture()
    const pmremGen = new THREE.PMREMGenerator(gl)
    pmremGen.compileEquirectangularShader()
    const envRT = pmremGen.fromEquirectangular(rawEquirect)
    const envTex = envRT.texture

    // Satin gunmetal lifting-body armor (#131822) with crisp panel bump & micro-roughness
    const armorMat = new THREE.MeshPhysicalMaterial({
      color: '#131822',
      metalness: 0.86,
      roughness: 1.0,
      roughnessMap: hullRoughnessTex,
      bumpMap: hullBumpTex,
      bumpScale: 0.010,
      clearcoat: 0.42,
      clearcoatRoughness: 0.24,
      envMap: envTex,
      envMapIntensity: 2.35,
    })
    applyProbeFresnelRim(armorMat, [0.85, 0.90, 1.0], 0.72)

    // Beveled titanium structural trim (#2E3748) catching bright gold/blue key rims
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: '#2E3748',
      metalness: 0.90,
      roughness: 1.0,
      roughnessMap: hullRoughnessTex,
      bumpMap: hullBumpTex,
      bumpScale: 0.005,
      envMap: envTex,
      envMapIntensity: 2.25,
    })
    applyProbeFresnelRim(titaniumMat, [1.0, 0.88, 0.64], 0.62)

    // Dark ceramic TPS thermal-tile belly (#0A0D13)
    const heatShieldMat = new THREE.MeshStandardMaterial({
      color: '#0A0D13',
      metalness: 0.22,
      roughness: 1.0,
      roughnessMap: tileRoughTex,
      bumpMap: tileBumpTex,
      bumpScale: 0.012,
      envMap: envTex,
      envMapIntensity: 0.95,
    })

    // Glossy recessed cockpit canopy (#050811) with faint cyan instrument bounce
    const canopyGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#050811',
      emissive: '#0B3B5A',
      emissiveIntensity: 0.55,
      metalness: 0.35,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMap: envTex,
      envMapIntensity: 2.1,
    })

    const dishMat = new THREE.MeshPhysicalMaterial({
      color: '#3A4252',
      metalness: 0.88,
      roughness: 1.0,
      roughnessMap: dishRoughnessTex,
      normalMap: dishNormalTex,
      normalScale: new THREE.Vector2(0.85, 0.85),
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
      envMap: envTex,
      envMapIntensity: 2.4,
      side: THREE.DoubleSide,
    })
    applyProbeFresnelRim(dishMat, [1.0, 0.89, 0.62], 0.72)

    const foilMat = new THREE.MeshStandardMaterial({
      color: '#C9A24A',
      metalness: 0.95,
      roughness: 0.22,
      normalMap: foilNormalTex,
      normalScale: new THREE.Vector2(1.4, 1.4),
      envMap: envTex,
      envMapIntensity: 2.2,
    })

    const nacelleInnerMat = new THREE.MeshStandardMaterial({
      color: '#030406',
      emissive: '#FF9B54',
      emissiveIntensity: 0.0,
      metalness: 0.38,
      roughness: 0.82,
      envMap: envTex,
      envMapIntensity: 0.6,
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
      envMapIntensity: 2.4,
      side: THREE.DoubleSide,
    })
    applyProbeFresnelRim(goldenRecordMat, [1.0, 0.92, 0.68], 0.58)

    const jp01DecalMat = new THREE.MeshBasicMaterial({
      map: jp01Tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })

    return {
      hullGeo,
      spineGeo,
      wingRightGeo,
      wingLeftGeo,
      wingletRightGeo,
      wingletLeftGeo,
      heatShieldGeo,
      jp01Tex,
      hullBumpTex,
      hullRoughnessTex,
      tileBumpTex,
      tileRoughTex,
      foilNormalTex,
      dishNormalTex,
      dishRoughnessTex,
      recordBumpTex,
      rawEquirect,
      pmremGen,
      envRT,
      armorMat,
      titaniumMat,
      heatShieldMat,
      canopyGlassMat,
      dishMat,
      foilMat,
      nacelleInnerMat,
      goldenRecordMat,
      jp01DecalMat,
    }
  }, [gl])

  const plumeUniforms = useMemo(
    () =>
      NACELLE_OFFSETS.map(() => ({
        core: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uLayer: { value: 0 } },
        inner: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uLayer: { value: 1 } },
        outer: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uLayer: { value: 2 } },
        wakeShell: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uSheetMode: { value: 0.0 } },
        wakeA: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uSheetMode: { value: 1.0 } },
        wakeB: { uTime: { value: 0 }, uThrottle: { value: 0.3 }, uIgnitionFlash: { value: 0 }, uSheetMode: { value: 1.0 } },
      })),
    [],
  )

  const shockRingUniforms = useMemo(() => ({ uProgress: { value: 1 } }), [])
  const streakUniforms = useMemo(() => ({ uIntensity: { value: 0.2 } }), [])
  const recordGlintUniforms = useMemo(() => ({ uIntensity: { value: 0.0 } }), [])
  const puffUniformsList = useMemo(() => THRUSTER_QUADS.map(() => ({ uLife: { value: 0 } })), [])
  const thrusterQuadRotations = useMemo(
    () =>
      THRUSTER_QUADS.map((quad) => {
        const dir = new THREE.Vector3(quad.dir[0], quad.dir[1], quad.dir[2]).normalize()
        const quat = new THREE.Quaternion().setFromUnitVectors(SCRATCH_AXIS_Y, dir)
        return new THREE.Euler().setFromQuaternion(quat)
      }),
    [],
  )

  useEffect(() => {
    const pC = plumeCoreMatRefs.current.slice()
    const pI = plumeInnerMatRefs.current.slice()
    const pO = plumeOuterMatRefs.current.slice()
    const wS = ionWakeShellMatRefs.current.slice()
    const wA = ionWakeSheetAMatRefs.current.slice()
    const wB = ionWakeSheetBMatRefs.current.slice()
    return () => {
      assets.hullGeo.dispose()
      assets.spineGeo.dispose()
      assets.wingRightGeo.dispose()
      assets.wingLeftGeo.dispose()
      assets.wingletRightGeo.dispose()
      assets.wingletLeftGeo.dispose()
      assets.heatShieldGeo.dispose()
      assets.jp01Tex.dispose()
      assets.hullBumpTex.dispose()
      assets.hullRoughnessTex.dispose()
      assets.tileBumpTex.dispose()
      assets.tileRoughTex.dispose()
      assets.foilNormalTex.dispose()
      assets.dishNormalTex.dispose()
      assets.dishRoughnessTex.dispose()
      assets.recordBumpTex.dispose()
      assets.rawEquirect.dispose()
      assets.envRT.dispose()
      assets.pmremGen.dispose()
      assets.armorMat.dispose()
      assets.titaniumMat.dispose()
      assets.heatShieldMat.dispose()
      assets.canopyGlassMat.dispose()
      assets.dishMat.dispose()
      assets.foilMat.dispose()
      assets.nacelleInnerMat.dispose()
      assets.goldenRecordMat.dispose()
      assets.jp01DecalMat.dispose()
      ;[...pC, ...pI, ...pO, ...wS, ...wA, ...wB].forEach((m) => m?.dispose())
    }
  }, [assets])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const ctrl = stateRef.current
    const clocks = animClockRef.current
    const timeScale = THREE.MathUtils.clamp(ctrl.timeScale ?? 1.0, 0.02, 4.0)
    const scaledDt = dt * timeScale
    const throttle = THREE.MathUtils.clamp(ctrl.throttle ?? 0.3, 0, 1.65)
    const overthrust = THREE.MathUtils.smoothstep(throttle, 0.65, 1.55)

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
        if ((ctrl.triggerPuffMask & (1 << i)) !== 0) clocks.puffElapsed[i] = 0
      }
      ctrl.triggerPuffMask = 0
    }

    const bodyVis = bodyVisibleRef ? bodyVisibleRef.current : visible
    if (internalBoomRef.current) {
      internalBoomRef.current.visible = bodyVis
    }

    // 1. Subtle dorsal amber beacon (#FFB347)
    const beaconMod = clocks.beaconElapsed % 5.0
    const beaconRise = THREE.MathUtils.smoothstep(beaconMod, 0.0, 0.06)
    const beaconFall = 1.0 - THREE.MathUtils.smoothstep(beaconMod, 1.10, 1.24)
    const beaconOn = bodyVis && beaconMod < 1.26 ? beaconRise * beaconFall : 0.0
    if (beaconMatRef.current) beaconMatRef.current.emissiveIntensity = 0.03 + beaconOn * 1.15
    if (beaconLightRef.current) beaconLightRef.current.intensity = beaconOn * 0.14

    // 2. Preserve externalScienceBoomRef compatibility + high-frequency hull vibration during Max Overthrust
    const boomEl = externalScienceBoomRef?.current || internalBoomRef.current
    if (boomEl) {
      const tIgn = clocks.ignitionElapsed
      const ignFlex = tIgn < 1.5 ? Math.sin(tIgn * 18.5) * Math.exp(-tIgn * 2.8) * 0.004 * (1 - tIgn / 1.5) : 0
      const vibAmp = overthrust * 0.011
      const vibX = vibAmp * (Math.sin(clocks.plumeElapsed * 62.0) * 0.6 + Math.cos(clocks.plumeElapsed * 97.0) * 0.4)
      const vibY = vibAmp * (Math.cos(clocks.plumeElapsed * 71.0) * 0.6 + Math.sin(clocks.plumeElapsed * 113.0) * 0.4)
      boomEl.rotation.x = ignFlex + vibX * 0.45
      boomEl.position.set(vibX, vibY, 0)
    }

    // Subtle heated ember glow (#FF9B54) along inner engine nozzle lips during Max Overthrust
    if (assets.nacelleInnerMat) {
      assets.nacelleInnerMat.emissiveIntensity = overthrust * 2.35 + (clocks.ignitionElapsed < 0.25 ? (1 - clocks.ignitionElapsed / 0.25) * 1.4 : 0)
    }

    // 3. Integrated Dorsal Comms Dish tracking Black Hole via dishRef
    const dishEl = externalDishRef?.current || internalDishRef.current
    if (dishEl && rootGroupRef.current) {
      if (dishEl.rotation.order !== 'YXZ') dishEl.rotation.order = 'YXZ'
      let targetYaw = ctrl.dishTargetAngle ?? 0
      let targetPitch = ctrl.dishTargetPitch ?? 0.25

      if (ctrl.dishTargetAngle === null && ctrl.trackBlackHole && blackHolePosition) {
        rootGroupRef.current.updateWorldMatrix(true, false)
        SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
        SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
        const maxSweep = ctrl.dishMaxSweep ?? Math.PI
        targetYaw = THREE.MathUtils.clamp(Math.atan2(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z), -maxSweep, maxSweep)
        const horiz = Math.max(0.001, Math.hypot(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z))
        targetPitch = THREE.MathUtils.clamp(Math.atan2(SCRATCH_LOCAL_BH.y, horiz), -0.45, 0.95)
      }

      clocks.servoJitterPhase += scaledDt * 29.0
      const jitter = Math.sin(clocks.servoJitterPhase) * 0.004 * THREE.MathUtils.smoothstep(Math.sin(clocks.servoJitterPhase * 0.17), 0.3, 0.9)
      const deltaYaw = Math.atan2(Math.sin(targetYaw - clocks.dishAngle), Math.cos(targetYaw - clocks.dishAngle))
      clocks.dishAngle += deltaYaw * (1 - Math.exp(-5.0 * timeScale * dt))
      clocks.dishPitch = THREE.MathUtils.damp(clocks.dishPitch, targetPitch, 5.0 * timeScale, dt)
      dishEl.rotation.y = clocks.dishAngle + jitter
      dishEl.rotation.x = -clocks.dishPitch + jitter * 0.5
    }

    // 4. Keep warm gold key rim light aligned from the Black Hole hemisphere
    if (rimLightRef.current && rootGroupRef.current && blackHolePosition) {
      rootGroupRef.current.getWorldPosition(SCRATCH_WORLD_POS)
      SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
      SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
      SCRATCH_DIR.copy(SCRATCH_LOCAL_BH).normalize()
      rimLightRef.current.position.set(SCRATCH_DIR.x * 3.5 - 0.5, SCRATCH_DIR.y * 2.2 + 1.5, SCRATCH_DIR.z * 3.5 - 1.1)
      rimLightRef.current.target = rimLightTarget
      rimLightTarget.updateMatrixWorld()
    }

    // 5. Twin Synchronized Layered Ion Plumes + Soft Screen-Width-Capped Volumetric Wake
    // Max Overthrust (throttle=1.6) stretches plumes ~1.9-2.0x longer and wider than calm cruise (0.35)
    const ignFlash = clocks.ignitionElapsed < 0.15 ? Math.sin((clocks.ignitionElapsed / 0.15) * Math.PI) : 0
    const cruiseNorm = THREE.MathUtils.clamp(throttle / 0.35, 0, 1)
    const plumeScaleZ = THREE.MathUtils.lerp(0.06, 1.38, cruiseNorm) * (1.0 + overthrust * 0.98) + ignFlash * 0.72
    const plumeScaleR = THREE.MathUtils.lerp(0.55, 0.96, cruiseNorm) * (1.0 + overthrust * 0.56) + ignFlash * 0.38
    const plumeActive = throttle > 0.01 || ignFlash > 0.01
    const wakeActive = throttle > 0.02 || ignFlash > 0.02

    const syncMat = (mat) => {
      if (!mat) return
      mat.uniforms.uTime.value = clocks.plumeElapsed
      mat.uniforms.uThrottle.value = throttle
      mat.uniforms.uIgnitionFlash.value = ignFlash
    }

    for (let i = 0; i < 2; i++) {
      const pg = plumeGroupRefs.current[i]
      if (pg) {
        pg.visible = plumeActive
        pg.scale.set(plumeScaleR, plumeScaleR, plumeScaleZ)
      }
      syncMat(plumeCoreMatRefs.current[i])
      syncMat(plumeInnerMatRefs.current[i])
      syncMat(plumeOuterMatRefs.current[i])

      const wg = ionWakeGroupRefs.current[i]
      if (wg && rootGroupRef.current) {
        wg.visible = wakeActive
        if (wakeActive) {
          let wakeLenZ = THREE.MathUtils.lerp(0.95, 1.82, Math.min(1.0, throttle)) + ignFlash * 0.42
          const wakeRad = THREE.MathUtils.lerp(0.88, 1.25, Math.min(1.0, throttle)) + ignFlash * 0.22

          wg.getWorldPosition(SCRATCH_WAKE_HEAD)
          SCRATCH_WAKE_BACK.set(0, 0, -1).applyQuaternion(rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT)).normalize()
          SCRATCH_WAKE_TAIL.copy(SCRATCH_WAKE_HEAD).addScaledVector(SCRATCH_WAKE_BACK, wakeLenZ * 1.62)
          SCRATCH_WAKE_HEAD.project(state.camera)
          SCRATCH_WAKE_TAIL.project(state.camera)
          if (SCRATCH_WAKE_HEAD.z < 1 && SCRATCH_WAKE_TAIL.z < 1) {
            const aspect = state.size.width / Math.max(1, state.size.height)
            const dxFrac = Math.abs(SCRATCH_WAKE_TAIL.x - SCRATCH_WAKE_HEAD.x) * 0.5
            const dyFrac = Math.abs(SCRATCH_WAKE_TAIL.y - SCRATCH_WAKE_HEAD.y) * 0.5 / Math.max(aspect, 0.5)
            const screenWidthFrac = Math.hypot(dxFrac, dyFrac)
            const maxWidthFrac = 0.155
            if (screenWidthFrac > maxWidthFrac) wakeLenZ *= maxWidthFrac / screenWidthFrac
          }
          wg.scale.set(wakeRad, wakeRad, Math.max(0.38, wakeLenZ))
          syncMat(ionWakeShellMatRefs.current[i])
          syncMat(ionWakeSheetAMatRefs.current[i])
          syncMat(ionWakeSheetBMatRefs.current[i])
        }
      }
    }

    if (plumeLightRef.current) {
      const freq = 16.0 + overthrust * 18.0
      const shockPulse = 0.78 + 0.22 * Math.sin(clocks.plumeElapsed * freq)
      const diamondPulse = Math.pow(Math.max(0, Math.cos(clocks.plumeElapsed * (3.8 + overthrust * 8.5))), 4.0) * 0.85
      plumeLightRef.current.intensity = bodyVis
        ? throttle * (3.8 * shockPulse + diamondPulse * 1.9) * (1.0 + overthrust * 0.85) + ignFlash * 6.5
        : 0
    }

    if (shockRingMeshRef.current && shockRingMatRef.current) {
      const ringActive = clocks.ignitionElapsed < 0.18
      shockRingMeshRef.current.visible = ringActive
      if (ringActive) {
        const p = clocks.ignitionElapsed / 0.18
        shockRingMatRef.current.uniforms.uProgress.value = p
        const s = THREE.MathUtils.lerp(0.24, 1.08, p)
        shockRingMeshRef.current.scale.set(s, s, 1)
      }
    }

    if (streakMeshRef.current && streakMatRef.current) {
      const streakInt = throttle * 0.56 + overthrust * 0.65 + ignFlash * 1.25
      streakMeshRef.current.visible = streakInt > 0.015
      streakMatRef.current.uniforms.uIntensity.value = streakInt
      streakMeshRef.current.quaternion.copy(state.camera.quaternion)
      if (rootGroupRef.current) {
        rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT).invert()
        streakMeshRef.current.quaternion.premultiply(SCRATCH_QUAT)
      }
      const wScale = 0.78 + throttle * 0.52 + overthrust * 0.85 + ignFlash * 0.95
      streakMeshRef.current.scale.set(wScale, 1 + overthrust * 0.35 + ignFlash * 0.50, 1)
    }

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
          mesh.scale.set(1, 0.5 + Math.sin(life * Math.PI) * 0.75, 1)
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
      {includeKeyLights && (
        <>
          <pointLight position={bhCenter} color="#FFD98A" intensity={5.8} distance={180} decay={0} />
          <pointLight position={[bhCenter[0] - 1.6, bhCenter[1] + 2.4, bhCenter[2] + 0.8]} color="#FFF6E4" intensity={4.0} distance={180} decay={0} />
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
        <hemisphereLight args={['#5A76B5', '#10182E', 1.65]} />
        <primitive object={rimLightTarget} position={[0, 0, 0]} />
        <directionalLight ref={rimLightRef} color="#FFE3A2" intensity={3.8} position={[-2.4, 1.4, 2.2]} />
        {/* Soft deep-space cool fill so backlit slingshot underside & beveled wing panels never crush to flat black */}
        <directionalLight color="#6E92CC" intensity={1.85} position={[2.2, -1.6, -2.6]} />
        {/* Permanently visible engine bounce & dorsal beacon point lights (modulated via intensity, never toggled hidden) */}
        <pointLight ref={plumeLightRef} visible color="#88C0FF" intensity={0} distance={4.5} decay={1.5} position={[0, 0, -0.74]} />
        <pointLight ref={beaconLightRef} visible color="#FFB347" intensity={0} distance={0.6} decay={2} position={[0, 0.118, -0.40]} />

        {/* Subtle wrapper preserving externalScienceBoomRef */}
        <group
          ref={(node) => {
            internalBoomRef.current = node
            if (externalScienceBoomRef) externalScienceBoomRef.current = node
          }}
        >
          {/* ============================================================
              1. SCULPTED LIFTING-BODY FUSELAGE (1.20 long x 0.68 rear x 0.22 tall)
             ============================================================ */}
          <mesh geometry={assets.hullGeo} material={assets.armorMat} />
          <mesh geometry={assets.spineGeo} material={assets.titaniumMat} />
          {/* Dark ceramic thermal-tile heat-shield belly (#0A0D13) */}
          <mesh geometry={assets.heatShieldGeo} material={assets.heatShieldMat} />

          {/* Thin amber nose identification stripe (#FFB347) wrapping nose brow */}
          <mesh position={[0, 0.022, 0.48]} rotation={[0.14, 0, 0]}>
            <boxGeometry args={[0.31, 0.012, 0.022]} />
            <meshStandardMaterial color="#FFB347" emissive="#FFB347" emissiveIntensity={0.62} metalness={0.5} roughness={0.3} />
          </mesh>

          {/* Subtle golden thermal-foil service bays recessed beside rear transom */}
          {[-0.295, 0.295].map((bx, i) => (
            <mesh key={`foil-bay-${i}`} geometry={undefined} material={assets.foilMat} position={[bx, 0.022, -0.515]}>
              <boxGeometry args={[0.072, 0.056, 0.068]} />
            </mesh>
          ))}

          {/* ============================================================
              2. CHISELED FORWARD NOSE & MULTI-PANE COCKPIT CANOPY
             ============================================================ */}
          <group position={[0, 0.074, 0.27]} rotation={[-0.28, 0, 0]}>
            <mesh material={assets.titaniumMat}>
              <boxGeometry args={[0.21, 0.044, 0.165]} />
            </mesh>
            {/* Glossy recessed multi-pane viewport (#050811) with faint cyan instrument glow */}
            <mesh material={assets.canopyGlassMat} position={[0, 0.010, 0.038]}>
              <boxGeometry args={[0.185, 0.028, 0.105]} />
            </mesh>
            {/* Machined titanium canopy mullions */}
            {[-0.048, 0, 0.048].map((mx, i) => (
              <mesh key={`mullion-${i}`} material={assets.titaniumMat} position={[mx, 0.012, 0.088]}>
                <boxGeometry args={[0.010, 0.034, 0.014]} />
              </mesh>
            ))}
          </group>

          {/* Crisp non-mirrored "JP-01" hull stencils on shoulder cheeks & upper wings */}
          <mesh material={assets.jp01DecalMat} position={[0.295, 0.056, 0.06]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
            <planeGeometry args={[0.20, 0.052]} />
          </mesh>
          <mesh material={assets.jp01DecalMat} position={[-0.295, 0.056, 0.06]} rotation={[-Math.PI / 2, 0, Math.PI / 2]}>
            <planeGeometry args={[0.20, 0.052]} />
          </mesh>

          {/* ============================================================
              3. SWEPT BEVELED DELTA WINGS (~32° sweepback) & DOWNTURNED WINGLETS
             ============================================================ */}
          <mesh geometry={assets.wingRightGeo} material={assets.armorMat} />
          <mesh geometry={assets.wingLeftGeo} material={assets.armorMat} />

          {/* Titanium leading-edge wing spars aligned cleanly along swept ~32° leading edges */}
          <mesh material={assets.titaniumMat} position={[0.375, -0.010, 0.035]} rotation={[0, -0.71, -0.08]}>
            <boxGeometry args={[0.026, 0.024, 0.56]} />
          </mesh>
          <mesh material={assets.titaniumMat} position={[-0.375, -0.010, 0.035]} rotation={[0, 0.71, 0.08]}>
            <boxGeometry args={[0.026, 0.024, 0.56]} />
          </mesh>

          {/* Downturned stealth wingtips / canted stabilizers */}
          <mesh geometry={assets.wingletRightGeo} material={assets.titaniumMat} position={[0.578, -0.050, -0.22]} />
          <mesh geometry={assets.wingletLeftGeo} material={assets.titaniumMat} position={[-0.578, -0.050, -0.22]} />

          {/* Subtle wingtip nav strobes (red port, cyan starboard) */}
          <mesh position={[-0.59, -0.052, -0.44]}>
            <sphereGeometry args={[0.0085, 8, 8]} />
            <meshBasicMaterial color={[1.85, 0.25, 0.22]} toneMapped={false} />
          </mesh>
          <mesh position={[0.59, -0.052, -0.44]}>
            <sphereGeometry args={[0.0085, 8, 8]} />
            <meshBasicMaterial color={[0.35, 1.45, 1.95]} toneMapped={false} />
          </mesh>

          {/* ============================================================
              4. INTEGRATED DORSAL COMMS DISH (seated flush into dorsal spine bay)
             ============================================================ */}
          <group position={[0, 0.118, -0.05]}>
            {/* Recessed turret collar */}
            <mesh material={assets.titaniumMat}>
              <cylinderGeometry args={[0.10, 0.12, 0.026, 20]} />
            </mesh>
            <group
              ref={(node) => {
                internalDishRef.current = node
                if (externalDishRef) externalDishRef.current = node
              }}
              position={[0, 0.028, 0]}
            >
              <group rotation={[Math.PI / 2, 0, 0]}>
                <mesh material={assets.dishMat} position={[0, 0.165, 0]}>
                  <sphereGeometry args={[0.165, 32, 12, 0, Math.PI * 2, Math.PI - 0.72, 0.72]} />
                </mesh>
                <mesh material={assets.titaniumMat} position={[0, 0.042, 0]} rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.112, 0.006, 8, 36]} />
                </mesh>
                {[0, 1, 2].map((i) => (
                  <group key={`strut-${i}`} rotation={[0, (i * Math.PI * 2) / 3, 0]}>
                    <mesh material={assets.titaniumMat} position={[0.054, 0.088, 0]} rotation={[0, 0, 0.65]}>
                      <cylinderGeometry args={[0.0042, 0.0048, 0.125, 8]} />
                    </mesh>
                  </group>
                ))}
                <mesh material={assets.foilMat} position={[0, 0.132, 0]}>
                  <cylinderGeometry args={[0.012, 0.009, 0.026, 12]} />
                </mesh>
              </group>
            </group>
          </group>

          {/* ============================================================
              5. FLUSH GOLDEN RECORD (starboard shoulder bay + closest-pass glint)
             ============================================================ */}
          <group position={[0.242, 0.052, 0.12]} rotation={[0, 0.25, 0.35]}>
            <mesh material={assets.goldenRecordMat}>
              <cylinderGeometry args={[0.048, 0.048, 0.006, 28]} />
            </mesh>
            <mesh ref={recordGlintMeshRef} position={[0, 0.010, 0]} visible={false}>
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
              6. WIDE REAR TRANSOM & TWIN RECESSED ION THRUSTER NACELLES
             ============================================================ */}
          <group position={[0, 0.0, -0.575]}>
            {/* Beveled rear transom bulkhead frame */}
            <mesh material={assets.titaniumMat} position={[0, 0.004, 0.012]}>
              <boxGeometry args={[0.64, 0.128, 0.075]} />
            </mesh>

            {NACELLE_OFFSETS.map((nx, idx) => (
              <group key={`nacelle-${idx}`} position={[nx, -0.002, -0.026]}>
                {/* Beveled dark titanium nacelle cowling */}
                <mesh material={assets.titaniumMat} rotation={[Math.PI / 2, 0, 0]}>
                  <cylinderGeometry args={[0.088, 0.098, 0.082, 20, 1, true]} />
                </mesh>
                {/* Matte #030406 recessed exhaust throat */}
                <mesh material={assets.nacelleInnerMat} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.008]}>
                  <cylinderGeometry args={[0.074, 0.080, 0.078, 20, 1, true]} />
                </mesh>
                {/* Glowing pale-blue ion accelerator ring */}
                <mesh position={[0, 0, -0.036]}>
                  <torusGeometry args={[0.076, 0.0075, 10, 28]} />
                  <meshBasicMaterial color={[0.62, 1.32, 1.95]} toneMapped={false} />
                </mesh>
                {/* Inner plasma core disc */}
                <mesh position={[0, 0, 0.022]}>
                  <circleGeometry args={[0.068, 20]} />
                  <meshBasicMaterial color={[0.55, 1.15, 1.85]} toneMapped={false} side={THREE.DoubleSide} />
                </mesh>

                {/* Twin Synchronized 3-Layer Additive Ion Plumes */}
                <group
                  ref={(el) => {
                    plumeGroupRefs.current[idx] = el
                  }}
                  position={[0, 0, -0.036]}
                >
                  <mesh position={[0, 0, -0.175]} rotation={[-Math.PI / 2, 0, 0]}>
                    <coneGeometry args={[0.044, 0.35, 22, 1, true]} />
                    <shaderMaterial
                      ref={(el) => {
                        plumeCoreMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={plumeFragmentShader}
                      uniforms={plumeUniforms[idx].core}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                  <mesh position={[0, 0, -0.255]} rotation={[-Math.PI / 2, 0, 0]}>
                    <coneGeometry args={[0.072, 0.51, 22, 1, true]} />
                    <shaderMaterial
                      ref={(el) => {
                        plumeInnerMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={plumeFragmentShader}
                      uniforms={plumeUniforms[idx].inner}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                  <mesh position={[0, 0, -0.325]} rotation={[-Math.PI / 2, 0, 0]}>
                    <coneGeometry args={[0.104, 0.65, 22, 1, true]} />
                    <shaderMaterial
                      ref={(el) => {
                        plumeOuterMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={plumeFragmentShader}
                      uniforms={plumeUniforms[idx].outer}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                </group>

                {/* Soft, Short, Screen-Width-Capped Volumetric Ion Wake */}
                <group
                  ref={(el) => {
                    ionWakeGroupRefs.current[idx] = el
                  }}
                  position={[0, 0, -0.038]}
                >
                  <mesh position={[0, 0, -0.58]} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[0.056, 0.215, 1.16, 20, 1, true]} />
                    <shaderMaterial
                      ref={(el) => {
                        ionWakeShellMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={ionWakeFragmentShader}
                      uniforms={plumeUniforms[idx].wakeShell}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                  <mesh position={[0, 0, -0.58]} rotation={[Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[0.25, 1.16]} />
                    <shaderMaterial
                      ref={(el) => {
                        ionWakeSheetAMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={ionWakeFragmentShader}
                      uniforms={plumeUniforms[idx].wakeA}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                  <mesh position={[0, 0, -0.58]} rotation={[Math.PI / 2, Math.PI / 2, 0]}>
                    <planeGeometry args={[0.25, 1.16]} />
                    <shaderMaterial
                      ref={(el) => {
                        ionWakeSheetBMatRefs.current[idx] = el
                      }}
                      vertexShader={plumeVertexShader}
                      fragmentShader={ionWakeFragmentShader}
                      uniforms={plumeUniforms[idx].wakeB}
                      transparent
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                      toneMapped={false}
                    />
                  </mesh>
                </group>
              </group>
            ))}

            <mesh ref={shockRingMeshRef} position={[0, 0, -0.05]} visible={false}>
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

            {/* Twin-engine centered horizontal #9FD0FF anamorphic lens flare */}
            <mesh ref={streakMeshRef} position={[0, 0, -0.068]} visible={false}>
              <planeGeometry args={[1.65, 0.062]} />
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

          {/* 4 attitude-thruster quad clusters & puffs */}
          {THRUSTER_QUADS.map((quad, i) => (
              <group key={`quad-${i}`} position={quad.pos}>
                <mesh material={assets.titaniumMat}>
                  <boxGeometry args={[0.022, 0.016, 0.024]} />
                </mesh>
                <mesh
                  ref={(el) => {
                    puffMeshRefs.current[i] = el
                  }}
                  visible={false}
                  position={[quad.dir[0] * 0.052, quad.dir[1] * 0.052, 0]}
                  rotation={thrusterQuadRotations[i]}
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
          ))}

          {/* Subtle blinking dorsal amber beacon (#FFB347) */}
          <group position={[0, 0.118, -0.40]}>
            <mesh>
              <sphereGeometry args={[0.0045, 10, 10]} />
              <meshStandardMaterial ref={beaconMatRef} color="#FFB347" emissive="#FFB347" emissiveIntensity={0.04} toneMapped={false} />
            </mesh>
          </group>
        </group>

        {children}
      </group>
    </>
  )
}
