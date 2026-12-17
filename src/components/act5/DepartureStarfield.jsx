import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { createDepartureCurve, smoothstep } from './departurePath'

const Z_SPAN = 220.0

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const starStreakVertexShader = /* glsl */ `
  uniform float uSpeed;
  uniform float uTravel;
  uniform vec3 uLayerFade;
  uniform vec3 uCamPos;
  uniform vec3 uForward;
  uniform vec3 uRight;
  uniform vec3 uUp;
  uniform vec2 uResolution;
  uniform float uPixelRatio;

  attribute vec2 aRadial;
  attribute float aBaseZ;
  attribute float aLayer;
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aSeed;

  varying vec2 vQuadUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 aCorner = position.xy;
    float layerFade = aLayer < 0.5
      ? uLayerFade.x
      : (aLayer < 1.5 ? uLayerFade.y : uLayerFade.z);
    if (layerFade <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    float layerSpeed = aLayer < 0.5 ? 1.85 : (aLayer < 1.5 ? 1.0 : 0.42);
    float camProj = dot(uCamPos, uForward);
    float zRel = mod(aBaseZ - uTravel * layerSpeed - camProj, ${Z_SPAN.toFixed(1)}) - ${(Z_SPAN * 0.5).toFixed(1)};

    vec3 worldHead = uCamPos + uRight * aRadial.x + uUp * aRadial.y + uForward * zRel;
    vec4 viewHead = viewMatrix * vec4(worldHead, 1.0);
    if (viewHead.z > -1.2) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    // Restrained streak tail offset backward along -uForward so all streaks radiate cleanly from vanishing point
    float streakWorld = layerSpeed * (uSpeed * 0.75 + uSpeed * uSpeed * 4.6) * (0.45 + 0.55 * aSeed);
    vec3 worldTail = worldHead - uForward * streakWorld;
    vec4 viewTail = viewMatrix * vec4(worldTail, 1.0);
    if (viewTail.z > -0.65) {
      float tSafe = (-0.65 - viewHead.z) / min(-0.0001, viewTail.z - viewHead.z);
      viewTail.xyz = mix(viewHead.xyz, viewTail.xyz, clamp(tSafe, 0.0, 1.0));
    }

    vec4 clipHead = projectionMatrix * vec4(viewHead.xyz, 1.0);
    vec4 clipTail = projectionMatrix * vec4(viewTail.xyz, 1.0);
    vec2 ndcHead = clipHead.xy / max(abs(clipHead.w), 0.0001);
    vec2 ndcTail = clipTail.xy / max(abs(clipTail.w), 0.0001);

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 deltaPx = (ndcTail - ndcHead) * vec2(aspect, 1.0);
    float lenScreen = length(deltaPx);

    // Cap screen streak length cleanly so streaks stay sharp and restrained (no cartoon hyperspace tubes)
    vec2 dirAspect = lenScreen > 0.0002 ? (deltaPx / lenScreen) : vec2(1.0, 0.0);
    float minLenNdc = (aSize * 2.0 * uPixelRatio) / max(uResolution.y, 1.0);
    float cappedLen = min(max(lenScreen, minLenNdc), 0.24);
    vec2 endNdc = ndcHead + (dirAspect * cappedLen) / vec2(aspect, 1.0);

    vec2 perpAspect = vec2(-dirAspect.y, dirAspect.x);
    // Keep rasterized quad wide enough (>= 1.8px half-width) so fragments never drop between pixel centers,
    // while fragment shader carves a crisp 1.2px tapered hairline core inside the quad.
    float halfWidthPx = max(1.85, aSize * 1.45) * uPixelRatio;
    float halfWidthNdc = halfWidthPx / max(uResolution.y, 1.0);
    vec2 perpNdc = (perpAspect * halfWidthNdc) / vec2(aspect, 1.0);

    vec2 spineNdc = mix(ndcHead, endNdc, aCorner.y);
    vec2 finalNdc = spineNdc + perpNdc * aCorner.x;

    // Gentle distance attenuation near cylinder bounds + subtle relativistic Doppler tinting
    float dist = length(viewHead.xyz);
    float edgeDistFade = 1.0 - smoothstep(82.0, 110.0, abs(zRel));
    float forwardDot = clamp(dot(normalize(worldHead - uCamPos), uForward), -1.0, 1.0);

    vec3 coolShift = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 warmAmber = vec3(1.0, 0.702, 0.278); // #FFB347
    vec3 warmRed = vec3(0.761, 0.192, 0.039); // #C2310A
    vec3 rearTarget = mix(warmAmber, warmRed, smoothstep(0.35, 0.95, -forwardDot));

    vec3 tinted = mix(aColor, coolShift, smoothstep(0.08, 0.90, forwardDot) * uSpeed * 0.68);
    tinted = mix(tinted, rearTarget, smoothstep(0.08, 0.90, -forwardDot) * uSpeed * 0.75);

    float layerAlpha = aLayer < 0.5 ? 0.96 : (aLayer < 1.5 ? 0.84 : 0.62);
    float distScale = clamp(82.0 / max(dist, 12.0), 0.42, 1.20);

    vQuadUv = vec2(aCorner.x, aCorner.y);
    vColor = tinted * (1.05 + uSpeed * 0.85);
    vAlpha = layerFade * edgeDistFade * layerAlpha * distScale;

    gl_Position = vec4(finalNdc * clipHead.w, clipHead.z, clipHead.w);
  }
`

