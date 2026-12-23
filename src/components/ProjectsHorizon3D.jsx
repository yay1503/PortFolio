import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../config/flightStops'
import { portfolioData } from '../data/portfolioData'
import { scrollProgressRef, usePortfolioStore } from '../store/usePortfolioStore'

const UP_VEC = new THREE.Vector3(0, 1, 0)
const LOOK_MAT = new THREE.Matrix4()
// Grazing upper-left backlight so the upper curved limb catches sunlight while
// the foreground plunges cleanly into deep shadow across a sharp curved terminator.
const SUN_DIR = new THREE.Vector3(-0.78, 0.54, -0.32).normalize()

const PLANET_RADIUS = 12.0
const CLOUD_RADIUS = 12.10
const ATMO_RADIUS = 12.60
const RING_INNER = 13.7
const RING_OUTER = 22.0
const DUST_COUNT = 64

// Restrained Interstellar astronomical shader presets mapped by project id / planetType
const RAW_PRESETS = {
  'gpt-from-scratch': {
    // lava — obsidian basalt crust + branching molten magma veins glowing on nightside
    abyss: '#07080D',
    mid: '#151214',
    high: '#2A211D',
    cloud: '#5A4133',
    fissureColor: '#FF7A29',
    fissureHot: '#FFD180',
    atmoOuter: '#6D3012',
    atmoInner: '#F0B674',
    twilight: '#8F3E1A',
    ringA: '#5A4A3E',
    ringB: '#C4A882',
    dustColor: '#FFCAA0',
    lavaWeight: 1.0,
    iceWeight: 0.0,
    ringedWeight: 0.0,
    oceanWeight: 0.0,
    bumpStrength: 0.85,
    specStrength: 0.14,
    cloudDeckOpacity: 0.0,
    ringOpacity: 0.0,
    horizonRoll: -0.04,
  },
  'sentiment-predictor': {
    // ice — crystalline ice plates, deep glacial crevasses, frost glint & faint polar aurora
    abyss: '#081426',
    mid: '#1C4166',
    high: '#6DB3E4',
    cloud: '#C6E4FA',
    fissureColor: '#5CC8FF',
    fissureHot: '#E4F4FF',
    atmoOuter: '#1E5A99',
    atmoInner: '#80C8FF',
    twilight: '#2C5C96',
    ringA: '#4E7AA6',
    ringB: '#B8DCF5',
    dustColor: '#BCE3FF',
    lavaWeight: 0.0,
    iceWeight: 1.0,
    ringedWeight: 0.0,
    oceanWeight: 0.0,
    bumpStrength: 0.92,
    specStrength: 0.95,
    cloudDeckOpacity: 0.42,
    ringOpacity: 0.0,
    horizonRoll: 0.05,
  },
  genesis: {
    // ringed — turbulent Jovian/Saturnian storm bands in muted slate-violet & silver
    abyss: '#111022',
    mid: '#312952',
    high: '#8271AD',
    cloud: '#C5BBE0',
    fissureColor: '#7C6BA8',
    fissureHot: '#E2DCF5',
    atmoOuter: '#3F3473',
    atmoInner: '#B4A9E8',
    twilight: '#5C4482',
    ringA: '#6E6196',
    ringB: '#E2DCF5',
    dustColor: '#D6CEEF',
    lavaWeight: 0.0,
    iceWeight: 0.0,
    ringedWeight: 1.0,
    oceanWeight: 0.0,
    bumpStrength: 0.64,
    specStrength: 0.24,
    cloudDeckOpacity: 0.22,
    ringOpacity: 1.0,
    horizonRoll: -0.07,
  },
  backendbase: {
    // ocean — deep indigo-teal ocean, dark continental silhouettes & sharp grazing sun-glint
    abyss: '#041222',
    mid: '#0D4359',
    high: '#1F6C7A',
    cloud: '#9FD0DC',
    fissureColor: '#2E8B9E',
    fissureHot: '#DAF4FA',
    atmoOuter: '#145C73',
    atmoInner: '#8FD6E8',
    twilight: '#275975',
    ringA: '#2E6F82',
    ringB: '#A6D8E4',
    dustColor: '#BEEBF5',
    lavaWeight: 0.0,
    iceWeight: 0.0,
    ringedWeight: 0.0,
    oceanWeight: 1.0,
    bumpStrength: 0.62,
    specStrength: 1.35,
    cloudDeckOpacity: 0.68,
    ringOpacity: 0.0,
    horizonRoll: 0.03,
  },
  cheiron: {
    // ringed — Saturnian warm slate-amber & bronze storm bands with champagne rings
    abyss: '#11141E',
    mid: '#3E352A',
    high: '#A18862',
    cloud: '#DDD0B6',
    fissureColor: '#9E8660',
    fissureHot: '#F2E6CE',
    atmoOuter: '#56452E',
    atmoInner: '#E4CFA6',
    twilight: '#7A5434',
    ringA: '#8E7858',
    ringB: '#F0DFC2',
    dustColor: '#EFE0C4',
    lavaWeight: 0.0,
    iceWeight: 0.0,
    ringedWeight: 1.0,
    oceanWeight: 0.0,
    bumpStrength: 0.64,
    specStrength: 0.22,
    cloudDeckOpacity: 0.22,
    ringOpacity: 1.0,
    horizonRoll: 0.075,
  },
  'my-notes': {
    // ocean — twilight cerulean-teal ocean with continents & crisp specular water glint
    abyss: '#061529',
    mid: '#144D66',
    high: '#2A7A8C',
    cloud: '#A9DAE6',
    fissureColor: '#3996A8',
    fissureHot: '#DCF5FA',
    atmoOuter: '#1C6880',
    atmoInner: '#A2E2F0',
    twilight: '#245F7D',
    ringA: '#35788A',
    ringB: '#B2DEE6',
    dustColor: '#C4EEF7',
    lavaWeight: 0.0,
    iceWeight: 0.0,
    ringedWeight: 0.0,
    oceanWeight: 1.0,
    bumpStrength: 0.62,
    specStrength: 1.25,
    cloudDeckOpacity: 0.64,
    ringOpacity: 0.0,
    horizonRoll: -0.03,
  },
}

