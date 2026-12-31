/**
 * The search services this computer's `web_search` asks before its engines (browser/search/services.ts, #453), for
 * `ensemble search` and `ensemble doctor`: each one's name and hint out, a key or an address only in. The list also
 * carries the free engines' state on this computer (`engineReport`). Only Ensemble
 * on the person's own computer keeps them; the web refuses.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { appendLedger } from "../lib/ledger.js";
import { engineReport } from "../browser/search/index.js";
import { isSearchServiceId, listSearchServices, removeSearchService, saveSearchService, SearchServiceError, SEARCH_SERVICE_IDS, testSearchServices } from "../browser/search/services.js";

const onComputer = () => process.env.ENSEMBLE_DESKTOP === "1";
const ELSEWHERE = "Search services are kept on your own computer. Add one there with `ensemble search set brave` or `ensemble search set searxng <address>`.";
const Service = z.object({ service: z.string().refine(isSearchServiceId, { message: `A search service is one of: ${SEARCH_SERVICE_IDS.join(", ")}.` }) });

export async function searchServiceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/search-services", async (_request, reply) => {
    if (!onComputer()) return reply.code(409).send({ error: ELSEWHERE });
    // The free engines' state too (#453): whether each is paused and why, and its searches and checks this week.
    return { services: listSearchServices(), engines: await engineReport().catch(() => []) };
  });

  // One search on each, to see that it answers: how many results, or why none.
  app.post("/api/search-services/test", async (_request, reply) => {
    if (!onComputer()) return reply.code(409).send({ error: ELSEWHERE });
    return { results: await testSearchServices() };
  });

  app.put("/api/search-services/:service", async (request, reply) => {
    if (!onComputer()) return reply.code(409).send({ error: ELSEWHERE });
    const { service } = Service.parse(request.params);
    const { value } = z.object({ value: z.string().min(1).max(2_000) }).strict().parse(request.body);
    if (!isSearchServiceId(service)) return reply.code(400).send({ error: "Unknown search service." });
    try {
      const saved = saveSearchService(service, value);
      // The ledger records that a service changed, never its key or address.
      await appendLedger({ userId: request.userId, actor: "me", action: "search.service.save", payload: { service } });
      return { service: saved };
    } catch (error) {
      if (error instanceof SearchServiceError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.delete("/api/search-services/:service", async (request, reply) => {
    if (!onComputer()) return reply.code(409).send({ error: ELSEWHERE });
    const { service } = Service.parse(request.params);
    if (!isSearchServiceId(service) || !removeSearchService(service)) return reply.code(404).send({ error: `No ${service} search service is saved on this computer.` });
    await appendLedger({ userId: request.userId, actor: "me", action: "search.service.remove", payload: { service } });
    return reply.code(204).send();
  });
}
