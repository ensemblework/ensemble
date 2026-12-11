import type { ReactNode } from "react";

/** Words with a pen loop drawn around them, the way a mark sits on typed text in a page. */
export function Circled({ children }: { children: ReactNode }) {
  return (
    <span className="circled">
      {children}
      <svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true">
        <path d="M30 8C70 1 150 2 184 14c20 9 10 30-30 38-48 9-120 6-140-10C2 32 12 14 46 7c10-2 22-3 30-2" />
      </svg>
    </span>
  );
}

/** Words with a hand-drawn pen line under them. */
export function Underlined({ children }: { children: ReactNode }) {
  return (
    <span className="underlined">
      {children}
      <svg viewBox="0 0 200 10" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 6C40 3 90 4 130 5c25 1 50 2 68-1" />
      </svg>
    </span>
  );
}
