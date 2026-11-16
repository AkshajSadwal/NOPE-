import { PrismaClient } from "@prisma/client";

export function database() {
  if (!process.env.DATABASE_URL) return null;
  globalThis.wordSurvivalPrisma ??= new PrismaClient();
  return globalThis.wordSurvivalPrisma;
}
