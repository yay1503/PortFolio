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
const SUN_WORLD_SCRATCH = new THREE.Vector3()
const COMET_POS_SCRATCH = new THREE.Vector3()
const COMET_TANGENT_SCRATCH = new THREE.Vector3()
const COMET_AXIS_X = new THREE.Vector3(1, 0, 0)
const COMET_QUAT_SCRATCH = new THREE.Quaternion()
const ASTEROID_COUNT = 220
const CHEIRON_ROCK_COUNT = 180
const LAVA_EMBER_COUNT = 80

// 6 elliptical orbits spaced cleanly around the central "JP" sun
// GPT From Scratch is the flagship largest planet (radius 0.72)
const ORBIT_CONFIGS = [
  { rx: 2.62, rz: 2.10, speed: 0.048, startAngle: 2.65, radius: 0.72, tilt: [0.16, 0.0, 0.2], color: '#ff8a4c', labelY: -1.62, hoverY: 1.85 }, // 1. GPT From Scratch
  { rx: 3.78, rz: 3.04, speed: 0.038, startAngle: 0.55, radius: 0.52, tilt: [-0.12, 0.0, 0.14], color: '#bae6fd', labelY: -1.62, hoverY: 1.85 }, // 2. Sentiment-Predictor
  { rx: 4.92, rz: 3.96, speed: 0.031, startAngle: -0.82, radius: 0.50, tilt: [0.34, 0.0, -0.24], color: '#a78bfa', labelY: -2.38, hoverY: 2.48 }, // 3. GENESIS (ring-safe)
  { rx: 6.75, rz: 5.40, speed: 0.025, startAngle: 2.15, radius: 0.55, tilt: [0.15, 0.0, -0.18], color: '#38bdf8', labelY: -1.62, hoverY: 1.85 }, // 4. BackendBase
  { rx: 7.88, rz: 6.30, speed: 0.020, startAngle: -2.68, radius: 0.52, tilt: [0.38, 0.0, 0.24], color: '#fb923c', labelY: -2.42, hoverY: 2.52 }, // 5. CHEIRON (rock-ring-safe)
  { rx: 8.95, rz: 7.15, speed: 0.017, startAngle: -0.22, radius: 0.52, tilt: [-0.14, 0.0, -0.18], color: '#2dd4bf', labelY: -1.82, hoverY: 2.0 }, // 6. My_Notes (moon-safe)
]

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function buildOrbitLineGeometry(rx, rz, segments = 128) {
  const positions = new Float32Array(segments * 2 * 3)
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    const base = i * 6
    positions[base] = Math.cos(a0) * rx
    positions[base + 1] = 0
    positions[base + 2] = Math.sin(a0) * rz
    positions[base + 3] = Math.cos(a1) * rx
    positions[base + 4] = 0
    positions[base + 5] = Math.sin(a1) * rz
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.computeBoundingSphere()
  return geo
}

function buildEmberGeometry() {
  const rand = createSeededRandom(15032026)
  const positions = new Float32Array(LAVA_EMBER_COUNT * 3)
  const phases = new Float32Array(LAVA_EMBER_COUNT)
  const speeds = new Float32Array(LAVA_EMBER_COUNT)
  const sizes = new Float32Array(LAVA_EMBER_COUNT)

  for (let i = 0; i < LAVA_EMBER_COUNT; i++) {
    const u = rand() * 2 - 1
    const theta = rand() * Math.PI * 2
    const rFactor = Math.sqrt(Math.max(0, 1 - u * u))
    positions[i * 3] = rFactor * Math.cos(theta)
    positions[i * 3 + 1] = u
    positions[i * 3 + 2] = rFactor * Math.sin(theta)

    phases[i] = rand()
    speeds[i] = 0.22 + rand() * 0.22
    sizes[i] = 0.65 + rand() * 0.75
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.computeBoundingSphere()
  return geo
}

const GLSL_3D_NOISE = /* glsl */ `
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

  float fbm4(vec3 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise3(p);
      p = p * 2.03 + vec3(11.3, -8.7, 6.4);
      amp *= 0.5;
    }
    return v;
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

// CENTRAL "JP" SUN SHADER
const sunFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    vec3 flow = vec3(uTime * 0.075, -uTime * 0.045, uTime * 0.06);
    vec3 warp = vec3(
      fbm4(p * 2.6 + flow),
      fbm4(p * 2.6 - flow + vec3(3.1, -1.7, 2.2)),
      fbm4(p * 2.6 + vec3(-2.3, 1.4, -0.8) + flow * 0.7)
    );
    float plasma = fbm4(p * 4.2 + (warp - 0.5) * 1.45 + flow * 0.6);
    float granules = noise3(p * 12.5 - warp * 1.2);

    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float limb = pow(max(1.0 - ndotv, 0.0001), 2.2);

    vec3 deepAmber = vec3(1.15, 0.34, 0.03);
    vec3 goldenCore = vec3(2.25, 1.22, 0.22);
    vec3 solarFlare = vec3(3.15, 2.15, 0.85);

    vec3 col = mix(deepAmber, goldenCore, smoothstep(0.28, 0.68, plasma));
    col = mix(col, solarFlare, smoothstep(0.66, 0.94, plasma * 0.8 + granules * 0.25));
    col += vec3(1.9, 0.78, 0.14) * limb * 0.65;

    gl_FragColor = vec4(col, uOpacity);
  }
`

const sunCoronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);

    float glow = pow(ndotv, 3.4);
    float flareNoise = 0.85 + 0.15 * noise3(normalize(vLocalDir) * 5.0 + vec3(uTime * 0.25));

    vec3 col = mix(vec3(1.65, 0.55, 0.08), vec3(2.35, 1.38, 0.42), pow(ndotv, 1.8));
    float alpha = glow * flareNoise * 0.78 * uOpacity;

    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
  }
`

// DIAGONAL VIOLET / ELECTRIC-BLUE NEBULA BACKDROP
const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.04 + vec2(13.7, -9.1);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = vUv - vec2(0.5);
    float r = length(p) * 2.0;
    if (r >= 0.99) discard;

    float radialFade = pow(max(0.0, 1.0 - smoothstep(0.18, 0.96, r)), 1.5);
    float bandProfile = exp(-p.y * p.y * 6.5);

    vec2 flowUv = vec2(p.x * 2.1 + uTime * 0.008, p.y * 3.4 - uTime * 0.006);
    vec2 warp = vec2(fbm4(flowUv), fbm4(flowUv + vec2(3.7, -2.4)));
    float cloud = smoothstep(0.24, 0.85, fbm4(flowUv * 1.45 + (warp - 0.5) * 1.15));

    vec3 violet = vec3(0.486, 0.227, 0.929);
    vec3 electricBlue = vec3(0.231, 0.510, 0.965);
    vec3 col = mix(violet, electricBlue, smoothstep(-0.35, 0.35, p.x + (warp.x - 0.5) * 0.4));

    float alpha = radialFade * mix(0.45, 1.0, bandProfile) * cloud * 0.20 * uOpacity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col * alpha, alpha);
  }
`

