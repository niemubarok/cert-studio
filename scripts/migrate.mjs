import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
try {
  process.loadEnvFile(join(workspaceRoot, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL_UNPOOLED atau DATABASE_URL tidak ditemukan. Jalankan `neon env pull` dulu.');
  process.exit(1);
}

const migrationsDir = join(workspaceRoot, 'db', 'migrations');
const files = (await readdir(migrationsDir)).filter(file => file.endsWith('.sql')).sort();
const client = new pg.Client({ connectionString });

await client.connect();
try {
  for (const file of files) {
    const sql = await readFile(join(migrationsDir, file), 'utf8');
    await client.query(sql);
    console.log(`Migrasi ${file} berhasil diterapkan.`);
  }
} finally {
  await client.end();
}
