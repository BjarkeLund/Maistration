-- Spicy notification texts on/off, and snoozed reminders.
-- Run once: npx wrangler d1 execute pill-reminder --remote --file=migrations/0003_spicy_snooze.sql
ALTER TABLE users ADD COLUMN spicy INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS snooze (
  user_id  TEXT NOT NULL,
  day      TEXT NOT NULL,
  start_at INTEGER NOT NULL, -- minutes after the day's local midnight when reminders restart
  PRIMARY KEY (user_id, day)
);
