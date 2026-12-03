/**
 * What the Mac accepts from Ensemble on the web (doc 25 §5, §6). The server is
 * untrusted input: these checks run here whatever it sent. With "Accept
 * approvals from the web" on (the default), the run settings chosen there
 * (mode, internet, limits) apply here and the person may approve anything from
 * the web; with it off, web settings only narrow and risky answers stay here.
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { CODE_ENGINES, PullRequestPlan, pullRequestHeadRefusal } from "@ensemble/shared-types";
import { redactText } from "../lib/redact.js";
import type { AssignInput } from "../workspace/assign.js";
import { OUTSIDE_READ_TOOL, OUTSIDE_TOOL } from "../workspace/tools.js";
import { TRUST_TOOL } from "../workspace/trust.js";
import { withoutPageSection, type HostedAnswer, type JobSpec } from "./contract.js";
import type { RemoteSettings, SharedFolder } from "./store.js";

export type Refusal = { code: string; message: string };

export type LocalPlan = {
  title: string;
  description: string;
  /** The task page as Markdown: the local task's notes, which the agent's brief reads as the page. */
  page: string;
  assign: Omit<AssignInput, "taskId">;
};

export function sharedFolder(settings: RemoteSettings, label: string): SharedFolder | null {
  return settings.folders.find((row) => row.label === label) ?? null;
}

/** Labels, kinds and access only. Never a path (§4.2, §12). */
export function publishedFolders(settings: RemoteSettings) {
  return settings.folders.map((row) => ({ label: row.label, kind: row.kind, access: row.access }));
}

