"use client";

import { useRef, useState } from "react";
import { Circled, Underlined } from "./circled";
import { InkPad } from "./ink-pad";

type Tab = {
  key: string;
  label: string;
  title: string;
  points: string[];
  badge?: string;
};

// Each tab says only what the product does today (docs/00_PROJECT_OVERVIEW.md).
const TABS: Tab[] = [
  {
    key: "notes",
    label: "Notes and ink",
    title: "Type it, or write it with a pen.",
    points: [
      "A block editor with Markdown, LaTeX, comments, co-editing and history. Download any page as PDF, Word or Markdown.",
      "Write with an Apple Pencil, S Pen or any stylus. Circle or underline words and the mark moves with the text when you edit.",
      "Let the AI read your handwriting when you turn it on, and ask it to write in your own hand.",
    ],
    badge: "Ink is in preview",
  },
  {
    key: "meetings",
    label: "Meetings",
    title: "Every meeting ends with a list of who owes what.",
    points: [
      "Bring in transcripts from Teams, Google Meet, Zoom, Granola, Otter, Fireflies and more, or drop in a file.",
      "The work people asked for becomes proposed tasks, quoted in the words it was asked in.",
      "Before the next meeting in a series, Today shows what was said last time and a short prep brief.",
    ],
  },
  {
    key: "diagrams",
    label: "Diagrams",
    title: "Diagrams an agent can write and you can drag.",
    points: [
      "Describe blocks and arrows in a few lines of text, or draw them on the canvas. Both stay in sync.",
      "Ask any agent for an architecture or a flow and it lands as a real diagram, linked to the task.",
      "Paste Mermaid to start, export SVG to share, and sketch over it with a pen.",
    ],
  },
  {
    key: "board",
    label: "Today and boards",
    title: "Your day and your agents' work on one board.",
    points: [
      "Today brings your calendar from Google and Outlook, reminders, focus time and a morning brief.",
      "The board has a lane for you, one for your agents and one for what needs you, with live status.",
      "Bring boards over from Linear, Jira, Trello, Asana, Notion, ClickUp and more, with Undo.",
    ],
  },
  {
    key: "agents",
    label: "Agents",
    title: "The agents you already pay for, in one place.",
    points: [
      "Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, Grok Build and five more, on your computer with your own sign-in.",
      "Threads, diffs, a terminal and review per change in the Agents tab. Up to four agents can work a task as a team.",
      "See every AI plan's limits and when they reset, and run in the agent's own cloud while your laptop sleeps.",
    ],
  },
  {
    key: "files",
    label: "Files and whiteboard",
    title: "Files, plots and a whiteboard, all linked to the work.",
    points: [
      "Previews of PDFs, Office files and sheets. Edits check the file has not changed underneath you.",
      "Mark up PDFs, pictures and slide decks with a pen. Turn data into plots an agent can redraw.",
      "A live whiteboard where up to five people draw at once and see each other's pens move.",
    ],
    badge: "Whiteboard is in preview",
  },
];

