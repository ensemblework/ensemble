import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "@ensemble/shared-types";
import { parseStoredSettings } from "./settings-parse.js";

test("one field stored in an old shape falls back alone; everything else the person set is kept", () => {
  const stored = {
    appearance: { theme: "light", accent: 42 },
    timezone: "Europe/Lisbon",
    quietHours: "22:00-07:00",
    email: "mira@fieldnote.example",
  };
  const settings = parseStoredSettings(stored);
  assert.equal(settings.timezone, "Europe/Lisbon");
  assert.equal(settings.email, "mira@fieldnote.example");
  assert.equal(settings.appearance.theme, "light", "a valid field in a section with a broken one is kept");
  assert.deepEqual(settings.quietHours, DEFAULT_SETTINGS.quietHours, "the broken section takes its default");
});

test("valid settings parse as they are, and nothing stored is the defaults", () => {
  assert.deepEqual(parseStoredSettings({}), DEFAULT_SETTINGS);
  assert.deepEqual(parseStoredSettings(null), DEFAULT_SETTINGS);
  assert.equal(parseStoredSettings({ timezone: "UTC" }).timezone, "UTC");
});
