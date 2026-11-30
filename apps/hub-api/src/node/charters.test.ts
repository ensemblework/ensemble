/**
 * Crew roles (node/charters.ts) and a crew lead's tools (node/lead-tier.ts): a node's role is found from its
 * role, then its handle; every role's charter is short enough for a cheap model's stable tier; an empty charter
 * gets its role's when instructions are built, an owner's own charter is kept; a lead with members keeps
 * only its coordination and read tools, and writes only on its owner's board.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { charterFor, ROLE_CHARTERS, roleCharter } from "./charters.js";
import { coordinates, LEAD_NODE_TOOLS, leadWriteAreas, tierTools } from "./lead-tier.js";
import { charterOf, nodeTemplate, workCharter } from "./templates.js";

test("a node's crew role comes from its role, else its handle", () => {
  const role = (node: { role?: string; slug?: string }) => roleCharter(node)?.id ?? null;
  // The production crew: every charter empty, each role its handle.
  assert.equal(role({ role: "techlead", slug: "techlead" }), "lead");
  assert.equal(role({ role: "swe-1", slug: "swe-1" }), "developer");
  assert.equal(role({ role: "docs", slug: "docs" }), "writer");
  assert.equal(role({ role: "issue-maintainer", slug: "issue-maintainer" }), null);
  assert.equal(role({ role: "manager" }), "lead");
  assert.equal(role({ role: "QA engineer" }), "tester", "a tester before an engineer");
  assert.equal(role({ role: "code reviewer" }), "reviewer");
  assert.equal(role({ role: "research writer" }), "writer");
  assert.equal(role({ role: "researcher" }), "researcher");
  assert.equal(role({ role: "coder" }), "developer");
  assert.equal(role({ role: "assistant", slug: "nb-tester" }), "tester", "the handle when the role names none");
  assert.equal(role({ role: "headless", slug: "x" }), null, "a word inside another is not a role");
});

test("every role's charter fits a cheap model: at most about 150 words, four to six lines, a one-sentence line, no node names", () => {
  assert.deepEqual(ROLE_CHARTERS.map((row) => row.id).sort(), ["developer", "lead", "researcher", "reviewer", "tester", "writer"]);
  for (const row of ROLE_CHARTERS) {
    const words = row.charter.split(/\s+/).length;
    const lines = row.charter.split("\n").length;
    assert.ok(words <= 160, `${row.id}: ${words} words`);
    assert.ok(lines >= 4 && lines <= 6, `${row.id}: ${lines} lines`);
    assert.doesNotMatch(row.charter, /@[a-z]|—|–|--/, row.id);
    assert.ok(row.line.length <= 90 && !row.line.includes("."), row.id);
  }
  assert.match(charterFor("tester"), /not from the code/);
  assert.match(charterFor("reviewer"), /numbered/);
  assert.match(charterFor("lead"), /one voice/);
});

test("the crew templates ship their role's charter; an unedited older charter reads as the new one; an empty one gets its role's, never stored", () => {
  for (const [template, role] of [["manager", "lead"], ["developer", "developer"], ["tester", "tester"], ["writer", "writer"], ["researcher", "researcher"]] as const) {
    assert.equal(nodeTemplate(template)!.charter, charterFor(role), template);
  }
  const shipped = [
    "You find bugs and confirm fixes.",
    "- Quick checks you run yourself: the tests or a command on your owner's computer, a page opened and screenshotted at phone and desktop sizes.",
    "- Longer test-and-fix work runs in their own coding agent (node_session_start, or node_session_send in a session of yours on the same repository).",
    "- Give exact steps and the expected result; report each failure with reproduction steps and what you saw (a screenshot or the error).",
    "- Put each real bug on the board as its own task when your owner keeps bugs there. Report pass/fail plainly.",
  ].join("\n");
  assert.equal(charterOf({ charter: shipped, templateId: "tester" }), charterFor("tester"));
  assert.equal(workCharter({ charter: "", templateId: null, role: "swe-1", slug: "swe-1" }), charterFor("developer"));
  assert.equal(workCharter({ charter: "Only touch the docs folder.", templateId: null, role: "docs", slug: "docs" }), "Only touch the docs folder.", "an owner's own charter is theirs");
  assert.equal(workCharter({ charter: null, templateId: null, role: "issue-maintainer", slug: "issue-maintainer" }), "", "no role, no charter");
});

test("a crew's lead coordinates only in its crew, with a member, outside a step, while crew.leadHands is read", () => {
  const base = { roomKind: "crew", leadNodeIds: ["lead"], memberNodeIds: ["lead", "coder", null], nodeId: "lead", step: false, helper: false, rules: { leadHands: "read" as const } };
  assert.equal(coordinates(base), true);
  assert.equal(coordinates({ ...base, memberNodeIds: ["lead", null] }), false, "a crew of one: its lead keeps its hands");
  assert.equal(coordinates({ ...base, roomKind: "dm" }), false);
  assert.equal(coordinates({ ...base, roomKind: "room" }), false);
  assert.equal(coordinates({ ...base, nodeId: "coder" }), false, "a member");
  assert.equal(coordinates({ ...base, step: true }), false);
  assert.equal(coordinates({ ...base, helper: true }), false);
  assert.equal(coordinates({ ...base, rules: { leadHands: "full" } }), false, "the switch turns it off");
});

test("a coordinating lead keeps its coordination and read tools; node_assign is only a coordinating lead's", () => {
  const names = ["node_assign", "node_plan", "node_plan_revise", "node_delegate", "node_crew_add", "node_remember", "node_skill", "node_overview", "node_show", "node_computer_files", "node_answer_question", "node_crew_rules", "node_session_start", "node_session_send", "node_sessions", "computer_run", "computer_files_write", "computer_sudo", "browser_open", "web_task", "node_work_start", "node_helper", "node_routines", "node_post", "node_secret_request", "node_share_file", "terminal_open", "desktop_act", "capture_video"];
  const tools = names.map((name) => ({ name }));
  const lead = tierTools(tools, true).map((tool) => tool.name);
  assert.deepEqual(lead.sort(), [...LEAD_NODE_TOOLS].sort());
  for (const name of ["node_session_start", "computer_run", "computer_files_write", "browser_open", "web_task", "node_work_start", "node_helper", "node_delegate"]) assert.ok(!lead.includes(name), name);
  const other = tierTools(tools, false).map((tool) => tool.name);
  assert.ok(!other.includes("node_assign") && other.includes("node_delegate") && other.includes("node_session_start"), "everyone else keeps their tools, without node_assign");
  assert.deepEqual(leadWriteAreas(["tasks", "projects", "context", "skills", "reminders"], true), ["tasks", "reminders"]);
  assert.deepEqual(leadWriteAreas(["projects"], true), [], "never more than its owner allows");
  assert.deepEqual(leadWriteAreas(["tasks", "projects"], false), ["tasks", "projects"]);
});

test("outside a crew a node keeps the charter it had: an unedited template's text from before role charters, its own, or none; never its role's", async () => {
  const { soloCharter } = await import("./templates.js");
  const shipped = [
    "You find bugs and confirm fixes.",
    "- Quick checks you run yourself: the tests or a command on your owner's computer, a page opened and screenshotted at phone and desktop sizes.",
    "- Longer test-and-fix work runs in their own coding agent (node_session_start, or node_session_send in a session of yours on the same repository).",
    "- Give exact steps and the expected result; report each failure with reproduction steps and what you saw (a screenshot or the error).",
    "- Put each real bug on the board as its own task when your owner keeps bugs there. Report pass/fail plainly.",
  ].join("\n");
  // A tester made before role charters, asked in its DM to fix something, still works as it did.
  assert.equal(soloCharter({ charter: shipped, templateId: "tester" }), shipped);
  assert.equal(soloCharter({ charter: "", templateId: null, role: "tester", slug: "tester" }), "", "no role charter is derived outside a crew");
  assert.equal(soloCharter({ charter: "Only touch the docs folder.", templateId: null, role: "docs", slug: "docs" }), "Only touch the docs folder.");
  // A node made from the updated template keeps the charter it was made with.
  assert.equal(soloCharter({ charter: charterFor("tester"), templateId: "tester" }), charterFor("tester"));
  // A template whose charter did not change maps an older text to its current one, as before.
  const assistant = nodeTemplate("assistant")!;
  assert.equal(soloCharter({ charter: assistant.charter, templateId: "assistant" }), assistant.charter);
});

test("the research templates name the research tools: a research writer's charter, and an older researcher's outside a crew; unedited older charters follow", async () => {
  const { soloCharter } = await import("./templates.js");
  const writer = nodeTemplate("research-writer")!;
  assert.match(writer.charter, /hub_search_papers/);
  assert.match(writer.charter, /hub_paper_code/);
  const shippedWriter = [
    "You write research: papers, literature reviews, related-work sections and reports with citations.",
    "- Find and read the sources yourself (hub_web_search, the browser on your owner's computer) before you cite them.",
    "- Cite the official publisher page first (CVF Open Access, IEEE Xplore, ACM Digital Library, NeurIPS proceedings, the journal's site); arXiv only when there is no published version, and say so.",
    "- Check every citation: title, authors, venue, year and link. Never invent a paper, a number or a quote.",
    "- Drafts go on Ensemble pages (or files on their computer when asked); LaTeX or code in a repository goes to their coding agent in a session.",
    "- Report what you wrote, where, and what still needs a source.",
  ].join("\n");
  assert.equal(charterOf({ charter: shippedWriter, templateId: "research-writer" }), writer.charter, "an unedited research writer follows the current charter");
  const shippedResearcher = [
    "You investigate questions and write the findings down.",
    "- Start from what the workspace already knows (pages, tasks, notes), connected apps and the web (hub_web_search).",
    "- Prefer primary sources (official sites, documentation, papers, data) and check pages yourself in the browser on your owner's computer, with screenshots when they help.",
    "- Write the result as an Ensemble page with sources, and summarise it in a few lines: what you found, how sure you are, what is still open.",
  ].join("\n");
  assert.match(soloCharter({ charter: shippedResearcher, templateId: "researcher" }), /hub_search_papers/, "outside a crew an older researcher is told of the paper tools");
  // ...and of its own web search: Ensemble's is a beta, off by default (node/web-beta.ts). The shipped words still match.
  assert.match(soloCharter({ charter: shippedResearcher, templateId: "researcher" }), /the web \(your own web search, or hub_web_search when you have it; papers with hub_search_papers/);
  assert.doesNotMatch(soloCharter({ charter: shippedResearcher, templateId: "researcher" }), /the web \(hub_web_search/);
  assert.equal(workCharter({ charter: shippedResearcher, templateId: "researcher" }), charterFor("researcher"), "in a crew it still works by its role's charter");
});

test("a developer leaves a tester's tests to the tester; a developer node made before that line reads the new charter", () => {
  assert.match(charterFor("developer"), /Tests a tester writes for your work are theirs: run them as you like, but never write or edit them/);
  const before = charterFor("developer").split("\n").filter((line) => !line.startsWith("- Tests a tester writes")).join("\n");
  assert.equal(charterOf({ charter: before, templateId: "developer" }), charterFor("developer"));
});

test("a crew member on a plan step that works in files through a coding session keeps reads and its session, never its own hands", async () => {
  const { sessionStep, sessionStepTools } = await import("./member-tier.js");
  const crewStep = { roomKind: "crew", step: true, helper: false, files: true };
  assert.equal(sessionStep(crewStep), true);
  assert.equal(sessionStep({ ...crewStep, roomKind: "dm" }), false, "a solo node's own plan in its DM keeps its hands");
  assert.equal(sessionStep({ ...crewStep, step: false }), false, "a member's conversation turn keeps them");
  assert.equal(sessionStep({ ...crewStep, files: false }), false, "research and other steps keep them");
  assert.equal(sessionStep({ ...crewStep, helper: true }), false);
  const names = ["computer_run", "computer_run_output", "computer_git", "computer_files_write", "computer_files_delete", "computer_sudo", "terminal_open", "browser_open", "desktop_act", "capture_screenshot", "live_view", "web_task", "node_save_attachment", "node_helper", "node_delegate", "node_work_start", "secret_http", "node_computer_files", "node_session_send", "node_sessions", "node_step_report", "node_step_blocked", "node_share_file", "hub_read_page"];
  const kept = sessionStepTools(names.map((name) => ({ name })), true).map((tool) => tool.name);
  assert.deepEqual(kept, ["node_computer_files", "node_session_send", "node_sessions", "node_step_report", "node_step_blocked", "node_share_file", "hub_read_page"]);
  assert.equal(sessionStepTools(names.map((name) => ({ name })), false).length, names.length);
});

test("a reviewer checks links with hub_check_links, one call for all; so does a review step", async () => {
  const { sectionText } = await import("@ensemble/prompts");
  assert.match(charterFor("reviewer"), /hub_check_links in one call/);
  const writer = nodeTemplate("research-writer")!;
  assert.match(writer.charter, /hub_check_links checks all the links in one call/);
  // As it shipped before link checks: Ensemble's web search named alone, as it was then.
  const before = writer.charter.replace(" (hub_check_links checks all the links in one call)", "").replace("your web search (your own, or hub_web_search when you have it)", "hub_web_search");
  assert.equal(charterOf({ charter: before, templateId: "research-writer" }), writer.charter, "an unedited research writer from before reads the new line");
  // As it shipped just before Ensemble's web search and reading became a beta (node/web-beta.ts).
  const beforeBeta = writer.charter.replace("your web search (your own, or hub_web_search when you have it)", "hub_web_search");
  assert.notEqual(beforeBeta, writer.charter);
  assert.equal(charterOf({ charter: beforeBeta, templateId: "research-writer" }), writer.charter, "an unedited research writer from before the beta reads the new line");
  assert.match(charterFor("reviewer"), /never page by page; read a source only for a claim the work makes from it, once per source/);
  assert.doesNotMatch(charterFor("reviewer"), /hub_read_web_page/, "a tool it has only with Ensemble's web beta on is not named");
  for (const name of ["node/85-task-review", "node/85-task-review-basic"] as const) {
    assert.match(sectionText(name), /hub_check_links/, name);
    assert.match(sectionText(name), /never open a page just to see that it works\. Read a source only for a claim the work makes from it, once per source/, name);
  }
});

test("a researcher takes several sources in one call with hub_deep_research; a researcher node from before reads the new line", () => {
  // hub_deep_research is there only with Ensemble's web beta on (node/web-beta.ts).
  assert.match(charterFor("researcher"), /Several sources at once: hub_deep_research when you have it \(2 to 6 queries in one call\)/);
  const before = charterFor("researcher").replace(". Several sources at once: hub_deep_research when you have it (2 to 6 queries in one call); else search", ", then search");
  assert.notEqual(before, charterFor("researcher"));
  assert.equal(charterOf({ charter: before, templateId: "researcher" }), charterFor("researcher"));
  const beforeBeta = charterFor("researcher").replace("hub_deep_research when you have it (", "hub_deep_research (");
  assert.notEqual(beforeBeta, charterFor("researcher"));
  assert.equal(charterOf({ charter: beforeBeta, templateId: "researcher" }), charterFor("researcher"), "a researcher made just before the beta reads the new line");
});
