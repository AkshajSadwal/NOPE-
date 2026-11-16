import { describe, expect, it } from "vitest";
import { aiCharacterMode, CHARACTER_STATES, createCharacterController } from "../frontend/lib/mascot-controller.js";
import { FULL_FUR_COUNT, nearEye, pebbleGeometry, sampleCoat } from "../frontend/lib/mascot-model.js";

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
  it("aligns speech to supplied timeline regardless of when the component mounts", () => {
    const a = createCharacterController(), b = createCharacterController();
    const config = { mode: "SPEAKING", enteredAt: 100, wordMs: 145 };
    expect(a.sample(config, 817).mouth).toBe(b.sample(config, 817).mouth);
  });
  it("uses only public AI status and honors absent/copy/reveal signals", () => {
    expect(aiCharacterMode({ status: "absent" }, { phase: "FINISHED" })).toBe("SAD");
    expect(aiCharacterMode({ status: "copying" })).toBe("THINKING");
    expect(aiCharacterMode({ status: "submitted", answer: "secret" })).toBe(aiCharacterMode({ status: "submitted", answer: "different" }));
    expect(aiCharacterMode({ status: "submitted" }, { phase: "LOCKED" })).toBe("ROUND_REVEAL");
    expect(aiCharacterMode({ status: "revealed", reaction: "success" })).toBe("CELEBRATING");
    expect(aiCharacterMode({ status: "revealed" }, { multipleCollisions: true })).toBe("SURPRISED");
  });
});
