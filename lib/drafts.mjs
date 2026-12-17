import pg from 'pg';

export const MAX_JSON_BYTES = 12 * 1024 * 1024;

let cachedPool = null;

export function getConnectionString() {
  return (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '').trim();
}

export function getPool() {
  if (cachedPool) return cachedPool;
  const connectionString = getConnectionString();
  if (!connectionString) {
    const error = new Error('DATABASE_URL tidak ditemukan di Environment Variables Vercel.');
    error.status = 500;
    throw error;
  }
  cachedPool = new pg.Pool({ connectionString, max: 1, allowExitOnIdle: true });
  return cachedPool;
}

export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      const error = new Error('Permintaan JSON tidak valid.');
      error.status = 400;
      throw error;
    }
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) {
      const error = new Error('Lampiran terlalu besar untuk diunggah.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Permintaan JSON tidak valid.');
    error.status = 400;
    throw error;
  }
}

export function formatDraftRow(row) {
  const draft = {
    id: Number(row.id),
    recipient_name: row.recipient_name,
    certificate_number: row.certificate_number
  };
  if ('data_json' in row) {
    draft.data_json = typeof row.data_json === 'string' ? row.data_json : JSON.stringify(row.data_json);
  }
  if (row.created_at) draft.created_at = new Date(row.created_at).toISOString();
  if (row.updated_at) draft.updated_at = new Date(row.updated_at).toISOString();
  return draft;
}

export function parseTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function insertNeonDraft({ recipientName, certificateNumber, data, importKey = null, createdAt = null, updatedAt = null }) {
  const pool = getPool();
  const result = await pool.query(
    `INSERT INTO drafts (recipient_name, certificate_number, data_json, created_at, updated_at, import_key)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), COALESCE($5::timestamptz, now()), $6)
     ON CONFLICT (import_key) DO UPDATE SET import_key = EXCLUDED.import_key
     RETURNING id, recipient_name, certificate_number, created_at, updated_at, (xmax = 0) AS inserted`,
    [recipientName, certificateNumber, JSON.stringify(data), createdAt, updatedAt, importKey]
  );
  return result.rows[0];
}
