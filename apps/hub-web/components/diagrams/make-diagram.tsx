"use client";

import { PenLine, Shapes } from "lucide-react";
import { useModuleOn } from "@/lib/use-module";
import { attachToAssistant } from "@/lib/assistant-attach";
import { MenuItem } from "../ui";
import { useLikeMeChoices, type LikeMePick } from "../assistant/like-me";

/** Opens the assistant with a prompt, and the choice picked with it. It does not send the message. */
export function prefillAssistant(text: string, asks?: LikeMePick) {
  window.dispatchEvent(new CustomEvent("ensemble:assistant-prefill", { detail: { text, ...(asks ? { asks } : {}) } }));
}

/** The tool a diagram prompt ends with: made as asked, or drawn the way the person draws. */
export type DiagramTool = "hub_create_diagram" | "hub_draw_like_me";

/**
 * A menu's diagram rows, hidden when the template leaves out diagrams: "Make a diagram", and "Draw it like me" when
 * the person can ask for that (their consent, a taught hand, diagram habits). `needsCode` marks an entry point that
 * only works by reading a repo (Context → Repos). Elsewhere, without Code, the prompt drops the repo read and the
 * diagram is drawn from the linked work. Each row closes the menu (`onPick`).
 */
export function MakeDiagramButton({
  prompt,
  subject,
  label = "Make a diagram",
  needsCode = false,
  onPick,
}: {
  prompt: (tool: DiagramTool) => string;
  /** What the diagram is of, as the person would say it ("“Venue move”"), for the request "Draw it like me" sends. */
  subject?: string;
  label?: string;
  needsCode?: boolean;
  onPick?: () => void;
}) {
  const diagramsOn = useModuleOn("diagrams");
  const codeOn = useModuleOn("code");
  const likeMe = useLikeMeChoices();
  if (!diagramsOn || (needsCode && !codeOn)) return null;
  const text = (tool: DiagramTool) => (codeOn ? prompt(tool) : withoutRepoReads(prompt(tool)));
  return (
    <>
      <MenuItem
        onClick={() => {
          onPick?.();
          prefillAssistant(text("hub_create_diagram"));
        }}
      >
        <Shapes size={13} aria-hidden />
        {label}
      </MenuItem>
      {/* The same diagram, drawn the way the person draws (their habits), with "Draw this like me" picked. */}
      {likeMe.draw ? (
        <MenuItem
          onClick={() => {
            onPick?.();
            // Sent at once with "Draw this like me" picked: the person's words are the request, and the steps for
            // the assistant go with it as the turn's context, not in their message. It is held for them to Apply.
            attachToAssistant({ send: true, prompt: `Draw a diagram of ${subject ?? "this"} like me.`, context: text("hub_draw_like_me"), asks: "draw" });
          }}
        >
          <PenLine size={13} aria-hidden />
          Draw it like me
        </MenuItem>
      ) : null}
    </>
  );
}

/** The same prompt without the repo read, for a template that leaves out Code. */
export function withoutRepoReads(text: string): string {
  return text.replace(", then hub_repo_overview for each linked repo", "").replace("Call hub_repo_overview with this repo id, then", "Call");
}

export function taskDiagramPrompt(id: string, title: string, tool: DiagramTool = "hub_create_diagram"): string {
  return `Make a diagram of this task (${id}): “${title}”. Call hub_diagram_context with this task id, then hub_repo_overview for each linked repo, then ${tool}. Draw only what those tools name.`;
}

export function projectDiagramPrompt(id: string, name: string, tool: DiagramTool = "hub_create_diagram"): string {
  return `Make a diagram of this project (${id}): “${name}”. Call hub_diagram_context with this project id, then hub_repo_overview for each linked repo, then ${tool}. Draw only what those tools name.`;
}

export function deliverableDiagramPrompt(id: string, title: string): string {
  return `Make a diagram of this deliverable (${id}): “${title}”. Call hub_diagram_context with this deliverable id, then hub_create_diagram. Draw only what that tool names.`;
}

export function repoDiagramPrompt(id: string, fullName: string): string {
  return `Make a diagram of this repository (${id}): ${fullName}. Call hub_repo_overview with this repo id, then hub_create_diagram. A link is enough. Draw only what the overview names.`;
}

export function refineDiagramPrompt(id: string, title: string, note: string): string {
  return `Refine diagram ${id} (“${title}”). ${note.trim()}\nRead it with hub_get_diagram before you edit. Use hub_edit_diagram and keep ids and locks.`;
}

export function refreshDiagramPrompt(id: string, title: string): string {
  return `Refresh diagram ${id} (“${title}”). The linked work changed since this drawing. Read it with hub_get_diagram, read the new context with hub_diagram_context or hub_repo_overview, then update it with hub_edit_diagram. Keep ids and locks.`;
}
