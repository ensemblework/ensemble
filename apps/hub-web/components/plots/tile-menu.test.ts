import assert from "node:assert/strict";
import test from "node:test";
import { tileSchema } from "@ensemble/shared-types";
import { plotTileMenu } from "./tile-menu";

const deps = (readOnly: boolean, canDuplicate = true) => ({
  tile: tileSchema.parse({ id: "t", chart: "line", title: "Loss by step" }),
  datasets: [],
  links: {},
  theme: { accent: "#c2410c", dark: false },
  workspaceId: "w",
  canvasTitle: "Plots",
  readOnly,
  canDuplicate,
  open: () => {},
  duplicate: () => {},
  remove: () => {},
  toast: () => {},
});

const labels = (spec: ReturnType<typeof plotTileMenu>) => spec.sections.flatMap((section) => section.items.map((item) => ("label" in item ? item.label : "")));

test("a tile's right-click menu removes it as Today does, and a viewer cannot change it", () => {
  const own = labels(plotTileMenu(deps(false)));
  assert.ok(own.includes("Remove tile"));
  assert.equal(own.includes("Delete"), false);
  const full = plotTileMenu(deps(false, false)).sections.flatMap((section) => section.items).find((item) => "label" in item && item.label === "Duplicate");
  assert.equal(full && "disabled" in full ? full.disabled : undefined, true, "a full space cannot take a copy");
  const view = labels(plotTileMenu(deps(true)));
  assert.equal(view.includes("Remove tile") || view.includes("Duplicate"), false);
});
