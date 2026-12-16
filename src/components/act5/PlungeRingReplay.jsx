import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  plungeProgressRef,
  prefersReducedMotion,
  replayReturnActiveRef,
  ringReplayHudRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const SLIVER_ITEMS = [
  {
    id: 'opening',
    label: 'OPENING',
    color: '#FFFFFF',
    textureUrl: '/retreat/opening.png',
    bandCenter: 0.5,
  },
  {
    id: 'galaxy',
    label: 'GALAXY',
    color: '#FFE9B0',
    textureUrl: '/retreat/galaxy.png',
    bandCenter: 0.5,
  },
  {
    id: 'about',
    label: 'ABOUT',
    color: '#FF8FB0',
    textureUrl: '/retreat/about.png',
    bandCenter: 0.48,
  },
  {
    id: 'skills',
    label: 'SKILLS',
    color: '#3DD9C4',
    textureUrl: '/retreat/skills.png',
    bandCenter: 0.48,
  },
  {
    id: 'projects',
    label: 'PROJECTS',
    color: '#8E6BFF',
    textureUrl: '/retreat/projects.png',
    bandCenter: 0.48,
  },
  {
    id: 'activity',
    label: 'ACTIVITY',
    color: '#4DA6FF',
    textureUrl: '/retreat/activity.png',
    bandCenter: 0.46,
  },
  {
    id: 'education',
    label: 'EDUCATION',
    color: '#FFC24A',
    textureUrl: '/retreat/education.png',
    bandCenter: 0.46,
  },
  {
    id: 'contact',
    label: 'CONTACT',
    color: '#FFB347',
    textureUrl: null,
    bandCenter: 0.5,
  },
]

const ORBIT_SPACING = (Math.PI * 2) / SLIVER_ITEMS.length
const TOP_WORLD_SCRATCH = new THREE.Vector3()
const ICE_BLUE_COLOR = new THREE.Color('#9FD0FF')
const SLIVER_COLOR_SCRATCH = new THREE.Color()

function createArcRibbonGeometry(uSegs = 48, vSegs = 6) {
  const cols = uSegs + 1
  const rows = vSegs + 1
  const verts = cols * rows

  const positions = new Float32Array(verts * 3)
  const uvs = new Float32Array(verts * 2)
  const indices = []

  let ptr = 0
  let uvPtr = 0
  for (let iv = 0; iv <= vSegs; iv++) {
    const vNorm = iv / vSegs
    const vSigned = vNorm * 2 - 1
    for (let iu = 0; iu <= uSegs; iu++) {
      const uNorm = iu / uSegs
      const uSigned = uNorm * 2 - 1
      positions[ptr++] = uSigned
      positions[ptr++] = vSigned
      positions[ptr++] = 0
      uvs[uvPtr++] = uNorm
      uvs[uvPtr++] = vNorm
    }
  }

  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * cols + iu
      const b = a + 1
      const c = (iv + 1) * cols + iu
      const d = c + 1
      indices.push(a, b, d, a, d, c)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 14)
  return geo
}

const SLIVER_VERT = /* glsl */ `
  uniform float uCenterAngle;
  uniform float uRingRadius;
  uniform float uArcSpan;
  uniform float uHalfWidth;
  uniform float uStreakFactor;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    float uSigned = position.x;
    float vSigned = position.y;

    float halfArc = uArcSpan * 0.5;
    float ang = uCenterAngle + uSigned * halfArc;
    float rad = uRingRadius + vSigned * uHalfWidth;

    // Gentle forward arc depth along the expanding photon sphere
    float zCurve = -0.14 * vSigned + 0.06 * sin(uSigned * 1.5707963) * uStreakFactor;
    vec3 arcPos = vec3(cos(ang) * rad, sin(ang) * rad, zCurve);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(arcPos, 1.0);
  }
`

