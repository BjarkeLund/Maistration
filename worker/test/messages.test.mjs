import { test } from "node:test";
import assert from "node:assert/strict";
import { REMINDER_BODIES, messageFor } from "../src/messages.js";
import { REMINDER_OFFSETS } from "../src/schedule.js";

test("every reminder has its own text in both languages", () => {
  for (const lang of ["da", "en"]) {
    assert.equal(REMINDER_BODIES[lang].length, REMINDER_OFFSETS.length, lang);
  }
});

test("messages escalate and fall back to Danish", () => {
  assert.deepEqual(messageFor("da", "first", 0), { title: "Pille tid!!!!", body: "Tag din pille 💊" });
  assert.equal(messageFor("da", "repeat", 2).body, "Tag den nu!");
  assert.equal(messageFor("da", "repeat", 6).body, "HVAD LAVER DU, VIL DU BLIVE GRAVID?!?!");
  assert.equal(messageFor("xx", "first", 0).title, "Pille tid!!!!");
  assert.equal(messageFor("en", "missed", -1).title, "Did you take yesterday's pill? 🤔");
});
