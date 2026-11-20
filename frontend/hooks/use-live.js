"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { CHAT_HISTORY_LIMIT } from "../../shared/chat";

export function useLive() {
  const socket = useRef(null);
  const waiting = useRef(null);
  const boot = useRef(null);
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState("idle");
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState(0);
  const [chat, setChat] = useState(null);

  const connect = useCallback(async () => {
    if (socket.current?.connected) return socket.current;
    if (waiting.current) return waiting.current;
    const connectNow = (async () => {
      setStatus("connecting");
      const getToken = () => fetch("/api/identity", { method: "POST" }).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "ACCOUNT_UNAVAILABLE");
        return body;
      });
      const { token, socketUrl, identity: ticketIdentity } = await getToken();
      const previous = sessionStorage.getItem("ws-room-identity");
      if (previous && previous !== ticketIdentity.id) {
        sessionStorage.removeItem("ws-room");
        sessionStorage.removeItem("ws-room-identity");
        socket.current?.disconnect();
        setRoom(null);
        setIdentity(null);
        throw Error("IDENTITY_CHANGED");
      }
      setIdentity(ticketIdentity);
      return new Promise((resolve, reject) => {
        socket.current?.disconnect();
        const client = io(socketUrl, { autoConnect: false, auth: { token }, timeout: 7000 });
        socket.current = client;
        let first = true;
        let refreshing = false;
        const timeout = setTimeout(() => {
          if (!first) return;
          first = false;
          client.disconnect();
          setStatus("offline");
          reject(Error("CONNECTION"));
        }, 9000);
        client.on("connect", () => {
          setStatus("online");
          setConnection((value) => value + 1);
          if (first) {
            first = false;
            clearTimeout(timeout);
            resolve(client);
          }
        });
        client.on("state", ({ room, boot: serverBoot }) => {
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
        });
        client.on("chat:history", ({ roomId, messages }) => {
          setChat((current) => current?.roomId === roomId ? { roomId, messages } : current);
        });
        client.on("chat:message", (message) => {
          setChat((current) => {
            if (current?.roomId !== message.roomId || (current.messages.at(-1)?.sequence ?? 0) >= message.sequence) return current;
            return { ...current, messages: [...current.messages, message].slice(-CHAT_HISTORY_LIMIT) };
          });
        });
        client.on("replaced", () => {
          sessionStorage.removeItem("ws-room");
          sessionStorage.removeItem("ws-room-identity");
          setRoom(null);
          setChat(null);
          setStatus("offline");
          setError("SESSION_REPLACED");
        });
        client.on("disconnect", () => setStatus("offline"));
        client.on("connect_error", async (event) => {
          if (event.message === "INVALID_SESSION" && !first && !refreshing) {
            refreshing = true;
            try {
              const next = await getToken();
              if (socket.current !== client) return;
              if (next.identity.id !== ticketIdentity.id) {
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
              if (socket.current === client) client.connect();
            } catch {
              setError("ACCOUNT_UNAVAILABLE");
            } finally { refreshing = false; }
          }
          setStatus("offline");
        });
        client.connect();
      });
    })();
    waiting.current = connectNow;
    try { return await connectNow; }
    catch (event) { setStatus("offline"); throw event; }
    finally { waiting.current = null; }
  }, []);

  useEffect(() => {
    boot.current = sessionStorage.getItem("ws-room");
    if (boot.current) connect().catch((failure) => setError(failure.message));
    return () => socket.current?.disconnect();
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
    client?.disconnect();
    setIdentity(null);
    setStatus("idle");
    return true;
  }
  return { room, status, identity, error, setError, command, connection, connect, disconnectIdle, chat };
}
