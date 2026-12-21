import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const INTRO_TOTAL_SEC = 9.4;
const BLAST_TIME = 5.22;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const easeInCubic = (t) => t * t * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

// Equirectangular UV-matched Three.js SphereGeometry coordinates
function latLonToVec3(lat, lon, radius) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -(radius * Math.sin(phi) * Math.cos(theta)),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

const HUB_COORDS = [
  [40.7, -74.0],   // New York
  [51.5, -0.1],    // London
  [28.6, 77.2],    // Delhi
  [35.7, 139.7],   // Tokyo
  [1.3, 103.8],    // Singapore
  [-33.9, 151.2],  // Sydney
  [-23.5, -46.6],  // Sao Paulo
  [30.0, 31.2],    // Cairo
  [52.5, 13.4],    // Berlin
  [25.2, 55.3],    // Dubai
  [37.8, -122.4],  // San Francisco
  [6.5, 3.4],      // Lagos
  [37.5, 127.0],   // Seoul
  [22.6, 88.4]     // Kolkata
];

const ARC_PAIRS = [
  [0, 1], [1, 8], [8, 7], [7, 9], [9, 2], [2, 13], [13, 4],
  [4, 3], [3, 12], [4, 5], [1, 11], [11, 6], [6, 0], [0, 10]
];

const NOISE_GLSL = /* glsl */ `
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.04 + vec3(11.3, 7.1, 3.7);
      a *= 0.5;
    }
    return v;
  }
`;

