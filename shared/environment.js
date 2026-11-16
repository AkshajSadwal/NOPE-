import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));

export function loadEnvironment() {
  try {
    loadEnvFile(new URL("../.env", import.meta.url));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function requireSecret(name) {
  if ((process.env[name]?.length ?? 0) < 32) {
    throw new Error(name + " must be at least 32 characters.");
  }
}
