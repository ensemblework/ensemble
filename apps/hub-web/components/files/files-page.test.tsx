import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FileImportSource, FileRecord, FileUsage } from "@ensemble/shared-types";
import { bindToast } from "@/lib/toast-bus";
import { createHash } from "node:crypto";
import { FilesScreen, shortFileName, usageLine } from "./files-screen.js";
import { ImportFromApps } from "./import-from-apps.js";
import { checkUploads, fileRefusal, findDuplicates } from "./use-uploads.js";

Object.defineProperty(globalThis, "self", { configurable: true, value: window });

type Call = { method: string; url: URL; body: unknown; signal?: AbortSignal | null };

const MB = 1024 * 1024;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function record(id: string, filename: string, more: Partial<FileRecord> = {}): FileRecord {
  return {
    id,
    filename,
    mediaType: "application/pdf",
    byteSize: 2 * MB,
    format: filename.split(".").pop() ?? "",
    kind: "pdf",
    sha256: `sha-${id}`,
    textStatus: "ready",
    textCharacters: 1200,
    pageCount: 3,
    warnings: [],
    summary: null,
    source: null,
    hasStyle: false,
    createdAt: "2026-10-10T09:00:00.000Z",
    updatedAt: "2026-10-10T09:00:00.000Z",
    ...more,
  };
}

const HOSTED: FileUsage = { count: 4, bytes: 18 * MB, maxCount: 10, maxBytes: 50 * MB, maxFileBytes: 25 * MB };
const FILES = [
  record("f1", "Lease agreement.pdf"),
  record("f2", "Budget.xlsx", { kind: "sheet", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", source: { app: "google_drive", label: "Google Drive" } }),
  record("f3", "Field notes.txt", { kind: "text", mediaType: "text/plain", byteSize: 4200 }),
];

async function mount(node: React.ReactNode, handle: (call: Call) => unknown, queries: { retry?: number | false; retryDelay?: number } = { retry: false }) {
  const calls: Call[] = [];
  const toasts: Array<{ text: string; tone?: string; action?: { label: string; run: () => void } }> = [];
  bindToast((text, options) => void toasts.push({ text, tone: options?.tone, action: options?.action }));
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url: new URL(String(input), "http://localhost"), body: init?.body ? JSON.parse(String(init.body)) : null, signal: init?.signal };
    calls.push(call);
    const answer = await handle(call);
    if (answer instanceof Response) return answer;
    if (answer !== undefined) return json(answer);
    return json({ error: `not mocked: ${call.method} ${call.url.pathname}` }, 404);
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { ...queries, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return {
    calls,
    toasts,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
      bindToast(null);
    },
  };
}

const text = () => document.body.textContent ?? "";

async function waitFor(check: () => boolean, label: string, timeout = 3000) {
  const until = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${label}; page says: ${text().slice(0, 600)}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }
}

function button(label: RegExp): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find((node) => label.test((node.textContent ?? "").trim()) || label.test(node.getAttribute("aria-label") ?? ""));
  assert.ok(found, `Missing button ${label}; page says: ${text().slice(0, 400)}`);
  return found as HTMLButtonElement;
}

