"use client";

import { useRef, useState } from "react";

// The roles and starting templates are the ones sign-up offers (apps/hub-web/components/onboarding/roles.ts
// and packages/shared-types/src/templates/manifest.ts). Change them together.
const ROLES = [
  {
    key: "builder",
    label: "Builders",
    title: "Ship the side project with the agents you already pay for.",
    points: [
      "Hand a task to Claude Code, Codex or Cursor with the notes, files and decisions already attached.",
      "Bring your own subscriptions and see every plan's limits in one place. Ensemble adds no markup.",
      "Every run leaves evidence: the files it touched, the checks it passed, and Undo.",
    ],
    templates: ["One idea", "Weekend build", "Show someone", "Learn by shipping"],
  },
  {
    key: "engineer",
    label: "Engineering teams",
    title: "Decisions from the meeting reach the agent writing the code.",
    points: [
      "Reviews, releases and on-call in one desk, with the context of every PR one link away.",
      "Shared spaces with roles, live co-editing and presence, so the brief is the team's, not one person's.",
      "Cursor, VS Code and Claude read the same briefs over MCP and can update the task when you allow it.",
    ],
    templates: ["Branch desk", "Release desk", "On-call morning", "Tech lead"],
  },
  {
    key: "lawyer",
    label: "Lawyers",
    title: "Matters, drafts and dates, kept on your own machine if you want.",
    points: [
      "A matter desk that keeps the drafts, deadlines and people of each matter together.",
      "Mark up PDFs with a pen and keep your notes next to the page they are about.",
      "Run the desktop app fully local, with no Ensemble servers, and your own model keys.",
    ],
    templates: ["Matter desk", "Two drafts", "Deadline wall", "Research trail"],
  },
  {
    key: "teacher",
    label: "Teachers",
    title: "Last week's class notes, ready for this week's lesson.",
    points: [
      "Lessons, marking and check-ins on one desk, with a list of who needs a word.",
      "Write by hand on a tablet and mark slides and PDFs with a pen.",
      "Ask the assistant for a quiz or a lesson plan from your own notes, then edit it like any page.",
    ],
    templates: ["This week's lessons", "Who needs a check-in", "Marking pile", "Exam setter"],
  },
  {
    key: "student",
    label: "Students",
    title: "The whole semester in one place, notes to deadlines.",
    points: [
      "Lecture notes, readings, deadlines and group projects that link to each other.",
      "Take notes by hand on a tablet. With your say-so, search finds your handwriting too.",
      "Free to start, with monthly AI credits included in every account.",
    ],
    templates: ["Semester desk", "Exam week", "Group project", "Thesis year"],
  },
  {
    key: "manager",
    label: "Managers",
    title: "1:1s, goals and the team's week without the status meetings.",
    points: [
      "Notes from each 1:1 come back before the next one, with what was promised.",
      "A weekly recap of what moved, what slipped and what the agents did.",
      "Hand research to an agent and review it before anything is sent.",
    ],
    templates: ["Staff week", "1:1s", "Quarter goals", "Hiring loop"],
  },
];

export function RoleSwitcher() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const role = ROLES[active];

  function onKey(e: React.KeyboardEvent) {
    const n = ROLES.length;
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
    <div className="roles">
      <div className="role-tabs" role="tablist" aria-label="Who Ensemble is for" onKeyDown={onKey}>
        {ROLES.map((r, i) => (
          <button
            key={r.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`role-tab-${r.key}`}
            aria-selected={i === active}
            aria-controls="role-panel"
            tabIndex={i === active ? 0 : -1}
            className="role-tab"
            onClick={() => setActive(i)}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div id="role-panel" role="tabpanel" aria-labelledby={`role-tab-${role.key}`} className="role-panel" key={role.key}>
        <div>
          <h3>{role.title}</h3>
          <div className="role-templates">
            <span className="role-templates-label">Starts you with</span>
            {role.templates.map((t) => (
              <span key={t} className="template-chip">
                {t}
              </span>
            ))}
          </div>
        </div>
        <ul className="role-points">
          {role.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
