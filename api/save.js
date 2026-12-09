// POST /api/save  (Owner or Editor) — saves into the buyer chosen with the "X-Buyer" header
// { upsert: { orders: {id: record}, subs: {...}, tests: {...} },
//   remove: { orders: [id], ... },
//   blobs:  { fabricBook: [...], settings: {...}, ... } }
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');
  const me = await L.requireUser(req, ['owner', 'editor']);
  const buyer = (await L.useBuyer(req, me)).id;
  const b = L.body(req);
  const d = await L.db();
  const now = new Date();
  const counts = {};

  for (const k of L.KINDS) {
    const ops = [];
    Object.entries((b.upsert || {})[k] || {}).forEach(([id, rec]) => {
      if (!id || typeof rec !== 'object' || rec === null) return;
      ops.push({ replaceOne: { filter: { _id: L.key(buyer, id) }, replacement: { buyer, rid: id, data: rec, updatedAt: now, updatedBy: me.username }, upsert: true } });
    });
    ((b.remove || {})[k] || []).forEach(id => { if (id) ops.push({ deleteOne: { filter: { _id: L.key(buyer, String(id)), buyer } } }); });
    if (ops.length) { await d.collection(k).bulkWrite(ops, { ordered: false }); counts[k] = ops.length; }
  }

  const blobOps = [];
  Object.entries(b.blobs || {}).forEach(([name, value]) => {
    if (!L.BLOBS.includes(name)) return;
    blobOps.push({ replaceOne: { filter: { _id: L.key(buyer, name) }, replacement: { buyer, name, data: value, updatedAt: now, updatedBy: me.username }, upsert: true } });
  });
  if (blobOps.length) { await d.collection('blobs').bulkWrite(blobOps, { ordered: false }); counts.blobs = blobOps.length; }

  if (Object.keys(counts).length) await d.collection('audit').insertOne({ t: now, user: me.username, buyer, counts });
  return res.status(200).json({ ok: true, counts, savedAt: now.toISOString() });
});