async function click(node: HTMLElement) {
  await act(async () => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function choose(files: File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input, "the upload input is on the page");
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

test("the list shows each file with its kind, size and source, and hosted usage above it", async () => {
  const view = await mount(<FilesScreen />, (call) => (call.url.pathname === "/api/documents" ? { files: FILES, usage: HOSTED } : undefined));
  try {
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f2"]')), "the files");
    const heading = document.querySelector("h1");
    assert.equal(heading?.textContent, "Files");
    assert.ok(heading?.classList.contains("sr-only"), "the shell supplies the visible title");
    const controls = document.querySelector('[role="group"][aria-label="File controls"]')!;
    assert.ok(controls.querySelector('input[type="search"]'));
    assert.ok(controls.contains(button(/^Upload$/)));
    assert.match(document.querySelector('[data-testid="file-usage"]')?.textContent ?? "", /4 of 10 files · 18 MB of 50 MB/);
    const budget = document.querySelector<HTMLAnchorElement>('[data-file-row="f2"]')!;
    assert.equal(budget.getAttribute("href"), "/files/f2");
    assert.match(budget.textContent ?? "", /Budget\.xlsx/);
    assert.match(budget.textContent ?? "", /Excel workbook · 2\.0 MB/);
    assert.match(budget.textContent ?? "", /Google Drive/);
    await click(button(/^Spreadsheet$/));
    assert.equal(document.querySelectorAll("[data-file-row]").length, 1, "the kind chips filter the list");
    await click(button(/^All$/));
    assert.equal(document.querySelectorAll("[data-file-row]").length, 3);
  } finally {
    await view.done();
  }
});

test("each file in the list can be moved to Trash, after the same question the file's screen asks, with Undo", async () => {
  let listed = FILES;
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname === "/api/documents/f2" && call.method === "DELETE") {
      listed = listed.filter((file) => file.id !== "f2");
      return new Response(null, { status: 204 });
    }
    if (call.url.pathname === "/api/deleted/restore") {
      listed = FILES;
      return { restored: 1 };
    }
    if (call.url.pathname === "/api/documents") return { files: listed, usage: HOSTED };
    return undefined;
  });
  try {
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f2"]')), "the files");
    await click(button(/^Delete Budget\.xlsx$/));
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.match(dialog.textContent ?? "", /Move this file to Trash\?/);
    assert.match(dialog.textContent ?? "", /Moves Budget\.xlsx to Trash\./);
    await click(Array.from(dialog.querySelectorAll("button")).find((node) => (node.textContent ?? "").trim() === "Keep it")!);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.ok(!view.calls.some((call) => call.method === "DELETE"), "Keep it deletes nothing");

    await click(button(/^List$/));
    await click(button(/^Delete Budget\.xlsx$/));
    await click(Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((node) => (node.textContent ?? "").trim() === "Move to Trash")!);
    await waitFor(() => view.toasts.some((toast) => toast.text === "Moved Budget.xlsx to Trash."), "the toast");
    await waitFor(() => !document.querySelector('[data-file-row="f2"]'), "the refreshed list");
    assert.equal(document.querySelectorAll("[data-file-row]").length, 2);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    const undo = view.toasts.find((toast) => toast.text === "Moved Budget.xlsx to Trash.")!.action!;
    assert.equal(undo.label, "Undo");
    await act(async () => undo.run());
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f2"]')), "the file back from Trash");
    assert.deepEqual(view.calls.find((call) => call.url.pathname === "/api/deleted/restore")?.body, { kind: "document", id: "f2" });
  } finally {
    await view.done();
  }
});

test("someone who can only view a shared space sees no delete buttons, and the search box has one focus edge", async () => {
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname === "/api/shell") return { user: { id: "u2", name: "Ben Ortiz" }, space: { id: "s1", name: "Mira's space", icon: null, primary: true, shared: { owner: { id: "u1", name: "Mira Chen" }, role: "viewer" } } };
    if (call.url.pathname === "/api/documents") return { files: FILES, usage: HOSTED };
    return undefined;
  });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")) && view.calls.some((call) => call.url.pathname === "/api/shell"), "the files");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    assert.ok(!Array.from(document.querySelectorAll("button")).some((node) => /^Delete /.test(node.getAttribute("aria-label") ?? "")));
    assert.ok(!Array.from(document.querySelectorAll("button")).some((node) => /^(Upload|Add from your apps)$/.test((node.textContent ?? "").trim())), "nothing to add with view-only access");
    await act(async () => {
      const drop = new window.Event("dragenter", { bubbles: true, cancelable: true }) as unknown as DragEvent;
      Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [] } });
      window.dispatchEvent(drop);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(document.querySelector('[data-testid="file-drop-overlay"]'), null, "dropping files is off too");
    for (const type of ["dragover", "drop"]) {
      const event = new window.Event(type, { bubbles: true, cancelable: true }) as unknown as DragEvent;
      Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [], dropEffect: "copy" } });
      await act(async () => void window.dispatchEvent(event));
      assert.equal(event.defaultPrevented, true, `${type}: a dropped file does not open in place of Ensemble`);
    }
    assert.ok(document.querySelector('[aria-label="Search files"]')?.classList.contains("search-line"));
  } finally {
    await view.done();
  }
});

