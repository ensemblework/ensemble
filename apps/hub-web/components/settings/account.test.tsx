import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AskHost } from "../ask-dialog.js";
import { AccountSection, DeleteAccountSection } from "./account.js";
import { hasUnsaved } from "./unsaved.js";

(globalThis as { React?: typeof React }).React = React;
Object.defineProperty(globalThis, "self", { configurable: true, value: window });

const PROFILE = { gender: null, profession: null, organization: null, heardFrom: null };

function typeInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
}

/** `taught`: a handwriting style profile is saved (Settings › Handwriting). */
async function mount(initialPassword = true, danger = false, modules: string | null = null, taught = false) {
  const writes: Array<{ method: string; path: string; body: unknown }> = [];
  let name = "Mira Chen";
  const realFetch = globalThis.fetch;
  let hasPassword = initialPassword;
  let handwritingAi = false;
  const me = () => ({ user: { id: "u1", email: "mira@fieldnote.example", name, emailVerified: true, hasPassword, profile: PROFILE, handwritingAi }, via: "session", spaceId: "u1", modules });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method ?? "GET";
    const reply = (data: unknown) => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
    if (method !== "GET") {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      writes.push({ method, path, body });
      if (path === "/api/auth/profile") {
        name = (body as { name: string }).name;
        return reply({ user: me().user, profile: PROFILE });
      }
      if (path === "/api/auth/me" && (body as { password?: string }).password) hasPassword = true;
      if (path === "/api/auth/me" && typeof (body as { handwritingAi?: boolean }).handwritingAi === "boolean") {
        handwritingAi = (body as { handwritingAi: boolean }).handwritingAi;
        if (!handwritingAi) taught = false;
      }
      return reply({ user: me().user });
    }
    if (path === "/api/auth/me") return reply(me());
    if (path === "/api/shell") return reply({ templateName: "Default", devTools: false });
    if (path === "/api/auth/identities") return reply({ identities: [], providers: [] });
    if (path === "/api/drawings/style") return reply({ profile: taught ? { glyphs: {} } : null, version: taught ? 1 : 0, glyphCount: taught ? 1 : 0, updatedAt: null });
    return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: 0 } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><AskHost />{danger ? <DeleteAccountSection /> : <AccountSection />}</QueryClientProvider>));
  await settle();
  return {
    host,
    writes,
    field: (label: string) => document.querySelector<HTMLInputElement>(`#${CSS.escape(Array.from(document.querySelectorAll("label")).find((node) => node.textContent === label)!.htmlFor)}`)!,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      globalThis.fetch = realFetch;
    },
  };
}

const CSS = { escape: (value: string) => value.replace(/([^a-zA-Z0-9_-])/g, "\\$1") };

test("account deletion is absent from Account and opens a guarded confirmation in the danger section", async () => {
  const account = await mount();
  try { assert.doesNotMatch(account.host.textContent ?? "", /Delete account/); } finally { await account.done(); }
  const danger = await mount(true, true);
  try {
    assert.equal(document.querySelector('[aria-label="Type DELETE to confirm"]'), null);
    await act(async () => [...danger.host.querySelectorAll("button")].find(button => button.textContent === "Delete account…")!.click());
    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Permanently delete account")!;
    assert.ok(confirm.disabled);
    await act(async () => typeInput(document.querySelector<HTMLInputElement>('[aria-label="Type DELETE to confirm"]')!, "DELETE"));
    assert.ok(confirm.disabled, "password is required too");
    assert.equal(danger.writes.length, 0, "opening and typing never delete anything");
  } finally { await danger.done(); }
});

