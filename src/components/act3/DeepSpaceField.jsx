import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

const STAR_LAYERS = [
  {
    name: 'far',
    count: 1700,
    zMin: -28,
    zMax: -18,
    xSpan: 52,
    ySpan: 34,
    sizeMin: 0.45,
    sizeMax: 0.85,
    brightnessMin: 0.22,
    brightnessMax: 0.46,
    parallaxX: -0.18,
    parallaxY: -0.12,
    seed: 101,
  },
  {
    name: 'mid',
    count: 1150,
    zMin: -16,
    zMax: -8,
    xSpan: 38,
    ySpan: 24,
    sizeMin: 0.55,
    sizeMax: 1.05,
    brightnessMin: 0.28,
    brightnessMax: 0.54,
    parallaxX: -0.45,
    parallaxY: -0.3,
    seed: 202,
  },
  {
    name: 'near',
    count: 650,
    zMin: -7,
    zMax: -2,
    xSpan: 24,
    ySpan: 16,
    sizeMin: 0.65,
    sizeMax: 1.25,
    brightnessMin: 0.34,
    brightnessMax: 0.62,
    parallaxX: -0.9,
    parallaxY: -0.6,
    seed: 303,
  },
]

const FOREGROUND_DUST_COUNT = 60

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const starVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aTwinkle;
  attribute vec2 aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 0.5);

    float pulse = 0.55 + 0.55 * sin(uTime * aPhase.y + aPhase.x);
    float twinkle = mix(1.0, pulse, aTwinkle);

    vColor = aColor;
    vAlpha = uOpacity * twinkle;

    gl_PointSize = clamp((aSize * 22.0 * uPixelRatio) / depth, 1.0, 5.5);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const starFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float falloff = exp(-dist * dist * 5.0) * smoothstep(1.0, 0.15, dist);
    float alpha = falloff * vAlpha;

    gl_FragColor = vec4(vColor, alpha);
  }
`

const dustVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute vec2 aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float t = uTime * 0.14 + aPhase.x;
    pos.x += sin(t * 0.9) * 0.22;
    pos.y += cos(t * 0.75 + aPhase.y) * 0.18;
    pos.z += sin(t * 0.6 + aPhase.y) * 0.12;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    float depth = max(-mvPosition.z, 0.45);
    float nearFade = smoothstep(0.35, 1.2, depth);

    vColor = aColor;
    vAlpha = uOpacity * aAlpha * nearFade;

    gl_PointSize = clamp((aSize * 78.0 * uPixelRatio) / depth, 18.0, 120.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const dustFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.001) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    // Heavily blurred out-of-focus bokeh falloff
    float falloff = exp(-dist * dist * 2.1) * smoothstep(1.0, 0.04, dist);
    float alpha = falloff * vAlpha;

    gl_FragColor = vec4(vColor, alpha);
  }
`

function buildStarLayerAttributes(config) {
  const rand = createSeededRandom(config.seed)
  const { count } = config
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const twinkles = new Float32Array(count)
  const phases = new Float32Array(count * 2)

  const coolWhite = new THREE.Color('#dce8ff')
  const faintBlue = new THREE.Color('#60a5fa')
  const softViolet = new THREE.Color('#8b5cf6')
  const temp = new THREE.Color()

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() * 2 - 1) * config.xSpan
    positions[i * 3 + 1] = (rand() * 2 - 1) * config.ySpan
    positions[i * 3 + 2] =
      config.zMin + rand() * (config.zMax - config.zMin)

    const roll = rand()
    if (roll < 0.56) {
      temp.copy(coolWhite)
    } else if (roll < 0.84) {
      temp.copy(faintBlue)
    } else {
      temp.copy(softViolet)
    }

    const brightness =
      config.brightnessMin +
      rand() * (config.brightnessMax - config.brightnessMin)
    colors[i * 3] = temp.r * brightness
    colors[i * 3 + 1] = temp.g * brightness
    colors[i * 3 + 2] = temp.b * brightness

    sizes[i] = config.sizeMin + rand() * (config.sizeMax - config.sizeMin)
    twinkles[i] = rand() < 0.05 ? 1.0 : 0.0
    phases[i * 2] = rand() * Math.PI * 2
    phases[i * 2 + 1] = 1.4 + rand() * 2.2
  }

  return { positions, colors, sizes, twinkles, phases }
}

function buildForegroundDustAttributes() {
  const rand = createSeededRandom(404)
  const positions = new Float32Array(FOREGROUND_DUST_COUNT * 3)
  const colors = new Float32Array(FOREGROUND_DUST_COUNT * 3)
  const sizes = new Float32Array(FOREGROUND_DUST_COUNT)
  const alphas = new Float32Array(FOREGROUND_DUST_COUNT)
  const phases = new Float32Array(FOREGROUND_DUST_COUNT * 2)

  const coolWhite = new THREE.Color('#cbdcf7')
  const faintBlue = new THREE.Color('#38bdf8')
  const softViolet = new THREE.Color('#7c3aed')
  const temp = new THREE.Color()

  for (let i = 0; i < FOREGROUND_DUST_COUNT; i++) {
    positions[i * 3] = (rand() * 2 - 1) * 4.2
    positions[i * 3 + 1] = (rand() * 2 - 1) * 2.6
    positions[i * 3 + 2] = 2.0 + rand() * 3.0

    const roll = rand()
    if (roll < 0.45) {
      temp.copy(coolWhite)
    } else if (roll < 0.78) {
      temp.copy(faintBlue)
    } else {
      temp.copy(softViolet)
    }

    colors[i * 3] = temp.r
    colors[i * 3 + 1] = temp.g
    colors[i * 3 + 2] = temp.b

    sizes[i] = 0.75 + rand() * 0.9
    alphas[i] = 0.06 + rand() * 0.06
    phases[i * 2] = rand() * Math.PI * 2
    phases[i * 2 + 1] = rand() * Math.PI * 2
  }

  return { positions, colors, sizes, alphas, phases }
}

