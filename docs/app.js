"use strict";

const API = window.PILL_CONFIG.apiBase;
const $ = (id) => document.getElementById(id);
const $$ = (sel) => document.querySelectorAll(sel);

const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

let userId = localStorage.getItem("pill.userId");
let lang = localStorage.getItem("pill.lang") === "en" ? "en" : "da";
let state = null; // from the server: settings, today, yesterday, ...
let showingSettings = false;
let spinNext = true; // spin the wheel the next time it's drawn

// ---------------------------------------------------------------- Text

function t(key, vars = {}) {
  const text = window.I18N[lang][key] ?? window.I18N.da[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = t("appTitle");
  $$("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  $$("[data-i18n-html]").forEach((el) => (el.innerHTML = t(el.dataset.i18nHtml)));
  $$("[data-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
}

// ---------------------------------------------------------------- Dates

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

function fmtDay(day, opts = { weekday: "short", day: "numeric", month: "short" }) {
  if (!day) return "–";
  return new Date(day + "T00:00:00Z").toLocaleDateString(t("locale"), { ...opts, timeZone: "UTC" });
}

const fmtShort = (day) => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(t("locale"), { hour: "2-digit", minute: "2-digit" });

function relative(day) {
  const n = daysBetween(todayLocal(), day);
  if (n < 0) return t("now");
  if (n === 0) return t("today");
  if (n === 1) return t("tomorrow");
  return t("inDays", { n });
}

// ---------------------------------------------------------------- Cycle

/** Where today falls in the pill cycle, plus what to draw on the wheel. */
function cycleModel(s, today) {
  const daysOn = daysBetween(s.startDate, s.stopDate) + 1;
  const length = daysOn + s.breakDays;
  const diff = daysBetween(s.startDate, today);
  const started = diff >= 0;
  const todayIdx = started ? diff % length : -1;
  const cycleStart = started ? addDays(today, -todayIdx) : s.startDate;
  const dayAt = (i) => addDays(cycleStart, i);

  const types = Array.from({ length }, (_, i) => (i < daysOn ? "pill" : "break"));

  // Estimated ovulation: about 14 days before the next bleed (which starts
  // with the break), shown as a 3-day window.
  let ovuIdx = null;
  if (s.showOvulation && s.breakDays > 0) {
    ovuIdx = (((daysOn - 14) % length) + length) % length;
    for (const k of [-1, 0, 1]) types[(ovuIdx + k + length) % length] = "ovu";
  }

  // Group days of the same kind into labelled stretches of the ring.
  const runs = [];
  types.forEach((type, i) => {
    const last = runs[runs.length - 1];
    if (last && last.type === type) last.end = i;
    else runs.push({ type, start: i, end: i });
  });
  const pillRuns = runs.filter((r) => r.type === "pill");
  const longestPill = pillRuns.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a), pillRuns[0]);
  for (const r of runs) {
    const dates = `${fmtShort(dayAt(r.start))}–${fmtShort(dayAt(r.end))}`;
    if (r.type === "break") Object.assign(r, { text: `${t("wheelPeriod")} ${dates}`, short: t("wheelPeriod") });
    if (r.type === "ovu") Object.assign(r, { text: `${t("wheelOvulation")} ${dates}`, short: t("wheelOvulation") });
    if (r === longestPill) {
      r.text = t("wheelPills");
      // Centre the label on the pill days still to come, away from the pointer.
      if (todayIdx >= r.start && todayIdx < r.end) r.start = todayIdx + 1;
    }
  }

  // Legend below the wheel.
  const dm = { day: "numeric", month: "short" };
  const legend = [];
  if (s.breakDays > 0) {
    const inBreak = todayIdx >= daysOn;
    const start = dayAt(daysOn);
    const end = dayAt(length - 1);
    legend.push({
      type: "break",
      label: inBreak ? t("periodNow") : t("nextPeriod"),
      value: inBreak
        ? t("nowEnds", { date: fmtDay(end, dm) })
        : `${fmtDay(start, dm)} – ${fmtDay(end, dm)} · ${relative(start)}`,
    });
  }
  if (ovuIdx !== null) {
    const base = todayIdx > ovuIdx + 1 ? length : 0; // this cycle's, or the next one's
    const a = dayAt(base + ovuIdx - 1);
    const b = dayAt(base + ovuIdx + 1);
    legend.push({ type: "ovu", label: t("ovulationEst"), value: `${fmtDay(a, dm)} – ${fmtDay(b, dm)} · ${relative(a)}` });
  }
  const nextPack = started ? dayAt(length) : s.startDate;
  legend.push({ type: "pill", label: t("nextPack"), value: `${fmtDay(nextPack)} · ${relative(nextPack)}` });

  return { length, todayIdx, types, runs, legend, started };
}

// ---------------------------------------------------------------- Server

async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(t("errNetwork"));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(t("errServer", { status: res.status }));
    err.status = res.status;
    throw err;
  }
  return data;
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
  applyLanguage();
  $("date-line").textContent = new Date().toLocaleDateString(t("locale"), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  $("install-hint").hidden = !(isIOS && !isStandalone);

  const home = Boolean(state) && !showingSettings;
  $("view-home").hidden = !home;
  $("view-settings").hidden = home;

  if (home) renderHome();
  else renderSettings();
  renderNotify();
}

