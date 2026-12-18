// Pure scheduling logic: no database or network access, so it can be unit-tested.

// Minutes after the reminder time at which a notification is sent while the
// pill is not marked as taken: first at 0, then +30, +15, +10, then every
// 5 minutes until LAST_REMINDER_OFFSET (2 hours after the first reminder):
// 17 reminders in total.
export const LAST_REMINDER_OFFSET = 120;
export const REMINDER_OFFSETS = (() => {
  const offsets = [0, 30, 45, 55, 60];
  for (let m = 65; m <= LAST_REMINDER_OFFSET; m += 5) offsets.push(m);
  return offsets;
})();

// The cron runs every minute. If a run is late or skipped, a reminder is still
// sent when it is at most this many minutes overdue. Must stay below 5, the
// smallest gap between reminders.
export const GRACE_MINUTES = 4;

// Slot number used in reminder_log for the "did you take yesterday's pill?"
// notification the next morning.
export const MISSED_SLOT = -1;

// Slot for the "new pack today" notification, sent NEW_PACK_DELAY minutes
// after the morning check on the first day of each pack.
export const NEW_PACK_SLOT = -2;
export const NEW_PACK_DELAY = 60;

// Latest local time (minutes after midnight) a snooze can move reminders to.
export const LATEST_SNOOZE = 23 * 60 + 59;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidDay(s) {
  return typeof s === "string" && DAY_RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

export function isValidTime(s) {
  return typeof s === "string" && TIME_RE.test(s);
}

export function isValidTimeZone(tz) {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The local calendar day ("YYYY-MM-DD") and minutes since local midnight. */
export function localNow(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  const hour = Number(get("hour")) % 24;
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: hour * 60 + Number(get("minute")),
  };
}

export function addDays(day, n) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

export function parseTime(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * True when a pill should be taken on `day`. The cycle starts on start_date
 * with days_on pill days followed by days_off break days, and then repeats.
 */
export function isPillDay(user, day) {
  const diff = daysBetween(user.start_date, day);
  if (diff < 0) return false;
  const cycle = user.days_on + user.days_off;
  return diff % cycle < user.days_on;
}

/** The first pill day on or after `day`, or null if none within two cycles. */
export function nextPillDay(user, day) {
  const limit = 2 * (user.days_on + user.days_off) + 1;
  let d = daysBetween(user.start_date, day) < 0 ? user.start_date : day;
  for (let i = 0; i < limit; i++, d = addDays(d, 1)) {
    if (isPillDay(user, d)) return d;
  }
  return null;
}

/**
 * The notifications that may be due for `user` at local time `now`
 * (from localNow). Each is { day, slot, index, kind }: kind is "first",
 * "repeat", "missed" or "newpack", and index is the position in
 * REMINDER_OFFSETS (-1 otherwise), used to pick the message text.
 *
 * `snoozes` maps a day to the minutes after that day's midnight at which
 * its reminders (re)start, when the user snoozed; otherwise they start at
 * reminder_time.
 *
 * The caller still has to skip pill days already marked as taken and
 * slots already sent (reminder_log).
 */
export function dueNotifications(user, now, snoozes = {}) {
  const due = [];
  const yesterday = addDays(now.day, -1);

  // Evening reminders. Yesterday is included in case the reminder window
  // runs past midnight (for example a 23:00 reminder).
  for (const [day, minutesNow] of [
    [now.day, now.minutes],
    [yesterday, now.minutes + 1440],
  ]) {
    if (!isPillDay(user, day)) continue;
    const since = minutesNow - (snoozes[day] ?? parseTime(user.reminder_time));
    if (since < 0 || since > LAST_REMINDER_OFFSET + GRACE_MINUTES) continue;
    let index = -1;
    REMINDER_OFFSETS.forEach((o, i) => {
      if (o <= since) index = i;
    });
    const slot = REMINDER_OFFSETS[index];
    if (index >= 0 && since - slot <= GRACE_MINUTES) {
      due.push({ day, slot, index, kind: slot === 0 ? "first" : "repeat" });
    }
  }

  // Next-morning check for yesterday's pill. Skipped for days before the
  // user started using the app, so setting a past start date doesn't
  // trigger a "missed" message on the first morning.
  const morningAt = parseTime(user.morning_time);
  const sinceMorning = now.minutes - morningAt;
  if (
    sinceMorning >= 0 &&
    sinceMorning <= GRACE_MINUTES &&
    isPillDay(user, yesterday) &&
    yesterday >= user.created_day
  ) {
    due.push({ day: yesterday, slot: MISSED_SLOT, index: -1, kind: "missed" });
  }

  // "New pack today", an hour after the morning check on a pack's first day.
  const sinceNewPack = sinceMorning - NEW_PACK_DELAY;
  if (sinceNewPack >= 0 && sinceNewPack <= GRACE_MINUTES && isPackStart(user, now.day)) {
    due.push({ day: now.day, slot: NEW_PACK_SLOT, index: -1, kind: "newpack" });
  }

  return due;
}

/** True on the first pill day of every pack (the very first one included). */
export function isPackStart(user, day) {
  const diff = daysBetween(user.start_date, day);
  return diff >= 0 && diff % (user.days_on + user.days_off) === 0;
}

/**
 * When reminders should (re)start after snoozing for `minutes` at local
 * time `nowMinutes`: counted from now, or from the reminder time if that
 * hasn't come yet. Returns null if that would be past LATEST_SNOOZE.
 */
export function snoozeStart(user, nowMinutes, minutes) {
  const start = Math.max(nowMinutes, parseTime(user.reminder_time)) + minutes;
  return start <= LATEST_SNOOZE ? start : null;
}

/**
 * Pill days from `from` to `today` with the time the pill was taken.
 * takenTimes maps day -> "HH:MM". A past pill day without a time is
 * "missed"; today without a time is still open (missed: false).
 */
export function buildHistory(user, from, today, takenTimes) {
  const days = [];
  for (let d = from; d <= today; d = addDays(d, 1)) {
    if (!isPillDay(user, d)) continue;
    const time = takenTimes[d] || null;
    days.push({ day: d, time, missed: !time && d < today });
  }
  return days;
}

export function formatMinutes(m) {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