// Pre-convert hex strings to THREE.Color once at module scope (zero useFrame allocations)
const PRESETS = Object.fromEntries(
  Object.entries(RAW_PRESETS).map(([id, p]) => [
    id,
    {
      abyss: new THREE.Color(p.abyss),
      mid: new THREE.Color(p.mid),
      high: new THREE.Color(p.high),
      cloud: new THREE.Color(p.cloud),
      fissureColor: new THREE.Color(p.fissureColor),
      fissureHot: new THREE.Color(p.fissureHot),
      atmoOuter: new THREE.Color(p.atmoOuter),
      atmoInner: new THREE.Color(p.atmoInner),
      twilight: new THREE.Color(p.twilight),
      ringA: new THREE.Color(p.ringA),
      ringB: new THREE.Color(p.ringB),
      dustColor: new THREE.Color(p.dustColor),
      lavaWeight: p.lavaWeight,
      iceWeight: p.iceWeight,
      ringedWeight: p.ringedWeight,
      oceanWeight: p.oceanWeight,
      bumpStrength: p.bumpStrength,
      specStrength: p.specStrength,
      cloudDeckOpacity: p.cloudDeckOpacity,
      ringOpacity: p.ringOpacity,
      horizonRoll: p.horizonRoll,
    },
  ]),
)

const DEFAULT_PROJECT_ID = portfolioData.projects[0]?.id ?? 'gpt-from-scratch'

// Deterministic PRNG for orbital dust motes (no Math.random jitter across HMR)
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Sine-free Dave Hoskins hash & multi-octave domain-warped FBM / ridged noise (WebGL2 deterministic)
const GLSL_NOISE = /* glsl */ `
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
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

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.06 + vec3(7.1, 13.3, 5.7);
      a *= 0.5;
    }
    return v;
  }

  float fbm5(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise3(p);
      p = p * 2.07 + vec3(7.1, 13.3, 5.7);
      a *= 0.5;
    }
    return v;
  }

  float ridgedFbm(vec3 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      float n = noise3(p);
      n = 1.0 - abs(n * 2.0 - 1.0);
      v += a * n * n;
      p = p * 2.15 + vec3(4.3, 9.7, 2.1);
      a *= 0.5;
    }
    return v;
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vTangentView;
  varying vec3 vBitangentView;
  varying vec3 vTangentObj;
  varying vec3 vBitangentObj;
  varying vec3 vViewPos;

  void main() {
    vec3 pNorm = normalize(position);
    vLocalPos = pNorm;

    vec3 upRef = abs(pNorm.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tObj = normalize(cross(upRef, pNorm));
    vec3 bObj = normalize(cross(pNorm, tObj));

    vTangentObj = tObj;
    vBitangentObj = bObj;
    vNormalView = normalize(normalMatrix * normal);
    vTangentView = normalize(normalMatrix * tObj);
    vBitangentView = normalize(normalMatrix * bObj);

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`

