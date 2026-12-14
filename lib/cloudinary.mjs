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

function readEnv(name) {
  const raw = (process.env[name] || '').trim();
  const quoted = raw.match(/^(['"])([\s\S]*)\1$/);
  return (quoted ? quoted[2] : raw).trim();
}

function readCloudinaryConfig() {
  let cloudName = readEnv('CLOUDINARY_CLOUD_NAME');
  let apiKey = readEnv('CLOUDINARY_API_KEY');
  let apiSecret = readEnv('CLOUDINARY_API_SECRET');

  const cloudUrl = readEnv('CLOUDINARY_URL');
  if (cloudUrl) {
    const match = cloudUrl.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (match) {
      apiKey = apiKey || match[1];
      apiSecret = apiSecret || match[2];
      cloudName = cloudName || match[3];
    }
  }

  const uploadPreset = readEnv('CLOUDINARY_UPLOAD_PRESET');
  const folder = readEnv('CLOUDINARY_FOLDER') || 'lampiran-sertifikat';

  if (!cloudName) {
    throw sendableError('Atur CLOUDINARY_CLOUD_NAME (atau CLOUDINARY_URL) di Environment Variables.', 500);
  }
  if (!(apiKey && apiSecret) && !uploadPreset) {
    throw sendableError('Atur CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET, atau CLOUDINARY_UPLOAD_PRESET untuk unggahan unsigned.', 500);
  }

  return { cloudName, apiKey, apiSecret, uploadPreset, folder };
}

async function postToCloudinary(endpoint, config, file, folderParam) {
  const form = new FormData();
  form.append('file', file);

  const params = { timestamp: Math.floor(Date.now() / 1000) };
  if (config.folder && folderParam) params[folderParam] = config.folder;

  if (config.apiKey && config.apiSecret) {
    const toSign = Object.keys(params)
      .sort()
      .map(key => `${key}=${params[key]}`)
      .join('&');

    form.append('api_key', config.apiKey);
    for (const [key, value] of Object.entries(params)) form.append(key, String(value));
    form.append('signature', createHash('sha1').update(`${toSign}${config.apiSecret}`).digest('hex'));
  } else {
    for (const [key, value] of Object.entries(params)) form.append(key, String(value));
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

  return {
    ok: response.ok && typeof data?.secure_url === 'string',
    status: response.status,
    data,
    detail: data?.error?.message || text.trim().slice(0, 500) || 'Cloudinary mengembalikan respons kosong.'
  };
}

export async function uploadAttachment(input) {
  const { file, fileName, mimeType } = parseAttachment(input);
  const config = readCloudinaryConfig();
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;

  // Akun baru (dynamic folder mode) memakai `asset_folder`; akun lama (fixed folder mode)
  // belum mendukungnya, jadi mundur ke `folder` kalau Cloudinary menolak parameternya.
  let result = await postToCloudinary(endpoint, config, file, 'asset_folder');
  if (!result.ok && result.status === 400 && /asset_folder/i.test(result.detail)) {
    result = await postToCloudinary(endpoint, config, file, 'folder');
  }

  if (!result.ok) {
    const hint = /invalid signature/i.test(result.detail)
      ? ' CLOUDINARY_API_SECRET tidak cocok dengan CLOUDINARY_API_KEY (salin ulang keduanya dari Dashboard Cloudinary, lalu redeploy).'
      : '';
    throw sendableError(`Cloudinary menolak unggahan (HTTP ${result.status}): ${result.detail}${hint}`, 502);
  }

  return {
    url: result.data.secure_url,
    publicId: result.data.public_id || null,
    fileName,
    mimeType
  };
}
