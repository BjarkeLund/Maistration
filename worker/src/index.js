import { LANGS, PARTNER_TEST, TEST, messageFor } from "./messages.js";
import { sendPush } from "./push.js";
import {
  REMINDER_OFFSETS,
  addDays,
  buildHistory,
  daysBetween,
  dueNotifications,
  formatMinutes,
  isPillDay,
  isValidDay,
  isValidTime,
  isValidTimeZone,
  localNow,
  nextPillDay,
  snoozeStart,
} from "./schedule.js";

// The pill taker's phone ("user") and a paired partner's phone ("partner").
const USER_PATH = /^\/api\/users\/([0-9a-f-]{36})(\/[a-z-]+)?$/;
const PARTNER_PATH = /^\/api\/partners\/([0-9a-f-]{36})(\/[a-z-]+)?$/;

// reminder_log slots that make sure a partner is told at most once per day.
const PARTNER_LAST_SLOT = -3;
const PARTNER_MISSED_SLOT = -4;

const PAIR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
const PAIR_CODE_HOURS = 24;
const HISTORY_MAX_DAYS = 120;

export default {
  async fetch(request, env) {
    const corsHeaders = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    let res;
    try {
      res = await route(request, env);
    } catch (err) {
      console.error(err);
      res = json({ error: "Server error" }, 500);
    }
    for (const [k, v] of Object.entries(corsHeaders)) res.headers.set(k, v);
    return res;
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env, new Date(event.scheduledTime)));
  },
};

// ---------------------------------------------------------------- HTTP API

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/api/vapid-public-key" && method === "GET") {
    return json({ key: env.VAPID_PUBLIC_KEY });
  }

  const pm = pathname.match(PARTNER_PATH);
  if (pm) return routePartner(request, env, url, pm[1], pm[2] || "");

  const m = pathname.match(USER_PATH);
  if (!m) return json({ error: "Not found" }, 404);
  const id = m[1];
  const action = m[2] || "";

  if (action === "" && method === "PUT") return saveSettings(env, id, await readJson(request));
  if (action === "" && method === "DELETE") return deleteUser(env, id);

  const user = await getUser(env, id);
  if (!user) return json({ error: "Unknown user", code: "unknown" }, 404);

  if (action === "" && method === "GET") return json(await status(env, user));
  if (action === "/subscription" && method === "PUT") return saveSubscription(env, "users", user.id, await readJson(request));
  if (action === "/taken" && method === "POST") return markTaken(env, user, await readJson(request), true);
  if (action === "/taken" && method === "DELETE") return markTaken(env, user, { day: url.searchParams.get("day") }, false);
  if (action === "/test" && method === "POST") return sendTest(env, "users", user, TEST);
  if (action === "/snooze" && method === "POST") return snooze(env, user, await readJson(request));
  if (action === "/history" && method === "GET") return json(await history(env, user, url.searchParams.get("days")));
  if (action === "/pair-code" && method === "POST") return createPairCode(env, user);
  if (action === "/partners" && method === "DELETE") return removePartners(env, user);

  return json({ error: "Not found" }, 404);
}

async function routePartner(request, env, url, id, action) {
  const method = request.method;
  if (action === "/pair" && method === "POST") return pairPartner(env, id, await readJson(request));

  const partner = await getPartner(env, id);
  if (!partner) return json({ error: "Unknown partner", code: "unknown" }, 404);

  if (action === "" && method === "GET") return json(await partnerStatus(env, partner));
  if (action === "" && method === "DELETE") {
    await env.DB.prepare("DELETE FROM partners WHERE id = ?1").bind(id).run();
    return json({ ok: true });
  }
  if (action === "/subscription" && method === "PUT") return saveSubscription(env, "partners", id, await readJson(request));
  if (action === "/prefs" && method === "PUT") {
    const body = await readJson(request);
    const lang = LANGS.includes(body?.lang) ? body.lang : "da";
    await env.DB.prepare("UPDATE partners SET lang = ?1 WHERE id = ?2").bind(lang, id).run();
    return json(await partnerStatus(env, { ...partner, lang }));
  }
  if (action === "/test" && method === "POST") return sendTest(env, "partners", partner, PARTNER_TEST);
  if (action === "/history" && method === "GET") {
    const user = await getUser(env, partner.pill_user_id);
    if (!user) return json({ error: "Not paired", code: "unpaired" }, 404);
    return json(await history(env, user, url.searchParams.get("days")));
  }
  return json({ error: "Not found" }, 404);
}

