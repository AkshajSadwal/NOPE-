"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { CHAT_HISTORY_LIMIT } from "../../shared/chat";

export function useLive() {
  const socket = useRef(null);
  const waiting = useRef(null);
  const boot = useRef(null);
  const lifecycle = useRef(null);
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState("idle");
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState(0);
  const [chat, setChat] = useState(null);

  const connect = useCallback(async () => {
    if (socket.current?.connected) return socket.current;
    if (waiting.current) return waiting.current;
    const signal = lifecycle.current?.signal;
    if (!signal || signal.aborted) throw Error("CONNECTION");
    const connectNow = (async () => {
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
        socket.current?.removeAllListeners();
        socket.current?.disconnect();
        socket.current = null;
        setRoom(null);
        setChat(null);
        setIdentity(null);
        throw Error("IDENTITY_CHANGED");
      }
      setIdentity(ticketIdentity);
      return new Promise((resolve, reject) => {
        socket.current?.removeAllListeners();
        socket.current?.disconnect();
        const client = io(socketUrl, { autoConnect: false, auth: { token }, timeout: 7000 });
        socket.current = client;
        let first = true;
        let refreshing = false;
        let awaitingSnapshot = true;
        let lastSequence = 0;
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
          if (boot.current && boot.current !== serverBoot && sessionStorage.getItem("ws-room")) setError("SERVER_INTERRUPTED");
          boot.current = serverBoot;
          if (room) {
            sessionStorage.setItem("ws-room", serverBoot);
            sessionStorage.setItem("ws-room-identity", ticketIdentity.id);
          } else {
            sessionStorage.removeItem("ws-room");
            sessionStorage.removeItem("ws-room-identity");
          }
          setRoom(room ? { ...room, socketUrl, clientTime: performance.now() } : null);
          setChat((current) => !room?.chatEnabled ? null : current?.roomId === room.id ? current : { roomId: room.id, messages: [] });
          if (awaitingSnapshot) {
            awaitingSnapshot = false;
            setConnection((value) => value + 1);
            setStatus("online");
          }
        });
        client.on("chat:history", ({ roomId, messages }) => {
          if (!current()) return;
          setChat((current) => current?.roomId === roomId ? { roomId, messages } : current);
        });
        client.on("chat:message", (message) => {
          if (!current()) return;
          setChat((current) => {
            if (current?.roomId !== message.roomId || (current.messages.at(-1)?.sequence ?? 0) >= message.sequence) return current;
            return { ...current, messages: [...current.messages, message].slice(-CHAT_HISTORY_LIMIT) };
          });
        });
        client.on("replaced", () => {
          if (!current()) return;
          socket.current = null;
          client.removeAllListeners();
          client.disconnect();
          sessionStorage.removeItem("ws-room");
          sessionStorage.removeItem("ws-room-identity");
          setRoom(null);
          setChat(null);
          setStatus("offline");
          setError("SESSION_REPLACED");
        });
        client.on("disconnect", () => { if (current()) setStatus("offline"); });
        client.on("connect_error", async (event) => {
          if (!current()) return;
          setStatus("offline");
          if (event.message === "INVALID_SESSION" && !first && !refreshing) {
            refreshing = true;
            try {
              const next = await getToken();
              if (!current()) return;
              if (next.identity.id !== ticketIdentity.id) {
                socket.current = null;
                client.removeAllListeners();
                client.disconnect();
                sessionStorage.removeItem("ws-room");
                sessionStorage.removeItem("ws-room-identity");
                setRoom(null);
                setChat(null);
                setIdentity(null);
                setError("IDENTITY_CHANGED");
                return;
              }
              client.auth = { token: next.token };
              if (current()) client.connect();
            } catch {
              if (current()) setError("ACCOUNT_UNAVAILABLE");
            } finally { refreshing = false; }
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
      client?.removeAllListeners();
      client?.disconnect();
    };
  }, [connect]);

  const command = useCallback(async (name, body, options = {}) => {
    try {
      const client = options.connect ? await connect() : socket.current;
      if (!client?.connected) return { error: "CONNECTION" };
      return await client.timeout(2500).emitWithAck(name, body);
    } catch (event) {
      return { error: event.message?.match(/^[A-Z_]+$/u) ? event.message : "CONNECTION" };
    }
  }, [connect]);
  function disconnectIdle() {
    if (room || waiting.current || sessionStorage.getItem("ws-room")) return false;
    const client = socket.current;
    socket.current = null;
    client?.removeAllListeners();
    client?.disconnect();
    setIdentity(null);
    setStatus("idle");
    return true;
  }
  return { room, status, identity, error, setError, command, connection, connect, disconnectIdle, chat };
}
