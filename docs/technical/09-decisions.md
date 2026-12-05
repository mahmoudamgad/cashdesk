# Decision log

What was chosen, and why. Reasons come from the code's own comments and the recorded conversation around each decision; where a reason is not recorded, the entry says so.

## Product and platform

**PWA plus a Capacitor shell instead of a native app.** One codebase, no build step, and every web fix reaches the installed Android app without a new APK. Cost: no automatic SMS reading, no push notifications, nothing works offline. The SMS limitation was known and the paste/share parser was built as the substitute.

**Arabic RTL, mobile-first, no framework.** The users are shop owners and cashiers on a phone, in Arabic. Vanilla JS keeps the app a handful of files that can be read and edited in place; there is no bundler to rebuild on the free hosting tier.

**Multi-tenant single database with `tenant_id` on every row.** One deployment serves every shop, which is what the free hosting tier can carry. Isolation is enforced by always taking the tenant from the verified token and filtering every statement, and it is covered by dedicated tests (`test-admin.js`, `test-wallets.js`).

**No public signup; shops are created by the super admin.** Signup is open only while the database has no accounts and requires the setup code, then closes for good. The reason recorded: control over who gets an account, and a shop can only come from the app owner.

**Super admin in its own table with its own token claim.** The admin manages shops and subscriptions and must not be able to read or edit shop data. Keeping it in a separate table and a separate claim means a shop token can never act as an admin, and tenant code never touches those rows.

## Money and records

**Postgres `NUMERIC(14,2)` with integer-cent comparisons.** Floating point must never decide whether a limit was crossed or a balance is negative.

**Balances move only through transactions that record why.** Every change to a wallet, machine or stock figure happens in one transaction with the row locked, together with the row that explains it. Corrections go through an explicit stock-take that writes the old and new value to the audit log.

**Void instead of edit or delete.** A mistake is reversed (balance moved back) and stays visible as voided, so the history still explains the current balance. Deleting a record would leave the numbers unexplainable.

**Idempotency keys on POST.** The client is a phone on a weak connection; the same submit can arrive twice. The key makes the second arrival replay the first answer instead of running again, and a key left without a response for 60 s is freed so a crashed request does not block the retry.

**`Africa/Cairo` fixed in SQL for day and month boundaries.** "Today" must mean today in Egypt no matter where the server runs.

## Access and safety

**Bearer tokens in a header, not cookies.** CSRF does not apply, the same scheme works in the browser and inside the Capacitor webview, and a token can be revoked by bumping `pw_ver`.

**Per-request tenant and subscription checks.** A suspended shop or an expired subscription stops working on the next request, not only at the next login, because the check runs inside `auth()` rather than only at login.

**Two login-failure buckets.** Eight failures per username + IP and forty per username overall: a stranger cannot lock the real owner out by guessing from many addresses, while a single address is still cut off quickly.

**Password paste tolerance.** Login retries once with whitespace, zero-width and bidi marks stripped, because passwords copied out of a chat or a link pick those up. `test5.js` covers it.

## Data and operations

**`schema.sql` applied at every boot instead of a migration framework.** Every statement is idempotent and runs in one transaction under an advisory lock, which is enough for a single-instance app of this size. Limitation recorded: a non-idempotent change (backfill, type change) has no home yet.

**A versioned JSON backup with id remapping.** A backup carries original ids so every relation survives, and the restore maps them to new ids in the target shop. Passwords and staff accounts are excluded, which is why staff must be recreated after a restore.

**CSV export guarded against spreadsheet formula injection.** The export opens in Excel, so a leading `=`, `+`, `-` or `@` is escaped.

**`/healthz` without a database call.** Render's health checks are frequent; touching the database on each one would wake Neon and burn its free compute hours. `/readyz` exists for a real database check.

**Service worker caches the shell only.** Money figures must always come live, and the admin panel must never be stale after a deploy, so `/api`, `/healthz` and `/admin*` are excluded from the cache.

**Free hosting accepted with its consequences.** Render free (sleep after idle, ~50 s cold start, 750 hours per workspace per month) and Neon free (512 MB, 6-hour restore window, no managed long-term backups). The consequences were stated to the owner: a paid Render instance removes the cold start, and the weekly JSON backup is the real backup. Paid plans were not taken.

**Keep-alive limited to working hours.** A Cloudflare Worker pings the service every 5 minutes from 08:00 to 21:55 Cairo so the shop does not wait for a cold start during the day, while leaving enough of the shared 750-hour pool for the other free services on the same account.

**Separate fonts by surface.** The shop app uses Tajawal from Google Fonts; the admin panel uses a self-hosted Cairo subset, so the panel looks the same on a weak connection. The admin font change was an explicit request from the owner.