// ---------------------------------------------------------------- Pill taker

async function saveSettings(env, id, body) {
  const { startDate, stopDate, breakDays, reminderTime, morningTime, timezone } = body || {};
  const lang = LANGS.includes(body?.lang) ? body.lang : "da";
  const showOvulation = body?.showOvulation === true ? 1 : 0;
  const spicy = body?.spicy === false ? 0 : 1;
  if (!isValidDay(startDate) || !isValidDay(stopDate)) return json({ error: "Invalid start or stop date" }, 400);
  const daysOn = daysBetween(startDate, stopDate) + 1;
  if (daysOn < 1 || daysOn > 366) return json({ error: "Stop date must be on or after the start date" }, 400);
  if (!Number.isInteger(breakDays) || breakDays < 0 || breakDays > 60) return json({ error: "Break must be 0–60 days" }, 400);
  if (!isValidTime(reminderTime) || !isValidTime(morningTime)) return json({ error: "Invalid time" }, 400);
  if (!isValidTimeZone(timezone)) return json({ error: "Invalid time zone" }, 400);

  // A new phone needs the access code; an existing one can change its schedule freely.
  const existing = await getUser(env, id);
  if (!existing && !accessCodeOk(env, body?.accessCode)) return json({ error: "Wrong access code", code: "access" }, 403);

  // Menstruation window: left out (older app) means keep what's saved, or 3 + 3.
  const periodOffset = body?.periodOffset ?? existing?.period_offset ?? 3;
  const periodDays = body?.periodDays ?? existing?.period_days ?? 3;
  if (!Number.isInteger(periodOffset) || periodOffset < 0 || periodOffset > 60) {
    return json({ error: "Menstruation start must be 0–60 days" }, 400);
  }
  if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 14) {
    return json({ error: "Menstruation must last 1–14 days" }, 400);
  }

  const today = localNow(new Date(), timezone).day;
  await env.DB.prepare(
    `INSERT INTO users (id, start_date, days_on, days_off, reminder_time, morning_time, timezone, created_day, updated_at, lang, show_ovulation, spicy, period_offset, period_days)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT(id) DO UPDATE SET
       start_date = excluded.start_date, days_on = excluded.days_on, days_off = excluded.days_off,
       reminder_time = excluded.reminder_time, morning_time = excluded.morning_time,
       timezone = excluded.timezone, updated_at = excluded.updated_at,
       lang = excluded.lang, show_ovulation = excluded.show_ovulation, spicy = excluded.spicy,
       period_offset = excluded.period_offset, period_days = excluded.period_days`,
  )
    .bind(id, startDate, daysOn, breakDays, reminderTime, morningTime, timezone, today, new Date().toISOString(), lang, showOvulation, spicy, periodOffset, periodDays)
    .run();
  return json(await status(env, await getUser(env, id)));
}

async function markTaken(env, user, body, taken) {
  const now = localNow(new Date(), user.timezone);
  const day = body?.day;
  // Only today and yesterday can be changed.
  if (day !== now.day && day !== addDays(now.day, -1)) return json({ error: "Only today or yesterday can be changed" }, 400);
  if (taken) {
    // The time the pill was taken: chosen in the app, or now.
    const time = isValidTime(body?.time) ? body.time : formatMinutes(now.minutes);
    await env.DB.prepare(
      `INSERT INTO taken (user_id, day, taken_at, taken_time) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(user_id, day) DO UPDATE SET taken_time = excluded.taken_time`,
    )
      .bind(user.id, day, new Date().toISOString(), time)
      .run();
  } else {
    await env.DB.prepare("DELETE FROM taken WHERE user_id = ?1 AND day = ?2").bind(user.id, day).run();
  }
  return json(await status(env, user));
}

