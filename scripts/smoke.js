import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";

const origin = process.env.SMOKE_URL || "http://localhost:3000";
const sockets = [];

function browser() {
  const cookies = new Map();
  return async (path, options = {}) => {
    const headers = new Headers(options.headers);
    headers.set("Origin", origin);
    headers.set("Cookie", [...cookies.entries()].map(([key, value]) => key + "=" + value).join("; "));
    const response = await fetch(origin + path, { ...options, headers, redirect: "manual" });
    for (const entry of response.headers.getSetCookie()) {
      const pair = entry.split(";")[0];
      const equal = pair.indexOf("=");
      cookies.set(pair.slice(0, equal), pair.slice(equal + 1));
    }
    return response;
  };
}

async function until(read, label, timeout = 7000) {
  const end = Date.now() + timeout;
  do {
    const result = read();
    if (result) return result;
    await delay(50);
  } while (Date.now() < end);
  throw Error("Timed out: " + label);
}

async function player(request = browser()) {
  const response = await request("/api/identity", { method: "POST" });
  assert.equal(response.status, 200);
  const { token, identity, socketUrl } = await response.json();
  const socket = io(socketUrl, { autoConnect: false, auth: { token }, extraHeaders: { Origin: origin }, reconnectionDelay: 200 });
  const actor = {
    socket,
    identity,
    socketUrl,
    room: null,
    async command(name, body) { return socket.timeout(2500).emitWithAck(name, body); },
    wait(predicate, label, timeout) { return until(() => predicate(actor.room) && actor.room, label, timeout); },
  };
  sockets.push(socket);
  socket.on("state", ({ room }) => { actor.room = room; });
  socket.connect();
  await until(() => socket.connected, "socket connects");
  return actor;
}

async function ok(actor, name, body) {
  const result = await actor.command(name, body);
  assert.equal(result.error, undefined, JSON.stringify(result));
}

async function account() {
  const request = browser();
  const { accounts, google } = await (await request("/api/identity")).json();
  const providers = await (await request("/api/auth/providers")).json();
  assert.equal(Boolean(providers.google), google);
  if (!accounts) return null;
  const username = "qa_" + randomBytes(5).toString("hex");
  const password = randomBytes(24).toString("hex");
  const signUp = (value, confirmPassword = password) => request("/api/signup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: value, name: "Original Nickname", password, confirmPassword }),
  });
  assert.equal((await signUp(username, password + "!")).status, 400);
  assert.equal((await signUp(username)).status, 201);
  assert.equal((await signUp(username.toUpperCase())).status, 409);
  const authPost = async (path, fields = {}) => {
    const { csrfToken } = await (await request("/api/auth/csrf")).json();
    return request("/api/auth/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Auth-Return-Redirect": "1" },
      body: new URLSearchParams({ csrfToken, callbackUrl: origin, ...fields }),
    });
  };
  const badLogin = await authPost("callback/credentials", { username, password: password + "!" });
  assert.match((await badLogin.json()).url, /error=CredentialsSignin/u);
  assert.equal((await (await request("/api/identity")).json()).user, null);
  const callbackUrl = origin + "/?room=AB12CD34";
  const authResponse = await authPost("callback/credentials", { username: username.toUpperCase(), password, callbackUrl });
  assert.equal(authResponse.status, 200);
  assert.equal((await authResponse.json()).url, callbackUrl);
  assert.equal((await (await request("/api/identity")).json()).user.kind, "credentials");
  const profile = await (await request("/api/profile")).json();
  assert.equal(profile.username, username);
  assert.equal(profile.name, "Original Nickname");
  assert.equal((await request("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Smoke Player" }) })).status, 200);
  const actor = await player(request);
  assert.equal(actor.identity.name, "Smoke Player");
  actor.verifyDraw = async () => {
    for (let i = 0; i < 40; i++) {
      const response = await request("/api/profile");
      const profile = await response.json();
      if (profile.stats?.DRAW === 1) return;
      await delay(100);
    }
    throw Error("The account's draw statistic was not recorded");
  };
  actor.verifySignOut = async () => {
    actor.socket.disconnect();
    assert.equal((await authPost("signout")).status, 200);
    assert.equal((await (await request("/api/identity")).json()).user, null);
    assert.equal((await request("/api/profile")).status, 401);
    const guest = await player(request);
    assert.equal(guest.identity.type, "guest");
    assert.notEqual(guest.identity.id, actor.identity.id);
  };
  return actor;
}

