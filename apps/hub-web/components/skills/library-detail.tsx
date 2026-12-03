"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SkillSource } from "@ensemble/shared-types";
import { ArrowUpRight, ChevronRight, FileText, Hand, Link as LinkIcon, RefreshCw, Terminal, Trash2 } from "lucide-react";
import { memo, useState } from "react";
import { confirmAction } from "@/components/ask-dialog";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { ExportMenu } from "@/components/export-menu";
import { ShareButton } from "@/components/sharing/share-dialog";
import { useToast } from "@/components/toast";
import { InfoTip, cx } from "@/components/ui";
import { api, type SkillRecord } from "@/lib/api";
import { plural, shortDate } from "@/lib/format";
import { skillDoc } from "@/lib/export/items";
import { skillPreview } from "@/lib/skill-preview";
import { updateAvailable } from "@ensemble/skill-library/upstream";
import { cardDescription, hostOf, isManualOnly, shortCommit, skillFiles } from "./library";
import { removeSkill } from "./skill-data";
import { SaveLine, SkillBody, ViewSwitch, useSkillBody, useSkillView } from "./skill-library";
import { VersionHistory } from "./version-history";

type GithubSource = Extract<SkillSource, { kind: "github" }>;

export const FILES_TIP = "Ensemble keeps only SKILL.md. When an agent uses the skill, your computer fetches these files from GitHub at this commit and checks each one.";
export const NO_LICENCE_TIP = "No licence was found in the skill or its repository: you may not be allowed to reuse or share it. It still works for your own use.";

/** The licence ⓘ: where the licence was read, and where its text is. */
export function licenceTip(license: string, body: string): string {
  const fromSkill = skillPreview(body).meta.some(([key]) => key === "license");
  return fromSkill
    ? `${license}, from the skill's front matter. The full text is in the repository's LICENSE file.`
    : `${license}, from the repository. The full text is in its LICENSE file.`;
}

/** A GitHub link to the skill's folder, or one of its files, at the commit it was fetched from. */
export function githubUrl(source: GithubSource, file?: string): string {
  const folder = source.path === "." ? "" : source.path;
  const path = [folder, file].filter(Boolean).join("/");
  return `https://github.com/${source.repo}/${file ? "blob" : "tree"}/${source.commit}${path ? `/${path}` : ""}`;
}

/** "4.8 KB" */
export function fileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

const Sep = ({ className }: { className?: string }) => <span className={cx("mx-1.5 text-faint", className)} aria-hidden>·</span>;

/**
 * A Library skill: its text from SKILL.md, where it came from, its files and history. `name` is the name
 * its list row shows (the catalog's). Typing in the list's search never re-renders it.
 */