test("usage is hidden where there are no caps (desktop)", async () => {
  assert.equal(usageLine({ count: 40, bytes: 900 * MB, maxCount: null, maxBytes: null, maxFileBytes: 200 * MB }), null);
  const view = await mount(<FilesScreen />, (call) =>
    call.url.pathname === "/api/documents" ? { files: FILES, usage: { count: 3, bytes: 4 * MB, maxCount: null, maxBytes: null, maxFileBytes: 200 * MB } } : undefined,
  );
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")), "the files");
    assert.equal(document.querySelector('[data-testid="file-usage"]'), null);
  } finally {
    await view.done();
  }
});

test("an upload sends the file, shows it as uploaded, and refreshes the list", async () => {
  let listed = FILES;
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") {
      const body = call.body as { filename: string; mediaType: string; dataBase64: string };
      const added = record("f9", body.filename, { kind: "text", mediaType: body.mediaType });
      listed = [added, ...listed];
      return json({ file: added }, 201);
    }
    return { files: listed, usage: HOSTED };
  });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")), "the files");
    await choose([new File(["Planting dates"], "Plan.txt", { type: "text/plain" })]);
    await waitFor(() => document.querySelector("[data-upload-state]")?.getAttribute("data-upload-state") === "done", "the upload to finish");
    const post = view.calls.find((call) => call.method === "POST")!;
    assert.deepEqual(post.body, { filename: "Plan.txt", mediaType: "text/plain", dataBase64: Buffer.from("Planting dates").toString("base64") });
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f9"]')), "the new file in the list");
    assert.deepEqual(view.toasts, [], "the row says it uploaded; no toast repeats it");
  } finally {
    await view.done();
  }
});

test("the server's cap message is shown on the row as it is, and files over the size limit never leave the browser", async () => {
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") return json({ error: "Hosted accounts keep up to 10 files. Delete one to add another." }, 413);
    return { files: FILES, usage: HOSTED };
  });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")), "the files");
    await choose([new File(["x"], "Notes.md", { type: "text/markdown" })]);
    await waitFor(() => document.querySelector("[data-upload-state]")?.getAttribute("data-upload-state") === "failed", "the error");
    assert.match(document.querySelector('[data-upload-state="failed"]')?.textContent ?? "", /Notes\.md.*Hosted accounts keep up to 10 files\. Delete one to add another\./);
    const before = view.calls.filter((call) => call.method === "POST").length;
    const big = new File(["x"], "Scan.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 30 * MB });
    await choose([big]);
    assert.equal(view.calls.filter((call) => call.method === "POST").length, before, "nothing was sent");
    await waitFor(() => /Scan\.pdf.*Over 25 MB, the most one file can be here\./.test(text()), "the refused row");
    assert.deepEqual(view.toasts, [], "each row says what happened; no toast repeats it");
  } finally {
    await view.done();
  }
});

test("upload checks keep within the count and space a hosted account has left", () => {
  const files = [new File(["a"], "a.txt"), new File(["b"], "b.txt"), new File(["c"], "c.txt")];
  const nearlyFull = checkUploads(files, { ...HOSTED, count: 9 });
  assert.deepEqual(nearlyFull.accepted.map((file) => file.name), ["a.txt"]);
  assert.match(nearlyFull.problem ?? "", /Only 1 more file fits/);
  const full = checkUploads(files, { ...HOSTED, count: 10 });
  assert.equal(full.accepted.length, 0);
  assert.match(full.problem ?? "", /Files is full/);
  const desktop = checkUploads(files, { count: 400, bytes: 9e9, maxCount: null, maxBytes: null, maxFileBytes: 500 * MB });
  assert.equal(desktop.accepted.length, 3);
  assert.equal(desktop.problem, null);
});

test("a picked file is a duplicate by its content first, then by its name, and twice in one batch counts once", () => {
  const existing = [record("f1", "Report.pdf", { sha256: "aaa", byteSize: 10 }), record("f2", "Notes.txt", { sha256: "bbb", byteSize: 20 })];
  const picked = [
    { name: "Report copy.pdf", size: 10, sha256: "aaa" },
    { name: "notes.TXT", size: 25, sha256: null },
    { name: "Notes.txt", size: 20, sha256: null },
    { name: "New.csv", size: 5, sha256: "ccc" },
    { name: "New again.csv", size: 5, sha256: "ccc" },
  ];
  const { fresh, duplicates } = findDuplicates(picked, existing);
  assert.deepEqual(fresh.map((item) => item.name), ["New.csv"]);
  assert.deepEqual(duplicates.map((row) => [row.item.name, row.match?.id ?? null, row.same]), [
    ["Report copy.pdf", "f1", "content"],
    ["notes.TXT", "f2", "name"],
    ["Notes.txt", "f2", "content"],
    ["New again.csv", null, "content"],
  ]);
});

