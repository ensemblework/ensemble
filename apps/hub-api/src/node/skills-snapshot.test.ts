/**
 * What a node gets from Ensemble's bundled skills, pinned (docs/35 §5.6): the skills in its pool, the catalogue
 * lines and the skill in full that the routing phrases of node/skills.test.ts and node/persona.integration.test.ts
 * choose (as `node/56-skills` and `node/59-skill-guidance` render them), and what `node_skill` answers. Node's skill
 * text is evaluated as it is: where the skills are stored, found or loaded may change, what a node is given may
 * not. A change here is a change to Node's prompts and needs its eval suite first (docs/42).
 *
 * `UPDATE_NODE_SKILLS_SNAPSHOT=1` writes node/skills.snapshot.json again. No database.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { renderSection } from "@ensemble/prompts";
import { DEFAULT_CONTEXT_CONFIG } from "../context/config.js";
import { BUNDLED_SKILLS, chooseSkills, inlineGuidance, OWN_WEB_SEARCH, skillTool } from "./skills.js";

const SNAPSHOT = new URL("./skills.snapshot.json", import.meta.url);
const config = DEFAULT_CONTEXT_CONFIG.skills;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The tools a turn has, as the routing tests vary them. */
const HAS: Record<string, (tool: string) => boolean> = {
  every: () => true,
  "no browser_shop": (tool) => tool !== "browser_shop",
  "no web_task": (tool) => tool !== "web_task",
  "no browser_flights": (tool) => tool !== "browser_flights",
  "Ensemble's web off": (tool) => !["hub_web_search", "web_search", "hub_deep_research"].includes(tool),
  "no web search": (tool) => !["hub_web_search", "web_search", "hub_deep_research", OWN_WEB_SEARCH].includes(tool),
};

const FLIGHTS =
  "Find the cheapest one-way economy flights from Bengaluru (BLR) to Delhi (DEL) for 1 adult next Friday, Friday 4 December 2026: the 3 cheapest options with airline, departure and arrival times, and price in ₹, and the site you got them from. Look only: don't book, sign in, or enter any details.";

/** The routing phrases of node/skills.test.ts and node/persona.integration.test.ts, with the tools each was tried with. */
const PHRASES: Array<[string, keyof typeof HAS, string[]?]> = [
  ["the build fails with this error", "every"],
  ["npm test is failing with TypeError: cannot read properties of undefined", "every"],
  ["What's the going rate for a PS5?", "every"],
  ["how much does the Pixel 10 cost at Best Buy and Walmart?", "every"],
  ["compare the PS5 prices in Wisconsin at Amazon, Walmart and Best Buy", "every"],
  ["screenshot of the Google stock chart", "every"],
  ["fetch the BMD-45 CVPR paper from CVF and add it to my Ensemble files", "every"],
  ["log in to my Azure console and check yesterday's resource usage", "every"],
  ["log in to my Azure console and check yesterday's resource usage", "no web_task"],
  ["log in to my Azure console", "no web_task"],
  ["what's the latest news on the Fed and its sources?", "every"],
  ["plan my day", "every"],
  ["from now on, always use Copilot for coding", "every"],
  ["hello", "every"],
  [
    "What are the current price and today's % change for NVIDIA (NVDA) and Reliance Industries (RELIANCE.NS)? Give the source and the time of each quote. Quotes only: no investment advice.",
    "every",
  ],
  [
    "Find 3 papers on speculative decoding for LLMs first posted to arXiv in 2025 or 2026. For each: its title, its arXiv link, its official GitHub repository (or \"none\" if it has none), and one line on its idea.",
    "every",
  ],
  [
    "For the FlashAttention-3 paper: what is its official GitHub repository, what is that repository's license, and what are 2 closely related papers? Give a link for each paper and for the repository.",
    "every",
  ],
  ["What are the 3 biggest tech news stories today? One line each, each with a link to its source.", "every"],
  ["what's new with Bun in the last 30 days, and how did the community react?", "every"],
  ["what's new with Bun in the last 30 days, and how did the community react?", "Ensemble's web off"],
  ["what's new with Bun in the last 30 days, and how did the community react?", "no web search"],
  ["give me a roundup of the reaction to the Pixel 10 launch this month", "every"],
  ["how much does a PS5 cost?", "no browser_shop"],
  ["write the release notes for 0.9", "every"],
  ["can you check this again", "every"],
  ["can you check this again", "every", ["debugging"]],
  ["plan, research, compare prices, take screenshots, fill in the form on the dashboard, sign in, save the paper to my files, record a video, remember it, and debug the failing build", "every"],
  ["log into my bank and download last month's statement", "every"],
  ["I logged into Azure but the page is blank", "every"],
  ["send me a screengrab of the pricing page", "every"],
  [FLIGHTS, "every"],
  [FLIGHTS, "no browser_flights"],
  ["compare the PS5 prices in Wisconsin at Amazon, Walmart and Best Buy, with screenshots of each store and a table", "every"],
  ["4 screenshots: Microsoft, Amazon, Nvidia, Apple stock", "every"],
  ["Walmart says Robot or human? can you get past it", "every"],
  ["the cheapest PS5?", "every"],
  ["would it change what we build?", "every"],
  ["test the sign-up page of my web app and record a video of it", "every"],
  ["open the dev tools console", "every"],
  ["and what did it say?", "every"],
  ["Open the Calculator app on my computer, compute 7 times 6 and send me a screenshot of it", "every"],
  ["every morning send me the news", "every"],
  ["ask @developer to fix the build", "every"],
  ["Draft a white paper on our pricing.", "every"],
  ["Make me a new node.", "every"],
];

