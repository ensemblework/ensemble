"use client";

import { useEffect, useRef, useState } from "react";
import { Circled } from "./circled";

// The loop Ensemble is built around, as one story: a sentence in a meeting becomes a task, the task
// becomes a brief, the brief goes to the person's own coding agent, and the evidence comes back.
// It plays once when it scrolls into view and stops for good when the visitor picks a step.

const STEPS = [
  { key: "capture", label: "Capture", title: "It starts in your notes" },
  { key: "brief", label: "Brief", title: "Ensemble gathers the context" },
  { key: "run", label: "Run", title: "Your own agent does the work" },
  { key: "proof", label: "Proof", title: "The result comes back to the page" },
] as const;

const BEAT_MS = 5200;

export function LoopDemo() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  // Start once, the first time most of the demo is on screen, unless the visitor asked for less motion.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setPlaying(true);
          seen.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (step === STEPS.length - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => {
      if (!document.hidden) setStep((s) => s + 1);
    }, BEAT_MS);
    return () => clearTimeout(t);
  }, [playing, step]);

  function choose(i: number) {
    setPlaying(false);
    setStep(i);
  }

  function onKey(e: React.KeyboardEvent) {
    const n = STEPS.length;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (step + 1) % n;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (step - 1 + n) % n;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = n - 1;
    if (next < 0) return;
    e.preventDefault();
    choose(next);
    tabs.current[next]?.focus();
  }

  const current = STEPS[step];

  return (
    <div ref={root} className="loop" data-step={current.key}>
      <div className="loop-rail" role="tablist" aria-label="How a task moves through Ensemble" onKeyDown={onKey}>
        {STEPS.map((s, i) => (
          <button
            key={s.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`loop-tab-${s.key}`}
            aria-selected={i === step}
            aria-controls="loop-panel"
            tabIndex={i === step ? 0 : -1}
            className={`loop-tab ${i === step ? "is-on" : ""} ${i < step ? "is-past" : ""}`}
            onClick={() => choose(i)}
          >
            <span className="loop-n">{i + 1}</span>
            <span className="loop-tab-text">
              <span className="loop-tab-label">{s.label}</span>
              <span className="loop-tab-title">{s.title}</span>
            </span>
            {i === step && playing && <span className="loop-timer" style={{ animationDuration: `${BEAT_MS}ms` }} />}
          </button>
        ))}
      </div>

      <div id="loop-panel" role="tabpanel" aria-labelledby={`loop-tab-${current.key}`} className="loop-stage">
        <div key={current.key} className="loop-scene">
          {current.key === "capture" && <Capture />}
          {current.key === "brief" && <Brief />}
          {current.key === "run" && <Run />}
          {current.key === "proof" && <Proof />}
        </div>
      </div>
    </div>
  );
}

function Capture() {
  return (
    <div className="scene-capture">
      <article className="paper sheet">
        <header className="sheet-head">
          <span className="sheet-kind">Meeting note</span>
          <span className="sheet-meta">Pricing review, Tuesday</span>
        </header>
        <ol className="transcript">
          <li>
            <span className="who">Dev Patel</span>
            <p>Most of the trial signups asked for yearly plans.</p>
          </li>
          <li>
            <span className="who">Dev Patel</span>
            <p>
              Can we get <span className="inked">annual billing on checkout</span> <Circled>before Friday</Circled>?
            </p>
          </li>
          <li>
            <span className="who">Mira Chen</span>
            <p>Yes. I&apos;ll have it ready for review Thursday.</p>
          </li>
        </ol>
      </article>
      <div className="arrow-note" aria-hidden="true">
        <svg viewBox="0 0 80 40">
          <path d="M4 30C24 8 50 6 72 16m0 0-9-8m9 8-11 5" />
        </svg>
      </div>
      <article className="proposal-card">
        <span className="proposal-tag">Proposed from the meeting</span>
        <h4>Add annual billing to checkout</h4>
        <blockquote>&ldquo;Can we get annual billing on checkout before Friday?&rdquo;</blockquote>
        <dl className="proposal-facts">
          <div>
            <dt>Asked by</dt>
            <dd>Dev Patel</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>Friday</dd>
          </div>
        </dl>
        <div className="proposal-choices">
          <span>I&apos;ll do it</span>
          <span className="is-pick">Agent does it</span>
          <span>Later</span>
        </div>
      </article>
    </div>
  );
}

