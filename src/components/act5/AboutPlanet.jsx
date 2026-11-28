import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  journeyTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

// Camera looks at (10.2, 3.6, -18.2) at Stop 0; placing the planet at (8.0, 3.45, -19.4)
// frames it off-center to the left on desktop to leave breathing room on the right.
export const ABOUT_PLANET_POS = new THREE.Vector3(8.0, 3.45, -19.4)
const ABOUT_PLANET_MOBILE_POS = new THREE.Vector3(10.0, 3.6, -18.3)
const WORLD_SCRATCH_POS = new THREE.Vector3()
const SUN_DIR_SCRATCH = new THREE.Vector3()

const MOON_ORBITS = [
  {
    radius: 2.18,
    speed: 0.34,
    phase: 0.45,
    tiltX: 0.36,
    tiltZ: 0.22,
    size: 0.072,
    color: '#bae6fd',
  },
  {
    radius: 2.66,
    speed: -0.24,
    phase: 2.15,
    tiltX: -0.28,
    tiltZ: 0.44,
    size: 0.086,
    color: '#e2e8f0',
  },
  {
    radius: 3.16,
    speed: 0.19,
    phase: 3.9,
    tiltX: 0.48,
    tiltZ: -0.24,
    size: 0.092,
    color: '#fde68a',
  },
  {
    radius: 3.68,
    speed: -0.14,
    phase: 5.35,
    tiltX: -0.4,
    tiltZ: -0.36,
    size: 0.078,
    color: '#c4b5fd',
  },
]

const GLSL_3D_FBM = /* glsl */ `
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

  float fbm5(vec3 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 5; i++) {
      v += amp * noise3(p);
      p = p * 2.04 + vec3(13.7, -7.3, 9.1);
      amp *= 0.5;
    }
    return v;
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const planetSurfaceFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_FBM}

  void main() {
    if (uOpacity <= 0.002) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    // Domain-warped 3D fBm for deep oceans and textured continental ridges
    vec3 warp = vec3(
      fbm5(p * 2.1 + vec3(1.4, -2.2, 0.7)),
      fbm5(p * 2.1 + vec3(-3.1, 1.9, 2.4)),
      fbm5(p * 2.1 + vec3(2.8, 0.6, -1.5))
    );
    float elevation = fbm5(p * 2.6 + (warp - 0.5) * 0.95);
    float ridge = 1.0 - abs(noise3(p * 8.4 + warp * 1.4) * 2.0 - 1.0);
    float micro = noise3(p * 18.0);

    float landMask = smoothstep(0.47, 0.52, elevation);
    float mountainMask = smoothstep(0.57, 0.78, elevation + ridge * 0.14);

    // Base surface palette (linear space)
    vec3 deepOcean = vec3(0.004, 0.011, 0.036);
    vec3 shelfOcean = vec3(0.009, 0.032, 0.088);
    vec3 darkBasalt = vec3(0.016, 0.025, 0.056);
    vec3 ridgeSlate = vec3(0.052, 0.068, 0.115);

    vec3 oceanCol = mix(deepOcean, shelfOcean, smoothstep(0.28, 0.49, elevation));
    vec3 landCol = mix(darkBasalt, ridgeSlate, mountainMask * 0.85 + micro * 0.15);
    vec3 albedo = mix(oceanCol, landCol, landMask);

    // Slow-creeping sunrise illumination along upper-right terminator
    float ndotl = dot(n, normalize(uSunDir));
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float sunlit = smoothstep(-0.1, 0.52, ndotl);
    float terminator = exp(-pow(max(abs(ndotl + 0.02), 0.0001) * 4.8, 2.0));

    // Specular glint on oceans near the sunrise horizon
    vec3 halfVec = normalize(normalize(uSunDir) + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 42.0) * (1.0 - landMask) * smoothstep(-0.08, 0.25, ndotl);

    // Night side (#050914 deep navy-black) with subtle city-light & mineral specks on land
    vec3 nightBase = mix(vec3(0.0022, 0.0045, 0.014), albedo * 0.35, 0.5);
    float darkZone = 1.0 - smoothstep(-0.26, 0.04, ndotl);
    float clusterNoise = noise3(p * 7.5 + vec3(4.2, -1.9, 2.8));
    float gridSpeck = smoothstep(0.79, 0.94, noise3(p * 34.0)) * smoothstep(0.55, 0.82, clusterNoise);
    float cityGlow = gridSpeck * landMask * darkZone * (0.65 + 0.35 * sin(uTime * 1.4 + micro * 12.0));

    vec3 sunriseOrange = vec3(1.0, 0.30, 0.055);  // linear #ff8c42
    vec3 sunriseGold = vec3(0.985, 0.785, 0.30);  // linear #fde68a
    vec3 coolAtmo = vec3(0.039, 0.510, 0.941);    // linear #38bdf8

    vec3 litColor = albedo * (0.35 + 1.85 * sunlit) * mix(sunriseOrange, sunriseGold, smoothstep(0.02, 0.45, ndotl));
    litColor += sunriseOrange * terminator * (0.28 + 0.35 * landMask * ridge);
    litColor += sunriseGold * spec * 1.35;

    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.6);
    vec3 rimTint = mix(coolAtmo * 0.45, sunriseGold * 0.85, smoothstep(-0.15, 0.35, ndotl));

    vec3 nightGlints = mix(sunriseOrange, sunriseGold, micro) * cityGlow * 0.85;
    vec3 color = mix(nightBase, litColor, sunlit) + nightGlints + rimTint * fresnel;

    gl_FragColor = vec4(color, uOpacity);
  }
`

const cloudFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vNormalWorld;
  varying vec3 vLocalDir;

  ${GLSL_3D_FBM}

  void main() {
    if (uOpacity <= 0.002) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 p = normalize(vLocalDir);

    vec3 swirl = vec3(
      fbm5(p * 3.1 + vec3(uTime * 0.012, -uTime * 0.008, 0.0)),
      fbm5(p * 3.1 + vec3(3.1, uTime * 0.01, -2.4)),
      0.0
    );
    float density = fbm5(p * 3.9 + swirl * 0.7 + vec3(uTime * 0.014, 0.0, -uTime * 0.01));
    float wisps = smoothstep(0.47, 0.78, density);
    if (wisps <= 0.004) discard;

    float ndotl = dot(n, normalize(uSunDir));
    float sunlit = smoothstep(-0.16, 0.45, ndotl);
    float terminator = exp(-pow(max(abs(ndotl + 0.03), 0.0001) * 4.5, 2.0));

    vec3 nightCloud = vec3(0.015, 0.032, 0.075);
    vec3 sunsetCloud = vec3(1.0, 0.34, 0.075);
    vec3 dayCloud = vec3(0.985, 0.84, 0.46);

    vec3 col = mix(nightCloud, dayCloud, sunlit);
    col = mix(col, sunsetCloud, terminator * 0.7);

    // Keep night-side clouds very faint so night city/mineral glints read cleanly
    float alpha = wisps * (0.08 + 0.38 * sunlit + 0.22 * terminator) * uOpacity;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.55));
  }
`

const atmosphereFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.002) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float ndotl = dot(n, normalize(uSunDir));

    // Crisp outer Fresnel atmosphere rim peaking right near the limb
    float rim = pow(max(1.0 - ndotv, 0.0001), 4.0);
    float sunFactor = smoothstep(-0.28, 0.42, ndotl);

    vec3 electricBlue = vec3(0.18, 0.68, 1.15);   // #38bdf8 cool rim
    vec3 hdrGold = vec3(2.25, 1.48, 0.55);        // HDR > 1.3 sunlit rim for selective bloom
    vec3 sunriseWarm = vec3(1.85, 0.68, 0.16);    // #ff8c42 terminator boost

    vec3 rimColor = mix(electricBlue, sunriseWarm, smoothstep(-0.18, 0.15, ndotl));
    rimColor = mix(rimColor, hdrGold, smoothstep(0.08, 0.52, ndotl));

    float strength = rim * (0.35 + 1.15 * sunFactor) * uOpacity;
    gl_FragColor = vec4(rimColor * strength, clamp(strength, 0.0, 1.0));
  }
`