function renderHome() {
  const s = state.settings;
  const model = cycleModel(s, state.today.day);
  window.CycleWheel.render($("wheel"), model, { spin: spinNext });
  spinNext = false;

  $("day-of").textContent = model.started ? t("dayOf", { d: model.todayIdx + 1, n: model.length }) : "";
  $("legend").innerHTML = model.legend
    .map((l) => `<li><span class="dot ${l.type}"></span><span class="legend-label">${l.label}</span><span class="legend-value">${l.value}</span></li>`)
    .join("");

  const today = state.today;
  let center;
  if (today.takenAt) {
    center = `
      <div class="done-mark" aria-hidden="true">✓</div>
      <p class="center-main">${t("takenAt", { time: fmtTime(today.takenAt) })}</p>
      <button class="link" data-undo="${today.day}">${t("undo")}</button>`;
  } else if (today.isPillDay) {
    const when = today.snoozedUntil
      ? t("snoozedUntil", { time: today.snoozedUntil })
      : t("reminderAt", { time: s.reminderTime });
    center = `
      <p class="center-sub">${when}</p>
      <button class="take-btn" data-take="${today.day}">${t("pillTaken")}</button>
      <button class="link snooze-btn" data-snooze>${t("snooze")}</button>`;
  } else if (!model.started) {
    center = `
      <p class="center-main">${t("notStarted", { date: fmtDay(s.startDate, { day: "numeric", month: "short" }) })}</p>
      <p class="center-sub">${t("reminderAt", { time: s.reminderTime })}</p>`;
  } else {
    center = `
      <p class="center-main">${t("breakDay")}</p>
      <p class="center-sub">${t("noPillToday")}</p>`;
  }
  $("wheel-center").innerHTML = center;

  const y = state.yesterday;
  $("yesterday").hidden = !(y.isPillDay && !y.takenAt && y.tracked);
  $("yesterday-text").textContent = t("yesterdayMissing", { date: fmtDay(y.day) });
}

function renderSettings() {
  $("settings-title").textContent = state ? t("settingsTitle") : t("setupTitle");
  $("setup-intro").hidden = Boolean(state);
  $("back").hidden = !state;
  $("extra-settings").hidden = !state;
  $("show-ovulation").checked = Boolean(state?.settings.showOvulation);
  $("spicy").checked = state ? state.settings.spicy !== false : true;
  updatePreview();
}

function notifyState() {
  if (!pushSupported) {
    return { text: isIOS && !isStandalone ? t("notifInstall") : t("notifUnsupported"), on: false, button: false };
  }
  if (Notification.permission === "denied") {
    return { text: isIOS ? t("notifBlockedIOS") : t("notifBlocked"), on: false, button: false };
  }
  if (Notification.permission === "granted" && state?.hasSubscription) {
    return { text: t("notifOn", { time: state.settings.reminderTime }), on: true, button: false };
  }
  return { text: t("notifOff"), on: false, button: true };
}

function renderNotify() {
  const n = notifyState();
  $$(".notify-status").forEach((el) => (el.textContent = n.text));
  $$(".notify-btn").forEach((el) => (el.hidden = !n.button));
  $("test-btn").hidden = !n.on;
  $("notify-home").hidden = !state || n.on;
  $("notify-settings").hidden = !state;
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
  const n = daysBetween(s.startDate, s.stopDate) + 1;
  if (n < 1) return (el.textContent = t("previewInvalid"));
  el.textContent = s.breakDays
    ? t("preview", { n, b: s.breakDays, date: fmtDay(addDays(s.stopDate, s.breakDays + 1)) })
    : t("previewNoBreak", { n });
}

// ---------------------------------------------------------------- Actions

async function refresh() {
  if (!userId) return render();
  try {
    state = await api(`/api/users/${userId}`);
    fillForm(state.settings);
    showError(null);
    // The language chosen on this phone also decides the notification language.
    if (state.settings.lang !== lang) savePrefs({ lang }).catch(console.error);
  } catch (err) {
    if (err.status === 404) {
      state = null; // the server doesn't know this phone (e.g. database reset)
      $("settings-msg").textContent = t("needSave");
    } else {
      showError(err);
    }
  }
  render();
  if (state) syncSubscription().catch(console.error);
}

