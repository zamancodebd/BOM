// Buyers (each buyer has its own separate orders, fabric, tech packs, bookings and settings)
// GET  /api/buyers                              -> buyers I can see (Owner: all)
// POST /api/buyers {action:'create', name}      -> add a buyer (Owner)
// POST /api/buyers {action:'rename', id, name}  -> rename a buyer (Owner)
// POST /api/buyers {action:'delete', id}        -> delete a buyer that has no data left (Owner)
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const me = await L.requireUser(req);
  if (req.method === 'GET') return res.status(200).json({ buyers: await L.buyersFor(me) });
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');
  if (me.role !== 'owner') throw L.httpError(403, 'Only an Owner can change buyers');
  await L.ensureBuyers();
  const b = L.body(req);
  const d = await L.db();
  const buyers = d.collection('buyers');
  const cleanName = n => { const s = String(n || '').trim().replace(/\s+/g, ' ').slice(0, 60); if (!s) throw L.httpError(400, 'Enter the buyer name'); return s; };

  if (b.action === 'create') {
    const name = cleanName(b.name);
    const id = L.cleanBuyerId(b.id || name);
    if (await buyers.findOne({ _id: id })) throw L.httpError(400, 'That buyer already exists');
    await buyers.insertOne({ _id: id, name, created: new Date(), createdBy: me.username });
    return res.status(200).json({ ok: true, buyer: { id, name } });
  }

  const id = String(b.id || '').trim().toLowerCase();
  if (!(await buyers.findOne({ _id: id }))) throw L.httpError(404, 'Buyer not found');

  if (b.action === 'rename') {
    await buyers.updateOne({ _id: id }, { $set: { name: cleanName(b.name) } });
    return res.status(200).json({ ok: true });
  }

  if (b.action === 'delete') {
    if ((await buyers.countDocuments()) <= 1) throw L.httpError(400, 'Keep at least one buyer');
    let n = 0;
    for (const k of L.KINDS) n += await d.collection(k).countDocuments({ buyer: id });
    if (n) throw L.httpError(400, `This buyer still has ${n} records. Open the buyer, download a backup, then use Settings → Delete all data first.`);
    await d.collection('blobs').deleteMany({ buyer: id });
    await d.collection('users').updateMany({ buyers: id }, { $pull: { buyers: id } });
    await buyers.deleteOne({ _id: id });
    return res.status(200).json({ ok: true });
  }

  throw L.httpError(400, 'Unknown action');
});
