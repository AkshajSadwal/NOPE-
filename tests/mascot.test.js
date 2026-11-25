import { describe, expect, it, vi } from "vitest";
import { Scene } from "three";
import { aiCharacterMode, CHARACTER_STATES, createCharacterController } from "../frontend/lib/mascot-controller.js";
import { applyCharacterPose, createMascot, FULL_FUR_COUNT, nearEye, pebbleGeometry, sampleCoat } from "../frontend/lib/mascot-model.js";
import { createSpeechAnalysis, SPEECH_MOUTH } from "../frontend/lib/speech-mouth.js";

describe("mascot coat", () => {
  it("has exactly 5,000 deterministic, outward-facing fibers with only eye clearances", () => {
    const body = pebbleGeometry();
    const coat = sampleCoat(body);
    expect(coat.lengths).toHaveLength(FULL_FUR_COUNT);
    expect(sampleCoat(body)).toEqual(coat);
    const octants = Array(8).fill(0);
    for (let i = 0; i < FULL_FUR_COUNT; i++) {
      const [x, y, z] = coat.roots.slice(i * 3, i * 3 + 3);
      expect(nearEye(x, y, z)).toBe(false);
      const normal = coat.directions.slice(i * 3, i * 3 + 3);
      expect(Math.hypot(...normal)).toBeCloseTo(1, 5);
      expect(x * normal[0] + y * normal[1] + z * normal[2]).toBeGreaterThan(0);
      octants[Number(x > 0) + 2 * Number(y > 0) + 4 * Number(z > 0)]++;
    }
    expect(Math.min(...octants)).toBeGreaterThan(350);
    body.dispose();
  });
});

