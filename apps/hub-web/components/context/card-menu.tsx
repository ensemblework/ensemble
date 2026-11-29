"use client";

import { MoreHorizontal, Trash2 } from "lucide-react";
import { MenuItem, Popover } from "../ui";

/**
 * A person's or project's actions, behind a visible ⋯ button with a name, so removing one is never
 * a single stray click or tap.
 */
export function CardMenu({ name, removeLabel, onRemove, disabled }: { name: string; removeLabel: string; onRemove: () => void; disabled?: boolean }) {
  return (
    <Popover
      align="right"
      width={200}
      trigger={(open, toggle) => (
        <button type="button" className="icon-btn absolute right-2 top-2 h-7 w-7" aria-label={`Actions for ${name}`} aria-expanded={open} onClick={toggle} data-card-menu>
          <MoreHorizontal size={15} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <MenuItem
          disabled={disabled}
          onClick={() => {
            close();
            onRemove();
          }}
        >
          <Trash2 size={13} aria-hidden />
          {removeLabel}
        </MenuItem>
      )}
    </Popover>
  );
}
