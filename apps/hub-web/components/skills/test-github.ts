/** Test helpers for the Skills page: a fetch that answers GitHub from recorded repositories and the Hub API from a stub. */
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
