"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

export function useLive() {
  const socket = useRef(null);
  const waiting = useRef(null);
  const boot = useRef(null);
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState("idle");
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState(0);

  const connect = useCallback(async () => {
    if (socket.current?.connected) return socket.current;
    if (waiting.current) return waiting.current;
    const connectNow = (async () => {
      setStatus("connecting");
      const getToken = () => fetch("/api/identity", { method: "POST" }).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "ACCOUNT_UNAVAILABLE");
        setIdentity(body.identity);
        return body;
      });
      const { token, socketUrl } = await getToken();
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
          if (room) sessionStorage.setItem("ws-room", serverBoot);
          else sessionStorage.removeItem("ws-room");
          setRoom(room ? { ...room, socketUrl, clientTime: performance.now() } : null);
        });
        client.on("replaced", () => {
          sessionStorage.removeItem("ws-room");
          setRoom(null);
          setStatus("offline");
          setError("SESSION_REPLACED");
        });
        client.on("disconnect", () => setStatus("offline"));
        client.on("connect_error", async (event) => {
          if (event.message === "INVALID_SESSION" && !first && !refreshing) {
            refreshing = true;
            try {
              client.auth = { token: (await getToken()).token };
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
  return { room, status, identity, error, setError, command, connection, connect };
}
