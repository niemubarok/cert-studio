import { getConnectionString } from '../lib/drafts.mjs';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Metode tidak diizinkan.' }));
    return;
  }

  const requested = (process.env.STORAGE_MODE || '').trim();
  let storageMode;
  if (requested === 'local-sqlite' || requested === 'browser') {
    storageMode = requested;
  } else {
    storageMode = getConnectionString() ? 'neon' : 'browser';
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ storageMode }));
}
