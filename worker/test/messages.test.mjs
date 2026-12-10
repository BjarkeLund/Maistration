import { test } from "node:test";
import assert from "node:assert/strict";
import { SPICY_BODIES, messageFor } from "../src/messages.js";
import { REMINDER_OFFSETS } from "../src/schedule.js";

test("every reminder has its own text in both languages", () => {
  for (const lang of ["da", "en"]) {
    assert.equal(SPICY_BODIES[lang].length, REMINDER_OFFSETS.length, lang);
  }
});

test("spicy texts escalate", () => {
  assert.deepEqual(messageFor("da", "first", 0), { title: "Pille tid!!!!", body: "Tag din pille" });
  assert.equal(messageFor("da", "repeat", 1).body, "TAG PILLEN!");
  assert.equal(messageFor("da", "repeat", 16).body.startsWith("Æd lort"), true);
  assert.match(messageFor("da", "missed", -1).title, /!!!VIGTIG!!!!.*Tog du pillen igår\?$/);
});

test("mild texts when spicy is off", () => {
  assert.equal(messageFor("da", "first", 0, false).title, "Husk din pille;D");
  assert.equal(messageFor("da", "repeat", 9, false).title, "Husk din pille;D");
  assert.equal(messageFor("da", "missed", -1, false).title, "Tog du pillen i går?");
});

test("new pack message, and unknown language falls back to Danish", () => {
  assert.deepEqual(messageFor("xx", "newpack", -1), { title: "Husk ny pakke i dag", body: "Du starter ny pakke i dag" });
});
