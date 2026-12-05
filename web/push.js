// Push notifications (Firebase Cloud Messaging) and the device-token endpoints.
//
// The service account key never lives in the repo. It arrives at runtime as FIREBASE_SERVICE_ACCOUNT_JSON
// (the whole key file as one line of JSON). Without it the server still boots and every other feature keeps
// working: push is simply off, the boot log says why, and the endpoints answer 403 with code "push_off".

let messaging = null;
let initTried = false;
let offReason = 'FIREBASE_SERVICE_ACCOUNT_JSON is not set';
let project = null;

// the app creates this channel; FCM uses it for notifications shown while the app is closed
const CHANNEL = 'cashdesk';
const DEAD = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];

function init(log) {
  if (initTried) return messaging;
  initTried = true;
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) { if (log) log('warn', 'push_off', { reason: offReason }); return null; }
  try {
    const creds = JSON.parse(raw);
    for (const k of ['project_id', 'client_email', 'private_key']) if (!creds[k]) throw new Error('the key is missing ' + k);
    if (creds.private_key.indexOf('\\n') !== -1) creds.private_key = creds.private_key.replace(/\\n/g, '\n');
    const admin = require('firebase-admin');
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(creds) });
    messaging = admin.messaging();
    project = creds.project_id;
    offReason = null;
    if (log) log('info', 'push_on', { project });
    return messaging;
  } catch (e) {
    offReason = 'FIREBASE_SERVICE_ACCOUNT_JSON is not a usable service account key: ' + e.message;
    if (log) log('warn', 'push_off', { reason: offReason });
    return null;
  }
}

const on = () => !!messaging;
const status = () => ({ on: on(), project, reason: on() ? null : offReason });

// one FCM message for one device. data values must be strings (FCM rejects numbers and nulls)
const build = ({ token, title, body, data }) => ({
  token,
  notification: { title, body },
  data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])),
  android: { priority: 'high', notification: { channelId: CHANNEL } },
});

// one token, one answer. A token FCM says is dead stays in the table but goes inactive, so the admin devices
// screen still shows the phone that stopped working instead of silently losing it.
async function sendOne(db, token, payload, log) {
  const m = init(log);
  if (!m) return { ok: false, code: 'push_off' };
  try {
    await m.send(build({ ...payload, token }));
    return { ok: true };
  } catch (e) {
    const code = (e && e.code) || 'unknown';
    const dead = DEAD.indexOf(code) !== -1;
    await db.query(dead
      ? 'UPDATE device_tokens SET active=false, last_error=$2, updated_at=now() WHERE token=$1'
      : 'UPDATE device_tokens SET last_error=$2 WHERE token=$1', [token, code]).catch(() => {});
    return { ok: false, code, dead };
  }
}

// sends the same payload to every token and keeps one result per token, so a caller can say which phone failed
async function sendTo(db, tokens, payload, log) {
  const out = { sent: 0, failed: 0, removed: 0, errors: [], results: [] };
  const m = init(log);
  if (!m || !tokens.length) return out;
  await Promise.all(tokens.map(async (token) => {
    const r = await sendOne(db, token, payload, log);
    out.results.push({ token, ok: r.ok, code: r.code || null });
    if (r.ok) { out.sent++; return; }
    out.failed++;
    if (out.errors.length < 5 && out.errors.indexOf(r.code) === -1) out.errors.push(r.code);
    if (r.dead) out.removed++;
  }));
  if (log) log('info', 'push_send', { sent: out.sent, failed: out.failed, removed: out.removed });
  return out;
}

module.exports = function mount(app, { db, auth, h, bad, str }) {
  // the app calls this after login and every time FCM hands it a new token. The token belongs to whoever is
  // logged in at that moment, so a phone that changes hands is reassigned instead of stacking up rows.
  app.post('/api/push/token', auth, h(async (req, res) => {
    const token = String(req.body.token || '').trim();
    if (token.length < 20 || token.length > 4096) throw bad('توكن الجهاز غير صحيح');
    const platform = req.body.platform === 'ios' ? 'ios' : 'android';
    const version = str(req.body.app_version, 'إصدار التطبيق', 40, false);
    const device = str(req.body.device, 'الجهاز', 80, false);
    // the admin devices screen shows where a phone registered from: ip is the first call, last_ip the latest one
    const ip = String(req.ip || '').replace(/^::ffff:/, '').slice(0, 60) || null;
    await db.query(`INSERT INTO device_tokens(tenant_id,user_id,token,platform,app_version,device,ip,last_ip,last_seen_at) VALUES($1,$2,$3,$4,$5,$6,$7,$7,now())
      ON CONFLICT (token) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, user_id=EXCLUDED.user_id, platform=EXCLUDED.platform,
        app_version=EXCLUDED.app_version, device=EXCLUDED.device, last_ip=EXCLUDED.last_ip, last_seen_at=now(),
        active=true, last_error=NULL, updated_at=now()`,
      [req.user.tenant, req.user.id, token, platform, version, device, ip]);
    res.json({ ok: true, push: on() ? 'on' : 'off' });
  }));

  // called when the app sees the session end, so a logged-out phone stops receiving that shop's notifications
  app.post('/api/push/token/remove', auth, h(async (req, res) => {
    const token = String(req.body.token || '').trim();
    if (!token) throw bad('توكن الجهاز مطلوب');
    const r = await db.query('DELETE FROM device_tokens WHERE token=$1 AND user_id=$2 AND tenant_id=$3 RETURNING id',
      [token, req.user.id, req.user.tenant]);
    res.json({ ok: true, removed: r.length });
  }));
};

module.exports.init = init;
module.exports.on = on;
module.exports.status = status;
module.exports.build = build;
module.exports.sendTo = sendTo;
module.exports.sendOne = sendOne;
