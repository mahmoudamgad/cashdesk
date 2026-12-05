# Auth and roles

## Two token families, one secret

Both tokens are HS256 JWTs signed with `JWT_SECRET`; there is no refresh token and no server-side session store.

| | Shop user | Super admin |
| --- | --- | --- |
| Claims | `id`, `tenant`, `role`, `name`, `pv` | `adm`, `role: "admin"`, `pv` |
| Lifetime | 12 h | 8 h |
| Verified by | `auth` (shop routes) | `adminAuth` (`/api/admin/*`) |
| Storage in the browser | `localStorage.cd_token` | `localStorage.cd_admin` |

A shop token on an admin route fails `adminAuth` (no `adm` claim) with 403; an admin token on a shop route fails `auth` because no user row matches its `id`. The two surfaces cannot impersonate each other.

Tokens are sent in the `Authorization` header, not in cookies, so CSRF does not apply.

## What is checked on every shop request

`auth()` runs on every protected route:

1. Verify the signature and expiry.
2. Load the user row (cached for 15 s, `USER_CACHE_MS`) together with the tenant's `status` and whether `subscription_end` is null or today-or-later.
3. Reject if the user is missing, inactive, or `pw_ver` differs from the token's `pv` → `401 {"error":"سجل دخول من جديد"}`.
4. Reject if the tenant is suspended → `403 code: suspended`, or the subscription has ended → `403 code: expired`.
5. Apply idempotency for POSTs.

So suspending a shop, expiring a subscription, deactivating a staff member, or changing a password takes effect on the next request — at most 15 s later thanks to the cache, and immediately whenever the code path clears the cache (`PUT /api/users/:id`, `POST /api/me/password`, and the admin tenant actions which clear every entry for that tenant).

## Password handling

- bcrypt (`bcryptjs`), cost 10. A dummy hash is compared when the username does not exist, so timing does not reveal which usernames are real.
- Rules: at least 8 characters, at most 72 bytes (bcrypt's limit; the error message explains it in Arabic).
- Login normalises the username (lowercase, strips spaces, zero-width and bidi marks) and, if the password fails as typed, retries once with whitespace/zero-width marks stripped, because copying a password out of a chat often adds them.
- `pw_ver` is the password version. Any password change or admin reset increments it, which invalidates every token issued before.

## Lockout and rate limits

| Bucket | Limit | Window |
| --- | --- | --- |
| Any `/api` request, per IP | `RATE_API_PER_MIN` (default 900) | 1 min |
| `POST /api/login`, per IP | 30 | 15 min |
| Login failures, per username + IP | 8 | 15 min |
| Login failures, per username (any IP) | 40 | 15 min |
| `POST /api/signup`, per IP | 10 | 1 h |
| `POST /api/me/password`, per user | 10 | 15 min |
| `POST /api/restore`, per user | 12 | 1 h |
| Admin login failures | counted but not enforced (the generic 30/15 min per-IP login limit is what stops guessing) | 15 min |
| `POST /api/admin/recover`, per IP | 6 | 15 min |

Exceeding a limit returns `429 {"error":"محاولات كتير، جرب بعد شوية"}`. The two login-failure buckets exist so a stranger cannot lock the real owner out by hammering one username from many addresses, while one address still gets cut off after 8 tries.

Buckets are in memory: a restart clears them, and they are not shared between instances (there is only one).

## The setup gate

`setupOpen()` is true only while the database has **no admin and no user**. `POST /api/signup` additionally requires `SETUP_CODE` when `NODE_ENV=production`, compared in constant time. The whole signup runs in one transaction under `pg_advisory_xact_lock(727002)` and re-checks the gate inside it, so two parallel signups cannot both win. Once any account exists, signup is closed for good and every shop is created by the super admin.

The same `SETUP_CODE` is the super admin's recovery path: `POST /api/admin/recover` with the code sets a new admin password. There is no email-based reset anywhere in the app.

## Roles at the API level

| Capability | auth (owner or staff) | owner only | admin only |
| --- | --- | --- | --- |
| Read own profile, change own password | ✅ | | |
| Wallets: list | ✅ (staff: assigned + unassigned) | | |
| Wallets: create/edit/stock-take | | ✅ | |
| Transactions: create | ✅ (limits enforced; staff restricted to their wallets) | | |
| Transactions: force past limits | | ✅ | |
| Transactions: void | | ✅ | |
| Customers, debts, plans, plan payments | ✅ | | |
| Expenses: add | ✅ | | |
| Expenses: list/delete | | ✅ | |
| Machines: list, operate, void | ✅ (void owner only) | | |
| Shortages, repairs | ✅ | | |
| Products: list, restock, sell | ✅ (price override owner only) | | |
| Products: create/edit | | ✅ | |
| Sales: void | | ✅ | |
| Dashboard | ✅ (staff scoped, no cash figure) | | |
| Reports, audit, status, export, restore | | ✅ | |
| Staff management, shop settings | | ✅ | |
| Tenants, subscriptions, suspension, owner password reset | | | ✅ |

## Security headers

Every response carries a strict CSP (`default-src 'self'`, no inline scripts, fonts from self + Google Fonts for the shop app), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a permissions policy that disables camera, microphone, geolocation and payment. `/api/*` responses are `Cache-Control: no-store`.

## Not present (by design or by omission)

No 2FA, no IP allowlist, no device list, no refresh tokens, no audit of successful logins, no per-tenant encryption at rest beyond the database's own. Anyone holding a valid token is that user until it expires or `pw_ver` changes.
