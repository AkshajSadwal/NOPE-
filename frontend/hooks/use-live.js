"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { CHAT_HISTORY_LIMIT } from "../../shared/chat";

export function useLive() {
  const socket = useRef(null);
  const authorized = useRef(null);
  const waiting = useRef(null);
  const boot = useRef(null);
  const lifecycle = useRef(null);
  const [snapshot, setSnapshot] = useState({ room: null, chat: null });
  const [status, setStatus] = useState("idle");
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState(0);
  const { room, chat } = snapshot;

  const connect = useCallback(async () => {
    if (socket.current?.connected) return socket.current;
    if (waiting.current) return waiting.current;
    const signal = lifecycle.current?.signal;
    if (!signal || signal.aborted) throw Error("CONNECTION");
    const connectNow = (async () => {
      const stale = socket.current;
      socket.current = null;
      authorized.current = null;
      stale?.removeAllListeners();
      stale?.disconnect();
      setStatus("connecting");
      const getToken = () => fetch("/api/identity", { method: "POST", signal }).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "ACCOUNT_UNAVAILABLE");
        return body;
      });
      const { token, socketUrl, identity: ticketIdentity } = await getToken();
      signal.throwIfAborted();
      const previous = sessionStorage.getItem("ws-room-identity");
      if (previous && previous !== ticketIdentity.id) {
        sessionStorage.removeItem("ws-room");
        sessionStorage.removeItem("ws-room-identity");
        setSnapshot({ room: null, chat: null });
        setIdentity(null);
        throw Error("IDENTITY_CHANGED");
      }
      setIdentity(ticketIdentity);
      return new Promise((resolve, reject) => {
        const client = io(socketUrl, { autoConnect: false, auth: { token }, timeout: 7000 });
        socket.current = client;
        let first = true;
        let refreshing = false;
        let sessionExpired = false;
        let awaitingSnapshot = true;
        let lastSequence = 0;
        let presentationOffset = Infinity;
        const current = () => !signal.aborted && socket.current === client;
        const timeout = setTimeout(() => {
          if (!first) return;
          first = false;
          signal.removeEventListener("abort", abort);
          client.removeAllListeners();
          client.disconnect();
          if (socket.current === client) socket.current = null;
          setStatus("offline");
          reject(Error("CONNECTION"));
        }, 9000);
        const abort = () => { clearTimeout(timeout); reject(Error("CONNECTION")); };
        signal.addEventListener("abort", abort, { once: true });
        client.on("connect", () => {
          if (!current()) return;
          authorized.current = null;
          awaitingSnapshot = true;
          lastSequence = 0;
          if (first) {
            first = false;
            clearTimeout(timeout);
            signal.removeEventListener("abort", abort);
            resolve(client);
          }
        });
        client.on("state", ({ room, boot: serverBoot, sequence }) => {
          if (!current() || (sequence != null && sequence <= lastSequence)) return;
          if (sequence != null) lastSequence = sequence;
          const clientTime = performance.now();
          if (!room || boot.current !== serverBoot) presentationOffset = Infinity;
          // Reuse the best room clock sample so a delayed snapshot cannot slide the spin past the server handoff.
          if (room) presentationOffset = Math.min(presentationOffset, clientTime - room.now);
          if (boot.current && boot.current !== serverBoot && sessionStorage.getItem("ws-room")) setError("SERVER_INTERRUPTED");
          boot.current = serverBoot;
          if (room) {
            sessionStorage.setItem("ws-room", serverBoot);
            sessionStorage.setItem("ws-room-identity", ticketIdentity.id);
          } else {
            sessionStorage.removeItem("ws-room");
            sessionStorage.removeItem("ws-room-identity");
          }
          const reconnect = awaitingSnapshot;
          const nextRoom = room ? { ...room, socketUrl, clientTime, presentationTime: room.now + presentationOffset } : null;
          setSnapshot((state) => ({ room: nextRoom, chat: !room?.chatScope ? null :
            !reconnect && state.chat?.roomId === room.id && state.chat.scope === room.chatScope ? state.chat :
              { roomId: room.id, scope: room.chatScope, messages: [], muted: [] } }));
          if (awaitingSnapshot) {
            awaitingSnapshot = false;
            authorized.current = client;
            setConnection((value) => value + 1);
            setStatus("online");
          }
        });
        client.on("chat:history", ({ roomId, scope, messages, muted = [] }) => {
          if (!current()) return;
          setSnapshot((state) => state.chat?.roomId === roomId && state.chat.scope === scope
            ? { ...state, chat: { roomId, scope, messages, muted } } : state);
        });
        client.on("chat:message", (message) => {
          if (!current()) return;
          setSnapshot((state) => {
            const current = state.chat;
            if (!current || current.roomId !== message.roomId || current.scope !== message.scope ||
                (current.messages.at(-1)?.sequence ?? 0) >= message.sequence) return state;
            return { ...state, chat: { ...current, messages: [...current.messages, message].slice(-CHAT_HISTORY_LIMIT) } };
          });
        });
        client.on("replaced", () => {
          if (!current()) return;
          socket.current = null;
          authorized.current = null;
          client.removeAllListeners();
          client.disconnect();
          sessionStorage.removeItem("ws-room");
          sessionStorage.removeItem("ws-room-identity");
          setSnapshot({ room: null, chat: null });
          setStatus("offline");
          setError("SESSION_REPLACED");
        });
        client.on("session:expired", () => { sessionExpired = true; });
        client.on("disconnect", () => {
          if (!current()) return;
          authorized.current = null;
          setStatus("offline");
          if (sessionExpired) {
            sessionExpired = false;
            refresh();
          }
        });
        function clearIdentity() {
          socket.current = null;
          authorized.current = null;
          client.removeAllListeners();
          client.disconnect();
          sessionStorage.removeItem("ws-room");
          sessionStorage.removeItem("ws-room-identity");
          setSnapshot({ room: null, chat: null });
          setIdentity(null);
        }
        async function refresh() {
          if (!current() || refreshing) return;
          refreshing = true;
          try {
            const next = await getToken();
            if (!current()) return;
            if (next.identity.id !== ticketIdentity.id) {
              clearIdentity();
              setError("IDENTITY_CHANGED");
              return;
            }
            client.auth = { token: next.token };
            client.connect();
          } catch (failure) {
            if (!current()) return;
            if (failure.message === "SIGN_IN_REQUIRED") clearIdentity();
            setError(failure.message === "SIGN_IN_REQUIRED" ? "SIGN_IN_REQUIRED" : "ACCOUNT_UNAVAILABLE");
          } finally { refreshing = false; }
        }
        client.on("connect_error", (event) => {
          if (!current()) return;
          setStatus("offline");
          if (event.message !== "INVALID_SESSION") return;
          if (!first) refresh();
          else {
            first = false;
            clearTimeout(timeout);
            signal.removeEventListener("abort", abort);
            reject(Error("INVALID_SESSION"));
          }
        });
        client.connect();
      });
    })();
    waiting.current = connectNow;
    try { return await connectNow; }
    catch (event) { if (!signal.aborted) setStatus("offline"); throw event; }
    finally { if (waiting.current === connectNow) waiting.current = null; }
  }, []);

  useEffect(() => {
    const scope = new AbortController();
    lifecycle.current = scope;
    boot.current = sessionStorage.getItem("ws-room");
    if (boot.current) connect().catch((failure) => { if (!scope.signal.aborted) setError(failure.message); });
    return () => {
      scope.abort();
      waiting.current = null;
      const client = socket.current;
      socket.current = null;
      authorized.current = null;
      client?.removeAllListeners();
      client?.disconnect();
    };
  }, [connect]);

  const command = useCallback(async (name, body, options = {}) => {
    try {
      const client = options.connect ? await connect() : socket.current;
      if (!client?.connected || (name !== "join" && authorized.current !== client)) return { error: "CONNECTION" };
      const transport = client.id;
      const reply = await client.timeout(2500).emitWithAck(name, body);
      return socket.current === client && client.id === transport ? reply : { error: "CONNECTION" };
    } catch (event) {
      return { error: event.message?.match(/^[A-Z_]+$/u) ? event.message : "CONNECTION" };
    }
  }, [connect]);
  function disconnectIdle() {
    if (room || waiting.current || sessionStorage.getItem("ws-room")) return false;
    const client = socket.current;
    socket.current = null;
    authorized.current = null;
    client?.removeAllListeners();
    client?.disconnect();
    setIdentity(null);
    setStatus("idle");
    return true;
  }
  return { room, status, identity, error, setError, command, connection, connect, disconnectIdle, chat };
}
