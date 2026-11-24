import { pick } from "./random.js";

export function mathQuestion(config, rng) {
  const operation = pick(["+", "\u2212", "\u00d7", "\u00f7"], rng);
  const integer = ([min, max]) => min + Math.floor(rng() * (max - min + 1));
  let a, b, solution;
  switch (operation) {
    case "+": a = integer(config.add); b = integer(config.add); solution = a + b; break;
    case "\u2212": {
      a = integer(config.add); b = integer(config.add);
      if (a < b) [a, b] = [b, a];
      solution = a - b;
      break;
    }
    case "\u00d7": a = integer(config.multiply); b = integer(config.multiply); solution = a * b; break;
    default: b = integer(config.divisor); solution = integer(config.quotient); a = b * solution; break;
  }
  return { text: a + " " + operation + " " + b, solution };
}