const planetFragmentShader = /* glsl */ `
  uniform vec3 uSunDirView;
  uniform float uTime;
  uniform float uGlobalFade;

  uniform vec3 uAbyss;
  uniform vec3 uMid;
  uniform vec3 uHigh;
  uniform vec3 uCloud;
  uniform vec3 uFissureColor;
  uniform vec3 uFissureHot;
  uniform vec3 uTwilight;

  uniform float uLavaWeight;
  uniform float uIceWeight;
  uniform float uRingedWeight;
  uniform float uOceanWeight;
  uniform float uBumpStrength;
  uniform float uSpecStrength;

  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vTangentView;
  varying vec3 vBitangentView;
  varying vec3 vTangentObj;
  varying vec3 vBitangentObj;
  varying vec3 vViewPos;

  ${GLSL_NOISE}

  // Unified relief heightfield evaluated for finite-difference normal perturbation
  float reliefHeight(vec3 dir, float time) {
    vec3 p = dir * 6.0;
    vec3 warpVec = vec3(
      fbm4(p * 0.6 + vec3(0.0, 2.3, 1.1)),
      fbm4(p * 0.6 + vec3(5.2, 1.7, 3.4)),
      fbm4(p * 0.6 + vec3(2.9, 6.1, 0.8))
    );
    vec3 wp = p + (warpVec - 0.5) * 2.2;

    float hBase = fbm4(wp * 1.35);
    float hRidge = ridgedFbm(dir * 8.4 + warpVec * 1.1);

    // Lava: rough jagged basalt plates carved by deep tectonic rifts
    float lavaH = hBase * 0.55 - smoothstep(0.68, 0.92, hRidge) * 0.72;

    // Ice: sharp crystalline plate terraces separated by steep crevasse valleys
    float plateNoise = ridgedFbm(dir * 7.2 + warpVec * 0.95);
    float crevasse = smoothstep(0.66, 0.88, ridgedFbm(dir * 13.5 - warpVec * 0.6));
    float iceH = plateNoise * 0.62 - crevasse * 0.78;

    // Ringed: soft sculpted Jovian cloud-top billows & zonal storm ridges
    float stormShear = sin(dir.y * 26.0 + warpVec.x * 4.4 + time * 0.008) * 0.5 + 0.5;
    float ringedH = stormShear * 0.35 + fbm4(vec3(wp.x * 1.4, wp.y * 3.1, wp.z * 1.4)) * 0.38;

    // Ocean: smooth sea level (0) with subtle continental relief where fbm exceeds shoreline
    float continent = smoothstep(0.51, 0.68, fbm4(dir * 3.8 + warpVec * 0.65));
    float oceanH = continent * (0.28 + 0.42 * hRidge);

    return lavaH * uLavaWeight + iceH * uIceWeight + ringedH * uRingedWeight + oceanH * uOceanWeight;
  }

  void main() {
    if (uGlobalFade <= 0.004) discard;

    vec3 N0 = normalize(vNormalView);
    vec3 T_v = normalize(vTangentView);
    vec3 B_v = normalize(vBitangentView);
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(uSunDirView);
    vec3 dir = normalize(vLocalPos);

    // Domain-warped coordinates for rich multi-scale features
    vec3 p = dir * 6.2;
    vec3 warpA = vec3(
      fbm4(p * 0.58 + vec3(uTime * 0.004, 1.3, 2.7)),
      fbm4(p * 0.58 + vec3(4.1, -uTime * 0.003, 0.9)),
      fbm4(p * 0.58 + vec3(1.8, 3.6, 5.2))
    );
    vec3 warpB = vec3(
      fbm4(p * 1.25 + warpA * 1.6),
      fbm4(p * 1.25 - warpA * 1.4 + vec3(3.3)),
      warpA.z
    );

    // Finite-difference surface-normal perturbation (zero 2x2 quad stair-stepping)
    float eps = 0.0095;
    float h0 = reliefHeight(dir, uTime);
    float hx = reliefHeight(normalize(dir + vTangentObj * eps), uTime);
    float hy = reliefHeight(normalize(dir + vBitangentObj * eps), uTime);
    float gradX = (hx - h0) / eps;
    float gradY = (hy - h0) / eps;
    float bumpAmt = uBumpStrength * 0.068;
    vec3 N = normalize(N0 - bumpAmt * (gradX * T_v + gradY * B_v));

    float ndv = max(dot(N0, V), 0.0);
    float ndlMacro = dot(N0, L);
    float ndl = dot(N, L);
    // Combine macro terminator shadow with crisp micro-normal relief
    float macroShadow = smoothstep(-0.08, 0.24, ndlMacro);
    float diffuse = smoothstep(-0.06, 0.36, ndl) * mix(0.28, 1.0, macroShadow);
    float twilightBand = smoothstep(-0.18, 0.04, ndlMacro) * (1.0 - smoothstep(0.04, 0.30, ndlMacro));

    // Shared fine micro texture
    float micro = noise3(dir * 52.0 + warpA * 2.2);

    // ===== 1. LAVA (gpt-from-scratch): basalt ash relief + branching glowing magma veins =====
    vec3 lavaBase = vec3(0.0);
    vec3 lavaGlow = vec3(0.0);
    if (uLavaWeight > 0.002) {
      float ashNoise = fbm5(p * 1.5 + warpB * 1.1);
      lavaBase = mix(uAbyss, uMid, smoothstep(0.22, 0.78, ashNoise));
      lavaBase = mix(lavaBase, uHigh, smoothstep(0.55, 0.90, h0 * 1.2 + micro * 0.28) * 0.65);

      // Primary tectonic rifts + finer branching secondary veins
      float riftPrimary = ridgedFbm(dir * 7.6 + warpB * 1.45);
      float riftBranch = ridgedFbm(dir * 16.5 - warpA * 1.65 + vec3(2.4));
      float wideVein = smoothstep(0.70, 0.91, riftPrimary);
      float thinVein = smoothstep(0.77, 0.96, riftBranch) * smoothstep(0.38, 0.72, riftPrimary);
      float veinMask = clamp(wideVein + thinVein * 0.85, 0.0, 1.0);

      // Glowing faintly even on the shadowed nightside, flaring brighter along the terminator
      float termFlare = smoothstep(-0.55, 0.06, ndlMacro) * (1.0 - smoothstep(0.34, 0.78, ndlMacro));
      float pulse = 0.88 + 0.12 * sin(uTime * 1.3 + riftPrimary * 9.0 + riftBranch * 4.0);
      float magmaTemp = smoothstep(0.76, 0.97, max(riftPrimary, riftBranch * 0.94));
      vec3 magmaHue = mix(uFissureColor, uFissureHot, magmaTemp);
      // Nightside stays warm ember (#FF7A29 -> #FFD180) without blowing out bloom
      lavaGlow = magmaHue * veinMask * (0.46 + 0.72 * termFlare) * pulse * 0.95;
    }

    // ===== 2. ICE (sentiment-predictor): crystalline ice plates, crevasses & frost glint =====
    vec3 iceBase = vec3(0.0);
    float iceSpecMask = 0.0;
    if (uIceWeight > 0.002) {
      float plates = ridgedFbm(dir * 7.2 + warpA * 1.15);
      float crevasses = smoothstep(0.67, 0.90, ridgedFbm(dir * 14.0 - warpB * 0.65));
      float frostDust = fbm5(dir * 18.0 + warpA * 1.4);
      iceBase = mix(uMid, uHigh, smoothstep(0.24, 0.82, plates * 0.68 + frostDust * 0.32));
      iceBase = mix(iceBase, uAbyss * 0.9, crevasses * 0.86);
      iceBase = mix(iceBase, uCloud, smoothstep(0.66, 0.92, plates) * 0.42);
      // Crystalline sparkle micro-glint along sunlit plates
      float crystalSpark = smoothstep(0.84, 0.98, micro * (0.6 + 0.4 * plates));
      iceSpecMask = (1.0 - crevasses * 0.85) * (0.35 + 0.65 * crystalSpark);
    }

    // ===== 3. RINGED (genesis, cheiron): turbulent Jovian/Saturnian storm bands & eddies =====
    vec3 ringedBase = vec3(0.0);
    if (uRingedWeight > 0.002) {
      // Two gentle swirling anticyclonic eddies in lat/lon band space
      vec2 eddyA = dir.xz - vec2(0.18, 0.56);
      float distA = length(eddyA);
      float swirlA = exp(-distA * distA * 18.0) * 0.55;
      vec2 eddyB = dir.xz - vec2(-0.34, 0.44);
      float distB = length(eddyB);
      float swirlB = exp(-distB * distB * 26.0) * 0.42;

      float lat = dir.y * 34.0 + (warpB.x - 0.5) * 4.4 + sin(dir.x * 10.0 + warpA.z * 3.0) * 0.45 + (swirlA - swirlB) * 3.8;
      float bandA = sin(lat) * 0.5 + 0.5;
      float bandB = sin(lat * 2.25 + warpA.x * 2.8 + 1.1) * 0.5 + 0.5;
      float eddyDetail = fbm5(vec3(dir.x * 9.5 + swirlA * 2.8, dir.y * 22.0 + swirlB * 2.2, dir.z * 9.5));

      float bandMix = clamp(bandA * 0.54 + bandB * 0.22 + eddyDetail * 0.24, 0.0, 1.0);
      ringedBase = mix(uAbyss, uMid, smoothstep(0.18, 0.56, bandMix));
      ringedBase = mix(ringedBase, uHigh, smoothstep(0.48, 0.80, bandMix));
      ringedBase = mix(ringedBase, uCloud, smoothstep(0.72, 0.94, bandMix * 0.72 + eddyDetail * 0.28) * 0.52);
      // Warm bright oval core accents inside eddies
      ringedBase = mix(ringedBase, uFissureHot, clamp((swirlA + swirlB) * 0.62, 0.0, 0.50));
    }

    // ===== 4. OCEAN (backendbase, my-notes): deep water, continents & grazing sun-glint =====
    vec3 oceanBase = vec3(0.0);
    float waterMask = 0.0;
    if (uOceanWeight > 0.002) {
      float landField = fbm5(dir * 3.8 + warpA * 0.72);
      float isLand = smoothstep(0.515, 0.565, landField);
      float shelf = smoothstep(0.45, 0.525, landField) * (1.0 - isLand);
      float landHeight = ridgedFbm(dir * 10.5 + warpB * 0.9);

      vec3 seaCol = mix(uAbyss, uMid, smoothstep(0.20, 0.75, fbm4(dir * 7.0 + warpA * 0.8)));
      seaCol = mix(seaCol, uHigh * 0.95, shelf * 0.55);

      vec3 landCol = mix(uAbyss * 1.15, vec3(0.055, 0.09, 0.11), 0.58 + 0.42 * landHeight);
      landCol = mix(landCol, uHigh * 0.55, smoothstep(0.68, 0.92, landHeight) * 0.32);

      oceanBase = mix(seaCol, landCol, isLand);
      waterMask = 1.0 - isLand;
    }

    vec3 surface =
      lavaBase * uLavaWeight +
      iceBase * uIceWeight +
      ringedBase * uRingedWeight +
      oceanBase * uOceanWeight;

    // Specular lighting: sharp grazing sun-glint across ocean water + crisp frost glint on ice
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float ndh0 = max(dot(N0, H), 0.0);

    float oceanGlint = (pow(ndh, 34.0) * 0.42 + pow(ndh0, 120.0) * 0.78) * waterMask * uOceanWeight;
    float iceGlint = (pow(ndh, 54.0) * 0.62 + pow(ndh, 18.0) * 0.22) * iceSpecMask * uIceWeight;
    float subtleSheen = pow(ndh, 28.0) * (uLavaWeight * 0.12 + uRingedWeight * 0.16);
    float spec = (oceanGlint + iceGlint + subtleSheen) * diffuse * uSpecStrength;

    // Subtle deep shadow floor so bottom rail UI always maintains crisp contrast
    vec3 nightBase = vec3(0.004, 0.006, 0.014);
    vec3 twilight = uTwilight * twilightBand * (0.28 + 0.18 * uRingedWeight);

    // Keep sunlit albedo restrained below bloom blowout threshold
    vec3 col = nightBase
      + surface * (0.042 + diffuse * 1.18)
      + twilight
      + mix(uFissureHot, vec3(0.95, 0.98, 1.0), 0.45) * min(spec, 0.85) * 0.55
      + lavaGlow;

    // Crisp inner aerial-haze crescent hugging the sunlit curved horizon limb
    float innerRim = pow(1.0 - ndv, 4.6);
    float rimLit = smoothstep(-0.22, 0.36, ndlMacro);
    vec3 limbCol = mix(uTwilight * 1.05, uCloud * 0.92, pow(1.0 - ndv, 6.2));
    col += limbCol * innerRim * rimLit * (0.58 - 0.16 * uLavaWeight);

    // Faint ambient cold rim on shadowed right side so planetary curve stays legible
    col += uMid * pow(1.0 - ndv, 6.5) * (1.0 - rimLit) * 0.22;

    gl_FragColor = vec4(col, uGlobalFade);
  }
`

