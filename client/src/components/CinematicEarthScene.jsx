import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  createGreatCircleArc,
  createProceduralEarthTextures,
  latLonToVector3,
  resolveHubLinks
} from '../utils/earthGraphics.js';
import { GLOBAL_HUBS } from '../data.js';

/**
 * Full-screen real-time 3D backdrop driving the 8-second ORBINETRA opening sequence:
 *  - 0.0–1.8s: Deep-space warp-star rush with luminous nebula glow
 *  - 1.8–4.0s: Earth & clouds sweep dramatically into orbital close-up with solar rim
 *  - 4.0–6.8s: Metallic silver & emerald orbital rings, satellite beacons & global data arcs fire
 *  - 6.8–8.0s: Cinematic camera dive forward directly into the live newsroom
 */
export default function CinematicEarthScene({
  elapsedMs = 0,
  zoomingOut = false,
  reducedMotion = false,
  onSelectHub
}) {
  const mountRef = useRef(null);
  const elapsedRef = useRef(elapsedMs);
  const zoomingRef = useRef(zoomingOut);
  const selectCbRef = useRef(onSelectHub);

  useEffect(() => { elapsedRef.current = elapsedMs; }, [elapsedMs]);
  useEffect(() => { zoomingRef.current = zoomingOut; }, [zoomingOut]);
  useEffect(() => { selectCbRef.current = onSelectHub; }, [onSelectHub]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const isMobile = window.innerWidth < 768;
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2('#030914', 0.018);

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 160);
    camera.position.set(0, 0.4, 14.0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isMobile,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    // Dramatic cinema lighting
    const ambient = new THREE.AmbientLight('#7dd3c0', 0.65);
    const keyLight = new THREE.DirectionalLight('#ffffff', 2.4);
    keyLight.position.set(6.5, 4.0, 5.5);
    const emeraldRim = new THREE.DirectionalLight('#10b981', 2.2);
    emeraldRim.position.set(-6.0, -2.5, -3.0);
    const cyanRim = new THREE.PointLight('#22d3ee', 2.8, 28);
    cyanRim.position.set(-3.8, 3.8, 3.2);
    const flareLight = new THREE.PointLight('#6ee7b7', 2.0, 24);
    flareLight.position.set(3.5, 1.5, 4.5);
    scene.add(ambient, keyLight, emeraldRim, cyanRim, flareLight);

    // Deep-space starfield with forward warp streaks
    const starCount = isMobile ? 650 : 1600;
    const starPos = new Float32Array(starCount * 3);
    const starSpeeds = new Float32Array(starCount);
    for (let i = 0; i < starCount; i += 1) {
      starPos[i * 3] = (Math.random() - 0.5) * 34;
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 22;
      starPos[i * 3 + 2] = (Math.random() - 0.5) * 60 - 6;
      starSpeeds[i] = 0.08 + Math.random() * 0.22;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: '#d1fae5',
      size: isMobile ? 0.06 : 0.075,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Earth & orbital assembly
    const earthRoot = new THREE.Group();
    earthRoot.scale.setScalar(0.45);
    earthRoot.position.set(0, 0.35, -1.5);
    earthRoot.rotation.x = 0.25;
    earthRoot.rotation.y = -2.2;
    scene.add(earthRoot);

    const { surfaceTexture, emissiveTexture, cloudTexture } = createProceduralEarthTextures({ hiRes: !isMobile });
    const globeRadius = 1.68;
    const globeGeo = new THREE.SphereGeometry(globeRadius, isMobile ? 44 : 72, isMobile ? 44 : 72);
    const globeMat = new THREE.MeshStandardMaterial({
      map: surfaceTexture,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: emissiveTexture,
      emissiveIntensity: 0.95,
      roughness: 0.48,
      metalness: 0.22
    });
    const earthMesh = new THREE.Mesh(globeGeo, globeMat);
    earthRoot.add(earthMesh);

    const cloudGeo = new THREE.SphereGeometry(globeRadius * 1.024, isMobile ? 36 : 56, isMobile ? 36 : 56);
    const cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTexture,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    earthRoot.add(cloudMesh);

    // Intense volumetric Fresnel atmosphere
    const atmosGeo = new THREE.SphereGeometry(globeRadius * 1.13, 48, 48);
    const atmosMat = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        void main() {
          float rim = pow(0.69 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.5);
          vec3 col = mix(vec3(0.05, 0.85, 0.56), vec3(0.22, 0.82, 1.0), 0.45);
          gl_FragColor = vec4(col, 1.0) * rim * 1.5;
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false
    });
    earthRoot.add(new THREE.Mesh(atmosGeo, atmosMat));

    // Metallic silver & emerald sweeping gyroscopic orbital rings
    const silverGeo = new THREE.TorusGeometry(2.26, 0.032, 16, 140);
    const silverMat = new THREE.MeshStandardMaterial({
      color: '#f1f5f9',
      metalness: 0.96,
      roughness: 0.14,
      emissive: '#10b981',
      emissiveIntensity: 0.24,
      transparent: true,
      opacity: 0
    });
    const ringSilver = new THREE.Mesh(silverGeo, silverMat);
    ringSilver.rotation.x = Math.PI / 2.25;
    ringSilver.rotation.y = -0.34;
    earthRoot.add(ringSilver);

    const emeraldGeo = new THREE.TorusGeometry(2.58, 0.014, 12, 140);
    const emeraldMat = new THREE.MeshBasicMaterial({ color: '#34d399', transparent: true, opacity: 0, blending: THREE.AdditiveBlending });
    const ringEmerald = new THREE.Mesh(emeraldGeo, emeraldMat);
    ringEmerald.rotation.x = Math.PI / 2.65;
    ringEmerald.rotation.y = 0.36;
    earthRoot.add(ringEmerald);

    const cyanGeo = new THREE.TorusGeometry(2.85, 0.008, 10, 140);
    const cyanMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending });
    const ringCyan = new THREE.Mesh(cyanGeo, cyanMat);
    ringCyan.rotation.x = Math.PI / 3.1;
    ringCyan.rotation.y = -0.5;
    earthRoot.add(ringCyan);

    // Orbiting bright satellite nodes
    const satGeo = new THREE.SphereGeometry(0.065, 14, 14);
    const satMatA = new THREE.MeshBasicMaterial({ color: '#6ee7b7' });
    const satMatB = new THREE.MeshBasicMaterial({ color: '#38bdf8' });
    const satA = new THREE.Mesh(satGeo, satMatA);
    const satB = new THREE.Mesh(satGeo, satMatB);
    ringSilver.add(satA);
    ringEmerald.add(satB);

    // Hubs & Great-Circle Data Waves
    const hubGeo = new THREE.SphereGeometry(0.056, 14, 14);
    const pulseGeo = new THREE.RingGeometry(0.08, 0.135, 24);
    const packetGeo = new THREE.SphereGeometry(0.032, 10, 10);

    const disposables = [
      surfaceTexture, emissiveTexture, cloudTexture, starGeo, starMat,
      globeGeo, globeMat, cloudGeo, cloudMat, atmosGeo, atmosMat,
      silverGeo, silverMat, emeraldGeo, emeraldMat, cyanGeo, cyanMat,
      satGeo, satMatA, satMatB, hubGeo, pulseGeo, packetGeo
    ];

    const hubItems = GLOBAL_HUBS.map((hub, idx) => {
      const pos = latLonToVector3(hub.lat, hub.lon, globeRadius + 0.025);
      const mat = new THREE.MeshBasicMaterial({ color: '#6ee7b7', transparent: true, opacity: 0 });
      const node = new THREE.Mesh(hubGeo, mat);
      node.position.copy(pos);
      node.userData = { hub };
      earthRoot.add(node);

      const haloMat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0
      });
      const halo = new THREE.Mesh(pulseGeo, haloMat);
      halo.position.copy(pos.clone().multiplyScalar(1.012));
      halo.lookAt(pos.clone().multiplyScalar(2));
      earthRoot.add(halo);

      disposables.push(mat, haloMat);
      return { hub, node, mat, halo, haloMat, idx };
    });

    const arcItems = resolveHubLinks().map(([from, to], idx) => {
      const curve = createGreatCircleArc(from.lat, from.lon, to.lat, to.lon, globeRadius + 0.025, 0.44);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(48));
      const lineMat = new THREE.LineBasicMaterial({
        color: idx % 2 === 0 ? '#34d399' : '#38bdf8',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending
      });
      const line = new THREE.Line(lineGeo, lineMat);
      earthRoot.add(line);

      const packetMat = new THREE.MeshBasicMaterial({
        color: idx % 3 === 0 ? '#fbbf24' : '#a7f3d0',
        transparent: true,
        opacity: 0
      });
      const packet = new THREE.Mesh(packetGeo, packetMat);
      earthRoot.add(packet);

      disposables.push(lineGeo, lineMat, packetMat);
      return { curve, lineMat, packet, packetMat, speed: 0.36 + (idx % 4) * 0.09, offset: idx * 0.14 };
    });

    // Clickable hub support during final frames
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onPointerClick = (event) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hubItems.map((h) => h.node), false);
      if (hits.length > 0) selectCbRef.current?.(hits[0].object.userData.hub);
    };

    let tabVisible = !document.hidden;
    const onVisibility = () => { tabVisible = !document.hidden; };

    const dom = renderer.domElement;
    dom.addEventListener('click', onPointerClick);
    document.addEventListener('visibilitychange', onVisibility);

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || !rect.width || !rect.height) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height);
    });
    ro.observe(container);

    const startWall = performance.now();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!tabVisible) return;

      const tSec = Math.max(0, (performance.now() - startWall) / 1000);
      const totalProgress = Math.min(1, tSec / 8.0);

      // 1. Dramatic deep-space warp star rush (fast 0-2.5s, calm cruise thereafter)
      const warpFactor = tSec < 2.2 ? (1.0 - tSec / 2.2) * 3.8 + 0.35 : 0.28;
      if (!reducedMotion) {
        const posArr = starGeo.attributes.position.array;
        for (let i = 0; i < starCount; i += 1) {
          posArr[i * 3 + 2] += starSpeeds[i] * warpFactor * (zoomingRef.current ? 4.5 : 1.0);
          if (posArr[i * 3 + 2] > 18) posArr[i * 3 + 2] = -38;
        }
        starGeo.attributes.position.needsUpdate = true;
      }

      // 2. Smooth 8-second camera arc: far warp -> sweeping hero orbit -> dive into newsroom
      let targetZ = 5.4;
      let targetX = Math.sin(tSec * 0.45) * 0.55;
      let targetY = 0.28 + Math.cos(tSec * 0.35) * 0.18;
      if (tSec < 2.2) {
        const p = tSec / 2.2;
        const easeOut = 1 - Math.pow(1 - p, 3);
        targetZ = 12.5 - easeOut * 6.9;
      } else if (tSec < 7.0) {
        const p = (tSec - 2.2) / 4.8;
        targetZ = 5.6 - Math.sin(p * Math.PI) * 0.7;
      } else {
        const dive = Math.min(1, (tSec - 7.0) / 1.0);
        targetZ = 5.2 - dive * 3.45;
      }
      if (zoomingRef.current) {
        targetZ = 1.6;
      }
      camera.position.x += (targetX - camera.position.x) * 0.06;
      camera.position.y += (targetY - camera.position.y) * 0.06;
      camera.position.z += (targetZ - camera.position.z) * (zoomingRef.current ? 0.1 : 0.055);
      camera.lookAt(0, 0.08, 0);

      // 3. Earth scale & spin choreography
      const emerge = Math.min(1, Math.max(0, (tSec - 0.35) / 2.2));
      const smoothEmerge = 1 - Math.pow(1 - emerge, 3);
      const scale = 0.32 + smoothEmerge * 0.72;
      earthRoot.scale.setScalar(scale);
      earthRoot.position.z = -3.0 + smoothEmerge * 3.0;
      earthRoot.position.y = 0.38 + (reducedMotion ? 0 : Math.sin(tSec * 1.15) * 0.07);
      earthRoot.rotation.y += zoomingRef.current ? 0.015 : (tSec < 3.0 ? 0.011 : 0.005);
      cloudMesh.rotation.y += 0.0016;

      // 4. Gyroscopic orbital rings illuminate progressively (1.4s → 3.4s)
      const ringAlpha = Math.min(1, Math.max(0, (tSec - 1.3) / 1.9));
      silverMat.opacity = ringAlpha * 0.85;
      emeraldMat.opacity = ringAlpha * 0.62;
      cyanMat.opacity = Math.min(1, Math.max(0, (tSec - 2.0) / 1.8)) * 0.48;
      ringSilver.rotation.z += 0.0085;
      ringEmerald.rotation.z -= 0.0068;
      ringCyan.rotation.z += 0.005;
      satA.position.set(Math.cos(tSec * 2.1) * 2.26, Math.sin(tSec * 2.1) * 2.26, 0);
      satB.position.set(Math.cos(-tSec * 1.6) * 2.58, Math.sin(-tSec * 1.6) * 2.58, 0);

      // 5. Global hubs & data arcs ignite (3.0s → 6.5s)
      const netAlpha = Math.min(1, Math.max(0, (tSec - 2.8) / 2.2));
      hubItems.forEach(({ mat, halo, haloMat, idx }) => {
        const local = Math.min(1, Math.max(0, netAlpha * 1.6 - idx * 0.06));
        mat.opacity = local;
        haloMat.opacity = local * 0.65;
        halo.scale.setScalar(1 + 0.35 * Math.sin(tSec * 3.5 + idx));
      });

      arcItems.forEach(({ curve, lineMat, packet, packetMat, speed, offset }) => {
        lineMat.opacity = netAlpha * 0.72;
        packetMat.opacity = netAlpha;
        const u = (tSec * speed + offset + totalProgress * 0.5) % 1;
        curve.getPointAt(u, packet.position);
      });

      // Dynamic emerald sweep light
      flareLight.position.x = Math.cos(tSec * 0.9) * 5.0;
      flareLight.position.y = Math.sin(tSec * 1.2) * 2.4;

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('click', onPointerClick);
      document.removeEventListener('visibilitychange', onVisibility);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, [reducedMotion]);

  return <div ref={mountRef} className="cinematic-canvas" aria-hidden="true" />;
}