// --- Screen-Space Cinema Post-Pass: Shock Refraction, Chromatic Aberration, 2-Stage Flash, Lens Bokeh & Film Grain ---
const BlastPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uBlastWave: { value: 0 },
    uBlastAmp: { value: 0 },
    uFlashWhite: { value: 0 },
    uFlashAqua: { value: 0 },
    uLensGlint: { value: 0 },
    uAspect: { value: 1.77 },
    uGrain: { value: 0.022 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uBlastWave;
    uniform float uBlastAmp;
    uniform float uFlashWhite;
    uniform float uFlashAqua;
    uniform float uLensGlint;
    uniform float uAspect;
    uniform float uGrain;
    varying vec2 vUv;

    float rand2(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      vec2 aspectVec = vec2(centered.x * uAspect, centered.y);
      float dist = length(aspectVec);
      vec2 dir = dist > 0.0001 ? normalize(centered) : vec2(0.0);

      // Expanding primary & secondary shockwave UV refraction ripples
      float wave1 = uBlastWave * 1.48;
      float wave2 = max(0.0, uBlastWave - 0.14) * 1.32;
      float band1 = exp(-pow((dist - wave1) * 9.0, 2.0));
      float band2 = exp(-pow((dist - wave2) * 12.0, 2.0)) * 0.6;
      float ripple = (sin((dist - wave1) * 38.0) * band1 + sin((dist - wave2) * 28.0) * band2) * uBlastAmp * 0.036;
      vec2 uv = vUv - dir * ripple;

      // Radial chromatic aberration (RGB split) tied directly to shock front
      float ca = (0.002 + (band1 + band2) * 0.032 + dist * 0.011) * uBlastAmp;
      vec2 uvR = clamp(uv + dir * ca, 0.0, 1.0);
      vec2 uvG = clamp(uv, 0.0, 1.0);
      vec2 uvB = clamp(uv - dir * ca, 0.0, 1.0);

      vec3 col = vec3(
        texture2D(tDiffuse, uvR).r,
        texture2D(tDiffuse, uvG).g,
        texture2D(tDiffuse, uvB).b
      );

      // Luminous shock-edge dispersion shimmer
      col += vec3(0.45, 1.0, 0.88) * band1 * uBlastAmp * 0.28;
      col += vec3(0.22, 0.72, 1.0) * band2 * uBlastAmp * 0.22;

      // Subtle optical lens ghost bokeh discs during intense core flash
      if (uLensGlint > 0.005) {
        float g1 = exp(-pow(max(0.0001, length(aspectVec - vec2(0.26, -0.14)) * 10.5), 2.0));
        float g2 = exp(-pow(max(0.0001, length(aspectVec - vec2(-0.34, 0.19)) * 7.2), 2.0));
        float g3 = exp(-pow(max(0.0001, length(aspectVec - vec2(0.52, -0.28)) * 16.0), 2.0));
        col += (vec3(0.2, 0.95, 0.75) * g1 * 0.35 + vec3(0.28, 0.72, 1.0) * g2 * 0.22 + vec3(1.0, 0.9, 0.65) * g3 * 0.28) * uLensGlint;
      }

      // 2-stage supernova flash: pure incandescent white core -> electric emerald-cyan bloom wash
      float centerCore = exp(-dist * 1.45);
      col += vec3(1.0, 0.99, 0.97) * uFlashWhite * (0.45 + 0.85 * centerCore);
      col += mix(vec3(0.08, 0.72, 0.62), vec3(0.42, 1.0, 0.92), centerCore) * uFlashAqua;

      // Cinema vignette
      float vig = smoothstep(1.42, 0.32, dist);
      col *= mix(0.62, 1.0, vig);

      // Subtle organic film grain prevents banding on dark obsidian gradients
      float grain = (rand2(vUv + fract(uTime * 0.41)) - 0.5) * uGrain;
      col += grain;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `
};

export default function SupernovaIntroScene({
  onTimeUpdate,
  onPhaseChange,
  onWebGLFailed,
  debugSeekSec = null
}) {
  const mountRef = useRef(null);
  const timeCbRef = useRef(onTimeUpdate);
  const phaseCbRef = useRef(onPhaseChange);
  const failCbRef = useRef(onWebGLFailed);
  const seekRef = useRef(debugSeekSec);

  useEffect(() => { timeCbRef.current = onTimeUpdate; }, [onTimeUpdate]);
  useEffect(() => { phaseCbRef.current = onPhaseChange; }, [onPhaseChange]);
  useEffect(() => { failCbRef.current = onWebGLFailed; }, [onWebGLFailed]);
  useEffect(() => { seekRef.current = debugSeekSec; }, [debugSeekSec]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
    } catch {
      failCbRef.current?.();
      return undefined;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const isMobile = width < 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);

    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.setClearColor(0x010206, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#010206');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 240);
    camera.position.set(0, 0, 12.8);

    // Physical environment reflections for brushed titanium rings & azimuth ticks
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.035);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(dpr);
    composer.setSize(width, height);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.72,
      0.5,
      0.42
    );
    const blastPass = new ShaderPass(BlastPostShader);
    blastPass.uniforms.uAspect.value = width / Math.max(1, height);
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(blastPass);
    composer.addPass(outputPass);

    const disposables = [envRT];
    const track = (obj) => {
      if (obj) disposables.push(obj);
      return obj;
    };

    const sunDirWorld = new THREE.Vector3(0.76, 0.36, 0.54).normalize();

    // Lighting for metallic titanium rings & specular kicks
    const ambLight = new THREE.AmbientLight('#7ae5c4', 0.38);
    const sunKey = new THREE.DirectionalLight('#fff8eb', 3.0);
    sunKey.position.copy(sunDirWorld).multiplyScalar(14);
    const emeraldRim = new THREE.DirectionalLight('#10b981', 2.8);
    emeraldRim.position.set(-9, -3.5, -5);
    const cyanBack = new THREE.PointLight('#38bdf8', 3.6, 52);
    cyanBack.position.set(-5, 4.5, -3.8);
    const coreLight = new THREE.PointLight('#b8ffea', 0, 46);
    coreLight.position.set(0, 0, 2.5);
    scene.add(ambLight, sunKey, emeraldRim, cyanBack, coreLight);

    // --- 1. Deep-Space Animated FBM Nebula Dome ---
    const nebulaGeo = track(new THREE.SphereGeometry(135, 36, 26));
    const nebulaMat = track(new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uEnergy: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${NOISE_GLSL}
        uniform float uTime;
        uniform float uEnergy;
        varying vec3 vDir;
        void main() {
          vec3 p = vDir * 2.5 + vec3(uTime * 0.02, -uTime * 0.014, uTime * 0.018);
          float n1 = fbm(p);
          float n2 = fbm(p * 2.0 + vec3(n1 * 1.4));
          float wisps = smoothstep(0.34, 0.9, n2);
          float band = exp(-pow(abs(vDir.y + 0.12 * sin(vDir.x * 2.4)) * 3.1, 2.0));

          vec3 voidCol = vec3(0.003, 0.008, 0.022);
          vec3 sapphire = vec3(0.016, 0.068, 0.19);
          vec3 emerald = vec3(0.012, 0.165, 0.14);
          vec3 flare = vec3(0.08, 0.48, 0.39);

          vec3 col = voidCol;
          col = mix(col, sapphire, wisps * (0.45 + band * 0.45));
          col += emerald * pow(max(0.0001, n1), 2.1) * (0.48 + band * 0.38 + uEnergy * 0.95);
          col += flare * pow(max(0.0001, wisps), 2.8) * (0.14 + uEnergy * 1.05);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    }));
    scene.add(new THREE.Mesh(nebulaGeo, nebulaMat));

    // --- 2. Crisp Multi-Spectral Starfield ---
    const starCount = isMobile ? 1200 : 2800;
    const starPos = new Float32Array(starCount * 3);
    const starSize = new Float32Array(starCount);
    const starCol = new Float32Array(starCount * 3);
    const starPhase = new Float32Array(starCount);
    const starPalette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#d1fae5'),
      new THREE.Color('#bae6fd'),
      new THREE.Color('#e2e8f0'),
      new THREE.Color('#fef3c7')
    ];
    for (let i = 0; i < starCount; i += 1) {
      const r = 30 + Math.random() * 76;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPos[i * 3 + 2] = r * Math.cos(phi);
      starSize[i] = 0.75 + Math.pow(Math.random(), 2.8) * 3.8;
      const c = starPalette[i % starPalette.length];
      starCol[i * 3] = c.r;
      starCol[i * 3 + 1] = c.g;
      starCol[i * 3 + 2] = c.b;
      starPhase[i] = Math.random() * Math.PI * 2;
    }
    const starGeo = track(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(starCol, 3));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
    const starMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uPixelRatio: { value: dpr } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute vec3 aColor;
        attribute float aPhase;
        varying vec3 vColor;
        varying float vTwinkle;
        uniform float uTime;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          vTwinkle = 0.6 + 0.4 * sin(uTime * 2.4 + aPhase);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (56.0 / max(10.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float core = exp(-d * d * 32.0);
          float glow = pow(max(0.0001, 1.0 - d * 2.0), 2.2);
          gl_FragColor = vec4(vColor * (glow * 0.8 + core * 0.8) * vTwinkle, glow);
        }
      `
    }));
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // --- 3. Hyperdrive Warp Streaks ---
    const warpCount = isMobile ? 260 : 580;
    const warpData = [];
    const warpPos = new Float32Array(warpCount * 2 * 3);
    const warpCol = new Float32Array(warpCount * 2 * 3);
    for (let i = 0; i < warpCount; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 2.4 + Math.random() * 17.5;
      const z = -64 + Math.random() * 88;
      const speed = 11 + Math.random() * 26;
      const tint = i % 3 === 0 ? [0.78, 0.96, 1.0] : i % 3 === 1 ? [0.55, 1.0, 0.85] : [0.95, 0.98, 1.0];
      warpData.push({ ang, rad, z, speed });
      const idx = i * 6;
      warpCol[idx] = tint[0] * 0.1; warpCol[idx + 1] = tint[1] * 0.22; warpCol[idx + 2] = tint[2] * 0.28;
      warpCol[idx + 3] = tint[0]; warpCol[idx + 4] = tint[1]; warpCol[idx + 5] = tint[2];
    }
    const warpGeo = track(new THREE.BufferGeometry());
    warpGeo.setAttribute('position', new THREE.BufferAttribute(warpPos, 3));
    warpGeo.setAttribute('color', new THREE.BufferAttribute(warpCol, 3));
    const warpMat = track(new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    scene.add(new THREE.LineSegments(warpGeo, warpMat));

    // --- 4. Real NASA Photorealistic Earth Textures (with Water Specular Mask!) ---
    const texLoader = new THREE.TextureLoader();
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const loadTex = (url, isColor = true) => {
      const t = texLoader.load(url);
      t.anisotropy = maxAniso;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return track(t);
    };
    const dayTex = loadTex('/brand/earth/earth-day.jpg', true);
    const nightTex = loadTex('/brand/earth/earth-night.jpg', true);
    const waterTex = loadTex('/brand/earth/earth-water.png', false);
    const cloudTex = loadTex('/brand/earth/earth-clouds.png', true);

    // --- 5. Hero Earth with True Day/Night Terminator, Specular Oceans & Live News Arcs ---
    const heroGroup = new THREE.Group();
    scene.add(heroGroup);

    const globeRadius = 1.5;
    const globeGeo = track(new THREE.SphereGeometry(globeRadius, isMobile ? 56 : 96, isMobile ? 56 : 96));
    const earthCustomMat = track(new THREE.ShaderMaterial({
      uniforms: {
        uDayTex: { value: dayTex },
        uNightTex: { value: nightTex },
        uWaterTex: { value: waterTex },
        uSunDir: { value: sunDirWorld },
        uOverload: { value: 0 },
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uDayTex;
        uniform sampler2D uNightTex;
        uniform sampler2D uWaterTex;
        uniform vec3 uSunDir;
        uniform float uOverload;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);

          float ndotl = dot(N, L);
          float dayFactor = smoothstep(-0.22, 0.3, ndotl);
          float waterMask = texture2D(uWaterTex, vUv).r;

          vec3 dayColor = texture2D(uDayTex, vUv).rgb;
          vec3 nightColor = texture2D(uNightTex, vUv).rgb;

          // Rich sunlit ocean + matte continent balance
          float diffuse = max(0.08, ndotl * 0.96 + 0.14);
          vec3 litDay = dayColor * diffuse * 1.18;

          // Crisp liquid-glass specular sun glint ONLY on oceans!
          float spec = pow(max(0.0001, dot(N, H)), 64.0) * waterMask * smoothstep(-0.05, 0.25, ndotl);
          litDay += vec3(0.95, 0.98, 1.0) * spec * 1.25;

          // Golden-amber city lights shining sharply ONLY on the night hemisphere
          float nightMask = 1.0 - smoothstep(-0.24, 0.18, ndotl);
          float twinkle = 0.94 + 0.06 * sin(uTime * 3.5 + vUv.x * 90.0 + vUv.y * 55.0);
          vec3 cityGlow = nightColor * vec3(1.18, 0.88, 0.56) * (0.28 + 1.85 * nightMask) * twinkle;

          // Subtle Rayleigh emerald-cyan sunset along day/night terminator
          float terminator = exp(-pow(ndotl * 5.0, 2.0));
          vec3 termGlow = mix(vec3(0.08, 0.82, 0.62), vec3(0.96, 0.62, 0.26), 0.28) * terminator * 0.34;

          // Delicate grazing atmospheric Fresnel rim across entire planet
          float fres = pow(max(0.0001, 1.0 - max(0.0, dot(N, V))), 3.1);
          vec3 rimCol = mix(vec3(0.08, 0.85, 0.68), vec3(0.32, 0.78, 1.0), 0.45);
          vec3 rim = rimCol * fres * (0.72 + dayFactor * 0.45 + uOverload * 1.4);

          // Subtle latitude/longitude intelligence scan sweep during energy buildup
          float scan = exp(-pow((fract(vUv.y - uTime * 0.22) - 0.5) * 28.0, 2.0)) * uOverload * 0.35;
          vec3 col = mix(vec3(0.008, 0.018, 0.036), litDay, dayFactor) + cityGlow + termGlow + rim + vec3(0.25, 1.0, 0.82) * scan;

          // Core superheated glow right before supernova blast
          col = mix(col, col * 1.45 + vec3(0.32, 1.0, 0.86) * 0.55, uOverload * uOverload * 0.7);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    }));
    const earthMesh = new THREE.Mesh(globeGeo, earthCustomMat);
    earthMesh.rotation.y = -1.65;
    heroGroup.add(earthMesh);

    // Real swirling NASA RGBA clouds
    const cloudGeo = track(new THREE.SphereGeometry(globeRadius * 1.019, isMobile ? 40 : 64, isMobile ? 40 : 64));
    const cloudMat = track(new THREE.MeshBasicMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    }));
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    earthMesh.add(cloudMesh);

    // Live Global News Network Geodesic Arcs (attached to earthMesh so they lock onto real cities!)
    const arcItems = [];
    const hubDotGeo = track(new THREE.SphereGeometry(0.036, 12, 12));
    const packetGeo = track(new THREE.SphereGeometry(0.032, 10, 10));
    const hubDotMat = track(new THREE.MeshBasicMaterial({
      color: '#a7f3d0',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending
    }));
    HUB_COORDS.forEach(([lat, lon]) => {
      const m = new THREE.Mesh(hubDotGeo, hubDotMat);
      m.position.copy(latLonToVec3(lat, lon, globeRadius + 0.018));
      earthMesh.add(m);
    });
    ARC_PAIRS.forEach(([aIdx, bIdx], idx) => {
      const [latA, lonA] = HUB_COORDS[aIdx];
      const [latB, lonB] = HUB_COORDS[bIdx];
      const pA = latLonToVec3(latA, lonA, globeRadius + 0.018);
      const pB = latLonToVec3(latB, lonB, globeRadius + 0.018);
      const mid = pA.clone().add(pB).multiplyScalar(0.5);
      const lift = globeRadius + 0.22 + pA.distanceTo(pB) * 0.22;
      mid.normalize().multiplyScalar(lift);
      const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
      const lineGeo = track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(44)));
      const lineMat = track(new THREE.LineBasicMaterial({
        color: idx % 2 === 0 ? '#34d399' : '#38bdf8',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      earthMesh.add(new THREE.Line(lineGeo, lineMat));

      const pktMat = track(new THREE.MeshBasicMaterial({
        color: idx % 3 === 0 ? '#fde68a' : '#ecfdf5',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending
      }));
      const pkt = new THREE.Mesh(packetGeo, pktMat);
      earthMesh.add(pkt);
      arcItems.push({ curve, lineMat, pkt, pktMat, speed: 0.42 + (idx % 4) * 0.11, offset: idx * 0.17 });
    });

    // Dual-layer outer Rayleigh atmospheric corona
    const atmosGeo = track(new THREE.SphereGeometry(globeRadius * 1.16, 60, 60));
    const atmosMat = track(new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uOverload: { value: 0 }, uIntensity: { value: 1.3 } },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOverload;
        uniform float uIntensity;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float rim = pow(max(0.0001, clamp(0.71 - dot(vNormal, vView), 0.0, 1.0)), 2.55);
          vec3 cool = mix(vec3(0.05, 0.92, 0.68), vec3(0.18, 0.72, 1.0), 0.48);
          vec3 col = mix(cool, vec3(0.95, 1.0, 0.98), uOverload);
          gl_FragColor = vec4(col * rim * uIntensity, rim);
        }
      `
    }));
    heroGroup.add(new THREE.Mesh(atmosGeo, atmosMat));

    // Critical-mass FBM plasma crackle shell wrapping Earth right before blast
    const plasmaGeo = track(new THREE.SphereGeometry(globeRadius * 1.055, 56, 56));
    const plasmaMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uHeat: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vPos = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        ${NOISE_GLSL}
        uniform float uTime;
        uniform float uHeat;
        varying vec3 vPos;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float n = fbm(normalize(vPos) * 4.8 + vec3(uTime * 1.5, -uTime * 1.0, uTime * 1.2));
          float ridge = pow(max(0.0001, smoothstep(0.45, 0.78, n)), 1.65);
          float fres = pow(max(0.0001, 1.0 - max(0.0, dot(vNormal, vView))), 1.7);
          float alpha = (ridge * 1.45 + fres * 0.55) * uHeat;
          vec3 col = mix(vec3(0.08, 1.0, 0.74), vec3(1.0, 1.0, 1.0), clamp(ridge * uHeat * 1.45, 0.0, 1.0));
          gl_FragColor = vec4(col * alpha * 1.9, clamp(alpha, 0.0, 1.0));
        }
      `
    }));
    heroGroup.add(new THREE.Mesh(plasmaGeo, plasmaMat));

    // Incandescent singularity seed + Arri-Alexa optical 4-ray diffraction glint (Act I!)
    const seedGeo = track(new THREE.SphereGeometry(0.95, 32, 32));
    const seedMat = track(new THREE.MeshBasicMaterial({
      color: '#ecfff9',
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const seedCore = new THREE.Mesh(seedGeo, seedMat);
    heroGroup.add(seedCore);

    const glintGeo = track(new THREE.PlaneGeometry(11, 11));
    const glintMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv - 0.5;
          float r = length(p);
          float core = exp(-r * r * 140.0) * 2.2;
          // Crisp compact optical lens cross-star (no screen-spanning bar!)
          float hRay = exp(-abs(p.y) * 58.0) * exp(-abs(p.x) * 4.8);
          float vRay = exp(-abs(p.x) * 64.0) * exp(-abs(p.y) * 7.2);
          float diag = (exp(-abs(p.x + p.y) * 62.0) + exp(-abs(p.x - p.y) * 62.0)) * exp(-r * 7.0) * 0.45;
          float lum = (core + hRay * 1.15 + vRay * 0.72 + diag) * uOpacity;
          vec3 col = mix(vec3(0.18, 0.92, 0.76), vec3(1.0, 1.0, 1.0), clamp(core * 0.75, 0.0, 1.0));
          col += vec3(0.15, 0.58, 1.0) * hRay * 0.35 * (0.9 + 0.1 * sin(uTime * 4.0));
          gl_FragColor = vec4(col * lum, clamp(lum, 0.0, 1.0));
        }
      `
    }));
    const glintPlane = new THREE.Mesh(glintGeo, glintMat);
    scene.add(glintPlane);

    // --- 6. Sculpted Precision Titanium Gimbal Rings + Azimuth Ticks + Comet-Tail Beacons ---
    const ringAGeo = track(new THREE.TorusGeometry(2.14, 0.056, 28, 160));
    const ringAMat = track(new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      metalness: 0.98,
      roughness: 0.11,
      emissive: '#10b981',
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0
    }));
    const ringA = new THREE.Mesh(ringAGeo, ringAMat);
    ringA.rotation.set(Math.PI / 2.25, -0.34, 0);
    heroGroup.add(ringA);

    // Animated traveling energy-pulse collar riding Ring A
    const collarGeo = track(new THREE.TorusGeometry(2.24, 0.018, 14, 160));
    const collarMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float pulse1 = pow(max(0.0001, sin((vUv.x - uTime * 0.45) * 6.28318 * 2.0) * 0.5 + 0.5), 6.0);
          float pulse2 = pow(max(0.0001, sin((vUv.x + uTime * 0.32) * 6.28318) * 0.5 + 0.5), 4.0);
          vec3 col = mix(vec3(0.06, 0.92, 0.65), vec3(0.45, 0.9, 1.0), pulse2);
          float a = (0.14 + pulse1 * 1.15 + pulse2 * 0.55) * uOpacity;
          gl_FragColor = vec4(col * a * 1.65, clamp(a, 0.0, 1.0));
        }
      `
    }));
    ringA.add(new THREE.Mesh(collarGeo, collarMat));

    // Precision 72-tick metallic radial azimuth instrument ring (InstancedMesh!)
    const tickCount = 72;
    const tickGeo = track(new THREE.BoxGeometry(0.016, 0.088, 0.012));
    const tickMat = track(new THREE.MeshStandardMaterial({
      color: '#d1fae5',
      metalness: 0.9,
      roughness: 0.2,
      emissive: '#34d399',
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0
    }));
    const tickInst = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < tickCount; i += 1) {
      const a = (i / tickCount) * Math.PI * 2;
      const major = i % 6 === 0;
      dummy.position.set(Math.cos(a) * 2.38, Math.sin(a) * 2.38, 0);
      dummy.rotation.set(0, 0, a - Math.PI / 2);
      dummy.scale.set(major ? 1.5 : 0.85, major ? 1.85 : 0.9, 1);
      dummy.updateMatrix();
      tickInst.setMatrixAt(i, dummy.matrix);
    }
    tickInst.instanceMatrix.needsUpdate = true;
    ringA.add(tickInst);

    // Secondary blazing emerald plasma ring
    const ringBGeo = track(new THREE.TorusGeometry(2.58, 0.022, 16, 160));
    const ringBMat = track(new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const ringB = new THREE.Mesh(ringBGeo, ringBMat);
    ringB.rotation.set(Math.PI / 2.8, 0.42, 0.2);
    heroGroup.add(ringB);

    // Outer ultra-sharp cyan gimbal ring
    const ringCGeo = track(new THREE.TorusGeometry(2.92, 0.012, 12, 160));
    const ringCMat = track(new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const ringC = new THREE.Mesh(ringCGeo, ringCMat);
    ringC.rotation.set(Math.PI / 3.4, -0.62, -0.15);
    heroGroup.add(ringC);

    // Twin comet-tail satellites riding Ring A & Ring B
    const makeCometBeacon = (ringMesh, radius, headColor, tailColor) => {
      const head = new THREE.Mesh(
        track(new THREE.SphereGeometry(0.088, 16, 16)),
        track(new THREE.MeshBasicMaterial({ color: headColor }))
      );
      ringMesh.add(head);
      const segs = 20;
      const tPos = new Float32Array(segs * 3);
      const tCol = new Float32Array(segs * 3);
      const tc = new THREE.Color(tailColor);
      for (let i = 0; i < segs; i += 1) {
        const fade = Math.pow(1 - i / (segs - 1), 2.1);
        tCol[i * 3] = tc.r * fade;
        tCol[i * 3 + 1] = tc.g * fade;
        tCol[i * 3 + 2] = tc.b * fade;
      }
      const tGeo = track(new THREE.BufferGeometry());
      tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
      tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
      const tMat = track(new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      ringMesh.add(new THREE.Line(tGeo, tMat));
      return {
        update(angle, dir, opacity) {
          head.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
          tMat.opacity = opacity;
          const arr = tGeo.attributes.position.array;
          for (let i = 0; i < segs; i += 1) {
            const a = angle - dir * i * 0.065;
            arr[i * 3] = Math.cos(a) * radius;
            arr[i * 3 + 1] = Math.sin(a) * radius;
            arr[i * 3 + 2] = 0;
          }
          tGeo.attributes.position.needsUpdate = true;
        }
      };
    };
    const cometA = makeCometBeacon(ringA, 2.14, '#ecfdf5', '#34d399');
    const cometB = makeCometBeacon(ringB, 2.58, '#e0f2fe', '#38bdf8');

    // --- 7. 3D Electric Plasma Arcs / Lightning Bolts (Critical Mass 3.3s -> 5.22s!) ---
    const boltCount = isMobile ? 6 : 10;
    const boltSegs = 12;
    const bolts = [];
    for (let i = 0; i < boltCount; i += 1) {
      const bPos = new Float32Array(boltSegs * 3);
      const bGeo = track(new THREE.BufferGeometry());
      bGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
      const bMat = track(new THREE.LineBasicMaterial({
        color: i % 2 === 0 ? '#a7f3d0' : '#7dd3fc',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      const line = new THREE.Line(bGeo, bMat);
      line.visible = false;
      heroGroup.add(line);
      bolts.push({
        line, bGeo, bMat,
        theta: (i / boltCount) * Math.PI * 2,
        tilt: (Math.random() - 0.5) * 1.4,
        phase: Math.random() * 50
      });
    }

    // --- 8. Volumetric Organic 32-Shaft God-Ray Burst Plane ---
    const raysGeo = track(new THREE.PlaneGeometry(38, 38));
    const raysMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uStrength: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          float ang = atan(p.y, p.x);
          float shafts = 0.0;
          shafts += pow(max(0.0001, abs(sin(ang * 8.0 + uTime * 0.42))), 8.0) * 0.85;
          shafts += pow(max(0.0001, abs(sin(ang * 15.0 - uTime * 0.34))), 10.0) * 0.65;
          shafts += pow(max(0.0001, abs(sin(ang * 29.0 + uTime * 0.58))), 14.0) * 0.45;
          float core = exp(-r * r * 17.0) * 1.65;
          float falloff = exp(-r * 2.45) * (1.0 - smoothstep(0.76, 1.0, r));
          float lum = (shafts * falloff * 0.85 + core) * uStrength;
          vec3 col = mix(vec3(0.08, 0.94, 0.72), vec3(1.0, 1.0, 0.98), clamp(core * 0.85, 0.0, 1.0));
          col = mix(col, vec3(0.24, 0.76, 1.0), 0.3 * sin(ang * 5.0 + 1.1) + 0.22);
          gl_FragColor = vec4(col * lum, clamp(lum, 0.0, 1.0));
        }
      `
    }));
    const raysPlane = new THREE.Mesh(raysGeo, raysMat);
    scene.add(raysPlane);

    // --- 9. Gravity-Suction Infall Particles ---
    const infallCount = isMobile ? 320 : 780;
    const infallSeed = [];
    const infallPos = new Float32Array(infallCount * 3);
    for (let i = 0; i < infallCount; i += 1) {
      infallSeed.push({
        angle: Math.random() * Math.PI * 2,
        phi: Math.acos(2 * Math.random() - 1),
        dist: 3.4 + Math.random() * 9.5,
        speed: 0.55 + Math.random() * 0.95,
        offset: Math.random()
      });
    }
    const infallGeo = track(new THREE.BufferGeometry());
    infallGeo.setAttribute('position', new THREE.BufferAttribute(infallPos, 3));
    const infallMat = track(new THREE.PointsMaterial({
      color: '#6ee7b7',
      size: isMobile ? 0.09 : 0.115,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const infallPoints = new THREE.Points(infallGeo, infallMat);
    scene.add(infallPoints);

    // --- 10. ACT IV SUPERNOVA BLAST: 3 Turbulent Fireball Shells + Mach Rings ---
    const makeShockShell = (colorA, colorB, dispAmp) => {
      const geo = track(new THREE.SphereGeometry(1, 64, 44));
      const mat = track(new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uColorA: { value: new THREE.Color(colorA) },
          uColorB: { value: new THREE.Color(colorB) },
          uDispAmp: { value: dispAmp }
        },
        vertexShader: /* glsl */ `
          ${NOISE_GLSL}
          uniform float uTime;
          uniform float uDispAmp;
          varying vec3 vNormal;
          varying vec3 vView;
          varying float vN;
          void main() {
            float n = fbm(position * 2.4 + vec3(uTime * 0.95));
            vN = n;
            vec3 displaced = position * (0.92 + n * uDispAmp);
            vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
            vNormal = normalize(normalMatrix * normal);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec3 vNormal;
          varying vec3 vView;
          varying float vN;
          void main() {
            float fres = pow(max(0.0001, 1.0 - abs(dot(vNormal, vView))), 2.15);
            float wisps = smoothstep(0.26, 0.92, vN);
            vec3 col = mix(uColorA, uColorB, wisps);
            float a = (fres * 1.45 + wisps * 0.34) * uOpacity;
            gl_FragColor = vec4(col * a * 2.35, clamp(a, 0.0, 1.0));
          }
        `
      }));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, mat };
    };
    const shockOuter = makeShockShell('#0284c7', '#ccfbf1', 0.28);
    const shockMid = makeShockShell('#059669', '#6ee7b7', 0.24);
    const shockCore = makeShockShell('#34d399', '#fffbeb', 0.18);

    const makeShockRing = (color, tube, rx, ry) => {
      const geo = track(new THREE.TorusGeometry(1, tube, 20, 160));
      const mat = track(new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(rx, ry, 0);
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, mat };
    };
    const machA = makeShockRing('#a7f3d0', 0.068, Math.PI / 2.2, 0.24);
    const machB = makeShockRing('#38bdf8', 0.042, Math.PI / 3.1, -0.44);
    const machC = makeShockRing('#fef3c7', 0.022, Math.PI / 2.5, 0.58);

    const flashGeo = track(new THREE.SphereGeometry(1, 32, 32));
    const flashMat = track(new THREE.MeshBasicMaterial({
      color: '#ffffff', transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    const flashSphere = new THREE.Mesh(flashGeo, flashMat);
    flashSphere.visible = false;
    scene.add(flashSphere);

    // --- 11. 1,600 Velocity-Stretched 3D Needle Sparks (TRUE motion-blur explosion streaks!) ---
    const needleCount = isMobile ? 650 : 1600;
    const needleVerts = needleCount * 2;
    const needleVel = new Float32Array(needleVerts * 3);
    const needleDrag = new Float32Array(needleVerts);
    const needleIsHead = new Float32Array(needleVerts);
    const needleCol = new Float32Array(needleVerts * 3);
    const needleOrigin = new Float32Array(needleVerts * 3);
    const nPal = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#6ee7b7'),
      new THREE.Color('#38bdf8'),
      new THREE.Color('#fde68a')
    ];
    for (let i = 0; i < needleCount; i += 1) {
      const isDisk = i % 2 === 0;
      const theta = Math.random() * Math.PI * 2;
      const phi = isDisk ? (Math.PI * 0.5 + (Math.random() - 0.5) * 0.72) : Math.acos(2 * Math.random() - 1);
      const speed = 16 + Math.pow(Math.random(), 1.25) * 32;
      const vx = Math.sin(phi) * Math.cos(theta) * speed;
      const vy = Math.cos(phi) * speed;
      const vz = Math.sin(phi) * Math.sin(theta) * speed;
      const drag = 0.85 + Math.random() * 1.1;
      const c = i % 7 === 0 ? nPal[3] : nPal[i % 3];
      for (let v = 0; v < 2; v += 1) {
        const idx = i * 2 + v;
        needleVel[idx * 3] = vx; needleVel[idx * 3 + 1] = vy; needleVel[idx * 3 + 2] = vz;
        needleDrag[idx] = drag;
        needleIsHead[idx] = v; // 0 = tail, 1 = bright leading head
        const mult = v === 1 ? 1.45 : 0.14;
        needleCol[idx * 3] = c.r * mult;
        needleCol[idx * 3 + 1] = c.g * mult;
        needleCol[idx * 3 + 2] = c.b * mult;
      }
    }
    const needleGeo = track(new THREE.BufferGeometry());
    needleGeo.setAttribute('position', new THREE.BufferAttribute(needleOrigin, 3));
    needleGeo.setAttribute('aVel', new THREE.BufferAttribute(needleVel, 3));
    needleGeo.setAttribute('aDrag', new THREE.BufferAttribute(needleDrag, 1));
    needleGeo.setAttribute('aHead', new THREE.BufferAttribute(needleIsHead, 1));
    needleGeo.setAttribute('aColor', new THREE.BufferAttribute(needleCol, 3));
    const needleMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBlastT: { value: -1 }, uFade: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aVel;
        attribute float aDrag;
        attribute float aHead;
        attribute vec3 aColor;
        uniform float uBlastT;
        varying vec3 vColor;
        void main() {
          float lag = mix(0.068, 0.0, aHead) * (1.0 - smoothstep(0.4, 2.2, uBlastT) * 0.6);
          float bt = max(0.0, uBlastT - lag);
          float df = (1.0 - exp(-bt * aDrag)) / max(0.35, aDrag);
          vec3 p = aVel * df;
          vColor = aColor;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uFade;
        varying vec3 vColor;
        void main() {
          gl_FragColor = vec4(vColor * uFade, uFade);
        }
      `
    }));
    const needleSparks = new THREE.LineSegments(needleGeo, needleMat);
    needleSparks.visible = false;
    scene.add(needleSparks);

    // --- 12. 4,200 Glowing Billowing Embers & Dust Motes ---
    const blastCount = isMobile ? 1600 : 4200;
    const blastVel = new Float32Array(blastCount * 3);
    const blastCol = new Float32Array(blastCount * 3);
    const blastSize = new Float32Array(blastCount);
    const blastDrag = new Float32Array(blastCount);
    const blastOrigin = new Float32Array(blastCount * 3);
    const bPalette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#a7f3d0'),
      new THREE.Color('#10b981'),
      new THREE.Color('#38bdf8'),
      new THREE.Color('#6ee7b7'),
      new THREE.Color('#fde68a')
    ];
    for (let i = 0; i < blastCount; i += 1) {
      const isDisk = i % 3 !== 0;
      const theta = Math.random() * Math.PI * 2;
      const phi = isDisk ? (Math.PI * 0.5 + (Math.random() - 0.5) * 0.68) : Math.acos(2 * Math.random() - 1);
      const speed = isDisk ? (8 + Math.pow(Math.random(), 1.35) * 23) : (5 + Math.pow(Math.random(), 1.7) * 19);
      blastVel[i * 3] = Math.sin(phi) * Math.cos(theta) * speed;
      blastVel[i * 3 + 1] = Math.cos(phi) * speed;
      blastVel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;
      blastDrag[i] = 0.68 + Math.random() * 1.15;
      blastSize[i] = 1.6 + Math.pow(Math.random(), 2.15) * 8.6;
      const c = i % 15 === 0 ? bPalette[5] : bPalette[i % 5];
      blastCol[i * 3] = c.r; blastCol[i * 3 + 1] = c.g; blastCol[i * 3 + 2] = c.b;
    }
    const blastGeo = track(new THREE.BufferGeometry());
    blastGeo.setAttribute('position', new THREE.BufferAttribute(blastOrigin, 3));
    blastGeo.setAttribute('aVel', new THREE.BufferAttribute(blastVel, 3));
    blastGeo.setAttribute('aColor', new THREE.BufferAttribute(blastCol, 3));
    blastGeo.setAttribute('aSize', new THREE.BufferAttribute(blastSize, 1));
    blastGeo.setAttribute('aDrag', new THREE.BufferAttribute(blastDrag, 1));
    const blastMat = track(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBlastT: { value: -1 }, uFade: { value: 0 }, uPixelRatio: { value: dpr } },
      vertexShader: /* glsl */ `
        attribute vec3 aVel;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aDrag;
        uniform float uBlastT;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vHeat;
        void main() {
          float bt = max(0.0, uBlastT);
          float distFactor = (1.0 - exp(-bt * aDrag)) / max(0.35, aDrag);
          vec3 p = aVel * distFactor;
          float swirl = bt * 0.42;
          p.x += sin(p.y * 0.55 + swirl) * bt * 0.28;
          p.y += cos(p.x * 0.55 + swirl) * bt * 0.22;
          vColor = mix(vec3(1.0), aColor, smoothstep(0.0, 0.55, bt));
          vHeat = 1.0 - smoothstep(0.0, 3.85, bt);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float persp = 72.0 / max(2.2, -mv.z);
          gl_PointSize = clamp(aSize * uPixelRatio * persp * (0.45 + 0.55 * vHeat), 0.0, 42.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uFade;
        varying vec3 vColor;
        varying float vHeat;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float hot = exp(-d * d * 24.0);
          float halo = pow(max(0.0001, 1.0 - d * 2.0), 2.1);
          vec3 col = vColor * (halo * 0.85 + hot * 1.48) * (0.35 + 1.25 * vHeat);
          gl_FragColor = vec4(col * uFade, halo * uFade);
        }
      `
    }));
    const blastParticles = new THREE.Points(blastGeo, blastMat);
    blastParticles.visible = false;
    scene.add(blastParticles);

    let lastPhase = '';
    const emitPhase = (phase) => {
      if (phase !== lastPhase) {
        lastPhase = phase;
        phaseCbRef.current?.(phase);
      }
    };

    const renderAt = (tSec) => {
      const t = Math.max(0, Math.min(INTRO_TOTAL_SEC, tSec));

      if (t < 1.55) emitPhase('spark');
      else if (t < 4.98) emitPhase('approach');
      else if (t < BLAST_TIME) emitPhase('implode');
      else if (t < 6.45) emitPhase('blast');
      else if (t < 8.55) emitPhase('reveal');
      else emitPhase('exit');

      nebulaMat.uniforms.uTime.value = t;
      starMat.uniforms.uTime.value = t;
      earthCustomMat.uniforms.uTime.value = t;
      plasmaMat.uniforms.uTime.value = t;
      collarMat.uniforms.uTime.value = t;
      raysMat.uniforms.uTime.value = t;
      glintMat.uniforms.uTime.value = t;
      blastPass.uniforms.uTime.value = t;

      stars.rotation.y = t * 0.016;
      stars.rotation.x = Math.sin(t * 0.2) * 0.035;

      if (t < BLAST_TIME) {
        blastParticles.visible = false;
        needleSparks.visible = false;
        shockOuter.mesh.visible = false;
        shockMid.mesh.visible = false;
        shockCore.mesh.visible = false;
        machA.mesh.visible = false;
        machB.mesh.visible = false;
        machC.mesh.visible = false;
        flashSphere.visible = false;
        heroGroup.visible = true;

        // Smooth dramatic growth curve: tiny star spark -> towering Earth titan -> vacuum implosion!
        const growP = smoothstep(0.65, 4.98, t);
        const accel = Math.pow(growP, 1.5);
        const zEase = easeOutCubic(growP);
        const implodeP = smoothstep(4.98, BLAST_TIME, t);
        const implodeScale = 1.0 - 0.44 * easeInCubic(implodeP);

        heroGroup.scale.setScalar((0.072 + 1.5 * accel) * implodeScale);
        heroGroup.position.set(0, 0, -29.0 + zEase * 29.8);

        earthMesh.rotation.y = -1.65 + t * 0.34 + accel * 4.4;
        cloudMesh.rotation.y = t * 0.09 + accel * 0.65;

        // Act I optical star-cross glint + seed heartbeat
        const sparkFade = 1.0 - smoothstep(1.0, 2.55, t);
        const heart = 0.86 + 0.3 * Math.sin(t * 6.8);
        seedCore.visible = sparkFade > 0.01 || implodeP > 0.05;
        seedCore.scale.setScalar(sparkFade > implodeP ? (1.1 + sparkFade * 0.8) * heart : 0.7 + implodeP * 0.9);
        seedMat.opacity = Math.max(sparkFade * 0.95, implodeP * 1.0);
        glintPlane.visible = sparkFade > 0.02 || implodeP > 0.1;
        glintPlane.position.copy(heroGroup.position);
        glintPlane.position.z += 0.2;
        glintPlane.scale.setScalar(0.85 + sparkFade * 0.45 + implodeP * 1.15);
        glintMat.uniforms.uOpacity.value = Math.max(sparkFade * heart * 1.15, implodeP * 1.4);

        // Live global news arcs ignite across continents during Act II
        const netAlpha = smoothstep(1.9, 3.3, t);
        hubDotMat.opacity = netAlpha * 0.95;
        arcItems.forEach(({ curve, lineMat, pkt, pktMat, speed, offset }) => {
          lineMat.opacity = netAlpha * 0.65;
          pktMat.opacity = netAlpha;
          curve.getPointAt((t * speed * (0.65 + accel * 1.65) + offset) % 1, pkt.position);
        });

        // Overload plasma heat + Earth shader glow
        const heat = clamp01(smoothstep(2.7, 5.02, t) + implodeP * 0.7);
        earthCustomMat.uniforms.uOverload.value = heat;
        plasmaMat.uniforms.uHeat.value = heat;
        atmosMat.uniforms.uOverload.value = heat * 0.95;
        atmosMat.uniforms.uIntensity.value = 1.3 + heat * 2.2 + sparkFade * 1.2;

        // Precision metallic titanium rings & azimuth tick collar spin up
        const ringAlpha = smoothstep(1.35, 2.75, t);
        ringAMat.opacity = ringAlpha * 0.98;
        ringAMat.emissiveIntensity = 0.28 + heat * 1.6;
        collarMat.uniforms.uOpacity.value = ringAlpha * (0.85 + heat * 0.35);
        tickMat.opacity = ringAlpha * 0.78;
        ringBMat.opacity = ringAlpha * (0.65 + heat * 0.35);
        ringCMat.opacity = smoothstep(1.95, 3.15, t) * (0.58 + heat * 0.42);

        const spinBoost = t * 0.62 + accel * accel * 15.0;
        ringA.rotation.set(Math.PI / 2.25 + Math.sin(t * 1.4) * 0.16 * accel, -0.34, spinBoost * 1.15);
        ringB.rotation.set(Math.PI / 2.8, 0.42 + spinBoost * 0.3, -spinBoost * 1.45);
        ringC.rotation.set(Math.PI / 3.4 + spinBoost * 0.34, -0.62, spinBoost * 1.88);
        cometA.update(spinBoost * 2.0, 1, ringAlpha);
        cometB.update(-spinBoost * 2.35, -1, ringAlpha * 0.92);

        // 3D electric lightning bolts crackle between orbital ring & Earth poles during critical mass!
        const boltStrength = smoothstep(3.25, 4.95, t);
        bolts.forEach((b, bi) => {
          b.line.visible = boltStrength > 0.02;
          if (!b.line.visible) return;
          const flicker = Math.sin(t * 48 + b.phase) * 0.5 + 0.5;
          b.bMat.opacity = boltStrength * (0.45 + flicker * 0.55);
          const arr = b.bGeo.attributes.position.array;
          const a0 = b.theta + spinBoost * 0.95;
          const start = new THREE.Vector3(Math.cos(a0) * 2.14, Math.sin(a0) * 0.75 + Math.sin(b.tilt) * 0.6, Math.sin(a0) * 2.14);
          const end = start.clone().normalize().multiplyScalar(globeRadius * 1.02);
          for (let s = 0; s < boltSegs; s += 1) {
            const u = s / (boltSegs - 1);
            const pt = start.clone().lerp(end, u);
            const jitterAmp = Math.sin(u * Math.PI) * 0.34 * (0.65 + boltStrength * 0.6);
            pt.x += Math.sin(t * 72 + s * 3.7 + bi * 5.1) * jitterAmp;
            pt.y += Math.cos(t * 67 + s * 4.3 + bi * 3.3) * jitterAmp;
            pt.z += Math.sin(t * 81 + s * 2.9 + bi * 7.2) * jitterAmp;
            arr[s * 3] = pt.x; arr[s * 3 + 1] = pt.y; arr[s * 3 + 2] = pt.z;
          }
          b.bGeo.attributes.position.needsUpdate = true;
        });

        // Gravity-suction infall particles spiral violently into core
        const infallOn = smoothstep(2.5, 3.75, t);
        infallPoints.visible = infallOn > 0.01;
        if (infallPoints.visible) {
          infallMat.opacity = infallOn * 0.95;
          const arr = infallGeo.attributes.position.array;
          for (let i = 0; i < infallCount; i += 1) {
            const s = infallSeed[i];
            const cycle = (s.offset + t * s.speed * (0.42 + accel * 1.45)) % 1;
            const r = (1.0 - cycle) * s.dist + 0.55;
            const a = s.angle + cycle * 4.8 + t * 1.6;
            arr[i * 3] = Math.sin(s.phi) * Math.cos(a) * r;
            arr[i * 3 + 1] = Math.cos(s.phi) * r * 0.85;
            arr[i * 3 + 2] = Math.sin(s.phi) * Math.sin(a) * r + heroGroup.position.z;
          }
          infallGeo.attributes.position.needsUpdate = true;
        }

        // Hyperdrive warp streaks rush past lenses
        const warpStrength = smoothstep(1.3, 4.88, t) * (1.0 - implodeP * 0.6);
        warpMat.opacity = warpStrength * 0.92;
        if (warpStrength > 0.01) {
          const streakLen = 0.8 + accel * 9.0;
          const arr = warpGeo.attributes.position.array;
          for (let i = 0; i < warpCount; i += 1) {
            const w = warpData[i];
            const zHead = -56 + (((w.z + 56) + t * w.speed * (0.7 + accel * 3.0)) % 82);
            const x = Math.cos(w.ang) * w.rad;
            const y = Math.sin(w.ang) * w.rad;
            const idx = i * 6;
            arr[idx] = x; arr[idx + 1] = y; arr[idx + 2] = zHead - streakLen;
            arr[idx + 3] = x; arr[idx + 4] = y; arr[idx + 5] = zHead;
          }
          warpGeo.attributes.position.needsUpdate = true;
        }

        // Volumetric starburst god-ray corona builds toward blast
        raysPlane.position.z = heroGroup.position.z - 0.55;
        raysMat.uniforms.uStrength.value = 0.18 * sparkFade * heart + accel * 0.9 + implodeP * 1.9;
        raysPlane.scale.setScalar(0.32 + accel * 0.88 + implodeP * 0.55);

        // Sweeping cinema camera arc + FOV kick + rising tension shake
        const shake = smoothstep(3.15, 4.98, t) * 0.17 * (1.0 - implodeP * 0.55);
        const arcX = Math.sin((1 - growP) * 1.2) * -1.35 * (1 - smoothstep(0.65, 1.0, growP));
        const arcY = (1 - smoothstep(0.15, 0.88, growP)) * -0.55;
        camera.fov = 40 + accel * 21 - implodeP * 13;
        camera.position.set(
          arcX + Math.sin(t * 38.0) * shake,
          arcY + Math.cos(t * 45.0) * shake,
          12.8 - accel * 5.4 + implodeP * 1.7
        );
        camera.lookAt(0, 0, heroGroup.position.z * 0.14);
        camera.rotateZ((1 - growP) * 0.08 * (1 - smoothstep(0.55, 1.0, growP)) + Math.sin(t * 22.0) * shake * 0.3);
        camera.updateProjectionMatrix();

        bloomPass.strength = 0.72 + sparkFade * 0.45 + accel * 0.78 + implodeP * 1.2;
        bloomPass.radius = 0.48 + accel * 0.28;
        nebulaMat.uniforms.uEnergy.value = heat * 0.78;
        coreLight.intensity = 2.0 + sparkFade * 1.8 + heat * 7.0;
        blastPass.uniforms.uBlastWave.value = 0;
        blastPass.uniforms.uBlastAmp.value = implodeP * 0.38;
        blastPass.uniforms.uFlashWhite.value = implodeP * 0.35;
        blastPass.uniforms.uFlashAqua.value = implodeP * 0.2;
        blastPass.uniforms.uLensGlint.value = sparkFade * 0.22 + implodeP * 0.45;
      } else {
        // ==================== ACTS IV & V: HOLLYWOOD SUPERNOVA BLAST -> ORBINETRA REVEAL & PORTAL EXIT ====================
        const bt = t - BLAST_TIME;
        infallPoints.visible = false;
        glintPlane.visible = false;
        bolts.forEach((b) => { b.line.visible = false; });

        // Hard recoil shake on detonation + silky portal push-in during last 0.85s!
        const shake = Math.exp(-bt * 3.6) * 0.62;
        const exitZoom = smoothstep(3.32, 4.18, bt);
        camera.fov = 48 + easeOutExpo(clamp01(bt / 0.32)) * 13 - smoothstep(0.55, 2.2, bt) * 15 - exitZoom * 10;
        camera.position.set(
          Math.sin(bt * 51.0) * shake,
          Math.cos(bt * 57.0) * shake * 0.85,
          8.7 + easeOutCubic(clamp01(bt / 1.5)) * 2.4 - smoothstep(2.4, 3.3, bt) * 1.8 - exitZoom * 6.8
        );
        camera.lookAt(0, 0, 0);
        camera.rotateZ(Math.sin(bt * 34.0) * shake * 0.24);
        camera.updateProjectionMatrix();

        // Blinding core sphere erupts violently
        flashSphere.visible = bt < 1.1;
        if (flashSphere.visible) {
          const fP = clamp01(bt / 0.92);
          flashSphere.scale.setScalar(0.9 + easeOutExpo(fP) * 14.0);
          flashMat.opacity = Math.pow(1.0 - fP, 2.15) * 0.96;
        }

        // 3 layered turbulent FBM plasma fireball & ionization shockwave shells
        const shellDefs = [
          { obj: shockOuter, dur: 1.85, maxS: 22.0, pow: 1.4, op: 0.9, speed: 0.95 },
          { obj: shockMid, dur: 1.55, maxS: 17.5, pow: 1.65, op: 0.95, speed: 1.25 },
          { obj: shockCore, dur: 1.2, maxS: 12.5, pow: 1.9, op: 0.95, speed: 1.65 }
        ];
        shellDefs.forEach(({ obj, dur, maxS, pow, op, speed }) => {
          const p = clamp01(bt / dur);
          obj.mesh.visible = p < 1.0;
          if (obj.mesh.visible) {
            obj.mesh.scale.setScalar(0.6 + easeOutExpo(p) * maxS);
            obj.mat.uniforms.uTime.value = bt * speed;
            obj.mat.uniforms.uOpacity.value = Math.pow(1.0 - p, pow) * op;
          }
        });

        // 3 supersonic tilted Mach shockwave rings tearing past camera
        const rP = clamp01(bt / 1.9);
        [
          { obj: machA, maxS: 22.0, op: 0.88, delay: 0.0 },
          { obj: machB, maxS: 18.5, op: 0.78, delay: 0.06 },
          { obj: machC, maxS: 15.5, op: 0.65, delay: 0.12 }
        ].forEach(({ obj, maxS, op, delay }) => {
          const lp = clamp01((bt - delay) / 1.75);
          obj.mesh.visible = bt >= delay && rP < 1.0 && lp < 1.0;
          if (obj.mesh.visible) {
            obj.mesh.scale.setScalar(0.8 + easeOutExpo(lp) * maxS);
            obj.mat.opacity = Math.pow(1.0 - lp, 1.55) * op;
          }
        });

        // Volumetric starburst god-ray detonation flare
        raysPlane.position.z = -1.3;
        raysMat.uniforms.uStrength.value = Math.max(0.05, Math.exp(-bt * 1.95) * 2.55);
        raysPlane.scale.setScalar(1.3 + easeOutCubic(clamp01(bt / 1.25)) * 1.05);

        // Velocity-stretched 3D motion-blur needle sparks!
        needleSparks.visible = bt < 2.8;
        if (needleSparks.visible) {
          needleMat.uniforms.uBlastT.value = bt;
          needleMat.uniforms.uFade.value = 1.0 - smoothstep(1.3, 2.75, bt);
        }

        // 4,200 glowing embers cooling & drifting lazily behind ORBINETRA reveal
        blastParticles.visible = true;
        blastMat.uniforms.uBlastT.value = bt;
        blastMat.uniforms.uFade.value = 1.0 - smoothstep(2.9, 4.18, bt);

        // Outward warp streak kick
        const outWarp = Math.exp(-bt * 2.2);
        warpMat.opacity = outWarp * 0.7;
        if (warpMat.opacity > 0.01) {
          const streakLen = 2.4 + outWarp * 13.0;
          const arr = warpGeo.attributes.position.array;
          for (let i = 0; i < warpCount; i += 1) {
            const w = warpData[i];
            const zHead = -42 + (((w.z + 42) + bt * w.speed * 4.2) % 72);
            const x = Math.cos(w.ang) * (w.rad + bt * 2.1);
            const y = Math.sin(w.ang) * (w.rad + bt * 2.1);
            const idx = i * 6;
            arr[idx] = x; arr[idx + 1] = y; arr[idx + 2] = zHead - streakLen;
            arr[idx + 3] = x; arr[idx + 4] = y; arr[idx + 5] = zHead;
          }
          warpGeo.attributes.position.needsUpdate = true;
        }

        // Calm majestic ORBINETRA Earth rises serenely out of the blast smoke behind title lockup!
        const revealP = smoothstep(1.02, 2.4, bt);
        heroGroup.visible = revealP > 0.01;
        if (heroGroup.visible) {
          heroGroup.scale.setScalar(0.76 + easeOutCubic(revealP) * 0.36 + exitZoom * 0.45);
          heroGroup.position.set(0, -0.22 + Math.sin(bt * 0.9) * 0.055, -1.8 + easeOutCubic(revealP) * 1.45);
          earthMesh.rotation.y = 0.75 + bt * 0.16;
          cloudMesh.rotation.y = bt * 0.06;
          seedCore.visible = false;
          earthCustomMat.uniforms.uOverload.value = (1.0 - revealP) * 0.32;
          plasmaMat.uniforms.uHeat.value = (1.0 - revealP) * 0.25;
          atmosMat.uniforms.uOverload.value = (1.0 - revealP) * 0.32;
          atmosMat.uniforms.uIntensity.value = 1.38;

          hubDotMat.opacity = revealP * 0.92;
          arcItems.forEach(({ curve, lineMat, pkt, pktMat, speed, offset }) => {
            lineMat.opacity = revealP * 0.62;
            pktMat.opacity = revealP;
            curve.getPointAt((bt * speed * 0.55 + offset) % 1, pkt.position);
          });

          ringAMat.opacity = revealP * 0.92;
          ringAMat.emissiveIntensity = 0.34;
          collarMat.uniforms.uOpacity.value = revealP * 0.75;
          tickMat.opacity = revealP * 0.52;
          ringBMat.opacity = revealP * 0.42;
          ringCMat.opacity = revealP * 0.22;
          ringA.rotation.set(Math.PI / 2.25, -0.34, bt * 0.22);
          ringB.rotation.set(Math.PI / 2.75, 0.42, -bt * 0.16);
          ringC.rotation.set(Math.PI / 3.3, -0.58, bt * 0.11);
          cometA.update(bt * 0.85, 1, revealP * 0.88);
          cometB.update(-bt * 0.68, -1, revealP * 0.68);
        }

        bloomPass.strength = 0.58 + Math.exp(-bt * 2.15) * 2.35;
        bloomPass.radius = 0.48 + Math.exp(-bt * 1.9) * 0.46;
        nebulaMat.uniforms.uEnergy.value = 0.34 + Math.exp(-bt * 1.35) * 1.35;
        coreLight.intensity = 1.8 + Math.exp(-bt * 2.3) * 10.5;

        blastPass.uniforms.uBlastWave.value = clamp01(bt / 1.45);
        blastPass.uniforms.uBlastAmp.value = Math.exp(-bt * 2.1) * 1.35;
        blastPass.uniforms.uFlashWhite.value = Math.exp(-bt * 7.8) * 3.4;
        blastPass.uniforms.uFlashAqua.value = Math.exp(-bt * 3.2) * 1.15;
        blastPass.uniforms.uLensGlint.value = Math.exp(-bt * 2.4) * 1.25;
      }

      composer.render();
    };

    const startWall = performance.now();
    let rafId = 0;
    let lastEmit = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const tSec = typeof seekRef.current === 'number'
        ? seekRef.current
        : (performance.now() - startWall) / 1000;
      renderAt(tSec);
      if (tSec - lastEmit > 0.05 || tSec >= INTRO_TOTAL_SEC) {
        lastEmit = tSec;
        timeCbRef.current?.(Math.min(INTRO_TOTAL_SEC, tSec));
      }
    };

    renderAt(typeof seekRef.current === 'number' ? seekRef.current : 0);
    animate();

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
      blastPass.uniforms.uAspect.value = w / Math.max(1, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      disposables.forEach((d) => d.dispose?.());
      composer.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100dvh',
        zIndex: 0
      }}
      aria-hidden="true"
    />
  );
}
