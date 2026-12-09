// Owner only.
// GET  /api/users                                   -> list users
// POST /api/users {action:'create', username, name, role, password, buyers:[buyer ids]}
// POST /api/users {action:'update', username, role?, name?, disabled?, password?, buyers?}  (password = reset)
// Owners see every buyer; editors and viewers only the buyers in their list (one or more).
// POST /api/users {action:'delete', username}
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const me = await L.requireUser(req, ['owner']);
  const users = (await L.db()).collection('users');

  if (req.method === 'GET') {
    const list = await users.find({}).sort({ _id: 1 }).toArray();
    return res.status(200).json({ users: list.map(L.publicUser), buyers: await L.allBuyers() });
  }
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');
  const b = L.body(req);
  const role = r => { if (!L.ROLES.includes(r)) throw L.httpError(400, 'Role must be owner, editor or viewer'); return r; };
  const known = (await L.allBuyers()).map(x => x.id);
  const buyerList = (list, r) => {
    if (r === 'owner') return [];                                   // Owners always see every buyer
    const ids = [...new Set((Array.isArray(list) ? list : []).map(x => String(x || '').trim().toLowerCase()).filter(Boolean))];
    const bad = ids.filter(x => !known.includes(x));
    if (bad.length) throw L.httpError(400, 'Unknown buyer: ' + bad.join(', '));
    if (!ids.length) throw L.httpError(400, 'Choose at least one buyer for this user');
    return ids;
  };

  if (b.action === 'create') {
    const username = L.cleanUsername(b.username);
    if (await users.findOne({ _id: username })) throw L.httpError(400, 'That username already exists');
    const email = L.cleanEmail(b.email, false);
    await L.checkEmailFree(users, email, '');
    // With an email the password is optional: the person can log in with an emailed link.
    if (!b.password && !email) throw L.httpError(400, 'Give either a starting password or an email address (for login links)');
    const pass = b.password ? L.checkNewPassword(b.password) : require('crypto').randomBytes(24).toString('base64url');
    const r = role(b.role || 'viewer');
    const doc = { _id: username, name: String(b.name || '').trim() || username, role: r, buyers: buyerList(b.buyers, r),
      pass: L.hashPassword(pass), created: new Date(), createdBy: me.username };
    if (email) doc.email = email;
    await users.insertOne(doc);
    return res.status(200).json({ ok: true });
  }

  const username = String(b.username || '').trim().toLowerCase();
  const target = await users.findOne({ _id: username });
  if (!target) throw L.httpError(404, 'User not found');

  if (b.action === 'update') {
    const set = {};
    if (b.name != null) set.name = String(b.name).trim() || username;
    if (b.role != null) set.role = role(b.role);
    const newRole = set.role || target.role;
    if (b.buyers != null) set.buyers = buyerList(b.buyers, newRole);
    else if (set.role && set.role !== 'owner' && target.role === 'owner') set.buyers = buyerList(b.buyers, newRole);   // an Owner turned Editor/Viewer needs buyers
    if (b.disabled != null) set.disabled = !!b.disabled;
    if (b.password) set.pass = L.hashPassword(L.checkNewPassword(b.password));
    let unset = null;
    if (b.email != null) { const email = L.cleanEmail(b.email, false); await L.checkEmailFree(users, email, username); if (email) set.email = email; else unset = { email: '' }; }
    if (username === me.username && (set.role && set.role !== 'owner' || set.disabled)) throw L.httpError(400, 'You cannot remove your own Owner access');
    await users.updateOne({ _id: username }, unset ? { $set: set, $unset: unset } : { $set: set });
    return res.status(200).json({ ok: true });
  }

  if (b.action === 'delete') {
    if (username === me.username) throw L.httpError(400, 'You cannot delete yourself');
    await users.deleteOne({ _id: username });
    return res.status(200).json({ ok: true });
  }

  throw L.httpError(400, 'Unknown action');
});
