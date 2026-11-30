// GET /api/data -> everything the dashboard shows (any logged-in user)
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'GET') throw L.httpError(405, 'Method not allowed');
  const me = await L.requireUser(req);
  const d = await L.db();
  const data = {};
  for (const k of L.KINDS) {
    const docs = await d.collection(k).find({}, { projection: { data: 1 } }).toArray();
    data[k] = {};
    docs.forEach(x => { data[k][x._id] = x.data; });
  }
  const blobs = await d.collection('blobs').find({ _id: { $in: L.BLOBS } }).toArray();
  blobs.forEach(b => { data[b._id] = b.data; });
  // Viewers do not see prices
  if (me.role === 'viewer') Object.values(data.orders).forEach(o => { delete o.fob; delete o.value; });
  return res.status(200).json({ user: me, data, serverTime: new Date().toISOString() });
});
