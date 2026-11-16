import { loadEnvFile } from "node:process";
import { basename, resolve } from "node:path";

// Resolve from the working directory, not import.meta.url. Next.js/Webpack
// treats static new URL("../", import.meta.url) values as asset imports and
// fails when they point to a directory or to an ignored .env file.
const workingDirectory = process.cwd();
const workspaceName = basename(workingDirectory);
export const projectRoot = resolve(workingDirectory,
  workspaceName === "frontend" || workspaceName === "backend" ? ".." : ".");

export function loadEnvironment() {
  try {
    loadEnvFile(resolve(projectRoot, ".env"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function requireSecret(name) {
  if ((process.env[name]?.length ?? 0) < 32) {
    throw new Error(name + " must be at least 32 characters.");
  }
}
