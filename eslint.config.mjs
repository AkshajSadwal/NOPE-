import next from "eslint-config-next/core-web-vitals";

const config = [{ ignores: ["**/.next/**", ".npm-cache/**", ".local-data/**"] }, ...next, {
  settings: { next: { rootDir: "frontend/" } },
}];
export default config;
