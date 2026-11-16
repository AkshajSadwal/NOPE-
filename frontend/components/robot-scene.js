"use client";

import { useEffect, useRef, useState } from "react";
import {
  AmbientLight, BufferGeometry, DataTexture, DirectionalLight, Float32BufferAttribute, Group,
  LinearFilter, LinearMipmapLinearFilter, LineBasicMaterial, LineSegments, MathUtils, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, PerspectiveCamera, RedFormat, RepeatWrapping,
  Scene, SphereGeometry, Vector3, WebGLRenderer,
} from "three";

const size = 1.17;

function pebble(x, y, z) {
  const wave = 1 + 0.022 * Math.sin(4 * x + 3 * y) * Math.cos(3 * z - y);
  return [1.10 * x * wave * (1 - 0.08 * y), 0.75 * y * wave - 0.075 * x, 0.63 * z * wave * (1 + 0.08 * x)];
}

function pebbleGeometry() {
  const shape = new SphereGeometry(1, 48, 32);
  const points = shape.attributes.position;
  for (let i = 0; i < points.count; i++) {
    points.setXYZ(i, ...pebble(points.getX(i), points.getY(i), points.getZ(i)));
  }
  shape.computeVertexNormals();
  return shape;
}

function velvetTexture() {
  const side = 128;
  const data = new Uint8Array(side * side);
  let seed = 213;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = 72 + (seed >>> 25);
  }
  const texture = new DataTexture(data, side, side, RedFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function fuzzGeometry() {
  const strands = 3700;
  const vertices = [];
  const direction = new Vector3();
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < strands; i++) {
    const y = 1 - (i + 0.5) * 2 / strands;
    const ring = Math.sqrt(1 - y * y);
    const x = Math.cos(i * goldenAngle) * ring;
    const z = Math.sin(i * goldenAngle) * ring;
    // Leave the face smooth around the eyes and mouth.
    if (z > 0.82 && Math.abs(x) < 0.46 && y > -0.54 && y < 0.28) continue;
    const [px, py, pz] = pebble(x, y, z);
    direction.set(x / 1.10 - 0.14, y / 0.75 + 0.1, z / 0.63).normalize();
    const length = 0.010 + 0.019 * (0.5 + 0.5 * Math.sin(i * 13.534));
    vertices.push(px, py, pz, px + direction.x * length, py + direction.y * length, pz + direction.z * length);
  }
  return new BufferGeometry().setAttribute("position", new Float32BufferAttribute(vertices, 3));
}

