export type RouteCheck = "happy-path" | "isolation" | "unknown-id" | "invalid-input" | "relation-isolation" | "hosted-verification";

// Explicit request contracts, not a guess from route/test file names.
export const authRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/auth/status": ["happy-path"],
  "POST /api/auth/signup": ["happy-path", "invalid-input"],
  "POST /api/auth/login": ["happy-path", "invalid-input"],
  "POST /api/auth/logout": ["happy-path"],
  "GET /api/auth/me": ["happy-path"],
  "PATCH /api/auth/me": ["happy-path", "invalid-input"],
  "PUT /api/auth/profile": ["happy-path", "invalid-input"],
  "POST /api/auth/verify-email": ["happy-path", "isolation", "invalid-input"],
  "POST /api/auth/resend-verification": ["happy-path"],
  "POST /api/auth/forgot": ["happy-path", "invalid-input"],
  "POST /api/auth/reset": ["happy-path", "invalid-input"],
  "GET /api/auth/identities": ["happy-path"],
  "DELETE /api/auth/identities/:provider": ["happy-path", "invalid-input"],
  "GET /api/auth/export": ["happy-path", "isolation"],
  "DELETE /api/auth/account": ["happy-path", "invalid-input"],
  "GET /api/auth/oauth/:provider/start": ["happy-path"],
  "GET /api/auth/oauth/:provider/callback": ["happy-path", "invalid-input"],
};

export const cliAuthRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /api/cli/auth/start": ["happy-path", "invalid-input"],
  "GET /api/cli/auth/request": ["happy-path", "unknown-id"],
  "POST /api/cli/auth/approve": ["happy-path", "invalid-input"],
  "POST /api/cli/auth/token": ["happy-path", "invalid-input"],
  "POST /api/cli/logout": ["happy-path"],
};

export const mcpRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /mcp": ["happy-path", "isolation"],
  "GET /api/bridge/docs": ["happy-path", "invalid-input"],
  "GET /mcp": ["invalid-input"],
  "DELETE /mcp": ["invalid-input"],
};

export const mcpOAuthRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /.well-known/oauth-protected-resource": ["happy-path"],
  "GET /.well-known/oauth-protected-resource/mcp": ["happy-path"],
  "GET /.well-known/oauth-authorization-server": ["happy-path"],
  "GET /.well-known/openai-apps-challenge": ["happy-path"],
  "GET /oauth/authorize": ["happy-path", "invalid-input"],
  "POST /oauth/register": ["happy-path", "invalid-input"],
  "POST /oauth/token": ["happy-path", "invalid-input"],
  "POST /oauth/revoke": ["happy-path", "isolation"],
  "GET /api/mcp-oauth/consent": ["happy-path", "isolation"],
  "POST /api/mcp-oauth/consent": ["happy-path", "invalid-input"],
  "GET /api/mcp-oauth/connections": ["happy-path", "isolation"],
  "DELETE /api/mcp-oauth/connections/:id": ["happy-path", "isolation"],
};

export const roundNextRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/version": ["happy-path", "invalid-input"],
  "GET /api/desktop/update/:target/:arch/:current": ["happy-path"],
  "POST /api/runs/:id/feedback": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

export const includedRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/metrics/credits": ["happy-path", "isolation"],
  "POST /api/internal/included/reserve": ["happy-path", "invalid-input"],
  "POST /api/internal/included/settle": ["happy-path", "invalid-input"],
  "GET /api/devices/self/included": ["happy-path", "isolation"],
  "POST /api/devices/self/included/turn": ["happy-path", "invalid-input", "isolation"],
};

export const activePlacesRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/auth/places": ["happy-path", "isolation"],
  "POST /api/auth/places": ["happy-path"],
  "POST /api/auth/places/continue": ["happy-path", "isolation"],
  "POST /api/auth/places/release": ["happy-path"],
};

