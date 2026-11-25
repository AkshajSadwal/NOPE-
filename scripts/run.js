import { randomBytes } from "node:crypto";
import concurrently from "concurrently";
import { loadEnvironment, requireSecret } from "../shared/environment.js";
import { configureAuthSecret } from "../frontend/auth-environment.js";

const mode = process.argv[2];
if (!["dev", "start"].includes(mode)) throw new Error("Expected dev or start.");
loadEnvironment();
process.env.NODE_ENV ||= mode === "start" ? "production" : "development";
configureAuthSecret();
// Both children must share the socket signing key.
if (mode === "dev") process.env.SOCKET_SECRET ||= randomBytes(48).toString("base64url");
requireSecret("SOCKET_SECRET");
const { result } = concurrently([
  { command: `npm run ${mode} --workspace=@word-survival/frontend`, name: "frontend", prefixColor: "green" },
  { command: `npm run ${mode} --workspace=@word-survival/backend`, name: "backend", prefixColor: "cyan" },
], { killOthersOn: ["success", "failure"] });
try { await result; }
catch { process.exitCode = 1; }
