import * as THREE from 'three';
import { GLOBAL_HUBS } from '../data.js';

export function latLonToVector3(lat, lon, radius) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return new THREE.Vector3(x, y, z);
}

const CONTINENT_POLYGONS = [
  // North America
  [[-168, 65], [-152, 71], [-128, 70], [-98, 72], [-76, 65], [-60, 52], [-68, 43], [-75, 35], [-81, 25], [-90, 29], [-98, 19], [-86, 14], [-80, 9], [-87, 13], [-96, 16], [-106, 21], [-115, 30], [-123, 38], [-127, 50], [-138, 58], [-155, 59]],
  // Greenland
  [[-54, 78], [-32, 83], [-18, 76], [-21, 69], [-43, 60], [-52, 66], [-56, 72]],
  // South America
  [[-79, 9], [-68, 11], [-55, 5], [-46, -2], [-35, -7], [-39, -18], [-44, -24], [-53, -34], [-63, -43], [-68, -55], [-74, -49], [-72, -32], [-71, -18], [-79, -6], [-81, 1]],
  // Europe
  [[-9, 37], [-3, 43], [-4, 48], [2, 51], [8, 54], [10, 59], [16, 66], [28, 70], [42, 67], [46, 56], [42, 46], [30, 44], [24, 38], [16, 40], [11, 44], [4, 43], [-5, 36]],
  // UK & Ireland
  [[-9, 52], [-6, 55], [-2, 58], [1, 53], [-4, 50], [-9, 51]],
  // Africa
  [[-17, 15], [-13, 27], [-6, 35], [6, 37], [16, 33], [26, 32], [33, 31], [39, 20], [44, 12], [51, 11], [44, 0], [40, -12], [35, -24], [28, -33], [18, -34], [14, -22], [11, -8], [8, 4], [-2, 5], [-11, 7]],
  // Madagascar
  [[44, -25], [47, -15], [50, -13], [49, -21], [46, -25]],
  // Asia
  [[34, 35], [42, 44], [54, 56], [70, 68], [105, 74], [140, 72], [172, 65], [160, 56], [141, 49], [134, 42], [128, 35], [122, 31], [118, 22], [108, 17], [104, 8], [101, 2], [97, 14], [91, 22], [85, 19], [78, 8], [72, 19], [66, 25], [56, 26], [48, 29], [40, 22], [35, 30]],
  // Japan
  [[130, 31], [135, 34], [140, 36], [144, 43], [141, 44], [136, 38], [131, 34]],
  // Indonesia / SE Asia islands
  [[96, 5], [104, -5], [116, -8], [122, -6], [115, 0], [105, 1]],
  // Australia
  [[114, -22], [122, -16], [131, -12], [142, -11], [151, -20], [153, -29], [148, -38], [138, -36], [128, -33], [116, -34], [113, -27]],
  // New Zealand
  [[167, -46], [172, -41], [178, -37], [176, -35], [171, -40], [166, -45]]
];

const CITY_CLUSTERS = [
  [-74, 40.7], [-87.6, 41.8], [-122.4, 37.7], [-118.2, 34.0], [-95.4, 29.8], [-80.2, 25.8], [-79.4, 43.7], [-99.1, 19.4],
  [-46.6, -23.5], [-43.2, -22.9], [-58.4, -34.6], [-70.6, -33.4], [-77.0, -12.0], [-74.1, 4.7],
  [-0.1, 51.5], [2.3, 48.8], [4.9, 52.4], [13.4, 52.5], [12.5, 41.9], [-3.7, 40.4], [18.1, 59.3], [21.0, 52.2], [29.0, 41.0], [37.6, 55.7],
  [31.2, 30.0], [3.4, 6.5], [36.8, -1.3], [28.0, -26.2], [18.4, -33.9], [46.7, 24.7], [55.3, 25.2], [51.4, 35.7],
  [77.2, 28.6], [72.8, 19.0], [77.6, 12.9], [80.2, 13.1], [88.3, 22.6], [85.3, 27.7], [67.0, 24.9], [74.3, 31.5],
  [90.4, 23.8], [100.5, 13.7], [103.8, 1.3], [106.8, -6.2], [114.2, 22.3], [116.4, 39.9], [121.4, 31.2], [113.3, 23.1],
  [126.9, 37.5], [139.7, 35.7], [135.5, 34.7], [121.0, 14.6], [151.2, -33.8], [144.9, -37.8], [174.7, -36.8]
];

