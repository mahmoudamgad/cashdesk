CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, opening_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','staff')),
  active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS wallets (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), name TEXT NOT NULL, provider TEXT NOT NULL,
  number TEXT, balance NUMERIC(14,2) NOT NULL DEFAULT 0, daily_limit NUMERIC(14,2) NOT NULL DEFAULT 60000,
  monthly_limit NUMERIC(14,2) NOT NULL DEFAULT 200000, active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), name TEXT NOT NULL, phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), wallet_id INT NOT NULL REFERENCES wallets(id),
  type TEXT NOT NULL CHECK (type IN ('withdraw','deposit','transfer')), amount NUMERIC(14,2) NOT NULL,
  commission NUMERIC(14,2) NOT NULL DEFAULT 0, cash_delta NUMERIC(14,2) NOT NULL, wallet_delta NUMERIC(14,2) NOT NULL,
  customer_phone TEXT, note TEXT, user_id INT REFERENCES users(id), voided BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS tx_shop_time ON transactions(shop_id, created_at);
CREATE TABLE IF NOT EXISTS debts (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), customer_id INT NOT NULL REFERENCES customers(id),
  kind TEXT NOT NULL CHECK (kind IN ('debt','payment')), amount NUMERIC(14,2) NOT NULL, note TEXT,
  user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), title TEXT NOT NULL, category TEXT,
  amount NUMERIC(14,2) NOT NULL, user_id INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS plans (
  id SERIAL PRIMARY KEY, shop_id INT NOT NULL REFERENCES shops(id), customer_id INT NOT NULL REFERENCES customers(id),
  item TEXT NOT NULL, total NUMERIC(14,2) NOT NULL, down_payment NUMERIC(14,2) NOT NULL DEFAULT 0,
  months INT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS plan_items (
  id SERIAL PRIMARY KEY, plan_id INT NOT NULL REFERENCES plans(id), due_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL, paid NUMERIC(14,2) NOT NULL DEFAULT 0, paid_at TIMESTAMPTZ);
