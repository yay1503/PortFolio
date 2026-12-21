import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

// Colossal solo Blue-White Supergiant positioned cleanly in upper-left/port midground sweep (0.22 -> 0.31)
const SUPERGIANT_POS = new THREE.Vector3(162.0, 52.0, -244.0)
const GIANT_RADIUS = 17.5
const SHARD_COUNT = 45

const SHARD_DUMMY = new THREE.Object3D()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Shared WebGL2-Safe 3D Noise GLSL (zero sin precision artifacts)
// ---------------------------------------------------------------------------
const sharedNoiseGLSL = /* glsl */ `
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x),
        u.y
      ),
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x),
        u.y
      ),
      u.z
    );
  }

  float fbm3D(vec3 p) {
    float val = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      val += amp * noise3D(p);
      p = p * 2.08 + vec3(3.7, 8.1, 2.9);
      amp *= 0.49;
    }
    return val;
  }
`

// ---------------------------------------------------------------------------
// 1. Solo Blue-White Supergiant Shaders (Turbulent Plasma + Layered Corona)
// ---------------------------------------------------------------------------
const starVertexShader = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const giantSurfaceFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);

    vec3 p = vLocalDir * 3.4 + vec3(uTime * 0.06, -uTime * 0.035, uTime * 0.045);
    float warp = fbm3D(p) - 0.5;
    float gran = fbm3D(p * 2.1 + vec3(warp * 2.3, -warp * 1.6, 2.3));
    float flare = fbm3D(p * 3.8 - vec3(uTime * 0.12, warp * 1.9, 0.0));
    float lane = fbm3D(vLocalDir * 6.0 + vec3(warp * 1.8));

    vec3 colDark = vec3(0.071, 0.235, 0.451); // #123C73 deep dark magnetic lanes
    vec3 colMid  = vec3(0.361, 0.784, 1.0);   // #5CC8FF electric mid-plasma
    vec3 colHot  = vec3(1.0, 1.0, 1.0);       // #FFFFFF blazing hot convection cells

    // Deep high-contrast magnetic lanes carving between radiant white-blue boiling cells
    float heat = clamp(gran * 0.68 + flare * 0.36 - (1.0 - lane) * 0.24, 0.0, 1.0);
    vec3 col = mix(colDark, colMid, smoothstep(0.16, 0.56, heat));
    col = mix(col, colHot, smoothstep(0.56, 0.88, heat));

    // Subtle limb brightening & crisp white-hot convection bloom
    float limb = pow(1.0 - ndv, 2.35);
    col = mix(col, colHot, limb * 0.46);
    float hdr = 0.96 + smoothstep(0.55, 0.92, heat) * 0.92 + limb * 0.40;

    gl_FragColor = vec4(col * hdr, uOpacity);
  }
`

const coronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uShellGain;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(-n, v), 0.0, 1.0);

    float wisp = fbm3D(vLocalDir * 4.2 + vec3(uTime * 0.07, -uTime * 0.05, 1.5));
    float softCorona = pow(ndv, 3.6);
    float innerFlare = pow(ndv, 7.6) * 0.92;

    vec3 colOuter = vec3(0.18, 0.54, 1.0);
    vec3 colInner = vec3(0.95, 0.985, 1.0);
    vec3 col = mix(colOuter, colInner, clamp(innerFlare * 1.15 + wisp * 0.22, 0.0, 1.0));

    float alpha = clamp((softCorona * 0.68 + innerFlare * 0.64) * mix(0.76, 1.24, wisp) * uShellGain * uOpacity, 0.0, 0.90);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.48, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Arched Magnetic Solar Prominence Loops (rising & curling back into star limb)
// ---------------------------------------------------------------------------
const prominenceVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const prominenceFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.x, 0.0, 1.0);
    float rootFade = smoothstep(0.0, 0.14, along) * smoothstep(1.0, 0.84, along);
    float apexBoost = 0.72 + 0.28 * sin(along * 3.14159265);

    vec3 n = normalize(vNormalView);
    vec3 v = normalize(vViewPos);
    float ndv = abs(dot(n, v));
    float softEdge = pow(clamp(ndv, 0.0, 1.0), 1.85);

    float flow = uTime * (0.55 + uSeed * 0.18);
    float plasmaA = fbm3D(vec3(along * 8.5 - flow, vUv.y * 5.0, uSeed * 3.1));
    float plasmaB = fbm3D(vec3(along * 15.0 - flow * 1.35, vUv.y * 9.0 + plasmaA, 1.7));
    float strands = mix(0.45, 1.35, plasmaA * 0.62 + plasmaB * 0.38);

    vec3 colOuter = vec3(0.22, 0.62, 1.0);
    vec3 colMid   = vec3(0.624, 0.865, 1.0);
    vec3 colHot   = vec3(1.0, 1.0, 1.0);
    vec3 col = mix(colOuter, colMid, smoothstep(0.25, 0.75, softEdge * strands));
    col = mix(col, colHot, smoothstep(0.65, 0.98, softEdge * plasmaA));

    float alpha = clamp(rootFade * apexBoost * softEdge * strands * 0.56 * uOpacity, 0.0, 0.86);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (1.28 + softEdge * 0.58), alpha);
  }
`

