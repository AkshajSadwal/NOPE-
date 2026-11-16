import { CHAT_HISTORY_LIMIT, CHAT_LIMIT } from "../../shared/chat.js";

export function normalizeChat(text) {
  const value = text.trim().replace(/\s+/gu, " ");
  if (!value || value.length > CHAT_LIMIT || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  return value;
}

export class RoomChat {
  messages = [];
  sequence = 0;

  constructor(id, clock, publish) {
    this.id = id;
    this.clock = clock;
    this.publish = publish;
  }

  append(text, seat) {
    const sequence = ++this.sequence;
    const message = {
      id: this.id + ":" + sequence,
      sequence,
      roomId: this.id,
      senderId: seat?.key ?? null,
      senderName: seat?.name ?? "NOPE!",
      senderType: seat ? "player" : "system",
      text,
      createdAt: this.clock.now(),
    };
    this.messages.push(message);
    if (this.messages.length > CHAT_HISTORY_LIMIT) this.messages.shift();
    this.publish(message);
  }

  clear() { this.messages.length = 0; }
}
