/**
 * Custom GLSL shaders for BookwormLens:
 * - Zero-distortion exact statue photograph in neutral white-marble monochrome
 * - Pure white lantern halo
 * - 3D volumetric Fresnel light cone
 * - Darkroom charcoal & oxblood backdrop mist
 */

export const STATUE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const STATUE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uLanternUv;
  uniform vec2 uPointerUv;
  uniform float uIgnition;
  uniform float uFlicker;
  uniform float uRevealRadius;
  uniform float uBottomFade;
  uniform float uOpacity;
  uniform float uAspect;

  varying vec2 vUv;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < 0.02) discard;

    // Convert statue stone tone to pure neutral white-marble monochrome (zero gold/yellow cast)
    // while preserving 100% of the photographic detail, shading, and texture.
    float lum = dot(tex.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 marble = vec3(lum) * vec3(0.96, 0.98, 1.0);

    // Aspect-corrected vector from fragment to Diogenes' lantern.
    vec2 toLantern = uLanternUv - vUv;
    toLantern.x *= uAspect;
    float dist = length(toLantern);

    // Expanding light wave during the < 2.5s opening ignition.
    float revealMask = smoothstep(uRevealRadius, max(0.01, uRevealRadius - 0.45), dist);

    // Smooth pure-white studio illumination from the lantern + subtle pointer light.
    float lanternFalloff = 1.0 / (1.0 + 1.45 * dist * dist);

    vec2 toPointer = uPointerUv - vUv;
    toPointer.x *= uAspect;
    float pDist = length(toPointer);
    float pointerFalloff = 1.0 / (1.0 + 3.2 * pDist * pDist);

    float lightIntensity =
      (0.34 + 0.78 * lanternFalloff * uFlicker + 0.22 * pointerFalloff) * uIgnition;

    // Soft photographic highlight rolloff so white marble never clips to flat white.
    vec3 lit = marble * lightIntensity;
    lit = lit / (1.0 + lit * 0.22);

    lit = mix(vec3(0.0), lit, revealMask * smoothstep(0.0, 0.08, uIgnition));

    // Fade lower pedestal/edge cleanly into #000000 and apply scene opacity.
    float bottomMask = uBottomFade > 0.001 ? smoothstep(0.0, uBottomFade, vUv.y) : 1.0;
    float finalAlpha = tex.a * bottomMask * uOpacity;
    lit *= bottomMask * uOpacity;

    gl_FragColor = vec4(lit, finalAlpha);
  }
`

export const LANTERN_HALO_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const LANTERN_HALO_FRAGMENT_SHADER = /* glsl */ `
  uniform float uIgnition;
  uniform float uFlicker;

  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float d = length(centered);
    if (d > 1.0) discard;

    float core = exp(-d * 8.5) * 0.48;
    float halo = exp(-d * 3.1) * 0.22;
    float scatter = smoothstep(1.0, 0.0, d) * 0.06;

    vec3 pureWhite = vec3(1.0, 1.0, 1.0);
    vec3 silverMist = vec3(0.863, 0.886, 0.91); // #DCE2E8

    vec3 col = (pureWhite * core + silverMist * (halo + scatter)) * uFlicker;
    float alpha = clamp((core + halo + scatter) * uIgnition, 0.0, 1.0);

    gl_FragColor = vec4(col, alpha);
  }
`

export const LIGHT_BEAM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`

export const LIGHT_BEAM_FRAGMENT_SHADER = /* glsl */ `
  uniform float uIgnition;
  uniform float uFlicker;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    // Fresnel edge softness so the 3D cone dissolves gently with zero hard silhouette.
    float fresnel = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), 1.85);
    // Apex of ConeGeometry is at vUv.y = 1.0; base is at vUv.y = 0.0.
    float verticalFade = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.88, vUv.y);

    vec3 beamColor = vec3(0.92, 0.95, 1.0);
    float alpha = fresnel * verticalFade * 0.17 * uFlicker * uIgnition;

    gl_FragColor = vec4(beamColor, clamp(alpha, 0.0, 1.0));
  }
`

export const MOSS_FOG_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export const MOSS_FOG_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIgnition;
  uniform float uOxbloodMix;
  uniform vec2 uLanternScreen;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    vec2 p = vUv * vec2(3.2, 2.2) + vec2(uTime * 0.018, -uTime * 0.01);
    float f = noise(p) * 0.6 + noise(p * 2.1 - vec2(uTime * 0.025, 0.0)) * 0.4;

    // Vignette keeps outer edges pure #000000.
    float vignette = smoothstep(0.95, 0.15, length(vUv - 0.5));
    float distLantern = length(vUv - uLanternScreen);
    float whiteScatter = exp(-distLantern * 3.0) * 0.16;

    vec3 charcoalMist = vec3(0.06, 0.065, 0.075);
    vec3 silverScatter = vec3(0.88, 0.91, 0.95);
    vec3 oxblood = vec3(0.478, 0.055, 0.086); // #7A0E16

    vec3 darkCol =
      (charcoalMist * (0.65 * f * vignette) + silverScatter * (whiteScatter * (0.4 + 0.6 * f))) *
      uIgnition;
    vec3 oxbloodCol = oxblood * (0.68 + 0.32 * vignette) * (0.9 + 0.1 * f);

    gl_FragColor = vec4(mix(darkCol, oxbloodCol, uOxbloodMix), 1.0);
  }
`
