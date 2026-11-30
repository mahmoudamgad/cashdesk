# دفتر الكاش (CashDesk)
Wallet and cash shop manager for Egyptian mobile-wallet shops. Node 18+ / Express 5 / Postgres. Arabic RTL, mobile-first PWA, no build step.

## Run locally
    npm install
    npm start            # embedded PGlite database when DATABASE_URL is unset, signup open for the first owner
    npm test             # test.js, test2.js (hardening), test3.js (setup gate, restore, status), test4.js, test-sms.js
Real Postgres (DESTRUCTIVE, truncates every table, use an empty/throwaway DB): `DATABASE_URL=... sh test-neon.sh`.
Load test: `DATABASE_URL=... RATE_API_PER_MIN=100000 VUS=20 SECS=60 SEED=20000 node loadtest.js` (then truncate).

## Environment variables
| name | required | meaning |
|---|---|---|
| DATABASE_URL | yes (prod) | Postgres connection string (Neon). Never commit it or print it. |
| JWT_SECRET | yes (prod) | Random secret for session tokens. The app refuses to start in production without it. Changing it logs everyone out. |
| SETUP_CODE | yes (prod) | One-time code needed to create the first owner. In production, signup stays closed until it is set. Once any user exists, signup is closed for good (staff are added by the owner). |
| NODE_ENV | prod: `production` | |
| PORT | set by host | |
| RATE_API_PER_MIN | no | Per-IP API limit, default 900. |

## First-time setup (production)
1. Deploy with DATABASE_URL, JWT_SECRET, SETUP_CODE set.
2. Open the site. It shows "إعداد المحل (أول مرة)". Enter shop name, your name, a username, a strong password and the setup code.
3. After the first owner exists, signup is closed. Add staff from More > Staff.

## Deploy (Render free + Neon free)
Branch `release`. Render does not auto-deploy a public repo here: Dashboard > service > Manual Deploy > Deploy latest commit.
Health check path: `/healthz` (liveness only, never touches the DB, so it cannot wake Neon or use its compute hours).
`/readyz` checks the DB. Owner status page: More > حالة النظام (version, commit, DB ok/latency, DB size, recent errors since last start).
Migrations run automatically at start, inside one transaction with an advisory lock; they are safe to repeat.

## Backup and restore
- Owner: More > نسخة احتياطية وتصدير. "نسخة كاملة (JSON)" downloads every table (no password hashes). Do it weekly and keep the file off the server.
- Restore: same screen, choose the JSON file. Into an empty shop it loads at once. If the shop has data, the app asks for confirmation, deletes the shop's data, and loads the backup, all in one transaction (any error rolls back and nothing changes).
- Not restored: staff accounts and the audit log (recreate staff by hand). Ids are renumbered but all links are kept. Only version-2 backups (made by this version or later) restore.
- Neon itself (free): instant restore to any point in the last 6 hours (branch/restore from the Neon console). There are no long-term managed backups on the free plan, so the weekly JSON file is the real backup.

## Runbook
- Site slow on first open: free Render instance was asleep (about 50 s). The app shows a "server waking up" banner. Not a bug.
- Everyone gets "سجل دخول من جديد": JWT_SECRET changed, or the user was deactivated or their password was changed.
- 429 "محاولات كتير": rate limit. Wait 15 minutes. Login is limited per IP and per username.
- 5xx or red status page: Render > Logs. Logs are JSON lines: `{"t","level","event",...}`; errors carry `event:"server_error"` with the error code and message only (no bodies, tokens or passwords).
- DB unreachable: check Neon console (project suspended or over quota). `/readyz` returns 503.
- Wrong balance: owner can correct a wallet with "جرد الرصيد"; every correction, void, forced transaction and export is in the audit log (More > سجل العمليات الحساسة).
- Lost owner password: no email reset exists. Fix in the database: set `users.pass_hash` to a bcrypt hash and bump `pw_ver`.
- Restore a mistake from the last hours: Neon console > Restore (6 h window on free), or restore the latest JSON backup.

## Security notes
Auth header (not cookies) so CSRF does not apply; strict CSP; bcrypt; per-IP and per-username rate limits; every query is scoped by shop id; Idempotency-Key on every POST so retries never double-book; money is NUMERIC(14,2) with comparisons in integer cents.
The SMS reader's fixtures (test-sms.js) were written by us to resemble real wallet SMS. They are not real captured messages.
