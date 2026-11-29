# NOPE V2.0 / Word Survival

NOPE is a live multiplayer word game. Choose and lock an answer, bluff in chat, complete your private quest, and spend points on abilities. Matching Fu can eliminate you. The final duel is a race to solve arithmetic. V2.0 names the [game design edition](NOPE-V2.0-Game-Design-v0.7.md). The engineering package uses its own version in [package.json](package.json).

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
| `npm.cmd run test:smoke` | Live local authentication, Socket.IO and gameplay checks |
| `npm.cmd run audit:retention -- local` | Preview local audit expiry with an approved configured period |

On a POSIX shell, use `npm` and the same script names. The [VM guide](deploy/README.md) describes Linux service setup. Production VM and physical mobile behavior require separate acceptance.


## Project layout

- `frontend/` owns the Next.js App Router, account and identity routes, Socket.IO client, and game presentation.
- `backend/` owns the Node entry point, realtime rooms, authoritative game engine, category catalog, Prisma schema, migrations, imports, and audit logging.
- `shared/` holds the configuration schema and catalogues, plus the server environment, token, origin, and database utilities.
- `tests/` contains focused game and presentation checks. `references/` contains the provided robot screenshot and recording.

## Lobby invites

Both private and public waiting rooms show an eight-character room code plus separate **Copy code** and **Copy link** buttons. A private link such as `http://localhost:3000/?room=AB12CD34` immediately connects the new visitor and joins the lobby without clicking Join. Append `&signin=1` to open the account panel before joining. Signing in, closing the panel, or choosing **Continue as guest** proceeds with the same invitation. A public lobby link adds `&join=public` to target that lobby while it is waiting; if it is already full, running, or no longer exists, the visitor instead joins the current public matchmaking queue. Private invites cannot bypass a full room or a running match. The invite link must use an address that recipients can actually reach (localhost works only on the same computer; use the configured LAN address or your deployed domain for others).

## Room chat

The lobby has its own chat. Standard discussion separates living and eliminated players. Start a message with `@player2` and a space to send it privately to Player 2 in your audience. Epic and the Final Duel suspend chat. Reconnect history uses the same server authorization as live messages. Choose **Mute** on a player's message to hide their chat in that room. The same seat keeps its mute choices on reconnect until it leaves.

## Accounts, PostgreSQL and Google sign-in

