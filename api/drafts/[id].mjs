import { formatDraftRow, getPool, readJsonBody, sendJson } from '../../lib/drafts.mjs';

export default async function handler(req, res) {
  const rawId = req.query?.id;
  if (!/^\d+$/.test(String(rawId ?? ''))) {
    sendJson(res, 404, { error: 'Draft tidak ditemukan.' });
    return;
  }
  const draftId = Number(rawId);

  try {
    if (req.method === 'GET') {
      const pool = getPool();
      const result = await pool.query(
        'SELECT id, recipient_name, certificate_number, data_json, created_at, updated_at FROM drafts WHERE id = $1',
        [draftId]
      );
      if (!result.rows.length) {
        sendJson(res, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(res, 200, { draft: formatDraftRow(result.rows[0]) });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const data = body.data && typeof body.data === 'object' ? body.data : body;
      const recipientName = String(data.in_recipient_name || '').trim() || 'Tanpa nama';
      const certificateNumber = String(data.in_cert_no || '').trim();
      const pool = getPool();
      const result = await pool.query(
        `UPDATE drafts SET recipient_name = $1, certificate_number = $2, data_json = $3, updated_at = now()
         WHERE id = $4 RETURNING id, recipient_name, certificate_number, updated_at`,
        [recipientName, certificateNumber, JSON.stringify(data), draftId]
      );
      if (!result.rows.length) {
        sendJson(res, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(res, 200, { draft: formatDraftRow(result.rows[0]) });
      return;
    }

    if (req.method === 'DELETE') {
      const pool = getPool();
      const result = await pool.query('DELETE FROM drafts WHERE id = $1', [draftId]);
      if (!result.rowCount) {
        sendJson(res, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(res, 200, { deleted: true });
      return;
    }

    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || 'Kesalahan server penyimpanan draft.' });
  }
}
