// Pure scheduling logic: no database or network access, so it can be unit-tested.

// Minutes after the reminder time at which a notification is sent while the
// pill is not marked as taken: first at 0, then +30, +15, +10, then every
// 5 minutes until LAST_REMINDER_OFFSET (3 hours after the first reminder).
export const LAST_REMINDER_OFFSET = 180;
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
 * (from localNow). Each is { day, slot, kind } where kind is "first",
 * "repeat" or "missed". The caller still has to skip days already marked
 * as taken and slots already sent (reminder_log).
 */
export function dueNotifications(user, now) {
  const due = [];
  const reminderAt = parseTime(user.reminder_time);
  const yesterday = addDays(now.day, -1);

  // Evening reminders. Yesterday is included in case the reminder window
  // runs past midnight (for example a 23:00 reminder).
  for (const [day, minutesNow] of [
    [now.day, now.minutes],
    [yesterday, now.minutes + 1440],
  ]) {
    if (!isPillDay(user, day)) continue;
    const since = minutesNow - reminderAt;
    if (since < 0 || since > LAST_REMINDER_OFFSET + GRACE_MINUTES) continue;
    let slot = null;
    for (const o of REMINDER_OFFSETS) if (o <= since) slot = o;
    if (slot !== null && since - slot <= GRACE_MINUTES) {
      due.push({ day, slot, kind: slot === 0 ? "first" : "repeat" });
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
    due.push({ day: yesterday, slot: MISSED_SLOT, kind: "missed" });
  }

  return due;
}

export const MESSAGES = {
  first: {
    title: "Time for your pill 💊",
    body: "Take your pill, then open the app and tap “I've taken it”.",
  },
  repeat: {
    title: "Reminder: pill not marked yet",
    body: "Today's pill isn't marked as taken. Take it now and tap “I've taken it”.",
  },
  missed: {
    title: "Did you take yesterday's pill?",
    body: "Yesterday's pill was never marked as taken. Check your pack to be sure.",
  },
  test: {
    title: "Test notification ✅",
    body: "Notifications are working.",
  },
};