test("a long file name keeps its start and its extension", () => {
  assert.equal(shortFileName("Plan.txt"), "Plan.txt");
  const long = shortFileName("Quarterly planning notes for the field team, second draft with comments.docx", 40);
  assert.equal(long.length, 40);
  assert.match(long, /^Quarterly planning.*…comments\.docx$/);
});

test("uploading a file that is already in Files asks first: Skip sends nothing, Replace puts the new version in its place", async () => {
  const sha = createHash("sha256").update("Planting dates").digest("hex");
  const listed = [record("f7", "Plan.txt", { kind: "text", mediaType: "text/plain", byteSize: 14, sha256: sha }), ...FILES];
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname === "/api/documents/f3/content" && call.method === "PUT") return { file: record("f3", "Field notes.txt", { kind: "text", byteSize: 9 }) };
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") return json({ file: record("f9", "x.txt") }, 201);
    return { files: listed, usage: { ...HOSTED, count: 4 } };
  });
  try {
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f7"]')), "the files");
    await choose([new File(["Planting dates"], "Plan copy.txt", { type: "text/plain" })]);
    await waitFor(() => Boolean(document.querySelector('[data-testid="file-duplicates"]')), "the duplicate question");
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /You already have Plan\.txt.*Plan copy\.txt is the same file as Plan\.txt/);
    assert.equal(Array.from(document.querySelectorAll('[role="dialog"] button')).some((node) => node.textContent?.trim() === "Replace"), false, "an exact copy has nothing to replace");
    await click(button(/^Skip it$/));
    assert.ok(!view.calls.some((call) => call.method === "POST"), "Skip uploads nothing");
    assert.match(view.toasts.at(-1)?.text ?? "", /Skipped Plan copy\.txt: it is already in Files\./);

    await choose([new File(["New notes"], "Field notes.txt", { type: "text/plain" })]);
    await waitFor(() => Boolean(document.querySelector('[data-duplicate="name"]')), "the same-name question");
    await click(button(/^Replace$/));
    await waitFor(() => view.calls.some((call) => call.method === "PUT") && document.querySelector("[data-upload-state]")?.getAttribute("data-upload-state") === "done", "the replacement");
    const put = view.calls.find((call) => call.method === "PUT")!;
    assert.deepEqual(put.body, { dataBase64: Buffer.from("New notes").toString("base64"), filename: "Field notes.txt", mediaType: "text/plain" });
    assert.ok(!view.calls.some((call) => call.method === "POST"), "a replacement is not a new file");
  } finally {
    await view.done();
  }
});

const SOURCES: FileImportSource[] = [
  {
    id: "google_drive",
    itemSource: "google_workspace",
    connector: "google_workspace",
    name: "Google Drive",
    logo: "google_drive",
    kind: "file",
    state: "ready",
    message: "Pick any file from your Drive.",
    picker: true,
  },
  {
    id: "gmail",
    itemSource: "google_workspace",
    connector: "google_workspace",
    name: "Gmail attachments",
    logo: "gmail",
    kind: "attachment",
    state: "needs_permission",
    message: "Ensemble needs permission to read your mail before it can bring in attachments.",
    steps: ["Open Settings → Connections → Google Workspace.", "Turn on Gmail.", "Approve the request from Google."],
    action: { label: "Open Google Workspace", href: "/settings?tab=connections&connector=google_workspace" },
  },
  {
    id: "dropbox",
    itemSource: "dropbox",
    connector: "dropbox",
    name: "Dropbox",
    logo: "dropbox",
    kind: "file",
    state: "not_connected",
    message: "Connect Dropbox to bring in files from it.",
    action: { label: "Connect Dropbox", href: "/settings?tab=connections&connector=dropbox" },
  },
];