// ---------------------------------------------------------------------------
// 3. Backlit Monolithic Ice-Shard Belt (razor-sharp ice-blue rim light from supergiant)
// ---------------------------------------------------------------------------
const shardVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const shardFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uStarWorld;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 toStar = normalize(uStarWorld - vWorldPos);

    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 3.1);
    float backBlue = pow(max(0.0, dot(n, toStar)), 1.5);
    vec3 halfV = normalize(toStar + v);
    float iceSpec = pow(max(0.0, dot(n, halfV)), 28.0);

    vec3 colMoody = vec3(0.022, 0.036, 0.072);  // #060912 dark crystalline face
    vec3 colFacet = vec3(0.078, 0.145, 0.255);  // cool glacial subsurface scatter
    vec3 colIceRim = vec3(0.46, 0.80, 1.0);     // blazing ice-blue rim from solo supergiant
    vec3 colIceHot = vec3(0.95, 0.985, 1.0);    // sharp white-blue specular glint

    vec3 col =
      colMoody +
      colFacet * (backBlue * 0.72) +
      colIceRim * (fresnel * (0.34 + 1.25 * backBlue)) +
      colIceHot * iceSpec * 1.55;

    gl_FragColor = vec4(col, uOpacity);
  }
`

function createIceShardGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 1)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const n1 = Math.sin(x * 3.8 + y * 2.1) * Math.cos(z * 3.2 - x * 1.9)
    const n2 = Math.cos(x * 6.3 - z * 5.2 + y * 4.1) * 0.35
    const disp = 0.72 + Math.abs(n1) * 0.38 + n2 * 0.18
    pos.setXYZ(i, x * disp * 0.68, y * disp * 1.48, z * disp * 0.74)
  }
  const flatGeo = geo.toNonIndexed()
  geo.dispose()
  flatGeo.computeVertexNormals()
  return flatGeo
}

// Build arched magnetic prominence loop anchored squarely inside the star's photosphere
function createProminenceLoopGeo(latStart, lonStart, latEnd, lonEnd, archHeight, tubeRadius) {
  const sphericalToVec = (lat, lon, r) => {
    const cl = Math.cos(lat)
    return new THREE.Vector3(cl * Math.cos(lon) * r, Math.sin(lat) * r, cl * Math.sin(lon) * r)
  }
  const p0 = sphericalToVec(latStart, lonStart, GIANT_RADIUS * 0.94)
  const p3 = sphericalToVec(latEnd, lonEnd, GIANT_RADIUS * 0.94)
  const midLat = (latStart + latEnd) * 0.5
  const midLon = (lonStart + lonEnd) * 0.5
  const apexR = GIANT_RADIUS + archHeight
  const p1 = sphericalToVec(THREE.MathUtils.lerp(latStart, midLat, 0.55) + 0.06, THREE.MathUtils.lerp(lonStart, midLon, 0.45), GIANT_RADIUS + archHeight * 0.78)
  const p2 = sphericalToVec(THREE.MathUtils.lerp(midLat, latEnd, 0.45) + 0.06, THREE.MathUtils.lerp(midLon, lonEnd, 0.55), apexR)

  const curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3])
  const geo = new THREE.TubeGeometry(curve, 36, tubeRadius, 12, false)
  // Taper slightly thicker near arch apex and tighter into plasma roots
  const pos = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  const center = new THREE.Vector3()
  const off = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const u = THREE.MathUtils.clamp(uv.getX(i), 0, 1)
    curve.getPointAt(u, center)
    off.set(pos.getX(i) - center.x, pos.getY(i) - center.y, pos.getZ(i) - center.z)
    const taper = 0.52 + 0.58 * Math.sin(u * Math.PI)
    pos.setXYZ(i, center.x + off.x * taper, center.y + off.y * taper, center.z + off.z * taper)
  }
  geo.computeVertexNormals()
  return geo
}

export default function DepartureBinarySystem() {
  const rootGroupRef = useRef(null)
  const starGroupRef = useRef(null)
  const giantMatRef = useRef(null)
  const coronaInnerMatRef = useRef(null)
  const coronaOuterMatRef = useRef(null)
  const loopMatRefs = useRef([])
  const keyLightRef = useRef(null)
  const shardMeshRef = useRef(null)
  const shardMatRef = useRef(null)

  const shardGeo = useMemo(() => createIceShardGeometry(), [])

  // 3 distinct magnetic solar prominence loops curling smoothly off the star's visible limbs
  const loopGeos = useMemo(
    () => [
      createProminenceLoopGeo(0.28, 0.12, -0.18, 0.34, 4.9, 0.62),   // bright right-limb arch
      createProminenceLoopGeo(0.56, 2.38, 0.14, 2.66, 4.2, 0.54),    // upper-left limb arch
      createProminenceLoopGeo(-0.42, -0.82, -0.78, -0.46, 3.6, 0.46), // lower-right curling loop
    ],
    [],
  )

  const giantUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const coronaInnerUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uShellGain: { value: 0.96 } }), [])
  const coronaOuterUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uShellGain: { value: 0.48 } }), [])
  const loopUniforms = useMemo(
    () => loopGeos.map((_, i) => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uSeed: { value: 1.4 + i * 2.1 } })),
    [loopGeos],
  )
  const shardUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uStarWorld: { value: SUPERGIANT_POS.clone() },
    }),
    [],
  )

  // Deterministic 45 crystalline ice monoliths flanking the 0.23 -> 0.30 flight corridor
  const shardMeta = useMemo(() => {
    const rng = createRng(994471)
    return Array.from({ length: SHARD_COUNT }, (_, i) => {
      const t = i / (SHARD_COUNT - 1)
      const cx = THREE.MathUtils.lerp(76, 134, t)
      const cy = THREE.MathUtils.lerp(17, 38, t)
      const cz = THREE.MathUtils.lerp(-178, -170, t)
      const angle = rng() * Math.PI * 2
      const ringDist = 4.6 + rng() * 14.5
      const base = 0.22 + Math.pow(rng(), 1.85) * 0.64
      return {
        pos: [
          cx + (rng() - 0.5) * 9.0,
          cy + Math.sin(angle) * ringDist * 0.72,
          cz + Math.cos(angle) * ringDist,
        ],
        scale: [
          base * (0.65 + rng() * 0.65),
          base * (0.85 + rng() * 0.95),
          base * (0.62 + rng() * 0.62),
        ],
        rot: [rng() * Math.PI, rng() * Math.PI, rng() * Math.PI],
        spin: [(rng() - 0.5) * 0.32, (rng() - 0.5) * 0.38, (rng() - 0.5) * 0.24],
      }
    })
  }, [])

  useEffect(() => {
    const lMats = loopMatRefs.current.slice()
    const gMat = giantMatRef.current
    const ciMat = coronaInnerMatRef.current
    const coMat = coronaOuterMatRef.current
    const sMat = shardMatRef.current
    return () => {
      shardGeo.dispose()
      loopGeos.forEach((g) => g.dispose())
      gMat?.dispose()
      ciMat?.dispose()
      coMat?.dispose()
      sMat?.dispose()
      lMats.forEach((m) => m?.dispose())
    }
  }, [shardGeo, loopGeos])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    // Delayed entrance (0.225 onward) so Black Hole has receded before the supergiant looms in
    const inWindow = act === 5 && !reduced && dep >= 0.218 && dep <= 0.312
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (keyLightRef.current) keyLightRef.current.intensity = 0
      return
    }

    const sysOp =
      smoothstep(0.222, 0.246, dep) *
      (1.0 - smoothstep(0.288, 0.308, dep))

    // Wash brilliant #9FD0FF blue-white key light across shuttle wings & dorsal ridge
    if (keyLightRef.current) {
      const lightEnv = smoothstep(0.225, 0.252, dep) * (1.0 - smoothstep(0.292, 0.312, dep))
      keyLightRef.current.intensity = lightEnv * 5.8
    }

    if (starGroupRef.current) {
      starGroupRef.current.rotation.y = t * 0.032 + (dep - 0.25) * 0.8
    }

    const syncUni = (mat) => {
      if (!mat) return
      mat.uniforms.uTime.value = t
      mat.uniforms.uOpacity.value = sysOp
    }
    syncUni(giantMatRef.current)
    syncUni(coronaInnerMatRef.current)
    syncUni(coronaOuterMatRef.current)
    for (let i = 0; i < loopMatRefs.current.length; i++) {
      syncUni(loopMatRefs.current[i])
    }

    // Backlit ice-shard monolith belt (0.23 -> 0.30)
    const shardOp = smoothstep(0.225, 0.244, dep) * (1.0 - smoothstep(0.292, 0.312, dep))
    if (shardMeshRef.current && shardMatRef.current) {
      shardMeshRef.current.visible = shardOp > 0.004
      if (shardOp > 0.004) {
        shardMatRef.current.uniforms.uOpacity.value = shardOp
        shardMatRef.current.uniforms.uStarWorld.value.copy(SUPERGIANT_POS)
        for (let i = 0; i < shardMeta.length; i++) {
          const m = shardMeta[i]
          SHARD_DUMMY.position.set(m.pos[0], m.pos[1], m.pos[2])
          SHARD_DUMMY.rotation.set(m.rot[0] + t * m.spin[0], m.rot[1] + t * m.spin[1], m.rot[2] + t * m.spin[2])
          SHARD_DUMMY.scale.set(m.scale[0], m.scale[1], m.scale[2])
          SHARD_DUMMY.updateMatrix()
          shardMeshRef.current.setMatrixAt(i, SHARD_DUMMY.matrix)
        }
        shardMeshRef.current.instanceMatrix.needsUpdate = true
      }
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-supergiant-system" visible={false}>
      {/* Dynamic #9FD0FF key light washing across shuttle wings during supergiant pass */}
      <pointLight
        ref={keyLightRef}
        position={[SUPERGIANT_POS.x + 8, SUPERGIANT_POS.y, SUPERGIANT_POS.z + 24]}
        color="#9FD0FF"
        intensity={0}
        distance={280}
        decay={0}
      />

      {/* Solo Massive Blue-White Supergiant (no companion pulsar, no connecting tube) */}
      <group ref={starGroupRef} position={SUPERGIANT_POS}>
        <mesh renderOrder={1}>
          <sphereGeometry args={[GIANT_RADIUS, 72, 48]} />
          <shaderMaterial
            ref={giantMatRef}
            vertexShader={starVertexShader}
            fragmentShader={giantSurfaceFragmentShader}
            uniforms={giantUniforms}
            transparent
            depthWrite
            toneMapped={false}
          />
        </mesh>

        {/* Inner tight white-cyan coronal Fresnel glow */}
        <mesh renderOrder={0}>
          <sphereGeometry args={[GIANT_RADIUS * 1.48, 48, 32]} />
          <shaderMaterial
            ref={coronaInnerMatRef}
            vertexShader={starVertexShader}
            fragmentShader={coronaFragmentShader}
            uniforms={coronaInnerUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>

        {/* Outer soft electric-blue coronal aura */}
        <mesh renderOrder={0}>
          <sphereGeometry args={[GIANT_RADIUS * 1.92, 40, 28]} />
          <shaderMaterial
            ref={coronaOuterMatRef}
            vertexShader={starVertexShader}
            fragmentShader={coronaFragmentShader}
            uniforms={coronaOuterUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>

        {/* 3 arched magnetic solar prominence loops curling back into the star's own limb */}
        {loopGeos.map((geo, idx) => (
          <mesh key={`prom-loop-${idx}`} geometry={geo} renderOrder={2}>
            <shaderMaterial
              ref={(el) => {
                loopMatRefs.current[idx] = el
              }}
              vertexShader={prominenceVertexShader}
              fragmentShader={prominenceFragmentShader}
              uniforms={loopUniforms[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      {/* Backlit Monolithic Ice-Shard Belt (45 instanced crystalline shards) */}
      <instancedMesh
        ref={shardMeshRef}
        geometry={shardGeo}
        args={[null, null, SHARD_COUNT]}
        frustumCulled={false}
        renderOrder={3}
        visible={false}
      >
        <shaderMaterial
          ref={shardMatRef}
          vertexShader={shardVertexShader}
          fragmentShader={shardFragmentShader}
          uniforms={shardUniforms}
          transparent
          depthWrite
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  )
}
