# API reference

Base path `/api`. JSON in, JSON out, UTF-8.

## Conventions

- **Auth**: `Authorization: Bearer <jwt>` on everything except `/api/setup-status`, `/api/signup`, `/api/login`, `/api/admin/status`, `/api/admin/bootstrap`, `/api/admin/login`, `/api/admin/recover`, `/healthz`, `/readyz`.
- **Roles**: `auth` = any shop user; `owner` = shop owner only; `admin` = super-admin token (claim `adm`). Super-admin tokens never work on `/api/*` shop routes and shop tokens never work on `/api/admin/*`.
- **Idempotency**: any authenticated `POST` may send `Idempotency-Key`. A repeat with the same key replays the stored response; a key still running returns `409 {"error":"العملية لسه بتتنفذ، استنى ثانية"}`.
- **Errors**: `{"error": "<Arabic message>"}` plus an optional `code` the client reacts to: `limit` (daily/monthly limit), `balance`, `stock`, `wallet` (not your wallet), `suspended`, `expired`, `confirm` (restore needs confirmation). Status codes: 400 bad input, 401 session invalid, 403 not allowed / tenant blocked, 404 not found, 409 conflict or business rule, 429 rate limited, 500 server error.
- **Ids**: any `:id` in a path must be a positive 32-bit integer, otherwise 404.
- **Body limit**: 100 kb, except `POST /api/restore` (8 mb).

## Auth and session

| Method | Path | Auth | Body / query | Returns |
| --- | --- | --- | --- | --- |
| GET | `/api/setup-status` | – | – | `{open, needs_code, configured}` — `open` only while there is no admin and no user |
| POST | `/api/signup` | – | `{shop, name, username, password, setup_code}` | `{token, user:{name, role}}`. Only when setup is open and, in production, the setup code matches. Creates tenant + owner in one transaction under an advisory lock. |
| POST | `/api/login` | – | `{username, password}` | `{token, user:{name, role}}`. Refused if the tenant is suspended or expired (`code: suspended`/`expired`). |
| GET | `/api/me` | auth | – | `{user:{name, role}, shop:{name, opening_cash, status, subscription_end, days_left}}` |
| POST | `/api/me/password` | auth | `{old, password}` | `{token}` (new token; older sessions die via `pw_ver`) |

Passwords: at least 8 characters, at most 72 bytes (bcrypt). Usernames: lowercase `[a-z0-9_.]`, max 40.

## Shop settings and staff

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| PUT | `/api/shop` | owner | `{name, opening_cash}` | Audit `shop_update` |
| GET | `/api/users` | owner | – | `[{id,name,username,role,active,wallets}]` |
| POST | `/api/users` | owner | `{name, username, password}` | Creates a `staff` account |
| PUT | `/api/users/:id` | owner | `{password?, active?}` | Cannot target yourself or another owner; bumps `pw_ver` and clears the user cache |

## Wallets

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/wallets` | auth | – | Owner: all wallets. Staff: wallets assigned to them plus unassigned shop wallets. Each row carries `in_day`, `out_day`, `in_month`, `out_month` (voided transactions excluded) and `assignee`. |
| POST | `/api/wallets` | owner | `{name, provider, number?, balance?, daily_limit?, monthly_limit?, user_id?}` | Defaults 60000 / 200000 |
| PUT | `/api/wallets/:id` | owner | `{name, number?, daily_limit, monthly_limit, active, user_id?}` | Omitting `user_id` leaves the assignment unchanged; `null`/`0`/`""` clears it |
| POST | `/api/wallets/:id/adjust` | owner | `{balance}` | Stock-take; audits old and new value |

## Transactions

| Method | Path | Auth | Body / query | Notes |
| --- | --- | --- | --- | --- |
| POST | `/api/transactions` | auth | `{type, wallet_id, amount, commission?, customer_phone?, note?, force?}` | Staff may only use wallets assigned to them or unassigned ones. `force: true` (owner only) bypasses limit/balance checks and is audited as `tx_force`. Returns `{id}`. |
| GET | `/api/transactions` | auth | `?limit=1..200` (default 50), `?date=YYYY-MM-DD` | `[{id,type,amount,commission,customer_phone,note,voided,created_at,wallet,by}]` |
| POST | `/api/transactions/:id/void` | owner | – | Reverses `wallet_delta`; refused (`code: balance`) if the wallet would go negative |

Money maths (all in one transaction, wallet row locked):

| type | wallet delta | cash delta |
| --- | --- | --- |
| `withdraw` | `+amount` | `-(amount - commission)` |
| `deposit` | `-amount` | `+(amount + commission)` |
| `transfer` | `-amount` | `+(amount + commission)` |

Limits: `withdraw` totals are compared to `daily_limit`/`monthly_limit`; `deposit` + `transfer` totals are compared to the same limits separately.

## Customers and debts

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/customers` | auth | – | `[{id,name,phone,balance}]`, ordered by balance desc |
| POST | `/api/customers` | auth | `{name, phone?}` | `{id}` |
| GET | `/api/customers/:id/debts` | auth | – | `{id,name,phone,entries:[{id,kind,amount,note,created_at}]}` |
| POST | `/api/customers/:id/debts` | auth | `{kind: debt\|payment, amount, note?}` | A payment larger than the outstanding balance is refused |