const BRIEF_LINKS = [
  { kind: "Meeting", name: "Pricing review, Tuesday", note: "where it came from" },
  { kind: "Person", name: "Dev Patel", note: "asked for it, product lead" },
  { kind: "Project", name: "Checkout", note: "3 open tasks" },
  { kind: "Repository", name: "fieldnote/web", note: "main, last pushed today" },
  { kind: "File", name: "pricing-v3.pdf", note: "plans and prices" },
  { kind: "Diagram", name: "Checkout flow", note: "6 blocks" },
  { kind: "Skill", name: "Fieldnote PR style", note: "how this repo writes PRs" },
];

function Brief() {
  return (
    <div className="scene-brief">
      <article className="brief">
        <header className="brief-head">
          <h4>Brief: Add annual billing to checkout</h4>
          <span className="brief-count">7 linked records, nothing retyped</span>
        </header>
        <ul className="brief-links">
          {BRIEF_LINKS.map((l, i) => (
            <li key={l.name} style={{ animationDelay: `${120 + i * 110}ms` }}>
              <span className="brief-kind">{l.kind}</span>
              <span className="brief-name">{l.name}</span>
              <span className="brief-note">{l.note}</span>
            </li>
          ))}
        </ul>
        <p className="brief-foot">
          The same brief reaches the assistant, Ensemble Node, the CLI and any editor connected over MCP.
        </p>
      </article>
    </div>
  );
}

const LOG = [
  "Read the brief and 7 linked records",
  "Opened a worktree: annual-billing",
  "Edited 4 files in fieldnote/web",
  "Running pnpm test",
];

function Run() {
  return (
    <div className="scene-run">
      <article className="run-card">
        <header className="run-head">
          <span className="run-agent">Claude Code</span>
          <span className="run-where">on Mira&apos;s MacBook, with her own sign-in</span>
        </header>
        <div className="run-profile">
          <span>Ask before risky steps</span>
          <span>May commit</span>
          <span>Sandbox on</span>
        </div>
        <ol className="run-log">
          {LOG.map((line, i) => (
            <li key={line} style={{ animationDelay: `${200 + i * 380}ms` }}>
              {line}
            </li>
          ))}
        </ol>
      </article>
      <article className="needs-card" style={{ animationDelay: "1900ms" }}>
        <span className="needs-tag">Needs you</span>
        <p>Claude Code wants to run a command</p>
        <code>pnpm add stripe@17</code>
        <div className="needs-actions">
          <span className="is-pick">Allow once</span>
          <span>This session</span>
          <span>Deny</span>
        </div>
        <span className="needs-where">Answer here, on your phone&apos;s browser, or in the terminal</span>
      </article>
    </div>
  );
}

const CHECKS = [
  { label: "Agent finished", detail: "14 min" },
  { label: "Checks passed", detail: "Ensemble ran the 42 tests again" },
  { label: "Files changed", detail: "4 files, each with a diff" },
  { label: "Pull request opened", detail: "#218 in fieldnote/web" },
];

function Proof() {
  return (
    <div className="scene-proof">
      <article className="evidence">
        <h4>Evidence</h4>
        <ul>
          {CHECKS.map((c, i) => (
            <li key={c.label} style={{ animationDelay: `${120 + i * 160}ms` }}>
              <span className="tick" aria-hidden="true">
                <svg viewBox="0 0 16 16">
                  <path d="m3.5 8.5 3 3 6-7" />
                </svg>
              </span>
              <span className="ev-label">{c.label}</span>
              <span className="ev-detail">{c.detail}</span>
            </li>
          ))}
        </ul>
        <div className="evidence-actions">
          <span className="is-pick">Accept</span>
          <span>Review changes</span>
          <span>Undo</span>
        </div>
      </article>
      <article className="paper sheet sheet-small">
        <header className="sheet-head">
          <span className="sheet-kind">Meeting note</span>
          <span className="sheet-meta">Pricing review, Tuesday</span>
        </header>
        <p className="sheet-line">
          <span className="inked">annual billing on checkout</span> <Circled>before Friday</Circled>
        </p>
        <div className="sheet-reply">
          <span className="sheet-reply-who">Claude Code replied</span>
          <p>Annual billing is on checkout behind the plan switch. PR #218 is ready for Dev.</p>
        </div>
        <div className="sheet-status">
          <span className="dot-done" aria-hidden="true" /> Reply kept on the page, task waiting for your Accept
        </div>
      </article>
    </div>
  );
}
