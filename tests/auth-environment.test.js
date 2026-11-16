import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configureAuthSecret } from "../frontend/auth-environment.js";

describe("workspace Auth.js key", () => {
  it("reuses the same guest-only key across independent launches", () => {
    const workspace = mkdtempSync(join(tmpdir(), "word-survival-auth-"));
    try {
      const first = {};
      const restarted = {};
      configureAuthSecret(first, workspace);
      configureAuthSecret(restarted, workspace);
      expect(first.AUTH_SECRET).toHaveLength(64);
      expect(restarted.AUTH_SECRET).toBe(first.AUTH_SECRET);
      expect(restarted.SOCKET_SECRET).toBeUndefined();
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("prefers AUTH_SECRET and accepts NEXTAUTH_SECRET for database-backed accounts", () => {
    const legacy = "a".repeat(32);
    const primary = "b".repeat(32);
    const env = { DATABASE_URL: "test", NEXTAUTH_SECRET: legacy };
    configureAuthSecret(env);
    expect(env.AUTH_SECRET).toBe(legacy);
    configureAuthSecret(Object.assign(env, { AUTH_SECRET: primary }));
    expect(env.AUTH_SECRET).toBe(primary);
    expect(() => configureAuthSecret({ DATABASE_URL: "test" })).toThrow(/stable AUTH_SECRET/u);
  });
});