export const resourceRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/tasks": ["happy-path", "isolation"],
  "POST /api/tasks": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/tasks/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/tasks/:id": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "DELETE /api/tasks/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/tasks/:id/move": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "GET /api/tasks/:id/transitions": ["happy-path", "isolation", "unknown-id"],
  "GET /api/tasks/:id/runs": ["happy-path", "isolation", "unknown-id"],
  "GET /api/tasks/:id/page": ["happy-path", "isolation", "unknown-id"],
  "PUT /api/tasks/:id/page": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/tasks/:id/page/collab": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/tasks/:id/page/collab": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/projects": ["happy-path", "invalid-input"],
  "GET /api/projects": ["happy-path", "isolation"],
  "GET /api/projects/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/projects/:id": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "DELETE /api/projects/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/people": ["happy-path", "invalid-input"],
  "GET /api/people": ["happy-path", "isolation"],
  "PATCH /api/people/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/people/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/repos": ["happy-path", "invalid-input"],
  "GET /api/repos": ["happy-path", "isolation"],
  "PATCH /api/repos/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/repos/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/deliverables": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/deliverables": ["happy-path", "isolation"],
  "PATCH /api/deliverables/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/deliverables/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/reminders": ["happy-path", "invalid-input"],
  "GET /api/reminders": ["happy-path", "isolation"],
  "POST /api/reminders/:id/dismiss": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/reminders/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/calendar": ["happy-path", "invalid-input"],
  "GET /api/pages/:kind/:id/comments": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/pages/:kind/:id/comments": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "PATCH /api/comments/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/comments/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/pages/:kind/:id/ensemble": ["isolation", "unknown-id", "invalid-input", "relation-isolation", "hosted-verification"],
  "POST /api/pages": ["happy-path"],
  "POST /api/pages/:kind/:id/convert": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/pages": ["happy-path", "isolation"],
  "GET /api/pages/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/pages/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "PUT /api/pages/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/pages/:id/collab": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/pages/:id/collab": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/pages/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/runs": ["happy-path", "isolation", "invalid-input"],
  "GET /api/runs/:id": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/runs/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/runs/:id/restore": ["happy-path", "isolation", "unknown-id"],
  "POST /api/agent/cancel-queued": ["happy-path", "isolation"],
  "GET /api/skills": ["happy-path", "isolation"],
  "GET /api/skills/ensemble": ["happy-path"],
  "POST /api/skills": ["happy-path", "invalid-input"],
  "PATCH /api/skills/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/skills/:id/restore": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/skills/library": ["happy-path", "invalid-input"],
  "POST /api/skills/:id/update": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/skills/:id/replace": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "PATCH /api/skills/:id/upstream": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/skills/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/settings": ["happy-path", "isolation"],
  "PATCH /api/settings": ["happy-path", "isolation", "invalid-input"],
  "PUT /api/settings/modules": ["invalid-input"],
  "GET /api/preferences": ["happy-path", "isolation"],
  "PUT /api/preferences/:key": ["happy-path", "isolation", "invalid-input"],
  "POST /api/internal/ledger": ["happy-path", "invalid-input", "relation-isolation"],
  "POST /api/internal/runs/:id/steps": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/documents": ["happy-path", "isolation"],
  "POST /api/documents": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/documents/:id/text": ["happy-path", "isolation", "unknown-id"],
  "GET /api/documents/:id/original": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/documents/:id/tags": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "DELETE /api/documents/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/diagrams": ["happy-path", "isolation"],
  "POST /api/diagrams": ["happy-path", "invalid-input"],
  "GET /api/diagrams/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/diagrams/:id/svg": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/diagrams/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/diagrams/:id/revisions": ["happy-path", "isolation", "unknown-id"],
  "POST /api/diagrams/:id/restore": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/diagrams/:id/duplicate": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/diagrams/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/diagrams/links": ["happy-path", "isolation"],
  "PUT /api/diagrams/links": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/plots": ["happy-path", "isolation"],
  "POST /api/plots": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/plots/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/plots/:id": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "POST /api/plots/:id/duplicate": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/plots/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/plots/datasets": ["happy-path", "isolation"],
  "POST /api/plots/datasets": ["happy-path", "invalid-input"],
  "GET /api/plots/datasets/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/plots/datasets/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/plots/datasets/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/assistant/conversations": ["happy-path", "isolation"],
  "POST /api/assistant/conversations": ["happy-path", "invalid-input"],
  "GET /api/assistant/conversations/:id/messages": ["happy-path", "isolation", "unknown-id"],
  "POST /api/assistant/conversations/:id/stop": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/assistant/conversations/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/decisions": ["happy-path", "isolation", "invalid-input"],
  "POST /api/decisions": ["happy-path", "invalid-input"],
  "GET /api/decisions/:id/wait": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/decisions/:id/cancel": ["happy-path", "isolation", "unknown-id"],
  "POST /api/decisions/:id/decide": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/decisions/:id/dismiss": ["happy-path", "isolation", "unknown-id"],
  "GET /api/decision-rules": ["happy-path", "isolation"],
  "DELETE /api/decision-rules/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/deleted": ["happy-path", "isolation"],
  "POST /api/deleted/restore": ["happy-path", "isolation", "invalid-input"],
  "GET /api/completed": ["happy-path", "isolation", "invalid-input"],
  "POST /api/tasks/:id/reopen": ["happy-path", "isolation", "unknown-id"],
  "POST /api/tasks/:id/pin": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/deliverables/:id/reopen": ["happy-path", "isolation", "unknown-id"],
  "POST /api/deliverables/:id/pin": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/approvals": ["happy-path", "isolation"],
  "POST /api/approvals/:id/decide": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/notifications": ["happy-path", "isolation"],
  "POST /api/notifications/:id/read": ["happy-path", "isolation", "unknown-id"],
  "POST /api/notifications/read": ["happy-path", "isolation"],
  "GET /api/meetings/sessions": ["happy-path", "isolation"],
  "POST /api/meetings/sessions": ["happy-path", "invalid-input", "relation-isolation"],
  "GET /api/meetings/sessions/:id": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/meetings/sessions/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/meetings/sessions/:id/end": ["happy-path", "isolation", "unknown-id"],
  "POST /api/meetings/sessions/:id/recap": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/meetings/sessions/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/layouts/:surface": ["happy-path", "isolation", "invalid-input"],
  "PUT /api/layouts/:surface": ["happy-path", "isolation", "invalid-input", "relation-isolation"],
  "POST /api/layouts/:surface/reset": ["happy-path", "isolation"],
  "POST /api/devices/pair": ["happy-path"],
  "POST /api/devices/register": ["happy-path", "invalid-input"],
  "GET /api/devices": ["happy-path", "isolation"],
  "DELETE /api/devices/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/devices/self/heartbeat": ["happy-path", "invalid-input"],
  "POST /api/devices/self/claim": ["happy-path"],
  "GET /api/devices/self/cloud-runs": ["happy-path", "isolation"],
  "GET /api/devices/self/cloud/github": ["happy-path"],
  "POST /api/devices/self/jobs/:id/copilot": ["happy-path", "isolation", "invalid-input"],
  "POST /api/devices/self/jobs/:id/progress": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/assistant/apply": ["happy-path", "isolation", "invalid-input", "relation-isolation"],
  "GET /api/ensemble/replies": ["happy-path", "isolation", "invalid-input"],
  "POST /api/ensemble/replies/:id/applied": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/watchers": ["happy-path", "isolation"],
  "POST /api/watchers/:id/cancel": ["happy-path", "isolation", "unknown-id"],
  "GET /api/shell": ["happy-path", "isolation"],
  "DELETE /api/preferences/:key": ["happy-path", "isolation"],
  "POST /api/assistant/turn": ["invalid-input", "hosted-verification"],
  "POST /api/ensemble/invoke": ["hosted-verification"],
};

