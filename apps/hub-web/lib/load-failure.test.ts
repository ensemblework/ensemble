import assert from "node:assert/strict";
import test from "node:test";
import { MODULE_DENIED } from "@ensemble/shared-types/modules";
import { ApiError } from "./api.js";
import { describeLoadFailure, loadFailureKind } from "./load-failure.js";

test("a load failure tells offline from a server error", () => {
  assert.equal(loadFailureKind(new ApiError("Ensemble can't reach its server right now.", 0)), "offline");
  assert.equal(loadFailureKind(new ApiError("Ensemble can't reach its server right now.", 503)), "server");
  assert.equal(loadFailureKind(new ApiError("Something went wrong on the Hub.", 500)), "server");
  assert.equal(loadFailureKind(new ApiError("Page not found.", 404)), "missing");
  assert.equal(loadFailureKind(new ApiError("No.", 403)), "denied");
  assert.equal(loadFailureKind(new TypeError("Failed to fetch")), "offline");
  assert.equal(loadFailureKind(new Error("odd")), "other");
});

test("the message names what failed and keeps the server's own words for other errors", () => {
  assert.deepEqual(describeLoadFailure(new ApiError("Something went wrong on the Hub.", 500), "the board").title, "Couldn't load the board");
  assert.match(describeLoadFailure(new ApiError("x", 0), "the board").title, /Can't reach Ensemble/);
  assert.equal(describeLoadFailure(new ApiError("That feature is off.", 404), "plots").title, "This item is unavailable");
});

test("gateway failures, access and throttling have recovery copy without exposing documents", () => {
  const gateway = new ApiError("<html><body>Cloudflare Tunnel error 1033</body></html>", 530);
  assert.equal(describeLoadFailure(gateway, "the workspace").title, "Ensemble is temporarily unavailable");
  assert.doesNotMatch(describeLoadFailure(new Error("<html><script>gateway()</script></html>"), "the workspace").detail, /html|script|gateway/);
  assert.match(describeLoadFailure(new ApiError("Denied", 403), "the workspace").detail, /account and space/);
  assert.match(describeLoadFailure(new ApiError("Busy", 429), "the workspace").detail, /Wait/);
});

test("a disabled feature keeps its recovery instructions", () => {
  const error = new ApiError(MODULE_DENIED, 404);
  assert.match(describeLoadFailure(error, "this feature").detail, /Turn it on in Settings/);
});
