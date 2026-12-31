"use client";

/**
 * Evidence a run attached (screenshots, videos, traces, reports, logs) and files a node sends with a
 * message: thumbnails, a lightbox with keyboard and swipe navigation, a player for videos and sound,
 * compact file cards that open the workspace on demand, each with a separate download, type icon and
 * label (lib/file-types.ts). Pictures are read with the session cookie and shown only when the bytes that
 * came back are a safe picture type (lib/evidence.ts); HTML, SVG, XML and other active formats are
 * only ever downloaded, never shown in the page, and a script shows as text, never runs. Media in a
 * message is read through that message (`via`), so people in a room who do not own the file can open
 * it too. A video shows its poster and length, and media keeps its measured shape while it loads; a
 * tall picture (a full page) shows its top and scrolls when opened. A file held for its owner's
 * preview, or kept on the computer, is listed and never read from here.
 */
import { ChevronLeft, ChevronRight, Download, EyeOff, File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileJson, FileSpreadsheet, FileText, FileType as FontIcon, FileVideo, HardDrive, ImageOff, Maximize2, Presentation, ScrollText, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type RefObject, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { download, evidenceBlob, evidenceUrl } from "@node/lib/api";
import { sizeLabel } from "@node/lib/attachments";
import { heldReasonWords } from "@node/lib/captures";
import { durationLabel, evidenceKind, evidencePath, evidenceShow, filesLine, isSafeImage, isTall, keptAs, mediaFrame } from "@node/lib/evidence";
import { fileType, type FileFamily, type FileType } from "@node/lib/file-types";
import { toastError } from "@node/lib/toast";
import type { EvidenceItem } from "@node/lib/types";
import { Spinner } from "../ui";
import { useFileWorkspace } from "../files/workspace";
import { portalRoot } from "@node/lib/native";

/** The requirement a piece of evidence is for, with where it is listed when that is on the page. */
export type RequirementLink = { text: string; href?: string };

type Picture = { url: string } | { error: string };
const pictures = new Map<string, Promise<Picture>>();
/** Pictures kept for this page; past this the oldest object URLs are released. */
const KEEP = 120;

/** Forgets pictures the page read (a held capture that was discarded). */
export function forgetPictures(ids: readonly string[]) {
  for (const id of ids) {
    const old = pictures.get(id);
    pictures.delete(id);
    void old?.then((row) => ("url" in row ? URL.revokeObjectURL(row.url) : undefined));
  }
}

/** A picture's bytes as an object URL, read once for the page and shared by its thumbnail and the lightbox. */
function picture(id: string, via: string | null): Promise<Picture> {
  const cached = pictures.get(id);
  if (cached) return cached;
  const made = evidenceBlob(id, undefined, via).then(
    (blob): Picture => (isSafeImage(blob.type) ? { url: URL.createObjectURL(blob) } : { error: "This file cannot be shown here. Download it instead." }),
    (error: unknown): Picture => {
      pictures.delete(id);
      return { error: error instanceof Error ? error.message : "The picture could not be read." };
    },
  );
  pictures.set(id, made);
  if (pictures.size > KEEP) {
    const oldest = pictures.keys().next().value as string;
    const old = pictures.get(oldest);
    pictures.delete(oldest);
    void old?.then((row) => ("url" in row ? URL.revokeObjectURL(row.url) : undefined));
  }
  return made;
}

/** True once the element has come near the screen; it stays true. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: "300px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

export function usePicture(id: string, enabled: boolean, via: string | null): Picture | null {
  const [shown, setShown] = useState<Picture | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setShown(null);
    void picture(id, via).then((row) => {
      if (live) setShown(row);
    });
    return () => {
      live = false;
    };
  }, [id, enabled, via]);
  return shown;
}

async function save(item: EvidenceItem, via: string | null, onProgress?: (percent: number) => void) {
  try {
    await download(evidencePath(item.id, via), item.name, onProgress, item.size);
  } catch (error) {
    toastError(error);
  }
}

/** A download that says how far it has got: null while idle, else 0–100. */
function useSave(item: EvidenceItem, via: string | null) {
  const [progress, setProgress] = useState<number | null>(null);
  const start = () => {
    if (progress !== null) return;
    setProgress(0);
    void save(item, via, setProgress).finally(() => setProgress(null));
  };
  return { progress, busy: progress !== null, start };
}

const FAMILY_ICON: Record<FileFamily, typeof FileText> = {
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  markdown: FileText,
  code: FileCode,
  data: FileJson,
  text: FileText,
  markup: FileCode,
  pdf: FileText,
  archive: FileArchive,
  document: FileText,
  spreadsheet: FileSpreadsheet,
  presentation: Presentation,
  font: FontIcon,
  other: FileIcon,
};
const FAMILY_TINT: Partial<Record<FileFamily, string>> = {
  code: "text-muted",
  markup: "text-muted",
  data: "text-muted",
  markdown: "text-muted",
  pdf: "text-danger",
  archive: "text-warn",
  spreadsheet: "text-ok",
  presentation: "text-warn",
  document: "text-private",
  audio: "text-private",
  video: "text-private",
  image: "text-private",
};

/** A file type's icon, tinted by its family so a list of files reads at a glance. */
export function FileTypeIcon({ type, size = 17, className = "" }: { type: FileType; size?: number; className?: string }) {
  const Icon = type.family === "data" && /CSV|TSV/.test(type.label) ? FileSpreadsheet : FAMILY_ICON[type.family];
  return <Icon size={size} className={`${FAMILY_TINT[type.family] ?? "text-muted"} ${className}`} aria-hidden data-file-family={type.family} />;
}

const describe = (item: EvidenceItem) => `${evidenceKind(item.kind)} “${item.name}”${item.caption ? `: ${item.caption}` : ""}`;

/** A video's poster image (read like any picture), else its first frame where a browser would show black (iOS Safari). */
function usePoster(item: EvidenceItem, enabled: boolean, via: string | null): { poster?: string; src: string } {
  const shown = usePicture(item.poster ?? "", enabled && Boolean(item.poster), via);
  const url = evidenceUrl(item.id, via);
  if (shown && "url" in shown) return { poster: shown.url, src: url };
  return { src: item.poster && !(shown && "error" in shown) ? url : `${url}#t=0.1` };
}

/** Its measured shape, as a style: the space stays the same while it loads. */
const frameStyle = (item: EvidenceItem, maxWidth: number, maxHeight: number): CSSProperties | undefined => {
  const frame = mediaFrame(item, { maxWidth, maxHeight });
  return frame ? { aspectRatio: frame.aspectRatio, maxWidth: frame.maxWidth } : undefined;
};

function Caption({ item, requirement }: { item: EvidenceItem; requirement: RequirementLink | null }) {
  if (!item.caption && !requirement) return null;
  return (
    <figcaption className="mt-1 space-y-0.5 text-[11px] leading-snug text-muted">
      {item.caption ? <span className="line-clamp-2 block break-words">{item.caption}</span> : null}
      {requirement ? (
        requirement.href ? (
          <a href={requirement.href} className="line-clamp-1 block link-quiet">
            For: {requirement.text}
          </a>
        ) : (
          <span className="line-clamp-1 block">For: {requirement.text}</span>
        )
      ) : null}
    </figcaption>
  );
}

type Tile = { item: EvidenceItem; via: string | null; requirement: RequirementLink | null };

function PictureTile({ item, via, onOpen, requirement, alone }: Tile & { onOpen: () => void; alone: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const near = useNear(ref);
  const shown = usePicture(item.id, near, via);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  // A full-page capture shows from its top, cropped, and says it scrolls when opened.
  const tall = isTall(item) || (natural ? isTall(natural) : false);
  // One picture keeps its own shape; several share one so the grid stays even.
  const style = alone ? (tall ? { maxWidth: 384 } : frameStyle(item, 384, 420)) : undefined;
  return (
    <figure className="min-w-0">
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        aria-label={`Open ${describe(item)}${tall ? ", a tall picture you can scroll" : ""}`}
        title={item.name}
        style={style}
        data-tall={tall || undefined}
        className={`group relative block w-full overflow-hidden rounded-lg border border-line bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 ${tall && alone ? "h-[min(360px,60vh)]" : style && !tall ? "" : "aspect-[16/10]"}`}
      >
        {shown && "url" in shown ? (
          <img
            src={shown.url}
            alt=""
            onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            className={`h-full w-full object-cover transition group-hover:scale-[1.02] motion-reduce:transition-none ${tall ? "object-top" : ""}`}
          />
        ) : shown ? (
          <span className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center text-[11px] text-muted">
            <ImageOff size={18} aria-hidden />
            <span className="line-clamp-2">{item.name}</span>
          </span>
        ) : (
          <span className="flex h-full items-center justify-center text-muted">
            <Spinner size={14} />
          </span>
        )}
        {tall && shown && "url" in shown ? (
          <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center gap-1 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2 pb-1.5 pt-8 text-[11px] font-medium text-white" aria-hidden>
            <ScrollText size={12} /> {alone ? "Tall image · open to scroll" : "Tall · open to scroll"}
          </span>
        ) : null}
      </button>
      <Caption item={item} requirement={requirement} />
    </figure>
  );
}

function VideoTile({ item, via, onOpen, requirement, alone }: Tile & { onOpen: () => void; alone: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  const [failed, setFailed] = useState(false);
  const [played, setPlayed] = useState(false);
  const { poster, src } = usePoster(item, near, via);
  const style = frameStyle(item, alone ? 384 : 640, alone ? 420 : 360);
  const length = durationLabel(item.durationMs);
  return (
    <figure className="min-w-0">
      <div ref={ref} style={style} className={`relative w-full overflow-hidden rounded-lg border border-line bg-black ${style ? "" : "aspect-video"}`}>
        {failed ? (
          <button type="button" onClick={() => void save(item, via)} className="flex h-full min-h-28 w-full flex-col items-center justify-center gap-1 px-2 text-center text-xs text-white/80 hover:text-white">
            <Download size={18} aria-hidden /> This video does not play here. Download it.
          </button>
        ) : near ? (
          <video src={src} poster={poster} controls preload="metadata" playsInline onPlay={() => setPlayed(true)} onError={() => setFailed(true)} aria-label={describe(item)} className="h-full w-full bg-black object-contain" />
        ) : null}
        {length && !played && !failed ? (
          <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white/90" aria-label={`${length} long`}>
            {length}
          </span>
        ) : null}
        {failed ? null : (
          <button type="button" onClick={onOpen} aria-label={`Open ${describe(item)} larger`} title="Open larger" className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/60 text-white/90 hover:bg-black/80">
            <Maximize2 size={13} aria-hidden />
          </button>
        )}
      </div>
      <Caption item={item} requirement={requirement} />
    </figure>
  );
}

/** A file held for its owner's preview, or kept on the computer: named, never read from here. */
function KeptRow({ item }: { item: EvidenceItem }) {
  const held = keptAs(item) === "held";
  const why = held ? "Held for you to check first" : "On the computer, not uploaded";
  return (
    <li className="flex max-w-full" data-kept={held ? "held" : "local"}>
      <span title={`${evidenceKind(item.kind)}: ${held ? (item.holdReason ? heldReasonWords(item.holdReason) : why) : "evidence upload is off on that computer."}`} className="flex w-72 max-w-full items-center gap-2.5 rounded-xl border border-dashed border-line bg-bg/40 p-1.5 pr-2.5 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">{held ? <EyeOff size={16} aria-hidden /> : <HardDrive size={16} aria-hidden />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{item.name}</span>
          <span className="block truncate text-[11px] text-muted">{why}</span>
        </span>
      </span>
    </li>
  );
}

/** A video in the lightbox, with its poster. */
function LargeVideo({ item, via }: { item: EvidenceItem; via: string | null }) {
  const { poster, src } = usePoster(item, true, via);
  return <video src={src} poster={poster} controls playsInline preload="metadata" aria-label={describe(item)} className="max-h-full max-w-full rounded-md bg-black" />;
}

function FileRow({ item, via, requirement, onOpen }: Tile & { onOpen: (inDialog: boolean) => void }) {
  const saving = useSave(item, via);
  const type = fileType(item);
  const size = typeof item.size === "number" ? sizeLabel(item.size) : "";
  return (
    <li className="flex max-w-full" data-file={type.family}>
      <div className="flex w-72 max-w-full items-center rounded-xl border border-line bg-panel pr-1 transition-colors hover:bg-ink/[.04]">
      <button
        type="button"
        onClick={event => onOpen(Boolean(event.currentTarget.closest('[role="dialog"]')))}
        aria-label={`Open ${describe(item)}`}
        title={`Open ${item.name}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-2 text-left hover:bg-raised/50"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-raised">{saving.busy ? <Spinner size={14} /> : <FileTypeIcon type={type} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{item.name}</span>
          <span className="block truncate text-[11px] text-muted" aria-live={saving.busy ? "polite" : undefined}>
            {saving.busy ? `Downloading${saving.progress ? ` ${saving.progress}%` : "…"}` : [type.label, size, item.caption, requirement ? `for ${requirement.text}` : null].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
      <button type="button" disabled={saving.busy} onClick={saving.start} aria-label={`Download ${describe(item)}`} title={`Download ${item.name}`} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised disabled:opacity-50"><Download size={14} aria-hidden /></button>
      </div>
    </li>
  );
}

/** Sound in a player, with its name, size and Download; one that does not play here becomes a download. */
function AudioTile({ item, via, requirement }: Tile) {
  const ref = useRef<HTMLElement>(null);
  const near = useNear(ref);
  const [failed, setFailed] = useState(false);
  const saving = useSave(item, via);
  const type = fileType(item);
  const size = typeof item.size === "number" ? sizeLabel(item.size) : null;
  return (
    <figure ref={ref} className="w-full max-w-sm min-w-0 rounded-xl border border-line bg-bg/70 p-1.5" data-file="audio">
      <figcaption className="flex items-center gap-2.5 pr-1">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-raised">
          <FileTypeIcon type={type} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{item.name}</span>
          <span className="block truncate text-[11px] text-muted">{saving.busy ? `Downloading${saving.progress ? ` ${saving.progress}%` : "…"}` : [type.label, durationLabel(item.durationMs), size].filter(Boolean).join(" · ")}</span>
        </span>
        <button type="button" disabled={saving.busy} onClick={saving.start} aria-label={`Download ${item.name}`} title="Download" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink disabled:opacity-60">
          {saving.busy ? <Spinner size={14} /> : <Download size={15} aria-hidden />}
        </button>
      </figcaption>
      {failed ? (
        <p className="px-1 pb-0.5 pt-1.5 text-xs text-muted">This file does not play here. Download it to listen.</p>
      ) : near ? (
        <audio src={evidenceUrl(item.id, via)} controls preload="none" onError={() => setFailed(true)} aria-label={describe(item)} className="mt-1.5 h-10 w-full" />
      ) : null}
      {item.caption || requirement ? (
        <div className="px-1">
          <Caption item={item} requirement={requirement} />
        </div>
      ) : null}
    </figure>
  );
}

function LargePicture({ item, via }: { item: EvidenceItem; via: string | null }) {
  const shown = usePicture(item.id, true, via);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  if (!shown) return <Spinner size={20} tone="on-dark" />;
  if ("error" in shown) {
    return (
      <div className="max-w-sm space-y-3 text-center text-sm text-white/85">
        <ImageOff size={28} className="mx-auto" aria-hidden />
        <p>{shown.error}</p>
        <button type="button" onClick={() => void save(item, via)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 px-3 py-1.5 text-xs hover:bg-white/10">
          <Download size={13} aria-hidden /> Download
        </button>
      </div>
    );
  }
  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
  // A tall picture (a full page) fills the width, never larger than it is, and scrolls from its top.
  if (isTall(item) || (natural && isTall(natural))) {
    return (
      <div className="scroll-thin h-full w-full overflow-auto overscroll-contain rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70" tabIndex={0} role="region" aria-label={`${item.name}: scroll to see all of it`} data-tall-view>
        <img src={shown.url} alt={item.caption || item.name} onLoad={onLoad} style={{ maxWidth: natural?.width ?? item.width ?? undefined }} className="mx-auto block h-auto w-full" />
      </div>
    );
  }
  return <img src={shown.url} alt={item.caption || item.name} onLoad={onLoad} className="max-h-full max-w-full rounded-md object-contain" />;
}

/** One piece of evidence at a time, over the page: arrows, Home and End move, Escape closes, swipes on a phone. */
function Lightbox({ items, via, start, onClose, requirementOf }: { items: EvidenceItem[]; via: string | null; start: number; onClose: () => void; requirementOf?: (id: string) => RequirementLink | null }) {
  const [chosen, setIndex] = useState(Math.min(start, items.length - 1));
  const box = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const count = items.length;
  const counted = useRef(count);
  counted.current = count;
  // Evidence can arrive or go while it is open.
  const index = Math.max(0, Math.min(chosen, count - 1));
  const item = items[index]!;
  const requirement = item.requirementId && requirementOf ? requirementOf(item.requirementId) : null;
  const go = (step: number) => setIndex((current) => (Math.min(current, count - 1) + step + count) % count);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inPlayer = target?.tagName === "VIDEO";
      const total = counted.current;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && !inPlayer && total > 1) {
        event.preventDefault();
        setIndex((current) => (Math.min(current, total - 1) + (event.key === "ArrowRight" ? 1 : -1) + total) % total);
      } else if ((event.key === "Home" || event.key === "End") && !inPlayer) {
        event.preventDefault();
        setIndex(event.key === "Home" ? 0 : total - 1);
      } else if (event.key === "Tab" && box.current) {
        const controls = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], video[controls]")];
        const first = controls[0];
        const last = controls.at(-1);
        // Focus can fall out with a control that went (a caption's link, a failed picture's Download).
        if (!box.current.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      opener?.focus({ preventScroll: true });
    };
  }, []);

  // Moving to another piece can take away the control that had focus: focus goes to Close.
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) closeButton.current?.focus({ preventScroll: true });
  }, [item.id]);

  const nav = "absolute top-1/2 z-10 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70";
  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={`${evidenceKind(item.kind)}${count > 1 ? ` ${index + 1} of ${count}` : ""}: ${item.name}`}
      className="fixed inset-0 z-[70] flex flex-col bg-black/90 text-white"
      onTouchStart={(event) => {
        const point = event.touches[0];
        touch.current = point ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchEnd={(event) => {
        const from = touch.current;
        const point = event.changedTouches[0];
        touch.current = null;
        if (!from || !point || count < 2) return;
        const dx = point.clientX - from.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(point.clientY - from.y) * 1.5) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
        {count > 1 ? (
          <span className="shrink-0 text-xs tabular-nums text-white/70" aria-live="polite">
            {index + 1} of {count}
          </span>
        ) : null}
        <button type="button" onClick={() => void save(item, via)} aria-label={`Download ${item.name}`} title="Download" className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 hover:bg-white/10">
          <Download size={17} aria-hidden />
        </button>
        <button ref={closeButton} type="button" onClick={() => close.current()} aria-label="Close" title="Close" className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 hover:bg-white/10">
          <X size={18} aria-hidden />
        </button>
      </div>
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-16"
        onClick={(event) => {
          if (event.target === event.currentTarget) close.current();
        }}
      >
        {count > 1 ? (
          <button type="button" onClick={() => go(-1)} aria-label="Previous" title="Previous" className={`${nav} left-2`}>
            <ChevronLeft size={22} aria-hidden />
          </button>
        ) : null}
        {evidenceShow(item) === "video" ? (
          <LargeVideo key={item.id} item={item} via={via} />
        ) : (
          <LargePicture key={item.id} item={item} via={via} />
        )}
        {count > 1 ? (
          <button type="button" onClick={() => go(1)} aria-label="Next" title="Next" className={`${nav} right-2`}>
            <ChevronRight size={22} aria-hidden />
          </button>
        ) : null}
      </div>
      {item.caption || requirement ? (
        <div className="shrink-0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 text-center text-sm text-white/85">
          {item.caption ? <p className="mx-auto max-w-2xl break-words">{item.caption}</p> : null}
          {requirement ? (
            requirement.href ? (
              <a href={requirement.href} onClick={() => close.current()} className="mt-1 inline-block text-xs text-white/70 underline underline-offset-2 hover:text-white">
                For: {requirement.text}
              </a>
            ) : (
              <p className="mt-1 text-xs text-white/70">For: {requirement.text}</p>
            )
          ) : null}
        </div>
      ) : (
        <div className="h-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0" />
      )}
    </div>,
    portalRoot(),
  );
}

/**
 * Evidence as a gallery: pictures and videos in a grid that opens into the lightbox, sound in a
 * player, other files as compact open/download cards without fetching their contents;
 * their type's icon; several files say how many and how large together. `requirementOf` names the
 * requirement a piece is for (a plan's ledger); `messageId` is the message that shows these files,
 * which is how anyone but their owner may read them.
 */
export function EvidenceGallery({ items, requirementOf, messageId = null, label = "Evidence", className = "" }: { items: readonly EvidenceItem[]; requirementOf?: (id: string) => RequirementLink | null; messageId?: string | null; label?: string; className?: string }) {
  const workspace = useFileWorkspace();
  const [open, setOpen] = useState<number | null>(null);
  const via = messageId;
  if (!items.length) return null;
  const readable = items.filter((item) => !keptAs(item));
  const visual = readable.filter((item) => evidenceShow(item) === "image" || evidenceShow(item) === "video");
  const sounds = readable.filter((item) => evidenceShow(item) === "audio");
  const files = items.filter((item) => keptAs(item) || evidenceShow(item) === "download");
  const listed = [...sounds, ...files];
  const requirement = (item: EvidenceItem) => (item.requirementId && requirementOf ? requirementOf(item.requirementId) : null);
  const alone = visual.length === 1;
  const gap = (before: boolean) => (before ? "mt-1.5" : "");
  return (
    <section aria-label={label} className={className}>
      {visual.length ? (
        <ul className={`grid gap-1.5 ${alone ? "max-w-sm grid-cols-1" : visual.length === 2 || visual.length === 4 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
          {visual.map((item, at) => (
            <li key={item.id} className={evidenceShow(item) === "video" && !alone ? "col-span-2" : ""}>
              {evidenceShow(item) === "video" ? (
                <VideoTile item={item} via={via} onOpen={() => setOpen(at)} requirement={requirement(item)} alone={alone} />
              ) : (
                <PictureTile item={item} via={via} onOpen={() => setOpen(at)} requirement={requirement(item)} alone={alone} />
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {listed.length >= 3 ? (
        <p className={`text-[11px] font-medium text-muted ${gap(visual.length > 0)}`} data-files-line>
          {filesLine(listed)}
        </p>
      ) : null}
      {sounds.length ? (
        <div className={`space-y-1.5 ${gap(visual.length > 0 || listed.length >= 3)}`}>
          {sounds.map((item) => (
            <AudioTile key={item.id} item={item} via={via} requirement={requirement(item)} />
          ))}
        </div>
      ) : null}
      {files.length ? (
        <ul className={`flex flex-wrap gap-1.5 ${gap(visual.length > 0 || listed.length >= 3 || sounds.length > 0)}`}>
          {files.map((item) => (keptAs(item) ? <KeptRow key={item.id} item={item} /> : <FileRow key={item.id} item={item} via={via} requirement={requirement(item)} onOpen={inDialog => workspace.openShared(item, via, inDialog)} />))}
        </ul>
      ) : null}
      {open !== null && visual.length ? <Lightbox items={visual} via={via} start={open} onClose={() => setOpen(null)} requirementOf={requirementOf} /> : null}
    </section>
  );
}