type Snapshot = Record<string, unknown>;

async function current(): Promise<Snapshot> {
  const skills = BUNDLED_SKILLS.map((skill) => ({
    name: skill.name,
    source: skill.source,
    priority: skill.priority,
    tools: skill.tools,
    keywords: skill.keywords,
    description: skill.description,
    text: { chars: skill.text?.length ?? 0, sha256: sha(skill.text ?? "") },
  }));
  const turns: Snapshot = {};
  for (const [text, has, recent] of PHRASES) {
    const chosen = chooseSkills({ text, skills: BUNDLED_SKILLS, has: HAS[has]!, ...(recent ? { recent: new Set(recent) } : {}), config });
    const guidance = inlineGuidance(chosen, config);
    const lines = chosen.map((choice) => choice.line);
    const catalogue = lines.length ? renderSection("node/56-skills", { skills: lines.join("\n") }) : null;
    const inline = guidance ? renderSection("node/59-skill-guidance", { skill: guidance.name, guidance: guidance.text }) : null;
    turns[`${text} [${has}${recent ? `; read ${recent.join(", ")}` : ""}]`] = {
      chosen: chosen.map((choice) => ({ name: choice.skill.name, score: choice.score, strength: choice.strength, why: choice.why })),
      "node/56-skills": catalogue ? { lines, chars: catalogue.length, sha256: sha(catalogue) } : null,
      "node/59-skill-guidance": guidance && inline ? { skill: guidance.name, source: guidance.source, cut: guidance.cut, chars: inline.length, sha256: sha(inline) } : null,
    };
  }
  const tool = skillTool({ prisma: {} as never, node: { userId: "owner" }, ownerOnly: false, lineage: { fromNonOwner: false } });
  const reads: Snapshot = {};
  for (const name of [...BUNDLED_SKILLS.map((skill) => skill.name), "Verify before done", "web-research", "block-diagrams", "ensemble", "ensemble-context", "juggling"]) {
    try {
      const read = await tool.run({} as never, tool.input.parse({ name }));
      const data = read.data as { name: string; source: string; description: string; text: string };
      reads[name] = { summary: read.summary, name: data.name, source: data.source, description: data.description, text: { chars: data.text.length, sha256: sha(data.text) } };
    } catch (error) {
      reads[name] = { refused: (error as Error).message, remedy: (error as Error & { remedy?: string }).remedy ?? null };
    }
  }
  return { pool: skills.map((skill) => skill.name), skills, turns, node_skill: reads };
}

/** One line per skill, turn and read, so a change shows as the lines it changed. */
function format(snapshot: Snapshot): string {
  const entries = (value: unknown) =>
    Array.isArray(value)
      ? `[\n${value.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]`
      : `{\n${Object.entries(value as Snapshot).map(([key, item]) => `    ${JSON.stringify(key)}: ${JSON.stringify(item)}`).join(",\n")}\n  }`;
  return `{\n${Object.entries(snapshot).map(([key, value]) => `  ${JSON.stringify(key)}: ${entries(value)}`).join(",\n")}\n}\n`;
}

test("a node gets the same skills, catalogue lines, skill in full and node_skill answers as pinned", async () => {
  const now = await current();
  if (process.env.UPDATE_NODE_SKILLS_SNAPSHOT === "1") writeFileSync(SNAPSHOT, format(now));
  const pinned = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Snapshot;
  assert.equal((now.pool as string[]).length, 22, "Ensemble Node's pool is its 22 skills");
  assert.deepEqual(now, pinned);
});