/** Connector store, provider OAuth and workspace connections. Owned by src/routes/connectors.ts. */
export const connectorRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/connectors/catalog": ["happy-path", "isolation"],
  "GET /api/connectors/apps": ["happy-path"],
  "PUT /api/connectors/apps/:provider": ["invalid-input", "hosted-verification"],
  "GET /api/connectors/google/picker": ["happy-path", "invalid-input"],
  "GET /api/connectors/:provider/start": ["happy-path", "invalid-input", "hosted-verification"],
  "GET /api/connectors/:provider/callback": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
  "PUT /api/connectors/:id/products": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/connectors/:provider/token": ["happy-path", "invalid-input", "hosted-verification"],
  "DELETE /api/connectors/:provider": ["happy-path", "isolation", "invalid-input"],
};

/** Remote MCP connections. Owned by src/routes/mcp-connections.ts. */
export const mcpConnectionRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/mcp-connections": ["happy-path", "isolation", "hosted-verification"],
  "POST /api/mcp-connections": ["happy-path", "invalid-input", "hosted-verification"],
  "GET /api/mcp-connections/callback": ["happy-path", "invalid-input"],
  "POST /api/mcp-connections/:id/refresh-tools": ["happy-path", "isolation", "unknown-id"],
  "PATCH /api/mcp-connections/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/mcp-connections/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/mcp-client-metadata.json": ["happy-path"],
};

