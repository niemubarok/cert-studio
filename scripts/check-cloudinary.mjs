// Cek kredensial Cloudinary sebelum unggah dari UI:
//   node scripts/check-cloudinary.mjs
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uploadAttachment } from '../lib/cloudinary.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
try {
  process.loadEnvFile(join(root, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const names = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'CLOUDINARY_UPLOAD_PRESET'];
for (const name of names) {
  const value = (process.env[name] || '').trim();
  console.log(`${name}: ${value ? `terisi (${value.length} karakter)` : 'kosong'}`);
}

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

try {
  const result = await uploadAttachment({ fileName: 'cek-cloudinary.png', file: png });
  console.log('\nOK — unggahan ditandatangani diterima Cloudinary:');
  console.log('URL:', result.url);
} catch (error) {
  console.error(`\nGAGAL (HTTP ${error.status || '?'}): ${error.message}`);
  process.exitCode = 1;
}
