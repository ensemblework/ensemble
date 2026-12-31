/**
 * A node's three agent permission modes, as Ensemble stores and gates them
 * (`apps/hub-api/src/workspace/trust.ts` in ensemblework/ensemble).
 *
 * - Ask permissions (`ask`): commands and edits wait for approval. Reading goes ahead.
 * - Review only (`review`): tool calls in the run's folder go ahead. Only a decision
 *   question reaches the owner. This is the default for every node, including one
 *   that has never stored a mode.
 * - Run unattended (`unattended`): the run takes the recommended path and finishes.
 *   It waits only when it is truly blocked (an administrator command, a consent
 *   question, or a limit that refuses the action when nobody is there).
 *
 * Ensemble stores a mode as a pair on the job (`accessMode` + `unattended`), not as
 * the enum. `commandGate` is that gate, copied so a card this site receives is
 * judged the same way. The node's own choice is `autonomy.permissionMode` when the
 * hub keeps it, and this browser's memory until then. It is never a global setting
 * and never a control in the chat input.
 */
import { computerDecision, computerOptions } from "./checkpoints";
import { decisionBody } from "./decisions";
import type { DecisionBody } from "./types";

export type PermissionMode = "ask" | "review" | "unattended";

/** The three choices, in the order the node's settings show them. Review only is the default. */
export const PERMISSION_MODES: readonly { id: PermissionMode; title: string; hint: string }[] = [
  { id: "ask", title: "Ask permissions", hint: "Every significant permission, such as running code, waits for your approval. Reading goes ahead." },
  { id: "review", title: "Review only", hint: "Tool calls go ahead. Only a decision, such as path A or path B, waits for you." },
  { id: "unattended", title: "Run unattended", hint: "It takes the recommended path and finishes. It waits only when it is truly blocked." },
];

/** `auto` is Review only. `review` is Ensemble's read-only grant, a different thing. */
export type AccessMode = "review" | "read-write" | "auto";

/** The stored pair for a run mode. Copied from Ensemble's `storedMode`. */
export function storedMode(mode: PermissionMode): { accessMode: "read-write" | "auto"; unattended: boolean } {
  if (mode === "unattended") return { accessMode: "read-write", unattended: true };
  if (mode === "review") return { accessMode: "auto", unattended: false };
  return { accessMode: "read-write", unattended: false };
}

/** The mode a stored job pair is. Copied from Ensemble's `runModeOf`. */
export function runModeOf(job: { accessMode: string; unattended: boolean }): PermissionMode {
  if (job.unattended) return "unattended";
  return job.accessMode === "auto" ? "review" : "ask";
}

/** `remote`: a session on another computer. `escape`: a command outside the OS sandbox. */
export type GateAction = "command" | "write" | "network" | "credential" | "outside" | "push" | "remote" | "escape";
export type GateResult = "allow" | "block" | "prompt";
export type OutsideZone = "workspace" | "temp" | "outside";
export type SandboxStrength = "strong" | "advisory" | "ask";

/**
 * What the run's mode does with one action. Copied from Ensemble's `commandGate`.
 * "block" comes only from a limit the person chose (the read-only grant, "No access"
 * with nobody to ask).
 */
