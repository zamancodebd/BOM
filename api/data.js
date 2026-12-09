// GET /api/data -> everything the dashboard shows for one buyer (any logged-in user with access to that buyer)
// The buyer is chosen with the "X-Buyer" header; without it the user's first buyer is used.
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'GET') throw L.httpError(405, 'Method not allowed');
  const me = await L.requireUser(req);
  const buyer = await L.useBuyer(req, me);
  const d = await L.db();
  const data = {};
  for (const k of L.KINDS) {
    const docs = await d.collection(k).find({ buyer: buyer.id }, { projection: { rid: 1, data: 1 } }).toArray();
    data[k] = {};
    docs.forEach(x => { data[k][x.rid] = x.data; });
  }
  const blobs = await d.collection('blobs').find({ _id: { $in: L.BLOBS.map(b => L.key(buyer.id, b)) } }).toArray();
  blobs.forEach(b => { data[b.name] = b.data; });
  // Viewers do not see prices
  if (me.role === 'viewer') {
    Object.values(data.orders).forEach(o => { delete o.fob; delete o.value; });
    data.budgets = {}; data.budgetLines = {};                                   // costing sheets are not shown to viewers
    Object.values(data.accBook || {}).forEach(r => { delete r.price; delete r.total; });
    (data.yarnPI || []).forEach(r => { delete r.price; delete r.total; });
    (data.fabricDetails || []).forEach(r => { delete r.price; });
  }
  return res.status(200).json({ user: me, buyer, buyers: await L.buyersFor(me), data, serverTime: new Date().toISOString() });
});