test("Add from your apps lists each app's state, with plain steps and a way to fix what is missing", async () => {
  const view = await mount(<ImportFromApps open onClose={() => undefined} />, (call) => {
    if (call.url.pathname === "/api/shell") return { user: { name: "Mira Chen" } };
    if (call.url.pathname === "/api/documents/import-sources") return { sources: SOURCES };
    if (call.url.pathname === "/api/app-items/sources") return { sources: [{ id: "google_workspace", name: "Google Workspace", logo: "google_workspace", kinds: ["file", "attachment"], people: false, comments: false }] };
    if (call.url.pathname === "/api/app-items/search") return { items: [], errors: [] };
    return undefined;
  });
  try {
    await waitFor(() => Boolean(document.querySelector('[data-import-source="dropbox"]')), "the sources");
    const gmail = document.querySelector('[data-import-source="gmail"]')!;
    assert.match(gmail.textContent ?? "", /Needs permission/);
    assert.deepEqual(
      Array.from(gmail.querySelectorAll("ol li")).map((item) => item.textContent),
      ["Open Settings → Connections → Google Workspace.", "Turn on Gmail.", "Approve the request from Google."],
    );
    assert.equal(gmail.querySelector("a")?.getAttribute("href"), "/settings?tab=connections&connector=google_workspace");
    assert.match(document.querySelector('[data-import-source="dropbox"]')?.textContent ?? "", /Not connected.*Connect Dropbox to bring in files from it\..*Connect Dropbox/);
    const drive = document.querySelector('[data-import-source="google_drive"]')!;
    assert.ok(!drive.querySelector("[data-import-guidance]"), "a ready app needs no steps");
    assert.match(drive.textContent ?? "", /Pick from Google Drive/);
    await click(button(/^Search available files$/));
    await waitFor(() => Boolean(document.querySelector('[data-testid="app-item-picker"]')), "the app picker");
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Add from Google Drive/);
    await waitFor(() => view.calls.some((call) => call.url.pathname === "/api/app-items/search"), "the picker's search");
    const search = view.calls.find((call) => call.url.pathname === "/api/app-items/search");
    assert.equal(search?.url.searchParams.get("source"), "google_workspace");
    assert.equal(search?.url.searchParams.get("kind"), "file");
  } finally {
    await view.done();
  }
});

test("searching keeps the kind chosen and the kind buttons", async () => {
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    const q = (call.url.searchParams.get("q") ?? "").toLowerCase();
    return { files: FILES.filter((file) => file.filename.toLowerCase().includes(q)), usage: HOSTED };
  });
  try {
    await waitFor(() => document.querySelectorAll("[data-file-row]").length === 3, "the files");
    await click(button(/^Spreadsheet$/));
    await type(document.querySelector<HTMLInputElement>('input[type="search"]')!, "e");
    await waitFor(() => view.calls.some((call) => call.url.searchParams.get("q") === "e"), "the search", 2000);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    assert.equal(button(/^Spreadsheet$/).getAttribute("aria-pressed"), "true", "the kind stays chosen");
    assert.ok(button(/^PDF$/), "every kind button stays");
    assert.deepEqual(Array.from(document.querySelectorAll("[data-file-row]"), (node) => node.getAttribute("data-file-row")), ["f2"]);
    await type(document.querySelector<HTMLInputElement>('input[type="search"]')!, "lease");
    await waitFor(() => Boolean(document.querySelector('[data-testid="files-no-kind"]')), "the empty kind note");
    assert.match(text(), /No spreadsheet files match “lease”/);
    await click(button(/^Show all kinds$/));
    assert.deepEqual(Array.from(document.querySelectorAll("[data-file-row]"), (node) => node.getAttribute("data-file-row")), ["f1"]);
  } finally {
    await view.done();
  }
});