const SLIVER_FRAG = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uHasTexture;
  uniform vec3 uColor;
  uniform float uBandCenter;
  uniform float uTopBoost;
  uniform float uStreakFactor;
  uniform float uOpacity;
  uniform float uTime;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    // Soft feathered tangential & radial light-ribbon silhouette (never a sharp rectangle)
    float endFade = smoothstep(0.0, 0.28, vUv.x) * (1.0 - smoothstep(0.72, 1.0, vUv.x));
    float radDist = abs(vUv.y - 0.5) * 2.0;
    float radFade = exp(-radDist * radDist * 2.5) * (1.0 - smoothstep(0.58, 1.0, radDist));
    float coreSpine = exp(-radDist * radDist * 9.5);

    vec3 sampledCol = vec3(0.0);
    if (uHasTexture > 0.5) {
      float texY = clamp(uBandCenter + (vUv.y - 0.5) * 0.24, 0.04, 0.96);
      float smear = 0.014 + uStreakFactor * 0.042;
      vec3 t0 = texture2D(uTexture, vec2(clamp(vUv.x - smear, 0.01, 0.99), texY)).rgb;
      vec3 t1 = texture2D(uTexture, vec2(clamp(vUv.x, 0.01, 0.99), texY)).rgb;
      vec3 t2 = texture2D(uTexture, vec2(clamp(vUv.x + smear, 0.01, 0.99), texY)).rgb;
      sampledCol = (t0 * 0.28 + t1 * 0.44 + t2 * 0.28);
      // Lift visual highlights from screenshot strips into crisp glowing detail
      float lum = dot(sampledCol, vec3(0.299, 0.587, 0.114));
      sampledCol = mix(sampledCol, uColor * (0.55 + lum * 1.35), 0.35);
    } else {
      // Procedural warm-amber horizon light waves for Contact
      float wave1 = 0.5 + 0.5 * sin(vUv.x * 18.0 - uTime * 3.5);
      float wave2 = 0.5 + 0.5 * cos(vUv.x * 31.0 + vUv.y * 6.0);
      sampledCol = mix(uColor * 0.72, vec3(1.0, 0.96, 0.88), wave1 * wave2 * 0.65);
    }

    vec3 spineGlow = uColor * coreSpine * (0.28 + uTopBoost * 0.72);
    vec3 finalCol = sampledCol * (1.15 + uTopBoost * 1.15) + spineGlow;

    // Extra emissive flash when passing top-of-ring in the sliver's exact signature color
    finalCol += uColor * (uTopBoost * (0.42 + coreSpine * 0.75));

    float alpha = clamp((0.55 + coreSpine * 0.42) * endFade * radFade * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(finalCol * alpha, alpha);
  }
`

const RING_TRACK_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const RING_TRACK_FRAG = /* glsl */ `
  uniform float uRingNorm;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTopFlash;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    float band = exp(-pow((r - uRingNorm) / 0.012, 2.0));
    float halo = exp(-pow((r - uRingNorm) / 0.045, 2.0)) * 0.14;
    float topMask = smoothstep(-0.35, 0.95, p.y / max(r, 0.001));

    vec3 col = mix(vec3(0.75, 0.78, 0.92), uColor, 0.65 + uTopFlash * 0.30);
    col *= (0.22 + topMask * (0.35 + uTopFlash * 0.65));

    float alpha = clamp((band + halo) * uOpacity * 0.36, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * alpha, alpha);
  }
