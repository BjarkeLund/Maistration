-- Menstruation window inside the pill-free days: starts period_offset days after
-- the last pill day and lasts period_days days.
-- Run once: npx wrangler d1 execute pill-reminder --remote --file=migrations/0005_period_window.sql
ALTER TABLE users ADD COLUMN period_offset INTEGER NOT NULL DEFAULT 3;
ALTER TABLE users ADD COLUMN period_days INTEGER NOT NULL DEFAULT 3;
