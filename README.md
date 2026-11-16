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

For the smoke test, start both services with `ORDINARY_EVENTS=0` and then run the test in a second terminal. Set `SMOKE_URL` if the frontend uses a different origin. Use a disposable PostgreSQL database if verifying accounts because the test creates an account and match records.

## Project layout

- `frontend/` owns the Next.js App Router, account and identity routes, Socket.IO client, and game presentation.
- `backend/` owns the Node entry point, realtime rooms, authoritative game engine, category catalog, Prisma schema, migrations, imports, and audit logging.
- `shared/` holds the server-only environment, token, origin, and database utilities used by the two services.
- `tests/` contains focused game and presentation checks. `references/` contains the provided robot screenshot and recording.

## Lobby invites

Both private and public waiting rooms show an eight-character room code plus separate **Copy code** and **Copy link** buttons. A private link such as `http://localhost:3000/?room=AB12CD34` immediately connects the new visitor and joins the lobby without clicking Join. A public lobby link adds `&join=public` to target that lobby while it is waiting; if it is already full, running, or no longer exists, the visitor instead joins the current public matchmaking queue. Private invites cannot bypass a full room or a running match. The invite link must use an address that recipients can actually reach (localhost works only on the same computer; use the configured LAN address or your deployed domain for others).

## Accounts, PostgreSQL and Google sign-in

Guest play works without PostgreSQL or an environment file. In local development, if an Auth.js key is missing, startup saves a private key under the ignored `.local-data/` directory and reuses it on subsequent launches, even when a development database is configured. Production requires an explicit, stable `AUTH_SECRET` or `NEXTAUTH_SECRET`. For persistent credential accounts and stats, copy the template and update the database password in both `POSTGRES_PASSWORD` and `DATABASE_URL`. URL-encode the password in `DATABASE_URL` if needed.

```powershell
Copy-Item .env.example .env
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

For a fresh setup, run the Node command twice and store the two different values as `AUTH_SECRET` and `SOCKET_SECRET`. If you already have a working Auth.js key, keep it. The frontend uses `AUTH_SECRET` first and accepts `NEXTAUTH_SECRET` as its legacy alias. Use the workspace root `.env` for shared configuration. The frontend also reads its Next.js environment files before falling back to the local key. If an old cookie was encrypted with a key you no longer have, you may need to clear the site's old Auth.js session cookie and sign in again. Do not delete or change a working secret. Then apply the existing Prisma migration.

```powershell
docker compose up -d --wait postgres
npm.cmd run db:migrate
npm.cmd run dev
```

Compose runs PostgreSQL on loopback. If `POSTGRES_PORT` changes, update the port in `DATABASE_URL`. With an existing PostgreSQL instance, set its URL and skip the Docker command. When storage is disabled, gameplay audit records go to `.local-data/`.

Google OAuth lives on the frontend. Add `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` alongside the database and signing configuration. Register `http://localhost:3000/api/auth/callback/google` with Google for local use. For a deployed frontend, register its HTTPS URL with the same callback path. [Auth.js Google provider](https://authjs.dev/getting-started/providers/google)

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

Epic effects await their definitions. [Decisions](DECISIONS.md)
