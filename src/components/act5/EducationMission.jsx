import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)

const SATELLITE_CONFIGS = [
  { radius: 1.56, speed: 0.68, tilt: [0.42, 0.2, 0.28], phase: 0.4, color: new THREE.Color(1.45, 1.25, 0.72) },
  { radius: 1.82, speed: -0.48, tilt: [-0.55, 0.1, -0.36], phase: 2.5, color: new THREE.Color(0.55, 1.35, 1.85) },
  { radius: 2.08, speed: 0.36, tilt: [0.22, -0.35, 0.62], phase: 4.4, color: new THREE.Color(1.6, 0.92, 0.45) },
]

const GLSL_3D_NOISE = /* glsl */ `
  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    vec3 u = f * f * (3.0 - 2.0 * f);

    return mix(
      mix(
        mix(hash13(i + vec3(0, 0, 0)), hash13(i + vec3(1, 0, 0)), u.x),
        mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x),
        u.y
      ),
      mix(
        mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x),
        mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x),
        u.y
      ),
      u.z
    );
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(11.3, 7.1, 19.7);
      a *= 0.5;
    }
    return v;
  }

  // Cellular distance for procedural moon craters
  float craterField(vec3 p) {
    vec3 n = floor(p);
    vec3 f = fract(p);
    float minDist = 1.0;
    for (int k = -1; k <= 1; k++) {
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 o = hash33(n + g);
          vec3 r = g + o - f;
          minDist = min(minDist, dot(r, r));
        }
      }
    }
    return sqrt(max(0.0, minDist));
  }
`

const trajectoryVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const trajectoryFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    float t = clamp(vUv.x, 0.0, 1.0);
    float endFade = smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.91, 1.0, t));
    float tubeCore = pow(max(0.0, sin(vUv.y * 3.14159265)), 0.75);

    vec3 schoolGrey = vec3(0.580, 0.639, 0.722); // #94a3b8
    vec3 teal = vec3(0.176, 0.831, 0.749);       // #2dd4bf
    vec3 violet = vec3(0.486, 0.227, 0.929);     // #7c3aed
    vec3 gold = vec3(0.961, 0.620, 0.043);       // #f59e0b
    vec3 warmWhiteGold = vec3(1.55, 1.24, 0.62); // HDR gold near IIT Jodhpur

    vec3 midTealViolet = mix(teal, violet, 0.42 + 0.16 * sin(t * 10.0 - uTime * 0.6));
    vec3 col = mix(schoolGrey, midTealViolet, smoothstep(0.08, 0.50, t));
    col = mix(col, gold, smoothstep(0.48, 0.84, t));
    col = mix(col, warmWhiteGold, smoothstep(0.76, 0.96, t));

    // Travelling mission pulse gliding smoothly left-to-right
    float pulseCoord = fract(t - uTime * 0.14);
    float pulse = exp(-pow((pulseCoord - 0.5) * 6.5, 2.0)) * 0.95;

    vec3 hdrCol = col * (0.85 + 0.35 * t + pulse);
    float alpha = clamp(endFade * (0.48 + 0.52 * tubeCore + pulse * 0.35) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(hdrCol, alpha);
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const craterMoonFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uLightDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    float regolith = fbm4(p * 4.5);
    float c1 = craterField(p * 3.8);
    float c2 = craterField(p * 7.6 + vec3(4.2, -1.7, 2.9));

    // Crater basin depression + bright raised rim
    float basin1 = smoothstep(0.18, 0.44, c1);
    float rim1 = exp(-pow((c1 - 0.42) * 14.0, 2.0));
    float basin2 = smoothstep(0.15, 0.38, c2);

    float ndotl = dot(n, normalize(uLightDir));
    float lit = 0.22 + 0.78 * smoothstep(-0.22, 0.58, ndotl);

    vec3 darkBasin = vec3(0.24, 0.28, 0.36);
    vec3 paleRegolith = vec3(0.580, 0.639, 0.722); // #94a3b8
    vec3 rimHighlight = vec3(0.80, 0.86, 0.94);

    vec3 albedo = mix(darkBasin, paleRegolith, 0.42 + 0.38 * regolith + 0.2 * basin1);
    albedo = mix(albedo, darkBasin * 0.85, (1.0 - basin2) * 0.28);
    albedo += rimHighlight * rim1 * 0.22;

    float fresnel = pow(clamp(1.0 - max(dot(n, v), 0.0), 0.0, 1.0), 3.0);
    vec3 quietHalo = vec3(0.580, 0.639, 0.722) * fresnel * 0.42;

    gl_FragColor = vec4(albedo * lit + quietHalo, uOpacity);
  }