// 1. GPT FROM SCRATCH: Molten obsidian + HDR #ff5e1a magma veins + rising embers
const lavaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    vec3 warp = vec3(
      fbm4(p * 2.2 + vec3(1.2, -1.7, 0.5)),
      fbm4(p * 2.2 + vec3(-2.4, 1.3, 2.1)),
      fbm4(p * 2.2 + vec3(0.8, 2.7, -1.9))
    );
    float ridgePrimary = 1.0 - abs(noise3(p * 4.4 + (warp - 0.5) * 1.6) * 2.0 - 1.0);
    float ridgeFine = 1.0 - abs(noise3(p * 9.8 - warp * 1.1) * 2.0 - 1.0);

    float crustTex = fbm4(p * 7.2 + warp * 0.6);
    float mainVein = smoothstep(0.75, 0.94, ridgePrimary);
    float fineVein = smoothstep(0.84, 0.97, ridgeFine) * 0.65;
    float magmaMask = clamp(mainVein + fineVein, 0.0, 1.0);
    float emberGlow = smoothstep(0.56, 0.8, ridgePrimary);

    float pulse = 0.82 + 0.18 * sin(uTime * 1.55 + crustTex * 6.0);
    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.18, 0.52, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    vec3 obsidian = mix(vec3(0.01, 0.01, 0.016), vec3(0.048, 0.038, 0.056), crustTex);
    obsidian *= (0.12 + 1.15 * dayLit);
    vec3 crustHeat = vec3(0.24, 0.03, 0.005) * emberGlow * (0.55 + 0.45 * dayLit);

    vec3 magmaOuter = vec3(1.75, 0.30, 0.028);
    vec3 magmaCore = vec3(2.95, 1.05, 0.18);
    vec3 magmaCol = mix(magmaOuter, magmaCore, smoothstep(0.45, 0.95, magmaMask)) * pulse * (1.0 + 0.35 * uHover);

    vec3 rimCol = vec3(1.65, 0.55, 0.12) * fresnel * (0.28 + 0.55 * dayLit + 0.85 * uHover);
    vec3 col = mix(obsidian + crustHeat, magmaCol, magmaMask) + rimCol;

    gl_FragColor = vec4(col, uOpacity);
  }
`

const emberVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;

  varying float vLifeAlpha;

  void main() {
    float cycle = fract(uTime * aSpeed + aPhase);
    float radialDist = 1.04 + cycle * 0.52;

    // Gentle spiral swirl as embers rise off the molten surface
    float swirl = cycle * 0.55;
    float cs = cos(swirl);
    float sn = sin(swirl);
    vec3 baseDir = normalize(position);
    vec3 swirled = vec3(
      baseDir.x * cs - baseDir.z * sn,
      baseDir.y + cycle * 0.16,
      baseDir.x * sn + baseDir.z * cs
    );
    vec3 pos = normalize(swirled) * radialDist;

    vLifeAlpha = smoothstep(0.0, 0.18, cycle) * (1.0 - smoothstep(0.58, 1.0, cycle));

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float depth = max(-mvPos.z, 1.0);
    gl_PointSize = clamp((aSize * 62.0 * uPixelRatio) / depth, 1.5, 6.0 * uPixelRatio);
    gl_Position = projectionMatrix * mvPos;
  }
`

const emberFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;

  varying float vLifeAlpha;

  void main() {
    float alpha = vLifeAlpha * uOpacity;
    if (alpha <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    float core = exp(-d2 * 30.0);
    vec3 col = mix(vec3(2.2, 0.48, 0.05), vec3(3.1, 1.4, 0.35), core) * (1.0 + 0.3 * uHover);
    gl_FragColor = vec4(col, clamp(core * alpha * 0.9, 0.0, 1.0));
  }
`

// 2. SENTIMENT-PREDICTOR: Fractured crystalline ice + shimmering cyan/emerald/violet polar aurora
const iceAuroraFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    vec3 warp = vec3(
      fbm4(p * 2.5 + vec3(2.1, 0.8, -1.4)),
      fbm4(p * 2.5 + vec3(-1.3, 2.4, 0.9)),
      fbm4(p * 2.5 + vec3(0.7, -2.2, 1.8))
    );
    float facets = fbm4(p * 3.8 + (warp - 0.5) * 0.9);
    float fracture = 1.0 - abs(noise3(p * 6.8 + warp * 1.2) * 2.0 - 1.0);
    float frost = noise3(p * 15.5);

    float ridgeMask = smoothstep(0.77, 0.96, fracture);
    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.16, 0.52, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.3);

    vec3 halfVec = normalize(lightDir + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 36.0) * (0.45 + 0.55 * frost) * dayLit;

    vec3 deepGlacier = vec3(0.025, 0.13, 0.34);
    vec3 paleIce = vec3(0.32, 0.66, 0.94);
    vec3 frostWhite = vec3(0.76, 0.91, 1.0);

    vec3 albedo = mix(deepGlacier, paleIce, smoothstep(0.28, 0.72, facets));
    albedo = mix(albedo, frostWhite, ridgeMask * 0.75 + frost * 0.14);

    vec3 lit = albedo * (0.09 + 1.15 * dayLit) + vec3(0.75, 0.95, 1.2) * spec * 0.75;

    // Shimmering polar aurora ribbon shifting smoothly between cyan, emerald, and violet
    float absLat = abs(p.y);
    float auroraWave = fbm4(vec3(p.x * 4.2 + uTime * 0.18, p.y * 2.2, p.z * 4.2 - uTime * 0.14));
    float polarOval = exp(-pow((absLat - 0.72 + (auroraWave - 0.5) * 0.16) * 8.5, 2.0));
    float curtain = smoothstep(0.38, 0.88, noise3(vec3(p.x * 11.5 + uTime * 0.32, p.y * 2.6, p.z * 11.5)));
    float auroraMask = polarOval * curtain * (0.55 + 0.45 * (1.0 - dayLit));

    float colorPhase = 0.5 + 0.5 * sin(uTime * 0.65 + p.x * 3.2 + p.z * 2.6);
    float violetPhase = smoothstep(0.62, 1.0, 0.5 + 0.5 * cos(uTime * 0.48 - p.z * 3.5));
    vec3 auroraCyan = vec3(0.18, 1.45, 1.75);
    vec3 auroraEmerald = vec3(0.16, 1.68, 0.85);
    vec3 auroraViolet = vec3(1.15, 0.42, 1.85);
    vec3 auroraCol = mix(auroraCyan, auroraEmerald, colorPhase);
    auroraCol = mix(auroraCol, auroraViolet, violetPhase * 0.72);

    vec3 rimCol = mix(vec3(0.22, 0.78, 1.32), vec3(0.95, 1.35, 1.65), ridgeMask * 0.4 + uHover * 0.4);
    vec3 col = lit + auroraCol * auroraMask * (1.15 + 0.45 * uHover) + rimCol * fresnel * (0.35 + 0.85 * dayLit + 0.95 * uHover);

    gl_FragColor = vec4(col, uOpacity);
  }
`

// 3. GENESIS: Deep violet storm world + occasional electric-blue/white lightning flashes
const genesisStormFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    float swirl = fbm4(p * 3.5 + vec3(uTime * 0.02, 0.0, -uTime * 0.015));
    float detail = fbm4(p * 8.2 + vec3(swirl * 1.15));
    float bandCoord = p.y * 7.8 + (swirl - 0.5) * 2.2 + (detail - 0.5) * 0.7;
    float bands = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float fineBand = 0.5 + 0.5 * cos(bandCoord * 6.8 + swirl * 3.0);

    vec3 deepViolet = vec3(0.025, 0.018, 0.14);
    vec3 stormPurple = vec3(0.24, 0.11, 0.62);
    vec3 lavenderBand = vec3(0.32, 0.58, 1.05);

    vec3 albedo = mix(deepViolet, stormPurple, bands);
    albedo = mix(albedo, lavenderBand, smoothstep(0.58, 0.95, fineBand * (0.65 + 0.35 * swirl)));

    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.18, 0.52, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    // Occasional brief electric-blue/white lightning flashes inside storm eddies
    float stormCell = smoothstep(0.58, 0.84, fbm4(p * 5.2 + vec3(uTime * 0.04, 0.0, 0.0)));
    float cellId = floor(noise3(p * 4.5) * 6.0);
    float flashA = pow(max(0.0, sin(uTime * 2.9 + cellId * 2.37)), 26.0);
    float flashB = pow(max(0.0, sin(uTime * 4.3 + cellId * 4.13 + 1.2)), 32.0);
    float lightningMask = stormCell * clamp(flashA + flashB, 0.0, 1.0) * (0.45 + 0.55 * (1.0 - dayLit));
    vec3 lightningCol = vec3(1.65, 2.25, 3.10) * lightningMask;

    vec3 rimCol = vec3(0.45, 0.58, 1.48);
    vec3 col = albedo * (0.09 + 1.15 * dayLit) + lightningCol + rimCol * fresnel * (0.28 + 0.72 * dayLit + 0.85 * uHover);

    gl_FragColor = vec4(col, uOpacity);
  }
