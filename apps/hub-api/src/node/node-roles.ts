/**
 * A node's role is one of its owner's space's Roles (Skills › Roles, `agent_roles`, docs/04 §8): one catalogue for
 * nodes, crews and Agents-tab teams (issue #490). A role picked in Node is that role; a new role named in Node becomes
 * a role of the space, so it shows in Skills › Roles at once; a role made or renamed in Ensemble is one Node offers by
 * its new name. A node keeps its own settings over the role's:
 *
 *   instructions  its own charter first, else the role's instructions, else (in a crew) its crew role's default
 *   skills        the role's learned skills are offered in each of its turns; every skill of the role, library
 *                 ones included, goes with the sessions it starts on its owner's computer
 *   runs on       the role's agent, model and thinking for its computer sessions, unless the node has its own run
 *                 profile or the call names an agent. Its chat model stays its own.
 *
 * A node made from a template gets the catalog role the template stands for (`TEMPLATE_ROLES`): the space's role
 * made from that catalog role, else one made from it now (without its skills: the server never fetches a skill).
 * A node never makes a lead role: a manager template takes the space's lead role when it has one, else a plain role.
 */
import type { AgentRole, Prisma, PrismaClient } from "@prisma/client";
import { ROLE_NAME_MAX, ROLES_MAX } from "@ensemble/shared-types";
import { catalogRole } from "@ensemble/skill-library";
import { appendLedger } from "../lib/ledger.js";
import { sseHub } from "../lib/sse.js";
import { lockUserTransaction } from "../lib/user-lock.js";
import { ROLE_ORDER } from "../roles/store.js";
import { nextSlug, SLUG_LENGTH, slugify } from "../skills/slugs.js";

/** How long a node's role label can be (`node_agents.role`). */
export const NODE_ROLE_LABEL_MAX = 40;

/** The catalog role (packages/skill-library) each node template stands for. Templates not named here make a custom role. */
export const TEMPLATE_ROLES: Readonly<Record<string, string>> = {
  developer: "builder",
  "feature-engineer": "builder",
  tester: "tester",
  writer: "docs-writer",
  "docs-writer": "docs-writer",
  researcher: "researcher",
  "research-writer": "paper-writer",
  designer: "ui-designer",
};

/** The template that leads a crew: it takes the space's lead role, never makes one. */
const LEAD_TEMPLATE = "manager";

type Db = Pick<Prisma.TransactionClient, "agentRole">;

/** A role as Node offers it. */
export type NodeRoleOption = {
  id: string;
  name: string;
  summary: string;
  /** The space's lead role (the Orchestrator): a crew's lead takes it. */
  leads: boolean;
  /** The catalog role it was made from. */
  templateId: string | null;
  /** Its instructions are what a node with no charter of its own works by. */
  instructions: string;
  agent: string | null;
  model: string | null;
  effort: string | null;
  skillCount: number;
};

export function roleOption(row: AgentRole): NodeRoleOption {
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    leads: row.leads,
    templateId: row.templateId,
    instructions: row.instructions,
    agent: row.agent,
    model: row.model,
    effort: row.effort,
    skillCount: new Set(row.skillIds).size,
  };
}

/** The space's live roles, in the person's order, for Node's role picker. */
export async function nodeRoleOptions(db: Db, spaceId: string): Promise<NodeRoleOption[]> {
  const rows = await db.agentRole.findMany({ where: { userId: spaceId, deletedAt: null }, orderBy: ROLE_ORDER });
  return rows.map(roleOption);
}

/** The node's role when it is live in its owner's space (one in Trash gives the node nothing until it is back). */
export async function liveRoleOf(db: Db, node: { userId: string; roleId: string | null }): Promise<AgentRole | null> {
  if (!node.roleId) return null;
  return db.agentRole.findFirst({ where: { id: node.roleId, userId: node.userId, deletedAt: null } });
}

/** A role's name as a node's label. */
export const roleLabel = (name: string): string => name.trim().slice(0, NODE_ROLE_LABEL_MAX).trim() || "assistant";

export type RoleWish = {
  /** A role of the space, picked in Node. */
  roleId?: string | null;
  /** A role named in Node: the space's role of that name, else a new one. */
  name?: string | null;
  /** The node template it is made from, and that template's own role label. */
  templateId?: string | null;
  templateRole?: string | null;
  /** What a new role starts with: the node's charter as its instructions, the template's summary. */
  instructions?: string;
  summary?: string;
};

export type LinkedRole = { roleId: string | null; label: string; created: AgentRole | null };

/** A role refused: not one of the space's live roles. */
export class UnknownRoleError extends Error {
  readonly statusCode = 400;
  constructor() {
    super("That role is not one of your roles.");
  }
}

/**
 * The space's role a node is to have, made when it is new. Call it in the transaction that writes the node: it takes
 * the space's lock first (as Roles' own create does), so the count, the name and the slug stay true. A space with no
 * room for another role keeps the name as the node's label alone (`roleId` null).
 */
