# Cashdesk (دفتر الكاش)

Ledger app for mobile-wallet cash shops.

| Folder | What it is |
| --- | --- |
| `web/` | The web app and backend (Node, Express, Postgres). This is what runs at https://cashdesk-75c5.onrender.com. It also serves the PWA. |
| `mobile/` | Android app. A thin Capacitor wrapper around the live web app: same backend, same database, no duplicated logic. Needs an internet connection. |
| `docs/` | Business and technical documentation. |
| `render.yaml` | Render blueprint. Builds and runs from `web/` (`rootDir: web`). |

Future pieces (for example `ios/`, `shared/`, `tools/`) get their own top-level folder.

Never change the business logic inside `mobile/`. Fix it in `web/` and both the site and the app get it on the next deploy.
