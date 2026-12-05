// Tech pack PDFs, stored in Vercel Blob (needs a Blob store connected to the project: BLOB_READ_WRITE_TOKEN).
//
// POST /api/techpack  (body from @vercel/blob/client upload())  -> issues a short-lived upload token (Owner/Editor)
// POST /api/techpack  { action: 'delete', url }                 -> deletes a stored PDF (Owner/Editor)
//
// The file goes straight from the browser to Vercel Blob, so large PDFs are fine (the 4.5 MB function limit does
// not apply). The list of tech packs (style, title, thumbnail, file URL) is saved with the rest of the data.
const L = require('./_lib');
const { handleUpload } = require('@vercel/blob/client');
const { del } = require('@vercel/blob');

const MAX_MB = Number(process.env.TECHPACK_MAX_MB || 100);

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');
  const b = L.body(req);

  // Quick check the page runs before uploading, so the person sees the real reason if something is missing
  if (b.action === 'check') {
    await L.requireUser(req, ['owner', 'editor']);
    const t = process.env.BLOB_READ_WRITE_TOKEN || '';
    if (!t) throw L.httpError(500, 'File storage is not connected. In Vercel: Project → Storage → Create → Blob (or open the existing Blob store) → Connect to project → tick Production, Preview and Development → Connect. Then Deployments → ⋯ → Redeploy.');
    if (!/^vercel_blob_rw_/.test(t)) throw L.httpError(500, 'BLOB_READ_WRITE_TOKEN in Vercel does not look right (it should start with vercel_blob_rw_). Remove it and connect the Blob store to the project again, then redeploy.');
    return res.status(200).json({ ok: true, maxMB: MAX_MB });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) throw L.httpError(500, 'File storage is not set up yet. In Vercel: Project → Storage → Create → Blob → connect it to this project, then redeploy.');

  if (b.action === 'delete') {
    await L.requireUser(req, ['owner', 'editor']);
    const url = String(b.url || '');
    if (!/^https:\/\/[a-z0-9.-]+\.blob\.vercel-storage\.com\//i.test(url)) throw L.httpError(400, 'Not a tech pack file');
    await del(url);
    return res.status(200).json({ ok: true });
  }

  // Token request from the browser: only logged-in Owners/Editors may upload, and only PDFs under techpacks/
  if (b.type === 'blob.generate-client-token') await L.requireUser(req, ['owner', 'editor']);

  const result = await handleUpload({
    body: b,
    request: req,
    onBeforeGenerateToken: async (pathname) => {
      if (!/^techpacks\/[^]+\.pdf$/i.test(pathname)) throw L.httpError(400, 'Only PDF files can be uploaded as tech packs');
      return { allowedContentTypes: ['application/pdf'], maximumSizeInBytes: MAX_MB * 1024 * 1024, addRandomSuffix: true };
    },
  });
  return res.status(200).json(result);
});