export async function linkRole(tx: Prisma.TransactionClient, spaceId: string, wish: RoleWish): Promise<LinkedRole> {
  if (wish.roleId) {
    const row = await tx.agentRole.findFirst({ where: { id: wish.roleId, userId: spaceId, deletedAt: null } });
    if (!row) throw new UnknownRoleError();
    return { roleId: row.id, label: roleLabel(row.name), created: null };
  }
  await lockUserTransaction(tx, spaceId);
  const live = await tx.agentRole.findMany({ where: { userId: spaceId, deletedAt: null }, orderBy: ROLE_ORDER });
  const name = wish.name?.trim().slice(0, ROLE_NAME_MAX).trim();
  const catalogId = wish.templateId ? TEMPLATE_ROLES[wish.templateId] : undefined;
  const template = catalogId ? catalogRole(catalogId) : undefined;
  // A template's role as given (its own name) is the catalog role; a name the person typed is their own role.
  const asTemplate = (text: string | null | undefined) => Boolean(text?.trim()) && name?.toLowerCase() === text!.trim().toLowerCase();
  const fromTemplate = template && (!name || asTemplate(wish.templateRole) || asTemplate(template.name));
  if (fromTemplate) {
    const made = live.find((row) => row.templateId === template.id) ?? live.find((row) => row.name.toLowerCase() === template.name.toLowerCase());
    if (made) return { roleId: made.id, label: roleLabel(made.name), created: null };
  }
  if (wish.templateId === LEAD_TEMPLATE && (!name || asTemplate(wish.templateRole))) {
    const lead = live.find((row) => row.leads);
    if (lead) return { roleId: lead.id, label: roleLabel(lead.name), created: null };
  }
  // A template's own label reads as a role name ("devops" is "Devops"); a name the person typed stays as typed.
  const wanted = fromTemplate ? template.name : name ? (asTemplate(wish.templateRole) ? name.charAt(0).toUpperCase() + name.slice(1) : name) : "Assistant";
  const same = live.find((row) => row.name.trim().toLowerCase() === wanted.toLowerCase());
  if (same) return { roleId: same.id, label: roleLabel(same.name), created: null };
  if (live.length >= ROLES_MAX) return { roleId: null, label: roleLabel(wanted), created: null };
  const base = slugify(wanted) === "skill" ? "role" : slugify(wanted);
  const taken = await tx.agentRole.findMany({ where: { userId: spaceId, slug: { startsWith: base.slice(0, SLUG_LENGTH - 10) } }, select: { slug: true } });
  const created = await tx.agentRole.create({
    data: {
      userId: spaceId,
      slug: nextSlug(base, taken.map((row) => row.slug)),
      name: wanted,
      summary: (fromTemplate ? template.summary : (wish.summary ?? "")).slice(0, 200),
      instructions: (fromTemplate ? template.instructions : (wish.instructions ?? "")).slice(0, 8000),
      mode: fromTemplate ? template.mode : "prefer",
      canEdit: fromTemplate ? template.canEdit : true,
      leads: false,
      templateId: fromTemplate ? template.id : null,
      position: Math.max(-1, ...live.map((row) => row.position)) + 1,
    },
  });
  return { roleId: created.id, label: roleLabel(created.name), created };
}

/**
 * The role a template's node would get, by name, for Node's new-node form: the catalog role's name, the space's lead
 * role's for a manager, else the template's label with a capital.
 */
export function templateRoleName(template: { id: string; role: string }, roles: readonly Pick<NodeRoleOption, "name" | "leads" | "templateId">[]): string {
  const catalogId = TEMPLATE_ROLES[template.id];
  const fromCatalog = catalogId ? catalogRole(catalogId) : undefined;
  if (fromCatalog) return roles.find((row) => row.templateId === fromCatalog.id)?.name ?? fromCatalog.name;
  const lead = template.id === LEAD_TEMPLATE ? roles.find((row) => row.leads) : undefined;
  if (lead) return lead.name;
  return template.role.charAt(0).toUpperCase() + template.role.slice(1);
}

/** After a role was made from Node: the ledger entry and Skills › Roles open anywhere read their roles again. */
export async function announceRole(spaceId: string, created: AgentRole | null): Promise<void> {
  if (!created) return;
  await appendLedger({ userId: spaceId, actor: "me", action: "role.create", payload: { id: created.id, from: "node", ...(created.templateId ? { templateId: created.templateId } : {}) } });
  sseHub.publish(spaceId, { event: "roles", data: { id: created.id, action: "create" } });
}

/** A role renamed in Ensemble: every node with it shows the new name. Answers the owners of the nodes changed. */
export async function relabelNodes(db: Pick<PrismaClient, "nodeAgent">, roleId: string, name: string): Promise<string[]> {
  const nodes = await db.nodeAgent.findMany({ where: { roleId }, select: { userId: true } });
  if (!nodes.length) return [];
  await db.nodeAgent.updateMany({ where: { roleId }, data: { role: roleLabel(name) } });
  return [...new Set(nodes.map((row) => row.userId))];
}

/** Whether a node's role is its space's lead role: the crew lead Node picks when none is set. */
export async function leadRoleIds(db: Db, spaceIds: readonly string[]): Promise<Set<string>> {
  if (!spaceIds.length) return new Set();
  const rows = await db.agentRole.findMany({ where: { userId: { in: [...new Set(spaceIds)] }, leads: true, deletedAt: null }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}
