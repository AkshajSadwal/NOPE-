import { createHash, randomBytes } from "node:crypto";

export const newSeed = () => randomBytes(24).toString("hex");

export function seeded(seed) {
  let index = 0;
  return () => {
    const buffer = createHash("sha256").update(seed + ":" + index++).digest();
    return (buffer.readUInt32BE() * 0x200000 + (buffer.readUInt32BE(4) >>> 11)) / 0x20000000000000;
  };
}

export const pick = (values, rng) => values[Math.floor(rng() * values.length)];

export function weighted(values, weight, rng) {
  const total = values.reduce((sum, value) => sum + weight(value), 0);
  if (!total) return undefined;
  let roll = rng() * total;
  return values.find((value) => (roll -= weight(value)) < 0);
}

export function sample(values, count, rng) {
  const shuffled = [...values];
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(rng() * (shuffled.length - i));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}
