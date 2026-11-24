# Holographic event release verification

This record includes pre-V2 gameplay checks. The [V2 handoff](v2-handoff.md) describes current match rules and acceptance checks.

## Gameplay and animation

`backend/game/events.js` filters the ordinary event registry by feasibility and the saved enabled IDs. `backend/game/match.js` chooses from that pool in every eligible standard round. A feasible forced event takes priority and consumes the override. An infeasible override stays pending while the usual selection proceeds. A disabled or empty ordinary pool moves directly into the normal input phase. Epic keeps its separate seeded roll and round state machine.

`EVENT_SELECTION` carries candidate IDs, the selected ID, the seed, and server timestamps for the six-second presentation. Match-facing event details, roles, choices, and AI information are gated until their existing gameplay phases. The revival becomes visible after the selection. Clients reconstruct the orbit from the snapshot and estimated server time. The server opens the announcement and input phases independently of WebGL or audio playback on any client.

The Three.js scene places the cards across three concentric tracks. The inner and outer rings turn clockwise. The middle turns anticlockwise. Their peak angular speeds have magnitudes of 3.7, 2.85, and 2.1 radians per second. The camera frames translucent canvas-textured cards using shared plane geometry, one particle draw, and a capped pixel ratio.

The lobby preloads the spin effect. Analysis of the decoded stereo audio found a rising high-frequency envelope through roughly 4.2 seconds, a short dip, and the main attack at 4,825 ms. The orbit reaches peak speed at 4,275 ms, then brakes smoothly to the server-selected card. The flash and card lock begin at the attack. The card moves forward during the tail, and the voice announcement starts on the server's 6,000 ms boundary.

The same dialog reserves space for both selection and announcement. The scene fits narrow and short viewports. Reduced motion and WebGL failure use a static stack with the same scheduled title. The Chrome recording used software WebGL. Hardware frame rate remains unmeasured.

## Hook and component lifecycle review

| Hook and file | Findings and changes | Verification |
| --- | --- | --- |
| `useLive` in `frontend/hooks/use-live.js` | An aborted handshake or superseded socket could retain listeners and publish status. Cancellation now aborts ticket fetches, detaches listeners, clears the connect timeout, and rejects out-of-order snapshots. Connection generation advances after the authoritative state arrives. | Socket reconnect tests, production smoke, tablet reload during orbit. |
| `useAnswerSelection` in `frontend/hooks/use-answer-selection.js` | SELECT and Epic used separate acknowledgment state. Both now compare the command sequence with the latest private server snapshot. Stale replies cannot overwrite a newer accepted choice. The round and connection keys reset local state. | `tests/selection-feedback.test.js`, Socket.IO draft reconciliation, Chrome selection. |
| `useTime` in `frontend/components/timer.js` | A closed clock kept ticking. The timer now stops at the deadline, pauses while hidden, and recomputes on visibility change. Snapshot changes and unmount clear the previous timer. | Server fake-clock tests and browser INPUT transition. |
| `useServerTime` in `frontend/hooks/use-presentation-clock.js` | The presentation clock reconstructs elapsed time from the receipt anchor and cancels its frame callback. The orbit uses that same clock model inside its renderer. | Deterministic orbit and coin tests, live reconnect. |
| `useReducedMotion` in `frontend/hooks/use-presentation-clock.js` | The media-query subscription unregisters on cleanup. Reduced motion selects the static event card and full announcement copy. | Chrome reduced-motion run and existing Epic tests. |
| `useAnnouncementAudio` in `frontend/hooks/use-announcement-audio.js` | The clip identity remains stable across snapshots. Cleanup stops audio, detaches media events, and cancels the deadline. Reconnect offset uses the latest clock anchor. | `tests/announcement.test.js`, server voice timeline tests, browser announcement and autoplay controls. |
| `useRoomChat` in `frontend/components/room-chat.js` | The read marker now has a stable seat-scoped callback. Chat scrolling follows the panel and message sequence through declared dependencies. Pending sends remain scoped to their seat. | Chat routing, public requeue, private rematch, and Epic chat suppression integration tests. |

Component state review also covered Arcade invite handling, Account loading and edits, admin settings and history, Lobby, typed Draft and special votes in Arena, Epic coin presentation, native dialog lifecycle, Robot and Fu, RobotScene, and the new EventOrbit. Invite joining and chat scrolling now declare the relevant effect dependencies. The profile fetch follows the account ID and avoids replacing an in-progress name edit. Admin fetches share an abort signal for the mounted dashboard. The orbit keeps per-frame work outside React and disposes of its textures, geometries, materials, resize observer, visibility listener, and renderer when it closes or loses its context.

## Bug fixes

