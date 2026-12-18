-- Partner phones, pairing codes, and the time each pill was taken.
-- Run once: npx wrangler d1 execute pill-reminder --remote --file=migrations/0004_partners_history.sql
ALTER TABLE taken ADD COLUMN taken_time TEXT;

CREATE TABLE IF NOT EXISTS partners (
  id           TEXT PRIMARY KEY,
  pill_user_id TEXT NOT NULL,
  subscription TEXT,
  lang         TEXT NOT NULL DEFAULT 'da',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS partners_by_user ON partners (pill_user_id);

CREATE TABLE IF NOT EXISTS pair_codes (
  code       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
