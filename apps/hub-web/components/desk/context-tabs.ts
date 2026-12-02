import type { DeskId } from "./desks";
import { deskRole } from "./tile-catalog";
import type { Role } from "../onboarding/roles";

export const PROFILE_CONTEXT: Record<Role, { fixed: string[]; optional: string[] }> = {
  engineer: { fixed: ["Overview", "People", "Projects", "Repos", "Graph"], optional: ["Builds", "Parts", "Tests", "Mocks", "Reviews", "Deploys", "Learning"] },
  student: { fixed: ["Overview", "People", "Projects", "Graph"], optional: ["Assignments", "Courses", "Subjects", "Revision", "Papers", "Learning"] },
  teacher: { fixed: ["Overview", "People", "Projects", "Graph"], optional: ["Classes", "Marking", "Courses", "Learning"] },
  lawyer: { fixed: ["Overview", "People", "Projects", "Graph"], optional: ["Matters", "Hearings", "Filings", "Reading"] },
  manager: { fixed: ["Overview", "People", "Projects", "Graph"], optional: ["Team", "Decisions", "Workload", "Objectives"] },
  vibe: { fixed: ["Overview", "People", "Projects", "Graph"], optional: ["Builds", "Parts", "Tests", "Milestones", "Learning"] },
};
export function tabKey(label: string) { return label.toLowerCase().split(" ")[0] ?? "overview"; }
export function selectedContextTabs(role: Role, value: unknown): string[] {
  const profile = PROFILE_CONTEXT[role];
  const selected = Array.isArray(value) ? profile.optional.filter(label => value.includes(label)) : [];
  return [...profile.fixed.filter(label => label !== "Graph"), ...selected, "Graph"];
}
/** The fixed tabs for this desk and signup profile: the same role the Context lens uses. */
export function contextTabs(desk: DeskId, template?: string | null): string[] { return selectedContextTabs(deskRole(desk, template), []); }
export const CONTEXT_DESCRIPTIONS: Record<string, string> = {
  Builds: "Build milestones and completed builds.",
  Parts: "Parts and stock for your builds.",
  Tests: "Checks and test results.",
  Mocks: "Mock services, endpoints and test doubles.",
  Assignments: "Coursework on your task board.",
  Courses: "Courses and their deadlines.",
  Reviews: "Code review requests.",
  Deploys: "Deployment history.",
  Subjects: "Study subjects and targets.",
  Revision: "Revision plans and practice sessions.",
  Papers: "Papers and reading material.",
  Classes: "Classes and teaching work.",
  Marking: "Submissions and marking progress.",
  Matters: "Legal matters and linked work.",
  Hearings: "Hearings and court dates.",
  Filings: "Filed documents and drafts.",
  Reading: "Sources saved for your work.",
  Team: "People and team check-ins.",
  Decisions: "Decisions and open questions.",
  Workload: "Team tasks and work in progress.",
  Objectives: "Objectives and progress.",
  Milestones: "Upcoming milestones and deadlines.",
  Learning: "Concepts and learning notes.",
};
