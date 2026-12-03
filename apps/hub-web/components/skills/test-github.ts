/** Test helpers for the Skills page: a fetch that answers GitHub from recorded repositories and the Hub API from a stub. */
import { compareSave, saveObject, type SaveObject } from "@ensemble/shared-types/save-merge";
import type { SkillRecord } from "@/lib/api";
import { fakeGithub, repoOf, type FakeGithub, type Fixture } from "../../../../packages/skill-library/src/fixtures.js";

export { fakeGithub, repoOf, type FakeGithub, type Fixture };

export type ApiCall = { method: string; path: string; body: unknown };

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Replaces `fetch`: GitHub's API and raw files go to `github` (a recorded GitHub), every Hub API request
 * to `api` (unanswered: an empty object). Returns the Hub calls and a restore.
 */
export function stubFetch(api: (call: ApiCall) => Response | undefined, github?: FakeGithub) {
  const calls: ApiCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (/^https:\/\/(?:api\.github\.com|raw\.githubusercontent\.com)\//.test(url)) {
      if (!github) return new Response("Not Found", { status: 404 });
      const routed = url.replace("https://api.github.com", github.api).replace("https://raw.githubusercontent.com", github.raw);
      return github.fetch(routed, init as { headers?: Record<string, string> });
    }
    const call = { method: init?.method ?? "GET", path: url.replace(/^.*?\/api\//, "/api/"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return api(call) ?? json({});
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

/**
 * One skill on a fake Hub API, kept like hub-api's `routes/skills.ts`: `GET /api/skills/:id` reads it with its
 * versions, and a `PATCH` is compared with its `_base` (`compareSave`: 409 `SAVE_CONFLICT` when the text
 * changed since and yours is another) and answers without versions. `set` changes it as a restore, an update
 * or another tab would, and returns it with its versions. Every change moves `updatedAt` on.
 */
export function skillServer(initial: SkillRecord) {
  let clock = Date.parse("2026-12-03T09:00:00Z");
  let skill: SkillRecord = { ...initial, updatedAt: new Date(clock).toISOString() };
  /** The 409s sent. */
  const conflicts: unknown[] = [];
  const set = (change: Partial<SkillRecord>): SkillRecord => {
    const at = new Date((clock += 1000)).toISOString();
    const edit = change.body !== undefined && change.body !== skill.body;
    const version = edit ? skill.version + 1 : skill.version;
    skill = {
      ...skill, ...change, version, updatedAt: at,
      versions: edit ? [{ id: `v${version}`, version, note: "edited", createdAt: at, body: change.body! }, ...skill.versions] : skill.versions,
    };
    return skill;
  };
  return {
    get skill() { return skill; },
    set,
    conflicts,
    answer(call: ApiCall): Response | undefined {
      if (call.path !== `/api/skills/${skill.id}`) return undefined;
      if (call.method === "GET") return json({ skill });
      if (call.method !== "PATCH") return undefined;
      const { _base, ...wanted } = call.body as SaveObject;
      const result = saveObject(_base) ? compareSave(_base, skill as unknown as SaveObject, wanted) : { patch: wanted, conflicts: [] };
      if (result.conflicts.length) {
        conflicts.push(call.body);
        return json({ error: "This changed in another place. Choose which version to save.", code: "SAVE_CONFLICT", current: skill, patch: result.patch, conflicts: result.conflicts }, 409);
      }
      const { versions: _versions, ...row } = set(result.patch as Partial<SkillRecord>);
      return json({ skill: row });
    },
  };
}