`

const ringVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const ringFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    float r = length(vLocalPos.xy);
    float normR = clamp((r - 1.38) / (2.26 - 1.38), 0.0, 1.0);

    float edgeFade = smoothstep(0.0, 0.14, normR) * (1.0 - smoothstep(0.82, 1.0, normR));
    float grooves = 0.55 + 0.45 * sin(normR * 38.0 + sin(normR * 11.0) * 1.5);
    float cassiniGap = 1.0 - exp(-pow((normR - 0.58) * 18.0, 2.0)) * 0.82;

    float sunFacing = 0.55 + 0.45 * clamp(dot(normalize(uSunPos - vWorldPos), vec3(0.0, 0.35, 1.0)), -1.0, 1.0);
    vec3 innerCol = vec3(0.34, 0.68, 1.08);
    vec3 outerCol = vec3(0.58, 0.35, 0.98);
    vec3 col = mix(innerCol, outerCol, normR) * (0.78 + 0.55 * uHover) * sunFacing;

    float alpha = edgeFade * grooves * cassiniGap * (0.48 + 0.26 * uHover) * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
  }
`

// 4. CHEIRON: Banded indigo-amber gas giant (paired with 180 instanced rock shards)
const cheironGasFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    float swirl = fbm4(p * 3.4 + vec3(uTime * 0.016, 0.0, -uTime * 0.012));
    float detail = fbm4(p * 7.8 + vec3(swirl * 1.1));
    float bandCoord = p.y * 8.0 + (swirl - 0.5) * 2.0 + (detail - 0.5) * 0.65;
    float bands = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float fineBand = 0.5 + 0.5 * cos(bandCoord * 6.8 + swirl * 3.0);

    vec3 deepIndigo = vec3(0.032, 0.03, 0.16);
    vec3 slateIndigo = vec3(0.18, 0.11, 0.38);
    vec3 warmAmber = vec3(0.95, 0.42, 0.09);

    vec3 albedo = mix(deepIndigo, slateIndigo, bands);
    albedo = mix(albedo, warmAmber, smoothstep(0.54, 0.94, fineBand * (0.65 + 0.35 * swirl)));

    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.18, 0.52, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    vec3 rimCol = vec3(1.32, 0.56, 0.28);
    vec3 col = albedo * (0.09 + 1.15 * dayLit) + rimCol * fresnel * (0.28 + 0.72 * dayLit + 0.85 * uHover);

    gl_FragColor = vec4(col, uOpacity);
  }
`

// 5. BACKENDBASE: Dark tech-world with glowing night-side amber/cyan city lights & network lines
const techWorldFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.16, 0.52, ndotl);
    float nightMask = 1.0 - smoothstep(-0.24, 0.14, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    // Dark metallic continental plates & midnight-slate tech seas
    float plates = fbm4(p * 3.1);
    float landMask = smoothstep(0.45, 0.53, plates);
    vec3 techSea = vec3(0.01, 0.016, 0.042);
    vec3 techPlate = mix(vec3(0.032, 0.045, 0.078), vec3(0.065, 0.088, 0.135), noise3(p * 12.0));
    vec3 daySurface = mix(techSea, techPlate, landMask) * (0.08 + 1.08 * dayLit);

    // Night-side interconnected cyan network lines + amber city hub clusters
    float hubRegion = smoothstep(0.38, 0.72, fbm4(p * 3.4 + vec3(2.2, -1.5, 0.8)));
    float latLine = 1.0 - smoothstep(0.0, 0.075, abs(fract(p.y * 5.5 + p.x * 2.2) - 0.5));
    float lonLine = 1.0 - smoothstep(0.0, 0.075, abs(fract(p.z * 5.5 - p.x * 2.5) - 0.5));
    float diagLine = 1.0 - smoothstep(0.0, 0.065, abs(fract((p.x + p.z) * 4.2) - 0.5));

    float netTrace = max(max(latLine, lonLine), diagLine * 0.8) * hubRegion;
    float dataPulse = 0.65 + 0.35 * sin(uTime * 2.4 + (p.x + p.y + p.z) * 10.0);

    float nodeIntersections = clamp(latLine * lonLine * 2.5, 0.0, 1.0) * hubRegion;
    float urbanSpecks = smoothstep(0.75, 0.94, noise3(p * 26.0)) * hubRegion * landMask;

    vec3 cyanTrace = vec3(0.18, 1.38, 1.98) * netTrace * dataPulse;
    vec3 amberCities = vec3(2.25, 1.18, 0.24) * (urbanSpecks * 0.95 + nodeIntersections * 1.15);
    vec3 nightLights = (cyanTrace + amberCities) * nightMask * (1.0 + 0.35 * uHover);

    vec3 rimCol = vec3(0.22, 0.82, 1.55) * fresnel * (0.32 + 0.75 * dayLit + 0.9 * uHover);
    vec3 col = daySurface + nightLights + rimCol;

    gl_FragColor = vec4(col, uOpacity);
  }
`

// 6. MY_NOTES: Vibrant green-teal ocean world (#0d9488 / #2dd4bf)
const tealOceanFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    vec3 warp = vec3(
      fbm4(p * 2.3 + vec3(1.5, -2.2, 0.7)),
      fbm4(p * 2.3 + vec3(-2.1, 1.6, 2.3)),
      0.0
    );
    float elev = fbm4(p * 2.9 + (warp - 0.5) * 0.95);
    float landMask = smoothstep(0.54, 0.61, elev);

    // Vibrant green-teal oceans (#0d9488 -> #2dd4bf) + emerald islands
    vec3 deepTeal = vec3(0.008, 0.22, 0.20);
    vec3 brightTurquoise = vec3(0.04, 0.68, 0.55);
    vec3 islandGreen = mix(vec3(0.04, 0.16, 0.11), vec3(0.08, 0.24, 0.15), smoothstep(0.58, 0.78, elev));

    vec3 oceanCol = mix(deepTeal, brightTurquoise, smoothstep(0.30, 0.55, elev));
    vec3 surface = mix(oceanCol, islandGreen, landMask);

    float ndotl = dot(n, lightDir);
    float dayLit = smoothstep(-0.16, 0.52, ndotl);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.3);

    vec3 halfVec = normalize(lightDir + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 40.0) * (1.0 - landMask) * dayLit;

    vec3 lit = surface * (0.09 + 1.22 * dayLit) + vec3(0.45, 1.05, 0.95) * spec * 0.95;
    vec3 atmoRim = vec3(0.18, 1.28, 1.15) * fresnel * (0.34 + 0.78 * dayLit + 0.9 * uHover);
    vec3 col = lit + atmoRim;

    gl_FragColor = vec4(col, uOpacity);
  }