export default function AboutPlanet() {
  const rootRef = useRef(null)
  const planetMeshRef = useRef(null)
  const cloudMeshRef = useRef(null)
  const moonGroupRefs = useRef([])
  const ringGeoRefs = useRef([])
  const ringMatRefs = useRef([])
  const moonMeshGeoRefs = useRef([])
  const moonMeshMatRefs = useRef([])
  const hitGeoRefs = useRef([])
  const hitMatRefs = useRef([])

  const planetGeoRef = useRef(null)
  const planetMatRef = useRef(null)
  const cloudGeoRef = useRef(null)
  const cloudMatRef = useRef(null)
  const atmoGeoRef = useRef(null)
  const atmoMatRef = useRef(null)
  const warmedRef = useRef(false)

  const [hoveredMoon, setHoveredMoon] = useState(null)

  const moons = portfolioData.about.moons

  const planetUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.66, 0.56, -0.5).normalize() },
    }),
    [],
  )

  const cloudUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.66, 0.56, -0.5).normalize() },
    }),
    [],
  )

  const atmoUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.66, 0.56, -0.5).normalize() },
    }),
    [],
  )

  useEffect(() => {
    const planetGeo = planetGeoRef.current
    const planetMat = planetMatRef.current
    const cloudGeo = cloudGeoRef.current
    const cloudMat = cloudMatRef.current
    const atmoGeo = atmoGeoRef.current
    const atmoMat = atmoMatRef.current
    const rGeos = [...ringGeoRefs.current]
    const rMats = [...ringMatRefs.current]
    const mGeos = [...moonMeshGeoRefs.current]
    const mMats = [...moonMeshMatRefs.current]
    const hGeos = [...hitGeoRefs.current]
    const hMats = [...hitMatRefs.current]

    return () => {
      document.body.style.cursor = 'auto'
      planetGeo?.dispose()
      planetMat?.dispose()
      cloudGeo?.dispose()
      cloudMat?.dispose()
      atmoGeo?.dispose()
      atmoMat?.dispose()
      rGeos.forEach((g) => g?.dispose())
      rMats.forEach((m) => m?.dispose())
      mGeos.forEach((g) => g?.dispose())
      mMats.forEach((m) => m?.dispose())
      hGeos.forEach((g) => g?.dispose())
      hMats.forEach((m) => m?.dispose())
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const act = usePortfolioStore.getState().act
    const jt = journeyTimelineRef.current.time

    if (!warmedRef.current) {
      warmedRef.current = true
      if (rootRef.current) rootRef.current.visible = true
      if (planetMatRef.current) planetMatRef.current.uniforms.uOpacity.value = 0
      if (cloudMatRef.current) cloudMatRef.current.uniforms.uOpacity.value = 0
      if (atmoMatRef.current) atmoMatRef.current.uniforms.uOpacity.value = 0
      return
    }

    if (act < 5 && jt < 6.5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const fadeIn =
      act >= 5 ? 1 : THREE.MathUtils.clamp((jt - 6.6) / 1.4, 0, 1)
    const easedFade = fadeIn * fadeIn * (3 - 2 * fadeIn)

    // Keep planet off-center left on desktop, centered cleanly on narrow portrait screens
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.65) / 0.55, 0, 1)
    WORLD_SCRATCH_POS.lerpVectors(
      ABOUT_PLANET_MOBILE_POS,
      ABOUT_PLANET_POS,
      desktopMix,
    )

    // Slow-creeping sunrise terminator along the upper-right limb
    const creep = Math.sin(time * 0.05) * 0.16
    SUN_DIR_SCRATCH.set(0.64 + creep * 0.25, 0.56, -0.52 + creep).normalize()

    if (rootRef.current) {
      rootRef.current.visible = true
      rootRef.current.position.copy(WORLD_SCRATCH_POS)
      rootRef.current.scale.setScalar(THREE.MathUtils.lerp(0.76, 1.0, desktopMix))
    }

    if (planetMeshRef.current) {
      planetMeshRef.current.rotation.y += dt * 0.022
    }
    if (cloudMeshRef.current) {
      cloudMeshRef.current.rotation.y += dt * 0.036
    }

    if (planetMatRef.current) {
      planetMatRef.current.uniforms.uTime.value = time
      planetMatRef.current.uniforms.uOpacity.value = easedFade
      planetMatRef.current.uniforms.uSunDir.value.copy(SUN_DIR_SCRATCH)
    }
    if (cloudMatRef.current) {
      cloudMatRef.current.uniforms.uTime.value = time
      cloudMatRef.current.uniforms.uOpacity.value = easedFade
      cloudMatRef.current.uniforms.uSunDir.value.copy(SUN_DIR_SCRATCH)
    }
    if (atmoMatRef.current) {
      atmoMatRef.current.uniforms.uOpacity.value = easedFade
      atmoMatRef.current.uniforms.uSunDir.value.copy(SUN_DIR_SCRATCH)
    }

    // Orbit 4 fact moons smoothly along tilted rings
    for (let i = 0; i < MOON_ORBITS.length; i++) {
      const orbit = MOON_ORBITS[i]
      const moonGroup = moonGroupRefs.current[i]
      if (moonGroup) {
        const angle = orbit.phase + time * orbit.speed
        moonGroup.position.set(
          Math.cos(angle) * orbit.radius,
          0,
          Math.sin(angle) * orbit.radius,
        )
      }
      const ringMat = ringMatRefs.current[i]
      if (ringMat) {
        ringMat.opacity = 0.13 * easedFade
      }
      const moonMat = moonMeshMatRefs.current[i]
      if (moonMat) {
        moonMat.opacity = easedFade
      }
    }
  })

  const radius = 1.48

  return (
    <group
      ref={rootRef}
      name="about-planet"
      position={ABOUT_PLANET_POS}
      visible={false}
    >
      {/* 1. Procedural Ocean / Continent / Night-City-Glint Planet */}
      <mesh ref={planetMeshRef} renderOrder={7}>
        <sphereGeometry ref={planetGeoRef} args={[radius, 64, 64]} />
        <shaderMaterial
          ref={planetMatRef}
          uniforms={planetUniforms}
          vertexShader={planetVertexShader}
          fragmentShader={planetSurfaceFragmentShader}
          transparent
          depthWrite
          toneMapped={false}
        />
      </mesh>

      {/* 2. Concentric Drifting Cloud Layer (radius * 1.015) */}
      <mesh ref={cloudMeshRef} renderOrder={8}>
        <sphereGeometry ref={cloudGeoRef} args={[radius * 1.015, 64, 64]} />
        <shaderMaterial
          ref={cloudMatRef}
          uniforms={cloudUniforms}
          vertexShader={planetVertexShader}
          fragmentShader={cloudFragmentShader}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* 3. Crisp Outer Fresnel Atmosphere Rim (radius * 1.05, HDR sunrise bloom) */}
      <mesh renderOrder={9}>
        <sphereGeometry ref={atmoGeoRef} args={[radius * 1.05, 64, 64]} />
        <shaderMaterial
          ref={atmoMatRef}
          uniforms={atmoUniforms}
          vertexShader={planetVertexShader}
          fragmentShader={atmosphereFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* 4. 4 Orbiting Fact Moons from portfolioData.about.moons */}
      {MOON_ORBITS.map((orbit, idx) => {
        const moonInfo = moons[idx]
        const isHovered = hoveredMoon === idx
        return (
          <group
            key={moonInfo ? moonInfo.label : idx}
            rotation={[orbit.tiltX, 0, orbit.tiltZ]}
          >
            {/* Ultra-faint orbital hairline ring */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={6}>
              <ringGeometry
                ref={(el) => {
                  ringGeoRefs.current[idx] = el
                }}
                args={[orbit.radius - 0.008, orbit.radius + 0.008, 96]}
              />
              <meshBasicMaterial
                ref={(el) => {
                  ringMatRefs.current[idx] = el
                }}
                color={isHovered ? '#38bdf8' : '#94a3b8'}
                transparent
                opacity={0.13}
                depthWrite={false}
                side={THREE.DoubleSide}
              />
            </mesh>

            {/* Orbiting Moon + pointer hover hit zone */}
            <group
              ref={(el) => {
                moonGroupRefs.current[idx] = el
              }}
              position={[
                Math.cos(orbit.phase) * orbit.radius,
                0,
                Math.sin(orbit.phase) * orbit.radius,
              ]}
            >
              <mesh
                renderOrder={10}
                scale={isHovered ? 1.45 : 1}
              >
                <sphereGeometry
                  ref={(el) => {
                    moonMeshGeoRefs.current[idx] = el
                  }}
                  args={[orbit.size, 24, 24]}
                />
                <meshBasicMaterial
                  ref={(el) => {
                    moonMeshMatRefs.current[idx] = el
                  }}
                  color={isHovered ? '#38bdf8' : orbit.color}
                  transparent
                  toneMapped={false}
                />
              </mesh>

              {/* Generous invisible hit sphere for effortless hover */}
              <mesh
                onPointerOver={(e) => {
                  e.stopPropagation()
                  document.body.style.cursor = 'pointer'
                  setHoveredMoon(idx)
                }}
                onPointerOut={(e) => {
                  e.stopPropagation()
                  document.body.style.cursor = 'auto'
                  setHoveredMoon((prev) => (prev === idx ? null : prev))
                }}
              >
                <sphereGeometry
                  ref={(el) => {
                    hitGeoRefs.current[idx] = el
                  }}
                  args={[0.28, 12, 12]}
                />
                <meshBasicMaterial
                  ref={(el) => {
                    hitMatRefs.current[idx] = el
                  }}
                  transparent
                  opacity={0}
                  depthWrite={false}
                />
              </mesh>

              {isHovered && moonInfo && (
                <Html
                  position={[0, 0.24, 0]}
                  center
                  style={{ pointerEvents: 'none' }}
                >
                  <div className="whitespace-nowrap rounded-sm border border-[#38bdf8]/45 bg-[#03050c]/90 px-3 py-1.5 text-center shadow-lg">
                    <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#f8fafc]">
                      {moonInfo.label}
                    </div>
                    <div className="mt-0.5 text-[10px] tracking-[0.06em] text-[#38bdf8]">
                      {moonInfo.detail}
                    </div>
                  </div>
                </Html>
              )}
            </group>
          </group>
        )
      })}
    </group>
  )
}
