import { forwardRef, useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Effect } from 'postprocessing'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { R as BLACK_HOLE_RADIUS } from './BlackHole'

const lensingFragmentShader = /* glsl */ `
  uniform vec2 uBhCenter;
  uniform float uBhRadius;
  uniform float uAspect;
  uniform float uStrength;
  uniform float uFallbackMode;
  uniform float uTime;

  vec3 sampleSafe(vec2 coord) {
    return texture2D(inputBuffer, clamp(coord, vec2(0.001), vec2(0.999))).rgb;
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    if (uStrength <= 0.004 || uBhRadius <= 0.002) {
      outputColor = inputColor;
      return;
    }

    vec2 rel = (uv - uBhCenter) * vec2(uAspect, 1.0);
    float dist = length(rel);
    float rn = dist / uBhRadius;

    // Keep event horizon shadow (0..R) pure flat #000000 without Bloom/halo grey wash
    if (rn <= 0.992) {
      float lum = max(inputColor.r, max(inputColor.g, inputColor.b));
      if (lum < 0.14) {
        outputColor = vec4(0.0, 0.0, 0.0, inputColor.a);
        return;
      }
      outputColor = inputColor;
      return;
    }
    if (rn <= 1.24 || rn >= 3.8) {
      outputColor = inputColor;
      return;
    }

    vec2 dir = rel / max(dist, 0.0001);
    vec2 aspectInv = vec2(1.0 / uAspect, 1.0);

    // Fast path when FPS < 40 or on mobile
    if (uFallbackMode >= 0.98) {
      outputColor = inputColor;
      return;
    }

    float baseLuma = max(inputColor.r, max(inputColor.g, inputColor.b));
    // Protect ALL warm accretion/outer disc plasma (which has R > B) and bright elements from distortion
    float isWarmPlasma = smoothstep(0.008, 0.030, inputColor.r - inputColor.b * 0.95);
    float inDiscZone = (1.0 - smoothstep(0.24, 0.44, abs(dir.y))) * (1.0 - smoothstep(2.5, 3.6, rn));
    float skyMask = (1.0 - smoothstep(0.08, 0.24, baseLuma)) * (1.0 - isWarmPlasma) * (1.0 - inDiscZone);
    if (skyMask <= 0.004) {
      outputColor = inputColor;
      return;
    }

    // 1 / r gravitational deflection over ~1.25R -> 3.2R: displace stars radially outward
    float ringWindow = smoothstep(1.26, 1.44, rn) * (1.0 - smoothstep(2.90, 3.45, rn));
    float warpAmt = (0.38 / max(rn, 1.15)) * ringWindow * uBhRadius * uStrength;
    vec2 warpedRel = rel - dir * warpAmt;
    float warpedDist = max(length(warpedRel), uBhRadius * 1.18);
    float warpedAngle = atan(dir.y, dir.x);
    vec2 warpedUv = uBhCenter + vec2(cos(warpedAngle), sin(warpedAngle)) * warpedDist * aspectInv;

    vec3 centerTap = sampleSafe(warpedUv);
    float centerCool = clamp(1.0 - smoothstep(0.02, 0.08, centerTap.r - centerTap.b), 0.0, 1.0);
    float centerLuma = max(centerTap.r, max(centerTap.g, centerTap.b));

    // Only dim unbent stars where open skyMask is clear
    vec3 skyBase = inputColor.rgb * (1.0 - ringWindow * skyMask * 0.88);
    vec3 lensedBg = mix(
      skyBase,
      centerTap,
      clamp(centerCool * smoothstep(0.015, 0.10, centerLuma), 0.0, 1.0)
    );

    // Dense 21-tap curved polar sampling (<= 2px step) stretches background stars into crisp unbroken Einstein arcs
    float arcStrength = (1.0 / pow(max(rn * 0.72, 0.88), 1.15)) * ringWindow * uStrength * (1.0 - uFallbackMode);
    if (arcStrength > 0.02) {
      float totalArcRad = clamp(0.115 / max(rn * 0.76, 0.85), 0.026, 0.115) * arcStrength;
      vec3 arcAccum = vec3(0.0);
      for (int i = -10; i <= 10; i++) {
        float fi = float(i) * 0.1; // -1.0 .. +1.0
        float tapAng = warpedAngle + fi * totalArcRad;
        // Skip taps that enter the bright horizontal disc belt
        float tapInDisc = (1.0 - smoothstep(0.24, 0.44, abs(sin(tapAng)))) * (1.0 - smoothstep(2.5, 3.6, rn));
        vec2 tapUv = uBhCenter + vec2(cos(tapAng), sin(tapAng)) * warpedDist * aspectInv;
        vec3 s = sampleSafe(tapUv);
        float sLuma = max(s.r, max(s.g, s.b));
        float isCoolStar = 1.0 - smoothstep(0.02, 0.07, s.r - s.b);
        float isPointStar = smoothstep(0.025, 0.14, sLuma) * (1.0 - smoothstep(1.25, 2.05, sLuma));
        float gauss = exp(-fi * fi * 2.0);
        arcAccum = max(arcAccum, s * (gauss * isCoolStar * isPointStar * (1.0 - tapInDisc)));
      }
      lensedBg = max(lensedBg, arcAccum * (1.18 + 0.72 * arcStrength));
    }

    outputColor = vec4(mix(inputColor.rgb, lensedBg, skyMask), inputColor.a);
  }
`

