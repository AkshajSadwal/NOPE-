import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { projectRoot } from "../../shared/environment.js";
import { pick } from "./random.js";
import { LIMIT } from "./settings.js";
import { MAX_ANSWER_LENGTH } from "../../shared/answers.js";

export function normalize(text) {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

const validText = (text, max) => typeof text === "string" && text.length <= max &&
  normalize(text).length > 0 && !/[\p{Cc}\p{Cf}]/u.test(text);
const identifier = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/u.test(value);

function compile(category, version, fixture = false) {
  const { id, title, topic = "General" } = category ?? {};
  if (!identifier(id) || (!fixture && id.startsWith("numeric-")) || !validText(title, 140) ||
      !validText(topic, 48) || !Array.isArray(category.answers) ||
      category.answers.length < 1 || category.answers.length > LIMIT) {
    throw new Error("Invalid category metadata: " + (id ?? "missing ID"));
  }
  const index = new Map();
  const answers = category.answers.map((value, i) => {
    const { text, aliases = [] } = typeof value === "string" ? { text: value } : (value ?? {});
    if (!validText(text, MAX_ANSWER_LENGTH) || !Array.isArray(aliases) || aliases.length > 20 ||
        !aliases.every((alias) => validText(alias, MAX_ANSWER_LENGTH))) throw new Error("Invalid answer in " + id);
    const answer = { id: id + "." + (i + 1), text: text.trim() };
    for (const spelling of [text, ...aliases]) {
      const key = normalize(spelling);
      if (index.has(key)) throw new Error("Duplicate canonical answer or alias in " + id + ": " + spelling);
      index.set(key, answer);
    }
    return answer;
  });
  const hash = createHash("sha256").update(JSON.stringify(category.answers)).digest("hex").slice(0, 16);
  return { id, title: title.trim(), topic, version: version + ":" + hash, fixture, answers, count: answers.length, index };
}

export function makeCatalog(source, { numericFallback = true } = {}) {
  if (!identifier(source?.version) || !Array.isArray(source.categories) || source.categories.length > 5000) {
    throw new Error("Expected a versioned category catalog with at most 5000 categories.");
  }
  const index = new Map();
  const seen = new Set();
  const add = (category) => {
    if (seen.has(category.id)) throw new Error("Duplicate category: " + category.id);
    seen.add(category.id);
    if (!index.has(category.count)) index.set(category.count, []);
    index.get(category.count).push(category);
  };
  for (const category of source.categories) add(compile(category, source.version));
  if (numericFallback) {
    for (let count = 1; count <= LIMIT; count++) {
      for (const start of [1, 101, 201, 301, 401, 501, 601, 701]) {
        add(compile({
          id: "numeric-" + start + "-" + count,
          title: "Choose an integer from " + start + " to " + (start + count - 1),
          topic: "Numbers",
          answers: Array.from({ length: count }, (_, i) => String(start + i)),
        }, "numeric-1", true));
      }
    }
  }
  return {
    version: source.version,
    eligible({ min, max }, used) {
      const candidates = [];
      for (let count = min; count <= Math.min(max, LIMIT); count++) {
        for (const category of index.get(count) ?? []) {
          if (!used.has(category.id)) candidates.push(category);
        }
      }
      return candidates;
    },
  };
}

export function loadCatalog(settings) {
  const custom = process.env.CATEGORY_CATALOG;
  if (!custom) {
    const folder = new URL("../data/categories/", import.meta.url);
    let files;
    try { files = readdirSync(folder, { withFileTypes: true }); }
    catch (error) { if (error.code !== "ENOENT") throw error; files = []; }
    const names = files.filter((file) => file.isFile() && /\.json$/iu.test(file.name)).map(({ name }) => name).sort();
    if (names.length) {
      const categories = [];
      const hash = createHash("sha256");
      for (const name of names) {
        const content = readFileSync(new URL(encodeURIComponent(name), folder), "utf8");
        const source = JSON.parse(content.replace(/^\uFEFF/u, ""));
        if (!identifier(source?.version) || !Array.isArray(source.categories)) throw new Error("Invalid category catalog: " + name);
        hash.update(content).update("\0");
        categories.push(...source.categories);
      }
      return makeCatalog({ version: "library-" + hash.digest("hex").slice(0, 16), categories }, settings);
    }
  }
  const file = custom ? resolve(projectRoot, custom) : new URL("../data/categories.json", import.meta.url);
  let json;
  try {
    json = readFileSync(file, "utf8");
  } catch (error) {
    if (custom || error.code !== "ENOENT") throw error;
    json = readFileSync(new URL("../data/sample.json", import.meta.url), "utf8");
  }
  return makeCatalog(JSON.parse(json.replace(/^\uFEFF/u, "")), settings);
}

export function bounds(phase, players, previous) {
  const lower = { normal: players * 2, hard: players + 1, brutal: 1 };
  const upper = { normal: Math.ceil(3.5 * players) - 1, hard: Math.floor(2.5 * players), brutal: Math.floor(1.5 * players) };
  return { min: lower[phase], max: Math.min(upper[phase], previous == null ? LIMIT : previous - 1) };
}

export function planCategory(match, players, settings, rng) {
  if (!Number.isInteger(players) || players < 2 || players > 20) return { error: "INVALID_PLAYER_COUNT" };
  let phase = match.earlyBrutal || match.number >= 7 ? "brutal" : match.number >= 4 ? "hard" : "normal";
  let interval = bounds(phase, players, match.previous);
  let earlyBrutal = match.earlyBrutal;
  if (interval.min > interval.max && phase !== "brutal") {
    phase = "brutal";
    earlyBrutal = true;
    interval = bounds(phase, players, match.previous);
  }
  if (interval.min > interval.max) return { error: "RULE_CONFLICT" };
  const eligible = match.catalog.eligible(interval, match.used);
  if (!eligible.length) return { error: "CONTENT_UNAVAILABLE" };

  let nearest = eligible;
  if (phase === "brutal") {
    const target = settings.brutalCount === "max" ? interval.max : Math.min(players, interval.max);
    const distance = Math.min(...eligible.map((category) => Math.abs(category.count - target)));
    nearest = eligible.filter((category) => Math.abs(category.count - target) === distance);
  }
  const preferred = nearest.filter((category) => !category.fixture);
  return { phase, earlyBrutal, interval, eligible, category: pick(preferred.length ? preferred : nearest, rng) };
}

export function exactCategory(match, count, rng) {
  const eligible = match.catalog.eligible({ min: count, max: count }, match.used);
  const actual = eligible.filter((category) => !category.fixture);
  return pick(actual.length ? actual : eligible, rng);
}

export function categoryPair(eligible, rng) {
  if (eligible.length < 2) return null;
  const byCount = Map.groupBy(eligible, (category) => category.count);
  const buckets = [...byCount.entries()].sort(([a], [b]) => a - b);
  // Sample uniformly across all optimum pairs without materializing combinations.
  const equal = buckets.filter(([, categories]) => categories.length > 1);
  if (equal.length) {
    const weights = equal.map(([, categories]) => categories.length * (categories.length - 1) / 2);
    let ticket = rng() * weights.reduce((total, weight) => total + weight, 0);
    const index = weights.findIndex((weight) => (ticket -= weight) < 0);
    const categories = equal[index][1];
    const first = Math.floor(rng() * categories.length);
    const other = Math.floor(rng() * (categories.length - 1));
    return [categories[first], categories[other >= first ? other + 1 : other]];
  }
  const gaps = buckets.slice(1).map(([count], i) => count - buckets[i][0]);
  const minimum = Math.min(...gaps);
  const index = pick(gaps.flatMap((gap, i) => gap === minimum ? [i] : []), rng);
  return [buckets[index][1][0], buckets[index + 1][1][0]];
}

export const categoryView = ({ id, title, count, topic, fixture }) => ({ id, title, count, topic, fixture });
