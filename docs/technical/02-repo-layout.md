# Repo layout

```
cashdesk/
├── README.md              top-level map: web / mobile / docs
├── render.yaml            Render blueprint (rootDir: web, health check /healthz)
├── .gitignore             node_modules, .env, logs, scratch/, mobile build output and keystores
├── docs/                  this documentation
│   ├── business/          Arabic, business-level
│   └── technical/         English, developer-level
├── web/                   the app and the backend (this is what runs live)
└── mobile/                Capacitor Android wrapper around the live site
```

## `web/`

### Entry points and modules

| File | What it does |
| --- | --- |
| `server.js` | Creates the Express app, security headers, logging, auth middleware, setup/signup/login, shop settings, staff, wallets, transactions, customers and debts, expenses, installment plans, dashboard, reports, audit list, `/healthz`, `/readyz`, `/api/status`, error handler, boot (legacy rename, migrate, listen) |
| `extra.js` | Machines, machine operations, shortages, repairs, products, sales (mounted by `server.js`) |
| `exports.js` | Full JSON backup and per-table CSV export |
| `restore.js` | Validates a version-2 backup and loads it in one transaction (also exports `validate`) |
| `admin.js` | Super-admin API: bootstrap, login, own password, recovery, tenant list/create/extend/suspend, owner password reset |
| `db.js` | Database adapter: `pg` pool when `DATABASE_URL` is set, PGlite otherwise; exposes `query`, `tx`, `close` |
| `schema.sql` | The whole schema, idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`); applied at every boot |

### Frontend (`web/public/`)

| File | What it does |
| --- | --- |
| `index.html` | Shell for the shop app; loads Tajawal from Google Fonts, `sms.js`, `app.js` |
| `app.js` | The whole shop UI: auth screen, home/dashboard, wallets, new transaction sheet, debts and installments, machines, sales, repairs, shortages, expenses, reports, staff, backup/restore, status, audit, SMS reader. Renders with template strings; no framework. |
| `style.css` | Shop app styles (Tajawal, RTL, mobile-first) |
| `sms.js` | Egyptian wallet SMS parser (browser + Node, used by `test-sms.js`) |
| `manifest.json` | PWA manifest: standalone, RTL, Arabic, portrait, `share_target` GET with `title`/`text` |
| `sw.js` | Service worker, cache name `cashdesk-v8`: caches the app shell only; never caches `/api`, `/healthz` or `/admin*` |
| `admin.html` | Super-admin page (bootstrap / login / recover / panel), `noindex` |
| `admin.css` | Admin styles; Cairo is self-hosted |
| `admin.js` | Admin panel logic: shops list with search and status filter, shop detail, extend/suspend/owner password, own password |
| `fonts/cairo-arabic.woff2`, `fonts/cairo-latin.woff2` | Self-hosted Cairo subsets for the admin panel |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | PWA and launcher icons |

### Tests and helper scripts

| File | What it does |
| --- | --- |
| `test.js`, `test2.js`, `test3.js`, `test4.js`, `test5.js` | API suites (see [07-testing.md](07-testing.md)) |
| `test-sms.js` | SMS parser fixtures (synthetic messages written by us) |
| `test-admin.js`, `test-admin2.js` | Super admin, subscriptions, expiry, cross-tenant isolation, setup-code recovery |
| `test-migrate.js` + `test-legacy-schema.sql` | Proves an old `shops`/`shop_id` database upgrades in place |
| `test-wallets.js` | Per-staff wallets, visibility, transaction guard, scoped dashboard and report |
| `testutil.js` | `mkOwner` helper used by the live scripts |
| `test-neon.sh` | Runs the suites against a real Postgres (destructive: truncates every table) |
| `loadtest.js` | In-process load/soak test with virtual users |
| `live4.js`, `dbg3.js` | Ad-hoc Puppeteer scripts used to drive the live site during development |
| `README.md` | The original run/deploy/runbook notes for the app (still accurate) |

### Known cleanup items in `web/`

- `loadtest.js` and `test-neon.sh` still reference the pre-restructure names `shops` and `shop_id`; on a database created by the current schema those statements fail. `test-neon.sh` swallows the error (`|| true`), `loadtest.js` does not.
- `dbg3.js` and `live4.js` are committed debug scripts with hardcoded test logins and the live URL. The repo is public, so any account named in them should be treated as exposed. **TODO**: remove them or move them out of the repo.
- `npm test` runs six suites (`test`…`test5`, `test-sms`); the other four have to be run by hand.

## `mobile/`

| File | What it does |
| --- | --- |
| `capacitor.config.json` | appId `com.mahmoudamgad.cashdesk`, appName `دفتر الكاش`, `webDir: www`, `server.url` = the live site, `allowNavigation` for that host |
| `package.json` | Capacitor 6 (`@capacitor/core`, `cli`, `android`) |
| `www/index.html` | Placeholder that redirects to the live URL (unused while `server.url` is set) |
| `README.md` | Build and signing instructions |
| `android/` | The generated Android project: `variables.gradle` (minSdk 22, compile/target 34), `app/build.gradle` (release signing read from `keystore.properties`), `AndroidManifest.xml` (INTERNET permission only), `MainActivity.java` (empty `BridgeActivity`), icons and splash screens |

Never put business logic in `mobile/`: it is a shell, and fixing something there does not reach the site.
