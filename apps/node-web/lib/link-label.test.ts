import assert from "node:assert/strict";
import test from "node:test";
import { linkLabel } from "./link-label";

test("GitHub pull requests, issues, commits and repositories read as GitHub does", () => {
  assert.deepEqual(linkLabel("https://github.com/ensemblework/ensemble/pull/335"), { kind: "github", site: "github.com", label: "ensemblework/ensemble #335" });
  assert.equal(linkLabel("https://github.com/ensemblework/ensemble/issues/322#issuecomment-1")?.label, "ensemblework/ensemble #322");
  assert.equal(linkLabel("https://github.com/stablyai/orca/commit/0123456789abcdef")?.label, "stablyai/orca@0123456");
  assert.equal(linkLabel("https://www.github.com/stablyai/orca")?.label, "stablyai/orca");
});

test("other links show their site and a short path; anything not http(s) is left alone", () => {
  assert.deepEqual(linkLabel("https://www.example.com/"), { kind: "web", site: "example.com", label: "example.com" });
  assert.equal(linkLabel("https://docs.example.com/guides/a-very-long-path/that-keeps-going/on")?.label, "docs.example.com/guides/a-very-long-path/tha…");
  assert.equal(linkLabel("mailto:mira@example.com"), null);
  assert.equal(linkLabel("not a url"), null);
});
