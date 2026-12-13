import { MAX_ATTACHMENT_BYTES, uploadAttachment } from '../../lib/cloudinary.mjs';

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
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
    if (size > MAX_ATTACHMENT_BYTES) {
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

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    return;
  }

  try {
    const input = await readJsonBody(req);
    const result = await uploadAttachment(input);
    sendJson(res, 200, { url: result.url, publicId: result.publicId });
  } catch (error) {
    sendJson(res, error.status || 502, { error: error.message || 'Gagal mengunggah lampiran ke Cloudinary.' });
  }
}