/** Imports from other apps. Owned by src/routes/imports.ts. */
export const importRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/imports/sources": ["happy-path"],
  "POST /api/imports/preview": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
  "POST /api/imports": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
  "GET /api/imports": ["happy-path", "isolation"],
  "GET /api/imports/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/imports/:id/cancel": ["happy-path", "isolation", "unknown-id"],
  "POST /api/imports/:id/undo": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

/** Items in connected apps. Owned by src/routes/app-items.ts. */
export const appItemRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/app-items/sources": ["happy-path", "isolation", "hosted-verification"],
  "GET /api/app-items/search": ["happy-path", "invalid-input", "hosted-verification"],
  "POST /api/app-items/read": ["happy-path", "invalid-input"],
  "GET /api/app-items/attached": ["happy-path", "isolation", "invalid-input"],
  "POST /api/app-items/attach": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
  "POST /api/app-items/attached/:artifactId/refresh": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/app-items/attached/:artifactId": ["happy-path", "isolation", "unknown-id"],
  "POST /api/app-items/task": ["happy-path", "invalid-input"],
  "POST /api/app-items/people": ["happy-path", "invalid-input", "hosted-verification"],
  "GET /api/app-items/update-target": ["happy-path", "isolation"],
  "POST /api/app-items/update": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
};

/** Files brought in from connected apps. Owned by src/routes/file-imports.ts; checked in src/files/import.integration.test.ts. */
export const fileImportRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/documents/import-sources": ["happy-path", "isolation", "hosted-verification"],
  "POST /api/documents/import": ["happy-path", "isolation", "invalid-input", "hosted-verification"],
};

/** People identities, project links and imported meeting notes. Owned by routes/people-identity.ts, project-links.ts, meeting-notes.ts. */
export const connectedDataRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/people/identity-suggestions": ["happy-path", "isolation"],
  "POST /api/people/identity-suggestions/dismiss": ["happy-path", "isolation", "invalid-input"],
  "POST /api/people/:id/merge": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/project-links": ["happy-path", "isolation"],
  "POST /api/project-links": ["happy-path", "invalid-input", "relation-isolation"],
  "DELETE /api/project-links/:id": ["happy-path", "isolation", "unknown-id"],
  "GET /api/project-links/containers": ["happy-path", "isolation", "invalid-input"],
  "GET /api/meetings/imported": ["happy-path", "isolation"],
  "GET /api/meetings/notes/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/meetings/transcripts/preview": ["happy-path", "invalid-input"],
  "POST /api/meetings/transcripts": ["happy-path", "invalid-input", "relation-isolation"],
  "DELETE /api/meetings/notes/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/meetings/notes/:id/restore": ["happy-path", "isolation", "unknown-id"],
  "POST /api/meetings/notes/:id/tasks": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/meetings/notes/:id/people": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/meetings/sources": ["happy-path", "isolation"],
  "POST /api/meetings/vendors/:vendor/import": ["happy-path", "isolation", "invalid-input"],
  "GET /api/meetings/remote/:provider": ["happy-path", "isolation"],
  "POST /api/meetings/remote/:provider/import": ["happy-path", "invalid-input"],
  "POST /api/meetings/events/:id/transcript": ["happy-path", "isolation", "unknown-id"],
};

/** The person's own AI subscriptions and their relayed assistant turns. Owned by src/subscriptions/routes.ts; checked in src/subscriptions/subscriptions.integration.test.ts. */
export const subscriptionRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/subscriptions": ["happy-path", "isolation"],
  "POST /api/subscriptions/check": ["happy-path"],
  "POST /api/subscriptions/sign-in": ["happy-path", "isolation", "invalid-input"],
  "POST /api/subscriptions/set-up": ["happy-path", "isolation", "invalid-input"],
  "GET /api/subscriptions/usage": ["happy-path", "isolation"],
  "POST /api/subscriptions/usage/refresh": ["happy-path", "isolation", "invalid-input"],
  "GET /api/devices/self/assistant-turns/:id": ["happy-path", "isolation"],
  "GET /api/devices/self/assistant-turns/:id/files/:fileId": ["happy-path", "isolation", "unknown-id"],
  "POST /api/devices/self/assistant-turns/:id/tool": ["happy-path", "isolation"],
  "POST /api/devices/self/assistant-turns/:id/ask": ["happy-path", "isolation"],
  "POST /api/devices/self/assistant-turns/:id/stream": ["happy-path"],
  "POST /api/devices/self/assistant-turns/:id/done": ["happy-path"],
};

