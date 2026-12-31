import assert from "node:assert/strict";
import test from "node:test";
import { changedFilesOf, fileLabel, folderOf, middleTruncate } from "./file-changes";

test("a files message reads as the phone app reads it: edited, new or deleted, with counts when sent", () => {
  const files = changedFilesOf({
    sources: [
      { fileId: "a", path: "apps/web/pricing.tsx", folder: "site", added: 12, removed: 4 },
      { fileId: "b", path: "apps/web/yearly.tsx", folder: "site", created: true, added: 30 },
      { fileId: "c", path: "notes.md", folder: "site", status: "added" },
      { fileId: "d", path: "old.tsx", folder: "site", deleted: true },
      { path: "" },
      "nonsense",
    ],
  });
  assert.deepEqual(files.map((file) => [file.key, file.status, file.added, file.removed]), [["a", "edited", 12, 4], ["b", "created", 30, undefined], ["c", "created", undefined, undefined], ["d", "deleted", undefined, undefined]]);
  assert.equal(folderOf(files[2]!), "site", "a bare name takes the folder it was given");
  assert.deepEqual(changedFilesOf(null), []);
});

test("a file's row says everything, and long folders keep both ends", () => {
  assert.equal(fileLabel({ key: "a", path: "apps/web/pricing.tsx", status: "created", added: 1, removed: 0 }), "Open pricing.tsx in apps/web, new, 1 line added, 0 removed");
  assert.equal(fileLabel({ key: "b", path: "old.tsx", folder: "site", status: "deleted" }), "Open old.tsx in site, deleted");
  assert.equal(middleTruncate("apps/web/components/chat/plans", 20), "apps/web/c…hat/plans");
  assert.equal(middleTruncate("apps/web", 20), "apps/web");
  assert.equal(middleTruncate("apps/web/components/chat/plans", 20).length, 20);
});
