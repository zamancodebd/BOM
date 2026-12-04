// GET  /api/auth                      -> who am I (and whether first-time setup is needed)
// POST /api/auth {action:'setup'}     -> create the first Owner account (only when no users exist, or with the reset code)
// POST /api/auth {action:'login'}     -> log in (username or display name; capitals do not matter)
// POST /api/auth {action:'logout'}    -> log out
// POST /api/auth {action:'password'}  -> change my own password
const crypto = require('crypto');
const L = require('./_lib');

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const pause = () => new Promise(r => setTimeout(r, 700));

module.exports = L.handler(async (req, res) => {
  const d = await L.db();
  const users = d.collection('users');
  const config = d.collection('config');

  // Owner reset: when OWNER_RESET_CODE is set in Vercel, the setup screen comes back and asks for that code.
  // Creating the Owner then replaces ALL existing logins (order data is not touched).
  // Each code works once: after it is used the reset screen switches itself off.
  const resetCode = String(process.env.OWNER_RESET_CODE || '').trim();
  const resetUsed = async () => !!(await config.findOne({ _id: 'ownerReset', codeHash: sha(resetCode) }));

  if (req.method === 'GET') {
    const me = await L.currentUser(req);
    const empty = (await users.countDocuments()) === 0;
    const resetMode = !me && !empty && resetCode.length >= 6 && !(await resetUsed());
    return res.status(200).json({ user: me, needsSetup: !me && (empty || resetMode), resetMode });
  }
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');

  const b = L.body(req);

  if (b.action === 'logout') { L.clearSession(res); return res.status(200).json({ ok: true }); }

  if (b.action === 'setup') {
    const username = L.cleanUsername(b.username);
    const password = L.checkNewPassword(b.password);      // validate before removing anything
    if ((await users.countDocuments()) > 0) {
      if (resetCode.length < 6 || await resetUsed()) throw L.httpError(403, 'Setup is already done. Please log in.');
      const given = Buffer.from(String(b.resetCode || '').trim()), want = Buffer.from(resetCode);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
        await pause();
        throw L.httpError(403, 'The reset code is wrong. It must match OWNER_RESET_CODE in Vercel.');
      }
      await users.deleteMany({});
      await config.updateOne({ _id: 'ownerReset' }, { $set: { codeHash: sha(resetCode), usedAt: new Date(), newOwner: username } }, { upsert: true });
      await d.collection('audit').insertOne({ t: new Date(), ownerReset: true, newOwner: username });
    }
    const u = { _id: username, name: String(b.name || '').trim() || username, role: 'owner', pass: L.hashPassword(password), created: new Date() };
    await users.insertOne(u);
    await L.setSession(res, { username: u._id });
    return res.status(200).json({ user: L.publicUser(u) });
  }

  if (b.action === 'login') {
    const typed = String(b.username || '').trim();
    let u = await users.findOne({ _id: typed.toLowerCase() });
    if (!u && typed) {
      // Also accept the display name, e.g. "Lelin" (only when exactly one user has it)
      const esc = typed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const byName = await users.find({ name: { $regex: '^' + esc + '$', $options: 'i' } }).limit(2).toArray();
      if (byName.length === 1) u = byName[0];
    }
    if (!u || u.disabled || !L.checkPassword(b.password, u.pass)) {
      await pause();
      if (u && u.disabled) throw L.httpError(401, 'This login is switched off. Ask an Owner to enable it under Settings → Users.');
      throw L.httpError(401, u ? 'Wrong password. Passwords are case-sensitive — check Caps Lock, or press 👁 to see what you typed.'
                               : 'No login with that username. Use the username you chose when the account was made (for example "lelin").');
    }
    await users.updateOne({ _id: u._id }, { $set: { lastLogin: new Date() } });
    await L.setSession(res, { username: u._id });
    return res.status(200).json({ user: L.publicUser(u) });
  }

  if (b.action === 'password') {
    const me = await L.requireUser(req);
    const u = await users.findOne({ _id: me.username });
    if (!L.checkPassword(b.old, u.pass)) throw L.httpError(400, 'Your current password is wrong');
    await users.updateOne({ _id: me.username }, { $set: { pass: L.hashPassword(L.checkNewPassword(b.password)) } });
    return res.status(200).json({ ok: true });
  }

  throw L.httpError(400, 'Unknown action');
});
