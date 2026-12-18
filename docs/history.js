"use strict";

// History chart: one dot per pill day at the time the pill was taken
// (later times higher up), a dashed line at the reminder time, and a red ×
// in the strip along the top for days that were never marked as taken.
// Tap or hover anywhere on the chart to read the nearest day.
//
// data = { reminderTime: "HH:MM", from, to, days: [{ day, time: "HH:MM"|null, missed }] }
window.HistoryChart = (() => {
  const COLOR = { taken: "#2f6b5a", missed: "#c0392b", grid: "#ece7e0", muted: "#6f6860", surface: "#ffffff" };
  const H = 240;
  const M = { l: 44, r: 10, t: 30, b: 28 };

  const pad = (n) => String(n).padStart(2, "0");
  const toMinutes = (s) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  const fmtMinutes = (m) => {
    const w = ((m % 1440) + 1440) % 1440;
    return `${pad(Math.floor(w / 60))}:${pad(w % 60)}`;
  };
  const daysBetween = (a, b) =>
    Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

  // A pill taken just after midnight belongs after the evening, not before it.
  function normalize(m, reminder) {
    if (m < reminder - 720) return m + 1440;
    if (m > reminder + 720) return m - 1440;
    return m;
  }

  /** Points with minutes, plus summary figures for the stat tiles. */
  function prepare(data) {
    const reminder = toMinutes(data.reminderTime);
    const points = data.days.map((d) => ({ ...d, m: d.time ? normalize(toMinutes(d.time), reminder) : null }));
    const takenMinutes = points.filter((p) => p.m !== null).map((p) => p.m).sort((a, b) => a - b);
    const counted = points.filter((p) => p.m !== null || p.missed); // today without a time isn't counted yet
    const mid = Math.floor(takenMinutes.length / 2);
    const median = takenMinutes.length
      ? takenMinutes.length % 2
        ? takenMinutes[mid]
        : Math.round((takenMinutes[mid - 1] + takenMinutes[mid]) / 2)
      : null;
    const onTime = takenMinutes.filter((m) => m - reminder <= 30).length;
    return {
      reminder,
      points,
      summary: {
        taken: takenMinutes.length,
        total: counted.length,
        median: median === null ? null : fmtMinutes(median),
        onTimePct: takenMinutes.length ? Math.round((onTime / takenMinutes.length) * 100) : null,
      },
    };
  }

  function render(container, data, { t, fmtDate, fmtTick }) {
    const { reminder, points } = prepare(data);
    const W = Math.max(280, container.clientWidth || 320);
    const pw = W - M.l - M.r;
    const ph = H - M.t - M.b;
    const n = daysBetween(data.from, data.to) + 1;

    const times = points.filter((p) => p.m !== null).map((p) => p.m);
    let lo = Math.floor((Math.min(reminder, ...times) - 30) / 30) * 30;
    let hi = Math.ceil((Math.max(reminder, ...times) + 30) / 30) * 30;
    if (hi - lo < 120) {
      lo = Math.floor(((hi + lo) / 2 - 60) / 30) * 30;
      hi = lo + 120;
    }
    const step = hi - lo > 240 ? 60 : 30;
    const x = (day) => M.l + ((daysBetween(data.from, day) + 0.5) / n) * pw;
    const y = (m) => M.t + ((hi - m) / (hi - lo)) * ph;

    let svg = "";
    // Horizontal gridlines with time labels.
    for (let g = Math.ceil(lo / step) * step; g <= hi; g += step) {
      svg += `<line x1="${M.l}" x2="${W - M.r}" y1="${y(g)}" y2="${y(g)}" stroke="${COLOR.grid}" stroke-width="1"/>`;
      svg += `<text x="${M.l - 6}" y="${y(g)}" dy="0.35em" text-anchor="end" class="tick">${fmtMinutes(g)}</text>`;
    }
    // Date labels: about every week (every two weeks for longer ranges), ending today.
    const every = n > 45 ? 14 : 7;
    for (let i = n - 1; i >= 0; i -= every) {
      const day = addDays(data.from, i);
      svg += `<text x="${x(day)}" y="${H - 8}" text-anchor="middle" class="tick">${fmtTick(day)}</text>`;
    }
    // Reminder time: dashed reference line (named in the key below the chart).
    const ry = y(reminder);
    svg += `<line x1="${M.l}" x2="${W - M.r}" y1="${ry}" y2="${ry}" stroke="${COLOR.muted}" stroke-width="1.5" stroke-dasharray="6 4"/>`;
    // Crosshair (moved on hover).
    svg += `<line class="crosshair" x1="0" x2="0" y1="${M.t - 18}" y2="${M.t + ph}" stroke="${COLOR.muted}" stroke-width="1" opacity="0"/>`;
    // Missed days: red × in the strip above the plot.
    const sy = M.t - 14;
    for (const p of points.filter((q) => q.missed)) {
      const cx = x(p.day);
      svg += `<path d="M${cx - 4} ${sy - 4} L${cx + 4} ${sy + 4} M${cx + 4} ${sy - 4} L${cx - 4} ${sy + 4}" stroke="${COLOR.missed}" stroke-width="2" stroke-linecap="round"/>`;
    }
    // Taken: dots with a surface-coloured ring.
    const r = n > 45 ? 3.5 : 4.5;
    for (const p of points.filter((q) => q.m !== null)) {
      svg += `<circle cx="${x(p.day)}" cy="${y(p.m)}" r="${r}" fill="${COLOR.taken}" stroke="${COLOR.surface}" stroke-width="2"/>`;
    }
    // One overlay catches the pointer; the nearest pill day is shown.
    svg += `<rect class="hit" x="${M.l}" y="0" width="${pw}" height="${H}" fill="transparent"/>`;

    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${t("historyTitle")}">${svg}</svg><div class="chart-tip" hidden></div>`;
    container.tabIndex = 0;

    const svgEl = container.querySelector("svg");
    const cross = container.querySelector(".crosshair");
    const tip = container.querySelector(".chart-tip");
    let active = -1;

    function show(i) {
      if (i < 0 || i >= points.length) return;
      active = i;
      const p = points[i];
      const cx = x(p.day);
      cross.setAttribute("x1", cx);
      cross.setAttribute("x2", cx);
      cross.setAttribute("opacity", "0.6");
      tip.replaceChildren();
      const value = document.createElement("strong");
      const date = document.createElement("span");
      const note = document.createElement("span");
      date.textContent = fmtDate(p.day);
      if (p.m !== null) {
        value.textContent = `${t("keyTaken")} ${fmtMinutes(p.m)}`;
        const diff = p.m - reminder;
        note.textContent =
          diff === 0 ? t("onReminder") : diff > 0 ? t("minutesAfter", { n: diff }) : t("minutesBefore", { n: -diff });
      } else {
        value.textContent = p.missed ? t("keyMissed") : t("openToday");
      }
      tip.append(value, date, note);
      tip.hidden = false;
      const scale = svgEl.getBoundingClientRect().width / W;
      const left = Math.min(Math.max(cx * scale - tip.offsetWidth / 2, 0), container.clientWidth - tip.offsetWidth);
      tip.style.left = `${left}px`;
    }
    function hide() {
      active = -1;
      tip.hidden = true;
      cross.setAttribute("opacity", "0");
    }
    function nearest(clientX) {
      const rect = svgEl.getBoundingClientRect();
      const vx = ((clientX - rect.left) / rect.width) * W;
      let best = -1;
      let bestDist = Infinity;
      points.forEach((p, i) => {
        const d = Math.abs(x(p.day) - vx);
        if (d < bestDist) [best, bestDist] = [i, d];
      });
      return best;
    }

    const hit = container.querySelector(".hit");
    hit.addEventListener("pointermove", (e) => show(nearest(e.clientX)));
    hit.addEventListener("pointerdown", (e) => show(nearest(e.clientX)));
    hit.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") hide();
    });
    container.onkeydown = (e) => {
      if (e.key === "ArrowRight") show(Math.min(points.length - 1, active + 1));
      if (e.key === "ArrowLeft") show(Math.max(0, active < 0 ? points.length - 1 : active - 1));
      if (e.key === "Escape") hide();
    };
    container.onblur = hide;
  }

  function addDays(day, k) {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + k);
    return d.toISOString().slice(0, 10);
  }

  return { render, prepare, fmtMinutes };
})();