// Concentric translucent drifting cloud/haze deck (r ≈ 12.10, depthWrite = false)
const cloudVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vLocalPos = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const cloudFragmentShader = /* glsl */ `
  uniform vec3 uSunDirView;
  uniform vec3 uCloudColor;
  uniform vec3 uTwilight;
  uniform float uTime;
  uniform float uCloudDeckOpacity;
  uniform float uRingedWeight;
  uniform float uGlobalFade;

  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${GLSL_NOISE}

  void main() {
    float op = uCloudDeckOpacity * uGlobalFade;
    if (op <= 0.004) discard;

    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(uSunDirView);
    vec3 dir = normalize(vLocalPos);

    // Swirled atmospheric weather wisps (sheared slightly latitudinally on ringed gas giants)
    float latStretch = mix(1.0, 2.35, uRingedWeight);
    vec3 p = vec3(dir.x * 5.2, dir.y * 5.2 * latStretch, dir.z * 5.2);
    float drift = uTime * 0.011;
    vec3 q = vec3(
      fbm4(p * 0.72 + vec3(drift, 0.0, 1.4)),
      fbm4(p * 0.72 + vec3(3.1, -drift * 0.6, 2.8)),
      0.0
    );
    float wisps = fbm5(p * 1.45 + q * 2.1 + vec3(drift * 1.3, 0.0, -drift * 0.5));
    float density = smoothstep(0.49, 0.80, wisps);

    float ndl = dot(N, L);
    float ndv = max(dot(N, V), 0.0);
    float lit = smoothstep(-0.10, 0.34, ndl);
    float twilight = smoothstep(-0.22, 0.04, ndl) * (1.0 - smoothstep(0.04, 0.28, ndl));
    // Soft outer silhouette feather so cloud sphere never draws a sharp broken rim line
    float silhouetteFeather = smoothstep(0.0, 0.16, ndv);
    float limb = pow(1.0 - ndv, 2.2) * silhouetteFeather;

    vec3 col = mix(uTwilight * 0.72, uCloudColor * 0.90, lit);
    col += uCloudColor * limb * lit * 0.20;

    float alpha = density * (0.14 + 0.86 * max(lit, twilight * 0.55)) * op * silhouetteFeather * (0.72 + 0.28 * limb);
    alpha = clamp(alpha, 0.0, 0.58);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// BackSide outer Rayleigh Fresnel atmospheric shell with two-stage terminator scatter
// plus faint shimmering polar aurora ribbon on ice worlds (sentiment-predictor).
const atmoVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vLocalPos;
  varying vec3 vViewPos;

  void main() {
    vLocalPos = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const atmoFragmentShader = /* glsl */ `
  uniform vec3 uSunDirView;
  uniform vec3 uAtmoOuter;
  uniform vec3 uAtmoInner;
  uniform vec3 uTwilight;
  uniform float uTime;
  uniform float uIceWeight;
  uniform float uGlobalFade;

  varying vec3 vNormalView;
  varying vec3 vLocalPos;
  varying vec3 vViewPos;

  ${GLSL_NOISE}

  void main() {
    if (uGlobalFade <= 0.004) discard;

    vec3 nOut = normalize(vNormalView);
    vec3 N = -nOut;
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(uSunDirView);

    // Concentrate peak glow in the crisp ~12.0 -> 12.30 band and feather smoothly to zero at 12.60
    float ndv = max(dot(N, V), 0.0);
    float outerFade = pow(clamp(ndv * 2.55, 0.0, 1.0), 4.0);

    float ndl = dot(nOut, L);
    float sunMask = smoothstep(-0.22, 0.38, ndl);
    // Two-stage terminator scattering gradient: warm/moody twilight band right at shadow boundary
    float twilightBand = smoothstep(-0.30, 0.02, ndl) * (1.0 - smoothstep(0.02, 0.28, ndl));

    vec3 dayCol = mix(uAtmoOuter, uAtmoInner, pow(outerFade, 1.8));
    vec3 col = mix(dayCol, uTwilight * 1.15, twilightBand * 0.65);

    // Shimmering polar aurora ribbon strictly along the upper atmospheric limb on ice worlds
    float auroraAlpha = 0.0;
    if (uIceWeight > 0.01) {
      float upperLimb = smoothstep(0.58, 0.86, vLocalPos.y);
      float wave = sin(vLocalPos.x * 14.0 + uTime * 0.55) * 0.05 +
                   sin(vLocalPos.x * 26.0 - uTime * 0.32) * 0.025;
      float ribbon = fbm4(vec3(vLocalPos.x * 7.5 + uTime * 0.08, vLocalPos.y * 5.0, uTime * 0.04));
      float curtain = smoothstep(0.32, 0.74, ribbon) *
                      smoothstep(0.08, 0.42, ndv + wave) *
                      (1.0 - smoothstep(0.46, 0.86, ndv + wave));
      auroraAlpha = curtain * upperLimb * uIceWeight * (0.48 + 0.52 * smoothstep(-0.4, 0.3, ndl)) * 0.78;
      vec3 auroraCol = mix(vec3(0.20, 0.88, 0.74), vec3(0.46, 0.64, 0.98), smoothstep(-0.32, 0.42, vLocalPos.x + wave * 4.0));
      col += auroraCol * auroraAlpha * 1.15;
    }

    float baseAlpha = outerFade * (0.10 + 0.90 * max(sunMask, twilightBand * 0.55)) * 0.66;
    float alpha = clamp(baseAlpha + auroraAlpha * 0.55, 0.0, 0.74) * uGlobalFade;
    if (alpha <= 0.004) discard;
    // Keep peak brightness below bloom clipping so limb stays razor-sharp
    gl_FragColor = vec4(col * 0.88, alpha);
  }
