import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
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
// 2. Backlit Monolithic Ice-Shard Belt (razor-sharp ice-blue rim light from supergiant)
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

export default function DepartureBinarySystem() {
  const rootGroupRef = useRef(null)
  const starGroupRef = useRef(null)
  const giantMatRef = useRef(null)
  const coronaInnerMatRef = useRef(null)
  const coronaOuterMatRef = useRef(null)
  const keyLightRef = useRef(null)
  const shardMeshRef = useRef(null)
  const shardMatRef = useRef(null)

  const shardGeo = useMemo(() => createIceShardGeometry(), [])

  const giantUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const coronaInnerUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uShellGain: { value: 0.96 } }), [])
  const coronaOuterUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uShellGain: { value: 0.48 } }), [])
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
    const gMat = giantMatRef.current
    const ciMat = coronaInnerMatRef.current
    const coMat = coronaOuterMatRef.current
    const sMat = shardMatRef.current
    return () => {
      shardGeo.dispose()
      gMat?.dispose()
      ciMat?.dispose()
      coMat?.dispose()
      sMat?.dispose()
    }
  }, [shardGeo])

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
      if (departureLightRigRef.current.activePhase === 'binary') {
        departureLightRigRef.current.key.intensity = 0
        departureLightRigRef.current.activePhase = ''
      }
      return
    }

    const sysOp =
      smoothstep(0.222, 0.246, dep) *
      (1.0 - smoothstep(0.288, 0.308, dep))

    // Wash brilliant #9FD0FF blue-white key light across shuttle wings & dorsal ridge via fixed Act 5 rig
    const lightEnv = smoothstep(0.225, 0.252, dep) * (1.0 - smoothstep(0.292, 0.312, dep))
    const rig = departureLightRigRef.current
    if (lightEnv > 0.001) {
      rig.activePhase = 'binary'
      rig.key.x = SUPERGIANT_POS.x + 8
      rig.key.y = SUPERGIANT_POS.y
      rig.key.z = SUPERGIANT_POS.z + 24
      rig.key.color = '#9FD0FF'
      rig.key.intensity = lightEnv * 5.8
      rig.key.distance = 280
      rig.key.decay = 0
      rig.fill.intensity = 0
    } else if (rig.activePhase === 'binary') {
      rig.key.intensity = 0
      rig.activePhase = ''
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
