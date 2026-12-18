import { forwardRef, useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Effect } from 'postprocessing'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleUniformsRef,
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
    // Analytical BlackHole lensedStars shader handles the delicate 1.1R->3.2R curved Einstein arcs
    // cleanly without sub-pixel scanline aliasing on 1px Points sprites; preserve crisp scene output here.
    outputColor = inputColor;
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
    effect.uniforms.get('uFallbackMode').value = fallbackValRef.current
    effect.uniforms.get('uTime').value = state.clock.elapsedTime

    let liveStrength = strength
    if (strength > 0.004) {
      const pos = STOP_BY_ID.contact.sectionPos
      const effR = BLACK_HOLE_RADIUS * (blackHoleUniformsRef.current.massScale ?? 1.2)
      CENTER_PROJ_SCRATCH.copy(pos).project(state.camera)
      EDGE_PROJ_SCRATCH.copy(pos)
        .addScaledVector(state.camera.up, effR)
        .project(state.camera)

      const cx = CENTER_PROJ_SCRATCH.x * 0.5 + 0.5
      const cy = CENTER_PROJ_SCRATCH.y * 0.5 + 0.5
      const screenRad = Math.abs(EDGE_PROJ_SCRATCH.y - CENTER_PROJ_SCRATCH.y) * 0.5
      liveStrength = strength * THREE.MathUtils.smoothstep(screenRad, 0.044, 0.068)

      effect.uniforms.get('uBhCenter').value.set(cx, cy)
      effect.uniforms.get('uBhRadius').value = screenRad
    }
    effect.uniforms.get('uStrength').value = liveStrength
  })

  return <primitive ref={ref} object={effect} dispose={null} />
})

export default GravitationalLensing
