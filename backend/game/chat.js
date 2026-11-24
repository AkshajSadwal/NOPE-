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

  visible(message, scope, key) {
    return message.scope === scope && (!message.recipientId || message.recipientId === key || message.senderId === key);
  }

  history(scope, key) {
    return this.messages.filter((message) => this.visible(message, scope, key));
  }

  clear() { this.messages.length = 0; }
}