export const LibraryDetail = memo(function LibraryDetail({ skill, name, unreachable = false, onReview, onRemoved }: { skill: SkillRecord; name: string; unreachable?: boolean; onReview: (id: string) => void; onRemoved: (id: string) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { body, state, type, restore } = useSkillBody(skill);
  const [view, setView] = useSkillView();
  const remove = useMutation({
    mutationFn: () => api.deleteSkill(skill.id),
    onSuccess: () => {
      removeSkill(client, skill.id);
      onRemoved(skill.id);
    },
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  const confirmRemove = async () => {
    // The roles that use it: it leaves them too. Without the list (roles off, offline), the plain note.
    const roles = await client.fetchQuery({ queryKey: ["roles"], queryFn: api.roles, staleTime: 30_000 }).then((data) => data.roles.filter((role) => role.skillIds.includes(skill.id)).map((role) => role.name), () => []);
    const ok = await confirmAction({
      title: `Remove ${name}?`,
      body: roles.length ? `${joinNames(roles)} ${roles.length === 1 ? "uses" : "use"} it. It leaves ${roles.length === 1 ? "it" : "them"} too.`
        : skill.source?.kind === "text" ? "You can add it again from the file." : "You can add it again from its source.",
      confirm: "Remove",
      danger: true,
    });
    if (ok) remove.mutate();
  };
  return (
    <div className="tile min-w-0 rounded-lg bg-panel p-5" data-skill-detail={skill.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="break-words text-[16px] font-semibold leading-snug">{name}</h2>
          {skill.description ? <p className="mt-0.5 text-[13px] text-muted">{cardDescription(skill.description)}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ViewSwitch view={view} onChange={setView} />
          <ExportMenu load={() => skillDoc({ ...skill, name, body })} />
          <ShareButton target={{ kind: "skill", resourceId: skill.id, title: name }} />
        </div>
      </div>
      <SourceLine skill={skill} />
      {isManualOnly(skill) ? (
        <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-muted">
          <Hand size={13} aria-hidden /> Run by hand: agents use it only when you name it.
        </p>
      ) : null}
      {updateAvailable(skill.source, skill.upstream) ? <UpdateBanner skill={skill} onReview={() => onReview(skill.id)} />
        : unreachable ? <p className="mt-3 text-[12.5px] text-muted">Its source can&apos;t be reached. It keeps working as it is.</p>
          : null}
      <SkillBody view={view} body={body} label="SKILL.md" onType={type} />
      <SaveLine state={state} lastUsedAt={skill.lastUsedAt} />
      {skill.source?.kind === "github" ? <SkillFiles source={skill.source} /> : null}
      <VersionHistory skill={skill} restoring={restore.isPending} onRestore={(version) => restore.mutateAsync(version)} />
      <div className="mt-4 border-t border-line pt-3">
        <button type="button" className="btn-ghost -ml-2 hover:text-danger" disabled={remove.isPending} onClick={() => void confirmRemove()}>
          <Trash2 size={13} aria-hidden /> Remove from library
        </button>
      </div>
    </div>
  );
});

/** "Builder and Reviewer", "Builder, Tester and Reviewer". */
function joinNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Where the skill came from: repository, commit, licence, files and when, with a link to the source. */
export function SourceLine({ skill }: { skill: SkillRecord }) {
  const source = skill.source;
  const when = skill.fetchedAt ?? skill.versions.at(-1)?.createdAt ?? null;
  if (source?.kind === "github") {
    const { references, scripts } = skillFiles(source);
    const others = references.length + scripts.length;
    return (
      <SourceParts>
        <SourcePart first className="[overflow-wrap:anywhere]">
          <ProviderLogo id="github" size={13} className="mr-1.5 shrink-0" />
          <span className="min-w-0 text-ink">{source.repo}</span>
        </SourcePart>
        <SourcePart><span className="font-mono text-[11.5px]">{shortCommit(source.commit)}</span></SourcePart>
        {/* The ⓘ keeps its own space on the left of the next dot. */}
        <SourcePart className="-mr-1.5">
          <span>{skill.license ?? "No licence"}</span>
          <InfoTip text={skill.license ? licenceTip(skill.license, skill.body) : NO_LICENCE_TIP} label="About the licence" />
        </SourcePart>
        {others ? <SourcePart>{plural(others, "file")}{scripts.length ? ` · ${plural(scripts.length, "script")}` : ""}</SourcePart> : null}
        <SourcePart>{skill.edited ? "Edited by you" : `Fetched ${shortDate(when)}`}</SourcePart>
        <ViewSource href={githubUrl(source)} />
      </SourceParts>
    );
  }
  if (source?.kind === "url") {
    return (
      <SourceParts>
        <SourcePart first className="[overflow-wrap:anywhere]">
          <LinkIcon size={13} className="mr-1.5 shrink-0" aria-hidden />
          <span className="min-w-0 text-ink">{hostOf(source.url)}</span>
        </SourcePart>
        <SourcePart>{skill.edited ? "Edited by you" : `Fetched ${shortDate(when)}`}</SourcePart>
        <ViewSource href={source.url} />
      </SourceParts>
    );
  }
  return (
    <SourceParts>
      <SourcePart first>
        <FileText size={13} className="mr-1.5 shrink-0" aria-hidden />
        <span className="text-ink">Added from a file</span>
      </SourcePart>
      <SourcePart>Added {shortDate(when)}</SourcePart>
    </SourceParts>
  );
}

/**
 * The source line's parts with a dot between them. The line wraps only between parts, so a dot always
 * travels with the part after it, and a dot that would start a line sits in the clipped space left of the
 * line: no line starts or ends with a dot.
 */
function SourceParts({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-3 [clip-path:inset(-12px_-12px_-12px_0)]" data-testid="skill-source">
      <div className="-ml-4 flex flex-wrap items-center gap-y-0.5 text-[12.5px] text-muted">{children}</div>
    </div>
  );
}

/** One part of the source line, with the dot before it (the first part: in its place, without one). */
function SourcePart({ first = false, className, children }: { first?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <span className={cx("flex min-w-0 items-center", first && "ml-4", className)} data-source-part>
      {first ? null : <span className="w-4 shrink-0 text-center text-faint" aria-hidden>·</span>}
      {children}
    </span>
  );
}

function ViewSource({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-[3px] pl-3 font-medium text-accent hover:underline" aria-label="View source (opens in a new tab)">
      View source <ArrowUpRight size={12} aria-hidden />
    </a>
  );
}

export function UpdateBanner({ skill, onReview }: { skill: SkillRecord; onReview: () => void }) {
  const commit = skill.upstream?.commit;
  return (
    <div
      role="status"
      className="mt-3 flex items-center gap-2 rounded-md border py-1.5 pl-3 pr-1.5 text-[12.5px]"
      style={{ borderColor: "color-mix(in srgb, var(--accent) 35%, var(--line))", background: "color-mix(in srgb, var(--accent) 7%, var(--panel))" }}
    >
      <RefreshCw size={13} className="shrink-0 text-accent" aria-hidden />
      <span className="min-w-0">
        <b className="font-semibold">Update available</b>
        {commit ? <span className="max-sm:hidden"><Sep /><span className="font-mono text-[11.5px]">{shortCommit(commit)}</span></span> : null}
      </span>
      <span className="flex-1" />
      <button type="button" className="btn shrink-0" onClick={onReview}>Review update</button>
    </div>
  );
}

/** The files beside SKILL.md: references, and scripts the agent may run, each linked on GitHub. */
export function SkillFiles({ source }: { source: GithubSource }) {
  const [open, setOpen] = useState(false);
  const { references, scripts } = skillFiles(source);
  const count = references.length + scripts.length;
  if (!count) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-3 flex items-center gap-1 text-[13px] font-medium">
        <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} aria-hidden />
        Files<span className="ml-1 font-normal text-faint">{count}</span>
      </button>
      {open ? (
        <div className="mt-1.5 grid gap-2.5">
          {references.length ? (
            <div>
              <h4 className="mb-0.5 ml-2 flex items-center gap-1 text-[11.5px] font-medium text-faint">Reference files <InfoTip text={FILES_TIP} label="About files" /></h4>
              {references.map((file) => <FileRow key={file.path} source={source} path={file.path} size={file.size} script={false} />)}
            </div>
          ) : null}
          {scripts.length ? (
            <div>
              <h4 className="mb-0.5 ml-2 flex min-h-6 items-center text-[11.5px] font-medium text-faint">Scripts the agent may run</h4>
              {scripts.map((file) => <FileRow key={file.path} source={source} path={file.path} size={file.size} script />)}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function FileRow({ source, path, size, script }: { source: GithubSource; path: string; size: number; script: boolean }) {
  const Icon = script ? Terminal : FileText;
  return (
    <a href={githubUrl(source, path)} target="_blank" rel="noreferrer" className="row-tile flex items-center gap-2 rounded-md px-2 py-1 text-[12.5px]" title="Open on GitHub at this commit" aria-label={`${path} (opens in a new tab)`}>
      <Icon size={13} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 truncate font-mono text-[12px]">{path}</span>
      <span className="ml-auto shrink-0 text-[11.5px] text-faint">{fileSize(size)}</span>
    </a>
  );
}
