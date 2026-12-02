/**
 * A library like an owner's after adding catalog skills and working a while: upstream-style descriptions
 * (front matter included, as `SKILL.md` stores them) and a few learned skills. Used by rank.test.ts.
 */
import type { RankDoc } from "./rank.js";

type Fixture = Omit<RankDoc, "kind" | "id" | "name"> & { kind?: RankDoc["kind"]; tags?: string[] };

const md = (name: string, description: string, body: string, extra = "") =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n${extra}---\n\n${body}\n`;

const library: Record<string, Fixture> = {
  "systematic-debugging": {
    description: "Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes",
    keywords: ["debugging"],
    body: "# Systematic Debugging\n\n## The Iron Law\n\nNo fixes without root cause investigation first.\n\n## Phase 1: Root Cause Investigation\n\nRead error messages carefully. Reproduce consistently. Check recent changes.\n\n## Phase 2: Pattern Analysis\n\n## Phase 3: Hypothesis and Testing\n",
  },
  "test-driven-development": {
    description: "Use when implementing any feature or bugfix, before writing implementation code",
    keywords: ["testing"],
    body: "# Test-Driven Development (TDD)\n\nWrite the test first. Watch it fail. Write minimal code to pass.\n\n## Red-Green-Refactor\n\n## Verify RED: watch it fail\n",
  },
  tdd: {
    description: "Test-driven development with a red-green-refactor loop. Use when the user wants to build features or fix bugs test first, or asks for integration tests.",
    keywords: ["testing"],
    body: "# TDD\n\n## Philosophy\n\nTests verify behavior through public interfaces.\n\n## Anti-pattern: horizontal slices\n",
  },
  "verification-before-completion": {
    description: "Use when about to claim work is complete, fixed, or passing, before committing or creating PRs; requires running verification commands and confirming output before making any success claims",
    keywords: ["debugging"],
    body: "# Verification Before Completion\n\nEvidence before claims, always.\n",
  },
  "diagnosing-bugs": {
    description: "A disciplined diagnosis loop for hard bugs and performance regressions: reproduce, minimise, hypothesise, instrument, fix, regression-test.",
    keywords: ["debugging"],
    body: "# Diagnose\n\n## Phase 1: build a feedback loop\n\n## Phase 2: reproduce\n",
  },
  triage: {
    description: "Triage incoming issues and outside pull requests: categorise, verify, ask questions and write agent-ready briefs.",
    keywords: ["debugging"],
    manualOnly: true,
    body: "# Triage\n\n## Labels\n",
  },
  "requesting-code-review": {
    description: "Use when completing tasks, implementing major features, or before merging to verify work meets requirements",
    keywords: ["code-review"],
    body: "# Requesting Code Review\n\nDispatch a code reviewer subagent to catch issues before they cascade.\n\n## How to request\n",
  },
  "receiving-code-review": {
    description: "Use when receiving code review feedback, before implementing suggestions, especially if feedback seems unclear or technically questionable",
    keywords: ["code-review"],
    body: "# Code Review Reception\n\nVerify before implementing. Ask before assuming.\n",
  },
  "code-review": {
    description: "Review code changes since a commit or branch against the repo's standards and the original spec, in two parallel passes.",
    keywords: ["code-review"],
    body: "# Code review\n\n## Pass 1: standards\n\n## Pass 2: spec\n",
  },
  "sentry-code-review": {
    description: "Perform code reviews following Sentry engineering practices. Use when reviewing pull requests, examining code changes, or providing feedback on code quality.",
    keywords: ["pr-review"],
    body: "# Sentry Code Review\n\n## Review checklist\n\n### Security\n\n### Performance\n\n### Testing\n",
  },
  "code-review-excellence": {
    description: "Master effective code review practices to provide constructive feedback, catch bugs early, and foster knowledge sharing. Use when reviewing pull requests, establishing review standards, or mentoring developers.",
    keywords: ["pr-review"],
    body: "# Code Review Excellence\n\n## Review process\n",
  },
  "iterate-pr": {
    description: "Iterate on a PR until CI passes. Use when you need to fix CI failures, address review feedback, or continuously push fixes until all checks are green.",
    keywords: ["pr-review"],
    body: "# Iterate on PR until CI passes\n\n## Workflow\n",
  },
  commit: {
    description: "Create commits following Sentry conventions with proper conventional commit format and issue references.",
    keywords: ["pr-authoring"],
    body: "# Sentry Commit Messages\n\n## Format\n\n<type>(<scope>): <subject>\n",
  },
  "git-commit": {
    description: "Execute git commit with conventional commit message analysis, intelligent staging, and message generation. Use when the user asks to commit changes or create a git commit.",
    keywords: ["pr-authoring"],
    body: "# Git Commit with Conventional Commits\n\n## Workflow\n",
  },
  "pr-writer": {
    description: "Create pull requests following Sentry conventions. Use when opening PRs, writing PR descriptions, or preparing changes for review.",
    keywords: ["pr-authoring"],
    body: "# PR Writer\n\n## Title\n\n## Description: what changed and why\n",
  },
  "finishing-a-development-branch": {
    description: "Use when implementation is complete, all tests pass, and you need to decide how to integrate the work; guides completion by presenting options for merge, PR, or cleanup",
    keywords: ["pr-authoring"],
    body: "# Finishing a Development Branch\n\n## Step 1: verify tests\n",
  },
  brainstorming: {
    description: "You MUST use this before any creative work: creating features, building components, adding functionality, or modifying behavior. Explores intent, requirements and design before implementation.",
    keywords: ["planning"],
    body: "# Brainstorming Ideas Into Designs\n\n## The process\n",
  },
  "writing-plans": {
    description: "Use when you have a spec or requirements for a multi-step task, before touching code",
    keywords: ["planning"],
    body: "# Writing Plans\n\nWrite comprehensive implementation plans with exact file paths.\n\n## Task structure\n",
  },
  "executing-plans": {
    description: "Use when you have a written implementation plan to execute in a separate session with review checkpoints",
    keywords: ["coding"],
    body: "# Executing Plans\n\n## Step 1: load and review plan\n",
  },
  "subagent-driven-development": {
    description: "Use when executing implementation plans with independent tasks in the current session",
    keywords: ["orchestration"],
    body: "# Subagent-Driven Development\n\nDispatch a fresh subagent per task, with review between tasks.\n",
  },
  "dispatching-parallel-agents": {
    description: "Use when facing 2+ independent tasks that can be worked on without shared state or sequential dependencies",
    keywords: ["orchestration"],
    body: "# Dispatching Parallel Agents\n\n## When to use\n",
  },
  "using-git-worktrees": {
    description: "Use when starting feature work that needs isolation from the current workspace or before executing implementation plans; creates isolated git worktrees with safety verification",
    keywords: ["coding"],
    body: "# Using Git Worktrees\n\n## Directory selection\n",
  },
  "webapp-testing": {
    description: "Toolkit for interacting with and testing local web applications using Playwright. Supports verifying frontend functionality, debugging UI behavior, capturing browser screenshots, and viewing browser logs.",
    keywords: ["testing"],
    body: "# Web Application Testing\n\n## Decision tree\n",
  },
  "playwright-best-practices": {
    description: "Use when writing Playwright tests, fixing flaky tests, debugging failures, implementing the Page Object Model or configuring CI for end to end tests.",
    keywords: ["testing"],
    body: "# Playwright Best Practices\n\n## Locators\n\n## Flaky tests\n",
  },
  "frontend-design": {
    description: "Create distinctive, production-grade frontend interfaces with high design quality. Use this skill when the user asks to build web components, pages, or applications.",
    keywords: ["ui-ux"],
    body: "# Frontend design\n\n## Design thinking\n\n## Typography\n",
  },
  "web-design-guidelines": {
    description: "Review UI code for Web Interface Guidelines compliance. Use when asked to review my UI, check accessibility, audit design, review UX, or check my site against best practices.",
    keywords: ["ui-ux"],
    body: "# Web Interface Guidelines\n\n## How it works\n",
  },
  "vercel-react-best-practices": {
    description: "React and Next.js performance optimization guidelines from Vercel Engineering. Use when writing, reviewing, or refactoring React or Next.js code.",
    keywords: ["frontend"],
    size: 80_000,
    body: "# Vercel React Best Practices\n\n## Rule categories by priority\n\n### Eliminating waterfalls\n",
  },
  "security-review": {
    description: "Security code review for vulnerabilities. Use when asked to find vulnerabilities, check for security issues, audit security, or review code for injection, XSS, authentication, authorization and cryptography issues.",
    keywords: ["security"],
    body: "# Security Review\n\n## Confidence levels\n",
  },
  "differential-review": {
    description: "Performs security-focused differential review of code changes (PRs, commits, diffs): blast radius, git history, test coverage, and a written report.",
    keywords: ["security"],
    body: "# Differential Security Review\n\n## Workflow\n",
  },
  "doc-coauthoring": {
    description: "Guide users through a structured workflow for co-authoring documentation. Use when the user wants to write documentation, proposals, technical specs, decision docs, or similar structured content.",
    keywords: ["docs"],
    body: "# Doc Co-Authoring Workflow\n\n## Stage 1: context gathering\n",
  },
  "documentation-and-adrs": {
    description: "Records decisions and documentation. Use when making architectural decisions, changing public APIs, shipping features, or when you need to record context that future engineers and agents will need.",
    keywords: ["docs"],
    body: "# Documentation and ADRs\n\n## Architecture decision records\n\n## Changelog\n",
  },
  "diagram-design": {
    description: "Create clean, branded technical diagrams (architecture, flowchart, sequence, ER, timeline) as standalone HTML with inline SVG.",
    keywords: ["diagrams"],
    body: "# Diagram design\n\n## Diagram types\n",
  },
  humanizer: {
    description: "Remove signs of AI-generated writing from text. Use when editing or reviewing text to make it sound more natural and human-written.",
    keywords: ["writing"],
    body: "# Humanizer\n\n## Patterns to remove\n",
  },
  "writing-clearly-and-concisely": {
    description: "Use when writing prose humans will read: documentation, commit messages, error messages, explanations, reports, or UI text. Applies Strunk's rules for clearer, stronger writing.",
    keywords: ["writing"],
    body: "# Writing Clearly and Concisely\n\n## Rules\n",
  },
};

const learned: Record<string, Fixture & { name: string }> = {
  "ensemble-pr-checklist": {
    name: "Ensemble PR checklist",
    description: "How I like pull requests in Ensemble: docs in the same PR, screenshots for UI changes, no em dashes.",
    body: "## When to use\n\nOpening or reviewing a pull request in the ensemble repository.\n\n## How I like it done\n\nDocs move with code.\n",
    repos: ["ensemblework/ensemble"],
  },
  "weekly-digest": {
    name: "Weekly digest",
    description: "The Friday summary of what shipped and what is blocked.",
    body: "## When to use\n\nWriting the weekly digest for the team.\n",
  },
};

export const LIBRARY_FIXTURE: RankDoc[] = Object.entries(library).map(([slug, row]) => ({
  id: `lib:${slug}`,
  slug,
  name: slug,
  kind: "library",
  description: row.description,
  keywords: row.keywords,
  body: md(slug, row.description ?? "", row.body ?? ""),
  size: row.size ?? (row.body ?? "").length,
  ...(row.manualOnly ? { manualOnly: true } : {}),
}));

export const LEARNED_FIXTURE: RankDoc[] = Object.entries(learned).map(([slug, row]) => ({
  id: `learned:${slug}`,
  slug,
  name: row.name,
  kind: "learned",
  description: row.description,
  body: row.body,
  size: (row.body ?? "").length,
  ...(row.repos ? { repos: row.repos } : {}),
}));

export const FIXTURE: RankDoc[] = [...LIBRARY_FIXTURE, ...LEARNED_FIXTURE];
