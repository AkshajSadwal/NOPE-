# Word Survival

Word Survival is a live multiplayer word game. Pick a valid answer before the deadline. Matching a player or the AI normally eliminates you, and the last human wins.

## Run locally on Windows

Install Node.js 22+ and open PowerShell in the project root.

```powershell
npm.cmd install
npm.cmd run dev
```

Open [the game](http://localhost:3000). The standalone Socket.IO service uses [port 3001](http://localhost:3001/health). To play a private game on one computer, create a room in one browser profile and open the invite in a second profile or private window. Tabs in the same profile share a guest identity and seat.

| Root command | What it runs |
| --- | --- |
| `npm.cmd run dev` | Next.js and the standalone Node backend with development reloads |
| `npm.cmd run build` | Production Next.js build |
| `npm.cmd start` | Production Next.js and the standalone backend |
| `npm.cmd test` | Game, lobby and presentation tests |
| `npm.cmd run lint` | Source lint |
| `npm.cmd run test:smoke` | Live authentication, Socket.IO and gameplay checks |

For the smoke test, start both services with `ORDINARY_EVENTS=0` and `EPIC_EVENTS=0`, then run the test in a second terminal. Set `SMOKE_URL` if the frontend uses a different origin. Use a fresh disposable PostgreSQL database if verifying accounts because the test creates an account and match records. A fresh database initializes match configuration from those environment defaults.

## Project layout

- `frontend/` owns the Next.js App Router, account and identity routes, Socket.IO client, and game presentation.
- `backend/` owns the Node entry point, realtime rooms, authoritative game engine, category catalog, Prisma schema, migrations, imports, and audit logging.
- `shared/` holds the server-only environment, token, origin, and database utilities used by the two services.
- `tests/` contains focused game and presentation checks. `references/` contains the provided robot screenshot and recording.

## Lobby invites

Both private and public waiting rooms show an eight-character room code plus separate **Copy code** and **Copy link** buttons. A private link such as `http://localhost:3000/?room=AB12CD34` immediately connects the new visitor and joins the lobby without clicking Join. Append `&signin=1` to open the account panel before joining. Signing in, closing the panel, or choosing **Continue as guest** proceeds with the same invitation. A public lobby link adds `&join=public` to target that lobby while it is waiting; if it is already full, running, or no longer exists, the visitor instead joins the current public matchmaking queue. Private invites cannot bypass a full room or a running match. The invite link must use an address that recipients can actually reach (localhost works only on the same computer; use the configured LAN address or your deployed domain for others).

## Room chat

Chat follows the room from the lobby through the match and its results, including for eliminated players. Private rematches retain the room’s history. Public **Queue Again** opens the new lobby’s chat. Each active room keeps its latest 100 messages in memory. History disappears when the room closes or the backend restarts.

## Accounts, PostgreSQL and Google sign-in

Guest play works without PostgreSQL or an environment file. For accounts and persistent stats on Windows, install [native PostgreSQL](https://www.postgresql.org/download/windows/) or use your existing local installation. In `psql` or SQL Shell, connect as your PostgreSQL administrator and run the following once:

```sql
CREATE ROLE nope_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password nope_app
CREATE DATABASE nope OWNER nope_app;
```

```powershell
Copy-Item .env.example .env
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

Uncomment `DATABASE_URL` and enter your password, URL-encoded as needed. Leave the Google settings blank. For a fresh setup, run the Node command twice and store the two different values as `AUTH_SECRET` and `SOCKET_SECRET`. Keep any existing working keys. Local development reuses the Auth.js key stored under `.local-data/` when no key is provided, and the root development command supplies a temporary socket key when needed. Production requires explicit stable signing keys. The frontend reads `AUTH_SECRET` first and supports the existing `NEXTAUTH_SECRET` alias. Then apply the existing Prisma migration.

```powershell
npm.cmd run db:migrate
npm.cmd run dev
```

When the database is disabled, gameplay audit records go to `.local-data/`. The [native VM deployment guide](deploy/README.md) covers PostgreSQL, systemd, HTTPS, backups, and enabling Google OAuth after deployment to `your-domain.example`.

## Run the services independently

Use `npm.cmd run dev --workspace=@word-survival/frontend` and `npm.cmd run dev --workspace=@word-survival/backend` in separate terminals. Use the corresponding `start` commands after building the frontend for production. The separate commands require matching configured socket secrets. Both read the root `.env` and honor externally provided environment variables.

- **Frontend** uses `FRONTEND_HOST` and `FRONTEND_PORT` for its listener, `APP_ORIGIN` and `AUTH_URL` for its public origin, and `SOCKET_ORIGIN` for the public Socket.IO URL. The frontend signs a three-minute socket token through `/api/identity` after authenticating the account or restoring the guest cookie.
- **Backend** uses `BACKEND_HOST` and `BACKEND_PORT` for its listener and `APP_ORIGIN` for Socket.IO polling CORS and handshake origin checks. It verifies the token signature, audience, issuer and expiration with `SOCKET_SECRET`. Browser requests send the token to Socket.IO without forwarding frontend session cookies. [Socket.IO CORS and handshake documentation](https://socket.io/docs/v4/handling-cors/)
- **Production** sets both browser-facing origins to HTTPS and forwards WebSocket upgrades to Node. Configure the same `APP_ORIGIN`, `SOCKET_SECRET` and, for account stats, `DATABASE_URL` where used by both processes. Keep the backend to one process because active matches live in memory. Use `TRUST_PROXY=1` for frontend per-IP rate limits only behind an edge that overwrites `X-Real-IP` and blocks direct access. Frontend auth falls back to shared and per-username limits without a trusted proxy.
- **LAN** sets both listener hosts to `0.0.0.0` and configures `APP_ORIGIN` and `SOCKET_ORIGIN` with the exact address players use, including the correct port on each.

## Replace the category catalog

```powershell
npm.cmd run categories:seed
npm.cmd run categories:import -- path/to/reviewed-categories.json
```

By default the backend combines all JSON files in `backend/data/categories/` at startup. Each file uses the [versioned schema](backend/data/sample.json). Each category needs a unique ID, a title, and 1–80 canonical answers. Aliases resolve to their canonical answers after case, Unicode and whitespace normalization. The import commands still produce `backend/data/categories.json`. Set `CATEGORY_CATALOG=backend/data/categories.json` to use that import instead of the folder, or point it to another file. Restart the backend after editing category files. Set `NUMERIC_FALLBACK=0` when the curated catalog can cover the required answer counts.

Keep `backend/data/voices/` in the backend deploy and forward `/voices/*` through the public backend origin configured as `SOCKET_ORIGIN`. Browsers that block announcement autoplay show a **Play announcement** button during the clip's playback window.

### Epic Mode

Each public or private match has a 10% chance of becoming Epic when its roster locks and Epic Mode is enabled. Epic starts with a rules briefing from the charcoal-and-crimson mascot. Each round gives all players the same two valid options and 15 seconds to choose in secret. The larger side survives. A nonzero tie triggers one server-selected coin flip for the whole room. An unanswered round with no valid votes ends with no winner.

Epic schedules one round per starting player. It ends early when one or zero players survive. If several players survive the last scheduled round, they share the result. Chat, ordinary events, Answer Assist, and the AI opponent are disabled during Epic. [Decisions](DECISIONS.md)

### Live game configuration

After applying the Prisma migrations, sign in with the authorized verified Google account and open `/admin`. Save changes to choose TYPE or SELECT for standard matches, turn ordinary or Epic events on or off, enable individual events, or force one enabled ordinary event for testing. Every eligible standard round shows a server-selected event with a six-second holographic reveal. The forced event runs on the first feasible round of each new standard match. Other feasible events can run while that override is still pending. Configuration history shows each saved version and its changes.

The ordinary event catalog contains 24 events. **SECOND THOUGHTS** gives players one 10-second window to revise their answers if valid answers collide at the first cutoff. **DANGEROUS ALLIANCE** privately challenges one player to match another human and earn AI immunity for the immediately following round. See [event rules, deployment, and verification](docs/collision-events.md).

SELECT offers the category's canonical answers and keeps the last choice accepted before the deadline. Trust Issues temporarily requires typing, with no answer list, validation feedback, or Answer Assist during input. Epic uses its separate two-choice vote.

PostgreSQL stores the singleton configuration and the audit history. At first use and on **Restore defaults**, `ORDINARY_EVENTS` and `EPIC_EVENTS` supply the two global default switches. The other defaults are TYPE, all ordinary events enabled individually, and no forced event. Both processes should use the same bootstrap environment. Once initialized, the saved row takes precedence. At roster lock the backend reads the latest committed version and freezes it for that match. If a configured database cannot be read, new matches wait for a successful retry. Guest-only operation without `DATABASE_URL` uses the environment defaults and TYPE. [VM update procedure](deploy/README.md#update-an-existing-vm-for-live-configuration)

`/health` checks access to live configuration when PostgreSQL is configured. HTTP 503 indicates configuration is unavailable. Guest-only mode has no database readiness check.