`

const tealVioletPlanetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uLightDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    vec3 warp = vec3(
      fbm4(p * 2.4 + vec3(uTime * 0.03, 0.0, 0.0)),
      fbm4(p * 2.4 + vec3(5.2, 1.3, -2.4)),
      fbm4(p * 2.4 + vec3(-3.1, 4.7, 2.1))
    );
    float bands = sin(p.y * 9.5 + warp.x * 4.2 + warp.y * 2.1) * 0.5 + 0.5;
    float fineCloud = fbm4(p * 5.2 + warp * 1.35);

    vec3 deepViolet = vec3(0.24, 0.11, 0.52);
    vec3 violet = vec3(0.486, 0.227, 0.929); // #7c3aed
    vec3 teal = vec3(0.176, 0.831, 0.749);   // #2dd4bf
    vec3 brightCyan = vec3(0.45, 0.96, 0.92);

    vec3 albedo = mix(deepViolet, violet, smoothstep(0.15, 0.75, bands));
    albedo = mix(albedo, teal, smoothstep(0.42, 0.88, fineCloud * 0.75 + bands * 0.35));
    albedo += brightCyan * smoothstep(0.76, 0.96, fineCloud) * 0.24;

    float ndotl = dot(n, normalize(uLightDir));
    float lit = 0.24 + 0.86 * smoothstep(-0.2, 0.55, ndotl);

    float fresnel = pow(clamp(1.0 - max(dot(n, v), 0.0), 0.0, 1.0), 2.7);
    vec3 atmo = mix(violet, teal, 0.65) * fresnel * 0.78;

    gl_FragColor = vec4(albedo * lit + atmo, uOpacity);
  }
`

const ringVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const collegeRingFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float r = length(centered);
    if (r < 0.60 || r > 1.0) discard;

    float band = (r - 0.60) / 0.40;
    float edgeFade = smoothstep(0.0, 0.14, band) * (1.0 - smoothstep(0.84, 1.0, band));
    float ringlets = 0.58 + 0.42 * sin(band * 46.0);
    float gap = 1.0 - 0.58 * exp(-pow((band - 0.54) * 14.0, 2.0));

    vec3 teal = vec3(0.176, 0.831, 0.749);
    vec3 violet = vec3(0.486, 0.227, 0.929);
    vec3 col = mix(teal, violet, smoothstep(0.18, 0.86, band));

    float alpha = clamp(edgeFade * ringlets * gap * 0.56 * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

const goldStarFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    float q = fbm4(p * 3.1 + vec3(uTime * 0.08, -uTime * 0.06, uTime * 0.05));
    float gran = fbm4(p * 6.8 + vec3(q * 1.4, -uTime * 0.12, 0.0));
    float heat = clamp(0.45 * q + 0.65 * gran, 0.0, 1.0);

    vec3 deepOrange = vec3(1.18, 0.36, 0.08);
    vec3 warmGold = vec3(1.62, 1.04, 0.16);   // HDR > 1.5
    vec3 whiteGold = vec3(2.25, 1.92, 1.05);  // HDR core flare

    vec3 col = mix(deepOrange, warmGold, smoothstep(0.18, 0.65, heat));
    col = mix(col, whiteGold, smoothstep(0.62, 0.96, heat));

    float ndotv = max(dot(n, v), 0.0);
    float limb = pow(1.0 - ndotv, 2.0);
    col += vec3(1.45, 0.72, 0.14) * limb * 0.65;

    gl_FragColor = vec4(col, uOpacity);
  }
`

const starCoronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndotv = max(dot(n, v), 0.0);

    float glow = pow(ndotv, 4.2) * smoothstep(0.0, 0.26, ndotv) * (0.94 + 0.06 * sin(uTime * 2.2));
    float alpha = clamp(glow * 0.62 * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    vec3 coronaGold = mix(vec3(1.15, 0.52, 0.08), vec3(1.75, 1.28, 0.48), pow(ndotv, 1.4));
    gl_FragColor = vec4(coronaGold, alpha);
  }
`

