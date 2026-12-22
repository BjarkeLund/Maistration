"use strict";

// Draws the cycle wheel as SVG. The pointer is fixed at the top and the wheel
// turns so that today's day sits right under it.
//
// model = {
//   length:   days in one cycle,
//   types:    one of "pill" | "break" (pill-free) | "period" | "ovu" per day,
//   todayIdx: today's day in the cycle (0-based), or -1 before the first pill,
//   runs:     [{ start, end, text, short }] labels written along the ring,
// }
window.CycleWheel = (() => {
  const C = 200;
  const R_OUT = 152;
  const R_IN = 110;
  const R_TEXT = R_OUT + 19; // labels run just outside the ring
  const POINTER_HALF_WIDTH = 7; // degrees around the top kept free for the pointer
  const COLORS = { pill: "#6f9fd8", break: "#d9c3a3", period: "#e05a6c", ovu: "#3e9f6d" };
  const PAST = { pill: "#c3d6ee", break: "#ede3d4", period: "#f2b8c0", ovu: "#acd9c0" };
  const CHAR_WIDTH = 7.2; // rough width of one 13px label character

  let animation = 0;

  const fx = (n) => n.toFixed(2);
  const point = (deg, r) => {
    const a = (deg * Math.PI) / 180;
    return [C + r * Math.sin(a), C - r * Math.cos(a)];
  };
  const normalize = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;
  const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function segment(a1, a2, r1, r2) {
    const large = a2 - a1 > 180 ? 1 : 0;
    const [x1, y1] = point(a1, r2);
    const [x2, y2] = point(a2, r2);
    const [x3, y3] = point(a2, r1);
    const [x4, y4] = point(a1, r1);
    return `M${fx(x1)} ${fx(y1)}A${r2} ${r2} 0 ${large} 1 ${fx(x2)} ${fx(y2)}L${fx(x3)} ${fx(y3)}A${r1} ${r1} 0 ${large} 0 ${fx(x4)} ${fx(y4)}Z`;
  }

  // Path for curved text. On the lower half it runs the other way round so
  // the text isn't upside down.
  function textArc(a1, a2, r, reverse) {
    const large = a2 - a1 > 180 ? 1 : 0;
    const [from, to, sweep] = reverse ? [a2, a1, 0] : [a1, a2, 1];
    const [x1, y1] = point(from, r);
    const [x2, y2] = point(to, r);
    return `M${fx(x1)} ${fx(y1)}A${r} ${r} 0 ${large} ${sweep} ${fx(x2)} ${fx(y2)}`;
  }

  function draw(svg, model, rotation) {
    const step = 360 / model.length;
    const gap = Math.min(1.4, step * 0.18);
    let out = "";

    model.types.forEach((type, i) => {
      const isToday = i === model.todayIdx;
      const past = i < model.todayIdx;
      const a1 = rotation + i * step + gap / 2;
      const a2 = rotation + (i + 1) * step - gap / 2;
      const fill = past ? PAST[type] : COLORS[type];
      out += `<path d="${segment(a1, a2, isToday ? R_IN - 4 : R_IN, isToday ? R_OUT + 6 : R_OUT)}" fill="${fill}"${isToday ? ' class="today-seg"' : ""}/>`;
    });

    model.runs.forEach((run, k) => {
      if (!run.text) return;
      const a1 = rotation + run.start * step;
      const a2 = rotation + (run.end + 1) * step;
      // Labels may be a bit wider than their stretch of the ring.
      const room = R_TEXT * ((a2 - a1) * Math.PI) / 180 + 24;
      const text = [run.text, run.short].find((t) => t && t.length * CHAR_WIDTH <= room);
      if (!text) return;
      const mid = normalize((a1 + a2) / 2);
      const halfDeg = ((text.length * CHAR_WIDTH) / 2 / R_TEXT) * (180 / Math.PI);
      if (Math.abs(mid) - halfDeg < POINTER_HALF_WIDTH) return; // would run under the pointer
      const reverse = Math.abs(mid) > 90;
      // Give the text path some extra length so wide labels aren't cut off.
      const pad = Math.max(0, halfDeg - (a2 - a1) / 2) + 2;
      out += `<path id="wheel-arc-${k}" d="${textArc(a1 - pad, a2 + pad, R_TEXT, reverse)}" fill="none"/>`;
      out += `<text class="wheel-label ${run.type}" dy="0.35em"><textPath href="#wheel-arc-${k}" startOffset="50%" text-anchor="middle">${escape(text)}</textPath></text>`;
    });

    out += `<path class="wheel-pointer" d="M${C - 12} 14 L${C + 12} 14 L${C} 38 Z"/>`;
    svg.innerHTML = out;
  }

  /** Draw the wheel; with spin, it turns into place first. */
  function render(svg, model, { spin = false } = {}) {
    const step = 360 / model.length;
    const target = -(Math.max(model.todayIdx, 0) + 0.5) * step;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = ++animation;
    if (!spin || reduceMotion) return draw(svg, model, target);

    const from = target - 320;
    const duration = 1600;
    const t0 = performance.now();
    const frame = (now) => {
      if (id !== animation) return;
      const t = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      draw(svg, model, from + (target - from) * eased);
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  return { render };
})();
