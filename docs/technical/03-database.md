# Database schema

One Postgres database holds every shop. The schema lives in `web/schema.sql` and is applied at every boot inside one transaction with an advisory lock (`pg_advisory_xact_lock(727001)`), so two instances starting together cannot race and re-running it is a no-op.

## Conventions

- Every shop-owned table has `tenant_id INT NOT NULL REFERENCES tenants(id)`.
- Money is `NUMERIC(14,2)`. The JS layer parses it as a float (`types.setTypeParser(1700, parseFloat)`) and does every limit/balance comparison in integer cents.
- Counts (`COUNT(*)`) are parsed as integers (`setTypeParser(20, parseInt)`).
- Timestamps are `TIMESTAMPTZ`; "today" and "this month" are computed in SQL with `AT TIME ZONE 'Africa/Cairo'`.
- Deletion is rare on purpose: mistakes are voided or reversed, and only a few list-like tables support delete.

## Platform tables

| Table | Columns | Notes |
| --- | --- | --- |
| `tenants` | id, name, opening_cash, status (`active`/`suspended`), subscription_end (DATE, nullable), created_at | One row per shop. `subscription_end NULL` means no expiry. |
| `admins` | id, username (unique), pass_hash, active, created_at, pw_ver | The super-admin account. Its own table and its own JWT claim (`adm`), so a tenant token can never act as an admin. |
| `users` | id, tenant_id, name, username (globally unique), pass_hash, role (`owner`/`staff`), active, created_at, pw_ver | Shop accounts. `pw_ver` invalidates older sessions on password change. |
| `audit_log` | id, tenant_id (nullable), user_id (nullable), action, detail (JSON text, max 500 chars), created_at | Tenant actions carry the user; admin actions carry `admin:<action>` as the action and `NULL` user_id, with the admin username in `detail`. `tenant_id` is nullable for actions that belong to no shop (changing the admin password). |
| `idem_keys` | k (PK), status, body, created_at | Idempotency records: `k` = `<user id>:<path with ids collapsed>:<Idempotency-Key>`. Rows without a body older than 60 s are reclaimed; rows are purged after 2 days at boot. |
| `device_tokens` | id, tenant_id, user_id, token (unique), platform, app_version, device, created_at, updated_at | One row per phone that allowed notifications. Written by `POST /api/push/token`; the token is unique, so a re-register updates the owner instead of adding a row. Index `device_tokens_user (tenant_id, user_id)`. |

## Shop tables

| Table | Key columns | Relations |
| --- | --- | --- |
| `wallets` | name, provider, number, balance, daily_limit (default 60000), monthly_limit (default 200000), active, user_id | `user_id` → `users` (`ON DELETE SET NULL`). NULL = the shop's own wallet (owner only); set = assigned to that staff member. |
| `transactions` | type (`withdraw`/`deposit`/`transfer`), amount, commission, cash_delta, wallet_delta, customer_phone, note, user_id, voided, created_at | `wallet_id` → `wallets`, `user_id` → `users`. |
| `customers` | name, phone, created_at | Parent of `debts`, `plans`, `sales`. |
| `debts` | kind (`debt`/`payment`), amount, note, user_id, created_at | `customer_id` → `customers`. Customer balance = debts − payments. |
| `expenses` | title, category, amount, user_id, created_at | |
| `plans` | item, total, down_payment, months, created_at | `customer_id` → `customers`. |
| `plan_items` | due_date, amount, paid, paid_at | `plan_id` → `plans`. One row per installment; no `tenant_id` (reached through the plan). |
| `machines` | name, provider, balance, active, created_at | Parent of `machine_ops`. |
| `machine_ops` | kind (`topup`/`service`), amount, fee, cash_delta, machine_delta, note, user_id, voided, created_at | `machine_id` → `machines`. |
| `shortages` | item, qty, supplier, note, status (`needed`/`ordered`/`received`), user_id, created_at, updated_at | |
| `repairs` | device, customer_name, phone, issue, price, cost, paid, status (`received`/`repairing`/`ready`/`delivered`), user_id, created_at, delivered_at | |
| `products` | name, price, cost, stock, min_stock, active, created_at | Parent of `sales` and `stock_in`. |
| `sales` | qty, unit_price, unit_cost, total, credit, cash_delta, user_id, voided, created_at | `product_id` → `products`, `customer_id` → `customers` (nullable; required only for credit). |
| `stock_in` | qty, unit_cost, cash_delta, user_id, created_at | `product_id` → `products`. |

## Relations at a glance

```
tenants 1─n users        users 1─n wallets (user_id, nullable)
tenants 1─n wallets      wallets 1─n transactions
tenants 1─n customers    customers 1─n debts
                         customers 1─n plans 1─n plan_items
                         customers 1─n sales (credit)
tenants 1─n machines     machines 1─n machine_ops
tenants 1─n products     products 1─n sales
                         products 1─n stock_in
tenants 1─n expenses / shortages / repairs / audit_log
admins (no relation to tenants)
```

## Indexes

`tx_shop_time (tenant_id, created_at)`, `tx_wallet (wallet_id, created_at)`, `debts_cust`, `plan_items_plan`, `mops_shop`, `sales_shop`, `repairs_shop (tenant_id, status)`, `expenses_shop`, `customers_shop`, `wallets_shop`, `wallets_user (tenant_id, user_id)`, `audit_shop (tenant_id, id DESC)`.

## How balances stay correct

- Wallet balance moves only inside a transaction that also inserts the row explaining the move (`transactions`, `machine_ops`, `sales`, `stock_in`), with `SELECT ... FOR UPDATE` on the wallet/machine/product first.
- A void reverses the stored delta (`wallet_delta`, `machine_delta`, `qty`) rather than recomputing it, and is refused if the reversal would push a balance below zero.
- A stock-take (`POST /api/wallets/:id/adjust`) sets the balance outright and writes the old and new value to `audit_log`.
- Cash in the drawer is never stored; it is derived on read (opening cash + transaction cash deltas − expenses + machine/sales/stock-in cash deltas + repairs collected − repair costs for delivered devices).

## Migration approach

There is no migration framework. `schema.sql` contains only idempotent statements (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`), and `migrate()` splits it on `;` + newline and runs every statement in one transaction at boot. One-time renames for the older `shops`/`shop_id` naming live in `renameLegacy()` in `server.js`, which checks the catalog first so it is a no-op after the first run. `test-migrate.js` proves the upgrade path with `test-legacy-schema.sql`.

Anything that is not expressible as an idempotent statement (a data backfill, a column type change) has no place to live yet: **TODO** — that would need a versioned migration step.