`

export default function PlungeRingReplay() {
  const rootRef = useRef(null)
  const billboardRef = useRef(null)
  const ringTrackMatRef = useRef(null)
  const sliverMatRefs = useRef([])
  const loadedTexturesRef = useRef([])

  const contactPos = useMemo(() => STOP_BY_ID.contact.sectionPos, [])

  const resources = useMemo(() => {
    const sliverGeo = createArcRibbonGeometry(48, 6)
    const ringTrackGeo = new THREE.PlaneGeometry(14.0, 14.0)

    // 1x1 dark-amber placeholder before async image decode completes
    const fallbackData = new Uint8Array([255, 210, 140, 255])
    const fallbackTex = new THREE.DataTexture(fallbackData, 1, 1, THREE.RGBAFormat)
    fallbackTex.colorSpace = THREE.SRGBColorSpace
    fallbackTex.needsUpdate = true

    const ringTrackUniforms = {
      uRingNorm: { value: 0.55 },
      uColor: { value: new THREE.Color('#FFFFFF') },
      uOpacity: { value: 0 },
      uTopFlash: { value: 0 },
    }

    const sliverUniformsList = SLIVER_ITEMS.map((item) => ({
      uCenterAngle: { value: Math.PI / 2 },
      uRingRadius: { value: 3.7 },
      uArcSpan: { value: 0.48 },
      uHalfWidth: { value: 0.28 },
      uStreakFactor: { value: 0 },
      uTexture: { value: fallbackTex },
      uHasTexture: { value: item.textureUrl ? 1.0 : 0.0 },
      uColor: { value: new THREE.Color(item.color) },
      uBandCenter: { value: item.bandCenter },
      uTopBoost: { value: 0 },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
    }))

    return {
      sliverGeo,
      ringTrackGeo,
      fallbackTex,
      ringTrackUniforms,
      sliverUniformsList,
    }
  }, [])

  // Load real /retreat/*.png textures once cleanly outside Suspense
  useEffect(() => {
    let cancelled = false
    const loader = new THREE.TextureLoader()
    const createdTextures = []

    SLIVER_ITEMS.forEach((item, idx) => {
      if (!item.textureUrl) return
      loader.load(
        item.textureUrl,
        (tex) => {
          if (cancelled) {
            tex.dispose()
            return
          }
          tex.colorSpace = THREE.SRGBColorSpace
          tex.wrapS = THREE.ClampToEdgeWrapping
          tex.wrapT = THREE.ClampToEdgeWrapping
          tex.generateMipmaps = true
          tex.minFilter = THREE.LinearMipmapLinearFilter
          tex.needsUpdate = true
          createdTextures.push(tex)
          const mat = sliverMatRefs.current[idx]
          if (mat) {
            mat.uniforms.uTexture.value = tex
          }
          resources.sliverUniformsList[idx].uTexture.value = tex
        },
        undefined,
        () => {
          // Graceful fallback if screenshot is missing
          const mat = sliverMatRefs.current[idx]
          if (mat) {
            mat.uniforms.uHasTexture.value = 0.0
          }
        },
      )
    })

    loadedTexturesRef.current = createdTextures
    const ringMat = ringTrackMatRef.current
    const sMats = [...sliverMatRefs.current]

    return () => {
      cancelled = true
      resources.sliverGeo.dispose()
      resources.ringTrackGeo.dispose()
      resources.fallbackTex.dispose()
      createdTextures.forEach((t) => t.dispose())
      ringMat?.dispose()
      sMats.forEach((m) => m?.dispose())
    }
  }, [resources])

  useFrame((state) => {
    const root = rootRef.current
    const bb = billboardRef.current
    if (!root || !bb) return

    const act = usePortfolioStore.getState().act
    const p = plungeProgressRef.current
    const isMobile = state.size.width < 768
    const skip =
      isMobile || replayReturnActiveRef.current || prefersReducedMotion()
    const isActive = !skip && act === 5 && p >= 0.32 && p <= 0.68

    root.visible = isActive
    if (!isActive) {
      ringReplayHudRef.current.visible = false
      ringReplayHudRef.current.opacity = 0
      return
    }

    bb.quaternion.copy(state.camera.quaternion)

    const envIn = THREE.MathUtils.smoothstep(p, 0.32, 0.36)
    const envOut = 1 - THREE.MathUtils.smoothstep(p, 0.635, 0.665)
    const envelope = envIn * envOut

    const replayT = THREE.MathUtils.clamp((p - 0.35) / 0.25, 0, 1)
    const collapseT = THREE.MathUtils.smoothstep(p, 0.60, 0.665)
    // Progressively faster spin, accelerating cleanly during inward collapse (0.60 -> 0.665)
    const accelPhase = 0.72 * replayT + 0.28 * replayT * replayT + collapseT * 0.28
    const focusIndex = accelPhase * (SLIVER_ITEMS.length - 1)

    const expandT = THREE.MathUtils.smoothstep(p, 0.34, 0.61)
    const expandedRadius = THREE.MathUtils.lerp(3.7, 5.55, expandT)
    const liveRadius = THREE.MathUtils.lerp(expandedRadius, 2.85, collapseT)

    let bestTopProximity = 0
    let bestTopItem = SLIVER_ITEMS[0]

    const time = state.clock.elapsedTime
    for (let i = 0; i < SLIVER_ITEMS.length; i++) {
      const mat = sliverMatRefs.current[i]
      if (!mat) continue

      const angle = Math.PI / 2 - (focusIndex - i) * ORBIT_SPACING
      const deltaTop = Math.atan2(
        Math.sin(angle - Math.PI / 2),
        Math.cos(angle - Math.PI / 2),
      )
      const topProximity = Math.exp(-(deltaTop * deltaTop) / (0.36 * 0.36))

      if (topProximity > bestTopProximity) {
        bestTopProximity = topProximity
        bestTopItem = SLIVER_ITEMS[i]
      }

      // Non-overlapping distinct arc ribbons (20° -> 33° along 45° spacing) so all 8 colors shine separately
      const passedTop = focusIndex - i
      const streakFactor = THREE.MathUtils.clamp(
        0.15 + Math.max(0, passedTop) * 0.14 + replayT * 0.25,
        0,
        1,
      )
      const arcSpan = THREE.MathUtils.lerp(0.36, 0.56, streakFactor)
      const halfWidth = THREE.MathUtils.lerp(0.34, 0.19, streakFactor) * (1 + topProximity * 0.22)

      // Keep active 5-sliver window crisp around the upper & lateral ring
      const angularWindow = Math.exp(-(deltaTop * deltaTop) / (2.35 * 2.35))

      const uni = mat.uniforms
      uni.uCenterAngle.value = angle
      uni.uRingRadius.value = liveRadius
      uni.uArcSpan.value = arcSpan * (1 + collapseT * 0.6)
      uni.uHalfWidth.value = halfWidth * (1 - collapseT * 0.45)
      uni.uStreakFactor.value = streakFactor
      uni.uTopBoost.value = Math.max(topProximity, collapseT * 0.85)
      SLIVER_COLOR_SCRATCH.set(SLIVER_ITEMS[i].color).lerp(ICE_BLUE_COLOR, collapseT * 0.9)
      uni.uColor.value.copy(SLIVER_COLOR_SCRATCH)
      uni.uOpacity.value = envelope * (0.38 + 0.62 * angularWindow)
      uni.uTime.value = time
    }

    if (ringTrackMatRef.current) {
      const rUni = ringTrackMatRef.current.uniforms
      rUni.uRingNorm.value = liveRadius / 7.0
      SLIVER_COLOR_SCRATCH.set(bestTopItem.color).lerp(ICE_BLUE_COLOR, collapseT * 0.9)
      rUni.uColor.value.copy(SLIVER_COLOR_SCRATCH)
      rUni.uOpacity.value = envelope
      rUni.uTopFlash.value = Math.max(bestTopProximity, collapseT)
    }

    // Project cleanly ABOVE the glowing ring rim so the crisp one-word label never collides with the halo
    bb.updateWorldMatrix(true, false)
    TOP_WORLD_SCRATCH.set(0, liveRadius + 1.05, 0.25)
      .applyMatrix4(bb.matrixWorld)
      .project(state.camera)
    const screenY = (-TOP_WORLD_SCRATCH.y * 0.5 + 0.5) * state.size.height
    const clampedTopPx = THREE.MathUtils.clamp(
      Number.isFinite(screenY) ? screenY : 96,
      34,
      Math.max(120, state.size.height * 0.30),
    )

    const hudFadeOut = 1 - THREE.MathUtils.smoothstep(p, 0.59, 0.625)
    const hud = ringReplayHudRef.current
    hud.visible = envelope * hudFadeOut > 0.02 && bestTopProximity > 0.12
    hud.opacity = envelope * hudFadeOut * Math.pow(bestTopProximity, 0.65)
    hud.label = bestTopItem.label
    hud.color = bestTopItem.color
    hud.topPx = clampedTopPx
  })

  return (
    <group
      ref={rootRef}
      name="plunge-ring-replay"
      position={contactPos}
      visible={false}
    >
      <group ref={billboardRef}>
        {/* Expanding Photon Ring Frame Track */}
        <mesh
          geometry={resources.ringTrackGeo}
          position={[0, 0, 0.2]}
          renderOrder={7}
        >
          <shaderMaterial
            ref={ringTrackMatRef}
            uniforms={resources.ringTrackUniforms}
            vertexShader={RING_TRACK_VERT}
            fragmentShader={RING_TRACK_FRAG}
            transparent
            depthWrite={false}
            depthTest={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* 8 Curved Orbiting Light Slivers (Opening -> Contact) */}
        <group position={[0, 0, 0.28]}>
          {SLIVER_ITEMS.map((item, idx) => (
            <mesh
              key={item.id}
              name={`ring-sliver-${item.id}`}
              geometry={resources.sliverGeo}
              frustumCulled={false}
              renderOrder={8}
            >
              <shaderMaterial
                ref={(el) => {
                  sliverMatRefs.current[idx] = el
                }}
                uniforms={resources.sliverUniformsList[idx]}
                vertexShader={SLIVER_VERT}
                fragmentShader={SLIVER_FRAG}
                transparent
                depthWrite={false}
                depthTest={false}
                side={THREE.DoubleSide}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  )
}
