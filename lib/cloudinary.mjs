import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';

export const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function sendableError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function parseAttachment(input) {
  const match = typeof input?.file === 'string' ? input.file.match(DATA_URL_RE) : null;
  const fileName = typeof input?.fileName === 'string'
    ? basename(input.fileName).replace(/[^a-zA-Z0-9._-]/g, '-')
    : '';

  if (!match || !fileName || !ALLOWED_EXTENSIONS.has(extname(fileName).toLowerCase())) {
    throw sendableError('Unggah lampiran gambar yang valid (PNG, JPG, atau WEBP).', 400);
  }

  const size = Math.floor((match[2].length * 3) / 4);
  if (size > MAX_ATTACHMENT_BYTES) {
    throw sendableError('Lampiran terlalu besar untuk diunggah.', 413);
  }

  return { file: input.file, fileName, mimeType: match[1] };
}

function readCloudinaryConfig() {
  let cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  let apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  let apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  const cloudUrl = (process.env.CLOUDINARY_URL || '').trim();
  if (cloudUrl) {
    const match = cloudUrl.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (match) {
      apiKey = apiKey || match[1];
      apiSecret = apiSecret || match[2];
      cloudName = cloudName || match[3];
    }
  }

  const uploadPreset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();
  const folder = (process.env.CLOUDINARY_FOLDER || 'lampiran-sertifikat').trim();

  if (!cloudName) {
    throw sendableError('Atur CLOUDINARY_CLOUD_NAME (atau CLOUDINARY_URL) di Environment Variables.', 500);
  }
  if (!(apiKey && apiSecret) && !uploadPreset) {
    throw sendableError('Atur CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET, atau CLOUDINARY_UPLOAD_PRESET untuk unggahan unsigned.', 500);
  }

  return { cloudName, apiKey, apiSecret, uploadPreset, folder };
}

export async function uploadAttachment(input) {
  const { file, fileName, mimeType } = parseAttachment(input);
  const config = readCloudinaryConfig();
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;

  const form = new FormData();
  form.append('file', file);
  form.append('folder', config.folder);

  if (config.apiKey && config.apiSecret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signedParams = { folder: config.folder, timestamp };
    const toSign = Object.keys(signedParams)
      .sort()
      .map(key => `${key}=${signedParams[key]}`)
      .join('&');

    form.append('api_key', config.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('signature', createHash('sha1').update(`${toSign}${config.apiSecret}`).digest('hex'));
  } else {
    form.append('upload_preset', config.uploadPreset);
  }

  const response = await fetch(endpoint, { method: 'POST', body: form });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (!response.ok || typeof data?.secure_url !== 'string') {
    const detail = data?.error?.message || text.trim().slice(0, 500) || 'Cloudinary mengembalikan respons kosong.';
    throw sendableError(`Cloudinary menolak unggahan (HTTP ${response.status}): ${detail}`, 502);
  }

  return { url: data.secure_url, publicId: data.public_id || null, fileName, mimeType };
}
