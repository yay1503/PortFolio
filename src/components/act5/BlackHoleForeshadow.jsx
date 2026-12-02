import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

// Matches 18% of screen shorter side at Stop 5 (D = 18, fov = 45deg)
export const BLACK_HOLE_HORIZON_RADIUS = 2.684

// Phase 0 dark void + razor-thin faint gold ring (normal blending occludes background stars)
const horizonVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const horizonFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uArrival; // 0 during Education foreshadowing -> 1 at Stop 5 arrival

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-2.2R .. +2.2R], so event horizon R is at normalized radius r = 1.0 / 2.2 = 0.4545
    vec2 p = (vUv - vec2(0.5)) * 4.4;
    float r = length(p);
    if (r >= 2.2) discard;

    // Sharp pitch-black event horizon disc for r <= 1.0
    float horizonMask = 1.0 - smoothstep(0.96, 1.02, r);

    // Razor-thin faint gold photon ring hugging r = 1.01, zero grey haze outside it
    float angle = atan(p.y, p.x);
    float shimmer = 0.86 + 0.14 * noise2(vec2(cos(angle) * 3.0 + uTime * 0.18, sin(angle) * 3.0));
    float ringThickness = mix(0.036, 0.022, uArrival);
    float ring = exp(-pow((r - 1.01) / ringThickness, 2.0)) * shimmer;
    float tightAura = exp(-pow((r - 1.02) / 0.09, 2.0)) * 0.14 * uArrival;

    vec3 deepVoid = vec3(0.002, 0.004, 0.012);
    vec3 faintGold = mix(vec3(0.68, 0.45, 0.14), vec3(0.95, 0.72, 0.30), uArrival);
    float ringIntensity = mix(0.46, 0.92, uArrival);

    vec3 col = mix(deepVoid, faintGold * ringIntensity, clamp(ring + tightAura, 0.0, 1.0));
    float alpha = max(horizonMask, max(ring * mix(0.75, 0.95, uArrival), tightAura)) * uOpacity;
    alpha *= 1.0 - smoothstep(1.35, 1.8, r) * (1.0 - horizonMask);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`

// Subtle localized gravitational lensing star-bending warp around the dark spot
const lensingWarpFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uArrival;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float lensedStarLayer(vec2 coord, float scale, float tangStretch) {
    vec2 uv = coord * scale;
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    float acc = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 neighbor = vec2(float(x), float(y));
        vec2 rnd = hash22(cell + neighbor);
        if (rnd.x > 0.78) {
          vec2 pt = neighbor + 0.18 + 0.64 * rnd - f;
          // Stretch gently along tangent direction to mimic Einstein lensed micro-arcs
          float radLen = length(pt);
          float d = radLen * (1.0 + tangStretch * 0.35);
          float star = exp(-d * d * 190.0);
          acc += star * (0.42 + 0.58 * rnd.y);
        }
      }
    }
    return acc;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - vec2(0.5)) * 7.2;
    float r = length(p);
    if (r <= 1.01 || r >= 3.6) discard;

    // Gravitational deflection: radially bend background star coordinates around horizon
    float einstein = 1.18;
    float deflection = (einstein * einstein) / max(r * r, 0.25);
    vec2 warpedPos = p * (1.0 - min(0.62, deflection * 0.48));

    float nearPhoton = exp(-pow((r - 1.16) * 2.8, 2.0));
    float angle = atan(p.y, p.x);
    vec2 tangentOffset = vec2(-sin(angle), cos(angle)) * nearPhoton * 0.18;
    vec2 samplePos = warpedPos + tangentOffset + vec2(uTime * 0.006, -uTime * 0.004);

    float starsA = lensedStarLayer(samplePos, 6.2, nearPhoton);
    float starsB = lensedStarLayer(samplePos + vec2(11.4, -7.2), 10.5, nearPhoton);
    float pinpointStars = starsA * 0.85 + starsB * 0.55;

    float edgeFade = smoothstep(1.01, 1.07, r) * (1.0 - smoothstep(2.1, 3.5, r));
    vec3 starBlue = vec3(0.58, 0.82, 1.0);
    vec3 warmBend = vec3(0.95, 0.72, 0.32);
    vec3 col = mix(starBlue, warmBend, nearPhoton * 0.65);

    float strength = pinpointStars * edgeFade * mix(0.65, 0.95, uArrival);
    float alpha = clamp(strength * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

export default function BlackHoleForeshadow() {
  const rootRef = useRef(null)
  const horizonMatRef = useRef(null)
  const lensingMatRef = useRef(null)

  const contactPos = useMemo(() => STOP_BY_ID.contact.sectionPos, [])

  const resources = useMemo(() => {
    const horizonGeo = new THREE.PlaneGeometry(
      BLACK_HOLE_HORIZON_RADIUS * 4.4,
      BLACK_HOLE_HORIZON_RADIUS * 4.4,
    )
    const lensingGeo = new THREE.PlaneGeometry(
      BLACK_HOLE_HORIZON_RADIUS * 7.2,
      BLACK_HOLE_HORIZON_RADIUS * 7.2,
    )
    return {
      horizonGeo,
      lensingGeo,
      horizonUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uArrival: { value: 0 },
      },
      lensingUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uArrival: { value: 0 },
      },
    }
  }, [])

  useEffect(() => {
    const hMat = horizonMatRef.current
    const lMat = lensingMatRef.current
    return () => {
      resources.horizonGeo.dispose()
      resources.lensingGeo.dispose()
      hMat?.dispose()
      lMat?.dispose()
    }
  }, [resources])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const { act } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    // Reveal subtly as Education (0.80) approaches, handing off cleanly to BlackHole across 0.86..0.94
    const fadeIn = THREE.MathUtils.smoothstep(u, 0.72, 0.80)
    const handoffOut = 1 - THREE.MathUtils.smoothstep(u, 0.86, 0.94)
    const visibility = fadeIn * handoffOut
    const arrival = THREE.MathUtils.smoothstep(u, 0.80, 0.93)
    const shouldRender = visibility > 0.004

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
      if (shouldRender) {
        // Understated tiny pinhole (~0.21x) at Education edge growing smoothly into handoff
        const scale = THREE.MathUtils.lerp(0.21, 0.85, arrival)
        rootRef.current.scale.setScalar(scale)
        rootRef.current.quaternion.copy(state.camera.quaternion)
      }
    }

    if (!shouldRender) return

    const opacity = visibility * THREE.MathUtils.lerp(0.85, 1.0, arrival)
    if (horizonMatRef.current) {
      horizonMatRef.current.uniforms.uTime.value = time
      horizonMatRef.current.uniforms.uOpacity.value = opacity
      horizonMatRef.current.uniforms.uArrival.value = arrival
    }
    if (lensingMatRef.current) {
      lensingMatRef.current.uniforms.uTime.value = time
      lensingMatRef.current.uniforms.uOpacity.value = opacity
      lensingMatRef.current.uniforms.uArrival.value = arrival
    }
  })

  return (
    <group
      ref={rootRef}
      name="black-hole-foreshadow"
      position={contactPos}
      visible={false}
    >
      <mesh geometry={resources.lensingGeo} renderOrder={5}>
        <shaderMaterial
          ref={lensingMatRef}
          uniforms={resources.lensingUniforms}
          vertexShader={horizonVertexShader}
          fragmentShader={lensingWarpFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
      <mesh geometry={resources.horizonGeo} position={[0, 0, 0.02]} renderOrder={6}>
        <shaderMaterial
          ref={horizonMatRef}
          uniforms={resources.horizonUniforms}
          vertexShader={horizonVertexShader}
          fragmentShader={horizonFragmentShader}
          transparent
          depthWrite={false}
        />
      </mesh>
    </group>
  )
}
