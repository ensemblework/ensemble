import { fileFormat, type FileKind } from "@ensemble/shared-types";
import {
  AtSign,
  BookOpen,
  Calendar,
  ChartSpline,
  CheckSquare,
  File,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderKanban,
  GitBranch,
  MessagesSquare,
  Paperclip,
  Presentation,
  SquareKanban,
  Target,
  NotebookText,
  User,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { MentionMenuItem } from "@/lib/mentions/menu";
import { EnsembleIcon } from "@/components/agent-icon";

const KIND_ICON: Record<string, LucideIcon> = {
  people: User,
  project: FolderKanban,
  repo: GitBranch,
  task: CheckSquare,
  deliverable: Target,
  skill: BookOpen,
  diagram: Waypoints,
  plot: ChartSpline,
  "plot-space": ChartSpline,
  dataset: ChartSpline,
  file: Paperclip,
  page: FileText,
  meeting: NotebookText,
  board: SquareKanban,
  room: MessagesSquare,
  ensemble: EnsembleIcon,
  date: Calendar,
};

const FILE_ICON: Record<FileKind, LucideIcon> = {
  pdf: FileText,
  document: FileText,
  slides: Presentation,
  sheet: FileSpreadsheet,
  image: FileImage,
  text: FileText,
  code: FileCode,
  audio: FileAudio,
  video: FileVideo,
  other: File,
};

/** The icon for a record of `kind`; a file's follows its format, from its name. */
export function kindIcon(kind: string, label = ""): LucideIcon {
  if (kind === "file" && label) return FILE_ICON[fileFormat(label).kind] ?? Paperclip;
  return KIND_ICON[kind] ?? AtSign;
}

/** The icon for an @ menu row. Groups and hints show a plain "@" instead. */
export function mentionIcon(item: MentionMenuItem): LucideIcon | null {
  if (item.type === "group" || item.type === "hint") return null;
  if (item.type === "entity" && item.kind === "file") return FILE_ICON[fileFormat(item.label).kind] ?? File;
  return kindIcon(item.kind);
}

/** The small text at the end of a row: the kind ("Person") or the group's prefix ("@people:"). */
export function mentionBadge(item: MentionMenuItem): string | null {
  if (item.type === "entity") return item.kindLabel ?? null;
  // Picking it asks the AI, not a mention: say so before it is picked.
  if (item.type === "action" && item.kind === "ensemble") return "AI";
  if (item.type === "group") return item.shortcut ?? null;
  return null;
}
