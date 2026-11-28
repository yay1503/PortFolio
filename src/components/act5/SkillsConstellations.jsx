import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)

// Wide loose triangle facing Stop 1 camera (~1.65x larger cluster spread)
const CLUSTER_ANCHORS = [
  new THREE.Vector3(-6.2, -1.6, 0.55), // AI / ML & Languages (left)
  new THREE.Vector3(0.0, 1.15, -1.35), // Web & Backend (top center)
  new THREE.Vector3(6.2, -1.45, 0.6), // Databases & Mobile (right)
]

// Stacked vertical layout for narrow portrait viewports (390x844)
const MOBILE_CLUSTER_ANCHORS = [
  new THREE.Vector3(0.0, 2.75, 0.15),
  new THREE.Vector3(0.0, -0.55, -0.25),
  new THREE.Vector3(0.0, -3.95, 0.15),
]

// High-contrast category title styling per cluster id
const TITLE_STYLES = {
  aiml: {
    color: '#bae6fd',
    glow: '0 0 18px rgba(56, 189, 248, 0.55)',
  },
  web: {
    color: '#e9d5ff',
    glow: '0 0 18px rgba(167, 139, 250, 0.65)',
  },
  'data-mobile': {
    color: '#fed7aa',
    glow: '0 0 18px rgba(255, 94, 26, 0.55)',
  },
}

// 1.65x scaled constellation star coordinates & edge topology
const CLUSTER_LAYOUTS = [
  {
    nodes: [
      [-2.1, 0.85, 0.38],
      [-0.15, 1.85, -0.42],
      [1.68, 0.22, 0.42],
      [-0.72, -1.35, -0.32],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [1, 3],
    ],
    labelY: 3.55,
  },
  {
    nodes: [
      [-2.18, 0.42, 0.35],
      [-0.42, 1.72, -0.45],
      [1.22, 0.88, 0.35],
      [2.12, -0.98, -0.3],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [0, 2],
    ],
    labelY: 3.1,
  },
  {
    nodes: [
      [-1.52, 1.42, 0.38],
      [0.88, 1.72, -0.42],
      [-0.72, -0.68, -0.35],
      [1.82, -1.02, 0.42],
    ],
    edges: [
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 3],
      [1, 3],
    ],
    labelY: 3.55,
  },
]

const lineVertexShader = /* glsl */ `
  attribute float aEdgeT;
  attribute float aEdgeStart;
  attribute float aEdgeEnd;

  varying float vEdgeT;
  varying float vEdgeStart;
  varying float vEdgeEnd;

  void main() {
    vEdgeT = aEdgeT;
    vEdgeStart = aEdgeStart;
    vEdgeEnd = aEdgeEnd;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const lineFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uDrawProgress;
  uniform float uOpacity;
  uniform float uHoverBoost;

  varying float vEdgeT;
  varying float vEdgeStart;
  varying float vEdgeEnd;

  void main() {
    if (uOpacity <= 0.004) discard;

    float span = max(0.001, vEdgeEnd - vEdgeStart);
    float drawn = clamp((uDrawProgress - vEdgeStart) / span, 0.0, 1.0);
    if (drawn <= 0.002 || vEdgeT > drawn) discard;

    // Bright traveling tip while the constellation line draws itself
    float distFromTip = max(0.0, drawn - vEdgeT);
    float activeDraw = step(0.002, drawn) * (1.0 - smoothstep(0.96, 1.0, drawn));
    float tipGlow = exp(-distFromTip * distFromTip * 220.0) * activeDraw;

    // Luminous HDR intensity for delicate selective bloom
    float baseIntensity = mix(1.15, 2.05, uHoverBoost) + tipGlow * 1.65;
    vec3 finalColor = mix(uColor, vec3(1.0), 0.22 * uHoverBoost + 0.55 * tipGlow) * baseIntensity;
    float alpha = (0.64 + 0.34 * uHoverBoost + 0.35 * tipGlow) * uOpacity;

    gl_FragColor = vec4(finalColor, clamp(alpha, 0.0, 1.0));
  }
`

const haloVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`

const haloFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uTime;
  uniform float uPhase;
  uniform float uWeightGain;

  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.004) discard;

    float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
    float coreFalloff = pow(ndotv, 4.4);
    float pulse = 0.92 + 0.08 * sin(uTime * 2.1 + uPhase);

    vec3 col = mix(uColor, vec3(1.0), 0.24 + 0.32 * uHover);
    float hdrGain = (1.35 * uWeightGain + 1.15 * uHover) * pulse;
    float alpha = coreFalloff * (0.72 + 0.28 * uHover) * uOpacity;

    gl_FragColor = vec4(col * hdrGain, clamp(alpha, 0.0, 1.0));
  }
`

function buildConstellationLineGeometry(nodes, edges) {
  const vertexCount = edges.length * 2
  const positions = new Float32Array(vertexCount * 3)
  const edgeT = new Float32Array(vertexCount)
  const edgeStart = new Float32Array(vertexCount)
  const edgeEnd = new Float32Array(vertexCount)

  const totalEdges = Math.max(1, edges.length)
  const edgeDuration = 0.42
  const staggerSpan = 1.0 - edgeDuration

  edges.forEach(([aIdx, bIdx], idx) => {
    const a = nodes[aIdx]
    const b = nodes[bIdx]
    const base = idx * 6

    positions[base] = a[0]
    positions[base + 1] = a[1]
    positions[base + 2] = a[2]
    positions[base + 3] = b[0]
    positions[base + 4] = b[1]
    positions[base + 5] = b[2]

    const start =
      totalEdges === 1 ? 0 : (idx / (totalEdges - 1)) * staggerSpan
    const end = start + edgeDuration

    edgeT[idx * 2] = 0
    edgeT[idx * 2 + 1] = 1
    edgeStart[idx * 2] = start
    edgeStart[idx * 2 + 1] = start
    edgeEnd[idx * 2] = end
    edgeEnd[idx * 2 + 1] = end
  })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aEdgeT', new THREE.BufferAttribute(edgeT, 1))
  geometry.setAttribute('aEdgeStart', new THREE.BufferAttribute(edgeStart, 1))
  geometry.setAttribute('aEdgeEnd', new THREE.BufferAttribute(edgeEnd, 1))
  geometry.computeBoundingSphere()
  return geometry
}

