// Shared helpers for the API functions. Files starting with "_" are not exposed as routes by Vercel.
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

const COOKIE = 'tna_session';
const SESSION_DAYS = 30;
const KINDS = ['orders', 'subs', 'tests', 'styleTasks', 'techpacks', 'bookings',      // one Mongo document per record
  'accBook', 'cartons', 'inventory', 'labels', 'budgets', 'budgetLines'];               // bookings & store records (Excel import, then edited in the app)
const BLOBS = ['fabricBook', 'fabricStock', 'fabricMeta', 'settings', 'log', 'imported',  // one document each
  'accStock', 'yarnPI', 'fabricDetails', 'cartonSizes'];
const ROLES = ['owner', 'editor', 'viewer'];
const DEFAULT_BUYER = { id: 'matalan', name: 'Matalan' };   // existing data from before buyers were added goes here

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
function publicUser(u) { return { username: u._id, name: u.name || u._id, role: u.role, email: u.email || '', disabled: !!u.disabled, lastLogin: u.lastLogin || null,
  buyers: u.role === 'owner' ? [] : (Array.isArray(u.buyers) ? u.buyers : []) }; }

// ---- Buyers ----
// Every buyer has its own separate data (orders, fabric, tech packs, bookings, settings ...).
// Records are stored as { _id: "<buyer>|<record id>", buyer, rid, data } and blobs as { _id: "<buyer>|<name>", buyer, name, data }.
// Owners see every buyer. Editors and viewers see only the buyers listed on their user (user.buyers).
const key = (buyer, id) => buyer + '|' + id;
function cleanBuyerId(s) {
  const id = String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (id.length < 2) throw httpError(400, 'Buyer name must have at least 2 letters or numbers');
  return id;
}

// One-time move of the data saved before buyers existed: everything goes under the default buyer (Matalan).
// Safe to run more than once: it only touches records that have no buyer yet.
async function ensureBuyers() {
  if (global._tnaBuyersReady) return;
  const d = await db();
  const config = d.collection('config');
  if (!(await config.findOne({ _id: 'buyersV1' }))) {
    const now = new Date(), B = DEFAULT_BUYER.id;
    await d.collection('buyers').updateOne({ _id: B }, { $setOnInsert: { name: DEFAULT_BUYER.name, created: now } }, { upsert: true });
    for (const k of KINDS) {
      const col = d.collection(k);
      const old = await col.find({ buyer: { $exists: false } }).toArray();
      for (let i = 0; i < old.length; i += 500) {
        const part = old.slice(i, i + 500);
        await col.bulkWrite(part.map(x => ({ replaceOne: { filter: { _id: key(B, x._id) },
          replacement: { buyer: B, rid: String(x._id), data: x.data, updatedAt: x.updatedAt || now, updatedBy: x.updatedBy || '' }, upsert: true } })), { ordered: false });
        await col.deleteMany({ _id: { $in: part.map(x => x._id) }, buyer: { $exists: false } });
      }
      await col.createIndex({ buyer: 1 });
    }
    const blobs = d.collection('blobs');
    const oldBlobs = await blobs.find({ _id: { $in: BLOBS }, buyer: { $exists: false } }).toArray();
    for (const x of oldBlobs) {
      await blobs.replaceOne({ _id: key(B, x._id) }, { buyer: B, name: x._id, data: x.data, updatedAt: x.updatedAt || now, updatedBy: x.updatedBy || '' }, { upsert: true });
      await blobs.deleteOne({ _id: x._id, buyer: { $exists: false } });
    }
    // Users made before buyers existed keep seeing the same data
    await d.collection('users').updateMany({ role: { $ne: 'owner' }, buyers: { $exists: false } }, { $set: { buyers: [B] } });
    await config.updateOne({ _id: 'buyersV1' }, { $set: { done: now } }, { upsert: true });
  }
  global._tnaBuyersReady = true;
}
async function allBuyers() {
  await ensureBuyers();
  const list = await (await db()).collection('buyers').find({}).sort({ name: 1 }).toArray();
  return list.map(b => ({ id: b._id, name: b.name || b._id }));
}
async function buyersFor(me) {
  const all = await allBuyers();
  return me.role === 'owner' ? all : all.filter(b => me.buyers.includes(b.id));
}
// The buyer this request works on: the "X-Buyer" header sent by the dashboard, checked against what the user may see.
async function useBuyer(req, me) {
  const mine = await buyersFor(me);
  if (!mine.length) throw httpError(403, me.role === 'owner' ? 'No buyers yet. Add one under Settings → Buyers.' : 'No buyer is assigned to your login yet. Ask an Owner to give you a buyer under Settings → Users.');
  const want = String(req.headers['x-buyer'] || '').trim().toLowerCase();
  if (!want) return mine[0];
  const b = mine.find(x => x.id === want);
  if (!b) throw httpError(403, 'You do not have access to that buyer. Choose another buyer at the top of the menu.');
  return b;
}

// ---- Email (login links) via Resend: https://resend.com — needs RESEND_API_KEY in Vercel ----
function cleanEmail(e, required) {
  const s = String(e || '').trim().toLowerCase();
  if (!s) { if (required) throw httpError(400, 'Enter an email address'); return ''; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) || s.length > 200) throw httpError(400, 'That email address does not look right');
  return s;
}
async function checkEmailFree(users, email, exceptUsername) {
  if (!email) return;
  const other = await users.findOne({ email, _id: { $ne: exceptUsername || '' } });
  if (other) throw httpError(400, 'Another user already has that email address');
}
function appUrl(req) {
  if (process.env.APP_URL) return String(process.env.APP_URL).replace(/\/+$/, '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw httpError(500, 'Cannot work out the website address. Set APP_URL in Vercel (e.g. https://bom-orpin.vercel.app).');
  return 'https://' + host;
}
async function sendEmail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw httpError(500, 'Email login is not set up yet: add RESEND_API_KEY in Vercel → Settings → Environment Variables, then redeploy.');
  const from = process.env.MAIL_FROM || 'TNA Dashboard <onboarding@resend.dev>';
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).message || ''; } catch (e) {}
    console.error('Resend error', r.status, msg);
    throw httpError(502, 'The email could not be sent' + (msg ? ': ' + msg : '') + '. Check RESEND_API_KEY and MAIL_FROM in Vercel.');
  }
}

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

module.exports = { COOKIE, KINDS, BLOBS, ROLES, DEFAULT_BUYER, key, cleanBuyerId, ensureBuyers, allBuyers, buyersFor, useBuyer, httpError, db, setSession, clearSession, currentUser, requireUser, publicUser,
  hashPassword, checkPassword, cleanUsername, checkNewPassword, body, handler,
  cleanEmail, checkEmailFree, appUrl, sendEmail };
