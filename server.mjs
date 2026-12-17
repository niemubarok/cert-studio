import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MAX_ATTACHMENT_BYTES, uploadAttachment } from './lib/cloudinary.mjs';

const workspaceRoot = fileURLToPath(new URL('.', import.meta.url));
try {
  process.loadEnvFile(join(workspaceRoot, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const port = Number(process.env.PORT || 4173);
const requestedMode = process.env.STORAGE_MODE;
const storageMode = requestedMode === 'local-sqlite' || requestedMode === 'browser'
  ? requestedMode
  : 'neon';
const sqlitePath = process.env.SQLITE_DB_PATH || join(workspaceRoot, 'drafts.sqlite');
let localDb = null;
let pgPool = null;

async function getPgPool() {
  if (pgPool) return pgPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    const error = new Error('DATABASE_URL tidak ditemukan. Jalankan `neon env pull` dulu.');
    error.status = 500;
    throw error;
  }
  pgPool = new pg.Pool({ connectionString });
  return pgPool;
}

function formatDraftRow(row) {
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

function parseTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function insertNeonDraft({ recipientName, certificateNumber, data, importKey = null, createdAt = null, updatedAt = null }) {
  const pool = await getPgPool();
  const result = await pool.query(
    `INSERT INTO drafts (recipient_name, certificate_number, data_json, created_at, updated_at, import_key)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), COALESCE($5::timestamptz, now()), $6)
     ON CONFLICT (import_key) DO UPDATE SET import_key = EXCLUDED.import_key
     RETURNING id, recipient_name, certificate_number, created_at, updated_at, (xmax = 0) AS inserted`,
    [recipientName, certificateNumber, JSON.stringify(data), createdAt, updatedAt, importKey]
  );
  return result.rows[0];
}

async function importLegacySqliteDrafts() {
  if (!existsSync(sqlitePath)) return 0;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const rows = db.prepare(
      'SELECT id, recipient_name, certificate_number, data_json, created_at, updated_at FROM drafts'
    ).all();
    let imported = 0;
    for (const row of rows) {
      let data;
      try {
        data = JSON.parse(row.data_json);
      } catch {
        data = {};
      }
      const saved = await insertNeonDraft({
        recipientName: String(row.recipient_name || '').trim() || 'Tanpa nama',
        certificateNumber: String(row.certificate_number || ''),
        data,
        importKey: `sqlite:${row.id}`,
        createdAt: parseTimestamp(row.created_at),
        updatedAt: parseTimestamp(row.updated_at)
      });
      if (saved.inserted) imported += 1;
    }
    return imported;
  } finally {
    db.close();
  }
}

async function getLocalSqliteDb() {
  if (localDb) return localDb;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(sqlitePath);
  db.exec(`CREATE TABLE IF NOT EXISTS drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_name TEXT NOT NULL,
    certificate_number TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  localDb = db;
  return localDb;
}
const maxRequestBytes = MAX_ATTACHMENT_BYTES;
const localOrigins = new Set([
  'http://127.0.0.1:5500',
  'http://localhost:5500',
  'http://127.0.0.1:4173',
  'http://localhost:4173'
]);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/bg.jpg', ['bg.jpg', 'image/jpeg']],
  ['/bg.webp', ['bg.webp', 'image/webp']],
  ['/bg-klasik.jpg', ['bg-klasik.jpg', 'image/jpeg']],
  ['/bg-klasik.webp', ['bg-klasik.webp', 'image/webp']],
  ['/ttd.png', ['ttd.png', 'image/png']]
]);

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxRequestBytes) {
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

async function createCloudinaryUpload(request, response) {
  try {
    const input = await readJson(request);
    const result = await uploadAttachment(input);
    sendJson(response, 200, { url: result.url, publicId: result.publicId });
  } catch (error) {
    sendJson(response, error.status || 502, { error: error.message || 'Gagal mengunggah lampiran ke Cloudinary.' });
  }
}

function applyLocalCors(request, response, methods) {
  const origin = request.headers.origin;
  if (origin && localOrigins.has(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
  }

  if (request.method === 'OPTIONS') {
    if (!localOrigins.has(origin)) {
      sendJson(response, 403, { error: 'Origin lokal tidak diizinkan.' });
      return true;
    }
    response.writeHead(204, {
      'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    response.end();
    return true;
  }
  return false;
}

async function handleDraftsApi(request, response, pathname) {
  const idMatch = pathname.match(/^\/api\/drafts\/(\d+)$/);
  const draftId = idMatch ? Number(idMatch[1]) : null;

  if (pathname === '/api/drafts' && request.method === 'GET') {
    if (storageMode === 'neon') {
      const pool = await getPgPool();
      const result = await pool.query(
        'SELECT id, recipient_name, certificate_number, updated_at FROM drafts ORDER BY updated_at DESC, id DESC'
      );
      sendJson(response, 200, { drafts: result.rows.map(formatDraftRow) });
      return;
    }
    if (storageMode === 'local-sqlite') {
      const db = await getLocalSqliteDb();
      const drafts = db.prepare(
        'SELECT id, recipient_name, certificate_number, updated_at FROM drafts ORDER BY updated_at DESC'
      ).all();
      sendJson(response, 200, { drafts });
      return;
    }
    sendJson(response, 404, { error: 'Penyimpanan SQLite lokal tidak aktif.' });
    return;
  }

  if (pathname === '/api/drafts' && request.method === 'POST') {
    const body = await readJson(request);
    const data = body.data && typeof body.data === 'object' ? body.data : body;
    const recipientName = String(data.in_recipient_name || '').trim() || 'Tanpa nama';
    const certificateNumber = String(data.in_cert_no || '').trim();
    if (storageMode === 'neon') {
      const row = await insertNeonDraft({
        recipientName,
        certificateNumber,
        data,
        importKey: typeof body.import_key === 'string' && body.import_key ? body.import_key : null,
        createdAt: parseTimestamp(body.created_at),
        updatedAt: parseTimestamp(body.updated_at)
      });
      sendJson(response, 201, { draft: formatDraftRow(row) });
      return;
    }
    if (storageMode === 'local-sqlite') {
      const db = await getLocalSqliteDb();
      const now = new Date().toISOString();
      const result = db.prepare(
        'INSERT INTO drafts (recipient_name, certificate_number, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run(recipientName, certificateNumber, JSON.stringify(data), now, now);
      sendJson(response, 201, {
        draft: {
          id: Number(result.lastInsertRowid),
          recipient_name: recipientName,
          certificate_number: certificateNumber,
          created_at: now,
          updated_at: now
        }
      });
      return;
    }
    sendJson(response, 404, { error: 'Penyimpanan SQLite lokal tidak aktif.' });
    return;
  }

  if (draftId !== null && request.method === 'GET') {
    if (storageMode === 'neon') {
      const pool = await getPgPool();
      const result = await pool.query(
        'SELECT id, recipient_name, certificate_number, data_json, created_at, updated_at FROM drafts WHERE id = $1',
        [draftId]
      );
      if (!result.rows.length) {
        sendJson(response, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, { draft: formatDraftRow(result.rows[0]) });
      return;
    }
    if (storageMode === 'local-sqlite') {
      const db = await getLocalSqliteDb();
      const draft = db.prepare(
        'SELECT id, recipient_name, certificate_number, data_json, created_at, updated_at FROM drafts WHERE id = ?'
      ).get(draftId);
      if (!draft) {
        sendJson(response, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, { draft });
      return;
    }
    sendJson(response, 404, { error: 'Penyimpanan SQLite lokal tidak aktif.' });
    return;
  }

  if (draftId !== null && request.method === 'PUT') {
    const body = await readJson(request);
    const data = body.data && typeof body.data === 'object' ? body.data : body;
    const recipientName = String(data.in_recipient_name || '').trim() || 'Tanpa nama';
    const certificateNumber = String(data.in_cert_no || '').trim();
    if (storageMode === 'neon') {
      const pool = await getPgPool();
      const result = await pool.query(
        `UPDATE drafts SET recipient_name = $1, certificate_number = $2, data_json = $3, updated_at = now()
         WHERE id = $4 RETURNING id, recipient_name, certificate_number, updated_at`,
        [recipientName, certificateNumber, JSON.stringify(data), draftId]
      );
      if (!result.rows.length) {
        sendJson(response, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, { draft: formatDraftRow(result.rows[0]) });
      return;
    }
    if (storageMode === 'local-sqlite') {
      const db = await getLocalSqliteDb();
      const now = new Date().toISOString();
      const result = db.prepare(
        'UPDATE drafts SET recipient_name = ?, certificate_number = ?, data_json = ?, updated_at = ? WHERE id = ?'
      ).run(recipientName, certificateNumber, JSON.stringify(data), now, draftId);
      if (result.changes === 0) {
        sendJson(response, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, {
        draft: {
          id: draftId,
          recipient_name: recipientName,
          certificate_number: certificateNumber,
          updated_at: now
        }
      });
      return;
    }
    sendJson(response, 404, { error: 'Penyimpanan SQLite lokal tidak aktif.' });
    return;
  }

  if (draftId !== null && request.method === 'DELETE') {
    if (storageMode === 'neon') {
      const pool = await getPgPool();
      const result = await pool.query('DELETE FROM drafts WHERE id = $1', [draftId]);
      if (!result.rowCount) {
        sendJson(response, 404, { error: 'Draft tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, { deleted: true });
      return;
    }
    if (storageMode === 'local-sqlite') {
      const db = await getLocalSqliteDb();
      db.prepare('DELETE FROM drafts WHERE id = ?').run(draftId);
      sendJson(response, 200, { deleted: true });
      return;
    }
    sendJson(response, 404, { error: 'Penyimpanan SQLite lokal tidak aktif.' });
    return;
  }

  sendJson(response, 405, { error: 'Metode tidak diizinkan.' });
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  if (requestUrl.pathname === '/api/drafts/import' && request.method === 'POST') {
    if (applyLocalCors(request, response, 'POST, OPTIONS')) return;
    if (storageMode !== 'neon') {
      sendJson(response, 404, { error: 'Import hanya tersedia saat STORAGE_MODE=neon.' });
      return;
    }
    try {
      const body = await readJson(request);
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
      sendJson(response, 200, { imported });
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message || 'Gagal mengimpor draft browser.' });
    }
    return;
  }

  if (requestUrl.pathname === '/api/config') {
    if (applyLocalCors(request, response, 'GET, OPTIONS')) return;
    if (request.method === 'GET') {
      sendJson(response, 200, { storageMode });
      return;
    }
  }

  if (requestUrl.pathname === '/api/drafts' || requestUrl.pathname.startsWith('/api/drafts/')) {
    if (applyLocalCors(request, response, 'GET, POST, PUT, DELETE, OPTIONS')) return;
    try {
      await handleDraftsApi(request, response, requestUrl.pathname);
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message || 'Kesalahan server penyimpanan draft.' });
    }
    return;
  }

  if (requestUrl.pathname === '/api/cloudinary/upload') {
    if (applyLocalCors(request, response, 'POST, OPTIONS')) return;

    if (request.method === 'POST') {
      await createCloudinaryUpload(request, response);
      return;
    }
  }

  if (request.method !== 'GET' || !staticFiles.has(requestUrl.pathname)) {
    sendJson(response, 404, { error: 'Halaman atau file tidak ditemukan.' });
    return;
  }

  const [fileName, contentType] = staticFiles.get(requestUrl.pathname);
  const filePath = join(workspaceRoot, fileName);
  if (!existsSync(filePath)) {
    sendJson(response, 404, { error: 'Halaman atau file tidak ditemukan.' });
    return;
  }
  response.writeHead(200, { 'Content-Type': contentType });
  createReadStream(filePath).pipe(response);
});

server.listen(port, '127.0.0.1', async () => {
  console.log(`Editor sertifikat berjalan di http://localhost:${port}`);
  if (storageMode === 'neon') {
    try {
      const imported = await importLegacySqliteDrafts();
      if (imported > 0) console.log(`Import draft dari SQLite lama: ${imported} baris ke Neon.`);
    } catch (error) {
      console.error('Gagal mengimpor draft SQLite lama ke Neon:', error.message);
    }
  }
});