export function commandGate(input: {
  trusted: boolean;
  /** `orchestration.runWithoutAsking`. An explicit path rule stays silent either way. */
  silentWorkspace: boolean;
  explicitTrust: boolean;
  unattended: boolean;
  accessMode: AccessMode;
  action: GateAction;
  inside: boolean;
  strength?: SandboxStrength;
  /** The OS sandbox is on for this run. Unset means on. */
  sandboxed?: boolean;
  /** For an outside path: whether it would be written, not only read. Unset means written. */
  outsideWrite?: boolean;
  /** Settings → outside the work folder (beyond the workspace). Unset means read only. */
  outsideAccess?: "none" | "read" | "read-write";
  /** For an outside path: where it lies. Unset means beyond the workspace. */
  zone?: OutsideZone;
  /**
   * The run's commands go through Ensemble's own runner, whose sandbox keeps a read-only run's folder read only.
   * Unset means they may not.
   */
  folderReadOnly?: boolean;
}): GateResult {
  const strength = input.strength ?? "strong";
  const readOnly = input.accessMode === "review";
  if (!input.inside || input.action === "outside") {
    const write = input.outsideWrite ?? true;
    if (readOnly && write) return "block";
    if (!write) {
      if (input.zone !== "workspace" && input.zone !== "temp" && input.sandboxed !== false && input.outsideAccess === "none") return input.unattended ? "block" : "prompt";
      return "allow";
    }
    if (input.unattended) {
      return input.zone !== "workspace" && input.zone !== "temp" && input.sandboxed !== false && input.outsideAccess === "none" ? "block" : "allow";
    }
    if (input.zone === "temp") return input.accessMode === "auto" ? "allow" : "prompt";
    if (input.zone !== "workspace" && input.outsideAccess === "read-write") return "allow";
    return "prompt";
  }
  if (readOnly) {
    if (input.action === "write" || input.action === "network" || input.action === "push" || input.action === "credential" || input.action === "remote" || input.action === "escape") return "block";
    if (strength === "strong" && input.folderReadOnly === true) return "allow";
    return input.unattended ? "block" : "prompt";
  }
  if (input.unattended) return "allow";
  if (input.action === "remote" || input.action === "escape") return "prompt";
  if (input.accessMode === "auto") return "allow";
  if (input.action === "push") return input.trusted && (input.explicitTrust || input.silentWorkspace) ? "allow" : "prompt";
  if (input.action === "credential" || input.action === "network") return "prompt";
  if (strength === "ask") return "prompt";
  const silent = input.explicitTrust || (input.trusted && input.silentWorkspace);
  return silent ? "allow" : "prompt";
}

/** A permission the gate can allow, or a decision question with options. */
export type PermissionAsk =
  | { kind: "permission"; action: GateAction; inside: boolean; blocked?: boolean }
  | { kind: "decision"; options: readonly string[]; recommended: string | null; blocked?: boolean };

export type PromptResult = { prompt: true } | { prompt: false; resolution: "allow" } | { prompt: false; resolution: "choose"; choice: string };

/**
 * Whether this ask reaches the owner. Review only allows an ordinary tool call
 * (command, edit, network) inside the folder and still asks a decision. Run
 * unattended answers a decision with its recommended option. A blocked ask
 * (administrator, consent, or a hard refusal) reaches the owner in every mode.
 */
export function agentPrompt(mode: PermissionMode, ask: PermissionAsk): PromptResult {
  if (ask.blocked) return { prompt: true };
  if (ask.kind === "decision") {
    if (mode !== "unattended") return { prompt: true };
    const recommended = ask.recommended && ask.options.includes(ask.recommended) ? ask.recommended : null;
    const choice = recommended ?? ask.options[0];
    if (!choice) return { prompt: true };
    return { prompt: false, resolution: "choose", choice };
  }
  const stored = storedMode(mode);
  const verdict = commandGate({
    trusted: false,
    silentWorkspace: false,
    explicitTrust: false,
    unattended: stored.unattended,
    accessMode: stored.accessMode,
    action: ask.action,
    inside: ask.inside,
  });
  if (verdict === "allow") return { prompt: false, resolution: "allow" };
  return { prompt: true };
}

/** Administrator commands and consent questions are asked in every mode, including Run unattended. */
const BLOCKED_TEXT = /\b(sudo|administrator|password|passphrase|credential|secret|api key|token|destructive|live site)\b/i;
/** A program that opens a session on another computer: Review only still asks. */
const REMOTE_TEXT = /\b(ssh|scp|sftp|\bnc\b|ncat)\b/;

type CardData = Record<string, unknown>;

function cardText(data: CardData): string {
  return [data.title, data.command, data.call, data.label].filter((value): value is string => typeof value === "string").join("\n");
}

function optionList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((option): option is string => typeof option === "string" && option.trim().length > 0) : [];
}

/**
 * The ask a chat card is, for the three modes. Computer and run-permission cards
 * are tool calls. A run question is a decision. Sudo always blocks. Posts, crew
 * adds, logins, disclosures and node proposals are the node's other autonomy
 * settings, not these modes, so they are left alone.
 */
