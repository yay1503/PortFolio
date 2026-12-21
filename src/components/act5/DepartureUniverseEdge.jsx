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

const CLUSTER_POINT_COUNT = 2600

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()

const webVertexShader = /* glsl */ `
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

// Colossal curved Observable Universe boundary (46.5 Gly):
// Delicate 3D cosmic-web supercluster filaments (pale gold / ice-blue deep inside)
// fading along the curved spherical limb into a faint red-shifted #2A0A06 / #4A1A0C CMB glow
const webFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  // WebGL2-safe hash (zero sin precision artifacts)
  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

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
    for (int i = 0; i < 3; i++) {
      val += amp * noise3D(p);
      p = p * 2.05 + vec3(3.1, 7.4, 2.3);
      amp *= 0.48;
    }
    return val;
  }

  // Returns vec2(voronoiEdgeDist, closestNodeDist) for crisp web-like supercluster walls & nodes
  vec2 voronoiWeb(vec3 x) {
    vec3 n = floor(x);
    vec3 f = fract(x);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int k = -1; k <= 1; k++) {
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 o = hash33(n + g);
          vec3 r = g + o - f;
          float d = dot(r, r);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
    }
    return vec2(sqrt(d2) - sqrt(d1), sqrt(d1));
  }

  void main() {
    if (uOpacity <= 0.003) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = 1.0 - ndv;

    // Multi-stage domain warp bends cellular supercluster walls into delicate, organic cosmic-web strands
    vec3 drift = vec3(uTime * 0.004, -uTime * 0.003, uTime * 0.002);
    vec3 w1 = vec3(
      fbm3D(vLocalDir * 3.4 + drift) - 0.5,
      fbm3D(vLocalDir * 3.4 + vec3(4.3, 1.7, 9.2) - drift) - 0.5,
      fbm3D(vLocalDir * 3.4 + vec3(2.1, 8.5, 3.6) + drift * 0.6) - 0.5
    );
    vec3 p1 = vLocalDir * 6.2 + w1 * 1.95;
    vec3 p2 = vLocalDir * 12.6 - w1 * 1.25;

    vec2 webA = voronoiWeb(p1);
    vec2 webB = voronoiWeb(p2);

    // Organic lacy density breakup so strands pinch, branch, and dissolve into dark voids (not a uniform Voronoi grid)
    float densityMask = smoothstep(0.24, 0.80, fbm3D(vLocalDir * 4.8 + w1 * 0.9));
    float fineMask = smoothstep(0.32, 0.86, fbm3D(vLocalDir * 10.2 - w1 * 1.1));

    // Delicate gossamer filament strands + luminous supercluster intersection knots
    float filA = (exp(-webA.x * 26.0) * 0.85 + exp(-webA.x * 9.0) * 0.24) * densityMask;
    float filB = (exp(-webB.x * 30.0) * 0.55 + exp(-webB.x * 11.0) * 0.16) * fineMask;
    float nodes = exp(-webA.y * 18.0) * 0.82 * densityMask + exp(-webB.y * 22.0) * 0.36 * fineMask;
    float density = clamp(filA + filB + nodes, 0.0, 1.25);

    // Smooth redshift ramp from deep inner cosmic web -> outer 46.5 Gly CMB horizon
    float rimZone = smoothstep(0.28, 0.88, fresnel);
    float outerCmbMask = smoothstep(0.46, 0.96, fresnel);

    vec3 colGold = vec3(1.0, 0.914, 0.690);     // #FFE9B0 pale gold inner superclusters
    vec3 colIceBlue = vec3(0.624, 0.816, 1.0);  // #9FD0FF cool blue filaments
    vec3 colViolet = vec3(0.353, 0.243, 0.620); // #5A3E9E subtle transition
    vec3 colRedShift = vec3(0.48, 0.125, 0.045); // warm cosmological redshift

    vec3 colCmbDark = vec3(0.056, 0.009, 0.004); // linear ~#2A0A06
    vec3 colCmbWarm = vec3(0.168, 0.036, 0.014); // linear ~#4A1A0C

    float tintNoise = fbm3D(vLocalDir * 4.2 - drift);
    vec3 innerCol = mix(colIceBlue, colGold, smoothstep(0.26, 0.78, tintNoise + nodes * 0.42));
    innerCol = mix(innerCol, colViolet, smoothstep(0.18, 0.56, fresnel) * 0.42);

    // Fade inner filament hues smoothly into red-shifted CMB boundary tones
    vec3 webCol = mix(innerCol, colRedShift, rimZone * 0.90);
    float webAlpha = density * mix(0.46, 0.22, rimZone) * smoothstep(0.02, 0.22, ndv);

    // Faint curved CMB shell glow hugging the literal 46.5 Gly outer edge (zero harsh hard step)
    float cmbMottle = fbm3D(vLocalDir * 5.6 + drift * 1.4);
    float horizonBand = exp(-pow((ndv - 0.16) / 0.135, 2.0));
    float softEdge = smoothstep(0.0, 0.13, ndv);
    float cmbShell = (horizonBand * 0.78 + pow(fresnel, 3.8) * 0.36) * softEdge * mix(0.58, 1.16, cmbMottle);
    vec3 cmbCol = mix(colCmbDark, colCmbWarm, smoothstep(0.30, 0.86, cmbMottle)) * cmbShell;

    // Subtle deep interior cosmic glow so the sphere reads unmistakably as an enclosed universe volume
    vec3 coreVeil = mix(vec3(0.005, 0.010, 0.024), colCmbDark * 0.45, outerCmbMask) * pow(ndv, 0.65) * 0.68;

    vec3 finalCol = coreVeil + webCol * webAlpha * 0.78 + cmbCol * 1.05;
    float alpha = clamp((webAlpha * 0.72 + cmbShell * 0.68 + 0.14 * smoothstep(0.0, 0.28, ndv)) * uOpacity, 0.0, 0.94);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(finalCol * uOpacity, alpha);
  }
`

const clusterPointsVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (110.0 / dist), 1.0, 8.5);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = aAlpha * uOpacity;
  }
`

const clusterPointsFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;

    float core = exp(-r2 * 14.0);
    float halo = exp(-r2 * 4.0) * 0.35;
    gl_FragColor = vec4(vColor * (core * 1.25 + halo), clamp((core + halo) * vAlpha, 0.0, 1.0));
  }
`

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export default function DepartureUniverseEdge() {
  const groupRef = useRef(null)
  const webMatRef = useRef(null)
  const clusterMatRef = useRef(null)

  const webUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    }),
    [],
  )

  // Deterministic supercluster galaxy-cluster points clustered inside the curved universe shell
  const { clusterGeo, clusterUniforms } = useMemo(() => {
    const rng = createRng(4650019)
    const positions = new Float32Array(CLUSTER_POINT_COUNT * 3)
    const colors = new Float32Array(CLUSTER_POINT_COUNT * 3)
    const sizes = new Float32Array(CLUSTER_POINT_COUNT)
    const alphas = new Float32Array(CLUSTER_POINT_COUNT)

    const colGold = new THREE.Color('#FFE9B0')
    const colBlue = new THREE.Color('#9FD0FF')
    const colRed = new THREE.Color('#D96B38')
    const colCmb = new THREE.Color('#6A2410')
    const tmpCol = new THREE.Color()

    for (let i = 0; i < CLUSTER_POINT_COUNT; i++) {
      // Uniform direction on sphere, weighted radially toward outer 0.50 -> 0.96 filament shell
      const u = rng() * 2 - 1
      const theta = rng() * Math.PI * 2
      const sinPhi = Math.sqrt(Math.max(0, 1 - u * u))
      const r = 0.42 + Math.pow(rng(), 0.55) * 0.55

      // Slight organic bunching along latitude/longitude ribs to echo cosmic web clusters
      const lump = Math.sin(theta * 5.0 + u * 6.0) * 0.045
      const x = sinPhi * Math.cos(theta) * (r + lump)
      const y = u * (r - lump * 0.5)
      const z = sinPhi * Math.sin(theta) * (r + lump)

      positions[i * 3 + 0] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z

      const rimMix = smoothstep(0.62, 0.97, r)
      const cPick = rng()
      if (cPick < 0.52) {
        tmpCol.copy(colGold).lerp(colBlue, rng() * 0.45)
      } else {
        tmpCol.copy(colBlue).lerp(colGold, rng() * 0.35)
      }
      if (rimMix > 0.01) {
        tmpCol.lerp(cPick > 0.5 ? colRed : colCmb, rimMix * 0.85)
      }

      colors[i * 3 + 0] = tmpCol.r
      colors[i * 3 + 1] = tmpCol.g
      colors[i * 3 + 2] = tmpCol.b

      sizes[i] = 0.55 + Math.pow(rng(), 2.8) * 1.9
      alphas[i] = (0.30 + (1.0 - rimMix * 0.6) * 0.55) * (0.6 + rng() * 0.4)
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))

    return {
      clusterGeo: geo,
      clusterUniforms: {
        uOpacity: { value: 0 },
        uPixelRatio: { value: 1 },
      },
    }
  }, [])

  useEffect(() => {
    const wMat = webMatRef.current
    const cMat = clusterMatRef.current
    return () => {
      clusterGeo.dispose()
      wMat?.dispose()
      cMat?.dispose()
    }
  }, [clusterGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const active = act === 5 && !getPrefersReducedMotion() && dep >= DEPARTURE_PHASES.UNIVERSE_EDGE[0] && dep <= DEPARTURE_PHASES.UNIVERSE_EDGE[1] + 0.01

    if (groupRef.current) {
      groupRef.current.visible = active
    }
    if (!active) return

    // Fade in right as wormhole exit bloom clears (0.80 -> 0.816), dim smoothly to 0% by 0.91
    const fadeIn = smoothstep(DEPARTURE_PHASES.UNIVERSE_EDGE[0], DEPARTURE_PHASES.UNIVERSE_EDGE[0] + 0.016, dep)
    const fadeOut = 1.0 - smoothstep(0.865, DEPARTURE_PHASES.UNIVERSE_EDGE[1], dep)
    const opacity = fadeIn * fadeOut

    const retreatT = THREE.MathUtils.clamp((dep - DEPARTURE_PHASES.UNIVERSE_EDGE[0]) / 0.11, 0, 1)
    const easeRetreat = Math.pow(retreatT, 1.15)

    // Camera-aligned frame: fills left/bottom half on exit (0.77 -> 0.80) while right half is pure #000000 void
    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()

    const dist = THREE.MathUtils.lerp(42.0, 96.0, easeRetreat)
    const aspect = state.size.width / Math.max(1, state.size.height)
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const halfW = halfH * aspect

    // At 0.77 -> 0.80, place curved horizon cleanly across left/bottom quadrant so center-right is pure #000000
    const shellRadius = halfH * THREE.MathUtils.lerp(1.42, 0.34, easeRetreat)
    const leftOffset = -halfW * THREE.MathUtils.lerp(1.12, 1.04, easeRetreat)
    const downOffset = -halfH * THREE.MathUtils.lerp(0.46, 0.24, easeRetreat)

    if (groupRef.current) {
      groupRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, dist)
        .addScaledVector(SCRATCH_RIGHT, leftOffset)
        .addScaledVector(SCRATCH_UP, downOffset)
      groupRef.current.scale.setScalar(shellRadius)
      // Gentle slow cosmic rotation
      groupRef.current.rotation.set(0.24, state.clock.elapsedTime * 0.018 + easeRetreat * 0.25, -0.18)
    }

    if (webMatRef.current) {
      webMatRef.current.uniforms.uTime.value = state.clock.elapsedTime
      webMatRef.current.uniforms.uOpacity.value = opacity
    }
    if (clusterMatRef.current) {
      clusterMatRef.current.uniforms.uOpacity.value = opacity
      clusterMatRef.current.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5)
    }
  })

  return (
    <group
      ref={groupRef}
      name="departure-universe-edge"
      visible={false}
    >
      {/* Curved Observable Universe cosmic-web & 46.5 Gly CMB horizon shell (behind ProbeJP01) */}
      <mesh renderOrder={-1}>
        <sphereGeometry args={[1.0, 72, 48]} />
        <shaderMaterial
          ref={webMatRef}
          vertexShader={webVertexShader}
          fragmentShader={webFragmentShader}
          uniforms={webUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Fine additive supercluster galaxy points nestled inside the curved web */}
      <points geometry={clusterGeo} frustumCulled={false} renderOrder={-1}>
        <shaderMaterial
          ref={clusterMatRef}
          vertexShader={clusterPointsVertexShader}
          fragmentShader={clusterPointsFragmentShader}
          uniforms={clusterUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  )
}