export default function EducationMission() {
  const rootRef = useRef(null)
  const missionGroupRef = useRef(null)
  const trajMatRef = useRef(null)
  const worldSpinRefs = useRef([])
  const worldMatRefs = useRef([])
  const ringMatRef = useRef(null)
  const coronaMatRef = useRef(null)
  const satelliteOrbitRefs = useRef([])
  const satelliteMatRefs = useRef([])
  const labelDomRefs = useRef([])

  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const labelsVisibleRef = useRef(false)

  const { stop4LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop4 = PORTFOLIO_STOPS[4].progress
    const camPos = cameraCurve.getPointAt(tStop4)
    const lookPos = lookCurve.getPointAt(tStop4)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop4LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  const resources = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-6.9, -1.65, 0.35),
      new THREE.Vector3(-4.85, -1.08, 0.18),
      new THREE.Vector3(-2.15, -0.05, -0.1),
      new THREE.Vector3(-0.05, 0.25, -0.22),
      new THREE.Vector3(2.55, -0.18, -0.12),
      new THREE.Vector3(5.05, 0.65, 0.12),
      new THREE.Vector3(7.0, 1.32, 0.32),
    ])

    const tubeGeo = new THREE.TubeGeometry(curve, 128, 0.044, 12, false)
    const sphereGeo = new THREE.SphereGeometry(1, 56, 56)
    const ringGeo = new THREE.RingGeometry(1.38, 2.08, 72)
    const coronaGeo = new THREE.SphereGeometry(1.88, 36, 36)
    const satelliteGeo = new THREE.SphereGeometry(0.058, 12, 12)

    const sampleTs = [0.16, 0.49, 0.84]
    const worldScales = [0.48, 0.74, 1.18]
    const labelOffsets = [-0.95, -1.48, -2.08]
    const worldTilts = [
      [0.12, 0.0, 0.08],
      [0.34, 0.0, -0.24],
      [0.08, 0.0, -0.06],
    ]

    const starPos = curve.getPointAt(sampleTs[2])

    const worlds = portfolioData.education.map((edu, idx) => {
      const pos = curve.getPointAt(sampleTs[idx] ?? 0.5)
      const lightDir = new THREE.Vector3()
        .subVectors(starPos, pos)
        .normalize()
      if (lightDir.lengthSq() < 0.001) {
        lightDir.set(0.75, 0.35, 0.4).normalize()
      } else {
        lightDir.z += 0.38
        lightDir.normalize()
      }

      return {
        edu,
        idx,
        position: [pos.x, pos.y, pos.z],
        scale: worldScales[idx] ?? 0.7,
        labelOffsetY: labelOffsets[idx] ?? -1.3,
        tilt: worldTilts[idx] ?? [0, 0, 0],
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uLightDir: { value: lightDir },
        },
      }
    })

    return {
      worlds,
      tubeGeo,
      sphereGeo,
      ringGeo,
      coronaGeo,
      satelliteGeo,
      trajUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      ringUniforms: { uOpacity: { value: 0 } },
      coronaUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
    }
  }, [])

  // Dispose all geometries and materials on unmount
  useEffect(() => {
    const { tubeGeo, sphereGeo, ringGeo, coronaGeo, satelliteGeo } = resources
    const trajMat = trajMatRef.current
    const ringMat = ringMatRef.current
    const coronaMat = coronaMatRef.current
    const wMats = [...worldMatRefs.current]
    const sMats = [...satelliteMatRefs.current]

    return () => {
      tubeGeo.dispose()
      sphereGeo.dispose()
      ringGeo.dispose()
      coronaGeo.dispose()
      satelliteGeo.dispose()
      trajMat?.dispose()
      ringMat?.dispose()
      coronaMat?.dispose()
      for (const m of wMats) m?.dispose()
      for (const m of sMats) m?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const { act, selectedPlanet } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop4 = Math.abs(u - PORTFOLIO_STOPS[4].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop4, 0.08, 0.17)
    const shouldRender = proximityOpacity > 0.005

    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (missionGroupRef.current) {
      const responsiveScale = THREE.MathUtils.lerp(0.42, 1.0, desktopMix)
      missionGroupRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
    }

    if (!shouldRender) return

    if (trajMatRef.current) {
      trajMatRef.current.uniforms.uTime.value = time
      trajMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    const spinRates = [0.09, 0.13, 0.075]
    for (let i = 0; i < resources.worlds.length; i++) {
      const spin = worldSpinRefs.current[i]
      if (spin) {
        spin.rotation.y += dt * (spinRates[i] ?? 0.1)
      }
      const mat = worldMatRefs.current[i]
      if (mat) {
        if (mat.uniforms.uTime) mat.uniforms.uTime.value = time
        mat.uniforms.uOpacity.value = proximityOpacity
      }
    }

    if (ringMatRef.current) {
      ringMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    if (coronaMatRef.current) {
      coronaMatRef.current.uniforms.uTime.value = time
      coronaMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    for (let i = 0; i < SATELLITE_CONFIGS.length; i++) {
      const cfg = SATELLITE_CONFIGS[i]
      const sat = satelliteOrbitRefs.current[i]
      if (sat) {
        const theta = cfg.phase + time * cfg.speed
        sat.position.set(
          Math.cos(theta) * cfg.radius,
          0,
          Math.sin(theta) * cfg.radius,
        )
      }
      const mat = satelliteMatRefs.current[i]
      if (mat) {
        mat.opacity = proximityOpacity
      }
    }

    for (let i = 0; i < labelDomRefs.current.length; i++) {
      const el = labelDomRefs.current[i]
      if (el) {
        el.style.opacity = String(proximityOpacity)
      }
    }
  })

  return (
    <group
      ref={rootRef}
      name="education-mission"
      position={stop4LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={missionGroupRef}>
        {/* Left-to-right glowing curved trajectory */}
        <mesh geometry={resources.tubeGeo} renderOrder={4}>
          <shaderMaterial
            ref={trajMatRef}
            uniforms={resources.trajUniforms}
            vertexShader={trajectoryVertexShader}
            fragmentShader={trajectoryFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Three progressively larger & brighter worlds along the trajectory */}
        {resources.worlds.map((w, idx) => {
          const { edu, position, scale, labelOffsetY, tilt, uniforms } = w
          const fragmentShader =
            edu.planetType === 'moon'
              ? craterMoonFragmentShader
              : edu.planetType === 'ringed'
                ? tealVioletPlanetFragmentShader
                : goldStarFragmentShader

          return (
            <group key={edu.id} position={position}>
              <group scale={scale}>
                <group rotation={tilt}>
                  <mesh
                    ref={(el) => {
                      worldSpinRefs.current[idx] = el
                    }}
                    geometry={resources.sphereGeo}
                    renderOrder={7}
                  >
                    <shaderMaterial
                      ref={(el) => {
                        worldMatRefs.current[idx] = el
                      }}
                      uniforms={uniforms}
                      vertexShader={planetVertexShader}
                      fragmentShader={fragmentShader}
                      transparent
                      depthWrite
                      toneMapped={edu.planetType !== 'star'}
                    />
                  </mesh>

                  {/* Junior College thin tilted ring */}
                  {edu.planetType === 'ringed' && (
                    <mesh
                      geometry={resources.ringGeo}
                      rotation={[-Math.PI / 2, 0, 0]}
                      renderOrder={6}
                    >
                      <shaderMaterial
                        ref={ringMatRef}
                        uniforms={resources.ringUniforms}
                        vertexShader={ringVertexShader}
                        fragmentShader={collegeRingFragmentShader}
                        transparent
                        depthWrite={false}
                        side={THREE.DoubleSide}
                      />
                    </mesh>
                  )}

                  {/* IIT Jodhpur soft corona + 3 tiny orbiting luminous satellites */}
                  {edu.planetType === 'star' && (
                    <>
                      <mesh geometry={resources.coronaGeo} renderOrder={6}>
                        <shaderMaterial
                          ref={coronaMatRef}
                          uniforms={resources.coronaUniforms}
                          vertexShader={planetVertexShader}
                          fragmentShader={starCoronaFragmentShader}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                          toneMapped={false}
                        />
                      </mesh>

                      {SATELLITE_CONFIGS.map((sat, sIdx) => (
                        <group key={`sat-${sIdx}`} rotation={sat.tilt}>
                          <mesh
                            ref={(el) => {
                              satelliteOrbitRefs.current[sIdx] = el
                            }}
                            geometry={resources.satelliteGeo}
                            position={[
                              Math.cos(sat.phase) * sat.radius,
                              0,
                              Math.sin(sat.phase) * sat.radius,
                            ]}
                            renderOrder={8}
                          >
                            <meshBasicMaterial
                              ref={(el) => {
                                satelliteMatRefs.current[sIdx] = el
                              }}
                              color={sat.color}
                              transparent
                              opacity={0}
                              toneMapped={false}
                            />
                          </mesh>
                        </group>
                      ))}
                    </>
                  )}
                </group>
              </group>

              {/* Minimal world milestone label */}
              {labelsVisible && selectedPlanet === null && (
                <Html
                  position={[0, labelOffsetY, 0]}
                  center
                  zIndexRange={[10, 0]}
                  style={{ pointerEvents: 'none' }}
                >
                  <div
                    ref={(el) => {
                      labelDomRefs.current[idx] = el
                    }}
                    style={{ opacity: 0 }}
                    className="pointer-events-none select-none whitespace-nowrap text-center transition-opacity duration-200"
                  >
                    <p
                      className="text-[9px] font-medium uppercase tracking-[0.24em]"
                      style={{ color: edu.accentColor || edu.color }}
                    >
                      {edu.stage} · {edu.years}
                    </p>
                    <p className="mt-0.5 text-[11.5px] font-medium tracking-[0.02em] text-[#f8fafc] drop-shadow-[0_2px_10px_rgba(3,5,12,0.98)] sm:text-xs">
                      {edu.institution}
                    </p>
                  </div>
                </Html>
              )}
            </group>
          )
        })}
      </group>
    </group>
  )
}
