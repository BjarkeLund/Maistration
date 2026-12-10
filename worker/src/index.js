import { LANGS, TEST, messageFor } from "./messages.js";
import { sendPush } from "./push.js";
import {
  addDays,
  daysBetween,
  dueNotifications,
  formatMinutes,
  isPillDay,
  snoozeStart,
  isValidDay,
  isValidTime,
  isValidTimeZone,
  localNow,
  nextPillDay,
} from "./schedule.js";

const USER_PATH = /^\/api\/users\/([0-9a-f-]{36})(\/[a-z]+)?$/;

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

  const m = pathname.match(USER_PATH);
  if (!m) return json({ error: "Not found" }, 404);
  const id = m[1];
  const action = m[2] || "";

  if (action === "" && method === "PUT") return saveSettings(env, id, await readJson(request));
  if (action === "" && method === "DELETE") return deleteUser(env, id);

  const user = await getUser(env, id);
  if (!user) return json({ error: "Unknown user" }, 404);

  if (action === "" && method === "GET") return json(await status(env, user));
  if (action === "/subscription" && method === "PUT") return saveSubscription(env, user, await readJson(request));
  if (action === "/taken" && method === "POST") return markTaken(env, user, await readJson(request), true);
  if (action === "/taken" && method === "DELETE") return markTaken(env, user, { day: url.searchParams.get("day") }, false);
  if (action === "/test" && method === "POST") return sendTest(env, user);
  if (action === "/snooze" && method === "POST") return snooze(env, user, await readJson(request));

  return json({ error: "Not found" }, 404);
}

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

  const today = localNow(new Date(), timezone).day;
  await env.DB.prepare(
    `INSERT INTO users (id, start_date, days_on, days_off, reminder_time, morning_time, timezone, created_day, updated_at, lang, show_ovulation, spicy)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
     ON CONFLICT(id) DO UPDATE SET
       start_date = excluded.start_date, days_on = excluded.days_on, days_off = excluded.days_off,
       reminder_time = excluded.reminder_time, morning_time = excluded.morning_time,
       timezone = excluded.timezone, updated_at = excluded.updated_at,
       lang = excluded.lang, show_ovulation = excluded.show_ovulation, spicy = excluded.spicy`,
  )
    .bind(id, startDate, daysOn, breakDays, reminderTime, morningTime, timezone, today, new Date().toISOString(), lang, showOvulation, spicy)
    .run();
  return json(await status(env, await getUser(env, id)));
}

async function saveSubscription(env, user, body) {
  const sub = body?.subscription;
  const valid =
    sub &&
    typeof sub.endpoint === "string" &&
    sub.endpoint.startsWith("https://") &&
    typeof sub.keys?.p256dh === "string" &&
    typeof sub.keys?.auth === "string";
  if (!valid) return json({ error: "Invalid subscription" }, 400);
  const stored = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  await env.DB.prepare("UPDATE users SET subscription = ?1, updated_at = ?2 WHERE id = ?3")
    .bind(stored, new Date().toISOString(), user.id)
    .run();
  return json({ ok: true });
}

async function markTaken(env, user, body, taken) {
  const now = localNow(new Date(), user.timezone);
  const day = body?.day;
  // Only today and yesterday can be changed.
  if (day !== now.day && day !== addDays(now.day, -1)) return json({ error: "Only today or yesterday can be changed" }, 400);
  if (taken) {
    await env.DB.prepare("INSERT OR IGNORE INTO taken (user_id, day, taken_at) VALUES (?1, ?2, ?3)")
      .bind(user.id, day, new Date().toISOString())
      .run();
  } else {
    await env.DB.prepare("DELETE FROM taken WHERE user_id = ?1 AND day = ?2").bind(user.id, day).run();
  }
  return json(await status(env, user));
}

async function sendTest(env, user) {
  if (!user.subscription) return json({ error: "Notifications are not enabled on this device" }, 400);
  const result = await push(env, user, { ...(TEST[user.lang] || TEST.da), tag: "test" }, 300);
  if (!result.ok) return json({ error: `Push service answered ${result.status}`, detail: result.error }, 502);
  return json({ ok: true });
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

async function deleteUser(env, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM snooze WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM reminder_log WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM taken WHERE user_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(id),
  ]);
  return json({ ok: true });
}

async function status(env, user) {
  const now = localNow(new Date(), user.timezone);
  const yesterday = addDays(now.day, -1);
  const { results } = await env.DB.prepare(
    "SELECT day, taken_at FROM taken WHERE user_id = ?1 AND day IN (?2, ?3)",
  )
    .bind(user.id, now.day, yesterday)
    .all();
  const takenAt = Object.fromEntries(results.map((r) => [r.day, r.taken_at]));
  const snoozed = await env.DB.prepare("SELECT start_at FROM snooze WHERE user_id = ?1 AND day = ?2")
    .bind(user.id, now.day)
    .first();
  const dayInfo = (day) => ({
    day,
    isPillDay: isPillDay(user, day),
    takenAt: takenAt[day] || null,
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
    },
    hasSubscription: Boolean(user.subscription),
    today: { ...dayInfo(now.day), snoozedUntil: snoozed ? formatMinutes(snoozed.start_at) : null },
    yesterday: dayInfo(yesterday),
    nextPillDay: nextPillDay(user, addDays(now.day, 1)),
  };
}

// ---------------------------------------------------------------- Cron job

async function runReminders(env, date) {
  const { results: users } = await env.DB.prepare("SELECT * FROM users WHERE subscription IS NOT NULL").all();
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

  for (const { day, slot, index, kind } of dueNotifications(user, now, snoozes)) {
    // "New pack today" goes out whether or not today's pill is taken.
    if (kind !== "newpack") {
      const taken = await env.DB.prepare("SELECT 1 FROM taken WHERE user_id = ?1 AND day = ?2")
        .bind(user.id, day)
        .first();
      if (taken) continue;
    }

    // Claim the slot first so a duplicate cron run can't send it twice.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO reminder_log (user_id, day, slot, sent_at) VALUES (?1, ?2, ?3, ?4)",
    )
      .bind(user.id, day, slot, date.toISOString())
      .run();
    if (claim.meta.changes === 0) continue;

    const message = messageFor(user.lang, kind, index, user.spicy !== 0);
    const ttl = kind === "missed" || kind === "newpack" ? 6 * 3600 : 900;
    const result = await push(env, user, { ...message, tag: `${kind}-${day}-${slot}-${Date.now()}` }, ttl);
    if (result.gone) break;
  }
}

async function push(env, user, payload, ttl) {
  // trim(): secrets pasted or piped in can pick up a trailing line break.
  const result = await sendPush(JSON.parse(user.subscription), payload, {
    subject: (env.VAPID_SUBJECT || "").trim(),
    publicKey: (env.VAPID_PUBLIC_KEY || "").trim(),
    privateKey: (env.VAPID_PRIVATE_KEY || "").trim(),
  }, { ttl });
  if (result.gone) {
    // The app was removed or notifications were turned off on the phone.
    await env.DB.prepare("UPDATE users SET subscription = NULL WHERE id = ?1").bind(user.id).run();
  } else if (!result.ok) {
    console.error(`Push failed for ${user.id}: ${result.status} ${result.error}`);
  }
  return result;
}

// ---------------------------------------------------------------- Helpers

async function getUser(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE id = ?1").bind(id).first();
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