test("when the list fails, the error and Retry show at the first failure, while retries wait", async () => {
  let fail = true;
  const view = await mount(
    <FilesScreen />,
    (call) => {
      if (call.url.pathname !== "/api/documents") return undefined;
      return fail ? json({ error: "Database unavailable" }, 500) : { files: FILES, usage: HOSTED };
    },
    { retry: 3, retryDelay: 60_000 },
  );
  try {
    await waitFor(() => Boolean(document.querySelector("[data-load-error]")), "the error");
    assert.match(text(), /Couldn't load your files/);
    assert.equal(document.querySelector("[data-file-row]"), null);
    fail = false;
    await click(button(/^Retry$/));
    await waitFor(() => document.querySelectorAll("[data-file-row]").length === 3, "the files after Retry");
    assert.equal(document.querySelector("[data-load-error]"), null);
  } finally {
    await view.done();
  }
});

test("empty files and programs are refused before sending, each with its reason on its row", async () => {
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") return json({ file: record("f9", "Plan.md", { kind: "text" }) }, 201);
    return { files: FILES, usage: HOSTED };
  });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")), "the files");
    await choose([new File([], "Blank.txt"), new File(["MZ"], "setup.exe"), new File(["01"], "firmware.bin"), new File(["# Plan"], "Plan.md", { type: "text/markdown" })]);
    await waitFor(() => Boolean(document.querySelector('[data-upload-state="done"]')), "the upload");
    const posts = view.calls.filter((call) => call.method === "POST");
    assert.deepEqual(posts.map((call) => (call.body as { filename: string }).filename), ["Plan.md"], "only the file with something in it was sent");
    const failed = Array.from(document.querySelectorAll('[data-upload-state="failed"]'), (row) => row.textContent ?? "");
    assert.equal(failed.length, 3);
    assert.match(failed[0]!, /Blank\.txt.*empty/);
    assert.match(failed[1]!, /setup\.exe.*\.exe files are programs/);
    assert.match(failed[2]!, /firmware\.bin.*\.bin files are programs/);
    assert.deepEqual(view.toasts, [], "the rows say why; no toast repeats them");
  } finally {
    await view.done();
  }
});

test("a file is refused when empty or a program; other formats, shown or not, are kept", () => {
  assert.match(fileRefusal(new File([], "notes.txt")) ?? "", /empty/);
  assert.match(fileRefusal(new File(["x"], "Setup.EXE")) ?? "", /\.exe files are programs/);
  assert.equal(fileRefusal(new File(["x"], "photos.zip")), null);
  assert.equal(fileRefusal(new File(["x"], "report.pdf")), null);
  const { accepted, refused } = checkUploads([new File([], "a.txt"), new File(["b"], "b.txt")], HOSTED);
  assert.deepEqual(accepted.map((file) => file.name), ["b.txt"]);
  assert.deepEqual(refused.map((row) => row.file.name), ["a.txt"]);
});

test("closing the duplicate question skips the copy and still uploads the rest; files dropped meanwhile join it", async () => {
  const sha = createHash("sha256").update("Planting dates").digest("hex");
  const listed = [record("f7", "Plan.txt", { kind: "text", mediaType: "text/plain", byteSize: 14, sha256: sha }), ...FILES];
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") return json({ file: record(`n-${(call.body as { filename: string }).filename}`, (call.body as { filename: string }).filename, { kind: "text" }) }, 201);
    return { files: listed, usage: { ...HOSTED, count: 4 } };
  });
  try {
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f7"]')), "the files");
    await choose([new File(["Planting dates"], "Plan copy.txt", { type: "text/plain" }), new File(["Seeds"], "Seeds.txt", { type: "text/plain" })]);
    await waitFor(() => Boolean(document.querySelector('[data-testid="file-duplicates"]')), "the duplicate question");
    // A second drop while the question is open joins it instead of replacing the first batch.
    await choose([new File(["Planting dates"], "Plan again.txt", { type: "text/plain" }), new File(["Soil"], "Soil.txt", { type: "text/plain" })]);
    await waitFor(() => document.querySelectorAll("[data-duplicate]").length === 2, "both copies in the question");
    await act(async () => {
      document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => view.calls.filter((call) => call.method === "POST").length === 2, "the other files to upload");
    assert.deepEqual(view.calls.filter((call) => call.method === "POST").map((call) => (call.body as { filename: string }).filename).sort(), ["Seeds.txt", "Soil.txt"]);
    assert.match(view.toasts.at(-1)?.text ?? "", /Skipped 2 files already in Files\./);
  } finally {
    await view.done();
  }
});

