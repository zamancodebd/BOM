// Tech pack PDFs, stored in Vercel Blob.
//
// Works with both kinds of Blob store Vercel creates:
//  - newer stores: OIDC sign-in (BLOB_STORE_ID + VERCEL_OIDC_TOKEN, BLOB_WEBHOOK_PUBLIC_KEY) -> "presigned" uploads
//  - older stores: BLOB_READ_WRITE_TOKEN                                                      -> "client token" uploads
//
// POST /api/techpack { action: 'check' }        -> which mode is available (Owner/Editor); the page calls this first
// POST /api/techpack  (body from the upload tool) -> issues a short-lived, PDF-only upload permission (Owner/Editor)
// POST /api/techpack { action: 'delete', url }   -> deletes a stored PDF (Owner/Editor)
//
// The file goes straight from the browser to Vercel Blob, so large PDFs are fine (the 4.5 MB function limit does
// not apply). The list of tech packs (style, title, thumbnail, file URL) is saved with the rest of the data.
const L = require('./_lib');
const { handleUpload, handleUploadPresigned } = require('@vercel/blob/client');
const { del, issueSignedToken } = require('@vercel/blob');

const MAX_MB = Number(process.env.TECHPACK_MAX_MB || 100);
const PDF_PATH = /^techpacks\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+\.pdf$/i;

function mode() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'token';
  if (process.env.BLOB_STORE_ID) return 'presigned';
  return '';
}
function checkPath(pathname) {
  if (!PDF_PATH.test(pathname)) throw L.httpError(400, 'Only PDF files can be uploaded as tech packs');
}
const NOT_SET = 'File storage is not connected. In Vercel: Project → Storage → open the Blob store → Connect Project → choose this project with Production, Preview and Development → Connect. Then Deployments → ⋯ → Redeploy.';

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') throw L.httpError(405, 'Method not allowed');
  const b = L.body(req);

  if (b.action === 'check') {
    await L.requireUser(req, ['owner', 'editor']);
    const m = mode();
    if (!m) throw L.httpError(500, NOT_SET);
    if (m === 'presigned') {
      if (!process.env.BLOB_WEBHOOK_PUBLIC_KEY) throw L.httpError(500, 'BLOB_WEBHOOK_PUBLIC_KEY is missing in Vercel. Disconnect and connect the Blob store to the project again, then redeploy.');
      try {   // proves the OIDC sign-in and store id really work
        await issueSignedToken({ pathname: 'techpacks/_check/check.pdf', operations: ['put'], validUntil: Date.now() + 60e3 });
      } catch (e) {
        console.error('Blob check failed', e);
        throw L.httpError(500, 'File storage sign-in failed (' + (e.message || e) + '). In Vercel: Settings → Security → make sure "Secure backend access with OIDC federation" is enabled, then Redeploy.');
      }
    }
    return res.status(200).json({ ok: true, mode: m, maxMB: MAX_MB });
  }

  if (b.action === 'delete') {
    await L.requireUser(req, ['owner', 'editor']);
    const url = String(b.url || '');
    if (!/^https:\/\/[a-z0-9.-]+\.blob\.vercel-storage\.com\//i.test(url)) throw L.httpError(400, 'Not a tech pack file');
    await del(url);
    return res.status(200).json({ ok: true });
  }

  // Newer stores: presigned upload URL
  if (b.type === 'blob.generate-presigned-url' || (mode() === 'presigned' && b.type === 'blob.upload-completed')) {
    if (b.type === 'blob.generate-presigned-url') await L.requireUser(req, ['owner', 'editor']);
    const limits = { allowedContentTypes: ['application/pdf'], maximumSizeInBytes: MAX_MB * 1024 * 1024 };
    const result = await handleUploadPresigned({
      body: b,
      request: req,
      getSignedToken: async (pathname) => {
        checkPath(pathname);
        const token = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 3600e3, ...limits });
        return { token, urlOptions: { ...limits } };
      },
    });
    return res.status(200).json(result);
  }

  // Older stores: client token
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw L.httpError(500, NOT_SET);
  if (b.type === 'blob.generate-client-token') await L.requireUser(req, ['owner', 'editor']);
  const result = await handleUpload({
    body: b,
    request: req,
    onBeforeGenerateToken: async (pathname) => {
      checkPath(pathname);
      return { allowedContentTypes: ['application/pdf'], maximumSizeInBytes: MAX_MB * 1024 * 1024 };
    },
  });
  return res.status(200).json(result);
});