/** Relayed requests a computer's runtime answers, and claims before it changes something there. Owned by src/devices/code-routes.ts; checked in src/devices/runtime-instances.integration.test.ts. */
/** `ensemble skills prune` on the computer. Owned by src/remote/routes.ts; checked in src/remote/skills-prune.test.ts. */
export const skillPruneRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /api/remote/skills/prune": ["happy-path", "invalid-input"],
};

export const runtimeClaimRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /api/devices/self/code-requests/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/devices/self/code-requests/:id/claim": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

/** Ensemble spaces. Owned by src/spaces/routes.ts; checked in src/spaces/spaces.integration.test.ts. */
export const spacesRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/spaces": ["happy-path", "isolation"],
  "POST /api/spaces": ["happy-path", "invalid-input"],
  "POST /api/spaces/:id/switch": ["isolation"],
  "PATCH /api/spaces/:id": ["isolation"],
  "DELETE /api/spaces/:id": ["happy-path", "isolation", "invalid-input"],
  "POST /api/spaces/settings/copy": ["happy-path", "isolation"],
  "PUT /api/spaces/settings/sync": ["happy-path"],
};

/** Sharing and presence. Owned by src/sharing/routes.ts; checked in src/sharing/sharing.integration.test.ts. */
export const sharingRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/sharing/people": ["happy-path", "invalid-input"],
  "GET /api/sharing/overview": ["happy-path"],
  "GET /api/sharing/contacts": ["happy-path"],
  "POST /api/sharing/contacts": ["happy-path", "invalid-input"],
  "DELETE /api/sharing/contacts/:id": ["happy-path", "isolation"],
  "GET /api/sharing/with-me": ["happy-path"],
  "GET /api/sharing/spaces/:id/members": ["happy-path", "isolation"],
  "POST /api/sharing/spaces/:id/members": ["happy-path", "isolation", "invalid-input"],
  "PATCH /api/sharing/spaces/:id/members/:personId": ["happy-path"],
  "DELETE /api/sharing/spaces/:id/members/:personId": ["happy-path", "isolation"],
  "POST /api/sharing/spaces/:id/transfer": ["happy-path", "isolation", "invalid-input"],
  "GET /api/sharing/items": ["happy-path", "isolation"],
  "POST /api/sharing/items": ["happy-path", "invalid-input"],
  "PATCH /api/sharing/items/:id": ["happy-path", "isolation"],
  "DELETE /api/sharing/items/:id": ["happy-path"],
  "GET /api/sharing/open/:id": ["happy-path", "isolation"],
  "GET /api/presence": ["happy-path", "isolation"],
  "POST /api/presence": ["happy-path"],
};

/** Public links. Owned by src/sharing/routes.ts; checked in src/sharing/links.integration.test.ts. */
export const linksRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/links": ["happy-path"],
  "GET /api/links/item": ["happy-path"],
  "POST /api/links": ["happy-path", "invalid-input"],
  "DELETE /api/links/:id": ["happy-path", "isolation"],
  "POST /api/links/:id/rotate": ["happy-path"],
  "GET /api/links/open": ["happy-path", "isolation"],
};

/** Files (routes/files.ts) beyond the upload, list, text, original, tags and delete rows in resourceRouteCoverage. */
export const fileRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/documents/:id": ["happy-path", "isolation", "unknown-id"],
  "PUT /api/documents/:id/content": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/documents/:id/cells": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/documents/:id/google-drive": ["happy-path", "isolation", "unknown-id"],
  "POST /api/documents/:id/page": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/documents/:id/style": ["happy-path", "isolation", "unknown-id"],
};

/** Items from connected apps (routes/context.ts). Checked in src/routes/artifacts.integration.test.ts. */
export const artifactRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/artifacts": ["happy-path", "isolation", "invalid-input"],
  "GET /api/artifacts/:id": ["happy-path", "isolation", "unknown-id"],
  "DELETE /api/artifacts/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

