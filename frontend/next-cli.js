import nextEnv from "@next/env";
import { loadEnvironment, requireSecret } from "../shared/environment.js";
import { frontendOrigin } from "../shared/origins.js";
import { configureAuthSecret } from "./auth-environment.js";

loadEnvironment();
const command = process.argv[2];
if (command !== "build") {
  if (command === "start") process.env.NODE_ENV ||= "production";
  nextEnv.loadEnvConfig(process.cwd(), command === "dev");
  configureAuthSecret();
  requireSecret("SOCKET_SECRET");
  if (process.env.AUTH_SECRET === process.env.SOCKET_SECRET) throw new Error("Use different AUTH_SECRET and SOCKET_SECRET values.");
  process.env.APP_ORIGIN = frontendOrigin();
  process.env.AUTH_URL ||= process.env.NEXTAUTH_URL || process.env.APP_ORIGIN;
  process.argv.push("--port", process.env.FRONTEND_PORT || "3000", "--hostname", process.env.FRONTEND_HOST || "localhost");
}
await import("next/dist/bin/next");
