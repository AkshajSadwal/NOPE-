# V1 archive · SECOND THOUGHTS and DANGEROUS ALLIANCE

This record describes the legacy implementation. V2 changes Second Thoughts to trigger only on an AI collision and retires Dangerous Alliance. See the [current V2 design](../NOPE-V2.0-Game-Design-v0.7.md).

## SECOND THOUGHTS · Event 23

The server freezes the AI's answer as normal input opens. At the initial deadline it checks the active entrants' accepted answers using the existing canonical validator. If no valid human–human or human–AI collision exists, the round resolves immediately. Otherwise the state moves from `INPUT` to `SECOND_THOUGHTS` and input reopens for 10,000 ms. The warning and editable controls appear together. The category, round ID, SELECT order, accepted drafts, and AI answer stay the same.

The sequenced draft and Answer Assist commands identify the input phase for this event. A delayed initial command cannot write into the second window. Each reconnect gets the server deadline and its own accepted answer. Everyone can see the warning and spectators can watch. Matched answers, collision counts, identities, and the AI answer are withheld until final scoring. At the second cutoff, the server scores the final accepted drafts once and starts the normal reveal and elimination announcement.

## DANGEROUS ALLIANCE · Event 24

This event requires at least two active humans and a structurally possible following round. The server chooses the challenged player once using the match's seeded random source. The announcement and input snapshots send a private challenge flag only to that player, including on reconnect. Public event data omits the assignment and the reveal publishes the player's identity and outcome.

The server evaluates all final canonical answers before eliminating anyone. For the challenged player, a missing or invalid answer follows ordinary elimination rules. Any AI match eliminates that player, including an AI match shared by other humans or made while holding a shield. A human-only match saves the challenged player and earns the shield. A unique valid answer survives without a reward. Other humans follow their usual rules.

The shield covers only an AI-only collision in the immediately following round, whether the AI picks an answer normally, copies a player, or has a second competitor. Human collisions, invalid or missing answers, the Killer Word, and other event-specific elimination stages still apply. The shield stays active through a SECOND THOUGHTS extension and expires on final scoring even when unused. Forfeiting or ending the match clears the pending or active shield. The roster labels active shields, and results explain when one prevented elimination.

## Presentation and audit

Both cards use distinct icons and the existing server-selected holographic orbit and announcement phases. The camera backs up on narrow screens, and crowded orbits use smaller cards until the winner comes forward. Announcements use the text fallback until there are matching recordings. SECOND THOUGHTS adds a nonblocking warning and uses the server clock for its countdown. The warning pulse follows the arena's reduced-motion setting.

The final round record includes the initial and second cutoffs when applicable, whether reconsideration activated, the alliance assignment and outcome, and any immunity grant, use, or expiration. Records use pseudonymous participant keys and canonical answers under the existing audit policy.

## Database and configuration

Run `npm run db:migrate` against the target database before starting the updated frontend and backend. The additive migration `20261124000000_alliance_events` appends IDs 23 and 24 once to existing saved configurations, preserves selections for IDs 1–22 and all other settings, increments the optimistic configuration revision, and records the upgrade in configuration history. The separate catalog version marker preserves subsequent administrator opt-outs across restarts and re-deployments. Fresh configurations enable all 24 events by default.

The existing admin controls include both events for individual enablement, forcing, Enable All, Disable All, and Restore Defaults. Forced events still require a feasible round and the override applies once per match. Configuration remains frozen when a match starts. No environment variables, ports, categories, or media files are required for this change.

## Verification

`tests/collision-events.test.js` covers canonical collisions, the one-time extension, deadline and replay guards, alliance scoring priority, and shield scope and cleanup. `tests/chat.test.js` exercises public SELECT and private TYPE matches with multiple socket clients, including reconnects during the special phases. `tests/admin.test.js` covers individual enablement, forced events, validation, and defaults. The full-pool orbit test checks the layout of eight cards per ring and its deterministic lock.

The migration was applied to disposable PostgreSQL databases with both a legacy configuration and a fresh schema. Reapplying it after a simulated administrator opt-out preserved that opt-out and did not add a second upgrade history entry.