/** The Today calendar's sync and calendar links. Owned by src/routes/calendar.ts; checked in src/calendar/calendar.integration.test.ts. */
export const calendarRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /api/calendar/sync": ["happy-path", "isolation", "hosted-verification"],
  "GET /api/calendar/feeds": ["happy-path", "isolation"],
  "POST /api/calendar/feeds": ["happy-path", "invalid-input", "hosted-verification"],
  "PATCH /api/calendar/feeds/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/calendar/feeds/:id": ["happy-path", "isolation", "unknown-id"],
};

export const workspaceSearchRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/context/search": ["happy-path", "isolation", "invalid-input"],
};

export const testingReportRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "PATCH /api/devices/:id": ["happy-path", "isolation", "invalid-input"],
  "GET /api/brief/today": ["happy-path", "isolation"],
  "GET /api/routines": ["happy-path", "isolation"],
  "PATCH /api/routines/:id": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/routines/:id": ["happy-path", "isolation", "unknown-id"],
};

export const pageVersionRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/page-versions": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/page-versions/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/page-versions/:id/restore": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/pages/:id/duplicate": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "POST /api/pages/:id/template": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "GET /api/page-templates": ["happy-path", "isolation"],
  "POST /api/page-templates/:id/create": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "DELETE /api/page-templates/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

/** A node's memories, its owner's routes (node/memory.integration.test.ts). */
export const nodeMemoryRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/node/nodes/:id/memory": ["happy-path", "isolation"],
  "POST /api/node/nodes/:id/memory": ["happy-path", "isolation", "invalid-input"],
  "PATCH /api/node/nodes/:id/memory/:memoryId": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "DELETE /api/node/nodes/:id/memory/:memoryId": ["happy-path", "isolation"],
};

/** Agent roles (routes/roles.integration.test.ts). */
export const roleRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/roles": ["happy-path", "isolation"],
  "POST /api/roles": ["happy-path", "invalid-input", "relation-isolation"],
  "PATCH /api/roles/:id": ["happy-path", "isolation", "unknown-id", "invalid-input", "relation-isolation"],
  "DELETE /api/roles/:id": ["happy-path", "isolation", "unknown-id"],
  "POST /api/roles/reorder": ["happy-path", "isolation", "unknown-id", "invalid-input"],
};

/** A thread's team (roles/team.integration.test.ts). */
export const teamRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "POST /api/devices/self/jobs/:id/team": ["happy-path", "invalid-input", "isolation"],
  "POST /api/agent/threads/:id/team/stop": ["happy-path", "isolation", "unknown-id"],
};

/** Ink on each kind of target (routes/drawings.ts): `routes/drawings.integration.test.ts` exercises every kind. */
export const drawingRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = Object.fromEntries(
  ["page", "task", "project", "meeting", "diagram", "file", "whiteboard"].flatMap((kind) => {
    const base = `/api/drawings/${kind}/:id`;
    return [
      [`GET ${base}`, ["happy-path", "isolation"]],
      [`POST ${base}`, ["happy-path", "isolation", "unknown-id"]],
      // The background: routes/drawing-background.integration.test.ts.
      [`PATCH ${base}`, ["happy-path", "isolation", "invalid-input"]],
      [`GET ${base}/pages/:pageId`, ["happy-path", "isolation", "unknown-id"]],
      [`GET ${base}/pages/:pageId/elements`, ["happy-path", "isolation"]],
      [`POST ${base}/pages/:pageId/elements`, ["happy-path", "isolation"]],
    ] as const;
  }),
);

/** The drawing style profile (routes/drawing-style.ts): `routes/drawing-style.integration.test.ts`. */
export const drawingStyleRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/drawings/style": ["happy-path", "isolation"],
  "PUT /api/drawings/style": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/drawings/style": ["happy-path", "isolation"],
};

