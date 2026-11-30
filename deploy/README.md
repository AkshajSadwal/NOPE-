# Native VM deployment for NOPE!

The target is `https://your-domain.example`. Run these commands on your VM when you are ready to deploy. First run `cat /etc/os-release`, `uname -m`, and `ps -p 1 -o comm=`. The package commands and service units below are for Ubuntu or Debian with systemd. On another Linux distribution, use its native package manager and PostgreSQL service name, and adjust the systemd dependencies. The VM OS has not been confirmed.

## Install the runtime and database

Install **Node.js 24 LTS** and npm from your distro if it packages that version, or use the official Linux binary for the architecture reported by `uname -m`. For the binary install, verify the archive against the published checksums, extract it under `/opt/node24`, and link `/opt/node24/bin/node`, `npm`, and `npx` into `/usr/local/bin`. Check `node --version`, `npm --version`, and `command -v node`. The service account must find Node on the system PATH. Install a supported PostgreSQL release from your distro or its official repository. PostgreSQL 16 or newer is a suitable baseline. [Node.js downloads](https://nodejs.org/en/download) · [PostgreSQL Ubuntu installation](https://www.postgresql.org/download/linux/ubuntu/)

```sh
sudo apt update
sudo apt install postgresql postgresql-client caddy
sudo systemctl enable --now postgresql
sudo -u postgres psql
```

If the distro does not ship Caddy in its enabled repositories, use Caddy’s official package instructions. [Install Caddy](https://caddyserver.com/docs/install)

At the PostgreSQL prompt, create a dedicated login and database. Use the password prompt and store the password securely.

```sql
CREATE ROLE nope_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password nope_app
CREATE DATABASE nope OWNER nope_app;
SHOW config_file;
SHOW hba_file;
SHOW listen_addresses;
\q
```

In the files reported by PostgreSQL, ensure `listen_addresses = 'localhost'` and allow password authentication for `nope_app` on `nope` over loopback. Use `host nope nope_app 127.0.0.1/32 scram-sha-256` before any applicable reject rule. Restart PostgreSQL if the listen address changes. Keep the database cluster on the VM’s persistent disk. Verify the login with `psql -h 127.0.0.1 -U nope_app -d nope -W -c 'SELECT current_database();'`.

## Configure, migrate, and build

Create the service user once. Put the checkout at `/opt/nope` and make it writable by the service user so npm and Next.js can build there. Include `backend/data/categories/` and `backend/data/voices/` in the release.

```sh
sudo useradd --system --user-group --create-home --home-dir /var/lib/nope --shell /usr/sbin/nologin nope
sudo chown -R nope:nope /opt/nope
sudo install -d -m 0750 -o root -g nope /etc/nope
sudo install -m 0640 -o root -g nope /opt/nope/deploy/vm.env.example /etc/nope/nope.env
sudoedit /etc/nope/nope.env
```

Use the database password in `DATABASE_URL`, percent-encoded as needed. Generate two independent random values with `openssl rand -hex 32` and store them as `AUTH_SECRET` and `SOCKET_SECRET`. Keep both across releases and reboots. Leave the Google variables empty. Store the real environment file outside the checkout, with its permissions restricted as in the example. On subsequent deployments, reuse that file.

```sh
sudo -u nope -H sh -ec '
  cd /opt/nope
  set -a
  . /etc/nope/nope.env
  set +a
  npm ci --include=dev
  npm run db:migrate
  npm run build
'
```

`npm ci` generates Prisma Client through the project’s postinstall script. To regenerate explicitly, run `npm exec -- prisma generate --schema backend/prisma/schema.prisma` in the checkout. The migration script runs the installed `prisma migrate deploy` with that schema. Before an update, back up PostgreSQL and schedule a maintenance window if restarting the backend would interrupt active matches.

## Start the native services and enable HTTPS

```sh
sudo install -m 0644 /opt/nope/deploy/nope-frontend.service /etc/systemd/system/
sudo install -m 0644 /opt/nope/deploy/nope-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nope-backend nope-frontend
curl -fsS http://127.0.0.1:3001/health
```

Point the domain’s DNS A record at the VM. Publish an AAAA record only if IPv6 reaches the VM. Allow inbound TCP 80 and 443 at the VM and any upstream firewall or NAT. Preserve SSH access for your administration network before enabling firewall rules. Leave ports 3000, 3001, and 5432 private. Bind the Node services and PostgreSQL to loopback as configured above.

If the VM already uses UFW, add `sudo ufw allow 80/tcp` and `sudo ufw allow 443/tcp`, then check `sudo ufw status verbose`. Confirm there is no public rule granting access to the three internal ports.

```sh
sudo install -m 0644 /opt/nope/deploy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
curl -fsS https://your-domain.example/health
curl -fsS https://your-domain.example/api/identity
```

If the VM already serves other sites, merge the supplied site block into its Caddyfile. Caddy provisions and renews TLS and proxies WebSocket upgrades. The game, Auth.js, and other Next.js routes go to port 3000. Socket.IO, health checks, and voice assets go to port 3001. Caddy overwrites `X-Real-IP` for both services. Enable `TRUST_PROXY=1` only with this protection and private upstream ports. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https) · [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Use `systemctl status nope-backend nope-frontend caddy postgresql` and `sudo journalctl -u nope-backend -u nope-frontend -u caddy -u postgresql -f` to inspect startup and runtime logs. If login fails, check the database login, applied migrations, and matching HTTPS values in `APP_ORIGIN` and `AUTH_URL`. If a session becomes unreadable after a deliberate key change, sign in again. If matchmaking fails, check that `SOCKET_ORIGIN` is the public site origin and both services use the same `SOCKET_SECRET`.

## Back up and restore

Use a private backup directory on persistent storage and keep a separate protected copy. Run the client tools at the same or a newer major version than your server. Use `-W` for the password prompt, or a private `PGPASSFILE` with mode `0600` for scheduled backups.

```sh
umask 077
mkdir -p "$HOME/nope-backups"
backup="$HOME/nope-backups/nope-$(date +%F).dump"
pg_dump -h 127.0.0.1 -U nope_app -W -Fc -f "$backup" nope
pg_restore --list "$backup"
sudo -u postgres createdb -O nope_app nope_restore
pg_restore -h 127.0.0.1 -U nope_app -W --no-owner --no-privileges --exit-on-error -d nope_restore "$backup"
```

Allow the restore database through the loopback authentication rules if restricted by database name. Check the restored tables and Prisma migration history. For a cutover, stop both app services, point `DATABASE_URL` at the verified restored database, apply the current production migrations, and start both services. Keep the original database until the cutover is verified. Back up the private environment separately so the session and guest signing keys can be restored. [PostgreSQL pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) · [PostgreSQL pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)

## Enable Google after deployment

1. In Google Cloud Console, configure Google Auth Platform branding and audience. For an external app in Testing, add the accounts you will use as test users. Complete any domain verification or publishing steps Google requires.
2. Under **Clients**, create a **Web application** OAuth client. Set the authorized redirect URI to exactly `https://your-domain.example/api/auth/callback/google`. If Google asks for the authorized JavaScript origin, use `https://your-domain.example`.
3. Put the client ID and secret in `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in `/etc/nope/nope.env`. Run `sudo systemctl restart nope-frontend`, then test Google sign-in with a permitted account. The Google account is keyed by its stable subject and gets its own game account.

[Google OAuth web server documentation](https://developers.google.com/identity/protocols/oauth2/web-server) · [Auth.js Google provider](https://authjs.dev/getting-started/providers/google)

## Update an existing VM for live configuration

1. Check the installed release and service paths before any change. Run `git -C /opt/nope rev-parse HEAD`, `git -C /opt/nope status --short`, and `systemctl show nope-backend nope-frontend -p WorkingDirectory -p FragmentPath`. Compare the installed commit and service layout with the reviewed release. Resolve any local modifications before proceeding.
2. Back up PostgreSQL using the procedure above and verify the dump with `pg_restore --list`. Schedule a maintenance window and let active matches finish. The backend holds active matches in memory.
3. Stop the two app units with `sudo systemctl stop nope-frontend nope-backend`. Install the reviewed release in `/opt/nope` and keep the existing `/etc/nope/nope.env`. Run the following as the service user.

```sh
sudo -u nope -H sh -ec '
  cd /opt/nope
  set -a
  . /etc/nope/nope.env
  set +a
  npm ci --include=dev
  npm run db:migrate
  npm exec -- prisma migrate status --schema backend/prisma/schema.prisma
  npm run build
'
```

4. Confirm `20261125000000_v2_rules` is applied. It updates the singleton configuration and retires the V1 answer-mode column while preserving account and game history. See the [V2 design](../NOPE-V2.0-Game-Design-v0.7.md) for the current game rules. Verify the additive `20261129000000_account_authority` migration has added the default account version before restarting either service. Start both units with `sudo systemctl start nope-backend nope-frontend`. Keep the additive column if rolling back. Earlier binaries lack the account-version check, so verify session revocation before restoring traffic across that boundary. Check `curl -fsS https://your-domain.example/health` and the two service logs. The existing Caddy routing sends `/admin` and `/api/admin/*` to Next.js.
5. Sign in using the authorized verified Google account. Open `/admin`, save a change, and start a new private match to verify the saved behavior. Verify access with an ordinary account and check that the admin link is absent. Clear any testing override when done. Repeat with the previous setting if needed and observe the configuration version advancing on each save.

Both services must share the same PostgreSQL database. Active rooms, chat, and rate counters live in a single backend process. Schedule restarts during a maintenance window because live matches are interrupted. The environment supplies initial and reset defaults, and PostgreSQL supplies the live values. A successful save commits the version and audit row together. Match creation reads from the database on each roster lock. Later configuration changes take effect through `/admin` without a service restart.

## Account proof and audit maintenance

Enable `GOOGLE_FRESH_PROOF=1` only after a staging check verifies that Google returns a fresh, signed `auth_time` claim for the configured OAuth client during **Verify with Google**. The flow must return to the same linked Google account. Check cancellation and selection of a different account before enabling it. Regular Google sign-in keeps its existing behavior. Validate the intended administrator separately using `ADMIN_EMAIL`. Keep unsupported password recovery and Google account actions unavailable until their proof channels are verified.

Set `AUDIT_RETENTION_DAYS` to an approved period, then run `npm run audit:retention -- local` for JSONL or `npm run audit:retention -- database` for PostgreSQL to preview counts. Applying a reviewed batch requires `AUDIT_RETENTION_APPLY=1` and `--apply`. PostgreSQL maintenance clears detailed audit data from old closed matches and lobbies while keeping normalized player statistics and match summaries. Local cleanup processes complete UTC days. Confirm preservation and backup requirements before approving deletion.

Confirm the actual edge overwrites `X-Real-IP` and blocks direct service access before trusting forwarding headers. Provide a moderated reporting destination for public chat before opening public matchmaking.
