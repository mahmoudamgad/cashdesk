# Testing

All tests are Node scripts that start the server in-process and talk to it over HTTP. They use the embedded PGlite database unless `DATABASE_URL` is set, so they need no external service.

## Running

```bash
cd web
npm install
npm test                 # test.js, test2.js, test3.js, test4.js, test5.js, test-sms.js
node test-admin.js       # the four suites npm test does not include:
node test-admin2.js
node test-wallets.js
node test-migrate.js
```

Against a real Postgres (destructive — truncates every table, use a throwaway database):

```bash
cd web
DATABASE_URL=postgres://... sh test-neon.sh
```

Load test (starts the server on port 3957, seeds data, runs virtual users):

```bash
cd web
DATABASE_URL=... RATE_API_PER_MIN=100000 VUS=20 SECS=60 SEED=20000 node loadtest.js
```

## What each suite covers

| File | Focus |
| --- | --- |
| `test.js` | Core flows: signup/login, shop, wallets, the three transaction types, limits, voids, customers and debts, plans and payments, expenses, reports, dashboard |
| `test2.js` | Hardening: security headers, cross-tenant isolation, idempotency, concurrent transactions on one wallet, money edge cases, session invalidation, export |
| `test3.js` | Setup gate (code required, closes after the first account), restore round trip, `/healthz`, `/readyz`, `/api/status` permissions |
| `test4.js` | Second-review regressions: limit and date parameters, lockout rules, password byte limit, forced-transaction audit, repair price vs deposit |
| `test5.js` | Paste tolerance: login with trailing space, newline, RLM, non-breaking space; username case/space normalisation; password case still matters |
| `test-sms.js` | 32 SMS fixtures across Vodafone, Orange, Etisalat, WE, InstaPay, Fawry. **Synthetic** — written to resemble the real formats, not captured from real messages |
| `test-admin.js` | Super admin bootstrap/login, tenant creation, subscription extension, expiry enforcement, suspension, owner password reset, cross-tenant isolation |
| `test-admin2.js` | With `SETUP_CODE` set: bootstrap requires the code, recovery works, older admin sessions are retired |
| `test-wallets.js` | Per-staff wallets: assignment, visibility, transaction guard, scoped dashboard, per-staff report figures, cross-shop safety |
| `test-migrate.js` | Upgrades a database created by the previous schema (`test-legacy-schema.sql`, `shops`/`shop_id`) in place; a second boot changes nothing |

Every suite exits 0 and prints its own success line (`ALL TESTS PASSED`, `HARDENING TESTS PASSED`, `TEST3 OK`, `SMS OK`, ...).

## What is not covered

- **No CI.** Nothing runs these on push; they are run by hand.
- **No browser E2E in the repo.** `live4.js` and `dbg3.js` are ad-hoc Puppeteer scripts against the live site, not part of a suite, and they contain hardcoded test logins — see the cleanup list in [02-repo-layout.md](02-repo-layout.md).
- **`npm test` runs 6 of the 10 suites**; the admin, per-staff-wallet and migration suites must be run separately.
- **`loadtest.js` is stale**: it seeds with the pre-restructure `shops`/`shop_id` names, which no longer exist in the current schema.
- **No real-device test of the Android APK** is recorded anywhere in the repo. Whether the shipped APK has been installed on a physical phone is **unknown**.
- **No real SMS samples**: the parser is tested only against fixtures we wrote. Real carrier wording can differ.
- **No external security audit** and no penetration test; all hardening was self-tested.

## Manual checks worth repeating after a change

1. `/healthz` returns `{"ok":true}` and `/readyz` returns `{"ok":true,"db":true}`.
2. `/admin` loads, login works, a shop can be opened and its subscription extended.
3. Shop login as owner: home figures load, one transaction can be recorded and voided.
4. Staff login: only assigned wallets appear, the dashboard shows no cash figure, reports are absent.
5. A suspended tenant is refused with `code: suspended` on the next request.
6. Backup downloads, and restoring it into the same shop returns the same row counts.