export function ProductTour() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const tab = TABS[active];

  function onKey(e: React.KeyboardEvent) {
    const n = TABS.length;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (active + 1) % n;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (active - 1 + n) % n;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = n - 1;
    if (next < 0) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <div className="tour">
      <div className="tour-tabs" role="tablist" aria-label="Parts of Ensemble" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tour-tab-${t.key}`}
            aria-selected={i === active}
            aria-controls="tour-panel"
            tabIndex={i === active ? 0 : -1}
            className="tour-tab"
            onClick={() => setActive(i)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id="tour-panel" role="tabpanel" aria-labelledby={`tour-tab-${tab.key}`} className="tour-panel" key={tab.key}>
        <div className="tour-copy">
          <h3>{tab.title}</h3>
          <ul>
            {tab.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          {tab.badge && <span className="preview-badge">{tab.badge}</span>}
        </div>
        <div className="tour-view">
          {tab.key === "notes" && <NotesView />}
          {tab.key === "meetings" && <MeetingsView />}
          {tab.key === "diagrams" && <DiagramView />}
          {tab.key === "board" && <BoardView />}
          {tab.key === "agents" && <AgentsView />}
          {tab.key === "files" && <FilesView />}
        </div>
      </div>
    </div>
  );
}

function NotesView() {
  return (
    <div className="paper page-mock">
      <InkPad>
        <h4 className="pm-title">Launch plan</h4>
        <p className="pm-text">
          Ship <Circled>annual billing</Circled> first. Then the onboarding email, then the pricing page.
        </p>
        <p className="pm-text">
          Open question: do trials <Underlined>keep their price</Underlined> for a year?
        </p>
        <span className="pm-margin" aria-hidden="true">
          yes, 12 months
        </span>
        <ul className="pm-list">
          <li>Dev owns checkout</li>
          <li>Ana drafts the announcement</li>
        </ul>
      </InkPad>
    </div>
  );
}

function MeetingsView() {
  return (
    <div className="paper page-mock meeting-mock">
      <header className="sheet-head">
        <span className="sheet-kind">Weekly design review</span>
        <span className="sheet-meta">Google Meet, 32 min</span>
      </header>
      <ol className="transcript">
        <li>
          <span className="who">Ana Ruiz</span>
          <p>The empty state still says &ldquo;No data&rdquo;.</p>
        </li>
        <li>
          <span className="who">Ana Ruiz</span>
          <p>
            <mark>Mira, could you rewrite the empty states by Monday?</mark>
          </p>
        </li>
        <li>
          <span className="who">Dev Patel</span>
          <p>
            <mark>I&apos;ll send the new icons to Ana tomorrow.</mark>
          </p>
        </li>
      </ol>
      <div className="meeting-out">
        <span className="meeting-out-head">Proposed tasks</span>
        <div className="mini-task">
          <span>Rewrite the empty states</span>
          <span className="mini-meta">You, by Monday</span>
        </div>
        <div className="mini-task">
          <span>Send the new icons to Ana</span>
          <span className="mini-meta">Dev, tomorrow</span>
        </div>
      </div>
    </div>
  );
}

const DSL = `title Checkout
direction right

node cart "Cart" shape rounded
node plan "Monthly or yearly?" shape diamond
node pay "Stripe" shape cloud
node db "Orders" shape cylinder

edge cart > plan
edge plan > pay : "yearly"
edge pay > db`;

function DiagramView() {
  const [mode, setMode] = useState<"canvas" | "source">("canvas");
  return (
    <div className="diagram-mock">
      <div className="seg" role="group" aria-label="Diagram view">
        <button type="button" aria-pressed={mode === "canvas"} onClick={() => setMode("canvas")}>
          Canvas
        </button>
        <button type="button" aria-pressed={mode === "source"} onClick={() => setMode("source")}>
          Source
        </button>
      </div>
      {mode === "source" ? (
        <pre className="dsl">
          <code>{DSL}</code>
        </pre>
      ) : (
        <svg className="diagram" viewBox="0 56 560 200" role="img" aria-label="A checkout diagram: Cart, a yearly or monthly decision, Stripe, and an Orders database">
          <defs>
            <marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 10 5 0 10z" className="dg-head" />
            </marker>
          </defs>
          <g className="dg-edges">
            <path d="M118 125H170" markerEnd="url(#dg-arrow)" />
            <path d="M290 125H352" markerEnd="url(#dg-arrow)" />
            <path d="M408 152V188h0" markerEnd="url(#dg-arrow)" />
          </g>
          <text x="321" y="114" className="dg-label">
            yearly
          </text>
          <g className="dg-node dg-step">
            <rect x="24" y="100" width="94" height="50" rx="14" />
            <text x="71" y="130">Cart</text>
          </g>
          <g className="dg-node dg-decision">
            <path d="M230 78 290 125 230 172 170 125Z" />
            <text x="230" y="122">Monthly</text>
            <text x="230" y="138">or yearly?</text>
          </g>
          <g className="dg-node dg-cloud">
            <path d="M372 152c-14 0-22-9-20-20 1-9 9-15 18-14 3-11 13-18 25-17 10 1 18 7 21 16 11-1 20 7 20 17 0 11-9 18-20 18Z" />
            <text x="406" y="138">Stripe</text>
          </g>
          <g className="dg-node dg-db">
            <path d="M366 196c0-7 19-11 42-11s42 4 42 11v34c0 7-19 11-42 11s-42-4-42-11Z" />
            <path d="M366 196c0 7 19 11 42 11s42-4 42-11" />
            <text x="408" y="226">Orders</text>
          </g>
          <path className="dg-ink" d="M210 216c22-2 40-14 50-34m0 0-9 4m9-4 2 10" />
          <text x="28" y="226" className="dg-hand">
            ask Dev about refunds
          </text>
        </svg>
      )}
    </div>
  );
}

function BoardView() {
  const lanes = [
    { name: "You", cls: "you", cards: [{ t: "Write the pricing FAQ", m: "Due Thursday" }] },
    {
      name: "Agents",
      cls: "agent",
      cards: [
        { t: "Add annual billing to checkout", m: "Claude Code, running tests" },
        { t: "Find 3 competitors with yearly plans", m: "Scout, reading sources" },
      ],
    },
    { name: "Needs you", cls: "needs", cards: [{ t: "Reply to Dev with the plan", m: "Draft ready to review" }] },
  ];
  return (
    <div className="board-mock">
      <div className="today-strip">
        <div>
          <span className="today-day">Thursday</span>
          <span className="today-sub">3 meetings, 2 focus blocks</span>
        </div>
        <div className="today-next">
          <span className="today-time">10:30</span> Pricing review, prep brief ready
        </div>
      </div>
      <div className="lanes">
        {lanes.map((l) => (
          <div key={l.name} className={`lane lane-${l.cls}`}>
            <div className="lane-head">
              <span className="lane-dot" />
              {l.name}
              <span className="lane-count">{l.cards.length}</span>
            </div>
            {l.cards.map((c) => (
              <div key={c.t} className="lane-card">
                <span>{c.t}</span>
                <span className="lane-meta">{c.m}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const ENGINES = [
  "Claude Code",
  "Codex",
  "Cursor",
  "GitHub Copilot",
  "Gemini CLI",
  "Grok Build",
  "OpenCode",
  "Antigravity",
  "Mistral Vibe",
  "Qwen Code",
  "Kimi Code",
  "Ensemble's agent",
];

function AgentsView() {
  const [pick, setPick] = useState(0);
  return (
    <div className="agents-mock">
      <div className="engine-list" role="radiogroup" aria-label="Pick an agent">
        {ENGINES.map((e, i) => (
          <button key={e} type="button" role="radio" aria-checked={pick === i} className="engine" onClick={() => setPick(i)}>
            {e}
          </button>
        ))}
      </div>
      <div className="assign-card">
        <span className="assign-head">Assign: Add annual billing to checkout</span>
        <dl>
          <div>
            <dt>Agent</dt>
            <dd>{ENGINES[pick]}</dd>
          </div>
          <div>
            <dt>Where</dt>
            <dd>{pick === ENGINES.length - 1 ? "Ensemble's server, with your model key" : "Mira's MacBook, fieldnote/web"}</dd>
          </div>
          <div>
            <dt>Plan left</dt>
            <dd>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${[62, 48, 71, 80, 55, 66, 90, 74, 58, 69, 77, 100][pick]}%` }} />
              </span>
              {pick === ENGINES.length - 1 ? "Included credits" : "Resets in 3 h"}
            </dd>
          </div>
        </dl>
        <span className="assign-btn">Assign</span>
      </div>
    </div>
  );
}

