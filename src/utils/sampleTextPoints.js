function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Renders text onto an offscreen 2D canvas and samples centered 3D world-space
 * coordinates with subtle Z-depth variation.
 */
export function sampleTextPoints({
  text = 'JAY PATIL',
  count = 9000,
  targetWidth = 5.6,
  zRange = 0.15,
  seed = 150303,
} = {}) {
  const canvasWidth = 1600
  const canvasHeight = 380

  const canvas = document.createElement('canvas')
  canvas.width = canvasWidth
  canvas.height = canvasHeight

  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    return new Float32Array(count * 3)
  }

  ctx.clearRect(0, 0, canvasWidth, canvasHeight)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font =
    '700 154px "Plus Jakarta Sans", "Satoshi", "Segoe UI", system-ui, -apple-system, sans-serif'

  // Measure glyph-by-glyph to guarantee consistent wide-tracked spacing
  const chars = Array.from(text)
  const trackingPx = 22
  const spaceExtraPx = 34
  const widths = chars.map((ch) => ctx.measureText(ch).width)
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) +
    chars.reduce(
      (sum, ch, idx) =>
        idx === chars.length - 1
          ? sum
          : sum + trackingPx + (ch === ' ' ? spaceExtraPx : 0),
      0,
    )

  let cursorX = (canvasWidth - totalWidth) / 2
  const centerY = canvasHeight / 2

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    ctx.fillText(ch, cursorX, centerY)
    cursorX += widths[i] + trackingPx + (ch === ' ' ? spaceExtraPx : 0)
  }

  const imageData = ctx.getImageData(0, 0, canvasWidth, canvasHeight).data
  const candidates = []

  // Collect all solid text pixels (stride 1px for crisp, dense glyph coverage)
  const step = 1
  for (let y = 0; y < canvasHeight; y += step) {
    const rowOffset = y * canvasWidth * 4
    for (let x = 0; x < canvasWidth; x += step) {
      const alpha = imageData[rowOffset + x * 4 + 3]
      if (alpha > 128) {
        candidates.push(x, y)
      }
    }
  }

  const output = new Float32Array(count * 3)
  const candidateCount = candidates.length / 2
  if (candidateCount === 0) {
    return output
  }

  const rand = createSeededRandom(seed)

  // Deterministic Fisher-Yates shuffle on index list for even distribution
  const indices = new Uint32Array(candidateCount)
  for (let i = 0; i < candidateCount; i++) {
    indices[i] = i
  }
  for (let i = candidateCount - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = indices[i]
    indices[i] = indices[j]
    indices[j] = tmp
  }

  // Compute tight bounds across all candidates so text centers mathematically
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < candidateCount; i++) {
    const px = candidates[i * 2]
    const py = candidates[i * 2 + 1]
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }

  const spanX = Math.max(1, maxX - minX)
  const midX = (minX + maxX) * 0.5
  const midY = (minY + maxY) * 0.5
  const worldScale = targetWidth / spanX

  for (let i = 0; i < count; i++) {
    const pick = indices[i % candidateCount]
    const px = candidates[pick * 2] + (rand() - 0.5) * 0.85
    const py = candidates[pick * 2 + 1] + (rand() - 0.5) * 0.85

    output[i * 3] = (px - midX) * worldScale
    output[i * 3 + 1] = -(py - midY) * worldScale
    output[i * 3 + 2] = (rand() * 2 - 1) * zRange
  }

  return output
}
