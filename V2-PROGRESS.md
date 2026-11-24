# NOPE V2.0 progress

- [x] Central configuration, catalogues, admin and schema
- [x] Standard round engine and private projections
- [x] Abilities, quests, events, math finale and Epic integration
- [x] Command Center B desktop and mobile UI
- [x] Light validation and handoff

The match uses a frozen roster-lock configuration and one standard engine. Standard actions, scoped chat and per-player state are routed through authenticated sockets. Quest settlement, all selected mechanics, arithmetic and the existing Epic variant are integrated with the Command Center and admin controls.

Implementation and scoped verification are complete. The next action is the owner's manual acceptance run in [the V2 handoff](docs/v2-handoff.md).

Checks. The final Vitest run passed 80 tests. Lint and the frontend production build passed. A disposable PostgreSQL cluster verified both the legacy configuration upgrade and fresh Prisma migration history. The built app passed the live account, private duel, public discussion, reconnect and persisted-win smoke checks. A short Chrome check confirmed the three-column arena and 390 px tabs, including retained selection and the visible timer and balance.

Decisions. Two starting players enter the shared duel. Time Thief keeps its required chat-only window even when all players are ready. A voice still playing after an unusually early finish holds the locked resolving phase until the clip ends. Retained recordings with conflicting V1 instructions use text, and all existing MP3s remain in place.

Production state and assets were left alone. The migration path keeps existing history and the handoff documents the optional NOPE-only reset. Live Google OAuth, the full physical-device and multiplayer matrix, latency, load, and balance remain manual acceptance checks.

## State and points audit

- [x] Commit actions and settlement before publishing private state.
- [x] Reconcile arena actions through the authoritative snapshot and audit reconnects and gameplay hooks.
- [x] Verify the wallet lifecycle and private delivery with focused tests, lint and a local build.

**Server.** Overtime and early finish previously published before writing the originating receipt, and retry lookup happened after eligibility checks that could change when a player was eliminated. Match actions now commit the mutation and a private receipt before a single publish. A repeated request returns its original result without reapplying a purchase, transfer, cooldown or score. Balances live on the match participant. Round settlement stages all balances, outcomes and notices before applying them, while Broker and departure compensation validate their wallet changes together. A target's formal departure cancels affected quests and recalculates any still-open rescue offer.

**Client.** The arena showed the snapshot balance but kept a single retry slot and relied on render-state locking. It now serializes user actions, retains uncertain request IDs for the active round or question, and reconciles them from private receipts. The live hook publishes room and chat scope together, waits for an authorized snapshot before enabling commands, and rejects replies from a superseded transport. Epic selection keeps only the player's pending intent alongside the server's saved pick. Gameplay timers reuse the sampled clock anchor to avoid rebasing on unrelated wallet updates.

**Quest feasibility.** Paid rerolls now check whether LAST RESORT is feasible after the reroll cost. During THE BROKER, that check includes available transfers from other players. BROKEN TRUST uses matches from the immediately preceding round, so revival after missing a round does not resurrect stale quest targets.

**Verification.** Vitest passed 94 tests across nine files. The added economy checks cover all nine purchases, rejected deductions, a repeatable purchase and replay, Vault and its own-penalty exception, Broker, lock-ordered theft, atomic failed settlement, high-risk reward stacking, departure compensation, rescue offers and revival. The authenticated Socket.IO check verifies seat-scoped receipts, balances and ability details after reconnect. Lint and the frontend production build passed. The local guest smoke passed public matchmaking, briefing, private quests, locking, readiness and the private duel with reconnect and server scoring.

**Browser.** With the local production build in Chrome, the wallet started at 3 PT and moved to 2 PT when the first SAFE ZONE acknowledgement was dropped but its private snapshot arrived. For the second purchase, the test dropped both packets. The next saved action showed the authoritative 1 PT balance. Retrying the purchase reused its original request ID and preserved the balance. Reload restored both ledger entries and the 1 PT wallet.

**Remaining manual acceptance.** Economy balance, physical-device layouts and real-world latency remain in the owner's acceptance checklist. A wallet persists for the lifetime of its running match, including reconnections to that match. A server restart ends in-memory matches under the existing lifecycle. This audit used isolated local guest play.
