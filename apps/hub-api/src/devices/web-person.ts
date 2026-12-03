/**
 * Who may use the web terminal and the other person-only routes (docs/16 §5, docs/25 §4.8): a person
 * signed in to Ensemble's own page in a browser, with a session cookie, and on the routes that ask for
 * it (`phone`), the person's phone with its `mobile` key (routes/cli-auth.ts). No other API key, bridge
 * or device token, agent, MCP client or internal call is a person, and the assistant's own calls with
 * the person's cookie are marked (`lib/injected.ts`), so they are all refused here.
 */
import type { FastifyRequest } from "fastify";
import { isPhoneKey } from "../bridge/auth.js";
import { env } from "../config.js";
import { isInjected } from "../lib/injected.js";
import { TERMINAL_ASSISTANT_REFUSAL } from "../lib/terminal-human.js";

class Refused extends Error {
  readonly expose = true;
  constructor(
    readonly statusCode: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function origins(): string[] {
  const base = env.HUB_WEB_ORIGIN.replace(/\/$/, "");
  return [...new Set([base, base.replace("127.0.0.1", "localhost")])];
}

/**
 * Refuses anything but a person signed in to Ensemble's own page in a browser, or with `phone`, also
 * the person's phone. The `Origin` check is for the cookie, which a browser attaches whichever page
 * asks: a change must name Ensemble's page as its `Origin`; browsers leave `Origin` off a same-origin
 * GET, so a read may come without one, but never with another page's. The phone sends its key itself,
 * never a browser on its own, so there is no `Origin` to check.
 */
export function requireWebPerson(request: FastifyRequest, options: { phone?: boolean } = {}): void {
  if (isInjected(request.headers)) throw new Refused(403, TERMINAL_ASSISTANT_REFUSAL);
  if (options.phone && isPhoneKey(request)) return;
  if (request.authVia !== "session") {
    throw new Refused(
      403,
      options.phone
        ? "This opens only from Ensemble in your browser or the Ensemble app on your phone, signed in. Other keys, agents and the assistant are refused."
        : "The terminal opens only from Ensemble in your browser, signed in. Keys, agents and the assistant are refused.",
    );
  }
  const origin = request.headers.origin;
  const read = request.method === "GET" || request.method === "HEAD";
  if (origin ? !origins().includes(origin) : !read) throw new Refused(403, "The terminal only accepts requests from the Ensemble page itself.");
}
