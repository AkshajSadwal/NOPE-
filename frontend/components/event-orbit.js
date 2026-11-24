"use client";

import { useEffect, useRef } from "react";
import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group,
  LineLoop, LineBasicMaterial, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Points,
  PointsMaterial, Scene, SRGBColorSpace, WebGLRenderer,
} from "three";
import { eventSpin } from "../../shared/event-spin";
import { drawHolographicCard } from "../lib/holographic-card";
import { seededRandom } from "../lib/mascot-controller";
import { orbitalCards, orbitMotion, progress } from "../lib/round-presentation";

const smooth = (p) => p * p * (3 - 2 * p);
const tau = Math.PI * 2;

function makeAtmosphere(random) {
  const colors = ["#61c9ff", "#5687ff", "#bacfff", "#fda272", "#7557aa"];
  const positions = [], shades = [];
  for (let i = 0; i < 650; i++) {
    const radius = 1.35 + random() * 5.2;
    const angle = random() * tau;
    positions.push(Math.sin(angle) * radius, (random() - 0.49) * 2.7, Math.cos(angle) * radius);
    const color = new Color(colors[Math.floor(random() * colors.length)]).multiplyScalar(0.36 + random() * 0.74);
    shades.push(color.r, color.g, color.b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(shades, 3));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const context = canvas.getContext("2d");
  const center = context.createRadialGradient(12, 12, 0, 12, 12, 12);
  center.addColorStop(0, "#fff");
  center.addColorStop(0.28, "#fffc");
  center.addColorStop(1, "#fff0");
  context.fillStyle = center;
  context.fillRect(0, 0, 24, 24);
  return new Points(geometry, new PointsMaterial({ size: 0.073, map: new CanvasTexture(canvas), transparent: true,
    vertexColors: true, depthWrite: false, blending: AdditiveBlending }));
}

export default function EventOrbit({ timeline, nowAtReceipt, receivedAt, onFailure }) {
  const surface = useRef(null);
  const clock = useRef({ nowAtReceipt, receivedAt });
  useEffect(() => { clock.current = { nowAtReceipt, receivedAt }; }, [nowAtReceipt, receivedAt]);

  useEffect(() => {
    const host = surface.current;
    let renderer;
    try { renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" }); }
    catch { const task = requestAnimationFrame(onFailure); return () => cancelAnimationFrame(task); }
    renderer.setClearColor(0x070a18, 0);
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    host.append(renderer.domElement);

    const random = seededRandom(timeline.seed);
    const scene = new Scene();
    const orbit = new Group();
    orbit.rotation.z = 0.18;
    orbit.position.y = 0.42;
    orbit.scale.x = 1.18;
    scene.add(orbit);
    const camera = new PerspectiveCamera(33, 1, 0.1, 38);
    const cardGeometry = new PlaneGeometry(1.00, 1.34);
    const cards = orbitalCards(timeline);
    const orbitCardScale = cards.length >= 20 ? 0.85 : 1;
    const selected = cards.find(({ id }) => id === timeline.selectedId);
    const meshes = cards.map((card) => {
      const sheet = document.createElement("canvas");
      sheet.width = 192;
      sheet.height = 256;
      drawHolographicCard(sheet.getContext("2d"), card.id, card.ring);
      const texture = new CanvasTexture(sheet);
      texture.colorSpace = SRGBColorSpace;
      const mesh = new Mesh(cardGeometry, new MeshBasicMaterial({ map: texture, side: DoubleSide, transparent: true, depthWrite: false }));
      orbit.add(mesh);
      return mesh;
    });
    const stars = makeAtmosphere(random);
    orbit.add(stars);
    const rings = [...new Map(cards.map((card) => [card.ring, card])).values()].map(({ radius, height }) => {
      const positions = Array.from({ length: 100 }, (_, index) => {
        const angle = index / 100 * tau;
        return [Math.sin(angle) * radius, height - 0.60, Math.cos(angle) * radius];
      }).flat();
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
      const line = new LineLoop(geometry, new LineBasicMaterial({ color: "#5687ff", transparent: true, opacity: 0.17, depthWrite: false }));
      orbit.add(line);
      return line;
    });

    let frame, fit = 1, lastNow = timeline.startedAt, lastImpact;
    function render(localNow) {
      frame = undefined;
      if (document.hidden) return;
      const { nowAtReceipt, receivedAt } = clock.current;
      const now = Math.min(timeline.endsAt, Math.max(lastNow, nowAtReceipt + Math.max(0, localNow - receivedAt)));
      lastNow = now;
      const shot = progress(now, timeline.startedAt, timeline.endsAt);
      camera.position.set(0.36 * Math.sin(Math.PI * shot), 4.25 * fit, (9.95 - 0.23 * shot) * fit);
      camera.lookAt(0, -0.37, 0);
      const { travel, speed } = orbitMotion(timeline, now);
      const brake = smooth(progress(now, timeline.lockAt, timeline.revealAt));
      const materialize = smooth(progress(now, timeline.startedAt, timeline.accelerateAt));
      const reveal = smooth(progress(now, timeline.revealAt, timeline.endsAt));
      const elapsed = now - timeline.startedAt;
      const accent = eventSpin.accents.reduce((peak, at) => elapsed < at ? peak : Math.max(peak, 1 - (elapsed - at) / 105), 0);
      const hasImpact = now >= timeline.revealAt;
      const pulse = progress(now, timeline.revealAt, timeline.revealAt + 400);
      const impact = hasImpact ? (1 - pulse) ** 2 : 0;
      const flash = impact.toFixed(3);
      if (flash !== lastImpact) {
        host.style.setProperty("--orbit-impact", flash);
        host.style.setProperty("--orbit-pulse-size", String(0.55 + 1.35 * pulse));
        lastImpact = flash;
      }
      stars.rotation.y = -travel * 0.26;
      stars.material.opacity = materialize * (0.6 + 0.28 * speed + 0.12 * accent - 0.26 * reveal);
      rings.forEach((ring) => { ring.material.opacity = materialize * (0.08 + 0.14 * speed + 0.08 * accent) * (1 - reveal); });
      cards.forEach((card, index) => {
        const mesh = meshes[index];
        const angle = card.angle + travel * card.speed;
        const front = 0.5 + 0.5 * Math.cos(angle);
        const isSelected = card === selected;
        const appears = smooth(progress(materialize, card.ring * 0.15, 0.72 + card.ring * 0.14));
        const sway = 0.07 * Math.sin(travel * 3.2 + card.id * 2.1) * (1 - brake);
        const depth = Math.cos(angle) * card.radius;
        mesh.position.set(Math.sin(angle) * card.radius, card.height + sway, depth);
        mesh.rotation.set(-0.10 + 0.12 * Math.sin(angle), angle, 0.08 * Math.cos(angle));
        mesh.scale.setScalar(orbitCardScale * (0.86 + appears * 0.14));
        mesh.material.opacity = appears * (0.54 + 0.32 * front + 0.08 * speed + 0.06 * accent);
        if (isSelected) {
          mesh.material.opacity += brake * (1 - mesh.material.opacity);
          if (hasImpact) {
            const revealScale = fit > 1.2 ? 1.60 : 1.79;
            mesh.renderOrder = 1;
            mesh.position.set(0, card.height * (1 - reveal) + 1.08 * reveal, depth * (1 - reveal) + 4.35 * reveal);
            mesh.rotation.set(-0.10 - 0.33 * reveal, 0, -orbit.rotation.z * reveal);
            mesh.scale.setScalar(orbitCardScale + reveal * (revealScale - orbitCardScale) + 0.08 * impact);
            mesh.material.color.setScalar(1 + 0.45 * impact);
          }
        } else {
          mesh.material.opacity *= (1 - reveal) ** 2;
        }
      });
      renderer.render(scene, camera);
      if (host.dataset.ready !== "true") host.dataset.ready = "true";
      if (now < timeline.endsAt) frame = requestAnimationFrame(render);
    }
    const refresh = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = document.hidden ? undefined : requestAnimationFrame(render);
    };
    const resize = new ResizeObserver(() => {
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      fit = Math.max(1, 1.72 / camera.aspect);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      refresh();
    });
    resize.observe(host);
    const contextLost = (event) => { event.preventDefault(); onFailure(); };
    renderer.domElement.addEventListener("webglcontextlost", contextLost);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      for (const mesh of [...meshes, ...rings, stars]) {
        if (mesh.geometry !== cardGeometry) mesh.geometry.dispose();
        mesh.material.map?.dispose();
        mesh.material.dispose();
      }
      cardGeometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      delete host.dataset.ready;
    };
  }, [timeline, onFailure]);

  return <div className="event-orbit-canvas" ref={surface} aria-hidden="true" />;
}
