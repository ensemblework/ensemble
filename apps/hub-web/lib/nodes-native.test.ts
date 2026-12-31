import assert from "node:assert/strict";
import test from "node:test";

test("the native Nodes view is off until the person turns it on, in this browser only", async () => {
  const store = new Map<string, string>();
  const events: string[] = [];
  Object.assign(globalThis, {
    window: {
      localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
      dispatchEvent: (event: Event) => void events.push(event.type),
    },
  });
  const { nodesNativeOn, setNodesNative, NODES_NATIVE_KEY } = await import("./nodes-native");
  assert.equal(nodesNativeOn(), false, "off by default: the frame");
  setNodesNative(true);
  assert.equal(store.get(NODES_NATIVE_KEY), "1");
  assert.equal(nodesNativeOn(), true);
  setNodesNative(false);
  assert.equal(store.has(NODES_NATIVE_KEY), false);
  assert.equal(nodesNativeOn(), false);
  assert.deepEqual(events, ["ensemble:nodes-native", "ensemble:nodes-native"], "open pages hear each change");
});
