import { SignJWT, jwtVerify } from "jose";
import { isIP } from "node:net";

export function trustedClientAddress(value) {
  if (process.env.TRUST_PROXY !== "1" || typeof value !== "string") return null;
  const version = isIP(value);
  if (version === 4) return value;
  if (version !== 6 || value.includes("%")) return null;
  const address = new URL("http://[" + value + "]/").hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/u.exec(address);
  if (!mapped) return address;
  const [high, low] = mapped.slice(1).map((word) => Number.parseInt(word, 16));
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export function limiter(maxKeys = 10000) {
  const entries = new Map();
  return (key, max, windowMs, now = Date.now()) => {
    let item = entries.get(key);
    if (!item || now >= item.until) {
      if (!item && entries.size >= maxKeys) {
        for (const [candidate, value] of entries) if (value.until <= now) entries.delete(candidate);
        if (entries.size >= maxKeys) return false;
      }
      item = { hits: 0, until: now + windowMs };
      entries.set(key, item);
    }
    if (item.hits >= max) return false;
    item.hits++;
    return true;
  };
}

function secret() {
  const value = process.env.SOCKET_SECRET;
  if (!value || value.length < 32) throw new Error("SOCKET_SECRET must be at least 32 characters.");
  return new TextEncoder().encode(value);
}

export function issue(subject, audience, claims, expiration) {
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256" })
    .setIssuer("word-survival").setAudience(audience).setSubject(subject).setIssuedAt()
    .setExpirationTime(expiration).sign(secret());
}

export async function verify(token, audience, now = Date.now()) {
  const { payload } = await jwtVerify(token, secret(), {
    issuer: "word-survival", audience, algorithms: ["HS256"], currentDate: new Date(now),
  });
  if (!payload.sub) throw new Error("Missing identity");
  return payload;
}

export function sameOrigin(origin, host, encrypted) {
  const expected = process.env.APP_ORIGIN || ((encrypted ? "https://" : "http://") + host);
  return origin === expected;
}

export function cleanName(name) {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ");
}
