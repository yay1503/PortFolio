import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  educationFocusTargetRef,
  educationMissionRef,
  educationScreenAnchorsRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { STOP_BY_ID } from '../../config/flightStops'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const ANCHOR_SCRATCH = new THREE.Vector3()
const STAGE_ANCHOR_COORDS = [
  ['nebula', -5.15, -1.18, 0],
  ['protostar', -0.4, -1.42, 0],
  ['star', 4.65, -1.68, 0],
  ['launchTag', -5.22, 1.32, 0],
  ['hereTag', 4.65, 2.72, 0],
]
const INTRO_DURATION = 3.8
const STAGE_IDS = ['school', 'junior-college', 'iit-jodhpur']
const CGPA_RING_RADIUS = 1.48
const TARGET_CGPA_PROGRESS = Math.max(
  0,
  Math.min(
    1,
    (portfolioData.education[2]?.cgpa ?? 8.85) /
    (portfolioData.education[2]?.cgpaScale ?? 10),
  ),
)
const SATELLITE_STYLES = [
  { radius: 1.62, speed: 0.72, tilt: [0.38, 0.22, 0.26], phase: 0.35, color: new THREE.Color(1.55, 1.32, 0.72) },
  { radius: 1.88, speed: -0.52, tilt: [-0.52, 0.14, -0.34], phase: 2.45, color: new THREE.Color(0.58, 1.42, 1.88) },
  { radius: 2.14, speed: 0.39, tilt: [0.22, -0.32, 0.58], phase: 4.35, color: new THREE.Color(1.75, 0.96, 0.42) },
]

// Non-sine deterministic Dave Hoskins hashes & 2D/3D fBm for clean WebGL2 noise
const GLSL_NOISE_LIB = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i + vec2(0.0, 0.0));
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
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

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.03 + vec2(13.7, 7.9);
      a *= 0.5;
    }
    return v;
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
`

const planeVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const worldSphereVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vLocalPos = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

// 1. Faint horizontal backdrop gas wash fading smoothly to #03050c at all edges (NO bloom)
const backdropWashFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = vUv * 2.0 - 1.0;
    float edgeMask = smoothstep(1.0, 0.25, abs(p.x)) * smoothstep(1.0, 0.15, abs(p.y));
    float band = exp(-pow(p.y * 2.15, 2.0)) * smoothstep(1.05, 0.18, abs(p.x));

    vec2 flowUv = vec2(p.x * 2.6 - uTime * 0.014, p.y * 1.9);
    float n1 = fbm2(flowUv);
    float n2 = fbm2(flowUv * 1.9 + vec2(n1 * 1.35, uTime * 0.01));
    float gas = band * edgeMask * smoothstep(0.24, 0.85, n1 * 0.55 + n2 * 0.45);

    vec3 slateWash = vec3(0.08, 0.11, 0.19);
    vec3 tealViolet = mix(vec3(0.06, 0.25, 0.28), vec3(0.16, 0.09, 0.30), n1);
    vec3 amberWash = vec3(0.24, 0.14, 0.04);

    vec3 col = mix(slateWash, tealViolet, smoothstep(0.18, 0.55, vUv.x));
    col = mix(col, amberWash, smoothstep(0.55, 0.88, vUv.x));
    col = min(col, vec3(0.28));

    float alpha = clamp(gas * 0.42 * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Background stars + foreground drifting dust specks (strictly < 0.9 luminance)
const dustStarPointsVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute float aSize;
  attribute float aSeed;
  attribute float aKind; // 0 = distant static star, 1 = foreground drifting speck
  attribute vec3 aColor;

  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec3 pos = position;
    if (aKind > 0.5) {
      float drift = uTime * (0.045 + aSeed * 0.04);
      pos.x = mod(pos.x + drift + 9.5, 19.0) - 9.5;
      pos.y += sin(uTime * (0.28 + aSeed * 0.22) + aSeed * 18.0) * 0.18;
      pos.z += cos(uTime * 0.22 + aSeed * 12.0) * 0.12;
      vAlpha = 0.22 + 0.18 * sin(uTime * 0.9 + aSeed * 25.0);
    } else {
      vAlpha = 0.38 + 0.26 * sin(uTime * (1.2 + aSeed * 1.4) + aSeed * 40.0);
    }

    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float distAtten = 22.0 / max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * distAtten * uPixelRatio, 1.2, 14.0);
  }
`

const dustStarPointsFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d >= 1.0) discard;

    float core = exp(-d * d * 5.2);
    vec3 safeCol = min(vColor, vec3(0.84));
    float alpha = clamp(core * vAlpha * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(safeCol, alpha);
  }
`

// Left-to-right connecting gas stream shifting #64748b -> #2dd4bf / #7c3aed -> #f59e0b
const gasStreamFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uStreamDraw;
  uniform float uRipplePos;
  uniform float uRippleStrength;

  varying vec2 vUv;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004 || uStreamDraw <= 0.002) discard;

    float t = clamp(vUv.x, 0.0, 1.0);
    float drawn = 1.0 - smoothstep(uStreamDraw - 0.06, uStreamDraw + 0.015, t);
    if (drawn <= 0.004) discard;
    float tipGlow = exp(-pow((uStreamDraw - t) * 24.0, 2.0)) * step(uStreamDraw, 0.992);

    float endFade = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.86, 1.0, t));
    float radial = pow(max(0.0, sin(vUv.y * 3.14159265)), 2.4);

    vec2 flowUv = vec2(t * 7.5 - uTime * 0.22, vUv.y * 2.8 + uTime * 0.06);
    float n1 = fbm2(flowUv);
    float n2 = fbm2(flowUv * 2.1 + vec2(n1 * 1.4, -uTime * 0.09));
    float filament = smoothstep(0.22, 0.88, n1 * 0.6 + n2 * 0.4);

    vec3 slateBlue = vec3(0.392, 0.455, 0.545); // #64748b
    vec3 teal = vec3(0.176, 0.831, 0.749);      // #2dd4bf
    vec3 violet = vec3(0.486, 0.227, 0.929);    // #7c3aed
    vec3 gold = vec3(0.961, 0.620, 0.043);      // #f59e0b

    vec3 midCol = mix(teal, violet, 0.44 + 0.22 * sin(t * 11.0 - uTime * 0.45));
    vec3 col = mix(slateBlue, midCol, smoothstep(0.16, 0.48, t));
    col = mix(col, gold, smoothstep(0.56, 0.86, t));

    // Bright light ripple travelling from Protostar (0.48) toward Blazing Star (0.82) on hover
    float rippleEnv = exp(-pow((t - uRipplePos) * 18.0, 2.0)) * smoothstep(0.45, 0.53, t) * (1.0 - smoothstep(0.79, 0.86, t));
    float rippleWave = rippleEnv * uRippleStrength;

    // Keep left third strictly non-blooming near Dark Nebula; gentle shimmer near center/right
    float boost = mix(0.52, 0.98, smoothstep(0.28, 0.88, t));
    col *= boost * (0.45 + 0.75 * filament + tipGlow * 0.85);
    col += mix(teal, vec3(1.95, 1.55, 0.68), smoothstep(0.55, 0.82, t)) * rippleWave * 1.45;
    if (t < 0.36) {
      col = min(col, vec3(0.68));
    }

    float alpha = clamp(drawn * endFade * radial * (0.14 + 0.56 * filament + rippleWave * 0.65 + tipGlow * 0.35) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// 2. Dark Nebula layered fBm dust cloud (ALL luminance strictly < 0.85, NO Bloom)
const darkNebulaLayerFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uLayerSeed;

  varying vec2 vUv;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = vUv * 2.0 - 1.0;

    // Domain-warped organic cloud billowing (parting/thinning softly on hover)
    vec2 drift = vec2(uTime * 0.018, -uTime * 0.014);
    float warpA = fbm2(p * 2.3 + vec2(uLayerSeed * 4.3, 1.7) + drift);
    float warpB = fbm2(p * 3.8 + vec2(warpA * 1.4, uLayerSeed * 2.1) - drift * 0.7);
    vec2 q = p + vec2(warpA - 0.5, warpB - 0.5) * (0.46 + uHover * 0.14);

    // Asymmetric natural Bok-globule / molecular pillar lobes
    float dMain = length((q - vec2(0.0, 0.02)) * vec2(1.42, 0.98));
    float dHead = length((q - vec2(0.08, 0.44)) * vec2(1.75, 1.55));
    float dBase = length((q - vec2(-0.10, -0.38)) * vec2(1.22, 1.45));
    float cloudDist = min(dMain, min(dHead, dBase));

    float billow = fbm2(q * 3.4 + vec2(uLayerSeed * 5.2, -uLayerSeed * 3.1) + drift * 0.5);
    float radialFade = smoothstep(0.95, 0.22, length(p));
    float density = smoothstep(0.86, 0.18, cloudDist + (0.5 - billow) * 0.48 + uHover * 0.12) * radialFade;
    if (density <= 0.008) discard;

    // Faint sliver-blue rim light ONLY along tenuous outer right-facing crests
    float rightFacing = smoothstep(0.05, 0.85, p.x * 0.85 + p.y * 0.35);
    float crest = smoothstep(0.18, 0.42, density) * (1.0 - smoothstep(0.42, 0.72, density));
    float brokenRim = crest * rightFacing * smoothstep(0.38, 0.85, warpB);

    vec3 charcoal = vec3(0.022, 0.028, 0.055);
    vec3 deepSlate = vec3(0.088, 0.128, 0.215);
    vec3 faintSilverBlue = vec3(0.36, 0.48, 0.66);

    // Cloud interior texture driven by fBm wisps; outer dust layers thin smoothly on hover
    vec3 col = mix(charcoal, deepSlate, smoothstep(0.28, 0.78, billow) * (0.78 + uHover * 0.14));
    col += faintSilverBlue * brokenRim * (0.34 + uHover * 0.30);

    // Strictly cap every channel < 0.85 so Bloom never triggers on the Dark Nebula
    col = min(col, vec3(0.82));

    float thinFactor = 1.0 - uHover * 0.40;
    float alpha = clamp(pow(density, 1.15) * 0.82 * thinFactor * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

// Dim pinpoint star seeds nestled inside the Dark Nebula (luminance < 0.85)
const darkSeedsVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uHover;
  uniform float uPixelRatio;

  attribute float aSize;
  attribute float aSeed;

  varying float vTwinkle;

  void main() {
    vec3 pos = position;
    pos.x += sin(uTime * 0.35 + aSeed * 14.0) * 0.025;
    pos.y += cos(uTime * 0.28 + aSeed * 19.0) * 0.03;

    vTwinkle = 0.62 + 0.38 * sin(uTime * (1.4 + aSeed * 1.1) + aSeed * 31.0);
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float distAtten = 20.0 / max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * (1.0 + uHover * 0.55) * distAtten * uPixelRatio, 1.5, 13.0);
  }
`

const darkSeedsFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;

  varying float vTwinkle;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d >= 1.0) discard;

    float spark = exp(-d * d * (9.5 - uHover * 2.8));
    vec3 seedCol = vec3(0.54, 0.66, 0.82) * (0.72 + 0.22 * vTwinkle + uHover * 0.38);
    seedCol = min(seedCol, vec3(0.84));

    float alpha = clamp(spark * (0.68 + 0.32 * vTwinkle + uHover * 0.24) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(seedCol, alpha);
  }
`

// 3. Protostar glowing orange-amber core (#f59e0b, HDR > 1.3)
const protostarCoreFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uHeartbeat;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);

    vec3 swirlPos = normalize(vLocalPos) * 4.4 + vec3(uTime * 0.35, -uTime * 0.28, uTime * 0.22);
    float boil = fbm4(swirlPos);

    vec3 amber = vec3(0.961, 0.620, 0.043);      // #f59e0b
    vec3 deepOrange = vec3(1.0, 0.369, 0.102);   // #ff5e1a
    vec3 hotCream = vec3(1.0, 0.92, 0.72);

    vec3 surface = mix(deepOrange, amber, smoothstep(0.28, 0.68, boil));
    surface = mix(surface, hotCream, pow(ndotv, 1.65) * 0.55);

    // HDR > 1.3 so bloom lifts the protostar core inside its swirling cocoon
    float hdrGain = 1.48 + 0.38 * uHeartbeat + uHover * 0.32;
    gl_FragColor = vec4(surface * hdrGain, clamp(uOpacity, 0.0, 1.0));
  }
`

// Protostar swirling translucent teal-and-violet gas cocoon
const protostarCocoonFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uHeartbeat;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    // Subtle helical swirl around the polar axis
    float angle = uTime * 0.32 + p.y * 2.4;
    float cs = cos(angle);
    float sn = sin(angle);
    vec3 swirled = vec3(p.x * cs - p.z * sn, p.y, p.x * sn + p.z * cs);

    float wisp1 = fbm4(swirled * 3.1 + vec3(uTime * 0.14, 0.0, -uTime * 0.11));
    float wisp2 = fbm4(swirled * 5.6 - vec3(wisp1 * 1.1, uTime * 0.18, 0.0));
    float density = smoothstep(0.30, 0.82, wisp1 * 0.6 + wisp2 * 0.4);

    float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float shellFresnel = pow(1.0 - ndotv, 1.35) * 0.72 + 0.28;
    float edgeSoftness = smoothstep(0.02, 0.28, ndotv);

    vec3 teal = vec3(0.176, 0.831, 0.749);   // #2dd4bf
    vec3 violet = vec3(0.486, 0.227, 0.929); // #7c3aed
    vec3 warmCoreBounce = vec3(0.961, 0.620, 0.043);

    vec3 cocoonCol = mix(violet, teal, smoothstep(0.28, 0.74, wisp1));
    cocoonCol = mix(cocoonCol, warmCoreBounce, smoothstep(0.72, 0.95, ndotv) * 0.34);

    float pulseBoost = 0.84 + 0.22 * uHeartbeat + uHover * 0.28;
    float alpha = clamp(density * shellFresnel * edgeSoftness * 0.78 * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(cocoonCol * pulseBoost, alpha);
  }
`

// Thin tilted spinning accretion disc around the Protostar
const accretionDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec2 vUv;
  varying vec3 vLocalPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    float r = length(vLocalPos.xy);
    float normR = clamp((r - 0.56) / (1.46 - 0.56), 0.0, 1.0);
    float edgeFade = smoothstep(0.0, 0.12, normR) * (1.0 - smoothstep(0.70, 1.0, normR));

    float theta = atan(vLocalPos.y, vLocalPos.x);
    float spiralCoord = theta * 2.0 + normR * 12.0 - uTime * 1.15;
    float spiralWave = 0.5 + 0.5 * sin(spiralCoord);
    float fineRings = 0.55 + 0.45 * sin(normR * 44.0 + spiralWave * 1.5);
    float clump = fbm2(vec2(normR * 8.0, theta * 1.5 - uTime * 0.45));

    vec3 innerAmber = vec3(1.38, 0.84, 0.24); // Inner rim catches soft bloom near core
    vec3 midTeal = vec3(0.176, 0.831, 0.749);
    vec3 outerViolet = vec3(0.486, 0.227, 0.929);

    vec3 col = mix(innerAmber, midTeal, smoothstep(0.05, 0.52, normR));
    col = mix(col, outerViolet, smoothstep(0.45, 0.95, normR));
    col *= (0.72 + 0.38 * clump) * (1.0 + uHover * 0.28);

    float alpha = clamp(edgeFade * fineRings * (0.45 + 0.55 * spiralWave) * 0.86 * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

const accretionDiscVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vLocalPos;

  void main() {
    vUv = uv;
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Two narrow bipolar light jets shooting from top & bottom poles (soft additive glow)
const bipolarJetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uHeartbeat;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    float along = clamp(vUv.y, 0.0, 1.0);
    float tipFade = 1.0 - smoothstep(0.18, 0.94, along);
    float axialFade = smoothstep(0.0, 0.12, along) * pow(max(0.0, tipFade), 2.1);

    // Soft radial feathering along cylinder silhouette so cone sides have zero hard lines
    float ndotv = abs(dot(normalize(vWorldNormal), normalize(cameraPosition - vWorldPos)));
    float sideFeather = pow(clamp(ndotv, 0.0, 1.0), 1.45);

    float stream = fbm2(vec2(vUv.x * 5.0, along * 7.5 - uTime * 1.45));
    float beamCore = 0.55 + 0.65 * stream;

    vec3 baseGold = vec3(1.65, 1.05, 0.36);   // HDR > 1.3 near core for soft polar bloom
    vec3 jetTeal = vec3(0.32, 0.98, 0.96);
    vec3 tipViolet = vec3(0.55, 0.32, 1.02);

    vec3 col = mix(baseGold, jetTeal, smoothstep(0.08, 0.45, along));
    col = mix(col, tipViolet, smoothstep(0.45, 0.88, along));
    col *= beamCore * (0.95 + 0.25 * uHeartbeat + uHover * 0.25);

    float alpha = clamp(axialFade * sideFeather * (0.58 + 0.42 * stream) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// 4. Blazing Star golden-white boiling convection + sunspots (HDR > 1.6, toneMapped: false)
const blazingStarFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);

    // Two-scale animated solar convection turbulence
    vec3 q1 = p * 3.6 + vec3(uTime * 0.14, -uTime * 0.10, uTime * 0.12);
    float macro = fbm4(q1);
    float cells = fbm4(p * 8.4 + vec3(macro * 1.35, -uTime * 0.22, uTime * 0.16));

    // Subtle darker magnetic sunspots concentrated at solar mid-latitudes
    float spotField = fbm4(p * 3.1 + vec3(2.4, -1.7, 3.8) + vec3(uTime * 0.03, 0.0, -uTime * 0.02));
    float spotMask = smoothstep(0.28, 0.16, spotField) * (1.0 - abs(p.y) * 0.72);

    vec3 sunspotAmber = vec3(0.78, 0.30, 0.06);
    vec3 orangePlasma = vec3(1.55, 0.68, 0.12);
    vec3 brightGold = vec3(1.98, 1.44, 0.46);
    vec3 whiteHot = vec3(2.42, 2.18, 1.56);

    vec3 surface = mix(orangePlasma, brightGold, smoothstep(0.32, 0.66, macro * 0.45 + cells * 0.55));
    surface = mix(surface, whiteHot, smoothstep(0.62, 0.88, cells));
    surface = mix(surface, sunspotAmber, clamp(spotMask * 0.88, 0.0, 0.88));

    // Limb brightening edge rim + fiery orange-white HDR sheen (> 1.6)
    float fresnelRim = pow(1.0 - ndotv, 2.2);
    surface += vec3(1.35, 0.62, 0.16) * fresnelRim * 0.85;
    surface *= 1.08 + uHover * 0.22;

    gl_FragColor = vec4(surface, clamp(uOpacity, 0.0, 1.0));
  }
`

