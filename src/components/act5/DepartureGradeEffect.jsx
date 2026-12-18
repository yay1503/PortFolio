import { forwardRef, useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { Effect } from 'postprocessing'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const departureGradeFragmentShader = /* glsl */ `
  uniform float uGradeWeight;
  uniform float uExposure;

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    // 100% bit-for-bit untouched pass-through on Stops 0-5 (Contact Rest & Opening/Galaxy)
    if (uGradeWeight <= 0.001) {
      outputColor = inputColor;
      return;
    }

    vec3 linearRgb = max(vec3(0.0), inputColor.rgb);
    vec3 graded = acesFilm(linearRgb * uExposure);
    outputColor = vec4(mix(inputColor.rgb, graded, uGradeWeight), inputColor.a);
  }
`

class DepartureGradeEffectImpl extends Effect {
  constructor() {
    super('DepartureGradeEffect', departureGradeFragmentShader, {
      uniforms: new Map([
        ['uGradeWeight', new THREE.Uniform(0.0)],
        ['uExposure', new THREE.Uniform(1.0)],
      ]),
    })
  }
}

const DepartureGradeEffect = forwardRef(function DepartureGradeEffect(_, ref) {
  const effect = useMemo(() => new DepartureGradeEffectImpl(), [])

  useEffect(() => {
    return () => {
      effect.dispose()
    }
  }, [effect])

  useFrame(() => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0

    // Strictly 0.0 on Stops 0-5 & Contact Rest (dep <= 0.01); ramps cleanly across Wake (0.01 -> 0.12)
    // and fades cleanly back down in final silence (0.88 -> 0.94)
    const wakeIn = act === 5 ? THREE.MathUtils.smoothstep(dep, 0.01, 0.12) : 0
    const endFade = act === 5 && dep >= 0.88 ? 1 - THREE.MathUtils.smoothstep(dep, 0.88, 0.94) : 1
    const weight = wakeIn * endFade
    const exposure = THREE.MathUtils.lerp(1.0, 1.10, weight)

    effect.uniforms.get('uGradeWeight').value = weight
    effect.uniforms.get('uExposure').value = exposure
  })

  return <primitive ref={ref} object={effect} dispose={null} />
})

export default DepartureGradeEffect