export function askOfCard(data: CardData | null | undefined): PermissionAsk | null {
  if (!data || typeof data.type !== "string") return null;
  if (data.type === "sudo") return { kind: "permission", action: "command", inside: true, blocked: true };
  if (data.type !== "run_decision" && data.type !== "computer") return null;
  const text = cardText(data);
  const blocked = data.blocked === true || data.confirm === true || BLOCKED_TEXT.test(text);
  if (data.type === "run_decision" && data.event === "question") {
    return { kind: "decision", options: optionList(data.options), recommended: typeof data.recommended === "string" ? data.recommended : null, blocked };
  }
  const folderGrant = data.type === "computer" && (data.scope === "folder" || data.capability === "folder") && typeof data.call !== "string" && typeof data.command !== "string";
  return { kind: "permission", action: REMOTE_TEXT.test(text) ? "remote" : "command", inside: !folderGrant, blocked };
}

/** The narrowest allow a computer card offers, so a quiet allow is once, not forever. */
export function narrowAllow(options: readonly string[]): string {
  return options.find((option) => /\bonce\b/i.test(option)) ?? options.find((option) => /this run/i.test(option)) ?? options[options.length - 1] ?? "Once";
}

/** The answer to send when the mode does not ask, or null when the owner still decides. */
export function quietAnswer(mode: PermissionMode, data: CardData): { body: DecisionBody; option: string | null } | null {
  const ask = askOfCard(data);
  if (!ask) return null;
  const gate = agentPrompt(mode, ask);
  if (gate.prompt) return null;
  if (gate.resolution === "choose") return { body: decisionBody({ allow: true, answer: gate.choice }), option: gate.choice };
  if (data.type === "computer") {
    const option = narrowAllow(computerOptions(data));
    return { body: computerDecision(option), option };
  }
  return { body: decisionBody({ allow: true }), option: null };
}

export function isPermissionMode(value: unknown): value is PermissionMode {
  return value === "ask" || value === "review" || value === "unattended";
}

/** Where a node's choice is kept in this browser until the hub stores `autonomy.permissionMode`. */
export type ModeMemory = { get(nodeId: string): string | null; set(nodeId: string, mode: PermissionMode): void };

const memoryKey = (nodeId: string) => `node.permission-mode.v1:${nodeId}`;
/** This page's copy, so a private window that refuses storage still keeps the choice until reload. */
const sessionModes = new Map<string, PermissionMode>();

/** This browser's copy. A private window that refuses storage reads as empty, so the node stays Review only. */
export function browserModeMemory(): ModeMemory {
  return {
    get(nodeId) {
      try {
        return globalThis.localStorage?.getItem(memoryKey(nodeId)) ?? sessionModes.get(nodeId) ?? null;
      } catch {
        return sessionModes.get(nodeId) ?? null;
      }
    },
    set(nodeId, mode) {
      sessionModes.set(nodeId, mode);
      try {
        globalThis.localStorage?.setItem(memoryKey(nodeId), mode);
      } catch {
        // Private browsing, or storage turned off: the choice still applies for this page.
      }
    },
  };
}

export type NodeModeSource = { id?: string; permissionMode?: unknown; autonomy?: { permissionMode?: unknown } | null } | null | undefined;

/**
 * The mode this node runs in. A value the hub stored wins. Otherwise this
 * browser's copy. A new node, and any node with nothing stored, is Review only.
 */
export function nodePermissionMode(node: NodeModeSource, memory?: ModeMemory | null): PermissionMode {
  if (isPermissionMode(node?.permissionMode)) return node.permissionMode;
  if (isPermissionMode(node?.autonomy?.permissionMode)) return node.autonomy.permissionMode;
  const stored = node?.id && memory ? memory.get(node.id) : null;
  return isPermissionMode(stored) ? stored : "review";
}

const modeListeners = new Set<() => void>();
let modeEpoch = 0;

/** So an open chat picks up a mode saved in this node's settings. */
export function subscribePermissionMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

export function permissionModeEpoch(): number {
  return modeEpoch;
}

/** Remember the choice here, and the body to send so the hub keeps it once it accepts the key. */
export function permissionModePatch(nodeId: string, mode: PermissionMode, memory: ModeMemory): { autonomy: { permissionMode: PermissionMode } } {
  memory.set(nodeId, mode);
  modeEpoch += 1;
  for (const listener of modeListeners) listener();
  return { autonomy: { permissionMode: mode } };
}
