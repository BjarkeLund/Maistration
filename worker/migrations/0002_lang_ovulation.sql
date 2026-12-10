-- For databases created before language and ovulation settings existed.
-- Run once: npx wrangler d1 execute pill-reminder --remote --file=migrations/0002_lang_ovulation.sql
ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'da';
ALTER TABLE users ADD COLUMN show_ovulation INTEGER NOT NULL DEFAULT 0;
