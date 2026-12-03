// GET  /api/auth                      -> who am I (and whether first-time setup is needed)
// POST /api/auth {action:'setup'}     -> create the first Owner account (only when no users exist)
// POST /api/auth {action:'login'}     -> log in
// POST /api/auth {action:'logout'}    -> log out
// POST /api/auth {action:'password'}  -> change my own password
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const users = (await L.db()).collection('users');

  // Owner reset: when OWNER_RESET_CODE is set in Vercel, the setup screen comes back and asks for that code.
  // Creating the Owner then replaces ALL existing logins (order data is not touched). Remove the variable afterwards.
  const resetCode = String(process.env.OWNER_RESET_CODE || '').trim();

  if (req.method === 'GET') {
    const me = await L.currentUser(req);
    const empty = (await users.countDocuments()) === 0;
    const resetMode = !me && !empty && resetCode.length >= 6;
    return res.status(200).json({ user: me, needsSetup: !me && (empty || resetMode), resetMode });
  }
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');

  const b = L.body(req);

  if (b.action === 'logout') { L.clearSession(res); return res.status(200).json({ ok: true }); }

  if (b.action === 'setup') {
    if ((await users.countDocuments()) > 0) {
      if (resetCode.length < 6) throw L.httpError(403, 'Setup is already done. Please log in.');
      const given = Buffer.from(String(b.resetCode || '').trim()), want = Buffer.from(resetCode);
      if (given.length !== want.length || !require('crypto').timingSafeEqual(given, want)) {
        await new Promise(r => setTimeout(r, 700));
        throw L.httpError(403, 'The reset code is wrong. It must match OWNER_RESET_CODE in Vercel.');
      }
      L.checkNewPassword(b.password); L.cleanUsername(b.username);   // validate before removing anything
      await users.deleteMany({});
      await (await L.db()).collection('audit').insertOne({ t: new Date(), ownerReset: true, newOwner: String(b.username || '').toLowerCase() });
    }
    const u = { _id: L.cleanUsername(b.username), name: String(b.name || '').trim() || b.username, role: 'owner',
      pass: L.hashPassword(L.checkNewPassword(b.password)), created: new Date() };
    await users.insertOne(u);
    L.setSession(res, { username: u._id });
    return res.status(200).json({ user: L.publicUser(u) });
  }

  if (b.action === 'login') {
    const username = String(b.username || '').trim().toLowerCase();
    const u = await users.findOne({ _id: username });
    if (!u || u.disabled || !L.checkPassword(b.password, u.pass)) {
      await new Promise(r => setTimeout(r, 700));
      throw L.httpError(401, 'Wrong username or password');
    }
    await users.updateOne({ _id: username }, { $set: { lastLogin: new Date() } });
    L.setSession(res, { username });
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