test("changing the password needs it typed twice, shows the rule first, and a double click sends it once", async () => {
  const view = await mount();
  try {
    await act(async () => Array.from(view.host.querySelectorAll("button")).find(button => button.textContent === "Change password")!.click());
    const form = document.querySelector<HTMLFormElement>("[data-password-form]")!;
    assert.match(form.textContent ?? "", /At least 8 characters/);
    assert.ok(form.querySelector('button[aria-label="Show new password"]'), "each field can be shown");
    const submit = () => act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => {
      typeInput(view.field("Current password"), "test-password-only-123");
      typeInput(view.field("New password"), "a-new-password-1");
      typeInput(view.field("Confirm new password"), "a-new-password-2");
    });
    assert.equal(hasUnsaved(), true, "a typed password counts as unsaved");
    await submit();
    assert.match(form.querySelector('[role="alert"]')?.textContent ?? "", /don't match/);
    assert.equal(view.field("Confirm new password").getAttribute("aria-invalid"), "true");
    assert.equal(view.writes.length, 0);

    await act(async () => {
      typeInput(view.field("New password"), "        ");
      typeInput(view.field("Confirm new password"), "        ");
    });
    await submit();
    assert.match(form.querySelector('[role="alert"]')?.textContent ?? "", /only spaces/);
    assert.equal(view.writes.length, 0);

    await act(async () => {
      typeInput(view.field("New password"), "a-new-password-1");
      typeInput(view.field("Confirm new password"), "a-new-password-1");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    assert.deepEqual(view.writes.map((row) => `${row.method} ${row.path}`), ["PATCH /api/auth/me"]);
    assert.deepEqual(view.writes[0]!.body, { password: "a-new-password-1", current: "test-password-only-123" });
    assert.equal(document.querySelector("[data-password-form]"), null, "successful save closes the dialog");
    assert.equal(hasUnsaved(), false);
  } finally {
    await view.done();
  }
});

test("Save profile waits for a change, marks it unsaved, and a double click saves once", async () => {
  const view = await mount();
  try {
    const form = view.host.querySelector<HTMLFormElement>("[data-profile-form]")!;
    const save = Array.from(form.querySelectorAll("button")).find((button) => /Save profile/.test(button.textContent ?? ""))!;
    assert.equal(save.disabled, true, "nothing to save yet");
    const name = form.querySelector<HTMLInputElement>('input[autocomplete="name"]')!;
    await act(async () => typeInput(name, "Mira Chen-Okafor"));
    assert.equal(save.disabled, false);
    assert.equal(hasUnsaved(), true);
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    assert.deepEqual(view.writes.map((row) => `${row.method} ${row.path}`), ["PUT /api/auth/profile"]);
    assert.equal(save.disabled, true, "saved, so nothing is left to save");
    assert.equal(hasUnsaved(), false);
  } finally {
    await view.done();
  }
});

test("a social-only account adds its first password in a dialog and then requires current password", async () => {
  const view = await mount(false);
  try {
    await act(async () => Array.from(view.host.querySelectorAll("button")).find(button => button.textContent === "Add a password")!.click());
    assert.equal(Array.from(document.querySelectorAll("label")).some(label => label.textContent === "Current password"), false);
    await act(async () => { typeInput(view.field("New password"), "a-new-password-1"); typeInput(view.field("Confirm new password"), "a-new-password-1"); });
    await act(async () => document.querySelector<HTMLFormElement>("[data-password-form]")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await settle();
    assert.deepEqual(view.writes[0]!.body, { password: "a-new-password-1" });
    await act(async () => Array.from(view.host.querySelectorAll("button")).find(button => button.textContent === "Change password")!.click());
    assert.ok(view.field("Current password"));
    assert.equal(document.querySelectorAll('[data-password-form] input[type="password"]').length, 3);
  } finally { await view.done(); }
});

test("Settings sign out confirms first and Cancel keeps the session", async () => {
  const view = await mount();
  try {
    assert.doesNotMatch(view.host.textContent!, /Switching back does not delete tasks/);
    await act(async () => [...view.host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Sign out")!.click());
    assert.match(document.querySelector('[role="dialog"]')!.textContent!, /Sign out of Ensemble\?/);
    assert.equal(view.writes.length, 0);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Cancel")!.click());
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(view.writes.length, 0);
  } finally { await view.done(); }
});

test("the handwriting consent shows only with drawings on, starts off, and saves to the account", async () => {
  const label = "Let Ensemble's AI read and learn my handwriting";
  const off = await mount();
  try {
    assert.equal(off.host.querySelector(`[aria-label="${label}"]`), null, "hidden while drawings is off");
  } finally {
    await off.done();
  }
  const view = await mount(true, false, "diagrams,drawings");
  try {
    const toggle = () => view.host.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;
    assert.ok(toggle(), "shown with drawings on");
    assert.equal(toggle().getAttribute("aria-checked"), "false", "off by default");
    await act(async () => toggle().click());
    await settle();
    assert.deepEqual(view.writes.at(-1), { method: "PATCH", path: "/api/auth/me", body: { handwritingAi: true } });
    assert.equal(toggle().getAttribute("aria-checked"), "true");
    await act(async () => toggle().click());
    await settle();
    assert.deepEqual(view.writes.at(-1), { method: "PATCH", path: "/api/auth/me", body: { handwritingAi: false } });
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    assert.equal(document.querySelector('[role="dialog"]'), null, "with no handwriting taught, nothing is asked");
  } finally {
    await view.done();
  }
});

test("turning the handwriting consent off asks first when it deletes taught handwriting", async () => {
  const label = "Let Ensemble's AI read and learn my handwriting";
  const view = await mount(true, false, "drawings", true);
  const toggle = () => view.host.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;
  const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((node) => node.textContent === name);
  try {
    await act(async () => toggle().click());
    await settle();
    assert.equal(toggle().getAttribute("aria-checked"), "true");
    const before = view.writes.length;
    await act(async () => toggle().click());
    await settle();
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Turn off and delete your handwriting\?/);
    await act(async () => button("Cancel")!.click());
    await settle();
    assert.equal(view.writes.length, before, "cancelled: nothing is written");
    assert.equal(toggle().getAttribute("aria-checked"), "true");
    await act(async () => toggle().click());
    await settle();
    await act(async () => button("Turn off and delete")!.click());
    await settle();
    assert.deepEqual(view.writes.at(-1), { method: "PATCH", path: "/api/auth/me", body: { handwritingAi: false } });
    assert.equal(toggle().getAttribute("aria-checked"), "false");
  } finally {
    await view.done();
  }
});
