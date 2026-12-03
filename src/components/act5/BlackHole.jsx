import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleUniformsRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

// Base event horizon radius (18% of shorter viewport side at Stop 5, D = 18, fov = 45deg)
export const R = 2.684

const EMBER_COUNT = 180
const DISC_TILT_RAD = THREE.MathUtils.degToRad(84.2)
const DISC_ROLL_RAD = THREE.MathUtils.degToRad(-7)

// Non-sine deterministic Dave Hoskins hashes & fBm for WebGL2 compatibility
const GLSL_NOISE = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.04 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }
`

const discVertexShader = /* glsl */ `
  varying vec2 vLocalPos;

  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const planeVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Layer 1b: Continuous Relativistic Lensed Accretion Arches (Top dominant + Bottom thinner/dimmer)
// Wraps 360deg smoothly around the shadow and flares horizontally into the main disc wings (no helmet cut)
const lensedArchFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vUv;

  ${GLSL_NOISE}

  void main() {
    // Quad spans [-2.8R .. +2.8R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 5.6;
    float r = length(p);
    float ang = atan(p.y, p.x);

    // Uniform fwidth outside any conditional discard for clean WebGL2 derivatives
    float fwR = fwidth(r);
    if (uOpacity <= 0.004 || r < 0.99 || r > 2.25) discard;

    // Smooth top/bottom dominance: upper arch brighter & thicker, lower arch thinner & dimmer
    float isTop = smoothstep(-0.18, 0.22, p.y);
    float absY = abs(p.y) / max(r, 0.001);

    // Smooth concave funnel flare toward horizontal equator (0 deg & 180 deg) blending seamlessly into disc wings
    float eqBlend = pow(1.0 - smoothstep(0.0, 0.88, absY), 1.35);
    float topOuterR = mix(1.23, 1.92, eqBlend);
    float botOuterR = mix(1.12, 1.72, eqBlend);
    float outerR = mix(botOuterR, topOuterR, isTop);

    // Bounded cyclic advection sharing exact streak character as main disc (no infinite spiral wind-up)
    float flowClock = uTime * 0.14 * uSpinSpeed * (1.0 + uDrainProgress * 0.65);
    float ph0 = fract(flowClock);
    float ph1 = fract(flowClock + 0.5);
    float blend = abs(ph0 * 2.0 - 1.0);
    float dirSign = sign(p.y + 0.0001);
    float shear0 = ph0 * 0.75 * dirSign;
    float shear1 = ph1 * 0.75 * dirSign;

    vec2 fDir0 = vec2(cos(ang - shear0), sin(ang - shear0));
    vec2 fDir1 = vec2(cos(ang - shear1), sin(ang - shear1));

    float nWob0 = fbm4(fDir0 * 1.45 + vec2(r * 0.55, 1.2));
    float nWob1 = fbm4(fDir1 * 1.45 + vec2(r * 0.55, 1.2));
    float nWobble = mix(nWob0, nWob1, blend);

    float bandCoord = r * 5.2 + nWobble * 2.2;
    float nStr0 = fbm4(fDir0 * 2.35 + vec2(r * 0.85 + nWob0 * 1.1, nWob0));
    float nStr1 = fbm4(fDir1 * 2.35 + vec2(r * 0.85 + nWob1 * 1.1, nWob1));
    float fStreak = mix(nStr0, nStr1, blend);
    float aaStreak = 1.0 - smoothstep(0.05, 0.16, fwR * 5.2);
    float streaks = mix(0.55, smoothstep(0.24, 0.84, fStreak) * (0.78 + 0.22 * sin(bandCoord)), aaStreak);

    float innerEdge = smoothstep(0.995, 1.018, r);
    float outerSoft = mix(1.035, 1.085, isTop) + eqBlend * 0.25 + (nWobble - 0.5) * 0.04;
    float outerEdge = 1.0 - smoothstep(outerSoft, outerR + (nWobble - 0.5) * 0.06, r);
    float archBand = innerEdge * outerEdge;
    if (archBand <= 0.004) discard;

    // Strong Doppler asymmetry matching the main disc
    float doppler = clamp(-p.x / max(r, 0.001), -1.0, 1.0);
    float leftApproach = smoothstep(-0.1, 0.92, doppler);
    float rightRecede = smoothstep(-0.1, 0.92, -doppler);

    vec3 archGold = vec3(1.0, 0.761, 0.290);    // #FFC24A
    vec3 archAmber = vec3(0.910, 0.349, 0.047); // #E8590C
    vec3 archWhite = vec3(1.0, 0.945, 0.816);   // #FFF1D0
    vec3 archRed = vec3(0.722, 0.227, 0.039);   // #B83A0A

    vec3 baseCol = mix(archGold, archAmber, smoothstep(1.02, outerR * 0.92, r));
    baseCol = mix(baseCol, archWhite, leftApproach * 0.58);
    baseCol = mix(baseCol, archRed, rightRecede * 0.76);

    // Lower arc dimmer (~38% of top brightness) while equatorial wings merge cleanly into disc intensity
    float dopplerPower = mix(1.0, 1.55, leftApproach) * mix(1.0, 0.30, rightRecede);
    float arcWeight = mix(0.46, 1.24, isTop);
    arcWeight = mix(arcWeight, 0.95, eqBlend * 0.65);

    vec3 col = baseCol * arcWeight * dopplerPower * (0.64 + 0.62 * streaks) * uDiscBrightness;
    col += uFlareColor * uFlareIntensity * archBand * 1.1;

    float alphaScale = mix(0.56, 0.94, isTop);
    alphaScale = mix(alphaScale, 0.85, eqBlend * 0.75);
    float alpha = clamp(archBand * alphaScale * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Layer 2 & 3: Razor-thin primary photon ring (R..1.04R) + second photon echo ring (1.06R)
// Brightest at the top (#FFF6E4) and fading softly toward the bottom, occluded behind front disc
const photonRingsFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vUv;

  ${GLSL_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-1.35R .. +1.35R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 2.7;
    float r = length(p);
    if (r < 0.97 || r > 1.24) discard;

    float ang = atan(p.y, p.x);
    vec2 ringLoop = vec2(cos(ang - uTime * 0.28 * uSpinSpeed), sin(ang - uTime * 0.28 * uSpinSpeed));
    float shimmer = 0.93 + 0.07 * noise2(ringLoop * 3.5 + vec2(uTime * 0.14));

    // Circumferential asymmetry: brightest at top (+Y), fading softly toward bottom (-Y)
    float sinTheta = p.y / max(r, 0.001);
    float topBrightness = mix(0.14, 1.0, smoothstep(-0.82, 0.48, sinTheta));
    float leftBias = mix(0.72, 1.20, smoothstep(-0.8, 0.8, -p.x / max(r, 0.001)));

    // Layer 2: Primary Photon Ring spanning R -> 1.04R (peak centered at 1.018R)
    float ring1 = exp(-pow((r - 1.018) / 0.013, 2.0));
    float radialMix1 = smoothstep(0.996, 1.040, r);
    vec3 warmWhite = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 ringGold = vec3(1.0, 0.851, 0.541);  // #FFD98A
    vec3 hdrRing1 = mix(warmWhite, ringGold, radialMix1) * (1.42 * uDiscBrightness);

    // Layer 3: Second Photon Ring echo at 1.06R (~30% brightness, #FFE7B8)
    float ring2 = exp(-pow((r - 1.06) / 0.010, 2.0)) * 0.28;
    vec3 ringEchoCol = vec3(1.0, 0.906, 0.722) * (1.12 * uDiscBrightness); // #FFE7B8

    vec3 combined = (hdrRing1 * ring1 + ringEchoCol * ring2) * topBrightness * leftBias;
    combined *= shimmer * (1.0 + uDrainProgress * 0.45);
    combined += uFlareColor * (ring1 + ring2) * uFlareIntensity * 1.4;

    float alpha = clamp((ring1 * 0.96 + ring2 * 0.68) * topBrightness * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(combined, alpha);
  }
`

// Layer 4, 5, 6: Tilted Accretion Disc (1.01R -> 4.05R) touching photon ring cleanly
// Fewer wide fBm-wobbled bands + fwidth() derivative antialiasing (zero moiré) + wispy outer fade
const accretionDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uRadius;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vLocalPos;

  ${GLSL_NOISE}

  void main() {
    float r = length(vLocalPos) / uRadius;
    float ang = atan(vLocalPos.y, vLocalPos.x);

    // Uniform fwidth() derivative outside conditional discard for WebGL2 quad safety
    float fwRadius = fwidth(r);
    if (uOpacity <= 0.004 || r < 1.008 || r > 4.08) discard;

    // Bounded two-phase cyclic flow: inner gas moves faster than outer without ever winding into vinyl rings
    float kepler = 1.0 / pow(max(r, 1.02), 1.18);
    float flowClock = uTime * 0.13 * uSpinSpeed * (1.0 + uDrainProgress * 0.75);
    float ph0 = fract(flowClock);
    float ph1 = fract(flowClock + 0.5);
    float cycleBlend = abs(ph0 * 2.0 - 1.0);

    float twist0 = ph0 * (0.65 + 1.15 * kepler);
    float twist1 = ph1 * (0.65 + 1.15 * kepler);
    vec2 dir0 = vec2(cos(ang - twist0), sin(ang - twist0));
    vec2 dir1 = vec2(cos(ang - twist1), sin(ang - twist1));

    // Multi-octave organic fBm perturbations so bands wobble, break up, and vary smoothly
    float nMacro0 = fbm4(dir0 * 1.15 + vec2(r * 0.36, 1.4));
    float nMacro1 = fbm4(dir1 * 1.15 + vec2(r * 0.36, 1.4));
    float nMacro = mix(nMacro0, nMacro1, cycleBlend);

    float nWobble0 = fbm4(dir0 * 2.05 + vec2(r * 0.52 + nMacro0 * 1.45, -nMacro0 * 0.8));
    float nWobble1 = fbm4(dir1 * 2.05 + vec2(r * 0.52 + nMacro1 * 1.45, -nMacro1 * 0.8));
    float nStreaks = mix(nWobble0, nWobble1, cycleBlend);

    // Fewer, wider perturbed radial gas bands with fwidth() antialiasing on foreshortened edges
    float bandFreq = 2.65;
    float perturbedPhase = r * bandFreq + (nMacro - 0.5) * 3.1 + (nStreaks - 0.5) * 1.5;
    float rawBand = 0.5 + 0.5 * sin(perturbedPhase);
    float aaBandContrast = 1.0 - smoothstep(0.32, 0.88, fwRadius * bandFreq);
    float wideBand = mix(0.68, 0.50 + 0.50 * smoothstep(0.12, 0.88, rawBand), aaBandContrast);

    // Fine inner gas shimmer filtered out cleanly where screen-space radial width compresses
    float fineRaw = smoothstep(0.22, 0.84, mix(
      fbm4(dir0 * 2.8 + vec2(r * 0.60 + nWobble0 * 0.9, 0.3)),
      fbm4(dir1 * 2.8 + vec2(r * 0.60 + nWobble1 * 0.9, 0.3)),
      cycleBlend
    ));
    float aaFine = 1.0 - smoothstep(0.24, 0.68, fwRadius * 2.4);
    float fineStreaks = mix(0.62, fineRaw, aaFine);

    // Layer 4: Inner Disc starting cleanly at 1.01R..1.03R right against photon ring (zero dark gap!)
    float wInner = smoothstep(1.010, 1.042, r) * (1.0 - smoothstep(1.52, 1.86, r));
    vec3 innerBlueWhite = vec3(0.918, 0.965, 1.0); // #EAF6FF
    vec3 innerPaleGold = vec3(1.0, 0.914, 0.690);  // #FFE9B0
    vec3 colInner = mix(innerBlueWhite, innerPaleGold, smoothstep(1.05, 1.72, r))
      * (0.78 + 0.52 * fineStreaks);

    // Layer 5: Main Disc (1.7R -> 3.0R) thick glowing body (#FFC24A -> #FF9A1F -> #E8590C)
    float wMain = smoothstep(1.48, 1.84, r) * (1.0 - smoothstep(2.72, 3.18, r));
    vec3 mainGold = vec3(1.0, 0.761, 0.290);    // #FFC24A
    vec3 mainAmber = vec3(1.0, 0.604, 0.122);   // #FF9A1F
    vec3 mainBurnt = vec3(0.910, 0.349, 0.047); // #E8590C
    float tMain = smoothstep(1.65, 3.05, r);
    vec3 colMain = mix(mainGold, mainAmber, smoothstep(0.0, 0.52, tMain));
    colMain = mix(colMain, mainBurnt, smoothstep(0.45, 1.0, tMain));
    colMain *= wideBand * (0.72 + 0.48 * nStreaks);

    // Layer 6: Outer Disc (2.9R -> 4.0R) ragged noise-driven wispy dissolving gas (#8A1F0A -> #3B0D12 -> 0)
    float outerErosion = smoothstep(0.26, 0.80, nMacro * 0.58 + nStreaks * 0.42);
    float outerEdgePerturb = r + (nMacro - 0.5) * 1.15 + (nStreaks - 0.5) * 0.55;
    float wOuter = smoothstep(2.65, 3.05, r) * (1.0 - smoothstep(2.95, 4.00, outerEdgePerturb));
    vec3 outerDeepRed = vec3(0.541, 0.122, 0.039); // #8A1F0A
    vec3 outerMaroon = vec3(0.231, 0.051, 0.071);  // #3B0D12
    vec3 colOuter = mix(outerDeepRed, outerMaroon, smoothstep(2.95, 4.00, r)) * (0.52 + 0.78 * outerErosion) * wideBand;

    float wSum = max(0.0001, wInner + wMain + wOuter);
    vec3 baseCol = (colInner * wInner + colMain * wMain + colOuter * wOuter) / wSum;

    // Strong Relativistic Doppler Beaming: approaching left (-X) brighter/whiter-blue, receding right (+X) dimmer/redder
    float doppler = clamp(-vLocalPos.x / max(r * uRadius, 0.001), -1.0, 1.0);
    float leftApproach = smoothstep(-0.08, 0.90, doppler);
    float rightRecede = smoothstep(-0.08, 0.90, -doppler);

    vec3 dopplerWhiteBlue = mix(vec3(1.0, 0.945, 0.816), vec3(0.918, 0.965, 1.0), 0.42); // #FFF1D0 / #EAF6FF
    vec3 dopplerRed = vec3(0.722, 0.227, 0.039); // #B83A0A

    float streakHighlights = mix(fineStreaks, nStreaks, smoothstep(1.15, 2.7, r));
    baseCol = mix(baseCol, max(baseCol, dopplerWhiteBlue), leftApproach * (0.24 + 0.32 * streakHighlights));
    baseCol = mix(baseCol, dopplerRed * 0.88, rightRecede * 0.80);

    float beamIntensity = mix(1.0, 1.28, leftApproach) * mix(1.0, 0.25, rightRecede);
    baseCol *= beamIntensity * uDiscBrightness * (1.0 + uDrainProgress * 0.35);
    baseCol += uFlareColor * uFlareIntensity * (wInner * 1.15 + wMain * 0.65);

    // Solid core opacity in 1.02..2.85R so front crossing completely occludes shadow/photon ring behind it
    float frontDiscOpacity = wInner * (0.95 + 0.05 * fineStreaks)
      + wMain * (0.96 + 0.04 * wideBand)
      + wOuter * outerErosion * 0.76;
    float alpha = clamp(frontDiscOpacity * mix(0.80, 1.0, leftApproach) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(baseCol, alpha);
  }
`

// Procedural deep-space stars behind 1.08R..3.35R warped radially outward (1 / r)
// and stretched tangentially into crisp curved Einstein-ring arcs around the shadow
const lensedStarsFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  vec3 starArcOctave(float ang, float rObs, float rSrc, float nAngCells, float nRadCells, float arcStretch, float threshold, float seedOffset) {
    float uAng = fract(ang / 6.2831853 + 1.0);
    float aCoord = uAng * nAngCells;
    float rCoord = rSrc * nRadCells;
    float ia = floor(aCoord);
    float ir = floor(rCoord);

    vec3 acc = vec3(0.0);
    for (int dy = -1; dy <= 1; dy++) {
      float cellR = ir + float(dy);
      for (int dx = -1; dx <= 1; dx++) {
        float rawA = ia + float(dx);
        float wrapA = mod(rawA + nAngCells, nAngCells);
        vec2 rnd = hash22(vec2(wrapA + seedOffset, cellR + seedOffset * 1.7));
        if (rnd.x > threshold) {
          vec2 jitter = hash22(vec2(wrapA * 1.9 + 5.1, cellR * 2.3 + 9.7));
          float starU = (rawA + 0.14 + 0.72 * jitter.x) / nAngCells;
          float starR = (cellR + 0.16 + 0.68 * jitter.y) / nRadCells;

          // Delicate razor-thin radial stroke stretched smoothly along tangent arc near the horizon
          float dR = rSrc - starR;
          float dAng = (starU - uAng) * 6.2831853 * max(rObs, 1.0);
          float d = length(vec2(dR / 0.0078, dAng / (0.011 * arcStretch)));
          float glow = exp(-d * d * 2.9);

          float twinkle = 0.86 + 0.14 * sin(uTime * (1.1 + jitter.x * 1.4) + jitter.y * 6.28);
          float bright = (0.42 + 0.68 * rnd.y) * twinkle;

          vec3 starCol = mix(vec3(0.945, 0.961, 0.976), vec3(0.729, 0.902, 0.992), jitter.x);
          starCol = mix(starCol, vec3(0.220, 0.741, 0.973), smoothstep(0.65, 0.95, rnd.y));
          starCol = mix(starCol, vec3(0.769, 0.710, 0.992), smoothstep(0.78, 0.98, jitter.y) * 0.60);

          acc = max(acc, starCol * glow * bright);
        }
      }
    }
    return acc;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-3.6R .. +3.6R]
    vec2 p = (vUv - vec2(0.5)) * 7.2;
    float r = length(p);
    if (r <= 1.03 || r >= 3.35) discard;

    // Smooth entry/exit across 1.08R -> 3.2R Einstein zone (no confetti clutter)
    float zoneMask = smoothstep(1.04, 1.12, r) * (1.0 - smoothstep(2.65, 3.30, r));
    if (zoneMask <= 0.004) discard;

    // Radial 1 / r deflection + fewer, longer delicate curved arcs close to the shadow returning to crisp points
    float rSrc = r - (0.62 / max(r, 1.08)) * smoothstep(1.03, 1.24, r);
    float ang = atan(p.y, p.x);
    float arcStretch = 1.0 + 13.5 * pow(smoothstep(2.95, 1.08, r), 1.85);

    vec3 stars = vec3(0.0);
    stars = max(stars, starArcOctave(ang, r, rSrc, 11.0, 2.5, arcStretch, 0.66, 1.9));
    stars = max(stars, starArcOctave(ang, r, rSrc, 17.0, 3.6, arcStretch * 0.92, 0.73, 5.4));

    vec3 col = stars * zoneMask * uOpacity;
    float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Layer 7: Tight Warm Orange Halo clamped strictly around accretion disc with pow(1.0 - r, 4.0)
// Keeps background sky purely deep navy-black (#02030A) with zero screen-wide brown haze
const outerHalosFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-5.3R .. +5.3R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 10.6;
    float r = length(p);
    if (r >= 5.2) discard;

    // Tight elliptical fit around the 75deg tilted accretion disc
    float rEllip = length(vec2(p.x * 0.96, p.y * 1.48));
    float rNorm = clamp((rEllip - 1.05) / 3.95, 0.0, 1.0);
    if (rNorm >= 1.0) discard;

    // Steep quartic falloff pow(1.0 - r, 4.0) keeps warm glow hugged tightly around the disc
    float innerMask = smoothstep(0.96, 1.28, r);
    float steepHalo = pow(1.0 - rNorm, 4.0) * innerMask * 0.13;
    vec3 warmCol = vec3(1.0, 0.541, 0.165); // #FF8A2A

    vec3 col = warmCol * steepHalo * uDiscBrightness;
    col += uFlareColor * (steepHalo * 0.85) * uFlareIntensity;

    float alpha = clamp(steepHalo * uOpacity, 0.0, 1.0);
    if (alpha <= 0.002) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// 180 inward-spiraling embers along tilted disc plane: #FF9A1F -> #FFF6E4, vanishing cleanly at R
const emberPointsVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform float uPixelRatio;
  uniform float uSpinSpeed;
  uniform float uDrainProgress;

  attribute float aAngle0;
  attribute float aSeed;
  attribute float aSpeed;
  attribute float aHeight;
  attribute float aSize;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    float life = fract(uTime * aSpeed * (1.0 + uDrainProgress * 0.8) + aSeed);
    // Spiral from 5.0R accelerating inward toward photon ring R
    float rNorm = mix(5.0, 1.01, pow(life, 0.82));
    float rad = rNorm * uRadius;

    // Increasing angular velocity inward + differential twist
    float theta = aAngle0 + uTime * (0.35 + aSeed * 0.25) * uSpinSpeed + 9.2 * (1.0 / rNorm);
    vec3 pos = vec3(
      cos(theta) * rad,
      sin(theta) * rad,
      aHeight * (1.0 - life * 0.85) * 0.16 * uRadius
    );

    vHeat = smoothstep(0.25, 0.92, life);
    // Fade in softly at 5R edge, vanish cleanly before hitting R (1.02R -> 1.0R)
    float spawnFade = smoothstep(0.0, 0.10, life);
    float vanishFade = 1.0 - smoothstep(0.91, 1.0, life);
    vAlpha = spawnFade * vanishFade * (0.55 + 0.45 * aSeed);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float distAtten = 22.0 / max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * (1.0 + vHeat * 0.35) * distAtten * uPixelRatio, 1.5, 11.0);
  }
`

const emberPointsFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    if (uOpacity <= 0.004 || vAlpha <= 0.004) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d >= 1.0) discard;

    float core = exp(-d * d * 6.5);
    vec3 orange = vec3(1.0, 0.604, 0.122);  // #FF9A1F
    vec3 whiteHot = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 col = mix(orange * 1.15, whiteHot * 1.65, vHeat) * uDiscBrightness;
    col += uFlareColor * uFlareIntensity;

    float alpha = clamp(core * vAlpha * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

export default function BlackHole() {
  const rootRef = useRef(null)
  const billboardRef = useRef(null)

  const shadowMatRef = useRef(null)
  const lensedStarsMatRef = useRef(null)
  const lensedArchMatRef = useRef(null)
  const photonRingsMatRef = useRef(null)
  const discMatRef = useRef(null)
  const halosMatRef = useRef(null)
  const embersMatRef = useRef(null)

  const contactPos = useMemo(() => STOP_BY_ID.contact.sectionPos, [])

  const resources = useMemo(() => {
    // Layer 1: Pure flat #000000 circular shadow (0 -> R)
    const shadowGeo = new THREE.CircleGeometry(R, 128)
    // Layer 1b: Perpendicular camera-aligned Lensed Accretion Arch behind the shadow (up to 2.65R)
    const lensedArchGeo = new THREE.PlaneGeometry(R * 5.6, R * 5.6)
    // Layer 2 & 3: Camera-facing quad covering up to 1.35R cleanly
    const photonRingsGeo = new THREE.PlaneGeometry(R * 2.7, R * 2.7)
    // Layer 4, 5, 6: Tilted accretion disc geometry touching photon ring cleanly (1.01R -> 4.05R)
    const discGeo = new THREE.RingGeometry(1.01 * R, 4.05 * R, 128, 3)
    // Gravitational star-bending quad covering 1.04R -> 3.45R behind shadow & disc
    const lensedStarsGeo = new THREE.PlaneGeometry(R * 7.2, R * 7.2)
    // Layer 7: Tight warm orange halo clamped around the disc (5.3R)
    const halosGeo = new THREE.PlaneGeometry(R * 10.6, R * 10.6)

    // Deterministic 180 inward-spiraling embers
    const dummyPos = new Float32Array(EMBER_COUNT * 3)
    const angles = new Float32Array(EMBER_COUNT)
    const seeds = new Float32Array(EMBER_COUNT)
    const speeds = new Float32Array(EMBER_COUNT)
    const heights = new Float32Array(EMBER_COUNT)
    const sizes = new Float32Array(EMBER_COUNT)

    let rng = 9283741
    const nextRand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0
      return rng / 4294967296
    }

    for (let i = 0; i < EMBER_COUNT; i++) {
      angles[i] = nextRand() * Math.PI * 2
      seeds[i] = nextRand()
      speeds[i] = 0.08 + nextRand() * 0.09
      heights[i] = (nextRand() - 0.5) * 2.0
      sizes[i] = 1.9 + nextRand() * 2.1
    }

    const embersGeo = new THREE.BufferGeometry()
    embersGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3))
    embersGeo.setAttribute('aAngle0', new THREE.BufferAttribute(angles, 1))
    embersGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    embersGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    embersGeo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1))
    embersGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    // Keep frustum bounding sphere generous so rotated GPU embers never frustum-cull prematurely
    embersGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), R * 6.0)

    const flareColorInit = new THREE.Color('#38bdf8')

    return {
      shadowGeo,
      lensedStarsGeo,
      lensedArchGeo,
      photonRingsGeo,
      discGeo,
      halosGeo,
      embersGeo,
      lensedStarsUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      lensedArchUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      photonUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      discUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uRadius: { value: R },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      halosUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
      },
      embersUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uRadius: { value: R },
        uPixelRatio: { value: 1 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
    }
  }, [])

  // Dispose all geometries & materials on unmount
  useEffect(() => {
    const sMat = shadowMatRef.current
    const lsMat = lensedStarsMatRef.current
    const laMat = lensedArchMatRef.current
    const pMat = photonRingsMatRef.current
    const dMat = discMatRef.current
    const hMat = halosMatRef.current
    const eMat = embersMatRef.current

    return () => {
      resources.shadowGeo.dispose()
      resources.lensedStarsGeo.dispose()
      resources.lensedArchGeo.dispose()
      resources.photonRingsGeo.dispose()
      resources.discGeo.dispose()
      resources.halosGeo.dispose()
      resources.embersGeo.dispose()

      sMat?.dispose()
      lsMat?.dispose()
      laMat?.dispose()
      pMat?.dispose()
      dMat?.dispose()
      hMat?.dispose()
      eMat?.dispose()
    }
  }, [resources])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const { act } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const visibility = THREE.MathUtils.smoothstep(u, 0.85, 0.96)
    const shouldRender = visibility > 0.004

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (!shouldRender) return

    if (billboardRef.current) {
      billboardRef.current.quaternion.copy(state.camera.quaternion)
    }

    const dpr = Math.min(state.viewport.dpr || 1, 1.5)
    const ctrl = blackHoleUniformsRef.current

    if (shadowMatRef.current) {
      shadowMatRef.current.opacity = visibility
    }
    if (lensedStarsMatRef.current) {
      lensedStarsMatRef.current.uniforms.uTime.value = time
      lensedStarsMatRef.current.uniforms.uOpacity.value = visibility
    }
    if (lensedArchMatRef.current) {
      const uni = lensedArchMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (photonRingsMatRef.current) {
      const uni = photonRingsMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (discMatRef.current) {
      const uni = discMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (halosMatRef.current) {
      const uni = halosMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
    }
    if (embersMatRef.current) {
      const uni = embersMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uPixelRatio.value = dpr
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
  })

  return (
    <group
      ref={rootRef}
      name="black-hole"
      position={contactPos}
      visible={false}
    >
      {/* Camera-aligned Shadow (0..R), Dual Photon Rings (R..1.06R) & Outer Halos (5.3R) */}
      <group ref={billboardRef}>
        {/* Gravitationally deflected & tangentially stretched Einstein-arc background stars (1.1R -> 3.2R) */}
        <mesh
          geometry={resources.lensedStarsGeo}
          position={[0, 0, -0.48]}
          renderOrder={0}
        >
          <shaderMaterial
            ref={lensedStarsMatRef}
            uniforms={resources.lensedStarsUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={lensedStarsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 7: Tight Warm Halo hugging disc behind shadow */}
        <mesh
          geometry={resources.halosGeo}
          position={[0, 0, -0.35]}
          renderOrder={1}
        >
          <shaderMaterial
            ref={halosMatRef}
            uniforms={resources.halosUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={outerHalosFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 1b: Camera-aligned Lensed Accretion Arch behind the #000000 shadow */}
        <mesh
          geometry={resources.lensedArchGeo}
          position={[0, 0, -0.06]}
          rotation={[0, 0, DISC_ROLL_RAD]}
          renderOrder={1}
        >
          <shaderMaterial
            ref={lensedArchMatRef}
            uniforms={resources.lensedArchUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={lensedArchFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 1: Pure flat #000000 event horizon disc (0..R), unlit with fog: false */}
        <mesh geometry={resources.shadowGeo} position={[0, 0, 0]} renderOrder={2}>
          <meshBasicMaterial
            ref={shadowMatRef}
            color="#000000"
            fog={false}
            transparent
            opacity={0}
            depthWrite
            toneMapped={false}
          />
        </mesh>

        {/* Layer 2 & 3: Photon ring rendered BEFORE tilted front disc so front plasma overlaps cleanly */}
        <mesh
          geometry={resources.photonRingsGeo}
          position={[0, 0, 0.015]}
          renderOrder={3}
        >
          <shaderMaterial
            ref={photonRingsMatRef}
            uniforms={resources.photonUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={photonRingsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Tilted 75° Accretion Disc (Layers 4, 5, 6) + 180 Inward-Spiraling Embers */}
      {/* -DISC_TILT_RAD brings front rim lower-front (+Z) so the top lensed arch rises clearly above */}
      <group rotation={[0, 0, DISC_ROLL_RAD]}>
        <group rotation={[-DISC_TILT_RAD, 0, 0]}>
          <mesh geometry={resources.discGeo} renderOrder={5}>
            <shaderMaterial
              ref={discMatRef}
              uniforms={resources.discUniforms}
              vertexShader={discVertexShader}
              fragmentShader={accretionDiscFragmentShader}
              transparent
              depthWrite={false}
              depthTest
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          <points geometry={resources.embersGeo} frustumCulled={false} renderOrder={6}>
            <shaderMaterial
              ref={embersMatRef}
              uniforms={resources.embersUniforms}
              vertexShader={emberPointsVertexShader}
              fragmentShader={emberPointsFragmentShader}
              transparent
              depthWrite={false}
              depthTest
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
        </group>
      </group>
    </group>
  )
}
