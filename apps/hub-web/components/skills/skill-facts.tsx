"use client";

import { parseSkillMd, type SkillCandidate } from "@ensemble/skill-library";
import { FileText, Terminal } from "lucide-react";
import { InfoTip } from "@/components/ui";
import { FILES_TIP, fileSize, githubUrl } from "./library-detail";
import { hostOf, shortCommit, skillFiles } from "./library";

/** "About it": the facts of a skill read from its source, then its files. */
export function SkillFacts({ candidate }: { candidate: SkillCandidate }) {
  const { source } = candidate;
  const parsed = parseSkillMd(candidate.body, candidate.path.split("/").pop());
  const tools = parsed.ok ? parsed.allowedTools : [];
  const version = parsed.ok && typeof parsed.metadata.version !== "object" ? parsed.metadata.version : null;
  const { references, scripts } = skillFiles(source);
  return (
    <aside className="min-w-0">
      <h3 className="mb-1 text-[11.5px] font-medium text-faint">About it</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12.5px] [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-faint">
        <dt>Name</dt>
        <dd className="font-mono text-[11.5px]">{candidate.slug}</dd>
        <dt>Source</dt>
        <dd>
          {source.kind === "github" ? <a className="text-accent hover:underline" href={githubUrl(source)} target="_blank" rel="noreferrer" aria-label={`${source.repo} (opens in a new tab)`}>{source.repo}</a>
            : source.kind === "url" ? <a className="text-accent hover:underline" href={source.url} target="_blank" rel="noreferrer" aria-label={`${hostOf(source.url)} (opens in a new tab)`}>{hostOf(source.url)}</a>
              : "A file"}
        </dd>
        {source.kind === "github" ? (
          <>
            <dt>Commit</dt>
            <dd className="font-mono text-[11.5px]">{shortCommit(source.commit)}</dd>
          </>
        ) : null}
        <dt>Licence</dt>
        <dd>
          {candidate.license ?? "No licence"}
          {candidate.license ? null : <span className="block text-[11.5px] text-faint">You may not be allowed to reuse or share it.</span>}
        </dd>
        <dt>Size</dt>
        <dd>{candidate.body.length.toLocaleString("en-US")} characters</dd>
        {candidate.manualOnly ? (
          <>
            <dt>Runs</dt>
            <dd>By hand only</dd>
          </>
        ) : null}
        {tools.length ? (
          <>
            <dt>Allowed tools</dt>
            <dd>{tools.join(", ")}</dd>
          </>
        ) : null}
        {version !== null && version !== undefined && version !== "" ? (
          <>
            <dt>Version</dt>
            <dd>{String(version)}</dd>
          </>
        ) : null}
      </dl>
      {source.kind === "github" ? (
        <>
          <h3 className="mb-1 mt-3.5 flex items-center gap-1 text-[11.5px] font-medium text-faint">Reference files <InfoTip text={FILES_TIP} label="About files" /></h3>
          {references.length ? references.map((file) => (
            <a key={file.path} href={githubUrl(source, file.path)} target="_blank" rel="noreferrer" className="row-tile flex items-center gap-2 rounded-md py-0.5 text-[12.5px]" title="Open on GitHub at this commit" aria-label={`${file.path} (opens in a new tab)`}>
              <FileText size={13} className="shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 truncate font-mono text-[12px]">{file.path}</span>
              <span className="ml-auto shrink-0 text-[11.5px] text-faint">{fileSize(file.size)}</span>
            </a>
          )) : <span className="text-[12px] text-faint">None</span>}
          {scripts.length ? (
            <>
              <h3 className="mb-1 mt-3.5 flex items-center gap-1 text-[11.5px] font-medium text-faint"><Terminal size={12} className="text-warn" aria-hidden /> Scripts the agent may run</h3>
              {scripts.map((file) => (
                <a key={file.path} href={githubUrl(source, file.path)} target="_blank" rel="noreferrer" className="row-tile flex items-center gap-2 rounded-md py-0.5 text-[12.5px]" title="Open on GitHub at this commit" aria-label={`${file.path} (opens in a new tab)`}>
                  <Terminal size={13} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 truncate font-mono text-[12px]">{file.path}</span>
                  <span className="ml-auto shrink-0 text-[11.5px] text-faint">{fileSize(file.size)}</span>
                </a>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}
