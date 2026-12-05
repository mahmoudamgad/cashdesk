// Test helper: create an extra shop+owner directly in the DB (public signup is closed once a user exists).
const bcrypt = require('bcryptjs'); const db = require('./db');
exports.mkOwner = async (shop, name, username, password) => {
  const s = (await db.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [shop]))[0];
  await db.query(`INSERT INTO users(tenant_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'owner')`, [s.id, name, username, await bcrypt.hash(password, 10)]);
};