function FilesView() {
  return (
    <div className="files-mock">
      <div className="file-sheet paper">
        <span className="file-name">contract-draft-v4.pdf</span>
        <div className="file-lines">
          <span />
          <span />
          <span className="file-marked" />
          <span />
          <span />
        </div>
        <svg className="file-ink" viewBox="0 0 200 120" aria-hidden="true">
          <path d="M18 58c20-8 120-10 160-2 8 4 4 14-14 16-46 4-120 3-142-4-10-4-8-9 0-12" />
          <path d="M150 92c10 4 22 4 32-2" />
        </svg>
      </div>
      <div className="plot-card">
        <span className="plot-title">Trial to paid, by plan</span>
        <svg viewBox="0 0 220 110" aria-hidden="true">
          <path className="plot-axis" d="M14 96H210M14 96V10" />
          <path className="plot-line plot-a" d="M14 84 50 78 86 70 122 60 158 44 194 30" />
          <path className="plot-line plot-b" d="M14 88 50 86 86 82 122 80 158 74 194 70" />
        </svg>
        <span className="plot-legend">
          <i className="lg-a" /> Yearly <i className="lg-b" /> Monthly
        </span>
      </div>
      <div className="board-cursors" aria-hidden="true">
        <span className="cursor c1">Ana</span>
        <span className="cursor c2">Dev</span>
      </div>
    </div>
  );
}