export default function DeepSpaceField() {
  const gl = useThree((state) => state.gl)

  const starPointsRefs = useRef([])
  const starGeoRefs = useRef([])
  const starMatRefs = useRef([])

  const dustPointsRef = useRef(null)
  const dustGeoRef = useRef(null)
  const dustMatRef = useRef(null)

  const fadeRef = useRef(0)

  const starData = useMemo(
    () => STAR_LAYERS.map((layer) => buildStarLayerAttributes(layer)),
    [],
  )
  const dustData = useMemo(() => buildForegroundDustAttributes(), [])

  const starUniformsList = useMemo(
    () =>
      STAR_LAYERS.map(() => ({
        uTime: { value: 0 },
        uPixelRatio: { value: gl.getPixelRatio() },
        uOpacity: { value: 0 },
      })),
    [gl],
  )

  const dustUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uOpacity: { value: 0 },
    }),
    [gl],
  )

  useEffect(() => {
    const starGeos = starGeoRefs.current
    const starMats = starMatRefs.current
    const dustGeo = dustGeoRef.current
    const dustMat = dustMatRef.current

    return () => {
      starGeos.forEach((geo) => geo?.dispose())
      starMats.forEach((mat) => mat?.dispose())
      dustGeo?.dispose()
      dustMat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const px = state.pointer.x
    const py = state.pointer.y
    const pixelRatio = state.gl.getPixelRatio()

    if (fadeRef.current < 1) {
      fadeRef.current = Math.min(1, fadeRef.current + dt / 1.2)
    }
    const opacity = fadeRef.current

    for (let i = 0; i < STAR_LAYERS.length; i++) {
      const layer = STAR_LAYERS[i]
      const pts = starPointsRefs.current[i]
      const mat = starMatRefs.current[i]

      if (pts) {
        pts.position.x = THREE.MathUtils.damp(
          pts.position.x,
          px * layer.parallaxX,
          4.5,
          dt,
        )
        pts.position.y = THREE.MathUtils.damp(
          pts.position.y,
          py * layer.parallaxY,
          4.5,
          dt,
        )
      }

      if (mat) {
        mat.uniforms.uTime.value = time
        mat.uniforms.uPixelRatio.value = pixelRatio
        mat.uniforms.uOpacity.value = opacity
      }
    }

    if (dustPointsRef.current) {
      dustPointsRef.current.position.x = THREE.MathUtils.damp(
        dustPointsRef.current.position.x,
        px * -1.25,
        4.5,
        dt,
      )
      dustPointsRef.current.position.y = THREE.MathUtils.damp(
        dustPointsRef.current.position.y,
        py * -0.85,
        4.5,
        dt,
      )
    }

    if (dustMatRef.current) {
      dustMatRef.current.uniforms.uTime.value = time
      dustMatRef.current.uniforms.uPixelRatio.value = pixelRatio
      dustMatRef.current.uniforms.uOpacity.value = opacity
    }
  })

  return (
    <group name="deep-space-field">
      {STAR_LAYERS.map((layer, index) => {
        const attrs = starData[index]
        return (
          <points
            key={layer.name}
            ref={(el) => {
              starPointsRefs.current[index] = el
            }}
            frustumCulled={false}
            renderOrder={1}
          >
            <bufferGeometry
              ref={(el) => {
                starGeoRefs.current[index] = el
              }}
            >
              <bufferAttribute
                attach="attributes-position"
                args={[attrs.positions, 3]}
              />
              <bufferAttribute
                attach="attributes-aColor"
                args={[attrs.colors, 3]}
              />
              <bufferAttribute
                attach="attributes-aSize"
                args={[attrs.sizes, 1]}
              />
              <bufferAttribute
                attach="attributes-aTwinkle"
                args={[attrs.twinkles, 1]}
              />
              <bufferAttribute
                attach="attributes-aPhase"
                args={[attrs.phases, 2]}
              />
            </bufferGeometry>
            <shaderMaterial
              ref={(el) => {
                starMatRefs.current[index] = el
              }}
              uniforms={starUniformsList[index]}
              vertexShader={starVertexShader}
              fragmentShader={starFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
        )
      })}

      {/* Foreground out-of-focus camera dust motes */}
      <points ref={dustPointsRef} frustumCulled={false} renderOrder={8}>
        <bufferGeometry ref={dustGeoRef}>
          <bufferAttribute
            attach="attributes-position"
            args={[dustData.positions, 3]}
          />
          <bufferAttribute
            attach="attributes-aColor"
            args={[dustData.colors, 3]}
          />
          <bufferAttribute
            attach="attributes-aSize"
            args={[dustData.sizes, 1]}
          />
          <bufferAttribute
            attach="attributes-aAlpha"
            args={[dustData.alphas, 1]}
          />
          <bufferAttribute
            attach="attributes-aPhase"
            args={[dustData.phases, 2]}
          />
        </bufferGeometry>
        <shaderMaterial
          ref={dustMatRef}
          uniforms={dustUniforms}
          vertexShader={dustVertexShader}
          fragmentShader={dustFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  )
}
