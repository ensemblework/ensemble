"use client";

/**
 * A thread's history at the right edge of its timeline (docs/16 §9): one bar per message, longer for a
 * longer message, the one in view in the accent. Pointing at the bars opens a list of each message's first
 * words, as VS Code's chat outline does; a bar or a row scrolls the thread to that message.
 */
import { CornerDownRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { cx } from "@/components/ui";
import { promptPeek, railBarWidth } from "@/lib/code-agent";

export type RailMessage = { id: string; text: string; steer?: boolean };

/** The element in `scope` whose `data-<name>` is `id`. */
const byData = (scope: ParentNode | null | undefined, name: string, id: string) =>
  [...(scope?.querySelectorAll<HTMLElement>(`[data-${name}]`) ?? [])].find((el) => el.getAttribute(`data-${name}`) === id) ?? null;

/** Fewer messages than this need no rail: the thread is short enough to read. */
const MIN_MESSAGES = 2;

export function ThreadRail({ messages, scroller }: { messages: RailMessage[]; scroller: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);

  // The message in view: the last one whose top is above a third of the way down the thread.
  const measure = useCallback(() => {
    const box = scroller.current;
    if (!box) return;
    const line = box.getBoundingClientRect().top + box.clientHeight / 3;
    const rows = [...box.querySelectorAll<HTMLElement>("[data-turn-id]")];
    if (!rows.length) return;
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 8;
    const found = atEnd ? rows[rows.length - 1] : [...rows].reverse().find((row) => row.getBoundingClientRect().top <= line) ?? rows[0];
    setActive(found?.dataset.turnId ?? null);
  }, [scroller]);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    box.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      box.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [scroller, measure, messages.length]);
  useEffect(() => () => clearTimeout(closing.current), []);
  // The row in view stays in view in a long list.
  useEffect(() => {
    if (!open || !active) return;
    byData(list.current, "rail-id", active)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  if (messages.length < MIN_MESSAGES) return null;

  const go = (id: string) => {
    const row = byData(scroller.current, "turn-id", id);
    if (!row) return;
    row.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    setActive(id);
  };
  const show = () => {
    clearTimeout(closing.current);
    setOpen(true);
  };
  const hide = () => {
    clearTimeout(closing.current);
    closing.current = setTimeout(() => {
      setOpen(false);
      setHover(null);
    }, 140);
  };

  return (
    <nav
      className="agent-rail"
      aria-label="Messages in this thread"
      data-open={open || undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hide();
      }}
      data-testid="agent-rail"
    >
      <div className="agent-rail-bars">
        {messages.map((message, index) => (
          <button
            key={message.id}
            type="button"
            tabIndex={message.id === (active ?? messages[messages.length - 1]!.id) ? 0 : -1}
            aria-label={`Go to: ${promptPeek(message.text) || "Message"}`}
            aria-current={message.id === active ? "location" : undefined}
            data-rail-bar={message.id}
            className="agent-rail-bar"
            data-active={message.id === active || undefined}
            data-hover={message.id === hover || undefined}
            style={{ width: railBarWidth(message.text.length) }}
            onMouseEnter={() => setHover(message.id)}
            onFocus={() => setHover(message.id)}
            onClick={() => go(message.id)}
            onKeyDown={(event) => {
              const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
              const next = step ? messages[index + step] : event.key === "Home" ? messages[0] : event.key === "End" ? messages[messages.length - 1] : undefined;
              if (!next) return;
              event.preventDefault();
              byData(event.currentTarget.parentElement, "rail-bar", next.id)?.focus();
            }}
          />
        ))}
      </div>
      {open ? (
        <div ref={list} className="agent-rail-list" aria-hidden>
          {messages.map((message) => {
            const peek = promptPeek(message.text) || "Message";
            return (
              <button
                key={message.id}
                type="button"
                tabIndex={-1}
                className="agent-rail-row"
                data-rail-id={message.id}
                data-active={message.id === active || undefined}
                data-hover={message.id === hover || undefined}
                title={promptPeek(message.text, 400)}
                onMouseEnter={() => setHover(message.id)}
                onFocus={() => setHover(message.id)}
                onClick={() => go(message.id)}
              >
                <span className="agent-rail-dash" aria-hidden />
                {message.steer ? <CornerDownRight size={11} className="shrink-0 text-faint" aria-label="Steered" /> : null}
                <span className={cx("min-w-0 flex-1 truncate", message.id === active && "text-ink")}>{peek}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </nav>
  );
}