// Blazing Star inner & mid spherical corona halos
const starHaloSphereFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uMode; // 0 = tight bright inner halo, 1 = wider soft orange glow

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_NOISE_LIB}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float shimmer = 0.92 + 0.08 * noise3(normalize(vLocalPos) * 4.5 + vec3(uTime * 0.35));

    if (uMode < 0.5) {
      float falloff = pow(ndotv, 3.6) * smoothstep(0.0, 0.22, ndotv);
      vec3 innerCol = mix(vec3(1.42, 0.82, 0.20), vec3(2.15, 1.78, 0.92), pow(ndotv, 1.5));
      float alpha = clamp(falloff * shimmer * (0.76 + uHover * 0.22) * uOpacity, 0.0, 1.0);
      if (alpha <= 0.004) discard;
      gl_FragColor = vec4(innerCol * (1.0 + uHover * 0.2), alpha);
    } else {
      float falloff = pow(ndotv, 4.4) * smoothstep(0.0, 0.34, ndotv);
      vec3 wideCol = mix(vec3(1.15, 0.38, 0.08), vec3(1.55, 0.72, 0.18), ndotv);
      float alpha = clamp(falloff * shimmer * (0.46 + uHover * 0.20) * uOpacity, 0.0, 1.0);
      if (alpha <= 0.004) discard;
      gl_FragColor = vec4(wideCol, alpha);
    }
  }
`

// Faint outer atmospheric haze billboard behind Blazing Star
const starOuterHazeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    float r = length(vUv - vec2(0.5)) * 2.0;
    if (r >= 1.0) discard;

    float glow = exp(-r * r * 5.2) * (1.0 - smoothstep(0.62, 1.0, r));
    vec3 hazeCol = mix(vec3(0.72, 0.24, 0.06), vec3(1.05, 0.58, 0.18), exp(-r * r * 3.0));
    float alpha = clamp(glow * (0.34 + uHover * 0.14 + 0.02 * sin(uTime * 1.7)) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(hazeCol, alpha);
  }
`

// Looping solar flare arcs pulsing along prominence tubes + immediate burst on hover
const solarFlareFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uPhase;
  uniform float uBurst;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    float t = clamp(vUv.x, 0.0, 1.0);
    float cycle = fract((uTime + uPhase) / 6.8);
    // Occasional flare pulse + immediate eruption envelope when Blazing Star is hovered
    float ambientEnv = smoothstep(0.02, 0.18, cycle) * (1.0 - smoothstep(0.32, 0.68, cycle));
    float activeEnv = max(ambientEnv, smoothstep(0.0, 0.22, uBurst));

    float burstProgress = clamp(1.0 - uBurst, 0.0, 1.0);
    float waveFront = mix(cycle * 1.45, burstProgress * 1.25, step(0.01, uBurst));
    float plasmaPulse = exp(-pow((t - waveFront) * 4.0, 2.0)) * 0.72 + 0.42;
    float anchorFade = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.84, 1.0, t));
    float tubeCore = pow(max(0.0, sin(vUv.y * 3.14159265)), 0.85);

    vec3 flareCol = mix(vec3(1.65, 0.48, 0.12), vec3(2.35, 1.82, 0.82), plasmaPulse);
    float strength = activeEnv * anchorFade * tubeCore * (0.65 + 0.6 * plasmaPulse + uHover * 0.35 + uBurst * 0.55);
    float alpha = clamp(strength * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(flareCol * 1.18, alpha);
  }
`

// Crisp tilted 3D CGPA Orbital Ring around the Blazing Star (sweeps clockwise from top 0 -> 88.5%)
const cgpaRingFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;
  uniform float uProgress;

  varying vec3 vLocalPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    // 0.0 at top (+Y) sweeping clockwise [0.0 .. 1.0)
    float cw = fract((1.5707963 - atan(vLocalPos.y, vLocalPos.x)) / 6.2831853);
    float swept = 1.0 - smoothstep(uProgress - 0.006, uProgress + 0.004, cw);
    float edgeLead = exp(-pow((cw - uProgress) * 42.0, 2.0)) * step(0.01, uProgress);

    vec3 baseTrack = vec3(0.42, 0.46, 0.54);
    vec3 sweepGold = mix(vec3(1.15, 0.65, 0.12), vec3(1.85, 1.48, 0.62), smoothstep(0.0, 0.885, cw));
    vec3 col = mix(baseTrack, sweepGold, swept) + vec3(1.95, 1.55, 0.72) * edgeLead * 0.55;
    col *= 1.0 + uHover * 0.22;

    float alpha = clamp((0.22 + 0.72 * swept) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Thin orbital hairline rings around the Blazing Star
const orbitTrackFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uColor;

  void main() {
    float alpha = clamp((0.14 + uHover * 0.14) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`

function buildFlareTubeGeometry(startDir, endDir, peakHeight, twistAxis, radius) {
  const s = startDir.clone().normalize().multiplyScalar(0.95)
  const e = endDir.clone().normalize().multiplyScalar(0.95)
  const mid = s.clone().add(e).normalize()
  const perp = new THREE.Vector3().crossVectors(mid, twistAxis).normalize()
  const q1 = s.clone().lerp(e, 0.28).normalize().multiplyScalar(0.95 + peakHeight * 0.72).addScaledVector(perp, 0.08)
  const apex = mid.clone().multiplyScalar(0.95 + peakHeight).addScaledVector(perp, 0.12)
  const q3 = s.clone().lerp(e, 0.72).normalize().multiplyScalar(0.95 + peakHeight * 0.72).addScaledVector(perp, 0.08)
  const curve = new THREE.CatmullRomCurve3([s, q1, apex, q3, e])
  return new THREE.TubeGeometry(curve, 44, radius, 8, false)
}

