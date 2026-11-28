import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  journeyTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

export const ABOUT_PLANET_POS = new THREE.Vector3(10.2, 3.6, -18.2)
const SUN_DIR = new THREE.Vector3(0.68, 0.52, -0.52).normalize()

const planetVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const planetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  void main() {
    if (uOpacity <= 0.002) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float ndotl = dot(n, uSunDir);

    // Subtle organic surface detail across the shadowed planet sphere
    float terrain = noise3(vLocalPos * 2.4 + vec3(uTime * 0.015, 0.0, 0.0));

    // Deep cosmic nightside (#03050c) + narrow dawn terminator (#ff5e1a -> #fde68a)
    float dayTerm = smoothstep(-0.18, 0.35, ndotl);
    float horizonBand = exp(-pow(max(abs(ndotl + 0.04), 0.0001) * 5.2, 2.0));
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    vec3 nightSide = vec3(0.0018, 0.0025, 0.006) * (0.75 + 0.5 * terrain);
    vec3 dawnOrange = vec3(1.00, 0.369, 0.102); // #ff5e1a
    vec3 dawnGold = vec3(0.992, 0.902, 0.541);  // #fde68a
    vec3 atmoBlue = vec3(0.220, 0.741, 0.973);  // #38bdf8

    vec3 surface = mix(nightSide, dawnGold * (0.55 + 0.35 * terrain), dayTerm * 0.52);
    surface += dawnOrange * horizonBand * 0.52;
    surface += atmoBlue * fresnel * (0.28 + 0.45 * smoothstep(-0.35, 0.25, ndotl));

    gl_FragColor = vec4(surface, uOpacity);
  }
`

export default function AboutPlanetSilhouette() {
  const meshRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)
  const warmedRef = useRef(false)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunDir: { value: SUN_DIR },
    }),
    [],
  )

  useEffect(() => {
    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const act = usePortfolioStore.getState().act
    const jt = journeyTimelineRef.current.time

    if (!warmedRef.current) {
      warmedRef.current = true
      if (meshRef.current) meshRef.current.visible = true
      if (matRef.current) matRef.current.uniforms.uOpacity.value = 0
      return
    }

    if (act < 5 && jt < 6.5) {
      if (meshRef.current) meshRef.current.visible = false
      return
    }

    const fadeIn =
      act >= 5 ? 1 : THREE.MathUtils.clamp((jt - 6.6) / 1.4, 0, 1)
    const easedFade = fadeIn * fadeIn * (3 - 2 * fadeIn)

    if (meshRef.current) {
      meshRef.current.visible = true
      meshRef.current.rotation.y += dt * 0.04
    }
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = state.clock.elapsedTime
      matRef.current.uniforms.uOpacity.value = easedFade
    }
  })

  return (
    <mesh
      ref={meshRef}
      name="about-planet-silhouette"
      position={ABOUT_PLANET_POS}
      visible={false}
      renderOrder={7}
    >
      <sphereGeometry ref={geoRef} args={[1.45, 48, 48]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={planetVertexShader}
        fragmentShader={planetFragmentShader}
        transparent
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}
