import assert from "node:assert/strict";
import { test } from "node:test";
import { customToolLines, parseToolAdd, toolAddedLines, type CustomToolView } from "./local-tools.js";

test("ensemble tools add-http takes the name, what it does, the address and headers", () => {
  const read = (path: string) => (path === "schema.json" ? '{"type":"object","properties":{"title":{"type":"string"}}}' : "");
  assert.deepEqual(
    parseToolAdd("http", ["create_ticket", "--description", "Opens a ticket.", "--url", "https://api.example.com/tickets", "--method", "put", "--header", "Authorization: Bearer {{TRACKER_TOKEN}}", "--schema", "@schema.json"], {}, read),
    {
      name: "create_ticket",
      description: "Opens a ticket.",
      inputSchema: { type: "object", properties: { title: { type: "string" } } },
      readOnly: false,
      target: { kind: "http", url: "https://api.example.com/tickets", method: "PUT", headers: { Authorization: "Bearer {{TRACKER_TOKEN}}" } },
    },
  );
  assert.deepEqual(parseToolAdd("http", ["lookup", "--description", "Looks up.", "--url", "https://x.example.com", "--read-only", "--title", "Lookup"]).target, { kind: "http", url: "https://x.example.com", method: "POST" });
});

test("ensemble tools add-script takes the command after --, and an --env value from this shell", () => {
  assert.deepEqual(parseToolAdd("script", ["word_count", "--description", "Counts words.", "--read-only", "--env", "TOKEN", "--cwd", "/tmp", "--", "python3", "count.py"], { TOKEN: "from-shell" }), {
    name: "word_count",
    description: "Counts words.",
    readOnly: true,
    target: { kind: "script", command: "python3", args: ["count.py"], cwd: "/tmp", env: { TOKEN: "from-shell" } },
  });
});

test("ensemble tools add says what is missing or wrong", () => {
  assert.throws(() => parseToolAdd("http", ["x", "--url", "https://a.example.com"]), /--description/);
  assert.throws(() => parseToolAdd("http", ["x", "--description", "d"]), /--url is needed/);
  assert.throws(() => parseToolAdd("http", ["x", "--description", "d", "--url", "https://a", "--header", "NoColon"]), /'Name: value'/);
  assert.throws(() => parseToolAdd("script", ["x", "--description", "d"]), /Usage/);
  assert.throws(() => parseToolAdd("script", ["x", "--description", "d", "--url", "https://a", "--", "y"]), /Unknown option --url/);
  assert.throws(() => parseToolAdd("script", ["x", "--description", "d", "--env", "MISSING", "--", "y"], {}), /MISSING is not set in this shell/);
  assert.throws(() => parseToolAdd("http", ["x", "--description", "d", "--url", "https://a", "--schema", "not json"]), /JSON/i);
});

test("the list and the added message say what each tool does, and how its secret is used", () => {
  const tool: CustomToolView = { id: "create-ticket-a1b2c3", name: "create_ticket", description: "Opens a ticket.", readOnly: false, status: "ready", target: { kind: "http", url: "https://api.example.com/tickets", method: "POST", headers: ["Authorization"], secret: "TRACKER_TOKEN" } } as CustomToolView;
  assert.deepEqual(customToolLines(tool), ["create_ticket\tchanges\tready\tPOST https://api.example.com/tickets (with TRACKER_TOKEN)"]);
  const added = toolAddedLines(tool).join("\n");
  assert.match(added, /ensemble secrets allow TRACKER_TOKEN <origin>/);
  assert.match(added, /asks you before each call/);
  const broken = { ...tool, status: "error", error: "Its program was not found." } as CustomToolView;
  assert.deepEqual(customToolLines(broken)[1], "  Its program was not found.");
});