`

// Drifting translucent cloud sphere shader for My_Notes
const cloudLayerFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSunPos;

  varying vec3 vNormalWorld;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 p = normalize(vLocalDir);
    vec3 lightDir = normalize(uSunPos - vWorldPos);

    vec3 swirl = vec3(
      fbm4(p * 3.1 + vec3(uTime * 0.025, 0.0, -uTime * 0.018)),
      fbm4(p * 3.1 + vec3(2.4, -uTime * 0.015, 1.7)),
      0.0
    );
    float density = fbm4(p * 4.1 + swirl * 0.65);
    float wisps = smoothstep(0.48, 0.79, density);
    if (wisps <= 0.005) discard;

    float dayLit = smoothstep(-0.18, 0.50, dot(n, lightDir));
    vec3 col = mix(vec3(0.03, 0.08, 0.10), vec3(0.82, 0.98, 0.96), dayLit);
    float alpha = wisps * (0.14 + 0.44 * dayLit) * uOpacity;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.58));
  }
`

// Ice-blue comet tapering tail shader
const cometTailVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const cometTailFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uProgress;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    // vUv.x: 0.0 at comet head -> 1.0 at tail tip; vUv.y: 0.0 -> 1.0 across width
    float along = clamp(vUv.x, 0.0, 1.0);
    float halfWidth = mix(0.45, 0.03, pow(along, 0.65));
    float distCenter = abs(vUv.y - 0.5);
    float crossProfile = 1.0 - smoothstep(0.0, halfWidth, distCenter);

    float lengthFade = exp(-along * 3.1) * (1.0 - smoothstep(0.68, 1.0, along));
    float arcEnvelope = smoothstep(0.0, 0.14, uProgress) * (1.0 - smoothstep(0.84, 1.0, uProgress));

    vec3 headCol = vec3(1.15, 1.75, 2.35);
    vec3 tailCol = vec3(0.22, 0.72, 1.25);
    vec3 col = mix(headCol, tailCol, along);

    float alpha = crossProfile * lengthFade * arcEnvelope * 0.78 * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
  }
