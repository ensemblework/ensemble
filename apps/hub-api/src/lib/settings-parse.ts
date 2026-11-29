import { DEFAULT_SETTINGS, Settings, type Settings as SettingsType } from "@ensemble/shared-types";

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Stored settings, keeping every field that is still valid. One field in an old or broken shape falls
 * back to its default alone: the next save must not write defaults over everything else. Sections are
 * kept field by field one level down.
 */
export function parseStoredSettings(value: unknown): SettingsType {
  const whole = Settings.safeParse(value ?? {});
  if (whole.success) return whole.data;
  const kept: Plain = {};
  for (const [key, field] of Object.entries(isPlain(value) ? value : {})) {
    if (Settings.safeParse({ [key]: field }).success) kept[key] = field;
    else if (isPlain(field)) kept[key] = Object.fromEntries(Object.entries(field).filter(([inner, part]) => Settings.safeParse({ [key]: { [inner]: part } }).success));
  }
  const parsed = Settings.safeParse(kept);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
