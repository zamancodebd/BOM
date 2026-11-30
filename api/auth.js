// GET  /api/auth                      -> who am I (and whether first-time setup is needed)
// POST /api/auth {action:'setup'}     -> create the first Owner account (only when no users exist)
// POST /api/auth {action:'login'}     -> log in
// POST /api/auth {action:'logout'}    -> log out
// POST /api/auth {action:'password'}  -> change my own password
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const users = (await L.db()).collection('users');

  if (req.method === 'GET') {
    const me = await L.currentUser(req);
    const needsSetup = me ? false : (await users.countDocuments()) === 0;
    return res.status(200).json({ user: me, needsSetup });
  }
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');

  const b = L.body(req);

  if (b.action === 'logout') { L.clearSession(res); return res.status(200).json({ ok: true }); }

  if (b.action === 'setup') {
    if ((await users.countDocuments()) > 0) throw L.httpError(403, 'Setup is already done. Please log in.');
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
