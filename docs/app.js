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

// This phone is either the pill taker's ("pill") or a paired partner's ("partner").
let userId = localStorage.getItem("pill.userId");
let partnerId = localStorage.getItem("pill.partnerId");
let role = localStorage.getItem("pill.role") || (userId ? "pill" : partnerId ? "partner" : null);
let lang = localStorage.getItem("pill.lang") === "en" ? "en" : "da";

let state = null; // pill taker: settings, today, yesterday, ... from the server
let pstate = null; // partner: { paired, hasSubscription, pill: <the pill taker's state> }
let page = "home"; // "home" | "settings" | "history"
let historyRange = 30;
let historyData = null;
let pairCode = null;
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
  $$("[data-range]").forEach((b) => {
    b.textContent = t(`range${b.dataset.range}`);
    b.setAttribute("aria-pressed", String(Number(b.dataset.range) === historyRange));
  });
}

// ---------------------------------------------------------------- Dates

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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
  const wrap = (i) => ((i % length) + length) % length;

  // Menstruation: a window inside the pill-free days, starting periodOffset
  // days after the last pill. A window running past the pill-free days
  // carries on into the next pack's first days.
  const hasPeriod = s.breakDays > 0;
  const periodOffset = s.periodOffset ?? 3;
  const periodDays = s.periodDays ?? 3;
  const periodIdx = daysOn + periodOffset;
  if (hasPeriod) for (let k = 0; k < Math.min(periodDays, length); k++) types[wrap(periodIdx + k)] = "period";

  // Estimated ovulation: about 14 days before menstruation starts, shown as
  // a 3-day window.
  let ovuIdx = null;
  if (s.showOvulation && hasPeriod) {
    ovuIdx = wrap(periodIdx - 14);
    for (const k of [-1, 0, 1]) if (types[wrap(ovuIdx + k)] !== "period") types[wrap(ovuIdx + k)] = "ovu";
  }

  // Group days of the same kind into labelled stretches of the ring.
  const runs = [];
  types.forEach((type, i) => {
    const last = runs[runs.length - 1];
    if (last && last.type === type) last.end = i;
    else runs.push({ type, start: i, end: i });
  });
  const longest = (type) =>
    runs.filter((r) => r.type === type).reduce((a, b) => (!a || b.end - b.start > a.end - a.start ? b : a), null);
  const longestPill = longest("pill");
  const longestBreak = longest("break"); // menstruation can split the pill-free days in two
  for (const r of runs) {
    const dates = `${fmtShort(dayAt(r.start))}–${fmtShort(dayAt(r.end))}`;
    if (r === longestBreak) Object.assign(r, { text: t("wheelBreak") });
    if (r.type === "period") Object.assign(r, { text: `${t("wheelPeriod")} ${dates}`, short: t("wheelPeriod") });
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
  // The current stretch [start, end] (cycle day numbers, may pass the cycle
  // end), or the next one if today is before it.
  const stretch = (type, labelNow, labelNext, start, days) => {
    const idx = Math.max(todayIdx, 0);
    const base = [-length, 0, length].find((b) => b + start + days - 1 >= idx);
    const a = base + start;
    const b = a + days - 1;
    const now = started && idx >= a;
    legend.push({
      type,
      label: now ? labelNow : labelNext,
      value: now
        ? t("nowEnds", { date: fmtDay(dayAt(b), dm) })
        : `${fmtDay(dayAt(a), dm)} – ${fmtDay(dayAt(b), dm)} · ${relative(dayAt(a))}`,
    });
  };
  if (hasPeriod) {
    stretch("break", t("breakNow"), t("nextBreak"), daysOn, s.breakDays);
    stretch("period", t("periodNow"), t("nextPeriod"), periodIdx, periodDays);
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
    const messages = { access: t("errAccess"), pairCode: t("errPairCode") };
    const err = new Error(messages[data.code] || t("errServer", { status: res.status }));
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

/** API path for this phone. */
const devicePath = () => (role === "partner" ? `/api/partners/${partnerId}` : `/api/users/${userId}`);

/** The pill taker's state: this phone's own, or the paired one for a partner. */
const pillState = () => (role === "partner" ? pstate?.pill : state);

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

function currentView() {
  if (!role) return "welcome";
  if (role === "partner") {
    if (!pstate?.paired) return "pair";
    return page === "history" ? "history" : "home";
  }
  if (!state) return "settings"; // first-time setup
  return page;
}

function render() {
  applyLanguage();
  $("date-line").textContent = new Date().toLocaleDateString(t("locale"), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  $("install-hint").hidden = !(isIOS && !isStandalone);

  const view = currentView();
  for (const v of ["welcome", "pair", "home", "settings", "history"]) $(`view-${v}`).hidden = v !== view;

  if (view === "home") renderHome();
  if (view === "settings") renderSettings();
  if (view === "history") renderHistory();
  renderNotify();
}

function renderHome() {
  const ps = pillState();
  const s = ps.settings;
  const partner = role === "partner";
  const model = cycleModel(s, ps.today.day);
  window.CycleWheel.render($("wheel"), model, { spin: spinNext });
  spinNext = false;

  $("partner-banner").hidden = !partner;
  $("open-settings").hidden = partner;
  $("unpair").hidden = !partner;

  $("day-of").textContent = model.started ? t("dayOf", { d: model.todayIdx + 1, n: model.length }) : "";
  $("legend").innerHTML = model.legend
    .map((l) => `<li><span class="dot ${l.type}"></span><span class="legend-label">${l.label}</span><span class="legend-value">${l.value}</span></li>`)
    .join("");

  const today = ps.today;
  const when = today.snoozedUntil ? t("snoozedUntil", { time: today.snoozedUntil }) : t("reminderAt", { time: s.reminderTime });
  let center;
  if (today.takenTime) {
    center = `
      <div class="done-mark" aria-hidden="true">✓</div>
      <p class="center-main">${t("takenAt", { time: today.takenTime })}</p>
      ${partner ? "" : `<button class="link" data-undo="${today.day}">${t("undo")}</button>`}`;
  } else if (today.isPillDay && partner) {
    center = `
      <p class="center-main">${t("notTakenYet")}</p>
      <p class="center-sub">${when}</p>`;
  } else if (today.isPillDay) {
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

  const y = ps.yesterday;
  $("yesterday").hidden = !(y.isPillDay && !y.takenTime && y.tracked);
  $("yesterday-text").textContent = t(partner ? "yesterdayMissingPartner" : "yesterdayMissing", { date: fmtDay(y.day) });
  $("yesterday-btn").hidden = partner;
}

function renderSettings() {
  const setup = !state;
  $("settings-title").textContent = setup ? t("setupTitle") : t("settingsTitle");
  $("setup-intro").hidden = !setup;
  $("access-label").hidden = !setup;
  $("settings").elements.accessCode.required = setup;
  $("extra-settings").hidden = setup;
  $("partner-settings").hidden = setup;
  $("show-ovulation").checked = Boolean(state?.settings.showOvulation);
  $("spicy").checked = state ? state.settings.spicy !== false : true;

  if (state) {
    const n = state.partners || 0;
    $("partner-status").textContent = n === 0 ? t("partnerNone") : n === 1 ? t("partnerOne") : t("partnerMany", { n });
    $("remove-partners").hidden = n === 0;
    $("pair-code-box").hidden = !pairCode;
    if (pairCode) {
      $("pair-code").textContent = pairCode.code;
      const exp = new Date(pairCode.expiresAt);
      const hhmm = `${String(exp.getHours()).padStart(2, "0")}:${String(exp.getMinutes()).padStart(2, "0")}`;
      $("pair-code-exp").textContent = t("pairCodeExp", {
        time: `${exp.toLocaleDateString(t("locale"), { weekday: "long" })} ${hhmm}`,
      });
    }
  }
  updatePreview();
}

function renderHistory() {
  const box = $("chart");
  const data = historyData;
  if (!data) {
    box.innerHTML = "";
    $("tiles").innerHTML = "";
    $("chart-key").innerHTML = "";
    $("history-table").innerHTML = "";
    return;
  }
  const { summary, points, reminder } = window.HistoryChart.prepare(data);
  const fmtM = window.HistoryChart.fmtMinutes;

  const tiles = [
    [t("tileTaken"), summary.total ? `${summary.taken}/${summary.total}` : "–"],
    [t("tileMedian"), summary.median ?? "–"],
    [t("tileOnTime"), summary.onTimePct === null ? "–" : `${summary.onTimePct}%`],
  ];
  $("tiles").innerHTML = tiles.map(([label]) => `<div class="tile"><span class="tile-label"></span><strong class="tile-value"></strong></div>`).join("");
  $("tiles").querySelectorAll(".tile").forEach((el, i) => {
    el.querySelector(".tile-label").textContent = tiles[i][0];
    el.querySelector(".tile-value").textContent = tiles[i][1];
  });

  if (!points.length || (!summary.taken && !summary.total)) {
    box.innerHTML = `<p class="muted">${t("noHistory")}</p>`;
    $("chart-key").innerHTML = "";
  } else {
    window.HistoryChart.render(box, data, {
      t,
      fmtDate: (d) => fmtDay(d, { weekday: "long", day: "numeric", month: "long" }),
      fmtTick: fmtShort,
    });
    $("chart-key").innerHTML = `
      <span><i class="key-dot"></i>${t("keyTaken")}</span>
      <span><i class="key-x">×</i>${t("keyMissed")}</span>
      <span><i class="key-dash"></i>${t("keyReminder")} ${data.reminderTime}</span>`;
  }

  // Table view: the same data without the chart, newest first.
  const rows = [...points].reverse().map((p) => {
    const diff = p.m === null ? "" : p.m - reminder;
    const diffText = diff === "" ? "" : diff === 0 ? "0" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} min`;
    const time = p.m !== null ? fmtM(p.m) : p.missed ? t("keyMissed") : t("openToday");
    return [fmtDay(p.day), time, diffText];
  });
  const table = $("history-table");
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const h of [t("colDate"), t("colTime"), t("colDiff")]) {
    const th = document.createElement("th");
    th.textContent = h;
    head.append(th);
  }
  const body = table.createTBody();
  for (const r of rows) {
    const tr = body.insertRow();
    for (const c of r) tr.insertCell().textContent = c;
  }
}

function notifyState() {
  const onText = () => (role === "partner" ? t("notifOnPartner") : t("notifOn", { time: state.settings.reminderTime }));
  const subscribed = role === "partner" ? pstate?.hasSubscription : state?.hasSubscription;
  if (!pushSupported) {
    return { text: isIOS && !isStandalone ? t("notifInstall") : t("notifUnsupported"), on: false, button: false };
  }
  if (Notification.permission === "denied") {
    return { text: isIOS ? t("notifBlockedIOS") : t("notifBlocked"), on: false, button: false };
  }
  if (Notification.permission === "granted" && subscribed) return { text: onText(), on: true, button: false };
  return { text: t("notifOff"), on: false, button: true };
}

function renderNotify() {
  const n = notifyState();
  $$(".notify-status").forEach((el) => (el.textContent = n.text));
  $$(".notify-btn").forEach((el) => (el.hidden = !n.button));
  $$(".test-btn").forEach((el) => (el.hidden = !n.on));
  // On the home screen: always for a partner (it's their main setting), only
  // while off for the pill taker (who has it under Skift skema too).
  $("notify-home").hidden = currentView() !== "home" || (role === "pill" && n.on);
  $("notify-settings").hidden = !state;
}

function fillForm(s) {
  const f = $("settings").elements;
  f.startDate.value = s.startDate;
  f.stopDate.value = s.stopDate;
  f.breakDays.value = s.breakDays;
  f.periodOffset.value = s.periodOffset ?? 3;
  f.periodDays.value = s.periodDays ?? 3;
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
    periodOffset: Number(f.periodOffset.value),
    periodDays: Number(f.periodDays.value),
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
  // The menstruation settings only matter when there are pill-free days.
  $$(".period-field").forEach((l) => (l.hidden = !s.breakDays));
  if (!s.breakDays) return (el.textContent = t("previewNoBreak", { n }));
  let text = t("preview", { n, b: s.breakDays, date: fmtDay(addDays(s.stopDate, s.breakDays + 1)) });
  if (s.periodDays >= 1) {
    const from = addDays(s.stopDate, s.periodOffset + 1);
    text += " " + t("previewPeriod", { from: fmtDay(from), to: fmtDay(addDays(from, s.periodDays - 1)) });
  }
  el.textContent = text;
}

// ---------------------------------------------------------------- Actions

async function refresh() {
  try {
    if (role === "pill" && userId) {
      state = await api(`/api/users/${userId}`);
      fillForm(state.settings);
      // The language chosen on this phone also decides the notification language.
      if (state.settings.lang !== lang) savePrefs({ lang }).catch(console.error);
    } else if (role === "partner" && partnerId) {
      pstate = await api(`/api/partners/${partnerId}`);
      if (pstate.lang !== lang) api(`${devicePath()}/prefs`, { method: "PUT", body: { lang } }).catch(console.error);
    }
    showError(null);
  } catch (err) {
    if (err.status === 404 && role === "pill") {
      state = null; // the server doesn't know this phone (e.g. database reset)
      $("settings-msg").textContent = t("needSave");
    } else if (err.status === 404 && role === "partner") {
      pstate = null; // unpaired from the other phone
    } else {
      showError(err);
    }
  }
  if (page === "history") await loadHistory();
  render();
  if (state || pstate?.paired) syncSubscription().catch(console.error);
}

/** Save one or more settings without touching the schedule form. */
async function savePrefs(patch) {
  if (!state) return;
  state = await api(`/api/users/${userId}`, { method: "PUT", body: { ...state.settings, ...patch } });
}

async function loadHistory() {
  try {
    historyData = await api(`${devicePath()}/history?days=${historyRange}`);
  } catch (err) {
    historyData = null;
    showError(err);
  }
}

// If notifications are allowed but the server lost the subscription (or the
// phone issued a new one), send it again.
async function syncSubscription() {
  if (!pushSupported || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const subscribed = role === "partner" ? pstate?.hasSubscription : state?.hasSubscription;
  if (subscribed && localStorage.getItem("pill.endpoint") === sub.endpoint) return;
  await saveSubscription(sub);
  renderNotify();
}

async function saveSubscription(sub) {
  await api(`${devicePath()}/subscription`, { method: "PUT", body: { subscription: sub.toJSON() } });
  localStorage.setItem("pill.endpoint", sub.endpoint);
  if (role === "partner") pstate.hasSubscription = true;
  else state.hasSubscription = true;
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
  await saveSubscription(sub);
  renderNotify();
}

async function setTaken(day, taken, time) {
  state = await api(
    taken ? `/api/users/${userId}/taken` : `/api/users/${userId}/taken?day=${day}`,
    taken ? { method: "POST", body: { day, time } } : { method: "DELETE" },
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

/** Ask "have you taken it?" with the time; resolves to "HH:MM" or null. */
async function confirmTaken(day) {
  const yesterday = day !== state.today.day;
  $("confirm-title").textContent = t(yesterday ? "confirmYesterdayTitle" : "confirmTitle");
  $("confirm-body").textContent = t(yesterday ? "confirmYesterdayBody" : "confirmBody");
  $("taken-time").value = yesterday ? state.settings.reminderTime : nowHHMM();
  const answer = await ask($("confirm-dialog"));
  return answer === "yes" ? $("taken-time").value || nowHHMM() : null;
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
      accessCode: $("settings").elements.accessCode.value.trim(),
    };
    if (daysBetween(body.startDate, body.stopDate) < 0) throw new Error(t("previewInvalid"));
    const id = userId || crypto.randomUUID();
    state = await api(`/api/users/${id}`, { method: "PUT", body });
    if (!userId) {
      userId = id;
      localStorage.setItem("pill.userId", id);
      localStorage.setItem("pill.role", "pill");
    }
    $("settings-msg").textContent = "";
    page = "home";
    spinNext = true;
    render();
    window.scrollTo({ top: 0 });
    syncSubscription().catch(console.error);
  });
}

async function pair(event) {
  event.preventDefault();
  const form = $("pair-form");
  const button = form.querySelector("button[type=submit]");
  await busy(button, async () => {
    const id = partnerId || crypto.randomUUID();
    pstate = await api(`/api/partners/${id}/pair`, {
      method: "POST",
      body: { code: form.elements.code.value.trim(), accessCode: form.elements.accessCode.value.trim(), lang },
    });
    partnerId = id;
    localStorage.setItem("pill.partnerId", id);
    localStorage.setItem("pill.role", "partner");
    form.reset();
    page = "home";
    spinNext = true;
    render();
    window.scrollTo({ top: 0 });
    syncSubscription().catch(console.error);
  });
}

async function unpair() {
  if (!window.confirm(t("unpairConfirm"))) return;
  await api(`/api/partners/${partnerId}`, { method: "DELETE" });
  for (const k of ["pill.partnerId", "pill.role", "pill.endpoint"]) localStorage.removeItem(k);
  partnerId = null;
  pstate = null;
  role = null;
  render();
}

function setLanguage(next) {
  if (next === lang) return;
  lang = next;
  localStorage.setItem("pill.lang", lang);
  render();
  if (role === "pill" && state) savePrefs({ lang }).then(render).catch(showError);
  if (role === "partner" && pstate?.paired) api(`${devicePath()}/prefs`, { method: "PUT", body: { lang } }).catch(showError);
}

async function go(where) {
  if (where === "welcome") {
    role = null; // nothing saved yet: back to choosing who uses this phone
    return render();
  }
  page = where;
  if (where === "home") spinNext = false;
  render();
  window.scrollTo({ top: 0 });
  if (where === "history") {
    historyData = null;
    render();
    await loadHistory();
    render();
  }
}

// ---------------------------------------------------------------- Start

function init() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.error);

  const start = todayLocal();
  fillForm({
    startDate: start,
    stopDate: addDays(start, 20),
    breakDays: 7,
    periodOffset: 3,
    periodDays: 3,
    reminderTime: "20:30",
    morningTime: "09:00",
  });

  $("settings").addEventListener("submit", saveSettings);
  $("settings").addEventListener("input", () => {
    updatePreview();
    $("settings-msg").textContent = "";
  });
  $("pair-form").addEventListener("submit", pair);

  $$("[data-lang]").forEach((b) => b.addEventListener("click", () => setLanguage(b.dataset.lang)));
  $$("[data-role]").forEach((b) =>
    b.addEventListener("click", () => {
      role = b.dataset.role;
      page = "home";
      showError(null);
      render();
      window.scrollTo({ top: 0 });
    }),
  );
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  $$("[data-range]").forEach((b) =>
    b.addEventListener("click", async () => {
      historyRange = Number(b.dataset.range);
      await loadHistory();
      render();
    }),
  );

  $("wheel-center").addEventListener("click", (e) => {
    const take = e.target.closest("[data-take]");
    const undo = e.target.closest("[data-undo]");
    const snoozeBtn = e.target.closest("[data-snooze]");
    if (take) {
      busy(take, async () => {
        const time = await confirmTaken(take.dataset.take);
        if (time) await setTaken(take.dataset.take, true, time);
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
      const time = await confirmTaken(state.yesterday.day);
      if (time) await setTaken(state.yesterday.day, true, time);
    }),
  );
  const spicyBox = $("spicy");
  spicyBox.addEventListener("change", () =>
    busy(spicyBox, async () => {
      await savePrefs({ spicy: spicyBox.checked });
      render();
    }),
  );
  $$(".notify-btn").forEach((b) => b.addEventListener("click", () => busy(b, enableNotifications)));
  $$(".test-btn").forEach((b) =>
    b.addEventListener("click", () =>
      busy(b, async () => {
        await api(`${devicePath()}/test`, { method: "POST" });
        $$(".notify-status").forEach((el) => (el.textContent = t("testSent")));
      }),
    ),
  );

  $("open-settings").addEventListener("click", () => {
    if (state) fillForm(state.settings);
    $("settings-msg").textContent = "";
    go("settings");
  });
  $("back").addEventListener("click", () => (state ? go("home") : go("welcome")));
  const unpairBtn = $("unpair");
  unpairBtn.addEventListener("click", () => busy(unpairBtn, unpair));

  const makeCode = $("make-code");
  makeCode.addEventListener("click", () =>
    busy(makeCode, async () => {
      pairCode = await api(`/api/users/${userId}/pair-code`, { method: "POST" });
      render();
    }),
  );
  const removeBtn = $("remove-partners");
  removeBtn.addEventListener("click", () =>
    busy(removeBtn, async () => {
      if (!window.confirm(t("removePartnersConfirm"))) return;
      state = await api(`/api/users/${userId}/partners`, { method: "DELETE" });
      pairCode = null;
      render();
    }),
  );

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
