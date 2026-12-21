import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ArrowUpRight } from 'lucide-react';
import { GLOBAL_HUBS } from '../data.js';
import {
  createGreatCircleArc,
  createProceduralEarthTextures,
  latLonToVector3,
  resolveHubLinks
} from '../utils/earthGraphics.js';

export default function EarthGlobe3D({ activeCountry = '', onSelectCountry, reducedMotion = false }) {
  const containerRef = useRef(null);
  const [hoveredHub, setHoveredHub] = useState(null);
  const activeCountryRef = useRef(activeCountry);
  const onSelectRef = useRef(onSelectCountry);
  const reducedMotionRef = useRef(reducedMotion);

  useEffect(() => { activeCountryRef.current = activeCountry; }, [activeCountry]);
  useEffect(() => { onSelectRef.current = onSelectCountry; }, [onSelectCountry]);
  useEffect(() => { reducedMotionRef.current = reducedMotion; }, [reducedMotion]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const isMobileViewport = window.innerWidth < 768;
    const width = container.clientWidth || 460;
    const height = container.clientHeight || 420;
    const computeCameraZ = (w, h) => {
      const aspect = w / Math.max(1, h);
      if (isMobileViewport) return aspect > 1.35 ? 6.1 : 5.25;
      return aspect > 1.35 ? 5.65 : 4.75;
    };

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.2, computeCameraZ(width, height));

    const renderer = new THREE.WebGLRenderer({
      antialias: !isMobileViewport,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileViewport ? 1.5 : 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    // 4-point editorial metallic lighting
    const ambient = new THREE.AmbientLight('#b8e6d4', 0.85);
    const keyLight = new THREE.DirectionalLight('#ffffff', 1.9);
    keyLight.position.set(4.8, 3.4, 5.2);
    const emeraldRim = new THREE.DirectionalLight('#10b981', 1.35);
    emeraldRim.position.set(-5.0, -2.0, -3.0);
    const cyanRim = new THREE.PointLight('#38bdf8', 1.35, 16);
    cyanRim.position.set(-2.8, 3.4, 2.5);
    scene.add(ambient, keyLight, emeraldRim, cyanRim);

    const globeGroup = new THREE.Group();
    globeGroup.rotation.x = 0.22;
    globeGroup.rotation.y = -1.2;
    scene.add(globeGroup);

    const { surfaceTexture, emissiveTexture, cloudTexture } = createProceduralEarthTextures({ hiRes: !isMobileViewport });
    const earthRadius = 1.48;
    const earthGeo = new THREE.SphereGeometry(earthRadius, isMobileViewport ? 40 : 64, isMobileViewport ? 40 : 64);
    const earthMat = new THREE.MeshStandardMaterial({
      map: surfaceTexture,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: emissiveTexture,
      emissiveIntensity: 0.78,
      roughness: 0.54,
      metalness: 0.18
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    // Counter-rotating atmospheric cloud shell
    const cloudGeo = new THREE.SphereGeometry(earthRadius * 1.022, isMobileViewport ? 32 : 48, isMobileViewport ? 32 : 48);
    const cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTexture,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Cyan-Emerald Fresnel Atmospheric Halo
    const atmosGeo = new THREE.SphereGeometry(earthRadius * 1.095, 44, 44);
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
          float intensity = pow(0.66 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.65);
          vec3 col = mix(vec3(0.08, 0.84, 0.58), vec3(0.22, 0.78, 0.99), 0.4);
          gl_FragColor = vec4(col, 1.0) * intensity * 1.1;
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    globeGroup.add(atmosMesh);

    // Metallic Silver Primary Orbital Ring + Emerald Secondary Orbital Ring
    const silverRingGeo = new THREE.TorusGeometry(1.9, 0.022, 16, 128);
    const silverRingMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      metalness: 0.92,
      roughness: 0.16,
      emissive: '#10b981',
      emissiveIntensity: 0.14,
      transparent: true,
      opacity: 0.8
    });
    const silverRing = new THREE.Mesh(silverRingGeo, silverRingMat);
    silverRing.rotation.x = Math.PI / 2.25;
    silverRing.rotation.y = -0.32;
    scene.add(silverRing);

    const emeraldRingGeo = new THREE.TorusGeometry(2.12, 0.0085, 10, 120);
    const emeraldRingMat = new THREE.MeshBasicMaterial({ color: '#34d399', transparent: true, opacity: 0.45 });
    const emeraldRing = new THREE.Mesh(emeraldRingGeo, emeraldRingMat);
    emeraldRing.rotation.x = Math.PI / 2.7;
    emeraldRing.rotation.y = 0.34;
    scene.add(emeraldRing);

    // Subtle Holographic Coordinate Wave Ring
    const waveGeo = new THREE.TorusGeometry(earthRadius * 1.12, 0.008, 12, 96);
    const waveMat = new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.2 });
    const waveRing = new THREE.Mesh(waveGeo, waveMat);
    waveRing.rotation.x = Math.PI / 2.05;
    globeGroup.add(waveRing);

    // Orbiting illuminated beacon along metallic silver ring
    const satGeo = new THREE.SphereGeometry(0.04, 12, 12);
    const satMat = new THREE.MeshBasicMaterial({ color: '#6ee7b7' });
    const satellite = new THREE.Mesh(satGeo, satMat);
    silverRing.add(satellite);

    // Controlled deep-space particles
    const starCount = isMobileViewport ? 160 : 380;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const r = 4.2 + Math.random() * 5.8;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: '#bae6fd', size: 0.032, transparent: true, opacity: 0.68 });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    const disposables = [
      surfaceTexture, emissiveTexture, cloudTexture, earthGeo, earthMat,
      cloudGeo, cloudMat, atmosGeo, atmosMat,
      silverRingGeo, silverRingMat, emeraldRingGeo, emeraldRingMat,
      waveGeo, waveMat, satGeo, satMat, starGeo, starMat
    ];

    // Hub Beacons & Great-Circle Data Waves
    const beaconGeo = new THREE.SphereGeometry(0.055, 16, 16);
    const pulseGeo = new THREE.RingGeometry(0.072, 0.118, 24);
    const packetGeo = new THREE.SphereGeometry(0.022, 10, 10);
    disposables.push(beaconGeo, pulseGeo, packetGeo);

    const beaconMeshes = GLOBAL_HUBS.map((hub) => {
      const pos = latLonToVector3(hub.lat, hub.lon, earthRadius + 0.022);
      const mat = new THREE.MeshBasicMaterial({ color: '#6ee7b7' });
      const beacon = new THREE.Mesh(beaconGeo, mat);
      beacon.position.copy(pos);
      beacon.userData = { hub };
      globeGroup.add(beacon);

      const haloMat = new THREE.MeshBasicMaterial({
        color: '#6ee7b7',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.58
      });
      const halo = new THREE.Mesh(pulseGeo, haloMat);
      halo.position.copy(pos.clone().multiplyScalar(1.01));
      halo.lookAt(pos.clone().multiplyScalar(2));
      globeGroup.add(halo);

      disposables.push(mat, haloMat);
      return { beacon, mat, halo, haloMat, hub };
    });

    const arcItems = resolveHubLinks().map(([from, to], idx) => {
      const curve = createGreatCircleArc(from.lat, from.lon, to.lat, to.lon, earthRadius + 0.02, 0.28);
      const points = curve.getPoints(36);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
      const lineMat = new THREE.LineBasicMaterial({
        color: idx % 2 === 0 ? '#38bdf8' : '#34d399',
        transparent: true,
        opacity: 0.34
      });
      const line = new THREE.Line(lineGeo, lineMat);
      globeGroup.add(line);

      const packetMat = new THREE.MeshBasicMaterial({
        color: idx % 2 === 0 ? '#f59e0b' : '#a7f3d0',
        transparent: true,
        opacity: 0.92
      });
      const packet = new THREE.Mesh(packetGeo, packetMat);
      globeGroup.add(packet);

      disposables.push(lineGeo, lineMat, packetMat);
      return { from, to, curve, lineMat, packet, packetMat, speed: 0.24 + (idx % 3) * 0.06, offset: idx * 0.17 };
    });

    // Interaction state (gentle rotation persists even on hover; drag overrides directly)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let isDragging = false;
    let isHovering = false;
    let draggedDistance = 0;
    let prevX = 0;
    let prevY = 0;
    let velX = 0;
    let velY = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let currentHovered = null;
    let isVisible = true;
    let tabVisible = !document.hidden;

    const updatePointer = (event) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      parallaxX = pointer.x * 0.26;
      parallaxY = pointer.y * 0.16;
    };

    const onPointerDown = (event) => {
      isDragging = true;
      draggedDistance = 0;
      prevX = event.clientX;
      prevY = event.clientY;
    };

    const onPointerMove = (event) => {
      updatePointer(event);
      if (isDragging) {
        const dx = event.clientX - prevX;
        const dy = event.clientY - prevY;
        draggedDistance += Math.abs(dx) + Math.abs(dy);
        velY = dx * 0.0065;
        velX = dy * 0.0055;
        globeGroup.rotation.y += velY;
        globeGroup.rotation.x = Math.max(-0.85, Math.min(0.85, globeGroup.rotation.x + velX));
        prevX = event.clientX;
        prevY = event.clientY;
        return;
      }

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(beaconMeshes.map((b) => b.beacon), false);
      if (hits.length > 0) {
        const hitHub = hits[0].object.userData.hub;
        if (currentHovered?.code !== hitHub.code) {
          currentHovered = hitHub;
          setHoveredHub(hitHub);
        }
        renderer.domElement.style.cursor = 'pointer';
      } else {
        if (currentHovered) {
          currentHovered = null;
          setHoveredHub(null);
        }
        renderer.domElement.style.cursor = 'grab';
      }
    };

    const onPointerUp = (event) => {
      if (isDragging && draggedDistance < 6) {
        updatePointer(event);
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(beaconMeshes.map((b) => b.beacon), false);
        if (hits.length > 0 && onSelectRef.current) {
          onSelectRef.current(hits[0].object.userData.hub);
        }
      }
      isDragging = false;
    };

    const onPointerCancel = () => {
      isDragging = false;
      isHovering = false;
      renderer.domElement.style.cursor = 'grab';
    };

    const onContextLost = (event) => {
      event.preventDefault();
    };

    const onPointerEnter = () => { isHovering = true; };
    const onPointerLeave = () => {
      isHovering = false;
      isDragging = false;
      parallaxX = 0;
      parallaxY = 0;
      setHoveredHub(null);
    };
    const onVisibility = () => { tabVisible = !document.hidden; };

    const dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    dom.addEventListener('pointerenter', onPointerEnter);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('webglcontextlost', onContextLost);
    document.addEventListener('visibilitychange', onVisibility);

    const io = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
    }, { threshold: 0.05 });
    io.observe(container);

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width === 0 || rect.height === 0) return;
      camera.aspect = rect.width / rect.height;
      camera.position.z = computeCameraZ(rect.width, rect.height);
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height);
    });
    ro.observe(container);

    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible || !tabVisible) return;

      const elapsed = clock.getElapsedTime();
      const activeCode = activeCountryRef.current;

      // Smooth mouse-parallax camera easing
      camera.position.x += (parallaxX - camera.position.x) * 0.04;
      camera.position.y += ((0.2 + parallaxY) - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);

      // Continuous elegant floating bob (never frozen!)
      if (!reducedMotionRef.current) {
        const floatY = Math.sin(elapsed * 0.95) * 0.085;
        globeGroup.position.y = floatY;
        silverRing.position.y = floatY * 0.9;
        emeraldRing.position.y = floatY * 0.72;
      }

      if (!isDragging) {
        globeGroup.rotation.y += velY;
        globeGroup.rotation.x = Math.max(-0.85, Math.min(0.85, globeGroup.rotation.x + velX));
        velX *= 0.92;
        velY *= 0.92;

        if (!reducedMotionRef.current) {
          const rotSpeed = isHovering ? 0.00085 : 0.0024;
          globeGroup.rotation.y += rotSpeed;
          cloudMesh.rotation.y += 0.00075;
          silverRing.rotation.z += 0.0016;
          emeraldRing.rotation.z -= 0.0013;
          stars.rotation.y -= 0.00025;
          satellite.position.set(Math.cos(elapsed * 1.15) * 1.9, Math.sin(elapsed * 1.15) * 1.9, 0);
        }
      }

      // Latitude light wave sweep
      if (!reducedMotionRef.current) {
        const wavePhase = (elapsed * 0.28) % 1;
        const latPos = (wavePhase - 0.5) * 2.1;
        const latScale = Math.max(0.26, Math.sqrt(Math.max(0, 1 - (latPos / 1.35) ** 2)));
        waveRing.position.y = latPos * 0.68;
        waveRing.scale.setScalar(latScale);
        waveMat.opacity = Math.sin(wavePhase * Math.PI) * 0.34;
      }

      beaconMeshes.forEach(({ beacon, mat, halo, haloMat, hub }, idx) => {
        const isActive = Boolean(activeCode) && hub.code === activeCode;
        const isHover = currentHovered?.code === hub.code;
        mat.color.set(isActive ? '#f59e0b' : isHover ? '#ffffff' : '#6ee7b7');
        haloMat.color.set(isActive ? '#f59e0b' : '#38bdf8');
        beacon.scale.setScalar(isActive ? 1.44 : isHover ? 1.3 : 1);
        const pulse = reducedMotionRef.current ? 1 : 1 + 0.26 * Math.sin(elapsed * 2.5 + idx);
        halo.scale.setScalar(pulse * (isActive ? 1.34 : 1));
      });

      arcItems.forEach(({ from, to, curve, lineMat, packet, packetMat, speed, offset }) => {
        const highlighted = Boolean(activeCode && (from.code === activeCode || to.code === activeCode)) || from.code === currentHovered?.code || to.code === currentHovered?.code;
        lineMat.opacity = highlighted ? 0.68 : 0.28;
        packetMat.opacity = reducedMotionRef.current ? 0 : (highlighted ? 1 : 0.78);
        if (!reducedMotionRef.current) {
          const t = (elapsed * speed + offset) % 1;
          curve.getPointAt(t, packet.position);
        }
      });

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dom.removeEventListener('pointerenter', onPointerEnter);
      dom.removeEventListener('pointerleave', onPointerLeave);
      dom.removeEventListener('webglcontextlost', onContextLost);
      document.removeEventListener('visibilitychange', onVisibility);
      disposables.forEach((item) => item.dispose());
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, []);

  return (
    <div ref={containerRef} className="globe-canvas-wrap" role="region" aria-label="Interactive floating 3D Earth showing global news hubs">
      {hoveredHub && (
        <div className="globe-tooltip">
          <div>
            <strong>{hoveredHub.name}</strong> · {hoveredHub.region}
          </div>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#6ee7b7', fontWeight: 600 }}>
            Explore news <ArrowUpRight size={14} />
          </span>
        </div>
      )}
    </div>
  );
}