export default function SkillsConstellations() {
  const rootRef = useRef(null)
  const clusterRefs = useRef([])
  const starGroupRefs = useRef({})
  const coreMatRefs = useRef({})
  const haloMatRefs = useRef({})
  const lineMatRefs = useRef([])
  const titleDomRefs = useRef([])
  const microLabelRefs = useRef({})

  const drawProgressRef = useRef(0)
  const proximityOpacityRef = useRef(0)
  const hoverBoostRefs = useRef([0, 0, 0])
  const starScaleRefs = useRef({})

  const [hoveredSkill, setHoveredSkill] = useState(null)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const hoveredSkillRef = useRef(null)
  const labelsVisibleRef = useRef(false)

  useEffect(() => {
    hoveredSkillRef.current = hoveredSkill
  }, [hoveredSkill])

  // Exact Stop 1 camera target & orientation along the arc-length flight spline
  const { stop1LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop1 = PORTFOLIO_STOPS[1].progress
    const camPos = cameraCurve.getPointAt(tStop1)
    const lookPos = lookCurve.getPointAt(tStop1)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop1LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Shared geometries, shared hit material & per-constellation line geometries + materials
  const resources = useMemo(() => {
    const coreGeo = new THREE.SphereGeometry(0.112, 22, 22)
    const haloGeo = new THREE.SphereGeometry(0.38, 22, 22)
    const hitGeo = new THREE.SphereGeometry(0.56, 12, 12)
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    const constellations = portfolioData.constellations.map((group, cIdx) => {
      const layout = CLUSTER_LAYOUTS[cIdx % CLUSTER_LAYOUTS.length]
      const anchor = CLUSTER_ANCHORS[cIdx % CLUSTER_ANCHORS.length]
      const themeColor = new THREE.Color(group.color)
      const titleStyle = TITLE_STYLES[group.id] ?? {
        color: '#f8fafc',
        glow: '0 0 16px rgba(248, 250, 252, 0.4)',
      }

      const lineGeometry = buildConstellationLineGeometry(
        layout.nodes,
        layout.edges,
      )
      const lineUniforms = {
        uColor: { value: themeColor.clone() },
        uDrawProgress: { value: 0 },
        uOpacity: { value: 0 },
        uHoverBoost: { value: 0 },
      }

      const nodes = group.skills.map((skill, sIdx) => {
        const coords = layout.nodes[sIdx % layout.nodes.length]
        const weight = skill.weight ?? 1.25
        // Core skills (1.7-1.8) render noticeably larger & brighter than secondary skills (1.0-1.2)
        const baseScale = 0.72 + (weight - 1.0) * 0.85
        const weightGain = 0.84 + (weight - 1.0) * 0.52
        const hdrCoreColor = themeColor
          .clone()
          .lerp(new THREE.Color('#ffffff'), 0.48)
          .multiplyScalar(1.65 * weightGain)

        // Offset label cleanly beneath the star's outer bloom glow
        const labelOffsetY = -(0.34 + baseScale * 0.22)

        return {
          key: `${group.id}-${skill.name}`,
          skill,
          position: coords,
          baseScale,
          labelOffsetY,
          hdrCoreColor,
          haloUniforms: {
            uColor: { value: themeColor.clone() },
            uOpacity: { value: 0 },
            uHover: { value: 0 },
            uTime: { value: 0 },
            uPhase: { value: cIdx * 2.1 + sIdx * 1.37 },
            uWeightGain: { value: weightGain },
          },
        }
      })

      return {
        group,
        anchor,
        titleStyle,
        labelY: layout.labelY,
        lineGeometry,
        lineUniforms,
        nodes,
      }
    })

    return { coreGeo, haloGeo, hitGeo, hitMat, constellations }
  }, [])

  // Dispose every geometry and material on unmount
  useEffect(() => {
    const { coreGeo, haloGeo, hitGeo, hitMat, constellations } = resources
    const cMats = Object.values(coreMatRefs.current)
    const hMats = Object.values(haloMatRefs.current)
    const lMats = [...lineMatRefs.current]

    return () => {
      document.body.style.cursor = 'auto'
      coreGeo.dispose()
      haloGeo.dispose()
      hitGeo.dispose()
      hitMat.dispose()
      constellations.forEach((c) => c.lineGeometry.dispose())
      cMats.forEach((m) => m?.dispose())
      hMats.forEach((m) => m?.dispose())
      lMats.forEach((m) => m?.dispose())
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
    const distFromStop1 = Math.abs(u - PORTFOLIO_STOPS[1].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop1, 0.1, 0.22)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
      const responsiveScale = THREE.MathUtils.lerp(0.46, 1.0, desktopMix)
      rootRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.06 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
      if (!nextLabelsVisible && hoveredSkillRef.current !== null) {
        document.body.style.cursor = 'auto'
        setHoveredSkill(null)
      }
    }

    // Animate self-drawing constellation lines (~1.4s) when camera enters Stop 1's proximity
    if (distFromStop1 < 0.14) {
      drawProgressRef.current = Math.min(1, drawProgressRef.current + dt / 1.4)
    } else if (distFromStop1 > 0.21) {
      drawProgressRef.current = 0
    }

    if (!shouldRender) return

    const activeHover = hoveredSkillRef.current

    for (let cIdx = 0; cIdx < resources.constellations.length; cIdx++) {
      const cData = resources.constellations[cIdx]
      const isClusterHovered =
        activeHover !== null && activeHover.clusterIdx === cIdx

      const clusterGroup = clusterRefs.current[cIdx]
      if (clusterGroup) {
        const mobileAnchor =
          MOBILE_CLUSTER_ANCHORS[cIdx % MOBILE_CLUSTER_ANCHORS.length]
        const ax = THREE.MathUtils.lerp(
          mobileAnchor.x,
          cData.anchor.x,
          desktopMix,
        )
        const ay = THREE.MathUtils.lerp(
          mobileAnchor.y,
          cData.anchor.y,
          desktopMix,
        )
        const az = THREE.MathUtils.lerp(
          mobileAnchor.z,
          cData.anchor.z,
          desktopMix,
        )
        clusterGroup.position.set(
          ax,
          ay + Math.sin(time * 0.42 + cIdx * 1.9) * 0.08,
          az,
        )
      }

      hoverBoostRefs.current[cIdx] = THREE.MathUtils.damp(
        hoverBoostRefs.current[cIdx],
        isClusterHovered ? 1 : 0,
        8,
        dt,
      )

      const lineMat = lineMatRefs.current[cIdx]
      if (lineMat) {
        lineMat.uniforms.uDrawProgress.value = drawProgressRef.current
        lineMat.uniforms.uOpacity.value = proximityOpacity
        lineMat.uniforms.uHoverBoost.value = hoverBoostRefs.current[cIdx]
      }

      const titleEl = titleDomRefs.current[cIdx]
      if (titleEl) {
        const hoveredTopStar =
          isClusterHovered &&
          (cData.nodes[activeHover.skillIdx]?.position[1] ?? 0) > 1.2
        const titleOpacity =
          proximityOpacity * (hoveredTopStar ? 0.15 : isClusterHovered ? 1.0 : 0.9)
        titleEl.style.opacity = String(titleOpacity)
      }

      for (let sIdx = 0; sIdx < cData.nodes.length; sIdx++) {
        const node = cData.nodes[sIdx]
        const isStarHovered =
          isClusterHovered && activeHover.skillIdx === sIdx

        const targetScale = isStarHovered
          ? node.baseScale * 1.46
          : node.baseScale
        const prevScale = starScaleRefs.current[node.key] ?? node.baseScale
        const nextScale = THREE.MathUtils.damp(prevScale, targetScale, 10, dt)
        starScaleRefs.current[node.key] = nextScale

        const starGroup = starGroupRefs.current[node.key]
        if (starGroup) {
          starGroup.scale.setScalar(nextScale)
        }

        const coreMat = coreMatRefs.current[node.key]
        if (coreMat) {
          coreMat.opacity = proximityOpacity
        }

        const haloMat = haloMatRefs.current[node.key]
        if (haloMat) {
          haloMat.uniforms.uOpacity.value = proximityOpacity
          haloMat.uniforms.uHover.value = isStarHovered ? 1 : 0
          haloMat.uniforms.uTime.value = time
        }

        const labelEl = microLabelRefs.current[node.key]
        if (labelEl) {
          const labelAlpha =
            proximityOpacity *
            THREE.MathUtils.clamp((drawProgressRef.current - 0.12) / 0.45, 0, 1) *
            (isStarHovered ? 1.0 : 0.94)
          labelEl.style.opacity = String(labelAlpha)
        }
      }
    }
  })

  const handleStarOver = (e, clusterIdx, skillIdx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    const prev = hoveredSkillRef.current
    if (prev && prev.clusterIdx === clusterIdx && prev.skillIdx === skillIdx) {
      return
    }

    document.body.style.cursor = 'pointer'
    spaceAudio.playChime(640, 0.35)
    setHoveredSkill({ clusterIdx, skillIdx })
  }

  const handleStarOut = (e, clusterIdx, skillIdx) => {
    e.stopPropagation()
    setHoveredSkill((prev) => {
      if (prev && prev.clusterIdx === clusterIdx && prev.skillIdx === skillIdx) {
        document.body.style.cursor = 'auto'
        return null
      }
      return prev
    })
  }

  const handleStarClick = (e, clusterIdx, skillIdx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    setHoveredSkill((prev) => {
      const same =
        prev && prev.clusterIdx === clusterIdx && prev.skillIdx === skillIdx
      if (same) {
        document.body.style.cursor = 'auto'
        return null
      }
      spaceAudio.playChime(640, 0.35)
      return { clusterIdx, skillIdx }
    })
  }

  return (
    <group
      ref={rootRef}
      name="skills-constellations"
      position={stop1LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      {resources.constellations.map((cData, cIdx) => {
        const {
          group,
          anchor,
          titleStyle,
          labelY,
          lineGeometry,
          lineUniforms,
          nodes,
        } = cData

        return (
          <group
            key={group.id}
            ref={(el) => {
              clusterRefs.current[cIdx] = el
            }}
            position={[anchor.x, anchor.y, anchor.z]}
          >
            {/* Bright, high-contrast category title above the constellation cluster */}
            {labelsVisible && (
              <Html
                position={[0, labelY, 0]}
                center
                zIndexRange={[5, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <div
                  ref={(el) => {
                    titleDomRefs.current[cIdx] = el
                  }}
                  style={{ opacity: 0 }}
                  className="whitespace-nowrap text-center transition-opacity duration-300"
                >
                  <span
                    className="text-[11px] font-semibold uppercase tracking-[0.26em] sm:text-xs"
                    style={{
                      color: titleStyle.color,
                      textShadow: `${titleStyle.glow}, 0 2px 10px rgba(3, 5, 12, 0.98)`,
                    }}
                  >
                    {group.name}
                  </span>
                </div>
              </Html>
            )}

            {/* Self-drawing glowing constellation lines */}
            <lineSegments geometry={lineGeometry} renderOrder={7}>
              <shaderMaterial
                ref={(el) => {
                  lineMatRefs.current[cIdx] = el
                }}
                uniforms={lineUniforms}
                vertexShader={lineVertexShader}
                fragmentShader={lineFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </lineSegments>

            {/* Interactive HDR skill star nodes */}
            {nodes.map((node, sIdx) => {
              const isStarHovered =
                hoveredSkill !== null &&
                hoveredSkill.clusterIdx === cIdx &&
                hoveredSkill.skillIdx === sIdx

              return (
                <group key={node.key} position={node.position}>
                  <group
                    ref={(el) => {
                      starGroupRefs.current[node.key] = el
                    }}
                    scale={node.baseScale}
                  >
                    {/* Crisp HDR star core (selective bloom) */}
                    <mesh geometry={resources.coreGeo} renderOrder={9}>
                      <meshBasicMaterial
                        ref={(el) => {
                          coreMatRefs.current[node.key] = el
                        }}
                        color={node.hdrCoreColor}
                        transparent
                        opacity={0}
                        toneMapped={false}
                      />
                    </mesh>

                    {/* Soft additive corona halo */}
                    <mesh geometry={resources.haloGeo} renderOrder={8}>
                      <shaderMaterial
                        ref={(el) => {
                          haloMatRefs.current[node.key] = el
                        }}
                        uniforms={node.haloUniforms}
                        vertexShader={haloVertexShader}
                        fragmentShader={haloFragmentShader}
                        transparent
                        depthWrite={false}
                        blending={THREE.AdditiveBlending}
                        toneMapped={false}
                      />
                    </mesh>
                  </group>

                  {/* Soft invisible hover hitbox */}
                  <mesh
                    geometry={resources.hitGeo}
                    material={resources.hitMat}
                    onPointerOver={(e) => handleStarOver(e, cIdx, sIdx)}
                    onPointerOut={(e) => handleStarOut(e, cIdx, sIdx)}
                    onClick={(e) => handleStarClick(e, cIdx, sIdx)}
                  />

                  {/* Crisp pure-white skill label cleanly below the star's bloom glow */}
                  {labelsVisible && !isStarHovered && (
                    <Html
                      position={[0, node.labelOffsetY, 0]}
                      center
                      zIndexRange={[5, 0]}
                      style={{ pointerEvents: 'none' }}
                    >
                      <div
                        ref={(el) => {
                          microLabelRefs.current[node.key] = el
                        }}
                        style={{ opacity: 0 }}
                        className="whitespace-nowrap rounded-full bg-[#03050c]/55 px-2 py-0.5 text-[11px] font-medium tracking-[0.04em] text-[#f8fafc] drop-shadow-[0_2px_8px_rgba(3,5,12,0.98)] sm:text-[12.5px]"
                      >
                        {node.skill.name}
                      </div>
                    </Html>
                  )}

                  {/* Floating hover tooltip showing skill name and usedIn */}
                  {labelsVisible && isStarHovered && (
                    <Html
                      position={[0, Math.abs(node.labelOffsetY) + 0.16, 0]}
                      center
                      zIndexRange={[60, 0]}
                      style={{ pointerEvents: 'none' }}
                    >
                      <div
                        className="w-max max-w-[240px] -translate-y-[42%] rounded-lg border bg-[#03050c]/96 px-3.5 py-2.5 text-center shadow-2xl backdrop-blur-md"
                        style={{ borderColor: `${group.color}70` }}
                      >
                        <div className="flex items-center justify-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: group.color }}
                          />
                          <span className="text-xs font-semibold tracking-[0.04em] text-[#f8fafc]">
                            {node.skill.name}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-snug text-slate-200">
                          {node.skill.usedIn}
                        </p>
                      </div>
                    </Html>
                  )}
                </group>
              )
            })}
          </group>
        )
      })}
    </group>
  )
}
