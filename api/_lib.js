// Shared helpers for the API functions. Files starting with "_" are not exposed as routes by Vercel.
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

const COOKIE = 'tna_session';
const SESSION_DAYS = 30;
const KINDS = ['orders', 'subs', 'tests', 'styleTasks'];                 // one Mongo document per record
const BLOBS = ['fabricBook', 'fabricStock', 'fabricMeta', 'settings', 'log', 'imported']; // one document each
const ROLES = ['owner', 'editor', 'viewer'];

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

// Reuse one Mongo connection across warm invocations
function db() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw httpError(500, 'MONGODB_URI is not set. Add it in Vercel → Project → Settings → Environment Variables, then redeploy.');
  if (!global._tnaMongo) global._tnaMongo = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 }).connect();
  return global._tnaMongo.then(c => c.db(process.env.MONGODB_DB || 'tna'))
    .catch(err => { global._tnaMongo = null; throw httpError(500, 'Could not connect to MongoDB: ' + err.message); });
}

// Session signing key: SESSION_SECRET from Vercel when set (16+ characters). Otherwise the app makes its own
// random key once and keeps it in MongoDB (collection "config"), so login works without that setting.
async function secret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 16) return s;
  if (global._tnaSecret) return global._tnaSecret;
  const col = (await db()).collection('config');
  await col.updateOne({ _id: 'sessionSecret' }, { $setOnInsert: { value: crypto.randomBytes(48).toString('base64url'), created: new Date() } }, { upsert: true });
  const doc = await col.findOne({ _id: 'sessionSecret' });
  global._tnaSecret = doc.value;
  return doc.value;
}
async function mac(body) { return crypto.createHmac('sha256', await secret()).update(body).digest('base64url'); }
async function sign(payload) { const body = Buffer.from(JSON.stringify(payload)).toString('base64url'); return body + '.' + await mac(body); }
async function verify(token) {
  if (!token || token.indexOf('.') < 0) return null;
  const [body, m] = token.split('.');
  const expected = await mac(body);
  if (!m || m.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(expected))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return p.exp > Date.now() ? p : null; } catch (e) { return null; }
}
function readCookie(req) {
  const h = req.headers.cookie || '';
  const m = h.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
async function setSession(res, user) {
  const token = await sign({ u: user.username, exp: Date.now() + SESSION_DAYS * 864e5 });
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}
function clearSession(res) { res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`); }

async function currentUser(req) {
  const p = await verify(readCookie(req));
  if (!p) return null;
  const u = await (await db()).collection('users').findOne({ _id: p.u });
  if (!u || u.disabled) return null;
  return publicUser(u);
}
async function requireUser(req, roles) {
  const me = await currentUser(req);
  if (!me) throw httpError(401, 'Please log in');
  if (roles && !roles.includes(me.role)) throw httpError(403, 'Your role (' + me.role + ') cannot do this');
  return me;
}
function publicUser(u) { return { username: u._id, name: u.name || u._id, role: u.role, disabled: !!u.disabled, lastLogin: u.lastLogin || null }; }

function hashPassword(pw) { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex'); }
function checkPassword(pw, stored) {
  const [salt, h] = String(stored || '').split(':'); if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(String(pw), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function cleanUsername(u) {
  const s = String(u || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(s)) throw httpError(400, 'Username must be 3–30 characters: letters, numbers, dot, dash or underscore');
  return s;
}
function checkNewPassword(pw) { if (String(pw || '').length < 8) throw httpError(400, 'Password must be at least 8 characters'); return String(pw); }

function body(req) {
  if (req.body == null) return {};
  if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch (e) { throw httpError(400, 'Invalid JSON'); } }
  return req.body;
}
function handler(fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.message || 'Server error' });
    }
  };
}

module.exports = { COOKIE, KINDS, BLOBS, ROLES, httpError, db, setSession, clearSession, currentUser, requireUser, publicUser,
  hashPassword, checkPassword, cleanUsername, checkNewPassword, body, handler };