const starStreakFragmentShader = /* glsl */ `
  uniform float uSpeed;
  varying vec2 vQuadUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;

    float along = clamp(vQuadUv.y, 0.0, 1.0);
    // Sharp, anti-aliased hairline core inside wider rasterized quad (never thick hyperspace tubes)
    float taperWidth = mix(0.55, 0.18, along);
    float crossNorm = abs(vQuadUv.x) / max(taperWidth, 0.16);
    float crossAlpha = exp(-crossNorm * crossNorm * 4.8);
    float headCore = exp(-along * along * 24.0) * exp(-vQuadUv.x * vQuadUv.x * 5.2);
    float tailAlpha = pow(max(0.0001, 1.0 - along), mix(0.75, 1.55, uSpeed));

    float alpha = (crossAlpha * tailAlpha + headCore * 0.75) * vAlpha;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(vColor, clamp(alpha, 0.0, 1.0));
  }
`

const distantGalaxyVertexShader = /* glsl */ `
  uniform float uFade;
  uniform float uTravel;
  uniform float uSpeed;
  uniform vec3 uCamPos;
  uniform vec3 uForward;
  uniform vec3 uRight;
  uniform vec3 uUp;

  attribute vec2 aRadial;
  attribute float aBaseZ;
  attribute float aScale;
  attribute float aTilt;
  attribute vec3 aColor;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 aCorner = position.xy;
    if (uFade <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    float camProj = dot(uCamPos, uForward);
    float zRel = mod(aBaseZ - uTravel * 0.38 - camProj, ${Z_SPAN.toFixed(1)}) - ${(Z_SPAN * 0.5).toFixed(1)};
    vec3 worldCenter = uCamPos + uRight * aRadial.x + uUp * aRadial.y + uForward * zRel;

    float edgeFade = 1.0 - smoothstep(82.0, 108.0, abs(zRel));
    float c = cos(aTilt);
    float s = sin(aTilt);
    vec2 rotCorner = vec2(aCorner.x * c - aCorner.y * s, (aCorner.x * s + aCorner.y * c) * 0.45);

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = worldCenter + (camRight * rotCorner.x + camUp * rotCorner.y) * aScale;

    float forwardDot = clamp(dot(normalize(worldCenter - uCamPos), uForward), -1.0, 1.0);
    vec3 tint = mix(aColor, vec3(0.812, 0.902, 1.0), smoothstep(0.1, 0.9, forwardDot) * uSpeed * 0.45);
    tint = mix(tint, vec3(1.0, 0.65, 0.25), smoothstep(0.1, 0.9, -forwardDot) * uSpeed * 0.55);

    vUv = aCorner * 0.5 + 0.5;
    vColor = tint;
    vAlpha = uFade * edgeFade * 0.24;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`

const distantGalaxyFragmentShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float core = exp(-r * r * 14.0);
    float disc = exp(-r * r * 4.2) * (1.0 - smoothstep(0.65, 1.0, r));
    float alpha = (core * 0.75 + disc * 0.42) * vAlpha;
    if (alpha <= 0.003) discard;

    vec3 col = mix(vColor, vec3(1.0, 0.94, 0.85), core * 0.65);
    gl_FragColor = vec4(col * 0.85, alpha);
  }