test("an upload can be cancelled while it waits or sends, and leaving the screen meanwhile asks first", async () => {
  let release: (() => void) | null = null;
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname !== "/api/documents") return undefined;
    if (call.method === "POST") {
      // The first upload hangs until cancelled; nothing else is sent.
      return new Promise((resolve, reject) => {
        release = () => resolve(json({ file: record("f9", "Big.txt", { kind: "text" }) }, 201));
        call.signal?.addEventListener("abort", () => reject(new DOMException("The upload was cancelled.", "AbortError")));
      });
    }
    return { files: FILES, usage: HOSTED };
  });
  const realConfirm = window.confirm;
  const asked: string[] = [];
  window.confirm = (question?: string) => {
    asked.push(question ?? "");
    return false;
  };
  try {
    await waitFor(() => Boolean(document.querySelector("[data-file-row]")), "the files");
    await choose([new File(["big"], "Big.txt", { type: "text/plain" }), new File(["small"], "Small.txt", { type: "text/plain" })]);
    await waitFor(() => Boolean(document.querySelector('[data-upload-state="uploading"]')), "the first upload to start");
    const link = document.createElement("a");
    link.href = "/today";
    document.body.appendChild(link);
    await click(link);
    link.remove();
    assert.deepEqual(asked, ["Files are still uploading. Leave this screen anyway?"]);
    await click(button(/^Cancel Small\.txt$/));
    assert.match(document.querySelector('[data-upload-state="cancelled"]')?.textContent ?? "", /Small\.txt.*Cancelled/);
    await click(button(/^Cancel Big\.txt$/));
    await waitFor(() => document.querySelectorAll('[data-upload-state="cancelled"]').length === 2, "both cancelled");
    assert.equal(view.calls.filter((call) => call.method === "POST").length, 1, "the waiting file is never sent");
    assert.ok(release, "the first upload was sent");
  } finally {
    window.confirm = realConfirm;
    await view.done();
  }
});

test("Add from your apps lists apps this server has not set up on one line, with the explanation once", async () => {
  const unset = (id: string, name: string): FileImportSource => ({ id, itemSource: id, connector: id, name, logo: id, kind: "file", state: "not_set_up", message: `${name} is not set up on this Ensemble server yet.`, steps: ["Ask whoever runs your Ensemble.", "Then connect."], action: { label: `Open ${name}`, href: `/settings?tab=connections&connector=${id}` } });
  const view = await mount(<ImportFromApps open onClose={() => undefined} />, (call) => {
    if (call.url.pathname === "/api/documents/import-sources") return { sources: [SOURCES[0]!, unset("box", "Box"), unset("onedrive", "OneDrive")] };
    return undefined;
  });
  try {
    await waitFor(() => Boolean(document.querySelector("[data-import-unset]")), "the sources");
    assert.equal(document.querySelectorAll("[data-import-source]").length, 1, "only the app that can be used has a row");
    assert.match(document.querySelector("[data-import-unset]")?.textContent ?? "", /^Not set up on this server: Box, OneDrive/);
    assert.ok(!/is not set up on this Ensemble server yet/.test(text()), "the explanation is not repeated per app");
    assert.ok(document.querySelector('[data-import-unset] [aria-label="About apps that are not set up"]'));
  } finally {
    await view.done();
  }
});

test("an editor in a shared space moves a file to Trash without an Undo, which only the owner can do", async () => {
  let listed = FILES;
  const view = await mount(<FilesScreen />, (call) => {
    if (call.url.pathname === "/api/shell") return { user: { id: "u2", name: "Ben Ortiz" }, space: { id: "s1", name: "Mira's space", icon: null, primary: true, shared: { owner: { id: "u1", name: "Mira Chen" }, role: "editor" } } };
    if (call.url.pathname === "/api/documents/f3" && call.method === "DELETE") {
      listed = listed.filter((file) => file.id !== "f3");
      return new Response(null, { status: 204 });
    }
    if (call.url.pathname === "/api/documents") return { files: listed, usage: HOSTED };
    return undefined;
  });
  try {
    await waitFor(() => Boolean(document.querySelector('[data-file-row="f3"]')) && view.calls.some((call) => call.url.pathname === "/api/shell"), "the files");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    await click(button(/^Delete Field notes\.txt$/));
    await click(Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((node) => (node.textContent ?? "").trim() === "Move to Trash")!);
    await waitFor(() => view.toasts.some((toast) => toast.text === "Moved Field notes.txt to Trash."), "the toast");
    assert.equal(view.toasts.find((toast) => toast.text === "Moved Field notes.txt to Trash.")!.action, undefined);
  } finally {
    await view.done();
  }
});
