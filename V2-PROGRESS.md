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

## V2 voice recordings and Fu lip sync

- [x] Inventory, classify and normalize the 60 supplied speech recordings. Restore the original Electric Warp asset.
- [x] Add event reading, recording captions and a recipient-scoped gameplay voice queue.
- [x] Drive Fu’s mouth from the active speech waveform. Verify asset mapping, phase timing, privacy and playback.

**Assets.** The registry maps 24 event readings, four elimination lines and 32 gameplay lines. Every supplied speech file was normalized and mapped. The public or private audience comes from the registry. Electric Warp was restored byte for byte from the repository. Legacy speech mappings and suppressions were removed. Voice URLs include the recording revision, and the existing HTTP range route supports cross-origin audio analysis.

**Playback.** The same event dialog moves from the six-second spin into `EVENT_ANNOUNCEMENT`. The server uses the actual recording duration and its existing 2-second buffer, then starts a full category vote or briefing. Locally transcribed and reviewed phrase captions follow the media playhead. Missing recordings use the event description, and failed or blocked playback exposes readable copy. Other speech uses fresh, prioritized cues in each authorized match snapshot. The standard welcome line refers to choosing against Fu, so it plays in standard matches. The Epic and math introductions cover their respective variants. Stale cues can expire or yield during short decision windows, and the match progression does not wait for these gameplay cues.

**Fu.** One Web Audio context and analyser per mounted arena monitor active speech only. The existing render loop reads the smoothed RMS opening, with no extra animation loop. Tuning lives in `frontend/lib/speech-mouth.js`: sensitivity 1.22, maximum normalized opening 1, noise gate 0.006 RMS, reference floor 0.032 RMS, attack 22 ms, release 78 ms, normalization 850 ms and mouth shape scale 0.054.

**Verification.** All 61 assets loaded, with zero missing, invalid or unmatched files. The five targeted Vitest files passed 71 tests. Lint and the frontend production build passed. A local Chrome match confirmed a persistent event dialog, timed captions on a real recording, speech waveform samples in Fu’s renderer, a private SAFE ZONE line, the same event timeline for a peer, no concurrent audio playback, and no replay of the private line after reload. The HTTP check returned 206 for a cross-origin MP3 range. Device-specific audio and animation feel remain manual checks.

## Quest payout ordering and point transactions

**Reproduced.** Two completed quests sharing one target paid correctly when the deadline callback ran on time. With that callback held for 1 ms, a formal departure processed after cutoff cancelled both quests first and paid 1 PT compensation for each. The wallets ended at `[6, 5, 5, 4, 3]` instead of `[7, 7, 5, 4, 4]`. The timer and socket handler share one event loop, but the departure path did not honor the cutoff before changing the participants and quests. The normal settlement test confirmed that simultaneous credits already accumulated. Live balances are held by the server match, and PostgreSQL receives result and configuration records.

**Fix.** Formal departures drain any expired phase before applying quest cancellation. Purchases, Broker transfers, departure compensation, and settlement now use the same synchronous point transaction pipeline. The batch stages changes against one running balance per wallet, validates all entries before committing, and deduplicates each operation by round and source. Settlement keeps own penalties first, hostile deductions in final lock order, and transfers and earned credits last. Vault protection, configured prices and rewards, and the balance retained by revived players use the existing rules.

**Feedback and diagnostics.** The existing wallet badge pulses on a new, private committed-credit revision. The header and shop still use the ordered authoritative snapshot. The private reward cue uses committed ledger entries and plays ahead of generic quest success because the previous cue order could use up the reveal window before the reward line. The local development backend logs `[points]` with round ID, transaction ID, player ID, reason, previous balance, change, and final balance. These records stay in the development console.

**Verification.** All 69 targeted tests passed, along with lint and the frontend production build. Exact-balance regressions covered simultaneous rewards, multiple credits to one wallet, own penalties before lock-ordered theft, Vault, repeat resolution, Broker, Inflation, Black Friday, reconnect, and revival. Chrome confirmed 3 PT at start, 2 PT after SAFE ZONE, immediate shop affordability, and 4 PT after claiming the quest. Injected older and duplicate snapshots left the settled value intact. The live award pulsed once, and reload restored 4 PT without replaying the pulse. Broader multiplayer playtesting remains manual.

## Standard-round survival cost

**Settlement.** The existing simultaneous-credit and delayed-departure regressions passed before this change. The same atomic transaction now charges survivors after all quest rewards, theft, transfers, compensation and high-risk rewards. Exactly 0 PT after payment survives. The only deduction that may cross zero is the final survival charge. Bankruptcy removes the player before progression and a bankrupt player returns at 0 PT on revival. Epic and math skip the charge. Failed reward quests earn nothing and mandatory survival quests can still eliminate.

**Configuration and presentation.** Admin can toggle the charge and configure its whole-point amount for newly starting matches. Existing saved configurations default to 1 PT with the charge enabled and discard obsolete quest penalty settings on load. The wallet and purchase confirmation warn when a player needs points, and the charge appears in the private reveal ledger. The public reveal shows the bankruptcy reason and Fu uses the existing elimination cue with a bankruptcy text notice.

**Verification.** All 129 tests passed across nine files. Regressions cover payouts and compensation before the charge, protected and retried answers, event modifiers, repeat settlement, revival, match progression, Epic, math, configuration persistence and reconnect privacy. Lint and the production build passed. A local Chrome match verified that the purchase warning still allowed confirmation, the 0 PT warning appeared, Fu announced bankruptcy, and reconnect restored the same private wallet and ledger. Two other clients received the bankruptcy reason without the buyer's private data. Broader multiplayer playtesting remains manual.