/** Whiteboards (routes/whiteboards.ts): `routes/whiteboards.integration.test.ts`. */
export const whiteboardRouteCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  "GET /api/whiteboards": ["happy-path", "isolation"],
  "POST /api/whiteboards": ["happy-path", "isolation"],
  "GET /api/whiteboards/:id": ["happy-path", "isolation", "invalid-input"],
  "PATCH /api/whiteboards/:id": ["happy-path", "isolation", "unknown-id", "invalid-input"],
  "PUT /api/whiteboards/:id/thumbnail": ["happy-path", "isolation", "invalid-input"],
  "GET /api/whiteboards/:id/thumbnail": ["happy-path", "isolation"],
  "PUT /api/whiteboards/:id/files/:fileId": ["happy-path", "isolation", "invalid-input"],
  "GET /api/whiteboards/:id/files/:fileId": ["happy-path", "isolation", "unknown-id"],
  // Live collaboration: `routes/whiteboard-live.integration.test.ts`.
  "POST /api/whiteboards/:id/watch": ["happy-path", "isolation", "unknown-id"],
  "POST /api/whiteboards/:id/pointer": ["happy-path", "isolation", "invalid-input"],
  "POST /api/whiteboards/:id/live": ["happy-path", "isolation", "invalid-input"],
};

export const routeCoverage: Readonly<Record<string, readonly RouteCheck[]>> = {
  ...drawingRouteCoverage,
  ...drawingStyleRouteCoverage,
  ...whiteboardRouteCoverage,
  "POST /api/email/inbound": ["happy-path", "invalid-input"],
  "GET /api/docs/session": ["happy-path", "isolation"],
  "GET /api/docs/chats": ["happy-path", "isolation", "invalid-input"],
  "GET /api/docs/history": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/docs/history": ["happy-path", "isolation"],
  "POST /api/docs/logout": ["happy-path", "isolation"],
  "POST /api/docs/ask": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/node/sessions/:id": ["happy-path", "isolation", "invalid-input"],
  // The Hub's Agents tab and the sessions nodes manage (node/agents-tab.integration.test.ts).
  "GET /api/node/agents-tab": ["happy-path", "isolation"],
  "POST /api/node/sessions/:id/continue": ["happy-path", "isolation", "invalid-input"],
  "POST /api/node/agent-threads/:id/hand-over": ["happy-path", "isolation", "invalid-input"],
  "GET /api/node/turns/:turnId/trace": ["happy-path", "isolation", "unknown-id"],
  // The Hub's Nodes shelf item (node/shelf.integration.test.ts).
  "GET /api/node/shelf": ["happy-path", "isolation"],
  // The Hub's Ask a node picker, Search and jump and chat links (node/shelf.integration.test.ts).
  "GET /api/node/chats": ["happy-path", "isolation"],
  "GET /api/boards": ["happy-path", "isolation"],
  "POST /api/boards": ["happy-path", "invalid-input"],
  "GET /api/boards/:id": ["happy-path", "isolation"],
  "PATCH /api/boards/:id": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/boards/:id": ["happy-path", "isolation"],
  "POST /api/boards/:id/pages": ["happy-path", "isolation", "invalid-input", "relation-isolation"],
  "PUT /api/pages/:kind/:id/board": ["happy-path", "isolation", "relation-isolation"],
  "GET /api/labels": ["happy-path", "isolation", "invalid-input"],
  "POST /api/labels": ["happy-path", "isolation", "invalid-input"],
  "PATCH /api/labels/:id": ["happy-path", "isolation", "invalid-input"],
  "DELETE /api/labels/:id": ["happy-path", "isolation"],
  ...pageVersionRouteCoverage,
  ...nodeMemoryRouteCoverage,
  ...teamRouteCoverage,
  ...testingReportRouteCoverage,
  ...workspaceSearchRouteCoverage,
  ...resourceRouteCoverage,
  ...activePlacesRouteCoverage,
  ...roundNextRouteCoverage,
  ...authRouteCoverage,
  ...cliAuthRouteCoverage,
  ...mcpRouteCoverage,
  ...mcpOAuthRouteCoverage,
  ...connectorRouteCoverage,
  ...mcpConnectionRouteCoverage,
  ...importRouteCoverage,
  ...appItemRouteCoverage,
  ...fileImportRouteCoverage,
  ...connectedDataRouteCoverage,
  ...spacesRouteCoverage,
  ...subscriptionRouteCoverage,
  ...runtimeClaimRouteCoverage,
  ...skillPruneRouteCoverage,
  ...includedRouteCoverage,
  ...roleRouteCoverage,
  ...sharingRouteCoverage,
  ...linksRouteCoverage,
  ...fileRouteCoverage,
  ...artifactRouteCoverage,
  ...calendarRouteCoverage,
};
