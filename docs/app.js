"use strict";

const API = window.PILL_CONFIG.apiBase;
const $ = (id) => document.getElementById(id);

const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

let userId = localStorage.getItem("pill.userId");
let state = null;

// ---------------------------------------------------------------- Helpers

async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Can't reach the server. Check your internet connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function addDays(day, n) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

function fmtDay(day) {
  if (!day) return "–";
  return new Date(day + "T00:00:00Z").toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function showError(err) {
  const el = $("error");
  el.textContent = err ? err.message || String(err) : "";
  el.hidden = !err;
}

async function busy(button, fn) {
  button.disabled = true;
  try {
    showError(null);
    await fn();
  } catch (err) {
    showError(err);
  } finally {
    button.disabled = false;
  }
}

// ---------------------------------------------------------------- Rendering

function render() {
  $("date-line").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  $("install-hint").hidden = !(isIOS && !isStandalone);

  const ready = Boolean(state);
  $("today").hidden = !ready;
  $("notify").hidden = !ready;
  $("yesterday").hidden = true;
  if (!ready) return;

  renderToday();

  const y = state.yesterday;
  if (y.isPillDay && !y.takenAt && y.tracked) {
    $("yesterday-date").textContent = fmtDay(y.day);
    $("yesterday").hidden = false;
  }

  renderNotify();
}

function renderToday() {
  const t = state.today;
  const s = state.settings;
  const el = $("today");
  if (t.takenAt) {
    el.innerHTML = `
      <div class="done-mark" aria-hidden="true">✓</div>
      <p class="label">Taken</p>
      <p class="sub muted">Marked at ${fmtTime(t.takenAt)}. No more reminders today.</p>
      <button class="link" data-undo="${t.day}">Undo</button>`;
  } else if (t.isPillDay) {
    el.innerHTML = `
      <p class="label">Pill day</p>
      <p class="sub muted">Reminder at ${s.reminderTime}, repeating until you mark it.</p>
      <button class="big-btn" data-take="${t.day}">I've taken it</button>`;
  } else if (t.day < s.startDate) {
    el.innerHTML = `
      <p class="label">Not started yet</p>
      <p class="sub muted">Your first pill is on ${fmtDay(s.startDate)}.</p>`;
  } else {
    el.innerHTML = `
      <p class="label">Break day</p>
      <p class="sub muted">No pill today. Next pill: ${fmtDay(state.nextPillDay)}.</p>`;
  }
}

function renderNotify() {
  const status = $("notify-status");
  const btn = $("notify-btn");
  const test = $("test-btn");
  btn.hidden = false;
  test.hidden = true;

  if (!pushSupported) {
    status.textContent =
      isIOS && !isStandalone
        ? "Add the app to your Home Screen, then open it from there to turn on notifications."
        : "This browser doesn't support notifications.";
    btn.hidden = true;
  } else if (Notification.permission === "denied") {
    status.textContent = isIOS
      ? "Notifications are blocked. Turn them on in the iPhone Settings app → Notifications → Pill."
      : "Notifications are blocked in this browser's site settings.";
    btn.hidden = true;
  } else if (Notification.permission === "granted" && state.hasSubscription) {
    status.textContent = `On. You'll be reminded at ${state.settings.reminderTime} on pill days.`;
    btn.hidden = true;
    test.hidden = false;
  } else {
    status.textContent = "Off. Turn them on to get your daily reminder.";
  }
}

function fillForm(s) {
  const f = $("settings").elements;
  f.startDate.value = s.startDate;
  f.stopDate.value = s.stopDate;
  f.breakDays.value = s.breakDays;
  f.reminderTime.value = s.reminderTime;
  f.morningTime.value = s.morningTime;
  updatePreview();
}

function readForm() {
  const f = $("settings").elements;
  return {
    startDate: f.startDate.value,
    stopDate: f.stopDate.value,
    breakDays: Number(f.breakDays.value),
    reminderTime: f.reminderTime.value,
    morningTime: f.morningTime.value,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

function updatePreview() {
  const s = readForm();
  const el = $("preview");
  if (!s.startDate || !s.stopDate) return (el.textContent = "");
  const daysOn = daysBetween(s.startDate, s.stopDate) + 1;
  if (daysOn < 1) return (el.textContent = "The last pill day must be on or after the first.");
  const pills = `${daysOn} pill day${daysOn === 1 ? "" : "s"}`;
  if (!s.breakDays) {
    el.textContent = `${pills}, then the next pack starts the day after with no break.`;
  } else {
    const next = addDays(s.stopDate, s.breakDays + 1);
    el.textContent = `${pills}, then ${s.breakDays} day${s.breakDays === 1 ? "" : "s"} break. Next pack starts ${fmtDay(next)}, and so on.`;
  }
}

// ---------------------------------------------------------------- Actions

async function refresh() {
  if (!userId) return render();
  try {
    state = await api(`/api/users/${userId}`);
    fillForm(state.settings);
    showError(null);
  } catch (err) {
    if (err.status === 404) {
      // The server doesn't know this phone (e.g. the database was reset).
      state = null;
      $("settings-msg").textContent = "Save your schedule to start.";
    } else {
      showError(err);
    }
  }
  render();
  if (state) syncSubscription().catch(console.error);
}

// If notifications are allowed but the server lost the subscription (or the
// phone issued a new one), send it again.
async function syncSubscription() {
  if (!pushSupported || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  if (state.hasSubscription && localStorage.getItem("pill.endpoint") === sub.endpoint) return;
  await api(`/api/users/${userId}/subscription`, { method: "PUT", body: { subscription: sub.toJSON() } });
  localStorage.setItem("pill.endpoint", sub.endpoint);
  state.hasSubscription = true;
  renderNotify();
}

async function enableNotifications() {
  // Must be the first thing in the tap handler: iOS only allows the
  // permission prompt in direct response to a tap.
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    renderNotify();
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { key } = await api("/api/vapid-public-key");
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(key) });
  }
  await api(`/api/users/${userId}/subscription`, { method: "PUT", body: { subscription: sub.toJSON() } });
  localStorage.setItem("pill.endpoint", sub.endpoint);
  state.hasSubscription = true;
  renderNotify();
}

async function setTaken(day, taken) {
  state = await api(
    taken ? `/api/users/${userId}/taken` : `/api/users/${userId}/taken?day=${day}`,
    taken ? { method: "POST", body: { day } } : { method: "DELETE" },
  );
  render();
  if (taken) clearDelivered();
}

// Remove reminders still sitting on the lock screen, and the app badge.
async function clearDelivered() {
  try {
    navigator.clearAppBadge?.();
    const reg = await navigator.serviceWorker.ready;
    for (const n of await reg.getNotifications()) n.close();
  } catch {
    /* not supported everywhere */
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const button = event.submitter || $("settings").querySelector("button[type=submit]");
  await busy(button, async () => {
    const body = readForm();
    if (daysBetween(body.startDate, body.stopDate) < 0) throw new Error("The last pill day must be on or after the first.");
    const id = userId || crypto.randomUUID();
    state = await api(`/api/users/${id}`, { method: "PUT", body });
    if (!userId) {
      userId = id;
      localStorage.setItem("pill.userId", id);
    }
    $("settings-msg").textContent = "Saved.";
    render();
    syncSubscription().catch(console.error);
    if (!state.hasSubscription) $("notify").scrollIntoView({ behavior: "smooth", block: "center" });
  });
}

// ---------------------------------------------------------------- Start

function init() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.error);

  const start = todayLocal();
  fillForm({
    startDate: start,
    stopDate: addDays(start, 20),
    breakDays: 7,
    reminderTime: "20:30",
    morningTime: "09:00",
  });

  $("settings").addEventListener("submit", saveSettings);
  $("settings").addEventListener("input", () => {
    updatePreview();
    $("settings-msg").textContent = "";
  });

  $("today").addEventListener("click", (e) => {
    const take = e.target.closest("[data-take]");
    const undo = e.target.closest("[data-undo]");
    if (take) busy(take, () => setTaken(take.dataset.take, true));
    if (undo) busy(undo, () => setTaken(undo.dataset.undo, false));
  });
  $("yesterday-btn").addEventListener("click", (e) =>
    busy(e.currentTarget, () => setTaken(state.yesterday.day, true)),
  );
  $("notify-btn").addEventListener("click", (e) => busy(e.currentTarget, enableNotifications));
  $("test-btn").addEventListener("click", (e) =>
    busy(e.currentTarget, async () => {
      await api(`/api/users/${userId}/test`, { method: "POST" });
      $("notify-status").textContent = "Test sent. It should arrive within a few seconds.";
    }),
  );

  // Refresh when the app comes back to the foreground (e.g. from a notification).
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });

  render();
  refresh();
}

init();
