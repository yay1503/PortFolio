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
    if (rn <= 1.05 || rn >= 6.5) {
      outputColor = inputColor;
      return;
    }

    vec2 dir = rel / max(dist, 0.0001);
    vec2 tang = vec2(-dir.y, dir.x);
    vec2 aspectInv = vec2(1.0 / uAspect, 1.0);

    // Keep Einstein ring whisper-subtle only where stars/arcs shimmer (no grey circular halo in empty space)
    float einsteinBand = exp(-pow((rn - 2.0) / 0.06, 2.0));
    float arcPattern = pow(0.5 + 0.5 * sin(atan(dir.y, dir.x) * 5.0 + uTime * 0.45), 3.0);
    vec3 einsteinTint = mix(vec3(0.45, 0.72, 1.0), vec3(1.0, 0.84, 0.48), 0.48);
    vec3 einsteinGlow = einsteinTint * einsteinBand * (0.0008 * arcPattern) * uStrength;

    // Fast path when FPS < 40 or on mobile: cheap procedural Einstein-ring glow only
    if (uFallbackMode >= 0.98) {
      outputColor = vec4(inputColor.rgb + einsteinGlow, inputColor.a);
      return;
    }

    // 1 / r gravitational displacement outside R, smoothly gated outside inner disc/arch core
    float radialFalloff = (1.0 / max(rn, 1.05)) * smoothstep(1.05, 1.38, rn) * (1.0 - smoothstep(4.5, 6.4, rn));
    float baseLuma = max(inputColor.r, max(inputColor.g, inputColor.b));
    float skyMask = 1.0 - smoothstep(0.14, 0.36, baseLuma);

    // Pull background starlight radially outward (1 / r) around the Black Hole
    float warpAmt = radialFalloff * uBhRadius * 0.18 * uStrength * skyMask * (1.0 - uFallbackMode);
    vec2 warpedUv = uv - (dir * aspectInv) * warpAmt;
    vec3 warpedCol = sampleSafe(warpedUv);

    // Keep only starlight/background glints (avoid duplicating wide HDR accretion plasma blobs)
    float warpLuma = max(warpedCol.r, max(warpedCol.g, warpedCol.b));
    vec3 lensedBg = mix(inputColor.rgb, warpedCol, clamp(skyMask * smoothstep(0.05, 0.25, warpLuma), 0.0, 1.0));

    // Tangential starlight stretching into subtle curved arcs around ~2R
    float arcWeight = exp(-pow((rn - 2.0) / 0.65, 2.0)) * skyMask * (1.0 - uFallbackMode) * uStrength;
    if (arcWeight > 0.02) {
      float arcStep = uBhRadius * 0.055 * arcWeight;
      vec2 tOff = tang * aspectInv * arcStep;
      vec3 s1 = sampleSafe(warpedUv - tOff);
      vec3 s2 = sampleSafe(warpedUv + tOff);
      vec3 s3 = sampleSafe(warpedUv - tOff * 2.0);
      vec3 s4 = sampleSafe(warpedUv + tOff * 2.0);

      vec3 streak = max(max(s1, s2), max(s3, s4) * 0.78);
      float streakLuma = max(streak.r, max(streak.g, streak.b));
      // Only smear crisp background stars (ignore wide saturated disc)
      float isStarGlint = smoothstep(0.08, 0.42, streakLuma) * (1.0 - smoothstep(1.1, 1.6, streakLuma));
      lensedBg = max(lensedBg, streak * (arcWeight * 1.15 * isStarGlint));
    }

    outputColor = vec4(lensedBg + einsteinGlow, inputColor.a);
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
