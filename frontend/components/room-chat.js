"use client";

import { ChevronDown, ChevronUp, MessageCircle, Send } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CHAT_LIMIT } from "../../shared/chat";
import { message as errorMessage } from "./messages";

const EMPTY = [];
const desktop = "(min-width: 791px)";
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
function watchDesktop(notify) {
  const media = window.matchMedia(desktop);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

export function useRoomChat(room, live) {
  const roomId = room?.id;
  const scope = room?.chatScope;
  const seat = room?.me && scope ? room.me + ":" + scope : null;
  const matchingChat = live.chat?.roomId === roomId && live.chat?.scope === scope ? live.chat : null;
  const messages = matchingChat?.messages ?? EMPTY;
  const muted = matchingChat?.muted ?? EMPTY;
  const roster = room?.roster ?? EMPTY;
  const [view, setView] = useState(null);
  const current = view?.seat === seat ? view : null;
  const pending = useRef(null);
  const markRead = useCallback((sequence) => setView((previous) => {
    if (previous?.seat === seat && (previous?.seen ?? 0) >= sequence) return previous;
    return { ...(previous?.seat === seat ? previous : { seat }), seen: sequence };
  }), [seat]);
  const update = (change) => setView((previous) => ({
    ...(previous?.seat === seat ? previous : { seat }),
    ...change,
  }));

  async function send() {
    const draft = current?.draft;
    if (!draft?.trim() || pending.current?.seat === seat || live.status !== "online") return;
    const attempt = { seat };
    pending.current = attempt;
    update({ sending: true, error: null });
    const result = await live.command("chat:send", { roomId, text: draft });
    if (pending.current !== attempt) return;
    pending.current = null;
    setView((previous) => previous?.seat === seat ? {
      ...previous, sending: false, error: result.error, draft: result.ok && previous.draft === draft ? "" : previous.draft,
    } : previous);
  }

  async function mute(target, muted) {
    const result = await live.command("chat:mute", { roomId, target, muted });
    setView((prior) => prior?.seat && prior.seat !== seat ? prior : { ...prior, seat, error: result.error });
  }

  return {
    messages, muted, roster, mute, ownSeat: room?.me, status: live.status, draft: current?.draft ?? "", scope,
    sending: current?.sending ?? false, error: current?.error, seen: current?.seen ?? 0,
    expanded: current?.expanded, eventExpanded: current?.eventExpanded,
    setExpanded: (open, compact) => update(compact ? { eventExpanded: open } : { expanded: open }),
    edit: (draft) => update({ draft, error: null }),
    markRead,
    send,
  };
}

export function RoomChat({ chat, compact = false, panel = false }) {
  const id = useId();
  const desktopSize = useSyncExternalStore(watchDesktop, () => window.matchMedia(desktop).matches, () => false);
  const expanded = panel || (compact ? chat.eventExpanded ?? false : chat.expanded ?? desktopSize);
  const log = useRef(null);
  const pinned = useRef(true);
  const latest = chat.messages.at(-1)?.sequence ?? 0;
  const unread = chat.messages.filter(({ sequence, senderId }) => sequence > chat.seen && senderId !== chat.ownSeat).length;
  const online = chat.status === "online";
  const { markRead } = chat;
  const jump = useCallback(() => {
    if (!log.current) return;
    log.current.scrollTop = log.current.scrollHeight;
    pinned.current = true;
    markRead(latest);
  }, [latest, markRead]);

  useLayoutEffect(() => {
    if (expanded && pinned.current) jump();
  }, [expanded, jump]);

  useEffect(() => {
    if (!expanded) pinned.current = true;
  }, [expanded]);

  function onScroll() {
    const list = log.current;
    pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 36;
    if (pinned.current) chat.markRead(latest);
  }

  return <section className={"panel room-chat" + (compact ? " room-chat-in-event" : "")} aria-label="Room chat">
    {!panel && <button type="button" className="room-chat-toggle" aria-expanded={expanded} aria-controls={id} onClick={() => chat.setExpanded(!expanded, compact)}>
      <MessageCircle size={17} aria-hidden="true" />
      <strong>Room chat</strong>
      {!expanded && unread > 0 && <span className="room-chat-badge">{unread} new</span>}
      {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
    </button>}
    {panel && <h2 className="room-chat-toggle">{chat.scope?.endsWith(":eliminated") ? "Eliminated chat" : "Discussion chat"}</h2>}
    <div id={id} hidden={!expanded} className="room-chat-body">
      <ol ref={log} className="room-chat-log" role="log" aria-label="Chat history" onScroll={onScroll} tabIndex={0}>
        {!chat.messages.length && <li className="room-chat-empty">{online ? "No messages yet." : "Waiting for a connection…"}</li>}
        {chat.messages.map((entry) => <li key={entry.id}
          className={entry.senderType === "system" ? "chat-system" : entry.senderId === chat.ownSeat ? "chat-own" : "chat-peer"}>
          <div className="chat-byline"><strong>{entry.senderName}</strong>
            {entry.recipientId && <small>Private · {entry.senderId === chat.ownSeat ? "To " + entry.recipientName : "To you"}</small>}
            <time dateTime={new Date(entry.createdAt).toISOString()}>{clock.format(entry.createdAt)}</time>
            {entry.senderId && entry.senderId !== chat.ownSeat && chat.roster.some(({ key }) => key === entry.senderId) &&
              <button type="button" className="chat-mute" disabled={!online} aria-label={"Mute " + entry.senderName}
                onClick={() => chat.mute(entry.senderId, true)}>Mute</button>}</div>
          <p>{entry.text}</p>
        </li>)}
      </ol>
      {chat.muted.length > 0 && <details className="chat-muted">
        <summary>Muted players ({chat.muted.length})</summary>
        {chat.muted.map((key) => <button key={key} type="button" className="chat-mute" disabled={!online}
          onClick={() => chat.mute(key, false)}>Unmute {chat.roster.find((player) => player.key === key)?.name ?? "player who left"}</button>)}
      </details>}
      {unread > 0 && <button type="button" className="room-chat-unread" onClick={jump}>{unread} new · Jump to latest</button>}
      <form className="room-chat-form" onSubmit={(event) => { event.preventDefault(); void chat.send(); }}>
        <label className="sr-only" htmlFor={id + "-message"}>Chat message</label>
        <input id={id + "-message"} value={chat.draft} onChange={(event) => chat.edit(event.target.value)}
          placeholder={panel ? "Message or @player number" : "Write a message…"} maxLength={CHAT_LIMIT} disabled={!online} autoComplete="off" enterKeyHint="send" />
        <button className="button secondary" type="submit" disabled={!online || !chat.draft.trim() || chat.sending}>
          <Send size={14} aria-hidden="true" /> <span>Send</span>
        </button>
      </form>
      {(!online || chat.error) && <p className="room-chat-status" role="status">
        {online ? errorMessage(chat.error) : "Chat will resume when you reconnect."}
      </p>}
    </div>
  </section>;
}
