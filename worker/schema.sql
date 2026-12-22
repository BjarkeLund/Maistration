-- One row per phone that uses the app. The id is a random UUID made by the app.
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  subscription  TEXT,             -- Web Push subscription (JSON), NULL until notifications are enabled
  start_date    TEXT NOT NULL,    -- first pill day of a cycle, YYYY-MM-DD
  days_on       INTEGER NOT NULL, -- pill days per cycle
  days_off      INTEGER NOT NULL, -- break days per cycle (0 = no break)
  reminder_time TEXT NOT NULL,    -- HH:MM local time of the first daily reminder
  morning_time  TEXT NOT NULL,    -- HH:MM local time of the "yesterday's pill?" check
  timezone      TEXT NOT NULL,    -- IANA name, e.g. Europe/Copenhagen
  created_day   TEXT NOT NULL,    -- local day the user first saved settings
  updated_at    TEXT NOT NULL,
  lang          TEXT NOT NULL DEFAULT 'da',     -- 'da' or 'en': app and notification language
  show_ovulation INTEGER NOT NULL DEFAULT 0,    -- 1 = show estimated ovulation on the wheel
  spicy         INTEGER NOT NULL DEFAULT 1,     -- 1 = frantic reminder texts, 0 = plain "Husk din pille;D"
  period_offset INTEGER NOT NULL DEFAULT 3,     -- menstruation starts this many days into the pill-free days
  period_days   INTEGER NOT NULL DEFAULT 3      -- and lasts this many days
);

-- Snoozed reminders: on `day`, reminders restart from start_at instead of reminder_time.
CREATE TABLE IF NOT EXISTS snooze (
  user_id  TEXT NOT NULL,
  day      TEXT NOT NULL,
  start_at INTEGER NOT NULL, -- minutes after the day's local midnight
  PRIMARY KEY (user_id, day)
);

-- Days the pill was marked as taken.
CREATE TABLE IF NOT EXISTS taken (
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  taken_at   TEXT NOT NULL,  -- when it was marked (UTC)
  taken_time TEXT,           -- local HH:MM the pill was taken (chosen in the app)
  PRIMARY KEY (user_id, day)
);

-- Partner phones: told when a pill is missed. Paired with a pill taker by code.
CREATE TABLE IF NOT EXISTS partners (
  id           TEXT PRIMARY KEY,
  pill_user_id TEXT NOT NULL,
  subscription TEXT,
  lang         TEXT NOT NULL DEFAULT 'da',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS partners_by_user ON partners (pill_user_id);

-- Short-lived single-use pairing codes made by the pill taker's app.
CREATE TABLE IF NOT EXISTS pair_codes (
  code       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Notifications already sent, so each one goes out once.
-- slot = minutes after the reminder time, -1 for the next-morning check,
-- -2 for "new pack today", -3 / -4 for the partner's "not taken" / "missed yesterday".
CREATE TABLE IF NOT EXISTS reminder_log (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,
  slot    INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_id, day, slot)
);