async function privateMatch(host, guest) {
  await ok(host, "join", { mode: "create", capacity: 2 });
  const lobby = await host.wait((room) => room?.code, "private lobby created");
  await ok(guest, "join", { mode: "private", code: lobby.code });
  await host.wait((room) => room?.roster.length === 2, "two private seats");
  await ok(host, "start", { roomId: lobby.id });
  const spinning = await host.wait((room) => room?.match?.state === "EVENT_SPIN", "event wheel");
  const firstSpin = spinning.match.round.spin;
  assert.equal(firstSpin.outcome, "NO");
  guest.room = null;
  guest.socket.io.engine.close();
  const rejoined = await guest.wait((room) => room?.match?.round?.spin, "wheel snapshot after reconnect");
  assert.deepEqual(rejoined.match.round.spin, firstSpin);
  const current = await host.wait((room) => room?.match?.state === "INPUT", "input opens", 15_000);
  const roundId = current.match.round.id;
  assert.equal(current.match.round.ai, null);
  await ok(host, "assist", { roundId });
  const assisted = await host.wait((room) => room?.match?.round?.assist?.length, "private Answer Assist");
  assert.equal(assisted.match.round.assist.length, Math.ceil(current.match.round.category.count / 2));
  assert.equal(guest.room.match.round.assist, null);
  const answer = assisted.match.round.assist[0];
  assert.equal((await host.command("draft", { roundId, seq: 1, text: answer })).validation, "VALID");
  const restored = new Promise((resolve) => host.socket.once("connect", resolve));
  host.socket.io.engine.close();
  await Promise.race([restored, delay(5000).then(() => { throw Error("Reconnect timed out"); })]);
  await host.wait((room) => room?.match?.round.own.seq === 1, "restored draft and assist");
  assert.equal(host.room.match.round.assist[0], answer);
  await ok(guest, "draft", { roundId, seq: 1, text: answer });
  await host.wait((room) => room?.match?.result?.kind === "DRAW", "actual match reaches a draw", 42_000);
  assert.equal(host.room.match.round.results.length, 2);
  assert.deepEqual(host.room.match.round.results.map(({ reason }) => reason), ["ANSWER_COLLISION", "ANSWER_COLLISION"]);
  await host.verifyDraw?.();
}

async function publicRoom() {
  const players = await Promise.all(Array.from({ length: 5 }, () => player()));
  for (const actor of players) await ok(actor, "join", { mode: "public" });
  const p = players[0];
  const lobby = await p.wait((room) => room?.state === "VOTING", "public voting");
  for (const actor of players.slice(0, 4)) {
    await ok(actor, "vote", { roomId: lobby.id, generation: lobby.generation, yes: true });
  }
  const counting = await p.wait((room) => room?.state === "COUNTDOWN_VOTE", "public start countdown");
  const lock = await p.command("vote", { roomId: lobby.id, generation: counting.generation, yes: false });
  assert.equal(lock.error, "VOTE_CLOSED");
  const replacement = await player();
  await ok(players[4], "leave", { roomId: lobby.id });
  await p.wait((room) => room?.state === "COUNTDOWN_GRACE", "countdown cancels on departure");
  await ok(replacement, "join", { mode: "public" });
  const again = await p.wait((room) => room?.state === "COUNTDOWN_VOTE", "fresh countdown after grace");
  assert.equal(again.yes, 4);
  assert(again.deadline - again.now > 4800);
  await p.wait((room) => room?.match?.state === "INPUT", "public match begins", 18_000);
}

try {
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /WORD(?:<br\/?\s*>|[^A-Z]+)SURVIVAL/i);
  const signedIn = await account();
  const host = signedIn ?? await player();
  const guest = await player();
  assert.equal((await fetch(new URL("/health", host.socketUrl))).status, 200);
  const wrongOrigin = await fetch(new URL("/socket.io/?EIO=4&transport=polling", host.socketUrl), {
    headers: { Origin: "https://unlisted.example" },
  });
  assert.equal(wrongOrigin.status, 403);
  await Promise.all([privateMatch(host, guest), publicRoom()]);
  await signedIn?.verifySignOut();
  console.log("Smoke passed: separate HTTP and socket origins, two simultaneous rooms, synchronized wheel, vote grace, private assist, reconnect, and final draw.");
  if (signedIn) console.log("PostgreSQL signup, password checks, case-insensitive uniqueness, invite callback, profile edits, persisted draw, and guest access after sign-out passed.");
} finally {
  for (const socket of sockets) socket.disconnect();
}