## Expenses

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/expenses` | owner | – | Last 100 |
| POST | `/api/expenses` | auth | `{title, category?, amount}` | Staff can add but not list |
| DELETE | `/api/expenses/:id` | owner | – | Audited `expense_delete` |

## Installment plans

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| POST | `/api/plans` | auth | `{customer_id, item, total, down_payment?, months, first_due}` | `months` 1..60, `down_payment < total`, `first_due` required. Remainder split evenly, last installment absorbs rounding. Returns `{id}`. |
| GET | `/api/plans` | auth | – | `[{id,item,total,down_payment,months,customer,phone,remaining,overdue,next_due}]` |
| GET | `/api/plans/:id` | auth | – | Plan plus `items:[{id,due_date,amount,paid}]` |
| POST | `/api/plans/:id/pay` | auth | `{amount}` | Distributed oldest-due first; refused if larger than the remaining balance |

## Dashboard, reports, status, audit

| Method | Path | Auth | Query | Returns |
| --- | --- | --- | --- | --- |
| GET | `/api/dashboard` | auth | – | `{today:{n,volume,commission}, wallets_total, wallets_n, cash (owner only, else null), debts_owed, installments:{overdue,remaining}, extra:{machines_total,shortages_open,repairs_open,repairs_ready,low_stock}}`. Staff figures are scoped to their wallets; `cash` is owner-only. |
| GET | `/api/report` | owner | `?range=day\|month`, `?date=YYYY-MM-DD` (day only) | `{range, by_type[], by_wallet[], by_staff[], wallet_commission, machine_fees, machine_ops, sales_profit, sales_revenue, repairs_profit, repairs_n, expenses, commission, profit}` |
| GET | `/api/status` | owner | – | `{version, commit, node, uptime_s, db_ok, db_ms, db_size_mb, db_free_limit_mb, errors_since_start, recent_errors[]}` |
| GET | `/api/audit` | owner | – | Last 100 audit rows with the user name |

`profit = wallet commissions + machine fees + sales profit + repairs profit − expenses`. Installment money (down payments, installments paid) is not part of either the cash figure or the profit figure.

## Machines (Fawry / Aman / Masary)

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/machines` | auth | – | Rows plus `fee_today`, `ops_today` |
| POST | `/api/machines` | owner | `{name, provider, balance?}` | |
| PUT | `/api/machines/:id` | owner | `{name?, active?}` | |
| POST | `/api/machine-ops` | auth | `{machine_id, kind: topup\|service, amount, fee?, note?}` | `topup`: machine `+amount`, cash `-amount`. `service`: machine `-amount`, cash `+(amount+fee)`. Refused if the machine balance would go negative (`code: balance`). |
| GET | `/api/machine-ops` | auth | – | Last 40 |
| POST | `/api/machine-ops/:id/void` | owner | – | Reverses `machine_delta` |

## Shortages

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/shortages` | auth | – | Open rows plus received in the last 14 days |
| POST | `/api/shortages` | auth | `{item, qty?, supplier?, note?}` | `qty` default 1 |
| PUT | `/api/shortages/:id` | auth | `{status?, supplier?}` | `needed`/`ordered`/`received` |
| DELETE | `/api/shortages/:id` | auth | – | |

## Repairs

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/repairs` | auth | – | Open rows plus delivered in the last 30 days |
| POST | `/api/repairs` | auth | `{device, customer_name?, phone?, issue?, price?, deposit?}` | `deposit > price` refused when `price > 0` |
| PUT | `/api/repairs/:id` | auth | `{status?, price?, cost?}` | Moving to `delivered` requires `price > 0` and sets `paid = max(paid, price)` and `delivered_at`; a delivered device cannot be edited again |

