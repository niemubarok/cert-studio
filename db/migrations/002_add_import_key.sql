-- Penanda idempotent untuk draft yang dimigrasikan dari SQLite/browser.
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS import_key TEXT UNIQUE;