/** Save one or more settings without touching the schedule form. */
async function savePrefs(patch) {
  if (!state) return;
  state = await api(`/api/users/${userId}`, { method: "PUT", body: { ...state.settings, ...patch } });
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
  if (permission !== "granted") return renderNotify();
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

/** Show a <dialog> and resolve with the value of the button that closed it. */
function ask(dialog) {
  return new Promise((resolve) => {
    dialog.returnValue = "";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

async function confirmTaken(day) {
  const yesterday = day !== state.today.day;
  $("confirm-title").textContent = t(yesterday ? "confirmYesterdayTitle" : "confirmTitle");
  $("confirm-body").textContent = t(yesterday ? "confirmYesterdayBody" : "confirmBody");
  return (await ask($("confirm-dialog"))) === "yes";
}

async function chooseSnooze() {
  // Grey out lengths that would run past midnight (same rule as the server).
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const [h, m] = state.settings.reminderTime.split(":").map(Number);
  const from = Math.max(nowMinutes, h * 60 + m);
  $("snooze-dialog").querySelectorAll("button[value]:not([value=cancel])").forEach((b) => {
    b.disabled = from + Number(b.value) > 23 * 60 + 59;
  });
  const choice = await ask($("snooze-dialog"));
  return /^\d+$/.test(choice) ? Number(choice) : null;
}

async function snooze(minutes) {
  state = await api(`/api/users/${userId}/snooze`, { method: "POST", body: { minutes } });
  render();
  clearDelivered();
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
    const body = {
      ...readForm(),
      lang,
      showOvulation: Boolean(state?.settings.showOvulation),
      spicy: state ? state.settings.spicy !== false : true,
    };
    if (daysBetween(body.startDate, body.stopDate) < 0) throw new Error(t("previewInvalid"));
    const id = userId || crypto.randomUUID();
    state = await api(`/api/users/${id}`, { method: "PUT", body });
    if (!userId) {
      userId = id;
      localStorage.setItem("pill.userId", id);
    }
    $("settings-msg").textContent = "";
    showingSettings = false;
    spinNext = true;
    render();
    window.scrollTo({ top: 0 });
    syncSubscription().catch(console.error);
  });
}

function setLanguage(next) {
  if (next === lang) return;
  lang = next;
  localStorage.setItem("pill.lang", lang);
  render();
  savePrefs({ lang }).then(render).catch(showError);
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

  $$("[data-lang]").forEach((b) => b.addEventListener("click", () => setLanguage(b.dataset.lang)));

  $("wheel-center").addEventListener("click", (e) => {
    const take = e.target.closest("[data-take]");
    const undo = e.target.closest("[data-undo]");
    const snoozeBtn = e.target.closest("[data-snooze]");
    if (take) {
      busy(take, async () => {
        if (await confirmTaken(take.dataset.take)) await setTaken(take.dataset.take, true);
      });
    }
    if (undo) busy(undo, () => setTaken(undo.dataset.undo, false));
    if (snoozeBtn) {
      busy(snoozeBtn, async () => {
        const minutes = await chooseSnooze();
        if (minutes) await snooze(minutes);
      });
    }
  });
  const yesterdayBtn = $("yesterday-btn");
  yesterdayBtn.addEventListener("click", () =>
    busy(yesterdayBtn, async () => {
      if (await confirmTaken(state.yesterday.day)) await setTaken(state.yesterday.day, true);
    }),
  );
  const spicyBox = $("spicy");
  spicyBox.addEventListener("change", () =>
    busy(spicyBox, async () => {
      await savePrefs({ spicy: spicyBox.checked });
      render();
    }),
  );
  $$(".notify-btn").forEach((b) => b.addEventListener("click", (e) => busy(e.currentTarget, enableNotifications)));
  $("test-btn").addEventListener("click", (e) =>
    busy(e.currentTarget, async () => {
      await api(`/api/users/${userId}/test`, { method: "POST" });
      $$(".notify-status").forEach((el) => (el.textContent = t("testSent")));
    }),
  );

  $("open-settings").addEventListener("click", () => {
    showingSettings = true;
    if (state) fillForm(state.settings);
    $("settings-msg").textContent = "";
    render();
    window.scrollTo({ top: 0 });
  });
  $("back").addEventListener("click", () => {
    showingSettings = false;
    render();
    window.scrollTo({ top: 0 });
  });
  const ovulationBox = $("show-ovulation");
  ovulationBox.addEventListener("change", () =>
    busy(ovulationBox, async () => {
      await savePrefs({ showOvulation: ovulationBox.checked });
      render();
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
