import { readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { makeCatalog } from "../game/categories.js";

const [source, target = "backend/data/categories.json"] = process.argv.slice(2);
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