export default function StellarNursery() {
  const hoveredEducationIdx = usePortfolioStore(
    (state) => state.hoveredEducationIdx,
  )
  const setHoveredStage = usePortfolioStore((state) => state.setHoveredStage)
  const setHoveredSatelliteIdx = usePortfolioStore(
    (state) => state.setHoveredSatelliteIdx,
  )

  const rootRef = useRef(null)
  const stageGroupRef = useRef(null)

  const backdropMatRef = useRef(null)
  const dustPointsMatRef = useRef(null)
  const streamMatRef = useRef(null)

  // Object 1: Dark Nebula
  const nebulaGroupRef = useRef(null)
  const nebulaLayerMatRefs = useRef([])
  const nebulaSeedMatRef = useRef(null)

  // Object 2: Protostar
  const protostarGroupRef = useRef(null)
  const protostarCoreRef = useRef(null)
  const protostarCoreMatRef = useRef(null)
  const protostarCocoonRef = useRef(null)
  const protostarCocoonMatRef = useRef(null)
  const protostarDiscRef = useRef(null)
  const protostarDiscMatRef = useRef(null)
  const jetTopMeshRef = useRef(null)
  const jetTopMatRef = useRef(null)
  const jetBottomMeshRef = useRef(null)
  const jetBottomMatRef = useRef(null)

  // Object 3: Blazing Star & 3D CGPA ring
  const starGroupRef = useRef(null)
  const starSphereRef = useRef(null)
  const starMatRef = useRef(null)
  const starInnerHaloMatRef = useRef(null)
  const starWideGlowMatRef = useRef(null)
  const starOuterHazeMatRef = useRef(null)
  const flareMatRefs = useRef([])
  const cgpaRingMatRef = useRef(null)
  const cgpaPlanetGroupRef = useRef(null)
  const cgpaPlanetMatRef = useRef(null)
  const cgpaPlanetHaloMatRef = useRef(null)
  const orbitTrackMatRefs = useRef([])
  const satelliteOrbitRefs = useRef([])
  const satelliteMatRefs = useRef([])

  const introTimeRef = useRef(0)
  const introStartedRef = useRef(false)
  const lastHumStageRef = useRef(-1)
  const starIntroBurstFiredRef = useRef(false)
  const protoIntroRippleFiredRef = useRef(false)
  const streamDrawRef = useRef(0)
  const cgpaTravelTimeRef = useRef(0)
  const settledRef = useRef(false)
  const revealValuesRef = useRef([0, 0, 0])
  const hoverValuesRef = useRef([0, 0, 0])
  const satHoverValuesRef = useRef([0, 0, 0])
  const satAnglesRef = useRef(SATELLITE_STYLES.map((s) => s.phase))
  const streamRippleRef = useRef({ active: false, progress: 0, strength: 0 })
  const flareBurstRef = useRef(0)
  const hoveredIdxRef = useRef(null)
  const hoveredSatIdxRef = useRef(null)
  const hoverOutTimerRef = useRef(null)

  useEffect(() => {
    hoveredIdxRef.current = hoveredEducationIdx
  }, [hoveredEducationIdx])

  const { stop4Pos, rootQuaternion, stageOffsets } = useMemo(() => {
    const stop = STOP_BY_ID.education
    const m = new THREE.Matrix4()
    m.lookAt(stop.cameraPos, stop.lookAt, UP_VECTOR)
    const q = new THREE.Quaternion().setFromRotationMatrix(m)
    const toWorld = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(q)

    return {
      stop4Pos: stop.sectionPos,
      rootQuaternion: q,
      stageOffsets: [
        {
          camOffset: toWorld(-4.05, 0.12, -9.2),
          lookOffset: toWorld(-4.35, 0.35, 0),
        },
        {
          camOffset: toWorld(-0.35, 0.42, -9.5),
          lookOffset: toWorld(-0.35, 0.65, 0),
        },
        {
          camOffset: toWorld(3.75, 0.62, -8.8),
          lookOffset: toWorld(3.95, 0.85, 0),
        },
      ],
    }
  }, [])

  const resources = useMemo(() => {
    // 1. Backdrop gas wash & connecting left-to-right gas stream
    const backdropGeo = new THREE.PlaneGeometry(29, 13)

    const streamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-7.7, -0.58, -0.25),
      new THREE.Vector3(-5.15, -0.22, 0.0), // Dark Nebula
      new THREE.Vector3(-2.65, -0.05, 0.08),
      new THREE.Vector3(-0.4, 0.14, 0.0), // Protostar
      new THREE.Vector3(2.05, 0.34, -0.06),
      new THREE.Vector3(4.65, 0.48, 0.0), // Blazing Star
      new THREE.Vector3(7.45, 0.66, 0.18),
    ])
    const streamGeo = new THREE.TubeGeometry(streamCurve, 128, 0.20, 12, false)

    // Deterministic distant stars (140) + foreground drifting specks (90)
    const totalBgPoints = 230
    const bgPos = new Float32Array(totalBgPoints * 3)
    const bgSizes = new Float32Array(totalBgPoints)
    const bgSeeds = new Float32Array(totalBgPoints)
    const bgKinds = new Float32Array(totalBgPoints)
    const bgColors = new Float32Array(totalBgPoints * 3)

    let rng = 4192837
    const nextRand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0
      return rng / 4294967296
    }

    const starPalette = [
      new THREE.Color(0.58, 0.66, 0.80), // Slate silver
      new THREE.Color(0.45, 0.72, 0.84), // Cool ice blue
      new THREE.Color(0.62, 0.50, 0.82), // Muted violet
      new THREE.Color(0.78, 0.66, 0.45), // Warm amber dust
    ]

    for (let i = 0; i < totalBgPoints; i++) {
      const isSpeck = i >= 140
      const spreadX = isSpeck ? 18.0 : 24.0
      const spreadY = isSpeck ? 9.5 : 13.0
      bgPos[i * 3] = (nextRand() - 0.5) * spreadX
      bgPos[i * 3 + 1] = (nextRand() - 0.5) * spreadY
      bgPos[i * 3 + 2] = isSpeck
        ? 0.6 + nextRand() * 3.4
        : -4.6 + nextRand() * 2.4

      bgSizes[i] = isSpeck ? 1.8 + nextRand() * 2.2 : 1.3 + nextRand() * 2.1
      bgSeeds[i] = nextRand()
      bgKinds[i] = isSpeck ? 1.0 : 0.0

      const tint = isSpeck
        ? starPalette[i % 4]
        : starPalette[Math.floor(nextRand() * 3)]
      bgColors[i * 3] = tint.r
      bgColors[i * 3 + 1] = tint.g
      bgColors[i * 3 + 2] = tint.b
    }

    const bgPointsGeo = new THREE.BufferGeometry()
    bgPointsGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3))
    bgPointsGeo.setAttribute('aSize', new THREE.BufferAttribute(bgSizes, 1))
    bgPointsGeo.setAttribute('aSeed', new THREE.BufferAttribute(bgSeeds, 1))
    bgPointsGeo.setAttribute('aKind', new THREE.BufferAttribute(bgKinds, 1))
    bgPointsGeo.setAttribute('aColor', new THREE.BufferAttribute(bgColors, 3))

    // 2. Dark Nebula (Left, Smallest): 5 layered dust planes + 18 dim pinpoint star seeds
    const nebulaPlaneGeo = new THREE.PlaneGeometry(1.75, 2.15)
    const nebulaLayers = [
      { pos: [-0.08, -0.04, -0.20], rot: [0.02, -0.10, -0.05], seed: 0.12 },
      { pos: [0.06, 0.02, -0.08], rot: [-0.02, 0.08, 0.04], seed: 0.34 },
      { pos: [0.0, 0.0, 0.02], rot: [0.0, 0.0, -0.02], seed: 0.58 },
      { pos: [-0.05, 0.04, 0.13], rot: [0.03, -0.06, 0.06], seed: 0.79 },
      { pos: [0.05, -0.03, 0.24], rot: [-0.02, 0.09, -0.04], seed: 0.96 },
    ]
    const nebulaLayerUniforms = nebulaLayers.map((l) => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uHover: { value: 0 },
      uLayerSeed: { value: l.seed },
    }))

    const seedCount = 18
    const seedPos = new Float32Array(seedCount * 3)
    const seedSizes = new Float32Array(seedCount)
    const seedSeeds = new Float32Array(seedCount)
    for (let i = 0; i < seedCount; i++) {
      const yNorm = (nextRand() - 0.5) * 1.25
      const maxX = 0.28 * (1.0 - Math.abs(yNorm) * 0.45)
      seedPos[i * 3] = (nextRand() - 0.5) * 2.0 * maxX
      seedPos[i * 3 + 1] = yNorm
      seedPos[i * 3 + 2] = 0.28 + nextRand() * 0.22
      seedSizes[i] = 1.6 + nextRand() * 1.9
      seedSeeds[i] = nextRand()
    }
    const nebulaSeedsGeo = new THREE.BufferGeometry()
    nebulaSeedsGeo.setAttribute('position', new THREE.BufferAttribute(seedPos, 3))
    nebulaSeedsGeo.setAttribute('aSize', new THREE.BufferAttribute(seedSizes, 1))
    nebulaSeedsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seedSeeds, 1))

    // 3. Protostar (Center, Medium): glowing core + swirling cocoon + accretion disc + bipolar jets
    const sphereGeo = new THREE.SphereGeometry(1, 56, 56)
    const cocoonGeo = new THREE.SphereGeometry(0.96, 48, 48)
    const discGeo = new THREE.RingGeometry(0.56, 1.46, 84)
    const jetConeGeo = new THREE.CylinderGeometry(0.135, 0.042, 2.15, 24, 1, true)
    jetConeGeo.translate(0, 1.075, 0)

    // 4. Blazing Star (Right, Largest Hero): boiling sun + 2 corona spheres + haze + 3 flare arcs + 3 satellite orbits
    const starInnerHaloGeo = new THREE.SphereGeometry(1.22, 40, 40)
    const starWideGlowGeo = new THREE.SphereGeometry(1.62, 40, 40)
    const starOuterHazeGeo = new THREE.PlaneGeometry(5.6, 5.6)

    const flareConfigs = [
      {
        geo: buildFlareTubeGeometry(
          new THREE.Vector3(0.45, 0.72, 0.42),
          new THREE.Vector3(0.86, 0.25, 0.38),
          0.48,
          new THREE.Vector3(0, 0, 1),
          0.028,
        ),
        phase: 0.4,
      },
      {
        geo: buildFlareTubeGeometry(
          new THREE.Vector3(-0.78, 0.35, 0.45),
          new THREE.Vector3(-0.32, 0.85, 0.34),
          0.54,
          new THREE.Vector3(0, 1, 0),
          0.032,
        ),
        phase: 2.7,
      },
      {
        geo: buildFlareTubeGeometry(
          new THREE.Vector3(0.28, -0.78, 0.48),
          new THREE.Vector3(-0.42, -0.68, 0.52),
          0.44,
          new THREE.Vector3(1, 0, 0),
          0.025,
        ),
        phase: 4.9,
      },
    ]

    const highlights = portfolioData.education[2]?.highlights ?? []
    const satellites = SATELLITE_STYLES.map((style, idx) => ({
      ...style,
      highlight: highlights[idx] ?? `Milestone ${idx + 1}`,
    }))

    const satelliteGeo = new THREE.SphereGeometry(0.068, 16, 16)
    const satHitGeo = new THREE.SphereGeometry(0.24, 12, 12)
    const cgpaRingGeo = new THREE.RingGeometry(
      CGPA_RING_RADIUS - 0.022,
      CGPA_RING_RADIUS + 0.022,
      96,
    )
    const cgpaPlanetGeo = new THREE.SphereGeometry(0.088, 20, 20)
    const cgpaPlanetHaloGeo = new THREE.SphereGeometry(0.165, 16, 16)
    const orbitTrackGeos = satellites.map(
      (s) => new THREE.RingGeometry(s.radius - 0.008, s.radius + 0.008, 72),
    )

    const hitGeo = new THREE.SphereGeometry(1.12, 16, 16)
    const invisibleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    return {
      backdropGeo,
      streamGeo,
      bgPointsGeo,
      nebulaPlaneGeo,
      nebulaLayers,
      nebulaLayerUniforms,
      nebulaSeedsGeo,
      sphereGeo,
      cocoonGeo,
      discGeo,
      jetConeGeo,
      starInnerHaloGeo,
      starWideGlowGeo,
      starOuterHazeGeo,
      flareConfigs,
      satellites,
      satelliteGeo,
      satHitGeo,
      cgpaRingGeo,
      cgpaPlanetGeo,
      cgpaPlanetHaloGeo,
      orbitTrackGeos,
      hitGeo,
      invisibleHitMat,
      // Pre-allocated uniform objects
      backdropUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      bgPointsUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uPixelRatio: { value: 1 },
      },
      streamUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uStreamDraw: { value: 0 },
        uRipplePos: { value: 0.48 },
        uRippleStrength: { value: 0 },
      },
      nebulaSeedUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uPixelRatio: { value: 1 },
      },
      protostarCoreUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uHeartbeat: { value: 0 },
      },
      protostarCocoonUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uHeartbeat: { value: 0 },
      },
      protostarDiscUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
      },
      jetTopUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uHeartbeat: { value: 0 },
      },
      jetBottomUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uHeartbeat: { value: 0 },
      },
      starUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
      },
      starInnerHaloUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uMode: { value: 0.0 },
      },
      starWideGlowUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uMode: { value: 1.0 },
      },
      starOuterHazeUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
      },
      cgpaRingUniforms: {
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uProgress: { value: 0 },
      },
      flareUniformsList: flareConfigs.map((f) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uPhase: { value: f.phase },
        uBurst: { value: 0 },
      })),
      orbitTrackUniformsList: satellites.map((s) => ({
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uColor: { value: s.color.clone().multiplyScalar(0.55) },
      })),
    }
  }, [])

  // Dispose every custom geometry and material cleanly on unmount
  useEffect(() => {
    const nMats = [...nebulaLayerMatRefs.current]
    const fMats = [...flareMatRefs.current]
    const oMats = [...orbitTrackMatRefs.current]
    const sMats = [...satelliteMatRefs.current]

    const backdropMat = backdropMatRef.current
    const dustPointsMat = dustPointsMatRef.current
    const streamMat = streamMatRef.current
    const nebulaSeedMat = nebulaSeedMatRef.current
    const protostarCoreMat = protostarCoreMatRef.current
    const protostarCocoonMat = protostarCocoonMatRef.current
    const protostarDiscMat = protostarDiscMatRef.current
    const jetTopMat = jetTopMatRef.current
    const jetBottomMat = jetBottomMatRef.current
    const starMat = starMatRef.current
    const starInnerHaloMat = starInnerHaloMatRef.current
    const starWideGlowMat = starWideGlowMatRef.current
    const starOuterHazeMat = starOuterHazeMatRef.current
    const cgpaRingMat = cgpaRingMatRef.current
    const cgpaPlanetMat = cgpaPlanetMatRef.current
    const cgpaPlanetHaloMat = cgpaPlanetHaloMatRef.current

    return () => {
      if (hoverOutTimerRef.current) clearTimeout(hoverOutTimerRef.current)
      document.body.style.cursor = 'auto'

      resources.backdropGeo.dispose()
      resources.streamGeo.dispose()
      resources.bgPointsGeo.dispose()
      resources.nebulaPlaneGeo.dispose()
      resources.nebulaSeedsGeo.dispose()
      resources.sphereGeo.dispose()
      resources.cocoonGeo.dispose()
      resources.discGeo.dispose()
      resources.jetConeGeo.dispose()
      resources.starInnerHaloGeo.dispose()
      resources.starWideGlowGeo.dispose()
      resources.starOuterHazeGeo.dispose()
      resources.satelliteGeo.dispose()
      resources.satHitGeo.dispose()
      resources.cgpaRingGeo.dispose()
      resources.cgpaPlanetGeo.dispose()
      resources.cgpaPlanetHaloGeo.dispose()
      resources.hitGeo.dispose()
      resources.invisibleHitMat.dispose()
      for (const f of resources.flareConfigs) f.geo.dispose()
      for (const g of resources.orbitTrackGeos) g.dispose()

      backdropMat?.dispose()
      dustPointsMat?.dispose()
      streamMat?.dispose()
      nebulaSeedMat?.dispose()
      protostarCoreMat?.dispose()
      protostarCocoonMat?.dispose()
      protostarDiscMat?.dispose()
      jetTopMat?.dispose()
      jetBottomMat?.dispose()
      starMat?.dispose()
      starInnerHaloMat?.dispose()
      starWideGlowMat?.dispose()
      starOuterHazeMat?.dispose()
      cgpaRingMat?.dispose()
      cgpaPlanetMat?.dispose()
      cgpaPlanetHaloMat?.dispose()
      for (const m of nMats) m?.dispose()
      for (const m of fMats) m?.dispose()
      for (const m of oMats) m?.dispose()
      for (const m of sMats) m?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const {
      act,
      activeSection,
      focusedEducationStage,
      setFocusedEducationStage,
    } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop4 = Math.abs(u - STOP_BY_ID.education.t)
    const proximityOpacity =
      1 - THREE.MathUtils.smoothstep(distFromStop4, 0.08, 0.17)
    const shouldRender = proximityOpacity > 0.005

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)
    if (stageGroupRef.current) {
      stageGroupRef.current.scale.setScalar(
        THREE.MathUtils.lerp(0.42, 0.92, desktopMix),
      )
    }

    // Start 3.8s interruptible entrance sequence once when arriving at activeSection === 'education'
    if (activeSection === 'education') {
      if (!introStartedRef.current) {
        introStartedRef.current = true
        introTimeRef.current = 0
        lastHumStageRef.current = -1
        starIntroBurstFiredRef.current = false
        protoIntroRippleFiredRef.current = false
        streamDrawRef.current = 0
        cgpaTravelTimeRef.current = 0
        settledRef.current = false
        revealValuesRef.current = [0, 0, 0]
        educationMissionRef.current.introActive = true
        educationMissionRef.current.introInterrupted = false
        educationMissionRef.current.introStageIdx = null
        educationMissionRef.current.docked = false
        educationMissionRef.current.cgpa = 0
        educationMissionRef.current.cgpaProgress = 0
        educationMissionRef.current.cardOpacity = [0, 0, 0]
      }

      if (
        educationMissionRef.current.introActive &&
        !educationMissionRef.current.introInterrupted
      ) {
        introTimeRef.current = Math.min(
          INTRO_DURATION,
          introTimeRef.current + dt,
        )
        const it = introTimeRef.current

        // 0.0 - 0.6s: Draw connecting gas stream left-to-right
        streamDrawRef.current = THREE.MathUtils.clamp(it / 0.6, 0, 1)

        if (it < 0.6) {
          educationMissionRef.current.introStageIdx = null
          educationFocusTargetRef.current.camOffset.set(0, 0, 0)
          educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
          educationMissionRef.current.cardOpacity = [0, 0, 0]
        } else if (it < 1.4) {
          // 0.6 - 1.4s: Glide toward Dark Nebula + reveal School card & seeds
          educationMissionRef.current.introStageIdx = 0
          educationFocusTargetRef.current.camOffset.copy(
            stageOffsets[0].camOffset,
          )
          educationFocusTargetRef.current.lookOffset.copy(
            stageOffsets[0].lookOffset,
          )
          if (lastHumStageRef.current < 0) {
            lastHumStageRef.current = 0
            spaceAudio.playStellarHum(0)
          }
          educationMissionRef.current.cardOpacity = [
            THREE.MathUtils.smoothstep(it, 0.6, 1.05),
            0,
            0,
          ]
        } else if (it < 2.2) {
          // 1.4 - 2.2s: Glide toward Protostar + ignite jets + slide Junior College card
          educationMissionRef.current.introStageIdx = 1
          educationFocusTargetRef.current.camOffset.copy(
            stageOffsets[1].camOffset,
          )
          educationFocusTargetRef.current.lookOffset.copy(
            stageOffsets[1].lookOffset,
          )
          if (lastHumStageRef.current < 1) {
            lastHumStageRef.current = 1
            spaceAudio.playStellarHum(1)
          }
          if (!protoIntroRippleFiredRef.current) {
            protoIntroRippleFiredRef.current = true
            streamRippleRef.current.active = true
            streamRippleRef.current.progress = 0
            streamRippleRef.current.strength = 1
          }
          educationMissionRef.current.cardOpacity = [
            1,
            THREE.MathUtils.smoothstep(it, 1.4, 1.85),
            0,
          ]
        } else if (it < 3.1) {
          // 2.2 - 3.1s: Swing toward IIT Jodhpur + corona flare + CGPA 0 -> 8.85/10
          educationMissionRef.current.introStageIdx = 2
          educationFocusTargetRef.current.camOffset.copy(
            stageOffsets[2].camOffset,
          )
          educationFocusTargetRef.current.lookOffset.copy(
            stageOffsets[2].lookOffset,
          )
          if (lastHumStageRef.current < 2) {
            lastHumStageRef.current = 2
            spaceAudio.playStellarHum(2)
          }
          if (!starIntroBurstFiredRef.current) {
            starIntroBurstFiredRef.current = true
            flareBurstRef.current = 1.0
          }
          settledRef.current = true
          educationMissionRef.current.docked = true
          cgpaTravelTimeRef.current = Math.min(0.9, it - 2.2)
          educationMissionRef.current.cardOpacity = [
            1,
            1,
            THREE.MathUtils.smoothstep(it, 2.2, 2.65),
          ]
        } else {
          // 3.1 - 3.8s: Settle smoothly back to wide Stop 4 framing
          educationMissionRef.current.introStageIdx = null
          educationFocusTargetRef.current.camOffset.set(0, 0, 0)
          educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
          settledRef.current = true
          educationMissionRef.current.docked = true
          cgpaTravelTimeRef.current = 0.9
          educationMissionRef.current.cardOpacity = [1, 1, 1]
          if (it >= INTRO_DURATION) {
            educationMissionRef.current.introActive = false
          }
        }
      } else {
        // Post-intro or interrupted: keep stream, cards, and CGPA gauge active + apply manual bottom dot focus
        streamDrawRef.current = THREE.MathUtils.damp(
          streamDrawRef.current,
          1,
          10,
          dt,
        )
        settledRef.current = true
        educationMissionRef.current.docked = true
        educationMissionRef.current.introStageIdx = null
        educationMissionRef.current.cardOpacity = [1, 1, 1]
        if (cgpaTravelTimeRef.current < 0.9) {
          cgpaTravelTimeRef.current = Math.min(0.9, cgpaTravelTimeRef.current + dt)
        }

        if (focusedEducationStage !== null && stageOffsets[focusedEducationStage]) {
          educationFocusTargetRef.current.camOffset.copy(
            stageOffsets[focusedEducationStage].camOffset,
          )
          educationFocusTargetRef.current.lookOffset.copy(
            stageOffsets[focusedEducationStage].lookOffset,
          )
        } else {
          educationFocusTargetRef.current.camOffset.set(0, 0, 0)
          educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
        }
      }
    } else if (distFromStop4 > 0.17) {
      introStartedRef.current = false
      introTimeRef.current = 0
      lastHumStageRef.current = -1
      starIntroBurstFiredRef.current = false
      protoIntroRippleFiredRef.current = false
      streamDrawRef.current = 0
      cgpaTravelTimeRef.current = 0
      settledRef.current = false
      revealValuesRef.current = [0, 0, 0]
      streamRippleRef.current.active = false
      streamRippleRef.current.progress = 0
      streamRippleRef.current.strength = 0
      flareBurstRef.current = 0
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
      educationMissionRef.current.introActive = false
      educationMissionRef.current.introInterrupted = false
      educationMissionRef.current.introStageIdx = null
      educationMissionRef.current.docked = false
      educationMissionRef.current.cgpa = 0
      educationMissionRef.current.cgpaProgress = 0
      educationMissionRef.current.cardOpacity = [1, 1, 1]
      if (
        hoveredIdxRef.current !== null ||
        hoveredSatIdxRef.current !== null ||
        focusedEducationStage !== null
      ) {
        hoveredIdxRef.current = null
        hoveredSatIdxRef.current = null
        setHoveredStage(null)
        setHoveredSatelliteIdx(null)
        if (focusedEducationStage !== null) setFocusedEducationStage(null)
        document.body.style.cursor = 'auto'
      }
    }

    if (!shouldRender) return

    // Project 3D object bases & top stage tags into viewport coordinates for crisp SVG leader lines
    if (stageGroupRef.current) {
      stageGroupRef.current.updateWorldMatrix(true, false)
      const w = state.size.width
      const h = state.size.height
      for (let i = 0; i < STAGE_ANCHOR_COORDS.length; i++) {
        const [key, lx, ly, lz] = STAGE_ANCHOR_COORDS[i]
        ANCHOR_SCRATCH.set(lx, ly, lz)
          .applyMatrix4(stageGroupRef.current.matrixWorld)
          .project(state.camera)
        const sx = (ANCHOR_SCRATCH.x * 0.5 + 0.5) * w
        const sy = (-ANCHOR_SCRATCH.y * 0.5 + 0.5) * h
        const visible =
          ANCHOR_SCRATCH.z < 1 &&
          sx >= 16 &&
          sx <= w - 16 &&
          sy >= 68 &&
          sy <= h - 40
        const target = educationScreenAnchorsRef.current[key]
        if (target) {
          target.x = sx
          target.y = sy
          target.visible = visible && proximityOpacity > 0.15
        }
      }
    }

    const dpr = Math.min(state.viewport.dpr || 1, 1.5)
    const isIntroRunning =
      educationMissionRef.current.introActive &&
      !educationMissionRef.current.introInterrupted
    const itNow = introTimeRef.current

    // Reveal thresholds match the 3.8s intro timeline (or 1.0 immediately once settled/interrupted)
    const targetReveals = isIntroRunning
      ? [
        Math.max(0.2, THREE.MathUtils.smoothstep(itNow, 0.52, 0.95)),
        Math.max(0.12, THREE.MathUtils.smoothstep(itNow, 1.32, 1.75)),
        Math.max(0.12, THREE.MathUtils.smoothstep(itNow, 2.12, 2.55)),
      ]
      : [1, 1, 1]

    const activeSpotlight = isIntroRunning
      ? educationMissionRef.current.introStageIdx
      : focusedEducationStage

    for (let i = 0; i < 3; i++) {
      revealValuesRef.current[i] = THREE.MathUtils.damp(
        revealValuesRef.current[i],
        targetReveals[i],
        9,
        dt,
      )
      const isHovered =
        hoveredIdxRef.current === i || activeSpotlight === i ? 1 : 0
      hoverValuesRef.current[i] = THREE.MathUtils.damp(
        hoverValuesRef.current[i],
        isHovered,
        9,
        dt,
      )
    }

    // Lockstep 3D golden planet CGPA travel & UI readout sync (0 -> 88.5% over 0.9s)
    const cgpaEaseNorm = THREE.MathUtils.clamp(cgpaTravelTimeRef.current / 0.9, 0, 1)
    const cgpaEased = 1 - Math.pow(1 - cgpaEaseNorm, 3)
    const liveCgpaProgress = settledRef.current
      ? TARGET_CGPA_PROGRESS * cgpaEased
      : 0
    educationMissionRef.current.cgpaProgress = liveCgpaProgress
    educationMissionRef.current.cgpa = liveCgpaProgress * 10

    // Backdrop & connecting gas stream uniforms (including light ripple on Protostar hover)
    if (hoveredIdxRef.current === 1 || activeSpotlight === 1) {
      if (!streamRippleRef.current.active) {
        streamRippleRef.current.active = true
        streamRippleRef.current.progress = 0
      } else {
        streamRippleRef.current.progress += dt / 1.15
        if (streamRippleRef.current.progress > 1.2) {
          streamRippleRef.current.progress = 0
        }
      }
      streamRippleRef.current.strength = THREE.MathUtils.damp(
        streamRippleRef.current.strength,
        1,
        10,
        dt,
      )
    } else if (streamRippleRef.current.active) {
      streamRippleRef.current.progress += dt / 1.15
      streamRippleRef.current.strength = THREE.MathUtils.damp(
        streamRippleRef.current.strength,
        0,
        6,
        dt,
      )
      if (
        streamRippleRef.current.progress >= 1.1 ||
        streamRippleRef.current.strength < 0.01
      ) {
        streamRippleRef.current.active = false
        streamRippleRef.current.progress = 0
        streamRippleRef.current.strength = 0
      }
    }

    if (backdropMatRef.current) {
      backdropMatRef.current.uniforms.uTime.value = time
      backdropMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }
    if (dustPointsMatRef.current) {
      dustPointsMatRef.current.uniforms.uTime.value = time
      dustPointsMatRef.current.uniforms.uOpacity.value = proximityOpacity
      dustPointsMatRef.current.uniforms.uPixelRatio.value = dpr
    }
    if (streamMatRef.current) {
      streamMatRef.current.uniforms.uTime.value = time
      streamMatRef.current.uniforms.uOpacity.value = proximityOpacity
      streamMatRef.current.uniforms.uStreamDraw.value = streamDrawRef.current
      streamMatRef.current.uniforms.uRipplePos.value =
        0.48 + Math.min(1, streamRippleRef.current.progress) * 0.36
      streamMatRef.current.uniforms.uRippleStrength.value =
        streamRippleRef.current.strength
    }

    // 1. Dark Nebula (Left, Smallest, NO Bloom)
    const nebAlpha = proximityOpacity * revealValuesRef.current[0]
    const nebHover = hoverValuesRef.current[0]
    if (nebulaGroupRef.current) {
      nebulaGroupRef.current.scale.setScalar(
        (0.78 + 0.22 * revealValuesRef.current[0]) * (1 + nebHover * 0.08),
      )
      nebulaGroupRef.current.position.y = -0.22 + Math.sin(time * 0.42) * 0.035
    }
    for (let i = 0; i < nebulaLayerMatRefs.current.length; i++) {
      const mat = nebulaLayerMatRefs.current[i]
      if (mat) {
        mat.uniforms.uTime.value = time
        mat.uniforms.uOpacity.value = nebAlpha
        mat.uniforms.uHover.value = nebHover
      }
    }
    if (nebulaSeedMatRef.current) {
      nebulaSeedMatRef.current.uniforms.uTime.value = time
      nebulaSeedMatRef.current.uniforms.uOpacity.value = nebAlpha
      nebulaSeedMatRef.current.uniforms.uHover.value = nebHover
      nebulaSeedMatRef.current.uniforms.uPixelRatio.value = dpr
    }

    // 2. Protostar (Center, Medium): double-beat cardiac pulse & reactive hover jets/spin
    const protoAlpha = proximityOpacity * revealValuesRef.current[1]
    const protoHover = hoverValuesRef.current[1]
    const beatCycle = (time * 0.85) % 1.0
    const heartbeat =
      Math.exp(-Math.pow((beatCycle - 0.16) / 0.065, 2)) * 1.0 +
      Math.exp(-Math.pow((beatCycle - 0.34) / 0.085, 2)) * 0.55

    if (protostarGroupRef.current) {
      protostarGroupRef.current.scale.setScalar(
        (0.80 + 0.20 * revealValuesRef.current[1]) * (1 + protoHover * 0.09),
      )
      protostarGroupRef.current.position.y = 0.14 + Math.cos(time * 0.52) * 0.03
    }
    if (protostarCoreRef.current) {
      protostarCoreRef.current.scale.setScalar(0.35 * (1 + heartbeat * 0.09))
      protostarCoreRef.current.rotation.y += dt * 0.25
    }
    if (protostarCocoonRef.current) {
      protostarCocoonRef.current.scale.setScalar(1 + heartbeat * 0.045)
      protostarCocoonRef.current.rotation.y += dt * 0.14
    }
    if (protostarDiscRef.current) {
      protostarDiscRef.current.rotation.z += dt * (0.42 + protoHover * 1.65)
    }
    const jetLenScale = 1.0 + protoHover * 0.52
    if (jetTopMeshRef.current) {
      jetTopMeshRef.current.scale.set(1 + protoHover * 0.12, jetLenScale, 1 + protoHover * 0.12)
    }
    if (jetBottomMeshRef.current) {
      jetBottomMeshRef.current.scale.set(1 + protoHover * 0.12, jetLenScale, 1 + protoHover * 0.12)
    }

    if (protostarCoreMatRef.current) {
      protostarCoreMatRef.current.uniforms.uTime.value = time
      protostarCoreMatRef.current.uniforms.uOpacity.value = protoAlpha
      protostarCoreMatRef.current.uniforms.uHover.value = protoHover
      protostarCoreMatRef.current.uniforms.uHeartbeat.value = heartbeat
    }
    if (protostarCocoonMatRef.current) {
      protostarCocoonMatRef.current.uniforms.uTime.value = time
      protostarCocoonMatRef.current.uniforms.uOpacity.value = protoAlpha
      protostarCocoonMatRef.current.uniforms.uHover.value = protoHover
      protostarCocoonMatRef.current.uniforms.uHeartbeat.value = heartbeat
    }
    if (protostarDiscMatRef.current) {
      protostarDiscMatRef.current.uniforms.uTime.value = time
      protostarDiscMatRef.current.uniforms.uOpacity.value = protoAlpha
      protostarDiscMatRef.current.uniforms.uHover.value = protoHover
    }
    if (jetTopMatRef.current) {
      jetTopMatRef.current.uniforms.uTime.value = time
      jetTopMatRef.current.uniforms.uOpacity.value = protoAlpha
      jetTopMatRef.current.uniforms.uHover.value = protoHover
      jetTopMatRef.current.uniforms.uHeartbeat.value = heartbeat
    }
    if (jetBottomMatRef.current) {
      jetBottomMatRef.current.uniforms.uTime.value = time
      jetBottomMatRef.current.uniforms.uOpacity.value = protoAlpha
      jetBottomMatRef.current.uniforms.uHover.value = protoHover
      jetBottomMatRef.current.uniforms.uHeartbeat.value = heartbeat
    }

    // 3. Blazing Star (Right, Largest & Brightest Hero) + 3D Orbital CGPA Ring & Satellites
    const starAlpha = proximityOpacity * revealValuesRef.current[2]
    const starHover = hoverValuesRef.current[2]
    if (flareBurstRef.current > 0) {
      flareBurstRef.current = Math.max(0, flareBurstRef.current - dt / 1.9)
    }

    if (starGroupRef.current) {
      starGroupRef.current.scale.setScalar(
        1.22 * (0.76 + 0.24 * revealValuesRef.current[2]) * (1 + starHover * 0.06),
      )
    }
    if (starSphereRef.current) {
      starSphereRef.current.rotation.y += dt * 0.08
    }
    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uOpacity.value = starAlpha
      starMatRef.current.uniforms.uHover.value = starHover
    }
    if (starInnerHaloMatRef.current) {
      starInnerHaloMatRef.current.uniforms.uTime.value = time
      starInnerHaloMatRef.current.uniforms.uOpacity.value = starAlpha
      starInnerHaloMatRef.current.uniforms.uHover.value = starHover
    }
    if (starWideGlowMatRef.current) {
      starWideGlowMatRef.current.uniforms.uTime.value = time
      starWideGlowMatRef.current.uniforms.uOpacity.value = starAlpha
      starWideGlowMatRef.current.uniforms.uHover.value = starHover
    }
    if (starOuterHazeMatRef.current) {
      starOuterHazeMatRef.current.uniforms.uTime.value = time
      starOuterHazeMatRef.current.uniforms.uOpacity.value = starAlpha
      starOuterHazeMatRef.current.uniforms.uHover.value = starHover
    }
    if (cgpaRingMatRef.current) {
      cgpaRingMatRef.current.uniforms.uOpacity.value = starAlpha
      cgpaRingMatRef.current.uniforms.uHover.value = starHover
      cgpaRingMatRef.current.uniforms.uProgress.value = liveCgpaProgress
    }
    if (cgpaPlanetGroupRef.current) {
      const cwAngle = Math.PI / 2 - liveCgpaProgress * Math.PI * 2
      cgpaPlanetGroupRef.current.position.set(
        Math.cos(cwAngle) * CGPA_RING_RADIUS,
        Math.sin(cwAngle) * CGPA_RING_RADIUS,
        0,
      )
      cgpaPlanetGroupRef.current.scale.setScalar(
        (0.55 + 0.45 * cgpaEaseNorm) * (1 + starHover * 0.22),
      )
    }
    if (cgpaPlanetMatRef.current) {
      cgpaPlanetMatRef.current.opacity = starAlpha
    }
    if (cgpaPlanetHaloMatRef.current) {
      cgpaPlanetHaloMatRef.current.opacity = starAlpha * (0.42 + starHover * 0.25)
    }

    for (let i = 0; i < flareMatRefs.current.length; i++) {
      const fMat = flareMatRefs.current[i]
      if (fMat) {
        fMat.uniforms.uTime.value = time
        fMat.uniforms.uOpacity.value = starAlpha
        fMat.uniforms.uHover.value = starHover
        fMat.uniforms.uBurst.value = flareBurstRef.current
      }
    }

    for (let i = 0; i < resources.satellites.length; i++) {
      const satCfg = resources.satellites[i]
      const isSatHovered = hoveredSatIdxRef.current === i ? 1 : 0
      satHoverValuesRef.current[i] = THREE.MathUtils.damp(
        satHoverValuesRef.current[i],
        isSatHovered,
        10,
        dt,
      )
      const satHover = satHoverValuesRef.current[i]

      // Gently pause hovered satellite's orbit without jumping
      satAnglesRef.current[i] += dt * satCfg.speed * (1 - satHover * 0.94)
      const theta = satAnglesRef.current[i]

      const satMesh = satelliteOrbitRefs.current[i]
      if (satMesh) {
        satMesh.position.set(
          Math.cos(theta) * satCfg.radius,
          0,
          Math.sin(theta) * satCfg.radius,
        )
        satMesh.scale.setScalar(1 + satHover * 0.72)
      }
      const sMat = satelliteMatRefs.current[i]
      if (sMat) {
        sMat.opacity = starAlpha
        const glowScale = 1 + satHover * 0.85
        sMat.color.setRGB(
          satCfg.color.r * glowScale,
          satCfg.color.g * glowScale,
          satCfg.color.b * glowScale,
        )
      }
      const oMat = orbitTrackMatRefs.current[i]
      if (oMat) {
        oMat.uniforms.uOpacity.value = starAlpha
        oMat.uniforms.uHover.value = Math.max(starHover * 0.5, satHover)
      }
    }
  })

  const cancelHoverTimer = () => {
    if (hoverOutTimerRef.current) {
      clearTimeout(hoverOutTimerRef.current)
      hoverOutTimerRef.current = null
    }
  }

  const handleStageOver = (event, idx) => {
    event.stopPropagation()
    if (revealValuesRef.current[idx] < 0.2) return
    cancelHoverTimer()
    document.body.style.cursor = 'pointer'
    if (hoveredSatIdxRef.current !== null) {
      hoveredSatIdxRef.current = null
      setHoveredSatelliteIdx(null)
    }
    if (idx === 1) {
      streamRippleRef.current.active = true
      streamRippleRef.current.progress = 0
      streamRippleRef.current.strength = 1
    }
    if (idx === 2) {
      flareBurstRef.current = 1.0
    }
    if (hoveredIdxRef.current !== idx) {
      hoveredIdxRef.current = idx
      setHoveredStage(STAGE_IDS[idx])
      spaceAudio.playChime(620, 0.28)
      spaceAudio.playStellarHum(idx)
    }
  }

  const handleStageOut = (event, idx) => {
    event.stopPropagation()
    cancelHoverTimer()
    hoverOutTimerRef.current = setTimeout(() => {
      if (hoveredIdxRef.current === idx && hoveredSatIdxRef.current === null) {
        hoveredIdxRef.current = null
        setHoveredStage(null)
        document.body.style.cursor = 'auto'
      }
    }, 180)
  }

  const handleSatelliteOver = (event, sIdx) => {
    event.stopPropagation()
    if (revealValuesRef.current[2] < 0.2) return
    cancelHoverTimer()
    document.body.style.cursor = 'pointer'
    hoveredIdxRef.current = 2
    setHoveredStage('iit-jodhpur')
    if (hoveredSatIdxRef.current !== sIdx) {
      hoveredSatIdxRef.current = sIdx
      setHoveredSatelliteIdx(sIdx)
      spaceAudio.playChime(680, 0.25)
    }
  }

  const handleSatelliteOut = (event, sIdx) => {
    event.stopPropagation()
    cancelHoverTimer()
    hoverOutTimerRef.current = setTimeout(() => {
      if (hoveredSatIdxRef.current === sIdx) {
        hoveredSatIdxRef.current = null
        setHoveredSatelliteIdx(null)
        hoveredIdxRef.current = null
        setHoveredStage(null)
        document.body.style.cursor = 'auto'
      }
    }, 180)
  }

  return (
    <group
      ref={rootRef}
      name="stellar-nursery"
      position={stop4Pos}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={stageGroupRef} position={[0, 1.32, 0]}>
        {/* 1. Faint horizontal gas wash darkening cleanly to #03050c at edges */}
        <mesh
          geometry={resources.backdropGeo}
          position={[0, 0.15, -2.9]}
          renderOrder={1}
        >
          <shaderMaterial
            ref={backdropMatRef}
            uniforms={resources.backdropUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={backdropWashFragmentShader}
            transparent
            depthWrite={false}
          />
        </mesh>

        {/* Distant background stars & subtle foreground drifting dust specks */}
        <points geometry={resources.bgPointsGeo} renderOrder={2}>
          <shaderMaterial
            ref={dustPointsMatRef}
            uniforms={resources.bgPointsUniforms}
            vertexShader={dustStarPointsVertexShader}
            fragmentShader={dustStarPointsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>

        {/* Thin left-to-right connecting gas stream */}
        <mesh geometry={resources.streamGeo} renderOrder={3}>
          <shaderMaterial
            ref={streamMatRef}
            uniforms={resources.streamUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={gasStreamFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* 2. OBJECT 1 — THE DARK NEBULA (Left, Smallest, NO Bloom) */}
        <group
          ref={nebulaGroupRef}
          name="dark-nebula"
          position={[-5.15, -0.22, 0]}
        >
          {resources.nebulaLayers.map((layer, idx) => (
            <mesh
              key={`neb-layer-${idx}`}
              geometry={resources.nebulaPlaneGeo}
              position={layer.pos}
              rotation={layer.rot}
              renderOrder={4 + idx}
            >
              <shaderMaterial
                ref={(el) => {
                  nebulaLayerMatRefs.current[idx] = el
                }}
                uniforms={resources.nebulaLayerUniforms[idx]}
                vertexShader={planeVertexShader}
                fragmentShader={darkNebulaLayerFragmentShader}
                transparent
                depthWrite={false}
              />
            </mesh>
          ))}

          {/* ~18 dim pinpoint star seeds nestled inside the dust cloud */}
          <points geometry={resources.nebulaSeedsGeo} renderOrder={9}>
            <shaderMaterial
              ref={nebulaSeedMatRef}
              uniforms={resources.nebulaSeedUniforms}
              vertexShader={darkSeedsVertexShader}
              fragmentShader={darkSeedsFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </points>

          <mesh
            geometry={resources.hitGeo}
            material={resources.invisibleHitMat}
            renderOrder={10}
            onPointerOver={(e) => handleStageOver(e, 0)}
            onPointerOut={(e) => handleStageOut(e, 0)}
          />
        </group>

        {/* 3. OBJECT 2 — THE PROTOSTAR (Center, Medium, Core & Jets Bloom) */}
        <group
          ref={protostarGroupRef}
          name="protostar"
          position={[-0.4, 0.14, 0]}
          rotation={[0.24, 0.08, -0.22]}
        >
          {/* Glowing orange-amber core (#f59e0b, HDR > 1.3, toneMapped: false) */}
          <mesh
            ref={protostarCoreRef}
            geometry={resources.sphereGeo}
            scale={0.35}
            renderOrder={6}
          >
            <shaderMaterial
              ref={protostarCoreMatRef}
              uniforms={resources.protostarCoreUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={protostarCoreFragmentShader}
              transparent
              toneMapped={false}
            />
          </mesh>

          {/* Swirling translucent teal-and-violet gas cocoon */}
          <mesh
            ref={protostarCocoonRef}
            geometry={resources.cocoonGeo}
            renderOrder={7}
          >
            <shaderMaterial
              ref={protostarCocoonMatRef}
              uniforms={resources.protostarCocoonUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={protostarCocoonFragmentShader}
              transparent
              depthWrite={false}
            />
          </mesh>

          {/* Thin tilted spinning accretion disc */}
          <mesh
            ref={protostarDiscRef}
            geometry={resources.discGeo}
            rotation={[-Math.PI / 2, 0, 0]}
            renderOrder={8}
          >
            <shaderMaterial
              ref={protostarDiscMatRef}
              uniforms={resources.protostarDiscUniforms}
              vertexShader={accretionDiscVertexShader}
              fragmentShader={accretionDiscFragmentShader}
              transparent
              depthWrite={false}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          {/* North bipolar light jet */}
          <mesh
            ref={jetTopMeshRef}
            geometry={resources.jetConeGeo}
            position={[0, 0.22, 0]}
            renderOrder={5}
          >
            <shaderMaterial
              ref={jetTopMatRef}
              uniforms={resources.jetTopUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={bipolarJetFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          {/* South bipolar light jet */}
          <mesh
            ref={jetBottomMeshRef}
            geometry={resources.jetConeGeo}
            position={[0, -0.22, 0]}
            rotation={[Math.PI, 0, 0]}
            renderOrder={5}
          >
            <shaderMaterial
              ref={jetBottomMatRef}
              uniforms={resources.jetBottomUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={bipolarJetFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          <mesh
            geometry={resources.hitGeo}
            material={resources.invisibleHitMat}
            scale={1.15}
            renderOrder={10}
            onPointerOver={(e) => handleStageOver(e, 1)}
            onPointerOut={(e) => handleStageOut(e, 1)}
          />
        </group>

        {/* 4. OBJECT 3 — THE BLAZING STAR (Right, Largest & Brightest Hero) */}
        <group
          ref={starGroupRef}
          name="blazing-star"
          position={[4.65, 0.48, 0]}
          scale={1.22}
        >
          {/* Faint wide outer atmospheric haze */}
          <mesh
            geometry={resources.starOuterHazeGeo}
            position={[0, 0, -0.35]}
            renderOrder={4}
          >
            <shaderMaterial
              ref={starOuterHazeMatRef}
              uniforms={resources.starOuterHazeUniforms}
              vertexShader={planeVertexShader}
              fragmentShader={starOuterHazeFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>

          {/* Wider soft orange corona glow */}
          <mesh geometry={resources.starWideGlowGeo} renderOrder={5}>
            <shaderMaterial
              ref={starWideGlowMatRef}
              uniforms={resources.starWideGlowUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={starHaloSphereFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>

          {/* Tight bright inner halo */}
          <mesh geometry={resources.starInnerHaloGeo} renderOrder={6}>
            <shaderMaterial
              ref={starInnerHaloMatRef}
              uniforms={resources.starInnerHaloUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={starHaloSphereFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>

          {/* Golden-white boiling photosphere + darker sunspots (HDR > 1.6) */}
          <mesh ref={starSphereRef} geometry={resources.sphereGeo} renderOrder={7}>
            <shaderMaterial
              ref={starMatRef}
              uniforms={resources.starUniforms}
              vertexShader={worldSphereVertexShader}
              fragmentShader={blazingStarFragmentShader}
              transparent
              toneMapped={false}
            />
          </mesh>

          {/* 3 looping solar flare arcs */}
          {resources.flareConfigs.map((f, idx) => (
            <mesh key={`flare-${idx}`} geometry={f.geo} renderOrder={8}>
              <shaderMaterial
                ref={(el) => {
                  flareMatRefs.current[idx] = el
                }}
                uniforms={resources.flareUniformsList[idx]}
                vertexShader={planeVertexShader}
                fragmentShader={solarFlareFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </mesh>
          ))}

          {/* 3D Orbital CGPA Ring around IIT Jodhpur (88.5% sweep + glowing golden planet) */}
          <group name="cgpa-orbital-ring" rotation={[0.42, -0.18, 0.22]}>
            <mesh geometry={resources.cgpaRingGeo} renderOrder={8}>
              <shaderMaterial
                ref={cgpaRingMatRef}
                uniforms={resources.cgpaRingUniforms}
                vertexShader={accretionDiscVertexShader}
                fragmentShader={cgpaRingFragmentShader}
                transparent
                depthWrite={false}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            <group
              ref={cgpaPlanetGroupRef}
              position={[0, CGPA_RING_RADIUS, 0]}
            >
              <mesh geometry={resources.cgpaPlanetHaloGeo} renderOrder={9}>
                <meshBasicMaterial
                  ref={cgpaPlanetHaloMatRef}
                  color="#f59e0b"
                  transparent
                  opacity={0}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </mesh>
              <mesh geometry={resources.cgpaPlanetGeo} renderOrder={10}>
                <meshBasicMaterial
                  ref={cgpaPlanetMatRef}
                  color="#fde68a"
                  transparent
                  opacity={0}
                  toneMapped={false}
                />
              </mesh>
            </group>
          </group>

          {/* 3 luminous orbiting satellites (mapped to IIT Jodhpur highlights) */}
          {resources.satellites.map((sat, idx) => (
            <group key={`sat-${sat.highlight}`} rotation={sat.tilt}>
              <mesh
                geometry={resources.orbitTrackGeos[idx]}
                rotation={[-Math.PI / 2, 0, 0]}
                renderOrder={6}
              >
                <shaderMaterial
                  ref={(el) => {
                    orbitTrackMatRefs.current[idx] = el
                  }}
                  uniforms={resources.orbitTrackUniformsList[idx]}
                  vertexShader={planeVertexShader}
                  fragmentShader={orbitTrackFragmentShader}
                  transparent
                  depthWrite={false}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <group
                ref={(el) => {
                  satelliteOrbitRefs.current[idx] = el
                }}
                position={[
                  Math.cos(sat.phase) * sat.radius,
                  0,
                  Math.sin(sat.phase) * sat.radius,
                ]}
              >
                <mesh geometry={resources.satelliteGeo} renderOrder={9}>
                  <meshBasicMaterial
                    ref={(el) => {
                      satelliteMatRefs.current[idx] = el
                    }}
                    color={sat.color}
                    transparent
                    opacity={0}
                    toneMapped={false}
                  />
                </mesh>
                <mesh
                  geometry={resources.satHitGeo}
                  material={resources.invisibleHitMat}
                  renderOrder={11}
                  onPointerOver={(e) => handleSatelliteOver(e, idx)}
                  onPointerOut={(e) => handleSatelliteOut(e, idx)}
                />
              </group>
            </group>
          ))}

          <mesh
            geometry={resources.hitGeo}
            material={resources.invisibleHitMat}
            renderOrder={10}
            onPointerOver={(e) => handleStageOver(e, 2)}
            onPointerOut={(e) => handleStageOut(e, 2)}
          />
        </group>
      </group>
    </group>
  )
}