`

const FRAGMENT_BY_ID = {
  'gpt-from-scratch': lavaFragmentShader,
  'sentiment-predictor': iceAuroraFragmentShader,
  genesis: genesisStormFragmentShader,
  backendbase: techWorldFragmentShader,
  cheiron: cheironGasFragmentShader,
  'my-notes': tealOceanFragmentShader,
}

export default function ProjectWorlds() {
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const setSelectedPlanet = usePortfolioStore(
    (state) => state.setSelectedPlanet,
  )
  const pendingPlanetId = usePortfolioStore((state) => state.pendingPlanetId)
  const setPendingPlanetId = usePortfolioStore(
    (state) => state.setPendingPlanetId,
  )

  const rootRef = useRef(null)
  const tiltGroupRef = useRef(null)
  const solarPlaneRef = useRef(null)
  const sunMeshRef = useRef(null)
  const sunMatRef = useRef(null)
  const coronaMatRef = useRef(null)
  const nebulaMatRef = useRef(null)
  const asteroidMeshRef = useRef(null)
  const asteroidMatRef = useRef(null)
  const cometGroupRef = useRef(null)
  const cometHeadMatRef = useRef(null)
  const cometTailMatRef = useRef(null)

  const emberMatRef = useRef(null)
  const cheironRockMeshRef = useRef(null)
  const cheironRockMatRef = useRef(null)
  const myNotesCloudMeshRef = useRef(null)
  const myNotesCloudMatRef = useRef(null)
  const myNotesMoonRef = useRef(null)
  const myNotesMoonMatRef = useRef(null)

  const planetGroupRefs = useRef([])
  const planetSpinRefs = useRef([])
  const planetMatRefs = useRef([])
  const ringMatRefs = useRef([])
  const orbitMatRefs = useRef([])
  const labelDomRefs = useRef([])

  const proximityOpacityRef = useRef(0)
  const orbitTimeRef = useRef(0)
  const orbitSpeedMulRef = useRef(1)
  const scaleRefs = useRef(portfolioData.projects.map(() => 1))
  const hoverLerpRefs = useRef(portfolioData.projects.map(() => 0))
  const focusOpacityRefs = useRef(portfolioData.projects.map(() => 1))
  const cometStateRef = useRef({
    active: false,
    elapsed: 0,
    duration: 2.7,
    cooldown: 4.5,
    start: new THREE.Vector3(-12, 4.5, -2.5),
    ctrl: new THREE.Vector3(0, 2.2, 0.8),
    end: new THREE.Vector3(12, -3.5, -1.8),
  })

  const [hoveredPlanetId, setHoveredPlanetId] = useState(null)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const hoveredPlanetIdRef = useRef(null)
  const labelsVisibleRef = useRef(false)
  const hoverOutTimerRef = useRef(null)

  useEffect(() => {
    hoveredPlanetIdRef.current = hoveredPlanetId
  }, [hoveredPlanetId])

  const { stop2LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop2 = PORTFOLIO_STOPS[2].progress
    const camPos = cameraCurve.getPointAt(tStop2)
    const lookPos = lookCurve.getPointAt(tStop2)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop2LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Shared geometries, bespoke planet extras & per-planet resources
  const resources = useMemo(() => {
    const sphereGeo = new THREE.SphereGeometry(1, 56, 56)
    const cloudSphereGeo = new THREE.SphereGeometry(1.04, 48, 48)
    const hitGeo = new THREE.SphereGeometry(1.75, 16, 16)
    const ringGeo = new THREE.RingGeometry(1.38, 2.26, 72)
    const sunGeo = new THREE.SphereGeometry(1.02, 48, 48)
    const coronaGeo = new THREE.SphereGeometry(1.86, 40, 40)
    const nebulaGeo = new THREE.PlaneGeometry(36, 24)
    const asteroidGeo = new THREE.IcosahedronGeometry(0.038, 0)
    const ringRockGeo = new THREE.IcosahedronGeometry(0.042, 0)
    const moonGeo = new THREE.IcosahedronGeometry(0.155, 1)
    const emberGeo = buildEmberGeometry()
    const cometHeadGeo = new THREE.SphereGeometry(0.075, 16, 16)
    const cometTailGeo = new THREE.PlaneGeometry(3.8, 0.34)
    cometTailGeo.translate(1.9, 0, 0)
    const cometHeadColor = new THREE.Color(0.58, 1.55, 2.35)

    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    const sharedSunPos = new THREE.Vector3(4, 2, -80)

    const sunUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } }
    const coronaUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } }
    const nebulaUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 } }
    const cometTailUniforms = { uOpacity: { value: 0 }, uProgress: { value: 0 } }
    const emberUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uOpacity: { value: 0 },
      uHover: { value: 0 },
    }
    const cloudUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunPos: { value: sharedSunPos },
    }

    const worlds = portfolioData.projects.map((project, idx) => {
      const orbit = ORBIT_CONFIGS[idx % ORBIT_CONFIGS.length]
      const fragmentShader =
        FRAGMENT_BY_ID[project.id] ?? tealOceanFragmentShader
      const orbitGeo = buildOrbitLineGeometry(orbit.rx, orbit.rz, 128)

      const planetUniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uSunPos: { value: sharedSunPos },
      }

      const ringUniforms =
        project.id === 'genesis'
          ? {
              uOpacity: { value: 0 },
              uHover: { value: 0 },
              uSunPos: { value: sharedSunPos },
            }
          : null

      return {
        project,
        orbit,
        orbitGeo,
        fragmentShader,
        planetUniforms,
        ringUniforms,
        spinSpeed: 0.16 + (idx % 3) * 0.04,
      }
    })

    return {
      sphereGeo,
      cloudSphereGeo,
      hitGeo,
      ringGeo,
      sunGeo,
      coronaGeo,
      nebulaGeo,
      asteroidGeo,
      ringRockGeo,
      moonGeo,
      emberGeo,
      cometHeadGeo,
      cometTailGeo,
      cometHeadColor,
      hitMat,
      sunUniforms,
      coronaUniforms,
      nebulaUniforms,
      cometTailUniforms,
      emberUniforms,
      cloudUniforms,
      sharedSunPos,
      worlds,
    }
  }, [])

  // Populate 220 main asteroid belt rocks + 180 CHEIRON ring rock shards once
  useEffect(() => {
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()

    const beltMesh = asteroidMeshRef.current
    if (beltMesh) {
      const rand = createSeededRandom(20261130)
      for (let i = 0; i < ASTEROID_COUNT; i++) {
        const angle = rand() * Math.PI * 2
        const band = rand()
        const rx = 5.50 + band * 0.58
        const rz = 4.42 + band * 0.48

        dummy.position.set(
          Math.cos(angle) * rx,
          (rand() - 0.5) * 0.4,
          Math.sin(angle) * rz,
        )
        dummy.rotation.set(
          rand() * Math.PI * 2,
          rand() * Math.PI * 2,
          rand() * Math.PI * 2,
        )
        const baseScale = 0.55 + rand() * 1.15
        dummy.scale.set(
          baseScale * (0.75 + rand() * 0.6),
          baseScale * (0.55 + rand() * 0.6),
          baseScale * (0.75 + rand() * 0.6),
        )
        dummy.updateMatrix()
        beltMesh.setMatrixAt(i, dummy.matrix)

        const shade = 0.42 + rand() * 0.42
        color.setRGB(shade * 0.85, shade * 0.92, shade * 1.15)
        beltMesh.setColorAt(i, color)
      }
      beltMesh.instanceMatrix.needsUpdate = true
      if (beltMesh.instanceColor) beltMesh.instanceColor.needsUpdate = true
    }

    const cheironMesh = cheironRockMeshRef.current
    if (cheironMesh) {
      const rand = createSeededRandom(773311)
      for (let i = 0; i < CHEIRON_ROCK_COUNT; i++) {
        const angle = rand() * Math.PI * 2
        // Leave a crisp Cassini-style gap between inner (1.42..1.74) & outer (1.92..2.28) bands
        const rBand = rand() < 0.55 ? 1.42 + rand() * 0.32 : 1.92 + rand() * 0.36

        dummy.position.set(
          Math.cos(angle) * rBand,
          Math.sin(angle) * rBand,
          (rand() - 0.5) * 0.08,
        )
        dummy.rotation.set(
          rand() * Math.PI * 2,
          rand() * Math.PI * 2,
          rand() * Math.PI * 2,
        )
        const s = 0.55 + rand() * 1.05
        dummy.scale.set(
          s * (0.8 + rand() * 0.5),
          s * (0.6 + rand() * 0.5),
          s * (0.8 + rand() * 0.5),
        )
        dummy.updateMatrix()
        cheironMesh.setMatrixAt(i, dummy.matrix)

        // Mix warm amber-slate & cool indigo mineral shard tones
        if (rand() < 0.45) {
          color.setRGB(0.95, 0.58, 0.28)
        } else {
          color.setRGB(0.55, 0.52, 0.82)
        }
        cheironMesh.setColorAt(i, color)
      }
      cheironMesh.instanceMatrix.needsUpdate = true
      if (cheironMesh.instanceColor) cheironMesh.instanceColor.needsUpdate = true
    }
  }, [])

  // Dispose every geometry and material on unmount
  useEffect(() => {
    const {
      sphereGeo,
      cloudSphereGeo,
      hitGeo,
      ringGeo,
      sunGeo,
      coronaGeo,
      nebulaGeo,
      asteroidGeo,
      ringRockGeo,
      moonGeo,
      emberGeo,
      cometHeadGeo,
      cometTailGeo,
      cometHeadColor,
      hitMat,
      worlds,
    } = resources
    const sunMat = sunMatRef.current
    const coronaMat = coronaMatRef.current
    const nebulaMat = nebulaMatRef.current
    const asteroidMat = asteroidMatRef.current
    const cometHeadMat = cometHeadMatRef.current
    const cometTailMat = cometTailMatRef.current
    const emberMat = emberMatRef.current
    const cheironRockMat = cheironRockMatRef.current
    const myNotesCloudMat = myNotesCloudMatRef.current
    const myNotesMoonMat = myNotesMoonMatRef.current
    const pMats = [...planetMatRefs.current]
    const rMats = [...ringMatRefs.current]
    const oMats = [...orbitMatRefs.current]

    return () => {
      if (hoverOutTimerRef.current) clearTimeout(hoverOutTimerRef.current)
      document.body.style.cursor = 'auto'
      sphereGeo.dispose()
      cloudSphereGeo.dispose()
      hitGeo.dispose()
      ringGeo.dispose()
      sunGeo.dispose()
      coronaGeo.dispose()
      nebulaGeo.dispose()
      asteroidGeo.dispose()
      ringRockGeo.dispose()
      moonGeo.dispose()
      emberGeo.dispose()
      cometHeadGeo.dispose()
      cometTailGeo.dispose()
      hitMat.dispose()
      sunMat?.dispose()
      coronaMat?.dispose()
      nebulaMat?.dispose()
      asteroidMat?.dispose()
      cometHeadMat?.dispose()
      cometTailMat?.dispose()
      emberMat?.dispose()
      cheironRockMat?.dispose()
      myNotesCloudMat?.dispose()
      myNotesMoonMat?.dispose()
      worlds.forEach((w) => w.orbitGeo.dispose())
      pMats.forEach((m) => m?.dispose())
      rMats.forEach((m) => m?.dispose())
      oMats.forEach((m) => m?.dispose())
    }
  }, [resources])

  useEffect(() => {
    if (!pendingPlanetId || !labelsVisible) return
    const match = resources.worlds.find(
      (w) => w.project.id === pendingPlanetId,
    )
    if (match) {
      hoveredPlanetIdRef.current = match.project.id
      setHoveredPlanetId(match.project.id)
      setPendingPlanetId(null)
    }
  }, [pendingPlanetId, labelsVisible, resources.worlds, setPendingPlanetId])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const { act, selectedPlanet: openPlanet } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop2 = Math.abs(u - PORTFOLIO_STOPS[2].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop2, 0.08, 0.17)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (solarPlaneRef.current) {
      const responsivePlaneScale = THREE.MathUtils.lerp(0.37, 1.0, desktopMix)
      solarPlaneRef.current.scale.setScalar(responsivePlaneScale)
    }

    // Subtle mouse camera tilt (±0.05 rad) when no planet modal is open
    if (tiltGroupRef.current) {
      const targetTiltY =
        openPlanet === null
          ? THREE.MathUtils.clamp(state.pointer.x, -1, 1) * 0.05
          : 0
      const targetTiltX =
        openPlanet === null
          ? -THREE.MathUtils.clamp(state.pointer.y, -1, 1) * 0.05
          : 0
      tiltGroupRef.current.rotation.y = THREE.MathUtils.damp(
        tiltGroupRef.current.rotation.y,
        targetTiltY,
        4.5,
        dt,
      )
      tiltGroupRef.current.rotation.x = THREE.MathUtils.damp(
        tiltGroupRef.current.rotation.x,
        targetTiltX,
        4.5,
        dt,
      )
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && openPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
      if (!nextLabelsVisible && hoveredPlanetIdRef.current !== null) {
        document.body.style.cursor = 'auto'
        hoveredPlanetIdRef.current = null
        setHoveredPlanetId(null)
      }
    }

    if (!shouldRender) return

    const activeHoverId = hoveredPlanetIdRef.current
    const anyPlanetHovered = activeHoverId !== null

    // Smoothly pause orbital motion across the solar system while hovering a planet
    const targetSpeedMul = anyPlanetHovered || openPlanet !== null ? 0 : 1
    orbitSpeedMulRef.current = THREE.MathUtils.damp(
      orbitSpeedMulRef.current,
      targetSpeedMul,
      8.0,
      dt,
    )
    orbitTimeRef.current += dt * orbitSpeedMulRef.current
    const orbitTime = orbitTimeRef.current

    if (sunMeshRef.current) {
      sunMeshRef.current.rotation.y += dt * 0.06
      sunMeshRef.current.getWorldPosition(SUN_WORLD_SCRATCH)
      resources.sharedSunPos.copy(SUN_WORLD_SCRATCH)
    }

    if (sunMatRef.current) {
      sunMatRef.current.uniforms.uTime.value = time
      sunMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }
    if (coronaMatRef.current) {
      coronaMatRef.current.uniforms.uTime.value = time
      coronaMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }
    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = time
      nebulaMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    // Occasional ice-blue comet arcing across the solar system every 10-14 seconds
    const comet = cometStateRef.current
    if (proximityOpacity > 0.45) {
      if (!comet.active) {
        comet.cooldown -= dt
        if (comet.cooldown <= 0) {
          comet.active = true
          comet.elapsed = 0
          comet.duration = 2.5 + Math.random() * 0.6
          const fromLeft = Math.random() < 0.5
          const sx = fromLeft ? -12.5 : 12.5
          const sy = 2.8 + Math.random() * 2.8
          const sz = -2.2 - Math.random() * 1.5
          comet.start.set(sx, sy, sz)
          comet.ctrl.set(
            (Math.random() - 0.5) * 3.0,
            0.5 + Math.random() * 2.5,
            1.2,
          )
          comet.end.set(-sx, -2.5 - Math.random() * 2.2, -1.5)
        }
      } else {
        comet.elapsed += dt
        const ct = Math.min(1, comet.elapsed / comet.duration)
        const inv = 1 - ct
        // Quadratic Bezier point & tangent
        COMET_POS_SCRATCH.set(
          inv * inv * comet.start.x + 2 * inv * ct * comet.ctrl.x + ct * ct * comet.end.x,
          inv * inv * comet.start.y + 2 * inv * ct * comet.ctrl.y + ct * ct * comet.end.y,
          inv * inv * comet.start.z + 2 * inv * ct * comet.ctrl.z + ct * ct * comet.end.z,
        )
        COMET_TANGENT_SCRATCH.set(
          2 * inv * (comet.ctrl.x - comet.start.x) + 2 * ct * (comet.end.x - comet.ctrl.x),
          2 * inv * (comet.ctrl.y - comet.start.y) + 2 * ct * (comet.end.y - comet.ctrl.y),
          2 * inv * (comet.ctrl.z - comet.start.z) + 2 * ct * (comet.end.z - comet.ctrl.z),
        ).normalize()

        if (cometGroupRef.current) {
          cometGroupRef.current.visible = true
          cometGroupRef.current.position.copy(COMET_POS_SCRATCH)
          // Align +X tail behind the comet's direction of travel (-tangent)
          COMET_TANGENT_SCRATCH.negate()
          COMET_QUAT_SCRATCH.setFromUnitVectors(
            COMET_AXIS_X,
            COMET_TANGENT_SCRATCH,
          )
          cometGroupRef.current.quaternion.copy(COMET_QUAT_SCRATCH)
        }
        const env =
          THREE.MathUtils.smoothstep(ct, 0, 0.12) *
          (1 - THREE.MathUtils.smoothstep(ct, 0.85, 1))
        if (cometHeadMatRef.current) {
          cometHeadMatRef.current.opacity = proximityOpacity * env
        }
        if (cometTailMatRef.current) {
          cometTailMatRef.current.uniforms.uOpacity.value = proximityOpacity
          cometTailMatRef.current.uniforms.uProgress.value = ct
        }
        if (ct >= 1) {
          comet.active = false
          comet.cooldown = 10 + Math.random() * 4
          if (cometGroupRef.current) cometGroupRef.current.visible = false
        }
      }
    } else if (cometGroupRef.current) {
      cometGroupRef.current.visible = false
    }

    if (asteroidMeshRef.current) {
      asteroidMeshRef.current.rotation.y += dt * 0.022
    }
    if (asteroidMatRef.current) {
      asteroidMatRef.current.opacity =
        proximityOpacity * (anyPlanetHovered ? 0.35 : 0.88)
    }

    // Bespoke planet extras animations & focus dimming
    if (emberMatRef.current) {
      emberMatRef.current.uniforms.uTime.value = time
      emberMatRef.current.uniforms.uPixelRatio.value = pr
      emberMatRef.current.uniforms.uOpacity.value =
        proximityOpacity * focusOpacityRefs.current[0]
      emberMatRef.current.uniforms.uHover.value = hoverLerpRefs.current[0]
    }
    if (cheironRockMeshRef.current) {
      cheironRockMeshRef.current.rotation.z +=
        dt * 0.14 * orbitSpeedMulRef.current
    }
    if (cheironRockMatRef.current) {
      cheironRockMatRef.current.opacity =
        proximityOpacity * focusOpacityRefs.current[4]
    }
    if (myNotesCloudMeshRef.current) {
      myNotesCloudMeshRef.current.rotation.y += dt * 0.28
    }
    if (myNotesCloudMatRef.current) {
      myNotesCloudMatRef.current.uniforms.uTime.value = time
      myNotesCloudMatRef.current.uniforms.uOpacity.value =
        proximityOpacity * focusOpacityRefs.current[5]
    }
    if (myNotesMoonRef.current) {
      const moonAngle = orbitTime * 0.55 + 0.8
      myNotesMoonRef.current.position.set(
        Math.cos(moonAngle) * 1.56,
        0,
        Math.sin(moonAngle) * 1.56,
      )
      myNotesMoonRef.current.rotation.y += dt * 0.3
    }
    if (myNotesMoonMatRef.current) {
      myNotesMoonMatRef.current.opacity =
        proximityOpacity * focusOpacityRefs.current[5]
    }

    for (let i = 0; i < resources.worlds.length; i++) {
      const world = resources.worlds[i]
      const isHovered = activeHoverId === world.project.id

      const targetFocusOpacity = anyPlanetHovered ? (isHovered ? 1.0 : 0.3) : 1.0
      focusOpacityRefs.current[i] = THREE.MathUtils.damp(
        focusOpacityRefs.current[i],
        targetFocusOpacity,
        8.5,
        dt,
      )
      const planetAlpha = proximityOpacity * focusOpacityRefs.current[i]

      const targetScale = world.orbit.radius * (isHovered ? 1.18 : 1.0)
      scaleRefs.current[i] = THREE.MathUtils.damp(
        scaleRefs.current[i],
        targetScale,
        9,
        dt,
      )
      hoverLerpRefs.current[i] = THREE.MathUtils.damp(
        hoverLerpRefs.current[i],
        isHovered ? 1 : 0,
        9,
        dt,
      )

      const group = planetGroupRefs.current[i]
      if (group) {
        const angle = world.orbit.startAngle + orbitTime * world.orbit.speed
        group.position.set(
          Math.cos(angle) * world.orbit.rx,
          0,
          Math.sin(angle) * world.orbit.rz,
        )
        group.scale.setScalar(scaleRefs.current[i])
      }

      const spinMesh = planetSpinRefs.current[i]
      if (spinMesh) {
        spinMesh.rotation.y += dt * world.spinSpeed
      }

      const oMat = orbitMatRefs.current[i]
      if (oMat) {
        oMat.opacity =
          proximityOpacity *
          (isHovered ? 0.45 : anyPlanetHovered ? 0.05 : 0.17)
      }

      const pMat = planetMatRefs.current[i]
      if (pMat) {
        pMat.uniforms.uTime.value = time
        pMat.uniforms.uOpacity.value = planetAlpha
        pMat.uniforms.uHover.value = hoverLerpRefs.current[i]
      }

      const rMat = ringMatRefs.current[i]
      if (rMat) {
        rMat.uniforms.uOpacity.value = planetAlpha
        rMat.uniforms.uHover.value = hoverLerpRefs.current[i]
      }

      const labelEl = labelDomRefs.current[i]
      if (labelEl) {
        labelEl.style.opacity = String(
          proximityOpacity * (isHovered ? 1 : anyPlanetHovered ? 0.3 : 0.94),
        )
      }
    }
  })

  const cancelHoverOutTimer = () => {
    if (hoverOutTimerRef.current) {
      clearTimeout(hoverOutTimerRef.current)
      hoverOutTimerRef.current = null
    }
  }

  const handlePointerOver = (e, projectId) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    cancelHoverOutTimer()
    document.body.style.cursor = 'pointer'
    if (hoveredPlanetIdRef.current !== projectId) {
      spaceAudio.playChime(580, 0.3)
      hoveredPlanetIdRef.current = projectId
      setHoveredPlanetId(projectId)
    }
  }

  const handlePointerOut = (e, projectId) => {
    e.stopPropagation()
    cancelHoverOutTimer()
    hoverOutTimerRef.current = setTimeout(() => {
      if (hoveredPlanetIdRef.current === projectId) {
        document.body.style.cursor = 'auto'
        hoveredPlanetIdRef.current = null
        setHoveredPlanetId(null)
      }
    }, 180)
  }

  const handleClick = (e, project) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    cancelHoverOutTimer()
    document.body.style.cursor = 'auto'
    hoveredPlanetIdRef.current = null
    setHoveredPlanetId(null)
    spaceAudio.playChime(528, 0.45)
    setSelectedPlanet(project)
  }

  return (
    <group
      ref={rootRef}
      name="project-worlds"
      position={stop2LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={tiltGroupRef}>
      {/* Faint diagonal violet / electric-blue nebula behind the solar system */}
      <mesh
        position={[0, 0.4, -10.5]}
        rotation={[0, 0, 0.46]}
        geometry={resources.nebulaGeo}
        renderOrder={2}
      >
        <shaderMaterial
          ref={nebulaMatRef}
          uniforms={resources.nebulaUniforms}
          vertexShader={nebulaVertexShader}
          fragmentShader={nebulaFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Occasional ice-blue comet with soft tapering tail */}
      <group ref={cometGroupRef} name="ice-comet" visible={false}>
        <mesh geometry={resources.cometHeadGeo} renderOrder={9}>
          <meshBasicMaterial
            ref={cometHeadMatRef}
            color={resources.cometHeadColor}
            transparent
            opacity={0}
            toneMapped={false}
          />
        </mesh>
        <mesh geometry={resources.cometTailGeo} renderOrder={8}>
          <shaderMaterial
            ref={cometTailMatRef}
            uniforms={resources.cometTailUniforms}
            vertexShader={cometTailVertexShader}
            fragmentShader={cometTailFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Tilted 3D Solar System Plane */}
      <group ref={solarPlaneRef} rotation={[0.35, 0, -0.08]}>
        {/* Single light source for asteroid belt, CHEIRON rock rings & My_Notes moon */}
        <pointLight
          position={[0, 0, 0]}
          intensity={36}
          distance={26}
          decay={1.05}
          color="#fde68a"
        />

        {/* Central "JP" Sun + soft additive corona halo */}
        <group name="central-jp-sun">
          <mesh ref={sunMeshRef} geometry={resources.sunGeo} renderOrder={7}>
            <shaderMaterial
              ref={sunMatRef}
              uniforms={resources.sunUniforms}
              vertexShader={planetVertexShader}
              fragmentShader={sunFragmentShader}
              transparent
              depthWrite
              toneMapped={false}
            />
          </mesh>

          <mesh geometry={resources.coronaGeo} renderOrder={6}>
            <shaderMaterial
              ref={coronaMatRef}
              uniforms={resources.coronaUniforms}
              vertexShader={planetVertexShader}
              fragmentShader={sunCoronaFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>

          {labelsVisible && selectedPlanet === null && (
            <Html
              position={[0, 1.56, 0]}
              center
              zIndexRange={[15, 0]}
              style={{ pointerEvents: 'none' }}
            >
              <div className="pointer-events-none select-none text-center">
                <span className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#fef3c7] drop-shadow-[0_2px_10px_rgba(3,5,12,0.98)] sm:text-xs">
                  JP
                </span>
              </div>
            </Html>
          )}
        </group>

        {/* Distant asteroid belt between orbits 3 & 4 (single InstancedMesh draw call) */}
        <instancedMesh
          ref={asteroidMeshRef}
          args={[resources.asteroidGeo, null, ASTEROID_COUNT]}
          frustumCulled={false}
          renderOrder={5}
        >
          <meshStandardMaterial
            ref={asteroidMatRef}
            color="#cbd5e1"
            roughness={0.88}
            metalness={0.12}
            transparent
            opacity={0.88}
          />
        </instancedMesh>

        {/* 6 Elliptical Orbit Rings & Bespoke Project Worlds */}
        {resources.worlds.map((world, idx) => {
          const {
            project,
            orbit,
            orbitGeo,
            fragmentShader,
            planetUniforms,
            ringUniforms,
          } = world
          const isHovered = hoveredPlanetId === project.id

          return (
            <group key={project.id}>
              {/* Thin faintly glowing elliptical orbit ring */}
              <lineSegments geometry={orbitGeo} renderOrder={4}>
                <lineBasicMaterial
                  ref={(el) => {
                    orbitMatRefs.current[idx] = el
                  }}
                  color={isHovered ? '#38bdf8' : orbit.color}
                  transparent
                  opacity={0.17}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </lineSegments>

              {/* Orbiting Planet */}
              <group
                ref={(el) => {
                  planetGroupRefs.current[idx] = el
                }}
                position={[
                  Math.cos(orbit.startAngle) * orbit.rx,
                  0,
                  Math.sin(orbit.startAngle) * orbit.rz,
                ]}
                scale={orbit.radius}
              >
                <group rotation={orbit.tilt}>
                  <mesh
                    ref={(el) => {
                      planetSpinRefs.current[idx] = el
                    }}
                    geometry={resources.sphereGeo}
                    renderOrder={7}
                  >
                    <shaderMaterial
                      ref={(el) => {
                        planetMatRefs.current[idx] = el
                      }}
                      uniforms={planetUniforms}
                      vertexShader={planetVertexShader}
                      fragmentShader={fragmentShader}
                      transparent
                      depthWrite
                      toneMapped={false}
                    />
                  </mesh>

                  {/* 1. GPT From Scratch: ~80 rising HDR embers */}
                  {project.id === 'gpt-from-scratch' && (
                    <points geometry={resources.emberGeo} renderOrder={8}>
                      <shaderMaterial
                        ref={emberMatRef}
                        uniforms={resources.emberUniforms}
                        vertexShader={emberVertexShader}
                        fragmentShader={emberFragmentShader}
                        transparent
                        depthWrite={false}
                        blending={THREE.AdditiveBlending}
                        toneMapped={false}
                      />
                    </points>
                  )}

                  {/* 3. GENESIS: Translucent procedural ring disc */}
                  {ringUniforms && (
                    <mesh
                      geometry={resources.ringGeo}
                      rotation={[-Math.PI / 2 + 0.22, 0.08, 0]}
                      renderOrder={8}
                    >
                      <shaderMaterial
                        ref={(el) => {
                          ringMatRefs.current[idx] = el
                        }}
                        uniforms={ringUniforms}
                        vertexShader={ringVertexShader}
                        fragmentShader={ringFragmentShader}
                        transparent
                        depthWrite={false}
                        side={THREE.DoubleSide}
                        toneMapped={false}
                      />
                    </mesh>
                  )}

                  {/* 4. CHEIRON: 180 instanced tiny orbiting rock shards */}
                  {project.id === 'cheiron' && (
                    <instancedMesh
                      ref={cheironRockMeshRef}
                      args={[resources.ringRockGeo, null, CHEIRON_ROCK_COUNT]}
                      rotation={[-Math.PI / 2 + 0.22, 0.08, 0]}
                      frustumCulled={false}
                      renderOrder={8}
                    >
                      <meshStandardMaterial
                        ref={cheironRockMatRef}
                        color="#e2e8f0"
                        roughness={0.82}
                        metalness={0.2}
                        transparent
                        opacity={1}
                      />
                    </instancedMesh>
                  )}

                  {/* 6. My_Notes: Separate drifting cloud layer + orbiting rocky moon */}
                  {project.id === 'my-notes' && (
                    <>
                      <mesh
                        ref={myNotesCloudMeshRef}
                        geometry={resources.cloudSphereGeo}
                        renderOrder={8}
                      >
                        <shaderMaterial
                          ref={myNotesCloudMatRef}
                          uniforms={resources.cloudUniforms}
                          vertexShader={planetVertexShader}
                          fragmentShader={cloudLayerFragmentShader}
                          transparent
                          depthWrite={false}
                          toneMapped={false}
                        />
                      </mesh>

                      <group rotation={[0.24, 0, -0.16]}>
                        <mesh
                          ref={myNotesMoonRef}
                          position={[1.56, 0, 0]}
                          geometry={resources.moonGeo}
                          renderOrder={8}
                        >
                          <meshStandardMaterial
                            ref={myNotesMoonMatRef}
                            color="#cbd5e1"
                            roughness={0.92}
                            metalness={0.08}
                            transparent
                            opacity={1}
                          />
                        </mesh>
                      </group>
                    </>
                  )}
                </group>

                {/* Invisible generous hover/click hitbox */}
                <mesh
                  geometry={resources.hitGeo}
                  material={resources.hitMat}
                  renderOrder={9}
                  onPointerOver={(e) => handlePointerOver(e, project.id)}
                  onPointerOut={(e) => handlePointerOut(e, project.id)}
                  onClick={(e) => handleClick(e, project)}
                />

                {/* Brighter, ring-safe clickable planet labels & hover card with direct Repo link */}
                {labelsVisible && selectedPlanet === null && (
                  <Html
                    position={[0, isHovered ? orbit.hoverY : orbit.labelY, 0]}
                    center
                    zIndexRange={isHovered ? [45, 0] : [15, 0]}
                    style={{ pointerEvents: 'auto' }}
                  >
                    <div
                      ref={(el) => {
                        labelDomRefs.current[idx] = el
                      }}
                      style={{ opacity: 0 }}
                      onMouseEnter={(e) => handlePointerOver(e, project.id)}
                      onMouseLeave={(e) => handlePointerOut(e, project.id)}
                      className="pointer-events-auto select-none transition-opacity duration-200"
                    >
                      {isHovered ? (
                        <div
                          onClick={(e) => handleClick(e, project)}
                          className="w-max max-w-[270px] -translate-y-2 cursor-pointer rounded-xl border border-[#38bdf8]/45 bg-[#03050c]/95 px-4 py-3 text-center shadow-2xl backdrop-blur-md"
                        >
                          <div className="text-[13px] font-semibold tracking-[0.02em] text-[#f8fafc]">
                            {project.title}
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate-300">
                            {project.tagline}
                          </p>
                          <div className="mt-2.5 flex flex-wrap justify-center gap-1.5 border-t border-slate-800/80 pt-2">
                            {project.tools.map((tool) => (
                              <span
                                key={tool}
                                className="rounded-full border border-slate-700/75 bg-[#070e20]/90 px-2 py-0.5 text-[10px] font-medium tracking-[0.03em] text-slate-200"
                              >
                                {tool}
                              </span>
                            ))}
                          </div>
                          <div className="mt-2.5 flex items-center justify-between border-t border-slate-800/80 pt-2 text-[10.5px] font-medium">
                            <button
                              type="button"
                              onClick={(e) => handleClick(e, project)}
                              className="cursor-pointer text-slate-300 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
                            >
                              Land on world →
                            </button>
                            <a
                              href={project.github}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-[#38bdf8] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
                            >
                              Repo ↗
                            </a>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => handleClick(e, project)}
                          className="cursor-pointer whitespace-nowrap rounded-full border border-slate-200/15 bg-[#03050c]/78 px-3 py-0.5 text-[11.5px] font-medium tracking-[0.04em] text-[#f8fafc] drop-shadow-[0_2px_10px_rgba(3,5,12,0.98)] transition-colors hover:border-[#38bdf8]/60 hover:text-[#38bdf8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] sm:text-xs"
                        >
                          {project.title}
                        </button>
                      )}
                    </div>
                  </Html>
                )}
              </group>
            </group>
          )
        })}
      </group>
      </group>
    </group>
  )
}