class GravitationalLensingEffectImpl extends Effect {
  constructor() {
    super('GravitationalLensingEffect', lensingFragmentShader, {
      uniforms: new Map([
        ['uBhCenter', new THREE.Uniform(new THREE.Vector2(0.38, 0.5))],
        ['uBhRadius', new THREE.Uniform(0.18)],
        ['uAspect', new THREE.Uniform(1.6)],
        ['uStrength', new THREE.Uniform(0.0)],
        ['uFallbackMode', new THREE.Uniform(0.0)],
        ['uTime', new THREE.Uniform(0.0)],
      ]),
    })
  }
}

const CENTER_PROJ_SCRATCH = new THREE.Vector3()
const EDGE_PROJ_SCRATCH = new THREE.Vector3()

const GravitationalLensing = forwardRef(function GravitationalLensing(_, ref) {
  const effect = useMemo(() => new GravitationalLensingEffectImpl(), [])

  const fpsWindowRef = useRef({ frames: 0, elapsed: 0, warmup: 0, downgraded: false })
  const fallbackValRef = useRef(0)

  useEffect(() => {
    return () => {
      effect.dispose()
    }
  }, [effect])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.25)
    const { act } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768
    const u = scrollProgressRef.current

    // Rolling frame-time FPS monitor (< 40 FPS or mobile auto-downgrades to cheap Einstein glow)
    const monitor = fpsWindowRef.current
    if (act === 5 && u >= 0.72) {
      monitor.warmup += dt
      if (monitor.warmup > 1.5 && delta < 0.25) {
        monitor.frames += 1
        monitor.elapsed += delta
        if (monitor.elapsed >= 0.5) {
          const avgFps = monitor.frames / monitor.elapsed
          if (avgFps < 40) monitor.downgraded = true
          else if (avgFps > 46) monitor.downgraded = false
          monitor.frames = 0
          monitor.elapsed = 0
        }
      }
    }

    const wantFallback = isMobile || monitor.downgraded ? 1.0 : 0.0
    fallbackValRef.current = THREE.MathUtils.damp(
      fallbackValRef.current,
      wantFallback,
      6,
      Math.min(dt, 0.1),
    )

    const active = act === 5 && u >= 0.85
    const strength = active ? THREE.MathUtils.smoothstep(u, 0.85, 0.97) : 0

    const aspect = state.size.width / Math.max(1, state.size.height)
    effect.uniforms.get('uAspect').value = aspect
    effect.uniforms.get('uStrength').value = strength
    effect.uniforms.get('uFallbackMode').value = fallbackValRef.current
    effect.uniforms.get('uTime').value = state.clock.elapsedTime

    if (strength > 0.004) {
      const pos = STOP_BY_ID.contact.sectionPos
      CENTER_PROJ_SCRATCH.copy(pos).project(state.camera)
      EDGE_PROJ_SCRATCH.copy(pos)
        .addScaledVector(state.camera.up, BLACK_HOLE_RADIUS)
        .project(state.camera)

      const cx = CENTER_PROJ_SCRATCH.x * 0.5 + 0.5
      const cy = CENTER_PROJ_SCRATCH.y * 0.5 + 0.5
      const screenRad = Math.abs(EDGE_PROJ_SCRATCH.y - CENTER_PROJ_SCRATCH.y) * 0.5

      effect.uniforms.get('uBhCenter').value.set(cx, cy)
      effect.uniforms.get('uBhRadius').value = screenRad
    }
  })

  return <primitive ref={ref} object={effect} dispose={null} />
})

export default GravitationalLensing