## Products and sales

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/products` | auth | – | Active products only |
| POST | `/api/products` | owner | `{name, price, cost?, stock?, min_stock?}` | |
| PUT | `/api/products/:id` | owner | `{name?, price?, cost?, min_stock?, active?}` | Audited `product_edit` |
| POST | `/api/products/:id/restock` | auth | `{qty, unit_cost?, paid_cash?}` | Adds stock; when `paid_cash` the drawer drops by `qty × unit_cost` |
| POST | `/api/sales` | auth | `{product_id, qty?, unit_price?, credit?, customer_id?}` | Price override is owner-only; stock must cover `qty`; `credit` requires a customer and writes a `debt` row. Returns `{id,total}`. |
| GET | `/api/sales` | auth | – | Last 40 |
| POST | `/api/sales/:id/void` | owner | – | Restores stock; a credit sale also gets a `payment` row that cancels the debt |

## Export and restore

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/export/full.json` | owner | Every table for the tenant, original ids, no password hashes, `version: 2`. Audited `export_json`. |
| GET | `/api/export/:table.csv` | owner | `table` ∈ transactions, machine_ops, sales, expenses, debts, repairs, wallets, products. Up to 100 000 rows, UTF-8 BOM, formula-injection guarded. Audited `export_csv`. |
| POST | `/api/restore` | owner | Body = a version-2 backup. Without `?confirm=REPLACE` a non-empty shop returns `409` with `code: confirm`. Everything runs in one transaction (advisory lock 727003); any error rolls back. Staff accounts and the audit log are not restored. Limit: 12 restores per user per hour. |

## Push notifications (FCM)

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| POST | `/api/push/token` | auth | `{token, platform?, app_version?, device?}` | Registers the phone's FCM token for the caller's user and shop. The token is unique: registering the same phone again updates that row (so a phone that changes hands moves to the new user). The server also stores the caller's IP (`ip` on the first call, `last_ip` on every call) and `last_seen_at`; anything the app never sends stays null |
| POST | `/api/push/token/remove` | auth | `{token}` | Drops the token, but only if it belongs to the caller. `{ok, removed:0\|1}` |

Sending needs `FIREBASE_SERVICE_ACCOUNT_JSON` on the server. Without it the endpoints still answer and the answer says push is off (`push: "off"`), and the boot log has one `push_off` line with the reason.

## Super admin (`/api/admin/*`)

| Method | Path | Auth | Body | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/status` | – | – | `{bootstrapped, needs_code}` |
| POST | `/api/admin/bootstrap` | – | `{username, password, setup_code}` | Only while no admin exists; the setup code is required in production |
| POST | `/api/admin/login` | – | `{username, password}` | 8-hour token |
| GET | `/api/admin/me` | admin | – | `{admin:{id,username,active,pw_ver}}` |
| POST | `/api/admin/password` | admin | `{old_password, password}` | Bumps `pw_ver`: every other admin session dies |
| POST | `/api/admin/recover` | – | `{username, setup_code, password}` | Locked-out path; needs the setup code; max 6 tries per IP per 15 min |
| GET | `/api/admin/tenants` | admin | – | `[{id,name,status,subscription_end,days_left,owner_name,owner_username,users_n,wallets_n,tx_month,created_at}]` |
| POST | `/api/admin/tenants` | admin | `{name, owner_name, owner_username, months, password?}` | `months` 0..36 (0 = no expiry). Generates a password when none is given and returns it once: `{id, username, password, months, subscription_end}` |
| POST | `/api/admin/tenants/:id/extend` | admin | `{months}` | 1..36, from `max(today, subscription_end)` |
| POST | `/api/admin/tenants/:id/status` | admin | `{suspended}` | Clears the user cache for that tenant so open sessions stop at once |
| POST | `/api/admin/tenants/:id/owner-password` | admin | – | Returns `{username, password}` once; bumps `pw_ver` |
| GET | `/api/admin/push/audience?tenant_id=` | admin | – | `{devices, shops, push:{on,project,reason}}` for every shop (`0` or omitted) or one shop. Drives the count shown before a send |
| GET | `/api/admin/push/devices?tenant_id=&page=&limit=` | admin | – | The registered devices screen: `{devices:[{id,tenant_id,shop,user_id,username,user_name,platform,app_version,device,ip,last_ip,created_at,last_seen_at,active,last_error}], total, page, pages, limit, push}`. `limit` 5..50 (default 20), newest `last_seen_at` first |
| POST | `/api/admin/push/send` | admin | `{title, body, tenant_id?}`, `{title, body, token}` or `{title, body, device_id}` | One notification to every phone of every shop, of one shop, of one device by token, or of one device by its row id. Returns `{sent, failed, removed, errors, results:[{id, ok, code}], devices, title, body}`; the token itself never comes back. A token FCM reports as dead is kept but marked `active=false` with `last_error`, so the devices screen still shows the phone. Max 30 sends per admin per hour; `403 code: push_off` when the key is missing |

## Health

| Path | Purpose |
| --- | --- |
| `GET /healthz` | Liveness only, no DB call. `{ok:true, version}`. Used by Render. |
| `GET /readyz` | `SELECT 1` against the DB. `{ok, db}` or 503. |
| `GET /admin` | Serves the super-admin HTML page |
| `GET /app` | Public Android download page (Arabic, no auth, no data) |
| `GET /app/cashdesk.apk` | Public download of the current APK: `application/vnd.android.package-archive`, `Content-Disposition: attachment; filename="cashdesk.apk"` |