`

export default function DepartureStarfield() {
  const size = useThree((state) => state.size)
  const gl = useThree((state) => state.gl)
  const isMobile = size.width < 768

  const groupRef = useRef(null)
  const starMatRef = useRef(null)
  const galaxyMatRef = useRef(null)

  const departureAxis = useMemo(() => {
    const curve = createDepartureCurve()
    const fwd = curve.getTangentAt(1).normalize()
    const upRef = new THREE.Vector3(0, 1, 0)
    const right = new THREE.Vector3().crossVectors(fwd, upRef).normalize()
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize()
    return { fwd, right, up }
  }, [])

  const starCounts = useMemo(
    () =>
      isMobile
        ? { near: 1200, mid: 2400, deep: 2400, galaxies: 16 }
        : { near: 4000, mid: 8000, deep: 8000, galaxies: 40 },
    [isMobile],
  )

  const starInstancedGeo = useMemo(() => {
    const total = starCounts.near + starCounts.mid + starCounts.deep
    const rand = createSeededRandom(733199)

    const quadPositions = new Float32Array([
      -1, 0, 0,
       1, 0, 0,
      -1, 1, 0,
       1, 1, 0,
    ])
    const quadIndices = new Uint16Array([0, 1, 2, 2, 1, 3])

    const radials = new Float32Array(total * 2)
    const baseZs = new Float32Array(total)
    const layers = new Float32Array(total)
    const sizes = new Float32Array(total)
    const colors = new Float32Array(total * 3)
    const seeds = new Float32Array(total)

    const palette = [
      new THREE.Color('#eef4ff'),
      new THREE.Color('#fff4e0'),
      new THREE.Color('#b8d4ff'),
      new THREE.Color('#ffd9a8'),
    ]

    for (let i = 0; i < total; i++) {
      const layer =
        i < starCounts.near
          ? 0
          : i < starCounts.near + starCounts.mid
            ? 1
            : 2
      layers[i] = layer

      // Radial belt scaling outward cleanly by layer
      const rMin = layer === 0 ? 5.0 : layer === 1 ? 14.0 : 28.0
      const rMax = layer === 0 ? 58.0 : layer === 1 ? 98.0 : 155.0
      const r = rMin + Math.pow(rand(), 0.72) * (rMax - rMin)
      const ang = rand() * Math.PI * 2
      radials[i * 2] = Math.cos(ang) * r
      radials[i * 2 + 1] = Math.sin(ang) * r

      baseZs[i] = rand() * Z_SPAN
      sizes[i] = layer === 0 ? 1.05 + rand() * 0.75 : layer === 1 ? 0.8 + rand() * 0.55 : 0.65 + rand() * 0.45
      seeds[i] = rand()

      const col = palette[Math.floor(rand() * palette.length)]
      colors[i * 3] = col.r
      colors[i * 3 + 1] = col.g
      colors[i * 3 + 2] = col.b
    }

    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3))
    geo.setIndex(new THREE.BufferAttribute(quadIndices, 1))
    geo.setAttribute('aRadial', new THREE.InstancedBufferAttribute(radials, 2))
    geo.setAttribute('aBaseZ', new THREE.InstancedBufferAttribute(baseZs, 1))
    geo.setAttribute('aLayer', new THREE.InstancedBufferAttribute(layers, 1))
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1))
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    geo.instanceCount = total
    return geo
  }, [starCounts])

  const galaxyInstancedGeo = useMemo(() => {
    const count = starCounts.galaxies
    const rand = createSeededRandom(994417)

    const quadPositions = new Float32Array([
      -1, -1, 0,
       1, -1, 0,
      -1,  1, 0,
       1,  1, 0,
    ])
    const quadIndices = new Uint16Array([0, 1, 2, 2, 1, 3])

    const radials = new Float32Array(count * 2)
    const baseZs = new Float32Array(count)
    const scales = new Float32Array(count)
    const tilts = new Float32Array(count)
    const colors = new Float32Array(count * 3)

    const galColors = [
      new THREE.Color('#ffdca8'),
      new THREE.Color('#c6d8ff'),
      new THREE.Color('#c7b4ff'),
    ]

    for (let i = 0; i < count; i++) {
      const r = 42.0 + rand() * 115.0
      const ang = rand() * Math.PI * 2
      radials[i * 2] = Math.cos(ang) * r
      radials[i * 2 + 1] = Math.sin(ang) * r
      baseZs[i] = rand() * Z_SPAN
      scales[i] = 0.65 + rand() * 1.15
      tilts[i] = rand() * Math.PI
      const c = galColors[i % galColors.length]
      colors[i * 3] = c.r
      colors[i * 3 + 1] = c.g
      colors[i * 3 + 2] = c.b
    }

    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3))
    geo.setIndex(new THREE.BufferAttribute(quadIndices, 1))
    geo.setAttribute('aRadial', new THREE.InstancedBufferAttribute(radials, 2))
    geo.setAttribute('aBaseZ', new THREE.InstancedBufferAttribute(baseZs, 1))
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1))
    geo.setAttribute('aTilt', new THREE.InstancedBufferAttribute(tilts, 1))
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3))
    geo.instanceCount = count
    return geo
  }, [starCounts])

  const starUniforms = useMemo(
    () => ({
      uSpeed: { value: 0 },
      uTravel: { value: 0 },
      uLayerFade: { value: new THREE.Vector3(0, 0, 0) },
      uCamPos: { value: new THREE.Vector3() },
      uForward: { value: departureAxis.fwd.clone() },
      uRight: { value: departureAxis.right.clone() },
      uUp: { value: departureAxis.up.clone() },
      uResolution: { value: new THREE.Vector2(1440, 900) },
      uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
    }),
    [departureAxis, gl],
  )

  const galaxyUniforms = useMemo(
    () => ({
      uFade: { value: 0 },
      uTravel: { value: 0 },
      uSpeed: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uForward: { value: departureAxis.fwd.clone() },
      uRight: { value: departureAxis.right.clone() },
      uUp: { value: departureAxis.up.clone() },
    }),
    [departureAxis],
  )

  useEffect(() => {
    return () => {
      starInstancedGeo.dispose()
      galaxyInstancedGeo.dispose()
      starMatRef.current?.dispose()
      galaxyMatRef.current?.dispose()
    }
  }, [starInstancedGeo, galaxyInstancedGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.305 && dep <= 0.685

    if (groupRef.current) {
      groupRef.current.visible = active
    }
    if (!active) return

    // Crossfade smoothly with LocalSpaceField (0.31 -> 0.44), then fade out in 3 distinct depth waves:
    // Layer 1 (Near): 0.54 -> 0.60 | Layer 2 (Mid): 0.58 -> 0.65 | Layer 3 (Deep + galaxies): 0.62 -> 0.68
    const fadeIn = smoothstep(0.31, 0.44, dep)
    const fade1 = fadeIn * (1.0 - smoothstep(0.54, 0.60, dep))
    const fade2 = fadeIn * (1.0 - smoothstep(0.58, 0.65, dep))
    const fade3 = fadeIn * (1.0 - smoothstep(0.62, 0.68, dep))

    // Speed ramps up in Phase 4 (0 -> 0.42) and peaks in Phase 6 (0.42 -> 1.0)
    const speed = smoothstep(0.31, 0.47, dep) * 0.42 + smoothstep(0.54, 0.64, dep) * 0.58
    // Deterministic monotonic travel integral so backward scroll reverses positions identically
    const normT = Math.max(0, (dep - 0.31) / 0.37)
    const travel = 135.0 * Math.pow(normT, 1.95)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    if (starMatRef.current) {
      const uni = starMatRef.current.uniforms
      uni.uSpeed.value = speed
      uni.uTravel.value = travel
      uni.uLayerFade.value.set(fade1, fade2, fade3)
      uni.uCamPos.value.copy(state.camera.position)
      uni.uResolution.value.set(state.size.width, state.size.height)
      uni.uPixelRatio.value = pr
    }

    if (galaxyMatRef.current) {
      const uni = galaxyMatRef.current.uniforms
      uni.uFade.value = fade3
      uni.uTravel.value = travel
      uni.uSpeed.value = speed
      uni.uCamPos.value.copy(state.camera.position)
    }
  })

  return (
    <group ref={groupRef} name="departure-starfield" visible={false}>
      <mesh
        geometry={galaxyInstancedGeo}
        frustumCulled={false}
        renderOrder={0}
      >
        <shaderMaterial
          ref={galaxyMatRef}
          vertexShader={distantGalaxyVertexShader}
          fragmentShader={distantGalaxyFragmentShader}
          uniforms={galaxyUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      <mesh
        geometry={starInstancedGeo}
        frustumCulled={false}
        renderOrder={1}
      >
        <shaderMaterial
          ref={starMatRef}
          vertexShader={starStreakVertexShader}
          fragmentShader={starStreakFragmentShader}
          uniforms={starUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
