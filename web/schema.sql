CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, opening_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  subscription_end DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','staff')),
  active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS wallets (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, provider TEXT NOT NULL,
  number TEXT, balance NUMERIC(14,2) NOT NULL DEFAULT 0, daily_limit NUMERIC(14,2) NOT NULL DEFAULT 60000,
  monthly_limit NUMERIC(14,2) NOT NULL DEFAULT 200000, active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), wallet_id INT NOT NULL REFERENCES wallets(id),
  type TEXT NOT NULL CHECK (type IN ('withdraw','deposit','transfer')), amount NUMERIC(14,2) NOT NULL,
  commission NUMERIC(14,2) NOT NULL DEFAULT 0, cash_delta NUMERIC(14,2) NOT NULL, wallet_delta NUMERIC(14,2) NOT NULL,
  customer_phone TEXT, note TEXT, user_id INT REFERENCES users(id), voided BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS tx_shop_time ON transactions(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS debts (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), customer_id INT NOT NULL REFERENCES customers(id),
  kind TEXT NOT NULL CHECK (kind IN ('debt','payment')), amount NUMERIC(14,2) NOT NULL, note TEXT,
  user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), title TEXT NOT NULL, category TEXT,
  amount NUMERIC(14,2) NOT NULL, user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS plans (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), customer_id INT NOT NULL REFERENCES customers(id),
  item TEXT NOT NULL, total NUMERIC(14,2) NOT NULL, down_payment NUMERIC(14,2) NOT NULL DEFAULT 0,
  months INT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS plan_items (
  id SERIAL PRIMARY KEY, plan_id INT NOT NULL REFERENCES plans(id), due_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL, paid NUMERIC(14,2) NOT NULL DEFAULT 0, paid_at TIMESTAMPTZ);
;
CREATE TABLE IF NOT EXISTS machines (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, provider TEXT NOT NULL,
  balance NUMERIC(14,2) NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS machine_ops (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), machine_id INT NOT NULL REFERENCES machines(id),
  kind TEXT NOT NULL CHECK (kind IN ('topup','service')), amount NUMERIC(14,2) NOT NULL, fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  cash_delta NUMERIC(14,2) NOT NULL, machine_delta NUMERIC(14,2) NOT NULL, note TEXT, user_id INT REFERENCES users(id),
  voided BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS shortages (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), item TEXT NOT NULL, qty INT NOT NULL DEFAULT 1,
  supplier TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'needed' CHECK (status IN ('needed','ordered','received')),
  user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS repairs (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), device TEXT NOT NULL, customer_name TEXT, phone TEXT,
  issue TEXT, price NUMERIC(14,2) NOT NULL DEFAULT 0, cost NUMERIC(14,2) NOT NULL DEFAULT 0, paid NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','repairing','ready','delivered')),
  user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), delivered_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, price NUMERIC(14,2) NOT NULL,
  cost NUMERIC(14,2) NOT NULL DEFAULT 0, stock INT NOT NULL DEFAULT 0, min_stock INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), product_id INT NOT NULL REFERENCES products(id),
  qty INT NOT NULL, unit_price NUMERIC(14,2) NOT NULL, unit_cost NUMERIC(14,2) NOT NULL, total NUMERIC(14,2) NOT NULL,
  customer_id INT REFERENCES customers(id), credit BOOLEAN NOT NULL DEFAULT false, cash_delta NUMERIC(14,2) NOT NULL,
  user_id INT REFERENCES users(id), voided BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS stock_in (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), product_id INT NOT NULL REFERENCES products(id),
  qty INT NOT NULL, unit_cost NUMERIC(14,2) NOT NULL, cash_delta NUMERIC(14,2) NOT NULL, user_id INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_ver INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS idem_keys (
  k TEXT PRIMARY KEY, status INT, body TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL, user_id INT, action TEXT NOT NULL, detail TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS audit_shop ON audit_log(tenant_id, id DESC);
CREATE INDEX IF NOT EXISTS tx_wallet ON transactions(wallet_id, created_at);
CREATE INDEX IF NOT EXISTS debts_cust ON debts(customer_id);
CREATE INDEX IF NOT EXISTS plan_items_plan ON plan_items(plan_id);
CREATE INDEX IF NOT EXISTS mops_shop ON machine_ops(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS sales_shop ON sales(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS repairs_shop ON repairs(tenant_id, status);
CREATE INDEX IF NOT EXISTS expenses_shop ON expenses(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS customers_shop ON customers(tenant_id);
CREATE INDEX IF NOT EXISTS wallets_shop ON wallets(tenant_id);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subscription_end DATE;
CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE admins ADD COLUMN IF NOT EXISTS pw_ver INT NOT NULL DEFAULT 0;
-- an admin action that belongs to no single tenant (changing the admin password) has no tenant to point at
ALTER TABLE audit_log ALTER COLUMN tenant_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS mops_shop ON machine_ops(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS sales_shop ON sales(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS repairs_shop ON repairs(tenant_id, status);
CREATE INDEX IF NOT EXISTS expenses_shop ON expenses(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS customers_shop ON customers(tenant_id);
CREATE INDEX IF NOT EXISTS wallets_shop ON wallets(tenant_id);
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS wallets_user ON wallets(tenant_id, user_id);
CREATE TABLE IF NOT EXISTS device_tokens (
  id SERIAL PRIMARY KEY, tenant_id INT NOT NULL REFERENCES tenants(id), user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE, platform TEXT NOT NULL DEFAULT 'android', app_version TEXT, device TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS device_tokens_user ON device_tokens(tenant_id, user_id);
-- what the admin devices screen shows: where the phone registered from and when it was last seen
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS last_ip TEXT;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS last_error TEXT;
