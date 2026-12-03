import type { KeyboardEvent } from "react";

/** Up and down arrows, Home and End move between a menu's items (and its search box, when it has one). */
export function moveInMenu(event: KeyboardEvent<HTMLElement>, items = '[role="menuitem"], [role="menuitemcheckbox"]') {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const list = [...event.currentTarget.querySelectorAll<HTMLElement>(items)].filter((node) => !node.hasAttribute("disabled"));
  if (!list.length) return;
  const at = list.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : Math.max(0, Math.min(list.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)));
  event.preventDefault();
  list[next]!.focus();
}