function createMascot(scene) {
  const group = new Group();
  scene.add(group);
  const coat = velvetTexture();
  const body = new Mesh(pebbleGeometry(), new MeshPhysicalMaterial({
    color: "#f0e8d8", roughness: 0.94, bumpMap: coat, bumpScale: 0.033,
    sheen: 0.86, sheenRoughness: 0.75, sheenColor: "#fff0db",
  }));
  group.add(body);
  group.add(new LineSegments(fuzzGeometry(), new LineBasicMaterial({
    color: "#fff0dd", transparent: true, opacity: 0.32, depthWrite: false,
  })));

  const shape = new SphereGeometry(1, 18, 14);
  const eye = new MeshPhysicalMaterial({ color: "#20182c", roughness: 0.24, clearcoat: 0.52, clearcoatRoughness: 0.3 });
  const socket = new MeshPhysicalMaterial({ color: "#aa968d", roughness: 0.95 });
  const glint = new MeshBasicMaterial({ color: "#eee1f3", transparent: true, opacity: 0.75 });
  const mouthInk = new MeshPhysicalMaterial({ color: "#35243e", roughness: 0.68 });
  const face = new Group();
  const eyes = new Group();
  group.add(face);
  face.add(eyes);
  const addFaceDetail = (parent, material, position, scale) => {
    const mesh = new Mesh(shape, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  };
  for (const x of [-0.26, 0.26]) {
    const z = x > 0 ? 0.618 : 0.599;
    addFaceDetail(eyes, socket, [x, -0.04, z - 0.026], [0.126, 0.151, 0.033]);
    addFaceDetail(eyes, eye, [x, -0.04, z], [0.105, 0.132, 0.044]);
    addFaceDetail(eyes, glint, [x - 0.026, -0.001, z + 0.041], [0.019, 0.025, 0.008]);
  }
  const mouth = addFaceDetail(face, mouthInk, [0, -0.28, 0.602], [0.071, 0.028, 0.041]);
  mouth.visible = false;
  return { group, face, eyes, mouth, coat };
}

function poseMascot(robot, { mode, still, enteredAt, wordMs = 145 }, now, pose) {
  const lastFrame = pose.last;
  if (pose.mode !== mode) {
    pose.mode = mode;
    pose.entered = now;
  }
  pose.last = now;
  const elapsed = Math.max(0, now - (enteredAt ?? pose.entered)) / 1000;
  const t = now / 1000;
  const fade = Math.exp(-4.2 * elapsed);
  const appear = ["event", "appearing", "transition"].includes(mode);
  const celebrating = mode === "success" || mode === "event";
  const setback = mode === "setback" || mode === "no-event";
  const thinking = mode === "thinking";
  const speaking = mode === "speaking";
  const speech = speaking ? Math.sin((elapsed * 1000 % wordMs) / wordMs * Math.PI) ** 2 : 0;
  const bounce = celebrating ? Math.sin(Math.PI * Math.min(1, elapsed / 0.82)) : 0;
  const wobble = setback ? Math.sin(elapsed * 12) * Math.exp(-2.9 * elapsed) : 0;
  const turn = Math.sin(t * 0.98);
  const gaze = Math.tanh(Math.sin(t * 0.75) * 2.6);
  const opening = appear ? 0.68 + 0.32 * MathUtils.smoothstep(elapsed, 0, 0.48) + 0.05 * Math.sin(elapsed * 13) * fade : 1;
  const breathe = 0.012 * Math.sin(t * 2.0);
  const { group, face, eyes, mouth } = robot;
  const dt = Math.min(0.06, Math.max(0, (now - (lastFrame ?? now)) / 1000));
  const blend = (current, target) => lastFrame == null || still ? target : MathUtils.damp(current, target, 14, dt);
  group.position.x = blend(group.position.x, still ? 0 : 0.065 * wobble);
  group.position.y = blend(group.position.y, still ? 0 : 0.105 * Math.sin(t * 2.25) + 0.029 * speech + 0.24 * bounce);
  group.rotation.x = blend(group.rotation.x, still ? 0.03 : 0.06 * Math.cos(t * 2.25) - 0.12 * (setback ? fade : 0));
  group.rotation.y = blend(group.rotation.y, still ? 0.05 : turn * 0.15 + (thinking ? 0.14 * gaze : 0) + 0.83 * bounce);
  group.rotation.z = blend(group.rotation.z, still ? -0.035 : -0.025 + 0.05 * Math.sin(t * 1.35) + 0.21 * wobble + 0.08 * speech);
  group.scale.set(
    blend(group.scale.x, size * (still ? 1 : opening * (1 - breathe / 2))),
    blend(group.scale.y, size * (still ? 1 : opening * (1 + breathe))),
    blend(group.scale.z, size * (still ? 1 : opening)),
  );
  const blink = (t + 1.2) % 5.9;
  eyes.scale.y = still ? 1 : blink > 0.16 ? 1 : Math.max(0.10, Math.abs(blink / 0.08 - 1));
  face.position.x = blend(face.position.x, still ? 0 : (thinking ? gaze * 0.031 : turn * 0.012));
  mouth.visible = speaking || celebrating && elapsed > 0.18 && elapsed < 0.77 || setback && elapsed < 0.36;
  mouth.scale.y = speaking ? 0.021 + 0.055 * (still ? 0.3 : speech) : 0.033;
}

export default function RobotScene({ fallback, visible, still, mode, enteredAt, wordMs }) {
  const surface = useRef(null);
  const controls = useRef(null);
  const settings = useRef({ visible, still, mode, enteredAt, wordMs });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (failed) return;
    const target = surface.current;
    const canvas = document.createElement("canvas");
    target.append(canvas);
    let renderer;
    try {
      renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      // A static mascot remains available when WebGL is disabled.
      canvas.remove();
      const fallbackFrame = requestAnimationFrame(() => setFailed(true));
      return () => cancelAnimationFrame(fallbackFrame);
    }

    const scene = new Scene();
    const camera = new PerspectiveCamera(35, 1, 0.1, 25);
    camera.position.z = 5;
    scene.add(new AmbientLight("#f2eafb", 0.85));
    for (const [color, intensity, x, y, z] of [
      ["#fff2df", 1.98, -3, 5, 4], ["#b8a7f5", 0.32, 3, -2, 1], ["#f7e3cb", 1.28, 2, 3, -4],
    ]) {
      const light = new DirectionalLight(color, intensity);
      light.position.set(x, y, z);
      scene.add(light);
    }
    const mascot = createMascot(scene);
    const pose = {};
    let frame = 0;
    let canDraw = false;
    const draw = (now) => {
      frame = 0;
      const config = settings.current;
      if (!canDraw || !config.visible || document.hidden) return;
      poseMascot(mascot, config, now, pose);
      renderer.render(scene, camera);
      if (!config.still) frame = requestAnimationFrame(draw);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = target;
      canDraw = width > 0 && height > 0;
      if (!canDraw) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
      renderer.setSize(width, height, false);
      refresh();
    };
    const resize = new ResizeObserver(measure);
    const loseContext = () => setFailed(true);
    resize.observe(target);
    canvas.addEventListener("webglcontextlost", loseContext);
    document.addEventListener("visibilitychange", refresh);
    controls.current = { refresh };
    measure();

    return () => {
      controls.current = null;
      cancelAnimationFrame(frame);
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", loseContext);
      document.removeEventListener("visibilitychange", refresh);
      const geometries = new Set();
      const materials = new Set();
      scene.traverse((item) => {
        if (item.geometry) geometries.add(item.geometry);
        if (item.material) materials.add(item.material);
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      mascot.coat.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [failed]);

  useEffect(() => {
    settings.current = { visible, still, mode, enteredAt, wordMs };
    controls.current?.refresh();
  }, [visible, still, mode, enteredAt, wordMs]);

  return failed ? fallback : <div ref={surface} className="robot-surface" />;
}