// Pause today's reminders for `minutes`; they then start over from the
// first one. Before the reminder time, the first reminder is delayed instead.
async function snooze(env, user, body) {
  const minutes = body?.minutes;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) return json({ error: "Invalid snooze length" }, 400);
  const now = localNow(new Date(), user.timezone);
  if (!isPillDay(user, now.day)) return json({ error: "No pill today" }, 400);
  const start = snoozeStart(user, now.minutes, minutes);
  if (start === null) return json({ error: "Too late to snooze that long today" }, 400);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO snooze (user_id, day, start_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id, day) DO UPDATE SET start_at = excluded.start_at",
    ).bind(user.id, now.day, start),
    // Forget the reminders already sent today so they start over.
    env.DB.prepare("DELETE FROM reminder_log WHERE user_id = ?1 AND day = ?2 AND slot >= 0").bind(user.id, now.day),
  ]);
  return json(await status(env, user));
}

async function createPairCode(env, user) {
  const expiresAt = new Date(Date.now() + PAIR_CODE_HOURS * 3600 * 1000).toISOString();
  await env.DB.prepare("DELETE FROM pair_codes WHERE user_id = ?1 OR expires_at < ?2")
    .bind(user.id, new Date().toISOString())
    .run();
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => PAIR_CODE_ALPHABET[b % PAIR_CODE_ALPHABET.length]).join("");
    const res = await env.DB.prepare("INSERT OR IGNORE INTO pair_codes (code, user_id, expires_at) VALUES (?1, ?2, ?3)")
      .bind(code, user.id, expiresAt)
      .run();
    if (res.meta.changes === 1) return json({ code, expiresAt });
  }
  return json({ error: "Could not create a code" }, 500);
}

async function removePartners(env, user) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM partners WHERE pill_user_id = ?1").bind(user.id),
    env.DB.prepare("DELETE FROM pair_codes WHERE user_id = ?1").bind(user.id),
  ]);
  return json(await status(env, user));
}

async function deleteUser(env, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pair_codes WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM partners WHERE pill_user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM snooze WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM reminder_log WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM taken WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(id),
  ]);
  return json({ ok: true });
}

/** "HH:MM" the pill was taken, from taken_time or (older rows) taken_at. */
function takenTimeOf(row, timeZone) {
  return row.taken_time || formatMinutes(localNow(new Date(row.taken_at), timeZone).minutes);
}

async function status(env, user) {
  const now = localNow(new Date(), user.timezone);
  const yesterday = addDays(now.day, -1);
  const { results } = await env.DB.prepare(
    "SELECT day, taken_at, taken_time FROM taken WHERE user_id = ?1 AND day IN (?2, ?3)",
  )
    .bind(user.id, now.day, yesterday)
    .all();
  const takenTime = Object.fromEntries(results.map((r) => [r.day, takenTimeOf(r, user.timezone)]));
  const snoozed = await env.DB.prepare("SELECT start_at FROM snooze WHERE user_id = ?1 AND day = ?2")
    .bind(user.id, now.day)
    .first();
  const partners = await env.DB.prepare("SELECT COUNT(*) AS n FROM partners WHERE pill_user_id = ?1")
    .bind(user.id)
    .first();
  const dayInfo = (day) => ({
    day,
    isPillDay: isPillDay(user, day),
    takenTime: takenTime[day] || null,
    // Yesterday only counts if the app was in use then.
    tracked: day >= user.created_day,
  });
  return {
    settings: {
      startDate: user.start_date,
      stopDate: addDays(user.start_date, user.days_on - 1),
      breakDays: user.days_off,
      reminderTime: user.reminder_time,
      morningTime: user.morning_time,
      timezone: user.timezone,
      lang: user.lang,
      showOvulation: Boolean(user.show_ovulation),
      spicy: user.spicy !== 0,
      periodOffset: user.period_offset ?? 3,
      periodDays: user.period_days ?? 3,
    },
    hasSubscription: Boolean(user.subscription),
    partners: partners?.n || 0,
    today: { ...dayInfo(now.day), snoozedUntil: snoozed ? formatMinutes(snoozed.start_at) : null },
    yesterday: dayInfo(yesterday),
    nextPillDay: nextPillDay(user, addDays(now.day, 1)),
  };
}

