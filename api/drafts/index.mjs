import { formatDraftRow, getPool, insertNeonDraft, parseTimestamp, readJsonBody, sendJson } from '../../lib/drafts.mjs';

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const pool = getPool();
      const result = await pool.query(
        'SELECT id, recipient_name, certificate_number, updated_at FROM drafts ORDER BY updated_at DESC, id DESC'
      );
      sendJson(res, 200, { drafts: result.rows.map(formatDraftRow) });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const data = body.data && typeof body.data === 'object' ? body.data : body;
      const recipientName = String(data.in_recipient_name || '').trim() || 'Tanpa nama';
      const certificateNumber = String(data.in_cert_no || '').trim();
      const row = await insertNeonDraft({
        recipientName,
        certificateNumber,
        data,
        importKey: typeof body.import_key === 'string' && body.import_key ? body.import_key : null,
        createdAt: parseTimestamp(body.created_at),
        updatedAt: parseTimestamp(body.updated_at)
      });
      sendJson(res, 201, { draft: formatDraftRow(row) });
      return;
    }

    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || 'Kesalahan server penyimpanan draft.' });
  }
}