| Severity | Reproduction and cause | Fix and evidence |
| --- | --- | --- |
| Medium | SELECT or Epic could report failure when a draft was saved and the acknowledgment was lost. | Send an accepted draft snapshot only to its owner. Reconcile it by sequence. The socket test ignores the acknowledgment and still observes the accepted pick. |
| Medium | `/health` returned 200 even when the configured database was unreachable. | Read live configuration as part of readiness and return 503 on failure. Verified with an isolated unreachable database. |
| Medium | A restored socket could publish state through handlers from an earlier connection. | Detach superseded listeners, abort in-flight identity requests, and order snapshots by socket sequence. Verified by room and reconnect tests and a Chrome reload mid-orbit. |
| Low | Resolving the profile request could remount the nickname field while the user was typing. | Key the form by account, control the editable nickname, and scope profile loading to the account ID. The account flow is exercised by the production smoke. |
| Low | The admin API test expected its own origin while inheriting `APP_ORIGIN` from the environment. | Stub the test origin and restore it in teardown. Cross-origin rejection remains covered. |
| Low | Configuration history was available through the API only. | Add a version history section with changed fields and refresh/error states. The admin tests verify the underlying version and audit data. |

## Dependency audit

The initial full audit reported 13 entries, including seven moderate, four high and two critical. The production-filtered audit reported the four high and two critical entries. Auth.js moved from `next-auth` beta.31 to beta.32, updating its transitive `@auth/core`. The compatible lockfile refresh updated the ESLint and TypeScript ESLint tree, including the affected `minimatch`. The project still uses the installed Three.js dependency.

Both audits now report four high package entries. The two underlying advisories involve `deepmerge-ts` and `effect` through `@prisma/config` and `prisma`. npm reports the CLI tree in the production-filtered audit because `@prisma/client` lists Prisma as an optional peer. The affected dependencies are used by configuration and migration tooling. The frontend and match server do not accept Prisma config files or construct Effect schemas from request data. npm proposes Prisma 7.10.1, which requires an explicit major-version migration. [DeepmergeTS advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) · [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw)

## Verification commands and rollout

| Check | Result |
| --- | --- |
| `npm.cmd ci --include=dev --no-fund` | Passed and generated Prisma Client. |
| `npm.cmd run lint` | Passed. |
| `npm.cmd test` | 101 passed across nine files. |
| `npm.cmd run build` | Passed. |
| `npm.cmd audit` and `npm.cmd audit --omit=dev` | Both exited 1 with the four high Prisma CLI entries explained above. |
| `node scripts/smoke.js` | Passed against a locally built frontend and a separate Socket.IO process. Covered two rooms, direct input with events off, vote grace, private assist, reconnect, and final draw. |
| Disposable PostgreSQL integration | Both existing migrations applied. The smoke suite passed with credential signup, login, profile edits, persisted draw, and sign-out. A signed local Google session verified `/admin`, saving settings, and reading the audit history. A separate startup with an unreachable database returned 503. |
| Headless Chrome | Verified the three rings, title reveal, announcement and SELECT input at 1280×820, tablet reconnect at 768×1024, mobile portrait at 390×844, landscape at 844×390, WebGL context loss, and reduced motion at 1920×720. Reviewed the recording on a 5 FPS contact sheet. |

Deploy the frontend and backend from the same release so both speak `EVENT_SELECTION`. Use the existing NOPE environment and ports. This release includes no new database migration or mandatory environment variable. PostgreSQL readiness failures now appear as HTTP 503. Production rollout, the external Google OAuth exchange, and physical mobile hardware performance are outside the local verification.

## Files changed

- Added `frontend/components/event-orbit.js`, `frontend/hooks/use-answer-selection.js`, `frontend/lib/holographic-card.js`, `frontend/lib/selection-feedback.js`, `tests/selection-feedback.test.js`, and this report.
- Updated `backend/game/events.js`, `backend/game/match.js`, `backend/game/presentation.js`, `backend/game/settings.js`, `backend/index.js`, and `backend/server/realtime.js`.
- Updated `frontend/app/globals.css`, `frontend/app/presentation.css`, `frontend/app/chat.css`, and `frontend/app/admin/admin.css`.
- Updated `frontend/components/account.js`, `frontend/components/admin-dashboard.js`, `frontend/components/answer-selection.js`, `frontend/components/arcade.js`, `frontend/components/arena.js`, `frontend/components/epic-round.js`, `frontend/components/room-chat.js`, `frontend/components/round-presentation.js`, `frontend/components/timer.js`, `frontend/hooks/use-live.js`, and `frontend/lib/round-presentation.js`.
- Updated `frontend/package.json`, `package-lock.json`, `README.md`, `DECISIONS.md`, `scripts/smoke.js`, `tests/admin.test.js`, `tests/chat.test.js`, `tests/config-game.test.js`, `tests/epic.test.js`, and `tests/game.test.js`.
