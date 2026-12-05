# Deploy and operations

## Environment variables

| Name | Required in production | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (Neon). `db.js` strips any `sslmode` parameter and connects with `ssl: {rejectUnauthorized: false}`. |
| `JWT_SECRET` | yes | Signing key for both token families. The app throws at boot in production without it. Changing it logs everyone out. |
| `SETUP_CODE` | yes | Gates the one-time first-account setup and the super-admin password recovery. Without it in production, signup and recovery are refused. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | for push | The Firebase service account key for project `upclicks-cashdesk`, as the whole key file on one line. Without it the server boots normally and push is off: the log says `push_off` with the reason and the admin composer reports it. Never put the key in the repo. |
| `NODE_ENV` | yes (`production`) | Enables the production-only guards above. |
| `PORT` | set by host | Default 3000. |
| `RATE_API_PER_MIN` | no | Per-IP API limit, default 900/min. Raise it for load tests. |
| `USER_CACHE_MS` | no | User-row cache in ms, default 15000. |
| `RENDER_GIT_COMMIT` | set by Render | First 7 chars are shown on the status page as the deployed commit. |
| `PGLITE_DIR` | no | Where the embedded PGlite database keeps its files when `DATABASE_URL` is unset (local runs only). |

## Render

The blueprint is `render.yaml` at the repo root:

```yaml
rootDir: web
buildCommand: npm install --omit=dev
startCommand: node server.js
healthCheckPath: /healthz
plan: free
```

Current service: `cashdesk` (id `srv-dc6sbiq9lscs73dbsh00`), branch `release`, live at https://cashdesk-75c5.onrender.com.

Deploy steps after a merge to `release`:

1. Render dashboard → the `cashdesk` service → Manual Deploy → Deploy latest commit.
2. Watch the log for `{"event":"listening","port":...,"version":"1.1.1","commit":"..."}`.
3. Check `https://cashdesk-75c5.onrender.com/healthz` → `{"ok":true,"version":"1.1.1"}`.
4. Check `/admin` loads and the shop login works.

**Auto-deploy**: as observed on 2026-12-05, pushing to `release` did **not** trigger a deploy; the dashboard deploy did. Treat deploys as manual until confirmed otherwise in Render's settings.

**Root directory**: the service builds from `web/`. If it is ever blanked, Render looks for `package.json` at the repo root and the build fails. Rollback for a bad deploy: set Root Directory back, or redeploy the previous commit from the Deploys tab.

## APK inside the image

The Android build is committed at `web/apk/cashdesk.apk` (about 3.4 MB) and the Dockerfile copies it with `COPY . .`, so every deploy carries the current APK. Replacing the file needs a redeploy; the download URLs (`/app`, `/app/cashdesk.apk`) never change. `*.apk` stays git-ignored except that one path (see `.gitignore`).

## Database

Neon free plan, connection string in `DATABASE_URL`. The pool is capped at 8 connections with a 15 s `statement_timeout`, keep-alive on, and a pool `error` handler so a dropped idle connection cannot crash the process.

Migrations run at every boot: `schema.sql` is split into statements and applied inside one transaction under `pg_advisory_xact_lock(727001)`. Every statement is idempotent. `renameLegacy()` runs first and renames `shops`→`tenants` / `shop_id`→`tenant_id` on old databases, checking the catalog so it is a no-op afterwards.

## Keep-alive

A Cloudflare Worker, `cashdesk-keepalive`, on the owner's Cloudflare account, sends a request every 5 minutes between **08:00 and 21:55 Cairo time** so the free Render instance does not sleep during the working day. Pausing or changing the schedule: Cloudflare → Workers & Pages → cashdesk-keepalive → Triggers.

The exact path the worker requests is **unknown** from the repo. Because `/healthz` deliberately does not touch the database, a keep-alive aimed at `/healthz` keeps the process warm without waking Neon; one aimed at `/readyz` or `/` would keep Neon awake and spend its compute hours. Verify which one it is in the worker code.

Render's free workspace has 750 instance hours per month and every always-on service draws from the same pool; the app running 24/7 alone would use about 744. That is why the ping is limited to daytime.

## Backups

- **In-app**: owner → المزيد → نسخة احتياطية وتصدير → full JSON (version 2) and per-table CSV. Download weekly and keep the file off the server.
- **Restore**: same screen, pick the JSON. An empty shop loads immediately; a shop with data asks for confirmation and then wipes and reloads in one transaction. Staff accounts and the audit log are not restored.
- **Neon**: instant restore to any point in the last 6 hours on the free plan. No long-term managed backups.

## Runbook

| Symptom | What it is | What to do |
| --- | --- | --- |
| First page load takes ~50 s | Free instance was asleep | Not a bug; the client shows a waking-up banner. Keep-alive prevents it during working hours. |
| Everyone gets "سجل دخول من جديد" | `JWT_SECRET` changed, user deactivated, password changed, or `pw_ver` bumped | Log in again |
| 429 "محاولات كتير" | Rate limit | Wait 15 minutes (login) or the API window |
| "المحل موقوف" / "اشتراك المحل انتهى" | Tenant suspended or expired | Renew or reactivate from `/admin`; the shop must log out and in again |
| 5xx or red status page | Server error | Render → Logs. Lines are JSON: `{"t","level","event",...}`; `event:"server_error"` carries the code and message only, never bodies, tokens or passwords |
| Database unreachable | Neon suspended, over quota, or wrong URL | Neon console; `/readyz` returns 503 |
| Wrong wallet balance | Real-world mismatch | Owner → wallets → جرد الرصيد; the change is audited |
| Owner forgot the password | No email reset exists | `/admin` → open the shop → كلمة سر المالك (returns a new password once). Last resort in SQL: set `users.pass_hash` to a bcrypt hash and increment `pw_ver` |
| Admin forgot the password | — | `/admin` → "نسيت الباسورد؟" with `SETUP_CODE`. If the code is lost too: delete the `admins` row and bootstrap again |
| Need to go back a version | Bad deploy | Render → Deploys → redeploy the previous commit; if the folder layout changed, fix Root Directory first |

## Logs and observability

One JSON line per API request (`{"t","level","event":"req","m","p","s","ms"}`), with numeric path segments collapsed to `:id` and no bodies, query strings or tokens. Errors are also kept in memory (last 20, plus a counter) and shown on the owner's status page; that memory is lost when the process restarts. There is no external monitoring or alerting.

## Secrets

No secrets live in the repo: everything comes from environment variables. The repository itself is public. The GitHub token used for pushes is stored in the user's vault, not in code; it should be revoked on GitHub when this work is finished.

## Cost

Everything runs on free tiers (Render free, Neon free, Cloudflare free). Removing the cold start needs a paid Render instance (about $7/month); longer database history needs a paid Neon plan. Both are the account owner's decision.
