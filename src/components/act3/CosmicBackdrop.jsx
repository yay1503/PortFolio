import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  journeyTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uViolet;
  uniform vec3 uBlue;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);

    float a = hash22(i).x;
    float b = hash22(i + vec2(1.0, 0.0)).x;
    float c = hash22(i + vec2(0.0, 1.0)).x;
    float d = hash22(i + vec2(1.0, 1.0)).x;

    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      value += amp * valueNoise(p);
      p = rot * p * 2.02 + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return value;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * vec2(1.15, 1.4);
    float distSq = dot(centered, centered);

    // Smooth radial vignette fading to pure #03050c well before screen edges
    float radial = exp(-distSq * 5.2) * smoothstep(0.75, 0.14, sqrt(distSq));
    if (radial <= 0.002) discard;

    vec2 driftA = vec2(uTime * 0.022, -uTime * 0.014);
    vec2 driftB = vec2(-uTime * 0.016, uTime * 0.019);

    vec2 p = centered * 2.6;
    float warp = fbm(p + driftA);
    float gas = fbm(p * 1.25 + vec2(warp * 0.85, -warp * 0.65) + driftB);

    float cloud = smoothstep(0.28, 0.88, gas);
    vec3 color = mix(uViolet, uBlue, smoothstep(0.3, 0.72, warp));

    // Keep overall strength strictly subtle (0.18-0.24) behind "JAY PATIL"
    float alpha = cloud * radial * 0.22 * uFade;
    gl_FragColor = vec4(color, alpha);
  }
`

const remnantVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const remnantFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uAge;
  uniform float uFade;
  uniform vec3 uBlue;
  uniform vec3 uViolet;
  uniform vec3 uOrange;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);

    float a = hash22(i).x;
    float b = hash22(i + vec2(1.0, 0.0)).x;
    float c = hash22(i + vec2(0.0, 1.0)).x;
    float d = hash22(i + vec2(1.0, 1.0)).x;

    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      value += amp * valueNoise(p);
      p = rot * p * 2.05 + vec2(11.3, 23.9);
      amp *= 0.5;
    }
    return value;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = max(length(centered), 0.0001);
    if (r > 0.98) discard;

    // Seamless angular coordinates on the unit circle for wispy filaments
    vec2 dir = centered / r;
    float wispA = fbm(dir * 3.6 + vec2(r * 2.6 - uTime * 0.035, uTime * 0.025));
    float wispB = fbm(dir * 6.8 + vec2(-uTime * 0.022, r * 4.1));

    // Faint, slowly expanding remnant ring framing the formed name
    float baseRadius = 0.56 + 0.14 * (1.0 - exp(-uAge * 0.14)) + uAge * 0.003;
    float distortedR = r + (wispA - 0.5) * 0.095;
    float delta = distortedR - baseRadius;

    float dCore = delta / 0.024;
    float dHalo = delta / 0.07;
    float ringCore = exp(-dCore * dCore);
    float outerHalo = exp(-dHalo * dHalo) * 0.36;
    float wispMask = smoothstep(0.22, 0.82, wispB);

    float edgeFade = smoothstep(0.98, 0.74, r);

    // Faint electric blue outer rim + subtle violet & cooled orange inner wisps
    float innerMix = smoothstep(0.03, -0.04, delta);
    vec3 coolTone = mix(uBlue, uViolet, innerMix * 0.65);
    vec3 color = mix(coolTone, uOrange, innerMix * wispB * 0.34);

    float alpha = (ringCore + outerHalo) * wispMask * edgeFade * 0.135 * uFade;
    gl_FragColor = vec4(color, alpha);
  }
`

export default function CosmicBackdrop() {
  const nebulaGeoRef = useRef(null)
  const nebulaMatRef = useRef(null)
  const remnantGeoRef = useRef(null)
  const remnantMatRef = useRef(null)

  const ageRef = useRef(0)
  const fadeRef = useRef(0)

  const nebulaUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFade: { value: 0 },
      uViolet: { value: new THREE.Color('#7c3aed') },
      uBlue: { value: new THREE.Color('#3b82f6') },
    }),
    [],
  )

  const remnantUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAge: { value: 0 },
      uFade: { value: 0 },
      uBlue: { value: new THREE.Color('#38bdf8') },
      uViolet: { value: new THREE.Color('#7c3aed') },
      uOrange: { value: new THREE.Color('#ff5e1a') },
    }),
    [],
  )

  useEffect(() => {
    const nebulaGeo = nebulaGeoRef.current
    const nebulaMat = nebulaMatRef.current
    const remnantGeo = remnantGeoRef.current
    const remnantMat = remnantMatRef.current

    return () => {
      nebulaGeo?.dispose()
      nebulaMat?.dispose()
      remnantGeo?.dispose()
      remnantMat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const activeAct = usePortfolioStore.getState().act
    ageRef.current += dt

    if (activeAct === 4) {
      const jt = journeyTimelineRef.current.time
      fadeRef.current = Math.max(0, 1 - jt / 0.95)
    } else if (fadeRef.current < 1) {
      fadeRef.current = Math.min(1, fadeRef.current + dt / 1.4)
    }

    const time = state.clock.elapsedTime
    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = time
      nebulaMatRef.current.uniforms.uFade.value = fadeRef.current
    }

    if (remnantMatRef.current) {
      remnantMatRef.current.uniforms.uTime.value = time
      remnantMatRef.current.uniforms.uAge.value = ageRef.current
      remnantMatRef.current.uniforms.uFade.value = fadeRef.current
    }
  })

  return (
    <group name="cosmic-backdrop">
      {/* Drifting violet & electric-blue fBm nebula clouds behind the name */}
      <mesh position={[0, 0, -12]} renderOrder={0}>
        <planeGeometry ref={nebulaGeoRef} args={[32, 20]} />
        <shaderMaterial
          ref={nebulaMatRef}
          uniforms={nebulaUniforms}
          vertexShader={nebulaVertexShader}
          fragmentShader={nebulaFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Slowly expanding supernova remnant ring */}
      <mesh position={[0, 0, -4]} renderOrder={2}>
        <planeGeometry ref={remnantGeoRef} args={[14, 14]} />
        <shaderMaterial
          ref={remnantMatRef}
          uniforms={remnantUniforms}
          vertexShader={remnantVertexShader}
          fragmentShader={remnantFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