`

// Sweeping diagonal planetary ring shader: high-frequency Cassini/Encke/Maxwell divisions,
// icy forward-scattering lit edge, and crisp analytical curved planet shadow.
const ringVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = position;
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const ringFragmentShader = /* glsl */ `
  uniform vec3 uPlanetCenterWorld;
  uniform vec3 uSunDirWorld;
  uniform vec3 uRingA;
  uniform vec3 uRingB;
  uniform float uRingOpacity;
  uniform float uGlobalFade;
  uniform float uInnerR;
  uniform float uOuterR;
  uniform float uPlanetR;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  ${GLSL_NOISE}

  void main() {
    float op = uRingOpacity * uGlobalFade;
    if (op <= 0.004) discard;

    float r = length(vLocalPos.xy);
    float rNorm = clamp((r - uInnerR) / max(uOuterR - uInnerR, 0.001), 0.0, 1.0);

    // Smooth inner C-ring taper & delicate outer edge feather
    float innerEdge = smoothstep(0.0, 0.11, rNorm);
    float outerEdge = smoothstep(1.0, 0.89, rNorm);
    float edgeFade = innerEdge * outerEdge;

    // Multi-frequency concentric Cassini-style ringlets + fine icy particle grain
    float bandsA = sin(rNorm * 82.0) * 0.5 + 0.5;
    float bandsB = sin(rNorm * 225.0 + 1.4) * 0.5 + 0.5;
    float bandsC = sin(rNorm * 410.0 + 3.1) * 0.5 + 0.5;
    float ringGrain = hash11(floor(rNorm * 340.0));
    float broad = (0.34 + 0.66 * smoothstep(0.10, 0.28, rNorm)) * (1.0 - 0.34 * smoothstep(0.68, 0.96, rNorm));
    float density = broad * (0.28 + 0.30 * bandsA + 0.22 * bandsB + 0.12 * bandsC + 0.08 * ringGrain);

    // Crisp concentric divisions: inner Maxwell gap, major Cassini division, Encke & Keeler gaps
    float maxwell = 0.22 + 0.78 * smoothstep(0.004, 0.015, abs(rNorm - 0.24));
    float cassini = smoothstep(0.014, 0.042, abs(rNorm - 0.56));
    float encke = 0.18 + 0.82 * smoothstep(0.004, 0.016, abs(rNorm - 0.81));
    float keeler = 0.35 + 0.65 * smoothstep(0.002, 0.009, abs(rNorm - 0.925));
    density *= maxwell * cassini * encke * keeler;

    // Analytical curved planet-shadow cut across the rear/right arc
    vec3 toFrag = vWorldPos - uPlanetCenterWorld;
    float alongSun = dot(toFrag, uSunDirWorld);
    float shadow = 1.0;
    if (alongSun < 0.0) {
      vec3 perp = toFrag - alongSun * uSunDirWorld;
      float dPerp = length(perp);
      shadow = smoothstep(uPlanetR * 0.955, uPlanetR * 1.022, dPerp);
    }

    // Subtle ice-crystal forward scattering along the sunlit grazing edge
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float forwardScatter = pow(max(dot(-viewDir, uSunDirWorld), 0.0), 3.0);
    float litRim = smoothstep(0.72, 0.95, rNorm) * 0.35 + (1.0 - smoothstep(0.02, 0.18, abs(rNorm - 0.58))) * 0.25;

    vec3 col = mix(uRingA, uRingB, bandsA * 0.44 + bandsB * 0.34 + ringGrain * 0.22);
    col += mix(uRingB, vec3(0.95, 0.97, 1.0), 0.5) * (forwardScatter * 0.18 + litRim * 0.12) * shadow;
    col *= (0.065 + 0.98 * shadow);

    float alpha = clamp(density * edgeFade * op * 0.62, 0.0, 0.66);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// Sparse sunlit orbital dust motes drifting right above the curved horizon limb for scale
const dustVertexShader = /* glsl */ `
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;

  uniform float uTime;
  uniform float uGlobalFade;

  varying float vTwinkle;
  varying float vAlpha;

  void main() {
    float driftAngle = uTime * aSpeed * 0.018;
    float c = cos(driftAngle);
    float s = sin(driftAngle);
    vec3 pos = vec3(
      position.x * c - position.z * s,
      position.y + sin(uTime * (0.28 + aSpeed * 0.12) + aPhase) * 0.055,
      position.x * s + position.z * c
    );

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float twinkle = 0.55 + 0.45 * sin(uTime * (1.2 + aSpeed * 0.7) + aPhase * 6.28318);
    vTwinkle = twinkle;
    vAlpha = uGlobalFade * smoothstep(0.0, 1.0, (pos.y - 10.2) * 0.65);

    float distScale = 24.0 / max(-mvPos.z, 4.0);
    gl_PointSize = clamp(aSize * distScale * (0.85 + 0.35 * twinkle), 1.4, 4.6);
  }
`

const dustFragmentShader = /* glsl */ `
  uniform vec3 uDustColor;

  varying float vTwinkle;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    float soft = smoothstep(0.5, 0.03, d);
    float alpha = soft * (0.44 + 0.46 * vTwinkle) * vAlpha;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(uDustColor * 0.96, alpha);
  }
`

const WORLD_CENTER_TMP = new THREE.Vector3()
const WORLD_SUN_TMP = new THREE.Vector3()

export default function ProjectsHorizon3D({ activeProjectId: propProjectId }) {
  const storeProjectId = usePortfolioStore((state) => state.activeProjectId)
  const activeProjectId = propProjectId ?? storeProjectId ?? DEFAULT_PROJECT_ID

  const rootRef = useRef(null)
  const rigRef = useRef(null)
  const planetRef = useRef(null)
  const cloudRef = useRef(null)
  const planetMatRef = useRef(null)
  const cloudMatRef = useRef(null)
  const atmoMatRef = useRef(null)
  const ringMeshRef = useRef(null)
  const ringMatRef = useRef(null)
  const dustMatRef = useRef(null)
  const parallaxRef = useRef({ x: 0, y: 0, roll: -0.04 })
  const fadeRef = useRef(0)

  const projectsStop = STOP_BY_ID.projects

  const baseQuat = useMemo(() => {
    LOOK_MAT.lookAt(projectsStop.cameraPos, projectsStop.sectionPos, UP_VEC)
    return new THREE.Quaternion().setFromRotationMatrix(LOOK_MAT)
  }, [projectsStop])

  // Deterministic BufferGeometry for ~64 sunlit orbital dust motes hugging the upper horizon limb
  const dustGeo = useMemo(() => {
    const rng = mulberry32(421503)
    const positions = new Float32Array(DUST_COUNT * 3)
    const phases = new Float32Array(DUST_COUNT)
    const speeds = new Float32Array(DUST_COUNT)
    const sizes = new Float32Array(DUST_COUNT)

    for (let i = 0; i < DUST_COUNT; i++) {
      // Spread across the sunlit upper-left to upper-right visible arc above r=12.0
      const theta = (rng() - 0.5) * 1.18 // ~±34° around zenith
      const phi = (rng() - 0.5) * 0.52 // shallow depth band near horizon plane
      const r = 12.18 + rng() * 1.25
      const y = r * Math.cos(theta) * Math.cos(phi)
      const x = r * Math.sin(theta)
      const z = r * Math.cos(theta) * Math.sin(phi) + 0.4

      positions[i * 3] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z
      phases[i] = rng()
      speeds[i] = 0.55 + rng() * 1.15
      sizes[i] = 0.85 + rng() * 1.35
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.computeBoundingSphere()
    return geo
  }, [])

  // Seed initial uniforms from default project preset
  const uniforms = useMemo(() => {
    const p0 = PRESETS[DEFAULT_PROJECT_ID]
    return {
      planet: {
        uSunDirView: { value: SUN_DIR.clone() },
        uTime: { value: 0 },
        uGlobalFade: { value: 0 },
        uAbyss: { value: p0.abyss.clone() },
        uMid: { value: p0.mid.clone() },
        uHigh: { value: p0.high.clone() },
        uCloud: { value: p0.cloud.clone() },
        uFissureColor: { value: p0.fissureColor.clone() },
        uFissureHot: { value: p0.fissureHot.clone() },
        uTwilight: { value: p0.twilight.clone() },
        uLavaWeight: { value: p0.lavaWeight },
        uIceWeight: { value: p0.iceWeight },
        uRingedWeight: { value: p0.ringedWeight },
        uOceanWeight: { value: p0.oceanWeight },
        uBumpStrength: { value: p0.bumpStrength },
        uSpecStrength: { value: p0.specStrength },
      },
      cloud: {
        uSunDirView: { value: SUN_DIR.clone() },
        uCloudColor: { value: p0.cloud.clone() },
        uTwilight: { value: p0.twilight.clone() },
        uTime: { value: 0 },
        uCloudDeckOpacity: { value: p0.cloudDeckOpacity },
        uRingedWeight: { value: p0.ringedWeight },
        uGlobalFade: { value: 0 },
      },
      atmo: {
        uSunDirView: { value: SUN_DIR.clone() },
        uAtmoOuter: { value: p0.atmoOuter.clone() },
        uAtmoInner: { value: p0.atmoInner.clone() },
        uTwilight: { value: p0.twilight.clone() },
        uTime: { value: 0 },
        uIceWeight: { value: p0.iceWeight },
        uGlobalFade: { value: 0 },
      },
      ring: {
        uPlanetCenterWorld: { value: new THREE.Vector3() },
        uSunDirWorld: { value: SUN_DIR.clone() },
        uRingA: { value: p0.ringA.clone() },
        uRingB: { value: p0.ringB.clone() },
        uRingOpacity: { value: p0.ringOpacity },
        uGlobalFade: { value: 0 },
        uInnerR: { value: RING_INNER },
        uOuterR: { value: RING_OUTER },
        uPlanetR: { value: PLANET_RADIUS },
      },
      dust: {
        uTime: { value: 0 },
        uGlobalFade: { value: 0 },
        uDustColor: { value: p0.dustColor.clone() },
      },
    }
  }, [])

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined
    const onSwitch = (e) => {
      if (e.detail) usePortfolioStore.getState().setActiveProjectId(e.detail)
    }
    window.addEventListener('projects:set-active', onSwitch)
    return () => window.removeEventListener('projects:set-active', onSwitch)
  }, [])

  useEffect(() => {
    const pMat = planetMatRef.current
    const cMat = cloudMatRef.current
    const aMat = atmoMatRef.current
    const rMat = ringMatRef.current
    const dMat = dustMatRef.current
    return () => {
      pMat?.dispose()
      cMat?.dispose()
      aMat?.dispose()
      rMat?.dispose()
      dMat?.dispose()
      dustGeo.dispose()
    }
  }, [dustGeo])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const act = usePortfolioStore.getState().act
    const dist = Math.abs(scrollProgressRef.current - 0.4)
    const show = act === 5 && dist <= 0.14

    if (rootRef.current) {
      rootRef.current.visible = show
    }
    if (!show) {
      fadeRef.current = 0
      return
    }

    const targetFade = dist <= 0.06 ? 1 : Math.max(0, 1 - (dist - 0.06) / 0.075)
    fadeRef.current = THREE.MathUtils.damp(fadeRef.current, targetFade, 6.5, dt)
    const gFade = fadeRef.current
    const elapsed = state.clock.elapsedTime

    const target = PRESETS[activeProjectId] ?? PRESETS[DEFAULT_PROJECT_ID]
    // Exponential smoothing (~98.7% settled in ~0.75s, refresh-rate independent)
    const lerpT = 1 - Math.exp(-5.8 * dt)

    // Subtle mouse-driven 3D parallax + per-project horizon roll shift (±0.08 rad)
    parallaxRef.current.x = THREE.MathUtils.damp(parallaxRef.current.x, state.pointer.x * 0.35, 3.0, dt)
    parallaxRef.current.y = THREE.MathUtils.damp(parallaxRef.current.y, state.pointer.y * 0.18, 3.0, dt)
    parallaxRef.current.roll = THREE.MathUtils.damp(parallaxRef.current.roll, target.horizonRoll, 4.2, dt)

    if (rigRef.current) {
      rigRef.current.position.set(parallaxRef.current.x, -14.25 + parallaxRef.current.y, 6.95)
      rigRef.current.rotation.z = parallaxRef.current.roll
    }

    // Slow majestic axial rotation; cloud deck drifts slightly faster for genuine parallax
    if (planetRef.current) {
      planetRef.current.rotation.y += 0.018 * dt
    }
    if (cloudRef.current) {
      cloudRef.current.rotation.y += 0.029 * dt
    }

    // Smoothly morph all planetary surface uniforms
    const pMat = planetMatRef.current
    if (pMat) {
      const u = pMat.uniforms
      u.uTime.value = elapsed
      u.uGlobalFade.value = gFade
      u.uAbyss.value.lerp(target.abyss, lerpT)
      u.uMid.value.lerp(target.mid, lerpT)
      u.uHigh.value.lerp(target.high, lerpT)
      u.uCloud.value.lerp(target.cloud, lerpT)
      u.uFissureColor.value.lerp(target.fissureColor, lerpT)
      u.uFissureHot.value.lerp(target.fissureHot, lerpT)
      u.uTwilight.value.lerp(target.twilight, lerpT)
      u.uLavaWeight.value = THREE.MathUtils.lerp(u.uLavaWeight.value, target.lavaWeight, lerpT)
      u.uIceWeight.value = THREE.MathUtils.lerp(u.uIceWeight.value, target.iceWeight, lerpT)
      u.uRingedWeight.value = THREE.MathUtils.lerp(u.uRingedWeight.value, target.ringedWeight, lerpT)
      u.uOceanWeight.value = THREE.MathUtils.lerp(u.uOceanWeight.value, target.oceanWeight, lerpT)
      u.uBumpStrength.value = THREE.MathUtils.lerp(u.uBumpStrength.value, target.bumpStrength, lerpT)
      u.uSpecStrength.value = THREE.MathUtils.lerp(u.uSpecStrength.value, target.specStrength, lerpT)
    }

    // Smoothly morph translucent cloud/haze deck (visibility culled at ~0 opacity on lava)
    const cMat = cloudMatRef.current
    if (cMat && cloudRef.current) {
      const u = cMat.uniforms
      u.uTime.value = elapsed
      u.uGlobalFade.value = gFade
      u.uCloudDeckOpacity.value = THREE.MathUtils.lerp(u.uCloudDeckOpacity.value, target.cloudDeckOpacity, lerpT)
      u.uRingedWeight.value = THREE.MathUtils.lerp(u.uRingedWeight.value, target.ringedWeight, lerpT)
      const cVis = u.uCloudDeckOpacity.value * gFade > 0.005
      cloudRef.current.visible = cVis
      if (cVis) {
        u.uCloudColor.value.lerp(target.cloud, lerpT)
        u.uTwilight.value.lerp(target.twilight, lerpT)
      }
    }

    // Smoothly morph BackSide Rayleigh atmosphere + polar aurora uniforms
    const aMat = atmoMatRef.current
    if (aMat) {
      const u = aMat.uniforms
      u.uTime.value = elapsed
      u.uGlobalFade.value = gFade
      u.uAtmoOuter.value.lerp(target.atmoOuter, lerpT)
      u.uAtmoInner.value.lerp(target.atmoInner, lerpT)
      u.uTwilight.value.lerp(target.twilight, lerpT)
      u.uIceWeight.value = THREE.MathUtils.lerp(u.uIceWeight.value, target.iceWeight, lerpT)
    }

    // Smoothly morph sweeping diagonal rings (visibility culled when opacity ~ 0)
    const rMat = ringMatRef.current
    if (rMat && ringMeshRef.current && rigRef.current) {
      const u = rMat.uniforms
      u.uRingOpacity.value = THREE.MathUtils.lerp(u.uRingOpacity.value, target.ringOpacity, lerpT)
      u.uGlobalFade.value = gFade
      const vis = u.uRingOpacity.value * gFade > 0.006
      ringMeshRef.current.visible = vis
      if (vis) {
        u.uRingA.value.lerp(target.ringA, lerpT)
        u.uRingB.value.lerp(target.ringB, lerpT)
        rigRef.current.getWorldPosition(WORLD_CENTER_TMP)
        u.uPlanetCenterWorld.value.copy(WORLD_CENTER_TMP)
        WORLD_SUN_TMP.set(-0.78, -0.34, 0.52).normalize().applyQuaternion(baseQuat).normalize()
        u.uSunDirWorld.value.copy(WORLD_SUN_TMP)
      }
    }

    // Update orbital dust motes
    const dMat = dustMatRef.current
    if (dMat) {
      dMat.uniforms.uTime.value = elapsed
      dMat.uniforms.uGlobalFade.value = gFade
      dMat.uniforms.uDustColor.value.lerp(target.dustColor, lerpT)
    }
  })

  return (
    <group
      ref={rootRef}
      name="projects-horizon-3d"
      position={projectsStop.sectionPos}
      quaternion={baseQuat}
      visible={false}
    >
      <group ref={rigRef} position={[0, -14.25, 6.95]}>
        {/* Colossal planet surface with bump-mapped per-project morphing shader */}
        <mesh ref={planetRef} rotation={[0.18, 0.4, 0.12]} renderOrder={0}>
          <sphereGeometry args={[PLANET_RADIUS, 96, 96]} />
          <shaderMaterial
            ref={planetMatRef}
            vertexShader={planetVertexShader}
            fragmentShader={planetFragmentShader}
            uniforms={uniforms.planet}
            transparent
            depthWrite
          />
        </mesh>

        {/* Translucent drifting cloud/haze deck rotating slightly faster for parallax */}
        <mesh ref={cloudRef} rotation={[0.18, 0.65, 0.12]} renderOrder={1} visible={false}>
          <sphereGeometry args={[CLOUD_RADIUS, 80, 80]} />
          <shaderMaterial
            ref={cloudMatRef}
            vertexShader={cloudVertexShader}
            fragmentShader={cloudFragmentShader}
            uniforms={uniforms.cloud}
            transparent
            depthWrite={false}
          />
        </mesh>

        {/* BackSide dual-tone Rayleigh atmosphere shell with polar aurora ribbon on ice worlds */}
        <mesh renderOrder={-1}>
          <sphereGeometry args={[ATMO_RADIUS, 96, 96]} />
          <shaderMaterial
            ref={atmoMatRef}
            vertexShader={atmoVertexShader}
            fragmentShader={atmoFragmentShader}
            uniforms={uniforms.atmo}
            side={THREE.BackSide}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>

        {/* Sweeping diagonal planetary ring arch with Cassini/Encke/Maxwell gaps & curved shadow */}
        <mesh
          ref={ringMeshRef}
          rotation={[-0.78, 0.16, 0.30]}
          visible={false}
          renderOrder={2}
        >
          <ringGeometry args={[RING_INNER, RING_OUTER, 160, 4]} />
          <shaderMaterial
            ref={ringMatRef}
            vertexShader={ringVertexShader}
            fragmentShader={ringFragmentShader}
            uniforms={uniforms.ring}
            side={THREE.DoubleSide}
            transparent
            depthWrite={false}
          />
        </mesh>

        {/* Sparse sunlit orbital dust motes drifting right above the curved horizon limb */}
        <points geometry={dustGeo} renderOrder={3} frustumCulled={false}>
          <shaderMaterial
            ref={dustMatRef}
            vertexShader={dustVertexShader}
            fragmentShader={dustFragmentShader}
            uniforms={uniforms.dust}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      </group>
    </group>
  )
}
