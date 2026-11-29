import { CHAT_HISTORY_LIMIT, CHAT_LIMIT } from "../../shared/chat.js";

export function normalizeChat(text) {
  const value = text.trim().replace(/\s+/gu, " ");
  if (!value || value.length > CHAT_LIMIT || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  return value;
}

export class RoomChat {
  messages = [];
  sequence = 0;
  #muted = new Map();

  constructor(id, clock, publish) {
    this.id = id;
    this.clock = clock;
    this.publish = publish;
  }

  append(text, seat, scope = "lobby", recipient = null) {
    const sequence = ++this.sequence;
    const message = {
      id: this.id + ":" + sequence,
      sequence,
      roomId: this.id,
      senderId: seat?.key ?? null,
      senderName: seat?.number ? "Player " + seat.number + " · " + seat.name : seat?.name ?? "NOPE!",
      senderType: seat ? "player" : "system",
      text,
      createdAt: this.clock.now(),
      scope,
      ...(recipient && { recipientId: recipient.key, recipientName: recipient.name }),
    };
    this.messages.push(message);
    if (this.messages.length > CHAT_HISTORY_LIMIT) this.messages.shift();
    this.publish(message);
  }

  muted(key) { return [...(this.#muted.get(key) ?? [])]; }

  mute(key, sender, enabled) {
    const muted = this.#muted.get(key) ?? new Set();
    if (enabled) {
      if (muted.size >= 20 && !muted.has(sender)) return false;
      muted.add(sender);
      this.#muted.set(key, muted);
    } else {
      muted.delete(sender);
      if (!muted.size) this.#muted.delete(key);
    }
    return true;
  }

  forget(key) { this.#muted.delete(key); }

  visible(message, scope, key) {
    return message.scope === scope && !this.#muted.get(key)?.has(message.senderId) &&
      (!message.recipientId || message.recipientId === key || message.senderId === key);
  }

  history(scope, key) {
    return this.messages.filter((message) => this.visible(message, scope, key));
  }

  clear() { this.messages.length = 0; }
}
