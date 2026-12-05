# Cashdesk — technical documentation

English, developer-facing. Each file stands alone. Written from the code on branch `release` (app version 1.1.1, after the `web/` + `mobile/` + `docs/` restructure).

| File | Covers |
| --- | --- |
| [01-architecture.md](01-architecture.md) | Components, request lifecycle, hosting, free-tier limits |
| [02-repo-layout.md](02-repo-layout.md) | Every folder and file, and what it does |
| [03-database.md](03-database.md) | Tables, columns, relations, indexes, migration approach |
| [04-api.md](04-api.md) | Every endpoint with auth, inputs, outputs and error codes |
| [05-auth-and-roles.md](05-auth-and-roles.md) | Sessions, tokens, roles, setup code, rate limits, lockout |
| [06-deploy-and-operations.md](06-deploy-and-operations.md) | Env vars, Render, Neon, keep-alive, runbook, rollback |
| [07-testing.md](07-testing.md) | Test suites, how to run them, load test, known gaps |
| [08-android.md](08-android.md) | Capacitor wrapper, signing key, shipping an update |
| [09-decisions.md](09-decisions.md) | Decision log: what was chosen and why |

Business-level documentation (Arabic) is in [`../business/`](../business/README.md).

## Conventions used here

- "Owner" = a shop owner (tenant role `owner`). "Staff" = tenant role `staff`. "Super admin" = the platform account in the `admins` table.
- Money is `NUMERIC(14,2)` in the database and compared in integer cents in JS.
- Any fact that could not be verified from the code or deployment setup is marked **unknown** or **TODO** instead of being guessed.
