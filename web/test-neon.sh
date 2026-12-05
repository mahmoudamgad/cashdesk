#!/bin/sh
# Runs the whole suite against a real Postgres (Neon). DESTRUCTIVE: truncates every table. Use a throwaway/empty database.
# usage: DATABASE_URL=... sh test-neon.sh
set -e
T="plan_items, plans, debts, expenses, transactions, customers, wallets, users, shops, machine_ops, machines, shortages, repairs, sales, stock_in, products, idem_keys, audit_log"
for f in test test2 test3 test4 test5; do
  psql "$DATABASE_URL" -qc "TRUNCATE $T RESTART IDENTITY CASCADE" 2>/dev/null || true
  node $f.js 2>&1 | grep -v '^{"t"' | tail -3
done
node test-sms.js
psql "$DATABASE_URL" -qc "TRUNCATE $T RESTART IDENTITY CASCADE" 2>/dev/null || true