async function history(env, user, daysParam) {
  const days = Math.min(Math.max(Number(daysParam) || 30, 7), HISTORY_MAX_DAYS);
  const today = localNow(new Date(), user.timezone).day;
  // Nothing before the app was in use or before the first pill.
  let from = addDays(today, -(days - 1));
  if (from < user.created_day) from = user.created_day;
  if (from < user.start_date) from = user.start_date;
  const { results } = await env.DB.prepare(
    "SELECT day, taken_at, taken_time FROM taken WHERE user_id = ?1 AND day >= ?2 AND day <= ?3",
  )
    .bind(user.id, from, today)
    .all();
  const times = Object.fromEntries(results.map((r) => [r.day, takenTimeOf(r, user.timezone)]));
  return {
    reminderTime: user.reminder_time,
    from,
    to: today,
    days: buildHistory(user, from, today, times),
  };
}

// ---------------------------------------------------------------- Partner

async function pairPartner(env, id, body) {
  if (!accessCodeOk(env, body?.accessCode)) return json({ error: "Wrong access code", code: "access" }, 403);
  const code = String(body?.code || "").trim().toUpperCase();
  const row = await env.DB.prepare("SELECT user_id FROM pair_codes WHERE code = ?1 AND expires_at > ?2")
    .bind(code, new Date().toISOString())
    .first();
  if (!row || !(await getUser(env, row.user_id))) return json({ error: "Unknown or expired code", code: "pairCode" }, 404);

  const lang = LANGS.includes(body?.lang) ? body.lang : "da";
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO partners (id, pill_user_id, lang, created_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(id) DO UPDATE SET pill_user_id = excluded.pill_user_id, lang = excluded.lang`,
    ).bind(id, row.user_id, lang, new Date().toISOString()),
    env.DB.prepare("DELETE FROM pair_codes WHERE code = ?1").bind(code), // single use
  ]);
  return json(await partnerStatus(env, await getPartner(env, id)));
}

async function partnerStatus(env, partner) {
  const user = await getUser(env, partner.pill_user_id);
  const base = { role: "partner", lang: partner.lang, hasSubscription: Boolean(partner.subscription) };
  if (!user) return { ...base, paired: false };
  const s = await status(env, user);
  // The partner sees the schedule and today's status, not the other phone's settings.
  delete s.hasSubscription;
  return { ...base, paired: true, pill: s };
}

// ---------------------------------------------------------------- Shared

async function saveSubscription(env, table, id, body) {
  const sub = body?.subscription;
  const valid =
    sub &&
    typeof sub.endpoint === "string" &&
    sub.endpoint.startsWith("https://") &&
    typeof sub.keys?.p256dh === "string" &&
    typeof sub.keys?.auth === "string";
  if (!valid) return json({ error: "Invalid subscription" }, 400);
  const stored = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  // `table` is one of two fixed names, never user input.
  await env.DB.prepare(`UPDATE ${table === "partners" ? "partners" : "users"} SET subscription = ?1 WHERE id = ?2`)
    .bind(stored, id)
    .run();
  return json({ ok: true });
}

async function sendTest(env, table, row, messages) {
  if (!row.subscription) return json({ error: "Notifications are not enabled on this device" }, 400);
  const result = await push(env, table, row, { ...(messages[row.lang] || messages.da), tag: "test" }, 300);
  if (!result.ok) return json({ error: `Push service answered ${result.status}`, detail: result.error }, 502);
  return json({ ok: true });
}

function accessCodeOk(env, code) {
  const expected = (env.ACCESS_CODE || "").trim();
  return expected !== "" && typeof code === "string" && code.trim() === expected;
}

// ---------------------------------------------------------------- Cron job

async function runReminders(env, date) {
  // Pill takers with notifications on, or with a partner who has them on.
  const { results: users } = await env.DB.prepare(
    `SELECT * FROM users WHERE subscription IS NOT NULL
       OR id IN (SELECT pill_user_id FROM partners WHERE subscription IS NOT NULL)`,
  ).all();
  for (const user of users) {
    try {
      await remindUser(env, user, date);
    } catch (err) {
      console.error(`Reminder failed for ${user.id}:`, err);
    }
  }

  // Once a day, drop old send-log rows.
  if (date.getUTCHours() === 3 && date.getUTCMinutes() === 0) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM reminder_log WHERE day < date('now', '-30 days')"),
      env.DB.prepare("DELETE FROM snooze WHERE day < date('now', '-30 days')"),
      env.DB.prepare("DELETE FROM pair_codes WHERE expires_at < ?1").bind(date.toISOString()),
    ]);
  }
}

async function remindUser(env, user, date) {
  const now = localNow(date, user.timezone);
  const { results: snoozeRows } = await env.DB.prepare(
    "SELECT day, start_at FROM snooze WHERE user_id = ?1 AND day IN (?2, ?3)",
  )
    .bind(user.id, now.day, addDays(now.day, -1))
    .all();
  const snoozes = Object.fromEntries(snoozeRows.map((r) => [r.day, r.start_at]));
  const lastIndex = REMINDER_OFFSETS.length - 1;

  for (const { day, slot, index, kind } of dueNotifications(user, now, snoozes)) {
    // "New pack today" goes out whether or not today's pill is taken.
    if (kind !== "newpack") {
      const taken = await env.DB.prepare("SELECT 1 FROM taken WHERE user_id = ?1 AND day = ?2")
        .bind(user.id, day)
        .first();
      if (taken) continue;
    }

    if (!(await claim(env, user.id, day, slot, date))) continue;

    if (user.subscription) {
      const message = messageFor(user.lang, kind, index, user.spicy !== 0);
      const ttl = kind === "missed" || kind === "newpack" ? 6 * 3600 : 900;
      const result = await push(env, "users", user, { ...message, tag: `${kind}-${day}-${slot}-${Date.now()}` }, ttl);
      if (result.gone) user.subscription = null;
    }

    // Tell the partner after the last reminder of the evening, and with the
    // next-morning check.
    if ((kind === "first" || kind === "repeat") && index === lastIndex) {
      await notifyPartners(env, user, day, "partnerLast", PARTNER_LAST_SLOT, date);
    }
    if (kind === "missed") {
      await notifyPartners(env, user, day, "partnerMissed", PARTNER_MISSED_SLOT, date);
    }
  }
}

async function notifyPartners(env, user, day, kind, slot, date) {
  // Once per day per kind, even if a snooze makes the reminders start over.
  if (!(await claim(env, user.id, day, slot, date))) return;
  const { results: partners } = await env.DB.prepare(
    "SELECT * FROM partners WHERE pill_user_id = ?1 AND subscription IS NOT NULL",
  )
    .bind(user.id)
    .all();
  for (const partner of partners) {
    const message = messageFor(partner.lang, kind, -1);
    await push(env, "partners", partner, { ...message, tag: `${kind}-${day}` }, 6 * 3600);
  }
}

/** Mark a notification as sent; false if it already was (duplicate cron run). */
async function claim(env, userId, day, slot, date) {
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO reminder_log (user_id, day, slot, sent_at) VALUES (?1, ?2, ?3, ?4)",
  )
    .bind(userId, day, slot, date.toISOString())
    .run();
  return res.meta.changes === 1;
}

async function push(env, table, row, payload, ttl) {
  // trim(): secrets pasted or piped in can pick up a trailing line break.
  const result = await sendPush(JSON.parse(row.subscription), payload, {
    subject: (env.VAPID_SUBJECT || "").trim(),
    publicKey: (env.VAPID_PUBLIC_KEY || "").trim(),
    privateKey: (env.VAPID_PRIVATE_KEY || "").trim(),
  }, { ttl });
  if (result.gone) {
    // The app was removed or notifications were turned off on that phone.
    await env.DB.prepare(`UPDATE ${table === "partners" ? "partners" : "users"} SET subscription = NULL WHERE id = ?1`)
      .bind(row.id)
      .run();
  } else if (!result.ok) {
    console.error(`Push failed for ${table} ${row.id}: ${result.status} ${result.error}`);
  }
  return result;
}

// ---------------------------------------------------------------- Helpers

async function getUser(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE id = ?1").bind(id).first();
}

async function getPartner(env, id) {
  return env.DB.prepare("SELECT * FROM partners WHERE id = ?1").bind(id).first();
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function cors(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
