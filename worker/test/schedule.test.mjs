import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REMINDER_OFFSETS,
  buildHistory,
  dueNotifications,
  isPackStart,
  isPillDay,
  localNow,
  nextPillDay,
  snoozeStart,
} from "../src/schedule.js";

const user = {
  start_date: "2026-12-01",
  days_on: 21,
  days_off: 7,
  reminder_time: "20:30",
  morning_time: "09:00",
  created_day: "2026-11-30",
};
const at = (day, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return { day, minutes: h * 60 + m };
};

test("21/7 cycle repeats", () => {
  assert.equal(isPillDay(user, "2026-11-30"), false); // before start
  assert.equal(isPillDay(user, "2026-12-01"), true);
  assert.equal(isPillDay(user, "2026-12-21"), true); // day 21
  assert.equal(isPillDay(user, "2026-12-22"), false); // break
  assert.equal(isPillDay(user, "2026-12-28"), false); // last break day
  assert.equal(isPillDay(user, "2026-12-29"), true); // next pack
  assert.equal(nextPillDay(user, "2026-12-23"), "2026-12-29");
});

test("no break means every day", () => {
  const u = { ...user, days_on: 28, days_off: 0 };
  for (let i = 0; i < 90; i++) {
    const d = new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10);
    assert.equal(isPillDay(u, d), true, d);
  }
});

test("reminder offsets: 0, +30, +15, +10, then every 5 min", () => {
  assert.deepEqual(REMINDER_OFFSETS.slice(0, 7), [0, 30, 45, 55, 60, 65, 70]);
  assert.equal(REMINDER_OFFSETS.at(-1), 120);
  assert.equal(REMINDER_OFFSETS.length, 17);
});

test("evening reminders fire at the right minutes", () => {
  const day = "2026-12-10";
  const sent = [];
  for (let m = 19 * 60; m < 24 * 60; m++) {
    for (const n of dueNotifications(user, { day, minutes: m })) {
      if (!sent.some((s) => s.slot === n.slot)) sent.push({ ...n, at: m }); // emulate reminder_log
    }
  }
  const times = sent.map((s) => `${String(Math.floor(s.at / 60)).padStart(2, "0")}:${String(s.at % 60).padStart(2, "0")}`);
  assert.deepEqual(times.slice(0, 6), ["20:30", "21:00", "21:15", "21:25", "21:30", "21:35"]);
  assert.equal(times.at(-1), "22:30");
  assert.equal(sent.length, 17);
  assert.equal(sent[0].kind, "first");
  assert.equal(sent[1].kind, "repeat");
});

test("a late cron run still sends, but not long after", () => {
  assert.deepEqual(dueNotifications(user, at("2026-12-10", "20:33")).map((n) => n.slot), [0]);
  assert.deepEqual(dueNotifications(user, at("2026-12-10", "20:36")), []);
});

test("no reminders on break days", () => {
  assert.deepEqual(dueNotifications(user, at("2026-12-23", "20:30")), []);
});

test("morning check for yesterday", () => {
  assert.deepEqual(dueNotifications(user, at("2026-12-11", "09:00")), [
    { day: "2026-12-10", slot: -1, index: -1, kind: "missed" },
  ]);
  // Yesterday (21st) was the last pill day, so the 22nd still gets a check.
  assert.equal(dueNotifications(user, at("2026-12-22", "09:00")).length, 1);
  // The 23rd: yesterday was a break day.
  assert.deepEqual(dueNotifications(user, at("2026-12-23", "09:00")), []);
  // Not for days before the user started using the app.
  assert.deepEqual(dueNotifications({ ...user, created_day: "2026-12-11" }, at("2026-12-11", "09:00")), []);
});

test("late reminder window crossing midnight belongs to the previous day", () => {
  const u = { ...user, reminder_time: "23:00" };
  const due = dueNotifications(u, at("2026-12-11", "00:30"));
  assert.deepEqual(due, [{ day: "2026-12-10", slot: 90, index: 10, kind: "repeat" }]);
});

test("snooze restarts the reminders from the snooze time", () => {
  // Snoozed at 21:10 for 30 minutes: reminders restart at 21:40.
  const start = snoozeStart(user, 21 * 60 + 10, 30);
  assert.equal(start, 21 * 60 + 40);
  const snoozes = { "2026-12-10": start };
  assert.deepEqual(dueNotifications(user, at("2026-12-10", "21:15"), snoozes), []);
  assert.deepEqual(dueNotifications(user, at("2026-12-10", "21:40"), snoozes).map((n) => [n.slot, n.index]), [[0, 0]]);
  assert.deepEqual(dueNotifications(user, at("2026-12-10", "22:10"), snoozes).map((n) => n.slot), [30]);
});

test("snoozing before the reminder time delays the first reminder", () => {
  assert.equal(snoozeStart(user, 18 * 60, 60), 21 * 60 + 30); // 20:30 + 1 h
  assert.equal(snoozeStart(user, 23 * 60 + 30, 60), null); // past midnight: refused
});

test("new pack reminder an hour after the morning check", () => {
  assert.equal(isPackStart(user, "2026-12-01"), true);
  assert.equal(isPackStart(user, "2026-12-29"), true);
  assert.equal(isPackStart(user, "2026-12-10"), false);
  assert.deepEqual(dueNotifications(user, at("2026-12-29", "10:00")), [
    { day: "2026-12-29", slot: -2, index: -1, kind: "newpack" },
  ]);
  assert.deepEqual(dueNotifications(user, at("2026-12-30", "10:00")), []);
});

test("history lists pill days with taken times and missed days", () => {
  const h = buildHistory(user, "2026-12-19", "2026-12-23", { "2026-12-19": "20:41", "2026-12-23": "20:30" });
  assert.deepEqual(h, [
    { day: "2026-12-19", time: "20:41", missed: false },
    { day: "2026-12-20", time: null, missed: true },
    { day: "2026-12-21", time: null, missed: true },
    // 22nd and 23rd are break days
  ]);
  const open = buildHistory(user, "2026-12-10", "2026-12-10", {});
  assert.deepEqual(open, [{ day: "2026-12-10", time: null, missed: false }]); // today: not missed yet
});

test("localNow converts UTC to Copenhagen time, including summer time", () => {
  assert.deepEqual(localNow(new Date("2026-12-10T19:30:00Z"), "Europe/Copenhagen"), { day: "2026-12-10", minutes: 20 * 60 + 30 });
  assert.deepEqual(localNow(new Date("2026-07-10T18:30:00Z"), "Europe/Copenhagen"), { day: "2026-07-10", minutes: 20 * 60 + 30 });
  assert.deepEqual(localNow(new Date("2026-12-10T23:30:00Z"), "Europe/Copenhagen"), { day: "2026-12-11", minutes: 30 });
});
