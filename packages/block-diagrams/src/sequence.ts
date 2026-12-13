/**
 * Sequence diagrams: lifelines in a row, messages top to bottom in the order written, activation bars,
 * and alt / opt / loop frames. Message kinds (call solid with a filled head, reply dashed with a filled head,
 * async with an open head), frames with an operator tab and the lifeline budget are adapted from
 * diagram-design (cathrynlavery/diagram-design, MIT).
 */
import { ChartReport, escapeXml, head, isChartId, quoteText, round, type ChartLine, type ChartToken } from "./chart-text.js";
import { SEQUENCE_BUDGET } from "./kinds.js";
import { EXTERNAL_DASH, FOCAL_PAINT } from "./look.js";
import type { DiagramModel, FrameKind, MessageKind, NodeRole, SequenceChart, SequenceParticipant, SequenceStep } from "./model.js";
import { DIAGRAM_LINE, PALETTE, paintFor, type DiagramTheme, type Paint } from "./palette.js";
import { labelMetrics, wrapLabel } from "./shapes.js";

const ARROWS: Array<[string, MessageKind]> = [
  ["-->>", "reply"],
  ["-->", "reply"],
  ["~~>", "async"],
  ["->>", "call"],
  ["--)", "async"],
  ["-)", "async"],
  ["~>", "async"],
  ["->", "call"],
  ["=>", "call"],
  ["→", "call"],
  [">", "call"],
];
const ARROW_PATTERN = ARROWS.map(([token]) => token.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")).join("|");
const ID = "([A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?)";
const MESSAGE = new RegExp(`^\\s*(?:(?:edge|connect|link|message)\\s+)?${ID}\\s*(${ARROW_PATTERN})\\s*${ID}(.*)$`, "i");
const STYLE_WORDS: Record<string, MessageKind> = { reply: "reply", returns: "reply", return: "reply", async: "async", call: "call" };

/** Read the statements of a `type sequence` text. `title`, `type` and `footer` are read by the caller. */
export function parseSequence(lines: ChartLine[], model: DiagramModel, report: ChartReport): SequenceChart {
  const chart: SequenceChart = { kind: "sequence", participants: [], steps: [] };
  const byId = new Map<string, SequenceParticipant>();
  const open: Array<{ frame: FrameKind; line: ChartLine; branches: number }> = [];
  const lineOf = new Map<string, ChartLine>();
  let messageCount = 0;

  const declare = (at: ChartLine, rest: ChartToken[], actor: boolean) => {
    const idToken = rest[0];
    if (!idToken || idToken.quoted || !isChartId(idToken.value)) {
      report.error(at, "Give the lifeline an id, then its label in quotes: participant api \"API\".", idToken);
      return;
    }
    const id = idToken.value;
    const existing = byId.get(id.toLowerCase());
    const person: SequenceParticipant = existing ?? { id, label: id };
    if (actor) person.actor = true;
    let labelled = false;
    for (let i = 1; i < rest.length; i += 1) {
      const token = rest[i]!;
      const word = token.value.toLowerCase();
      if (token.quoted && !labelled) {
        person.label = token.value.trim() || id;
        labelled = true;
      } else if (word === "actor" || word === "person") person.actor = true;
      else if (word === "focal" || word === "external") person.role = word as NodeRole;
      else if (word === "shape" || word === "type") {
        const shape = rest[i + 1]?.value.toLowerCase();
        if (shape === "actor" || shape === "person") person.actor = true;
        i += 1;
      } else report.warn(at, `I skipped “${token.value}”. A lifeline takes a label in quotes, actor, focal or external.`, token, id);
    }
    if (!existing) {
      chart.participants.push(person);
      byId.set(id.toLowerCase(), person);
      lineOf.set(id, at);
    } else report.warn(at, `The lifeline “${id}” is declared twice; I kept one.`, idToken, id);
  };

  const lifeline = (at: ChartLine, raw: string): string => {
    const known = byId.get(raw.toLowerCase());
    if (known) return known.id;
    const person: SequenceParticipant = { id: raw, label: raw };
    chart.participants.push(person);
    byId.set(raw.toLowerCase(), person);
    lineOf.set(raw, at);
    report.warn(at, `“${raw}” is not declared, so I added it as a lifeline. Declare it with participant ${raw} "Label".`, undefined, raw);
    return raw;
  };

  const frameLabel = (tokens: ChartToken[]): string => {
    const words = tokens.filter((token) => token.value !== "{" && token.value !== "}");
    if (words.length === 1 && words[0]!.quoted) return words[0]!.value.trim();
    return words.map((token) => token.value).join(" ").trim();
  };

  for (const at of lines) {
    const word = head(at);
    if (word === "type" || word === "title" || word === "footer") continue;
    if (word === "participant" || word === "node" || word === "block" || word === "lifeline") {
      declare(at, at.tokens.slice(1), false);
      continue;
    }
    if (word === "actor" || word === "person") {
      declare(at, at.tokens.slice(1), true);
      continue;
    }
    if (word === "alt" || word === "opt" || word === "loop") {
      const label = frameLabel(at.tokens.slice(1));
      open.push({ frame: word, line: at, branches: 1 });
      chart.steps.push({ kind: "frame", frame: word, label });
      continue;
    }
    const closing = at.tokens[0]?.value === "}" && !at.tokens[0].quoted;
    const elseAt = closing ? 1 : 0;
    if ((at.tokens[elseAt]?.value.toLowerCase() === "else" && !at.tokens[elseAt]!.quoted) || false) {
      const frame = open.at(-1);
      if (!frame || frame.frame !== "alt") {
        report.error(at, frame ? `Only an alt frame splits with else; this is inside ${frame.frame}.` : "else needs an alt frame above it.", at.tokens[elseAt]);
        continue;
      }
      frame.branches += 1;
      if (frame.branches === 3) report.warn(at, "An alt frame reads best with two branches. Nest a second alt, or split the diagram.", at.tokens[elseAt]);
      chart.steps.push({ kind: "else", label: frameLabel(at.tokens.slice(elseAt + 1)) });
      continue;
    }
    if (closing || word === "end") {
      if (at.tokens.length > 1) {
        report.error(at, "A closing } or end stands on its own line.", at.tokens[1]);
        continue;
      }
      if (!open.pop()) {
        report.error(at, "This closes a frame that is not open.", at.tokens[0]);
        continue;
      }
      chart.steps.push({ kind: "end" });
      continue;
    }
    if (word === "activate" || word === "deactivate") {
      const who = at.tokens[1];
      if (!who || who.quoted || !isChartId(who.value) || at.tokens.length > 2) {
        report.error(at, `Write ${word} and one lifeline id: ${word} api.`, who);
        continue;
      }
      chart.steps.push({ kind: word, who: lifeline(at, who.value) });
      continue;
    }
    const match = MESSAGE.exec(at.text);
    if (match) {
      const [, fromRaw, arrow, toRaw, restRaw] = match;
      let style = ARROWS.find(([token]) => token === arrow)?.[1] ?? "call";
      const restStart = at.start + at.text.length - restRaw!.length;
      const rest = restRaw!.trim();
      let label = "";
      let tail = rest;
      if (tail.startsWith(":")) tail = tail.slice(1).trim();
      if (tail.startsWith('"') || tail.startsWith("'")) {
        const tokens = (rest.startsWith(":") ? at.tokens.filter((token) => token.from >= restStart && token.value !== ":") : at.tokens.filter((token) => token.from >= restStart));
        const quoted = tokens[0];
        label = quoted?.value.trim() ?? "";
        for (const token of tokens.slice(1)) {
          const kind = STYLE_WORDS[token.value.toLowerCase()];
          if (kind && !token.quoted) style = kind;
          else report.warn(at, `I skipped “${token.value}”. After the message's label: reply or async.`, token);
        }
      } else if (tail) {
        const words = tail.split(/\s+/);
        const last = words.at(-1)!.toLowerCase();
        if (words.length > 1 && STYLE_WORDS[last]) {
          style = STYLE_WORDS[last]!;
          words.pop();
        } else if (words.length === 1 && STYLE_WORDS[last] && !rest.startsWith(":")) {
          style = STYLE_WORDS[last]!;
          words.pop();
        }
        label = words.join(" ").trim();
      }
      if (at.unclosed) report.warn(at, "A quote is missing its closing \"; I read to the end of the line.");
      const from = lifeline(at, fromRaw!);
      const to = lifeline(at, toRaw!);
      chart.steps.push({ kind: "message", from, to, label, style });
      messageCount += 1;
      if (messageCount === SEQUENCE_BUDGET.messages + 1) {
        report.warn(at, `A sequence diagram reads best with up to ${SEQUENCE_BUDGET.messages} messages. Split it in two, or leave the routine ones out.`);
      }
      continue;
    }
    report.error(at, "I couldn’t read this line, so I skipped it. Write a lifeline (participant, actor), a message (app > api : \"label\"), a frame (alt, opt, loop, else, end), activate, deactivate, title or footer.");
  }
  for (const frame of open.reverse()) {
    report.warn(frame.line, `The ${frame.frame} frame is missing its closing }; I closed it at the end.`);
    chart.steps.push({ kind: "end" });
  }
  if (chart.participants.length > SEQUENCE_BUDGET.lifelines) {
    const extra = chart.participants[SEQUENCE_BUDGET.lifelines]!;
    const at = lineOf.get(extra.id);
    if (at) report.warn(at, `A sequence diagram reads best with up to ${SEQUENCE_BUDGET.lifelines} lifelines; this one has ${chart.participants.length}. Merge the minor ones, or split it.`, undefined, extra.id);
  }
  const focal = chart.participants.filter((person) => person.role === "focal");
  if (focal.length > 2) {
    const at = lineOf.get(focal[2]!.id);
    if (at) report.warn(at, `${focal.length} lifelines are focal. Keep focal for the one or two that matter most.`, undefined, focal[2]!.id);
  }
  void model;
  return chart;
}

const ARROW_TEXT: Record<MessageKind, string> = { call: ">", reply: "-->", async: "~~>" };

/** The statements of a sequence chart, as `parseSequence` reads them. */
export function printSequence(chart: SequenceChart): string[] {
  const out: string[] = [];
  for (const person of chart.participants) {
    const words = [person.actor ? "actor" : "participant", person.id];
    if (person.label !== person.id) words.push(quoteText(person.label));
    if (person.role) words.push(person.role);
    out.push(words.join(" "));
  }
  if (chart.participants.length && chart.steps.length) out.push("");
  let depth = 0;
  const pad = () => "  ".repeat(depth);
  for (let index = 0; index < chart.steps.length; index += 1) {
    const step = chart.steps[index]!;
    if (step.kind === "message") out.push(`${pad()}edge ${step.from} ${ARROW_TEXT[step.style]} ${step.to}${step.label ? ` : ${quoteText(step.label)}` : ""}`);
    else if (step.kind === "activate" || step.kind === "deactivate") out.push(`${pad()}${step.kind} ${step.who}`);
    else if (step.kind === "frame") {
      out.push(`${pad()}${step.frame}${step.label ? ` ${quoteText(step.label)}` : ""} {`);
      depth += 1;
    } else if (step.kind === "else") {
      depth = Math.max(0, depth - 1);
      out.push(`${pad()}} else${step.label ? ` ${quoteText(step.label)}` : ""} {`);
      depth += 1;
    } else {
      depth = Math.max(0, depth - 1);
      out.push(`${pad()}}`);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ geometry */

export interface SequenceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SequenceGeometry {
  heads: Array<{ id: string; box: SequenceBox; center: number; lines: string[]; actor: boolean; role?: NodeRole }>;
  lifelines: Array<{ id: string; x: number; top: number; bottom: number }>;
  bars: Array<{ id: string; x: number; top: number; bottom: number }>;
  messages: Array<{ style: MessageKind; label: string; points: Array<{ x: number; y: number }>; labelAt: { x: number; y: number; anchor: "middle" | "start" }; self: boolean }>;
  frames: Array<{ frame: FrameKind; label: string; box: SequenceBox; splits: Array<{ y: number; label: string }>; depth: number }>;
  bounds: SequenceBox;
}

const HEAD_H = 40;
const ACTOR_H = 64;
const MIN_GAP = 56;
const ROW = 40;
const SELF_ROW = 54;
const BAR = 10;
const LABEL_FONT = 12;
const LOOP_W = 34;

function textWidth(text: string, size: number): number {
  return text.length * labelMetrics({ size }, size).char;
}

/** Where everything in a sequence chart sits, in diagram coordinates with the first lifeline's head at the top left. */
export function sequenceGeometry(chart: SequenceChart): SequenceGeometry {
  const people = chart.participants;
  const metrics = labelMetrics(null);
  const heads = people.map((person) => {
    const lines = wrapLabel(person.label, 168, 2, null);
    const textW = Math.max(...lines.map((line) => line.length * metrics.char));
    const w = Math.min(200, Math.max(person.actor ? 72 : 96, textW + 32));
    return { person, w, lines, h: person.actor ? ACTOR_H + (lines.length - 1) * metrics.line : HEAD_H + (lines.length - 1) * metrics.line };
  });
  const index = new Map(people.map((person, at) => [person.id, at]));
  const headH = Math.max(HEAD_H, ...heads.map((item) => item.h));
  // Columns: far enough apart for the boxes, and for every label of a message between them.
  const need: number[][] = people.map(() => people.map(() => 0));
  const selfRoom = people.map(() => 0);
  for (const step of chart.steps) {
    if (step.kind !== "message") continue;
    const a = index.get(step.from) ?? 0;
    const b = index.get(step.to) ?? 0;
    const width = textWidth(step.label, LABEL_FONT) + 28;
    if (a === b) selfRoom[a] = Math.max(selfRoom[a]!, LOOP_W + width);
    else {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      need[lo]![hi] = Math.max(need[lo]![hi]!, width);
    }
  }
  const centers: number[] = [];
  heads.forEach((item, at) => {
    if (at === 0) {
      centers.push(item.w / 2);
      return;
    }
    let x = centers[at - 1]! + heads[at - 1]!.w / 2 + MIN_GAP + item.w / 2;
    x = Math.max(x, centers[at - 1]! + selfRoom[at - 1]! + 16);
    for (let lo = 0; lo < at; lo += 1) x = Math.max(x, centers[lo]! + need[lo]![at]!);
    centers.push(x);
  });

  const geometry: SequenceGeometry = { heads: [], lifelines: [], bars: [], messages: [], frames: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
  heads.forEach((item, at) => {
    const box = { x: centers[at]! - item.w / 2, y: headH - item.h, w: item.w, h: item.h };
    geometry.heads.push({ id: item.person.id, box, center: centers[at]!, lines: item.lines, actor: Boolean(item.person.actor), role: item.person.role });
  });

  let y = headH + 24;
  const active: Map<string, Array<{ top: number; depth: number }>> = new Map();
  const depthOf = (id: string) => active.get(id)?.length ?? 0;
  const openBar = (id: string, top: number) => {
    const list = active.get(id) ?? [];
    list.push({ top, depth: list.length });
    active.set(id, list);
  };
  const closeBar = (id: string, bottom: number) => {
    const bar = active.get(id)?.pop();
    if (!bar) return;
    geometry.bars.push({ id, x: centers[index.get(id) ?? 0]! - BAR / 2 + bar.depth * (BAR / 2), top: bar.top, bottom: Math.max(bottom, bar.top + 12) });
  };
  // Which bars a reply closes: the callee's, opened by a call from that caller.
  const calls: Array<{ caller: string; callee: string }> = [];
  const edgeX = (id: string, toward: number): number => {
    const center = centers[index.get(id) ?? 0]!;
    const depth = depthOf(id);
    if (!depth) return center;
    const right = center - BAR / 2 + (depth - 1) * (BAR / 2) + BAR;
    const left = center - BAR / 2 + (depth - 1) * (BAR / 2);
    return toward >= center ? right : left;
  };
  type Bars = Map<string, Array<{ top: number; depth: number }>>;
  type Open = {
    frame: FrameKind;
    label: string;
    top: number;
    splits: Array<{ y: number; label: string }>;
    minX: number;
    maxX: number;
    depth: number;
    /** What was active when the frame opened: each branch of an alt starts from it again. */
    before: { bars: Bars; calls: Array<{ caller: string; callee: string }> };
  };
  const frames: Open[] = [];
  const touch = (minX: number, maxX: number) => {
    for (const frame of frames) {
      frame.minX = Math.min(frame.minX, minX);
      frame.maxX = Math.max(frame.maxX, maxX);
    }
  };
  let lastY = y;

  for (const step of chart.steps) {
    if (step.kind === "message") {
      const a = index.get(step.from) ?? 0;
      const b = index.get(step.to) ?? 0;
      const labelW = textWidth(step.label, LABEL_FONT);
      if (a === b) {
        const top = y + 14;
        const x = edgeX(step.from, Infinity);
        const out = x + LOOP_W;
        geometry.messages.push({
          style: step.style,
          label: step.label,
          self: true,
          points: [{ x, y: top }, { x: out, y: top }, { x: out, y: top + 22 }, { x: x, y: top + 22 }],
          labelAt: { x: out + 8, y: top + 11, anchor: "start" },
        });
        touch(centers[a]! - 40, out + 8 + labelW + 8);
        lastY = top + 22;
        y += SELF_ROW;
        continue;
      }
      const lineY = y + 22;
      if (step.style === "call") {
        openBar(step.to, lineY);
        calls.push({ caller: step.from, callee: step.to });
      }
      const fromX = edgeX(step.from, centers[b]!);
      const toX = edgeX(step.to, centers[a]!);
      geometry.messages.push({ style: step.style, label: step.label, self: false, points: [{ x: fromX, y: lineY }, { x: toX, y: lineY }], labelAt: { x: (fromX + toX) / 2, y: lineY - 9, anchor: "middle" } });
      if (step.style === "reply") {
        let callAt = -1;
        for (let at = calls.length - 1; at >= 0; at -= 1) {
          if (calls[at]!.callee === step.from && calls[at]!.caller === step.to) {
            callAt = at;
            break;
          }
        }
        if (callAt >= 0) {
          calls.splice(callAt, 1);
          closeBar(step.from, lineY);
        }
      }
      touch(Math.min(centers[a]!, centers[b]!) - 40, Math.max(centers[a]!, centers[b]!) + 40);
      lastY = lineY;
      y += ROW;
      continue;
    }
    if (step.kind === "activate") {
      openBar(step.who, y + 6);
      continue;
    }
    if (step.kind === "deactivate") {
      closeBar(step.who, Math.max(y - 6, lastY));
      continue;
    }
    if (step.kind === "frame") {
      const bars: Bars = new Map([...active].map(([id, list]) => [id, [...list]]));
      frames.push({ frame: step.frame, label: step.label, top: y, splits: [], minX: Infinity, maxX: -Infinity, depth: frames.length, before: { bars, calls: [...calls] } });
      y += 30;
      continue;
    }
    if (step.kind === "else") {
      const frame = frames.at(-1);
      if (frame) {
        frame.splits.push({ y: y + 2, label: step.label });
        // The other branch: bars the first one opened end at the split, and those it closed carry on.
        for (const [id, list] of active) {
          const kept = frame.before.bars.get(id) ?? [];
          while (list.length && !kept.includes(list.at(-1)!)) closeBar(id, y + 2);
        }
        for (const [id, kept] of frame.before.bars) {
          const list = active.get(id) ?? [];
          for (let at = list.length; at < kept.length; at += 1) list.push({ top: y + 2, depth: at });
          active.set(id, list);
        }
        calls.splice(0, calls.length, ...frame.before.calls);
      }
      y += 26;
      continue;
    }
    const frame = frames.pop();
    if (!frame) continue;
    const minX = Number.isFinite(frame.minX) ? frame.minX : Math.min(...centers) - 40;
    const maxX = Number.isFinite(frame.maxX) ? frame.maxX : Math.max(...centers) + 40;
    const tab = textWidth(frame.frame, 11) + 22 + (frame.label ? textWidth(`[${frame.label}]`, 11.5) + 16 : 0);
    const box = { x: minX, y: frame.top, w: Math.max(maxX - minX, tab + 12), h: y + 6 - frame.top };
    geometry.frames.push({ frame: frame.frame, label: frame.label, box, splits: frame.splits, depth: frame.depth });
    touch(box.x - 10, box.x + box.w + 10);
    y += 16;
  }
  for (const id of [...active.keys()]) while (depthOf(id)) closeBar(id, lastY + 12);
  const bottom = Math.max(y, headH + 48) + 4;
  for (const item of geometry.heads) geometry.lifelines.push({ id: item.id, x: item.center, top: headH, bottom });
  // Outer frames first, so an inner frame draws over its parent.
  geometry.frames.sort((a, b) => a.depth - b.depth);

  const xs = [...geometry.heads.map((item) => item.box.x), ...geometry.frames.map((item) => item.box.x)];
  const rights = [
    ...geometry.heads.map((item) => item.box.x + item.box.w),
    ...geometry.frames.map((item) => item.box.x + item.box.w),
    ...geometry.messages.map((item) => (item.self ? item.labelAt.x + textWidth(item.label, LABEL_FONT) : 0)),
  ];
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = rights.length ? Math.max(...rights) : 240;
  geometry.bounds = { x: minX, y: 0, w: maxX - minX, h: bottom };
  return geometry;
}

/* ------------------------------------------------------------------ drawing */

function headPaint(role: NodeRole | undefined, actor: boolean, theme: DiagramTheme): Paint & { dash?: string } {
  if (role === "focal") return FOCAL_PAINT[theme];
  if (role === "external") return { ...PALETTE[theme].slate, fill: theme === "dark" ? "#24211e" : "#faf8f4", dash: EXTERNAL_DASH };
  return paintFor(actor ? "actor" : "rectangle", null, theme);
}

function arrowHead(from: { x: number; y: number }, to: { x: number; y: number }, open: boolean, ink: string): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = 9;
  const half = 4.5;
  const back = { x: to.x - Math.cos(angle) * length, y: to.y - Math.sin(angle) * length };
  const left = { x: back.x + Math.sin(angle) * half, y: back.y - Math.cos(angle) * half };
  const right = { x: back.x - Math.sin(angle) * half, y: back.y + Math.cos(angle) * half };
  if (open) return `<path d="M ${round(left.x)} ${round(left.y)} L ${round(to.x)} ${round(to.y)} L ${round(right.x)} ${round(right.y)}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />`;
  return `<path d="M ${round(left.x)} ${round(left.y)} L ${round(to.x)} ${round(to.y)} L ${round(right.x)} ${round(right.y)} Z" fill="${ink}" stroke="${ink}" stroke-width="1" stroke-linejoin="round" />`;
}

/** The sequence chart's marks in diagram coordinates; the caller adds paper, title and footer. */
export function sequenceSvg(chart: SequenceChart, theme: DiagramTheme, paper: string): { markup: string; bounds: SequenceBox } {
  const geometry = sequenceGeometry(chart);
  const ink = DIAGRAM_LINE[theme];
  const slate = PALETTE[theme].slate;
  const parts: string[] = [];
  const metrics = labelMetrics(null);
  for (const frame of geometry.frames) {
    const { box } = frame;
    parts.push(`<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" rx="4" fill="none" stroke="${slate.stroke}" stroke-width="1" />`);
    const tabW = textWidth(frame.frame, 11) + 22;
    parts.push(`<path d="M ${round(box.x)} ${round(box.y)} H ${round(box.x + tabW)} V ${round(box.y + 12)} L ${round(box.x + tabW - 6)} ${round(box.y + 18)} H ${round(box.x)} Z" fill="${slate.fill}" stroke="${slate.stroke}" stroke-width="1" stroke-linejoin="round" />`);
    parts.push(`<text x="${round(box.x + 8)}" y="${round(box.y + 9.5)}" dominant-baseline="middle" font-size="11" font-weight="700" fill="${slate.text}">${escapeXml(frame.frame)}</text>`);
    if (frame.label) parts.push(`<text x="${round(box.x + tabW + 8)}" y="${round(box.y + 10)}" dominant-baseline="middle" font-size="11.5" font-weight="560" fill="${slate.text}">[${escapeXml(frame.label)}]</text>`);
    for (const split of frame.splits) {
      parts.push(`<line x1="${round(box.x)}" y1="${round(split.y)}" x2="${round(box.x + box.w)}" y2="${round(split.y)}" stroke="${slate.stroke}" stroke-width="1" stroke-dasharray="5 4" />`);
      if (split.label) parts.push(`<text x="${round(box.x + 8)}" y="${round(split.y + 12)}" dominant-baseline="middle" font-size="11.5" font-weight="560" fill="${slate.text}">[${escapeXml(split.label)}]</text>`);
    }
  }
  for (const line of geometry.lifelines) {
    parts.push(`<line x1="${round(line.x)}" y1="${round(line.top)}" x2="${round(line.x)}" y2="${round(line.bottom)}" stroke="${slate.stroke}" stroke-width="1" stroke-dasharray="4 4" />`);
  }
  for (const item of geometry.heads) {
    const paint = headPaint(item.role, item.actor, theme);
    const dash = paint.dash ? ` stroke-dasharray="${paint.dash}"` : "";
    const width = item.role === "focal" ? 1.75 : 1.35;
    const { box } = item;
    if (item.actor) {
      const cx = item.center;
      const top = box.y + 2;
      parts.push(`<g fill="none" stroke="${paint.stroke}" stroke-width="${width}" stroke-linecap="round"${dash}><circle cx="${round(cx)}" cy="${round(top + 7)}" r="7" fill="${paint.fill}" /><path d="M ${round(cx)} ${round(top + 14)} V ${round(top + 30)} M ${round(cx - 11)} ${round(top + 20)} H ${round(cx + 11)} M ${round(cx)} ${round(top + 30)} L ${round(cx - 9)} ${round(top + 42)} M ${round(cx)} ${round(top + 30)} L ${round(cx + 9)} ${round(top + 42)}" /></g>`);
      item.lines.forEach((line, at) => parts.push(`<text x="${round(cx)}" y="${round(top + 54 + at * metrics.line)}" text-anchor="middle" dominant-baseline="middle" font-size="13" font-weight="560" fill="${ink}">${escapeXml(line)}</text>`));
      continue;
    }
    parts.push(`<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" rx="6" fill="${paint.fill}" stroke="${paint.stroke}" stroke-width="${width}"${dash} />`);
    const first = box.y + box.h / 2 - ((item.lines.length - 1) * metrics.line) / 2;
    item.lines.forEach((line, at) => parts.push(`<text x="${round(item.center)}" y="${round(first + at * metrics.line)}" text-anchor="middle" dominant-baseline="middle" font-size="13" font-weight="560" fill="${paint.text}">${escapeXml(line)}</text>`));
  }
  const paintOf = new Map(geometry.heads.map((item) => [item.id, headPaint(item.role, item.actor, theme)]));
  for (const bar of geometry.bars) {
    const paint = paintOf.get(bar.id) ?? paintFor("rectangle", null, theme);
    parts.push(`<rect x="${round(bar.x)}" y="${round(bar.top)}" width="${BAR}" height="${round(bar.bottom - bar.top)}" rx="1.5" fill="${paint.fill}" stroke="${paint.stroke}" stroke-width="1.1" />`);
  }
  for (const message of geometry.messages) {
    const points = message.points;
    const d = points.map((point, at) => `${at ? "L" : "M"} ${round(point.x)} ${round(point.y)}`).join(" ");
    const dash = message.style === "reply" ? ` stroke-dasharray="6 4"` : "";
    parts.push(`<path d="${d}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linejoin="round"${dash} />`);
    parts.push(arrowHead(points.at(-2)!, points.at(-1)!, message.style === "async", ink));
    if (message.label) {
      const width = textWidth(message.label, LABEL_FONT) + 10;
      const x = message.labelAt.anchor === "middle" ? message.labelAt.x - width / 2 : message.labelAt.x - 5;
      parts.push(`<rect x="${round(x)}" y="${round(message.labelAt.y - 8.5)}" width="${round(width)}" height="17" rx="3" fill="${paper}" />`);
      parts.push(`<text x="${round(message.labelAt.x)}" y="${round(message.labelAt.y)}" text-anchor="${message.labelAt.anchor}" dominant-baseline="middle" font-size="${LABEL_FONT}" font-weight="560" fill="${ink}">${escapeXml(message.label)}</text>`);
    }
  }
  return { markup: parts.join(""), bounds: geometry.bounds };
}

/* ------------------------------------------------------------------ words */

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A plain reading of a sequence chart, step by step. */
export function explainSequence(chart: SequenceChart): string[] {
  const name = new Map(chart.participants.map((person) => [person.id, person.label]));
  const sentences: string[] = [];
  const count = chart.participants.length;
  sentences.push(count ? `It shows the messages between ${count === 1 ? "one party" : `${count} parties`}, ${list(chart.participants.map((person) => person.label))}, from top to bottom in the order they are sent.` : "It has no lifelines yet.");
  const focal = chart.participants.filter((person) => person.role === "focal").map((person) => person.label);
  if (focal.length) sentences.push(`The focus is ${list(focal)}.`);
  const outside = chart.participants.filter((person) => person.role === "external").map((person) => person.label);
  if (outside.length) sentences.push(`${list(outside)} ${outside.length === 1 ? "is" : "are"} outside the system.`);
  const stack: SequenceStep[] = [];
  let number = 0;
  for (const step of chart.steps) {
    if (step.kind === "message") {
      number += 1;
      const from = name.get(step.from) ?? step.from;
      const to = name.get(step.to) ?? step.to;
      const what = step.label ? `“${step.label}”` : "a message";
      if (step.from === step.to) sentences.push(`${number}. ${from} does ${what} itself.`);
      else if (step.style === "reply") sentences.push(`${number}. ${from} answers ${to} with ${what}.`);
      else if (step.style === "async") sentences.push(`${number}. ${from} sends ${what} to ${to} without waiting.`);
      else sentences.push(`${number}. ${from} sends ${what} to ${to}.`);
    } else if (step.kind === "frame") {
      stack.push(step);
      const label = step.label ? ` ${step.label}` : "";
      sentences.push(step.frame === "loop" ? `Repeated${label ? ` for${label}` : ""}:` : step.frame === "opt" ? `Only if${label || " it applies"}:` : `If${label || " the first case"}:`);
    } else if (step.kind === "else") sentences.push(step.label ? `Otherwise, if ${step.label}:` : "Otherwise:");
    else if (step.kind === "end") {
      stack.pop();
      sentences.push("Then:");
    }
  }
  while (sentences.at(-1) === "Then:") sentences.pop();
  return sentences;
}

/* ------------------------------------------------------------------ Mermaid */

const MERMAID_ARROW: Record<MessageKind, string> = { call: "->>", reply: "-->>", async: "-)" };

function mermaidText(value: string): string {
  return value.replace(/[;#\n]/g, " ").trim();
}

export function sequenceToMermaid(model: DiagramModel, chart: SequenceChart): string {
  const lines = ["sequenceDiagram"];
  if (model.meta.title) lines.push(`  title ${mermaidText(model.meta.title)}`);
  for (const person of chart.participants) lines.push(`  ${person.actor ? "actor" : "participant"} ${person.id}${person.label !== person.id ? ` as ${mermaidText(person.label)}` : ""}`);
  let depth = 1;
  for (const step of chart.steps) {
    const pad = "  ".repeat(depth);
    if (step.kind === "message") lines.push(`${pad}${step.from}${MERMAID_ARROW[step.style]}${step.to}: ${mermaidText(step.label)}`.trimEnd());
    else if (step.kind === "activate" || step.kind === "deactivate") lines.push(`${pad}${step.kind} ${step.who}`);
    else if (step.kind === "frame") {
      lines.push(`${pad}${step.frame} ${mermaidText(step.label)}`.trimEnd());
      depth += 1;
    } else if (step.kind === "else") lines.push(`${"  ".repeat(Math.max(1, depth - 1))}else ${mermaidText(step.label)}`.trimEnd());
    else {
      depth = Math.max(1, depth - 1);
      lines.push(`${"  ".repeat(depth)}end`);
    }
  }
  return lines.join("\n");
}

const MERMAID_IN: Array<[string, MessageKind]> = [
  ["-->>", "reply"],
  ["--x", "reply"],
  ["--)", "async"],
  ["-->", "reply"],
  ["->>", "call"],
  ["-x", "call"],
  ["-)", "async"],
  ["->", "call"],
];

function slug(raw: string, used: Map<string, string>): string {
  const known = used.get(raw);
  if (known) return known;
  let id = raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[^A-Za-z_]+/, "");
  if (!id) id = "p";
  let unique = id;
  let n = 2;
  const taken = new Set(used.values());
  while (taken.has(unique)) unique = `${id}_${n++}`;
  used.set(raw, unique);
  return unique;
}

/**
 * Mermaid `sequenceDiagram` rewritten as Ensemble text: participants, actors, messages, alt / opt / loop,
 * activate and deactivate. What has no Ensemble form (notes, par, rect, critical, break) is left out and named.
 */
export function mermaidSequenceToText(text: string): { text: string; dropped: string[] } {
  const out: string[] = ["type sequence"];
  const people: string[] = [];
  const steps: string[] = [];
  const used = new Map<string, string>();
  const dropped = new Set<string>();
  let depth = 0;
  const declared = new Set<string>();
  const ensure = (raw: string) => {
    const id = slug(raw.trim(), used);
    if (!declared.has(id)) {
      declared.add(id);
      people.push(id === raw.trim() ? `participant ${id}` : `participant ${id} ${quoteText(raw.trim())}`);
    }
    return id;
  };
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^sequenceDiagram\b/i.test(line) || /^autonumber\b/i.test(line)) continue;
    const pad = "  ".repeat(depth);
    let match = /^title\s*:?\s*(.+)$/i.exec(line);
    if (match) {
      out.push(`title ${match[1]!.trim()}`);
      continue;
    }
    match = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(line);
    if (match) {
      const id = slug(match[2]!.trim(), used);
      declared.add(id);
      const label = (match[3] ?? match[2]!).trim();
      people.push(`${match[1]!.toLowerCase()} ${id}${label !== id ? ` ${quoteText(label)}` : ""}`);
      continue;
    }
    match = /^(alt|opt|loop)\b\s*(.*)$/i.exec(line);
    if (match) {
      steps.push(`${pad}${match[1]!.toLowerCase()}${match[2] ? ` ${quoteText(match[2].trim())}` : ""} {`);
      depth += 1;
      continue;
    }
    match = /^else\b\s*(.*)$/i.exec(line);
    if (match && depth) {
      steps.push(`${"  ".repeat(depth - 1)}} else${match[1] ? ` ${quoteText(match[1].trim())}` : ""} {`);
      continue;
    }
    if (/^end$/i.test(line)) {
      if (depth) {
        depth -= 1;
        steps.push(`${"  ".repeat(depth)}}`);
      }
      continue;
    }
    match = /^(activate|deactivate)\s+(.+)$/i.exec(line);
    if (match) {
      steps.push(`${pad}${match[1]!.toLowerCase()} ${ensure(match[2]!)}`);
      continue;
    }
    const arrow = MERMAID_IN.map(([token, kind]) => ({ token, kind, at: line.indexOf(token) })).filter((hit) => hit.at > 0).sort((a, b) => a.at - b.at || b.token.length - a.token.length)[0];
    if (arrow) {
      const from = line.slice(0, arrow.at).trim();
      let rest = line.slice(arrow.at + arrow.token.length);
      rest = rest.replace(/^\s*[+-]/, "");
      const colon = rest.indexOf(":");
      const to = (colon >= 0 ? rest.slice(0, colon) : rest).trim();
      const label = colon >= 0 ? rest.slice(colon + 1).trim() : "";
      if (from && to) {
        const word = arrow.kind === "reply" ? "-->" : arrow.kind === "async" ? "~~>" : ">";
        steps.push(`${pad}edge ${ensure(from)} ${word} ${ensure(to)}${label ? ` : ${quoteText(label)}` : ""}`);
        continue;
      }
    }
    const first = line.split(/\s+/)[0]!.toLowerCase();
    dropped.add(first === "note" ? "notes" : first);
  }
  while (depth > 0) {
    depth -= 1;
    steps.push(`${"  ".repeat(depth)}}`);
  }
  const body = [...out, "", ...people, ...(people.length && steps.length ? [""] : []), ...steps];
  return { text: `${body.join("\n")}\n`, dropped: [...dropped] };
}
