import { getConnectionString, insertNeonDraft, parseTimestamp, readJsonBody, sendJson } from '../../lib/drafts.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    return;
  }

  if (!getConnectionString()) {
    sendJson(res, 500, { error: 'DATABASE_URL tidak ditemukan di Environment Variables Vercel.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const rows = Array.isArray(body.drafts) ? body.drafts : [];
    let imported = 0;
    for (const row of rows) {
      let data;
      try {
        data = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json;
      } catch {
        data = {};
      }
      if (!data || typeof data !== 'object') continue;
      const saved = await insertNeonDraft({
        recipientName: String(row.recipient_name || data.in_recipient_name || '').trim() || 'Tanpa nama',
        certificateNumber: String(row.certificate_number || data.in_cert_no || ''),
        data,
        importKey: String(row.import_key || `browser:${row.id}`),
        createdAt: parseTimestamp(row.created_at),
        updatedAt: parseTimestamp(row.updated_at)
      });
      if (saved.inserted) imported += 1;
    }
    sendJson(res, 200, { imported });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || 'Gagal mengimpor draft browser.' });
  }
}
