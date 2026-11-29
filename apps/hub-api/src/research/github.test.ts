/**
 * hub_github_repo (research/github.ts): a public GitHub repository's facts and licence from GitHub's API, without
 * a sign-in, and what GitHub's hourly limit means when it is reached. GitHub is faked; no network, no database.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import "../runtime/test-env.js";
import { fakeNetwork, json, type FakeNetwork } from "./testing.js";

const { researchTools } = await import("../assistant/tools/research.js");
const { parseRepo } = await import("./github.js");
const { ToolBlockedError } = await import("../assistant/types.js");

const tool = researchTools.find((entry) => entry.name === "hub_github_repo")!;
const read = (repo: string) => tool.run({} as never, tool.input.parse({ repo }));

let network: FakeNetwork | null = null;
afterEach(() => network?.restore());

const REPO = {
  full_name: "Dao-AILab/flash-attention",
  html_url: "https://github.com/Dao-AILab/flash-attention",
  description: "Fast and memory-efficient exact attention",
  stargazers_count: 25357,
  forks_count: 3253,
  open_issues_count: 1440,
  default_branch: "main",
  pushed_at: "2026-11-29T18:17:53Z",
  archived: false,
  fork: false,
  language: "Python",
  topics: [],
  homepage: "",
  license: { key: "bsd-3-clause", name: "BSD 3-Clause \"New\" or \"Revised\" License", spdx_id: "BSD-3-Clause" },
};

test("a repository is named as people write it: owner/name, a link, a clone address", () => {
  const cases: Array<[string, string | null]> = [
    ["Dao-AILab/flash-attention", "Dao-AILab/flash-attention"],
    ["https://github.com/Dao-AILab/flash-attention", "Dao-AILab/flash-attention"],
    ["github.com/Dao-AILab/flash-attention/tree/main/hopper", "Dao-AILab/flash-attention"],
    ["https://github.com/Dao-AILab/flash-attention.git", "Dao-AILab/flash-attention"],
    ["git@github.com:Dao-AILab/flash-attention.git", "Dao-AILab/flash-attention"],
    ["../../user", null],
    ["https://gitlab.com/a/b", null],
    ["flash-attention", null],
  ];
  for (const [input, expected] of cases) assert.equal(parseRepo(input), expected, input);
});

test("stars, description, default branch, last push and the licence's SPDX id, with GitHub's own link", async () => {
  network = fakeNetwork([{ at: "api.github.com/repos/Dao-AILab/flash-attention", replies: [json(REPO, 200, { "x-ratelimit-remaining": "57", "x-ratelimit-limit": "60" })] }]);
  const result = await read("https://github.com/Dao-AILab/flash-attention");
  const { repo } = result.data as { repo: Record<string, unknown> };
  assert.deepEqual(
    [repo.fullName, repo.url, repo.stars, repo.description, repo.defaultBranch, repo.pushedAt, repo.license, repo.licenseName, repo.archived],
    ["Dao-AILab/flash-attention", "https://github.com/Dao-AILab/flash-attention", 25357, "Fast and memory-efficient exact attention", "main", "2026-11-29T18:17:53Z", "BSD-3-Clause", REPO.license.name, false],
  );
  assert.match(result.summary, /Dao-AILab\/flash-attention: 25357 stars, licence BSD-3-Clause/);
  assert.equal(network.seen[0]!.hostname, "api.github.com");
  assert.equal(network.seen.length, 1);
});

test("no licence file, or one GitHub cannot name, is said plainly rather than guessed", async () => {
  network = fakeNetwork([
    { at: "api.github.com/repos/a/none", replies: [json({ ...REPO, full_name: "a/none", html_url: "https://github.com/a/none", license: null })] },
    { at: "api.github.com/repos/a/custom", replies: [json({ ...REPO, full_name: "a/custom", html_url: "https://github.com/a/custom", license: { key: "other", name: "Other", spdx_id: "NOASSERTION" } })] },
  ]);
  const none = (await read("a/none")).data as { repo: { license: string | null; licenseNote: string } };
  assert.equal(none.repo.license, null);
  assert.match(none.repo.licenseNote, /no licence file/i);
  const custom = (await read("a/custom")).data as { repo: { license: string | null; licenseNote: string } };
  assert.equal(custom.repo.license, null);
  assert.match(custom.repo.licenseNote, /NOASSERTION/);
});

test("GitHub's hourly limit without a sign-in, a missing repository and a text that names none are refused with what to do", async () => {
  network = fakeNetwork([
    { at: "api.github.com/repos/a/limited", replies: [json({ message: "API rate limit exceeded for 203.0.113.9." }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": "1795977771" })] },
    { at: "api.github.com/repos/a/gone", replies: [json({ message: "Not Found" }, 404)] },
  ]);
  await assert.rejects(read("a/limited"), (error: unknown) => {
    assert.ok(error instanceof ToolBlockedError);
    assert.match(error.message, /GitHub's limit of 60 requests an hour without a sign-in is used up until 18:42 UTC on 2026-11-29/);
    assert.match(String(error.remedy), /github\.com\/a\/limited/);
    return true;
  });
  assert.equal(network.hits("api.github.com/repos/a/limited").length, 1, "a used-up limit is not tried again");
  await assert.rejects(read("a/gone"), /GitHub has no public repository a\/gone/);
  await assert.rejects(read("not a repo"), /owner\/name/);
  assert.equal(tool.isWrite, false);
  assert.match(tool.description, /60 requests an hour/);
});