describe("character presentation", () => {
  it("looks from left to right during the butterfly flyby, then returns to idle", () => {
    const controller = createCharacterController();
    const config = { mode: "BUTTERFLY", enteredAt: 0 };
    const arrival = controller.sample(config, 0);
    for (let now = 15; now < 2800; now += 15) controller.sample(config, now);
    const departure = controller.sample(config, 2800);
    expect(arrival.gazeX).toBeLessThan(0);
    expect(departure.gazeX).toBeGreaterThan(0);
    expect(departure.ry - arrival.ry).toBeGreaterThan(0.4);
    expect(controller.sample(config, 3410).state).toBe("IDLE");
  });

  it("closes both eyes and smiles when petted, restarting on another tap", () => {
    const controller = createCharacterController();
    const mascot = createMascot(new Scene());
    const firstPet = controller.sample({ mode: "PETTING", enteredAt: 0 }, 0);
    applyCharacterPose(mascot, firstPet, 0, false);
    for (const eye of mascot.eyes) expect(eye.scale.y).toBeCloseTo(0.1);
    expect(mascot.smile.visible).toBe(true);
    const still = { mode: "PETTING", enteredAt: 1000, still: true };
    const secondPet = controller.sample(still, 1750);
    expect(secondPet).toMatchObject({ state: "PETTING", eyeY: 0.1, smile: 1, y: 0, stretch: 1 });
    const idle = controller.sample(still, 2650);
    expect(idle).toMatchObject({ state: "IDLE", eyeY: 1, smile: 0 });
    applyCharacterPose(mascot, idle, 2650, true);
    expect(mascot.smile.visible).toBe(false);
  });

  it("keeps the Epic palette during speech and makes new standard mascots with the original colors", () => {
    const epic = createMascot(new Scene(), "epic");
    const standard = createMascot(new Scene());
    for (const still of [false, true]) {
      const pose = createCharacterController().sample({ mode: "SPEAKING", still }, 500);
      applyCharacterPose(epic, pose, 500, still);
      expect(epic.fur.material.color.getHexString()).toBe("32313b");
      expect(epic.eyes[0].children[1].material.color.getHexString()).toBe("a81039");
    }
    expect(epic.face.children.length).toBe(standard.face.children.length + 2);
    expect(standard.fur.material.color.getHexString()).toBe("ffffff");
    expect(standard.eyes[0].children[1].material.color.getHexString()).toBe("171525");
  });
  it("returns finite poses for every state and keeps reduced motion static", () => {
    for (const mode of Object.keys(CHARACTER_STATES)) {
      const controller = createCharacterController();
      const a = controller.sample({ mode, still: true }, 200);
      const b = controller.sample({ mode, still: true }, 500);
      for (const pose of [a, b]) for (const [key, value] of Object.entries(pose)) if (key !== "state") expect(Number.isFinite(value)).toBe(true);
      for (const key of ["x", "y", "rx", "ry", "rz", "scale", "stretch", "gazeX", "gazeY"]) expect(a[key]).toBe(b[key]);
    }
  });
  it("returns one-shot reactions to idle and prevents idle cues interrupting speech", () => {
    const controller = createCharacterController();
    controller.sample({ mode: "EVENT_NO" }, 0);
    expect(controller.sample({ mode: "EVENT_NO" }, 1500).state).toBe("IDLE");
    expect(controller.sample({ mode: "EVENT_NO" }, 1700).state).toBe("IDLE");
    controller.sample({ mode: "SPEAKING" }, 1800);
    expect(controller.react("HAPPY", 1900)).toBe(false);
    expect(controller.sample({ mode: "EXIT" }, 2000).state).toBe("EXIT");
  });
  it("follows quiet speech, vowels and pauses and releases the shared analyser on exit", () => {
    let level = 0.018;
    const connect = vi.fn(), disconnect = vi.fn();
    const createSource = vi.fn(() => ({ connect, disconnect }));
    const close = vi.fn().mockResolvedValue();
    const Context = vi.fn(function AudioContext() {
      this.state = "running";
      this.createAnalyser = () => ({ connect() {}, getFloatTimeDomainData: (samples) => samples.fill(level) });
      this.createMediaElementSource = createSource;
      this.close = close;
    });
    vi.stubGlobal("window", { AudioContext: Context });
    try {
      const audio = { volume: 1, muted: false, paused: false, ended: false };
      const analysis = createSpeechAnalysis(), controller = createCharacterController();
      const config = { mode: "SPEAKING", mouth: analysis.sample };
      analysis.track(audio, true);
      expect(controller.sample(config, 16).mouth).toBeGreaterThan(0.25);
      level = 0.16;
      const vowel = controller.sample(config, 48);
      expect(vowel.mouth).toBeGreaterThan(0.75);
      const mascot = createMascot(new Scene());
      applyCharacterPose(mascot, vowel, 48, false);
      expect(mascot.mouth.scale.y).toBeCloseTo(0.008 + vowel.mouth * SPEECH_MOUTH.shapeScale);
      level = 0;
      expect(controller.sample(config, 100).mouth).toBeLessThan(vowel.mouth);
      expect(controller.sample({ ...config, still: true }, 115).mouth).toBe(0);
      analysis.track(audio, false);
      expect(controller.sample(config, 120).mouth).toBe(0);
      analysis.track(audio, true);
      expect(Context).toHaveBeenCalledOnce();
      expect(createSource).toHaveBeenCalledOnce();
      audio.muted = true;
      expect(controller.sample(config, 136).mouth).toBe(0);
      analysis.close();
      expect(disconnect).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("gives each new reaction a distinct pose and suppresses winks in reduced motion", () => {
    const modes = ["GREETING", "CURIOUS", "WINK", "STRETCH", "LOCKED_IN", "COPYING"];
    const poses = modes.map((mode) => {
      const controller = createCharacterController();
      controller.sample({ mode }, 0);
      return controller.sample({ mode }, 500);
    });
    expect(new Set(poses.map(({ x, y, rx, ry, rz, wink }) =>
      [x, y, rx, ry, rz, wink].map((n) => n.toFixed(4)).join(","))).size).toBe(modes.length);
    expect(poses[2].wink).toBeGreaterThan(0);
    expect(createCharacterController().sample({ mode: "WINK", still: true }, 500).wink).toBe(0);
    expect(aiCharacterMode({ status: "submitted" })).toBe("LOCKED_IN");
  });
  it("uses only public AI status and honors absent/copy/reveal signals", () => {
    expect(aiCharacterMode({ status: "absent" }, { phase: "FINISHED" })).toBe("SAD");
    expect(aiCharacterMode({ status: "copying" })).toBe("COPYING");
    expect(aiCharacterMode({ status: "submitted", answer: "secret" })).toBe(aiCharacterMode({ status: "submitted", answer: "different" }));
    expect(aiCharacterMode({ status: "submitted" }, { phase: "LOCKED" })).toBe("ROUND_REVEAL");
    expect(aiCharacterMode({ status: "revealed", reaction: "success" })).toBe("CELEBRATING");
    expect(aiCharacterMode({ status: "revealed" }, { multipleCollisions: true })).toBe("SURPRISED");
  });
});
