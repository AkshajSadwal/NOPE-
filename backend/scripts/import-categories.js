import { readFile, realpath, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { makeCatalog } from "../game/categories.js";

const args = process.argv.slice(2);
const demo = args[0] === "--demo";
const [source, output] = demo ? args.slice(1) : args;
let target = output ?? "backend/data/categories.json";
if (demo) {
  if (process.env.ALLOW_DEMO_SEED !== "1" || !output?.endsWith(".test.json")) {
    console.error("Demo import requires ALLOW_DEMO_SEED=1 and an explicit temporary *.test.json output.");
    process.exit(1);
  }
  const parent = await realpath(dirname(resolve(target)));
  const location = relative(await realpath(tmpdir()), parent);
  if (isAbsolute(location) || location === ".." || location.startsWith(".." + sep)) {
    console.error("Demo import output must be in the system temporary directory.");
    process.exit(1);
  }
  target = resolve(parent, basename(target));
}
if (!source) {
  console.error("Usage: npm run categories:import -- <input.json> [output.json]");
  process.exit(1);
}
const json = JSON.parse((await readFile(source, "utf8")).replace(/^\uFEFF/u, ""));
makeCatalog(json, { numericFallback: false });
const temp = target + "." + randomUUID() + ".tmp";
await writeFile(temp, JSON.stringify(json, null, 2) + "\n", { flag: "wx" });
await rename(temp, target);
console.log("Imported", json.categories.length, "categories for catalog", json.version);