function httpsRepo(value: string): string | null {
  if (/^[\w.-]+\/[\w.-]+$/.test(value)) return `https://github.com/${value}.git`;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    if (!/^[\w.@:/~-]+$/.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * The hosted spec as a local assignment, or the reason the Mac refuses it.
 * `continueFrom` maps a hosted job id to the local job that ran it, when this
 * Mac ran it.
 */
export function planLocalJob(spec: JobSpec, settings: RemoteSettings, continueFrom: (hostedId: string) => string | null): LocalPlan | Refusal {
  const title = (spec.task?.title ?? spec.title ?? "").trim() || "Task from Ensemble on the web";
  const page = (spec.task?.page ?? "").trim();
  // A server that sends the page also puts it in the description for older computers; it is read once, as the page.
  const description = page ? withoutPageSection((spec.task?.description ?? "").trim(), page) : (spec.task?.description ?? "").trim();
  // A run that ends in a pull request (docs/24 §5.1), into any branch the person named.
  const plan = spec.pullRequest ? PullRequestPlan.safeParse(spec.pullRequest) : null;
  if (plan && !plan.success) return { code: "PULL_REQUEST_INVALID", message: "Update Ensemble on this computer: it could not read this task's pull request." };
  const pullRequest = plan?.success ? plan.data : null;
  const named = spec.branch?.trim() ?? "";
  const refusal = pullRequest && named ? pullRequestHeadRefusal(named, pullRequest.base) : null;
  if (refusal) return { code: "PULL_REQUEST_INVALID", message: refusal };
  // The branch the person picked on the web: as it is, a new one with that name, or an existing one.
  const branchMode = !named ? "as-is" : pullRequest ? "new" : spec.branchMode === "new" || spec.branchMode === "existing" ? spec.branchMode : "as-is";
  // Trust stays "none": a label from the web is not a trust grant. No mode needs one;
  // trust here only quiets Ask and lets an engine load the folder's own settings.
  const web = settings.acceptWebApprovals;
  const mode = spec.mode ?? (spec.unattended ? "unattended" : "ask");
  const assign: LocalPlan["assign"] = {
    kind: spec.kind,
    instructions: (spec.instructions ?? "").slice(0, 8000),
    branchMode,
    ...(branchMode !== "as-is" && named ? { branch: named } : {}),
    delivery: pullRequest ? "push" : spec.delivery,
    ...(pullRequest ? { pullRequest } : {}),
    // Without web settings, every commit asks here.
    askBeforePublish: web ? spec.askBeforePublish !== false : true,
    // Clone and fetch private repositories with this computer's sign-in, when the web's settings apply here.
    useCredentials: web && spec.useCredentials === true,
    // The web's sandbox choice applies when this computer accepts web settings; otherwise the web can only turn
    // it on. Left out, this computer's own Sandbox by default decides (`sandboxFor` in workspace/assign.ts).
    ...((web && spec.sandbox !== undefined) || spec.sandbox === true ? { sandbox: spec.sandbox } : {}),
    // The web's outside-folder choice applies when this computer accepts web settings; otherwise this computer's own setting.
    ...(web && spec.outsideAccess ? { outsideAccess: spec.outsideAccess } : {}),
    markDone: true,
    unattended: false,
    mode: web ? mode : "ask",
    trust: "none",
    // Without web settings, internet is this computer's own default unless the web turned it off.
    ...(web && spec.networkAccess !== undefined ? { network: spec.networkAccess } : spec.networkAccess === false ? { network: false } : {}),
    ...(spec.maxMinutes ? { maxMinutes: spec.maxMinutes } : {}),
    ...(spec.maxTurns ? { maxTurns: spec.maxTurns } : {}),
    ...(spec.maxToolCalls ? { maxToolCalls: spec.maxToolCalls } : {}),
    ...(spec.model?.trim() ? { model: spec.model.trim() } : {}),
    ...(spec.provider?.trim() ? { provider: spec.provider.trim() } : {}),
    // The person's own coding agent on this computer (Claude Code, Codex, Cursor's agent, GitHub Copilot), with their own sign-in.
    engine: CODE_ENGINES.find((engine) => engine === spec.provider?.trim()) ?? "ensemble",
    ...(spec.reasoningEffort?.trim() ? { reasoningEffort: spec.reasoningEffort.trim() } : {}),
    ...(spec.contextTier === "long_context" ? { contextTier: "long_context" as const } : {}),
    ...(spec.fast ? { fast: true } : {}),
  };
  // A turn of the Code tab's agent: the message continues the agent's own session; it never ends the task.
  const codeTurn = spec.kind === "code" && spec.chat === true && spec.surface === "code";
  if (codeTurn) {
    assign.chat = true;
    assign.surface = "code";
    assign.markDone = false;
    assign.branchMode = "as-is";
    delete assign.branch;
    delete assign.pullRequest;
    // A role that may not change files (a reviewer in a team, roles/team-run.ts) reads only here too.
    if (spec.accessMode === "review") assign.accessMode = "review";
  }
  const label = (spec.folderLabel ?? spec.folder ?? "").trim();
  if (spec.kind === "code") {
    const previous = spec.continueFromJobId ? continueFrom(spec.continueFromJobId) : null;
    if (previous) {
      assign.continueFromJobId = previous;
    } else if (codeTurn && spec.codeFolder?.trim()) {
      // Checked against the folders Code may use here before the run is made (accept.ts `codeFolderHere`).
      if (!settings.webEdit) return { code: "WEB_EDIT_OFF", message: "Changing code from the web is turned off on this computer. Turn it on there with `ensemble web edit on`." };
      assign.folder = spec.codeFolder.trim();
    } else if (codeTurn) {
      // No folder: a new empty folder in this computer's Ensemble workspace, as for a task with none.
    } else if (label) {
      const shared = sharedFolder(settings, label);
      if (!shared) return { code: "UNKNOWN_FOLDER", message: `This Mac has not shared a folder called “${label.slice(0, 60)}”. Add it on the Mac first.` };
      // A folder shared from the web's picker takes runs only while the web may change code here.
      if (shared.source === "web" && !settings.webEdit) return { code: "WEB_EDIT_OFF", message: `“${label.slice(0, 60)}” was shared from the web, and changing code from the web is turned off on this computer. Turn it on there with \`ensemble web edit on\`, or share the folder there with \`ensemble folders add\`.` };
      if (shared.kind === "repo") {
        assign.repoUrl = shared.path;
      } else {
        assign.folder = shared.path;
        assign.accessMode = shared.access === "review" || spec.accessMode === "review" ? "review" : "read-write";
      }
    } else if (spec.repoUrl?.trim()) {
      const value = spec.repoUrl.trim();
      const url = /^(git@[\w.-]+:|ssh:\/\/)[\w.@:/~-]+$/.test(value) ? value : httpsRepo(value);
      if (!url) return { code: "REPO_NOT_ALLOWED", message: "A remote task names a repository URL (https or SSH) or a folder shared on this computer, not a path." };
      assign.repoUrl = url;
    }
  }
  return { title, description, page, assign };
}

export function isRefusal(value: LocalPlan | Refusal): value is Refusal {
  return "code" in value;
}

export type LocalDecision = {
  id: string;
  event: string;
  toolName: string;
  title: string;
  detail: unknown;
  status: string;
};

const detailOf = (row: LocalDecision) => (typeof row.detail === "object" && row.detail !== null ? (row.detail as Record<string, unknown>) : {});

export function decisionOptions(row: LocalDecision): string[] {
  const options = detailOf(row).options;
  return Array.isArray(options) ? options.filter((item): item is string => typeof item === "string") : [];
}

/** What the phone answer is bound to: this local question, this tool, this command. */
export function actionHash(row: LocalDecision): string {
  const command = detailOf(row).command;
  return createHash("sha256")
    .update(JSON.stringify([row.id, row.event, row.toolName, row.title, typeof command === "string" ? command : null, decisionOptions(row)]))
    .digest("hex");
}

/**
 * The tier is decided here, when the Mac asks (§5.1, §12): a push, a path
 * outside the folder, and a new grant of trust are high risk. Ordinary model
 * questions are not, whatever their wording.
 */
export function riskOf(row: Pick<LocalDecision, "toolName">): "ordinary" | "high" {
  return row.toolName === "git push" || row.toolName === OUTSIDE_TOOL || row.toolName === OUTSIDE_READ_TOOL || row.toolName === TRUST_TOOL ? "high" : "ordinary";
}

export type AnswerVerdict =
  | { kind: "wait" }
  | { kind: "stop"; why: string }
  | { kind: "apply"; decision: "allow" | "deny"; reason: string | null; scope?: "session"; auto?: true }
  | { kind: "refuse"; why: string };

/** A permission the web may answer "for this run": it becomes a rule of that run here. A push is confirmed each time. */
export function takesRunAnswer(local: Pick<LocalDecision, "event" | "toolName">): boolean {
  return local.event !== "question" && local.toolName !== "git push";
}

/**
 * A hosted answer is applied only to the question the Mac asked: the same
 * hosted id, the same action, still pending here, once or (a permission) for
 * this run, and a tier a phone may answer. First answer wins, on the Mac or the phone.
 * `auto`: the web answered a question because nobody did; it is applied as Ensemble's
 * own answer here too, so the agent hears it was not the person's.
 */
export function judgeAnswer(input: { askedId: string; hash: string; risk: "ordinary" | "high"; local: LocalDecision | null; answer: HostedAnswer; acceptWeb?: boolean }): AnswerVerdict {
  const { answer, local } = input;
  if (!local || local.status !== "pending") return { kind: "stop", why: "answered on the Mac" };
  if (answer.id && answer.id !== input.askedId) return { kind: "refuse", why: "The answer was for a different question." };
  if (answer.status === "pending") return { kind: "wait" };
  if (answer.status === "expired") return { kind: "stop", why: "expired on the web" };
  if (!answer.decision) return { kind: "refuse", why: "The answer had no allow or deny." };
  if (answer.actionHash && answer.actionHash !== input.hash) return { kind: "refuse", why: "The answer was for a different action." };
  const forRun = answer.scope === "session" && takesRunAnswer(local);
  if (answer.scope && answer.scope !== "once" && !forRun) return { kind: "refuse", why: `A remote answer is for this question only, not “${answer.scope}”.` };
  if (answer.auto && (local.event !== "question" || forRun)) return { kind: "refuse", why: "Ensemble answers only a question for you, once." };
  const scope = forRun ? { scope: "session" as const } : {};
  const auto = answer.auto ? { auto: true as const } : {};
  if (answer.decision === "deny") return { kind: "apply", decision: "deny", reason: null, ...scope, ...auto };
  if (input.risk === "high" && !input.acceptWeb) return { kind: "refuse", why: "This computer accepts this answer only on the computer." };
  if (local.event !== "question") return { kind: "apply", decision: "allow", reason: null, ...scope };
  const options = decisionOptions(local);
  const custom = detailOf(local).allowCustom === true;
  const reason = answer.reason?.slice(0, 500) ?? null;
  if (reason !== null && options.length && !custom && !options.includes(reason)) return { kind: "refuse", why: "The answer was not one of the choices the Mac offered." };
  return { kind: "apply", decision: "allow", reason, ...auto };
}

const HOME = homedir();

/** Outgoing text: known secret shapes removed, the home folder shortened. */
export function scrubOutgoing(value: string): string {
  const shortened = HOME && HOME !== "/" ? value.split(HOME).join("~") : value;
  return redactText(shortened);
}