Guest play works without PostgreSQL or an environment file. For accounts and persistent stats on Windows, install [native PostgreSQL](https://www.postgresql.org/download/windows/) or use your existing local installation. In `psql` or SQL Shell, connect as your PostgreSQL administrator and run the following once:

```sql
CREATE ROLE nope_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password nope_app
CREATE DATABASE nope_v2_dev OWNER nope_app;
```

```powershell
Copy-Item .env.example .env
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

Set `DATABASE_URL` to the local `nope_v2_dev` database, with the password URL-encoded as needed. Leave Google settings blank for local credentials testing. For a fresh setup, run the Node command twice and store the different values as `AUTH_SECRET` and `SOCKET_SECRET`. Keep existing working keys. Local development reuses the Auth.js key stored under `.local-data/` when no key is provided, and the root development command supplies a temporary socket key when needed. Production requires explicit stable signing keys. The frontend reads `AUTH_SECRET` first and supports `NEXTAUTH_SECRET`. Apply the Prisma migrations before starting the app.

```powershell
npm.cmd run db:migrate
npm.cmd run dev
```

When the database is disabled, gameplay audit records go to `.local-data/`. The [native VM deployment guide](deploy/README.md) covers PostgreSQL, systemd, HTTPS, backups, and enabling Google OAuth after deployment to `your-domain.example`.

Administrative APIs fail closed unless `ADMIN_EMAIL` is set in the server environment to the email address on an authorized, verified Google account. Use the environment file for local development and the deployment environment for the VM. The checked-in example uses a nonfunctional placeholder.

Open **Account data and security** in your profile to export your own account data, change your password, or delete a password account after proving you know the current password. Password changes and deletion invalidate that account's sessions. A Google account uses freshly verified provider authentication when the operator has enabled it. See the app's [privacy notice](http://localhost:3000/privacy).

## Run the services independently

Use `npm.cmd run dev --workspace=@word-survival/frontend` and `npm.cmd run dev --workspace=@word-survival/backend` in separate terminals. Use the corresponding `start` commands after building the frontend for production. The separate commands require matching configured socket secrets. Both read the root `.env` and honor externally provided environment variables.

- **Frontend** uses `FRONTEND_HOST` and `FRONTEND_PORT` for its listener, `APP_ORIGIN` and `AUTH_URL` for its public origin, and `SOCKET_ORIGIN` for the public Socket.IO URL. The frontend signs a three-minute connection ticket through `/api/identity` after authenticating the account or restoring the guest cookie. Seat authority follows the longer browser session and is checked on the backend. Account version changes revoke active sockets on their next check.
- **Backend** uses `BACKEND_HOST` and `BACKEND_PORT` for its listener and `APP_ORIGIN` for Socket.IO polling CORS and handshake origin checks. It verifies the token signature, audience, issuer and expiration with `SOCKET_SECRET`. Browser requests send the token to Socket.IO without forwarding frontend session cookies. [Socket.IO CORS and handshake documentation](https://socket.io/docs/v4/handling-cors/)
- **Production** sets both browser-facing origins to HTTPS and forwards WebSocket upgrades to Node. Configure the same `APP_ORIGIN`, `SOCKET_SECRET` and, for account stats, `DATABASE_URL` where used by both processes. Keep the backend to one process because active matches live in memory. A reconnect can recover a seat on the same running process. A backend restart interrupts the match, and the UI reports the interruption. Process-local rate limits also reset at restart. Use `TRUST_PROXY=1` for frontend per-IP rate limits only behind an edge that overwrites `X-Real-IP` and blocks direct access. Frontend auth falls back to shared and per-username limits without a trusted proxy.
- **LAN** sets both listener hosts to `0.0.0.0` and configures `APP_ORIGIN` and `SOCKET_ORIGIN` with the exact address players use, including the correct port on each.

## Replace the category catalog

```powershell
npm.cmd run categories:import -- path/to/reviewed-categories.json
```

By default the backend combines all JSON files in `backend/data/categories/` at startup. Each file uses the [versioned schema](backend/data/sample.json). Each category needs a unique ID, a title, and 1–80 canonical answers. Aliases resolve to their canonical answers after case, Unicode and whitespace normalization. The manual import produces `backend/data/categories.json` unless you pass a different output file. The separate demo seed requires `ALLOW_DEMO_SEED=1` and an explicit `*.test.json` path inside the system temporary directory. Set `CATEGORY_CATALOG=backend/data/categories.json` to use that import instead of the folder, or point it to another file. Restart the backend after editing category files. Set `NUMERIC_FALLBACK=0` when the curated catalog can cover the required answer counts.

Keep `backend/data/voices/` in the backend deploy and forward `/voices/*` through the public backend origin configured as `SOCKET_ORIGIN`. Browsers that block announcement autoplay show a **Play announcement** button during the clip's playback window.

### Epic Mode

Epic has a configurable 5% default chance when the roster locks. It preserves the 15-second A/B vote, majority survival, and server-selected coin flip for nonzero ties. Two survivors enter the Final Duel, one wins, and zero means no winner. The original starting-roster round cap still permits a shared draw with more than two survivors.

### Standard matches and administration

Standard rounds use selectable answers. The default flow is a six-second event spin when an event is available, a 15-second briefing, and a 90-second discussion. Locking and readiness are separate. Players start each match with 3 PT and receive one private quest per eligible round. Two survivors, or all survivors at the 11-round limit, enter the Final Duel.

Players who survive the standard round's other threats pay 1 PT after quest rewards, theft, transfers and other point changes settle. A balance of 0 PT after paying survives. Below 0 PT means bankruptcy. Failed reward quests earn nothing, and failed mandatory survival quests still eliminate. A player revived after bankruptcy returns with 0 PT. Epic Mode and the Final Duel have no survival cost.

After applying migrations, sign in with the authorized verified Google account at `/admin`. PostgreSQL persists validated balancing rules and revision history. Each newly locked roster reads a frozen snapshot. A forced event runs once in its first feasible standard round. Guest-only operation uses the same V2 defaults, including the environment’s ordinary and Epic event switches.

Admin can enable or disable the survival cost and set its whole-point amount for newly starting matches.

`/health` checks access to live configuration when PostgreSQL is configured. HTTP 503 indicates configuration is unavailable. Guest-only mode has no database readiness check.
