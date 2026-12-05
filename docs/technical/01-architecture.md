# Architecture and hosting

## One paragraph

A single Node/Express process serves both the API and the static PWA from `web/`. It talks to one Postgres database (Neon in production, an embedded PGlite database for local runs and tests). Every table row that belongs to a shop carries `tenant_id`, and every query is filtered by the tenant taken from the caller's JWT. The Android app is a Capacitor shell that loads the live site, so there is no second copy of the app. There is no build step, no bundler, no frontend framework and no job queue.

## Components

| Component | What it is | Where |
| --- | --- | --- |
| Web app (PWA) | Static HTML/CSS/JS, Arabic RTL, mobile-first. Service worker caches the shell only. | `web/public/` |
| API | Express 5, JSON over `/api`, bearer-token auth. | `web/server.js` + mounted modules |
| Database access | `pg` pool in production, PGlite when `DATABASE_URL` is unset. | `web/db.js` |
| Super-admin panel | Separate page, stylesheet and script, its own login and token claim. API in `web/admin.js`. | `/admin` → `web/public/admin.html`, `public/admin.js`, `public/admin.css` |
| Android app | Capacitor 6 shell pointing at the live URL. | `mobile/` |
| Hosting | Render free web service; Neon free Postgres; Cloudflare Worker keep-alive. | see below |

## Request lifecycle

```
client (browser / Capacitor webview)
  │  Authorization: Bearer <jwt>   +   Idempotency-Key on POST
  ▼
Express
  1. security headers (CSP, HSTS, nosniff, frame-ancestors none, permissions policy)
  2. request log (JSON line, path ids collapsed to :id, never bodies or tokens)
  3. body parser: 100 kb normally, 8 mb only on POST /api/restore
  4. static files from web/public   (GET /admin → admin.html)
  5. per-IP API rate limit (default 900/min)
  6. route handler
       └─ auth(): verify JWT → load user row (15 s cache) → check active,
          password version, tenant status, subscription window → idempotency
       └─ owner(): role gate where the route needs it
       └─ db.query / db.tx  (every statement filtered by tenant_id)
  7. error handler: known codes → 4xx with an Arabic message, everything else → 500
```

`/healthz` is excluded from the request log and never touches the database, so Render's health checks cannot wake Neon or burn its compute hours. `/readyz` does hit the database.

## Modules

`server.js` mounts four modules, each given the shared helpers (`db`, `auth`, `owner`, `h`, `num`, `str`, `audit`, ...):

| Module | Owns |
| --- | --- |
| `server.js` | security headers, logging, auth, setup/signup, login, shop settings, staff, wallets, transactions, customers/debts, expenses, installment plans, dashboard, reports, audit list, health, status |
| `extra.js` | machines (Fawry/Aman/Masary), shortages, repairs, products and sales |
| `exports.js` | full JSON backup, per-table CSV export |
| `restore.js` | validated restore from a version-2 JSON backup |
| `admin.js` | super-admin bootstrap/login/recover, tenant CRUD, subscription and suspension |

## Data rules that shape the design

- **Tenant isolation**: `tenant_id` comes from the verified JWT and the user row, never from the request body. Every statement in every module filters by it.
- **Money**: stored as `NUMERIC(14,2)`; every comparison converts to integer cents (`Math.round(x * 100)`) so floating point cannot decide whether a limit was crossed.
- **Balances are derived, never edited silently**: wallet and machine balances move only through inserts plus a compensating update inside one transaction. Corrections go through an explicit "stock-take" action that is written to the audit log.
- **Reversals instead of edits**: a mistake is voided (with the balance moved back) or restored from a backup, not deleted.
- **Idempotency**: a repeated POST with the same `Idempotency-Key` replays the first response from `idem_keys` instead of running again. A key with no stored response older than 60 s is treated as a dead request and freed; keys are purged after 2 days.
- **Time**: day and month boundaries use `Africa/Cairo` in SQL, so "today" means today in Egypt regardless of server timezone.
- **Migrations**: `schema.sql` is applied statement by statement inside one transaction with an advisory lock at every boot; every statement is written to be safe to repeat.

## Hosting

| Piece | Detail |
| --- | --- |
| Render | Web service `cashdesk`, free plan, `rootDir: web`, build `npm install --omit=dev`, start `node server.js`, health check `/healthz`, branch `release`. Live URL: https://cashdesk-75c5.onrender.com |
| Neon | Free Postgres, passed in as `DATABASE_URL`. Free plan: 512 MB storage, instant restore for the last 6 hours only. |
| Cloudflare | Worker `cashdesk-keepalive` on the user's own Cloudflare account, cron every 5 minutes between 08:00 and 21:55 Cairo time, so the free Render instance does not sleep during working hours. Its exact target path is **unknown** (not recorded in the repo) — check Cloudflare → Workers & Pages → cashdesk-keepalive. |
| GitHub | Repo `mahmoudamgad/cashdesk`, public, branch `release` is what gets deployed (there is no `main`). Tag `android-v1.0` marks the first APK. |
| Android | APK built from `mobile/`, distributed as a GitHub release asset, not on Play. |

## Free-tier limits that are part of the design

- **Cold start**: a sleeping Render instance takes about 50 seconds to answer. The client shows a "server waking up" banner after 3.5 s and retries GETs 5 times, POSTs 3 times (with the same idempotency key).
- **750 Render hours per workspace per month**: running 24/7 uses about 744, which is why the keep-alive is limited to the working day. If the pool runs out, every free service on that account stops until the next month.
- **512 MB database and 6-hour restore window**: the weekly JSON backup is the real backup, not Neon.
- **No monitoring or alerting**: there is no uptime monitor. `/api/status` shows the last errors since the process started, in memory only.

## What is deliberately absent

No queue, no cron inside the app, no email or SMS sending, no payment gateway, no file storage, no cache layer, no separate frontend build. Anything that needs those would be a new decision, not a missing piece.
