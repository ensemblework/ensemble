import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { setHandwritingAi } from "./handwriting-consent";

/**
 * The handwriting switch against a server whose answers arrive late: a read that left before the write (or while
 * it was on its way) never puts the old value back, and a failed write leaves both caches as they were.
 */
type Shell = { user: { id: string; handwritingAi: boolean } };
type Me = { user: { id: string; name: string; handwritingAi: boolean } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

/** A server holding the switch, whose PATCH answers when the test says so (or fails). */
function server(start: boolean) {
  const state = { on: start, patches: 0 };
  const patch = deferred<void>();
  let fail = false;
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    assert.equal(init?.method, "PATCH");
    state.patches += 1;
    const body = JSON.parse(String(init.body)) as { handwritingAi: boolean };
    await patch.promise;
    if (fail) return new Response(JSON.stringify({ error: "Couldn't save." }), { status: 500, headers: { "content-type": "application/json" } });
    state.on = body.handwritingAi;
    return new Response(JSON.stringify({ user: { id: "acct", name: "Ana", handwritingAi: state.on } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return {
    state,
    answer: () => patch.resolve(),
    failNext: () => (fail = true),
    restore: () => (globalThis.fetch = original),
  };
}

/** A client with both caches loaded, whose reads answer what the server holds when they start, after `late` resolves. */
function clientFor(state: { on: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const late: Array<() => void> = [];
  const read = <T,>(make: (on: boolean) => T) => async () => {
    const seen = state.on;
    const wait = deferred<void>();
    late.push(() => wait.resolve());
    await wait.promise;
    return make(seen);
  };
  const shellFn = read<Shell>((on) => ({ user: { id: "acct", handwritingAi: on } }));
  const meFn = read<Me>((on) => ({ user: { id: "acct", name: "Ana", handwritingAi: on } }));
  client.setQueryData<Shell>(["shell"], { user: { id: "acct", handwritingAi: state.on } });
  client.setQueryData<Me>(["me"], { user: { id: "acct", name: "Ana", handwritingAi: state.on } });
  const fetchAgain = (key: "shell" | "me") => void client.fetchQuery({ queryKey: [key], queryFn: key === "shell" ? shellFn : meFn, staleTime: 0 }).catch(() => {});
  const settle = async () => {
    for (let round = 0; round < 6; round += 1) {
      for (const go of late.splice(0)) go();
      await new Promise((done) => setTimeout(done, 0));
    }
  };
  return { client, fetchAgain, settle };
}

const shellOn = (client: QueryClient) => client.getQueryData<Shell>(["shell"])?.user.handwritingAi;
const meOn = (client: QueryClient) => client.getQueryData<Me>(["me"])?.user.handwritingAi;

describe("the handwriting switch", { concurrency: 1 }, () => {
  test("a shell read already on its way is cancelled, so its old answer never lands after the write", async () => {
    const api = server(false);
    try {
      const { client, fetchAgain, settle } = clientFor(api.state);
      fetchAgain("shell");
      const writing = setHandwritingAi(client, true);
      api.answer();
      await writing;
      assert.equal(shellOn(client), true);
      await settle();
      assert.equal(shellOn(client), true, "the read from before the write was dropped");
      assert.equal(meOn(client), true);
    } finally {
      api.restore();
    }
  });

  test("a shell read that starts while the write is on its way is cancelled too", async () => {
    const api = server(false);
    try {
      const { client, fetchAgain, settle } = clientFor(api.state);
      const writing = setHandwritingAi(client, true);
      await new Promise((done) => setTimeout(done, 0));
      fetchAgain("shell");
      api.answer();
      await writing;
      await settle();
      assert.equal(shellOn(client), true);
      assert.equal(meOn(client), true);
    } finally {
      api.restore();
    }
  });

  test("a read of /api/auth/me on its way is cancelled the same way", async () => {
    const api = server(false);
    try {
      const { client, fetchAgain, settle } = clientFor(api.state);
      fetchAgain("me");
      const writing = setHandwritingAi(client, true);
      await new Promise((done) => setTimeout(done, 0));
      fetchAgain("me");
      api.answer();
      await writing;
      await settle();
      assert.equal(meOn(client), true);
      assert.equal(shellOn(client), true);
    } finally {
      api.restore();
    }
  });

  test("a failed write leaves both as they were and reads them again", async () => {
    const api = server(false);
    try {
      const { client, fetchAgain, settle } = clientFor(api.state);
      fetchAgain("shell");
      api.failNext();
      const writing = setHandwritingAi(client, true);
      api.answer();
      await assert.rejects(writing);
      assert.equal(shellOn(client), false);
      assert.equal(meOn(client), false);
      assert.equal(client.getQueryState(["shell"])?.isInvalidated, true, "read again");
      await settle();
      assert.equal(shellOn(client), false);
      assert.equal(meOn(client), false);
      assert.equal(api.state.patches, 1);
    } finally {
      api.restore();
    }
  });
});