function drawSmoothPolygon(ctx, points, width, height) {
  if (!points.length) return;
  const coords = points.map(([lon, lat]) => [((lon + 180) / 360) * width, ((90 - lat) / 180) * height]);
  ctx.beginPath();
  for (let i = 0; i < coords.length; i += 1) {
    const prev = coords[(i - 1 + coords.length) % coords.length];
    const curr = coords[i];
    const next = coords[(i + 1) % coords.length];
    const mid1 = [(prev[0] + curr[0]) * 0.5, (prev[1] + curr[1]) * 0.5];
    const mid2 = [(curr[0] + next[0]) * 0.5, (curr[1] + next[1]) * 0.5];
    if (i === 0) ctx.moveTo(mid1[0], mid1[1]);
    ctx.quadraticCurveTo(curr[0], curr[1], mid2[0], mid2[1]);
  }
  ctx.closePath();
}

/**
 * Generates smooth high-definition procedural Earth albedo, city-light emissive,
 * and translucent swirling cloud textures for Three.js globes (zero external CDN dependency).
 */
export function createProceduralEarthTextures({ hiRes = true } = {}) {
  const width = hiRes ? 1536 : 768;
  const height = hiRes ? 768 : 384;

  // 1. Surface Albedo + Subtle Bathymetry + Illuminated Coastlines
  const surfaceCanvas = document.createElement('canvas');
  surfaceCanvas.width = width;
  surfaceCanvas.height = height;
  const ctx = surfaceCanvas.getContext('2d');

  const ocean = ctx.createLinearGradient(0, 0, 0, height);
  ocean.addColorStop(0, '#072038');
  ocean.addColorStop(0.22, '#061a2e');
  ocean.addColorStop(0.5, '#092440');
  ocean.addColorStop(0.78, '#06192c');
  ocean.addColorStop(1, '#082036');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, width, height);

  // Subtle intelligence graticule
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.085)';
  ctx.lineWidth = 1;
  const stepX = width / 18;
  const stepY = height / 12;
  for (let x = 0; x <= width; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Smooth ocean shelf halo behind continents
  CONTINENT_POLYGONS.forEach((points) => {
    drawSmoothPolygon(ctx, points, width, height);
    ctx.save();
    ctx.shadowColor = 'rgba(16, 185, 129, 0.45)';
    ctx.shadowBlur = hiRes ? 18 : 10;
    const grad = ctx.createLinearGradient(0, height * 0.08, 0, height * 0.9);
    grad.addColorStop(0, '#145f4b');
    grad.addColorStop(0.45, '#0f4c3c');
    grad.addColorStop(0.8, '#0a3a2f');
    grad.addColorStop(1, '#0f463d');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Subtle interior topographic highlight
    ctx.strokeStyle = 'rgba(110, 231, 183, 0.72)';
    ctx.lineWidth = hiRes ? 2.1 : 1.3;
    ctx.stroke();
  });

  // Subtle dot matrix across land-like equatorial band for futuristic intelligence feel
  ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
  const dotStep = hiRes ? 16 : 12;
  for (let y = height * 0.14; y < height * 0.86; y += dotStep) {
    for (let x = 0; x < width; x += dotStep) {
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  }

  const surfaceTexture = new THREE.CanvasTexture(surfaceCanvas);
  surfaceTexture.colorSpace = THREE.SRGBColorSpace;
  surfaceTexture.anisotropy = 4;

  // 2. City Lights & Emerald Coastline Emissive Map
  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = width / 2;
  emissiveCanvas.height = height / 2;
  const ectx = emissiveCanvas.getContext('2d');
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, emissiveCanvas.width, emissiveCanvas.height);

  CONTINENT_POLYGONS.forEach((points) => {
    drawSmoothPolygon(ectx, points, emissiveCanvas.width, emissiveCanvas.height);
    ectx.strokeStyle = 'rgba(16, 185, 129, 0.38)';
    ectx.lineWidth = 1.4;
    ectx.stroke();
  });

  // Deterministic scattered lights around major metro hubs (warm amber + emerald/cyan nodes)
  CITY_CLUSTERS.forEach(([lon, lat], idx) => {
    const cx = ((lon + 180) / 360) * emissiveCanvas.width;
    const cy = ((90 - lat) / 180) * emissiveCanvas.height;
    const radius = hiRes ? 11 : 7;
    const glow = ectx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    glow.addColorStop(0, 'rgba(253, 224, 71, 0.95)');
    glow.addColorStop(0.28, 'rgba(251, 191, 36, 0.6)');
    glow.addColorStop(0.62, 'rgba(56, 189, 248, 0.28)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ectx.fillStyle = glow;
    ectx.beginPath();
    ectx.arc(cx, cy, radius, 0, Math.PI * 2);
    ectx.fill();

    // Fine satellite town sparkles
    for (let s = 1; s <= 4; s += 1) {
      const a = ((idx * 13 + s * 47) % 360) * (Math.PI / 180);
      const d = 3 + ((idx + s * 3) % 7);
      ectx.fillStyle = s % 2 === 0 ? 'rgba(110, 231, 183, 0.8)' : 'rgba(253, 230, 138, 0.82)';
      ectx.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.7, 1.5, 1.5);
    }
  });

  const emissiveTexture = new THREE.CanvasTexture(emissiveCanvas);
  emissiveTexture.colorSpace = THREE.SRGBColorSpace;

  // 3. Translucent Atmospheric Cloud Layer
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = width / 2;
  cloudCanvas.height = height / 2;
  const cctx = cloudCanvas.getContext('2d');
  cctx.clearRect(0, 0, cloudCanvas.width, cloudCanvas.height);

  for (let i = 0; i < 42; i += 1) {
    const cx = ((i * 193) % 100) / 100 * cloudCanvas.width;
    const cy = (0.12 + (((i * 71) % 76) / 100)) * cloudCanvas.height;
    const rx = 26 + (i % 5) * 16;
    const ry = 8 + (i % 3) * 6;
    const grad = cctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    grad.addColorStop(0, 'rgba(226, 248, 244, 0.22)');
    grad.addColorStop(0.55, 'rgba(167, 243, 208, 0.08)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    cctx.save();
    cctx.translate(cx, cy);
    cctx.scale(1, ry / rx);
    cctx.fillStyle = grad;
    cctx.beginPath();
    cctx.arc(0, 0, rx, 0, Math.PI * 2);
    cctx.fill();
    cctx.restore();
  }

  const cloudTexture = new THREE.CanvasTexture(cloudCanvas);
  cloudTexture.colorSpace = THREE.SRGBColorSpace;

  return { surfaceTexture, emissiveTexture, cloudTexture };
}

/**
 * Generates an elevated great-circle QuadraticBezierCurve3 connecting two globe coordinates.
 */
export function createGreatCircleArc(lat1, lon1, lat2, lon2, radius = 1.535, altitude = 0.34) {
  const start = latLonToVector3(lat1, lon1, radius);
  const end = latLonToVector3(lat2, lon2, radius);
  const distance = start.distanceTo(end);
  const mid = start.clone().add(end).multiplyScalar(0.5);
  mid.normalize().multiplyScalar(radius + altitude * Math.min(1.4, distance / 2.2));
  return new THREE.QuadraticBezierCurve3(start, mid, end);
}

export const HUB_NETWORK_LINKS = [
  ['US', 'GB'],
  ['GB', 'DE'],
  ['DE', 'AE'],
  ['AE', 'IN'],
  ['IN', 'SG'],
  ['SG', 'JP'],
  ['SG', 'AU'],
  ['JP', 'US'],
  ['US', 'BR'],
  ['BR', 'ZA'],
  ['ZA', 'KE'],
  ['KE', 'AE']
];

export function resolveHubLinks() {
  const map = new Map(GLOBAL_HUBS.map((h) => [h.code, h]));
  return HUB_NETWORK_LINKS
    .map(([a, b]) => [map.get(a), map.get(b)])
    .filter(([a, b]) => Boolean(a && b));
}
