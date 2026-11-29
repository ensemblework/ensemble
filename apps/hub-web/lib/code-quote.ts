/**
 * Code from a file handed to a Code tab thread (docs/16 §9): Add to chat puts it in the message box as a
 * chip, Ask sends it at once with a question. The agent reads each as where it is, then the code.
 */

/** Lines of a file in a thread's message box. */
export type AgentQuote = { path: string; line: number; endLine: number; text: string };

/** The most of one selection that goes in a message; a longer one is refused with a note, never cut short. */
export const QUOTE_MAX = 6000;

/** "line 27" or "lines 27-30". */
export function quoteLines(quote: Pick<AgentQuote, "line" | "endLine">): string {
  return quote.line === quote.endLine ? `line ${quote.line}` : `lines ${quote.line}-${quote.endLine}`;
}

/** A file's lines as the agent reads them in a message: where they are, then the code in a fence it cannot close. */
export function quoteBlock(quote: AgentQuote): string {
  const ext = quote.path.includes(".") ? quote.path.split(".").pop()!.toLowerCase() : "";
  const longest = Math.max(2, ...[...quote.text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `\`${quote.path}\` ${quoteLines(quote)}:\n${fence}${ext}\n${quote.text.replace(/\n$/, "")}\n${fence}`;
}

/** The message sent: the quoted code first, then what was typed. */
export function composeMessage(text: string, quotes: readonly AgentQuote[]): string {
  return [...quotes.map(quoteBlock), text.trim()].filter(Boolean).join("\n\n");
}

/** Adds a quote to the box's quotes: the same lines once, at most six, the newest last. */
export function addQuote(quotes: readonly AgentQuote[], next: AgentQuote): AgentQuote[] {
  return [...quotes.filter((row) => !(row.path === next.path && row.line === next.line && row.endLine === next.endLine)), next].slice(-6);
}
