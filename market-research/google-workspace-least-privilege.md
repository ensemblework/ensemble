# Google Workspace: least-privilege rollout and maintainer setup

Written 31 December 2026 for [#302](https://github.com/ensemblework/ensemble/issues/302). Covers `main` at `4606ab7`. Google and vendor pages were read on 30 and 31 December 2026; each claim below says where it comes from. Nothing here changes scopes, edits a Google Cloud console, contacts Google or buys a plan. It is the research and handoff the issue asks for, so the owner can pick a route before any implementation follow-up is opened.

## The short answer

- **Drive:** stay on `drive.file` with Google Picker (what Ensemble does today). It is non-sensitive, needs no security assessment, and covers Docs, Sheets and Slides for files the person picks or Ensemble creates. Keep **Search all of Drive** (`drive.readonly`, restricted) off on public servers; no essential feature needs it.
- **Gmail:** every Gmail scope that can read mail is restricted, and Ensemble stores mail text on its server, so a public rollout needs restricted-scope verification **and** a CASA security assessment every 12 months. Recommended now: turn Gmail **off by default** on the public server and offer a no-scope import (forward, upload or paste a message) while the owner decides whether mailbox reading is worth verification. A broker does not remove the Limited Use rules.
- **Calendar:** today's scopes match what the code does (read and create events, list calendars, free/busy). The one narrowing worth a follow-up is splitting reading from writing so a person who only wants their agenda grants `calendar.events.readonly`.
- **Brokers:** none is needed for Drive. For Gmail, Nango is the only one whose docs claim a production-ready managed Gmail app that skips your own CASA; that claim is unverified for this use case, and the consent screen would show Nango, not Ensemble.

## What the code does today

| Product (Settings → Connections) | Default | Scopes requested | Used by |
|---|---|---|---|
| Base | always | `openid email profile` | sign-in identity |
| Gmail | **on** | `gmail.readonly` | `connectors/google.ts` `syncGmail` (stores message text as artifacts), assistant mail tools, People sync, attachments in `items/sources/google.ts` |
| Google Calendar | on | `calendar.events`, `calendar.calendarlist.readonly`, plus `calendar.freebusy` on new consent | calendar sync, `calendar-management.ts` list/free-busy/create/update |
| Drive, Docs, Sheets and Slides | on | `drive.file` | Picker, Drive items, Docs/Sheets/Slides create and edit |
| Search all of Drive | off | `drive.readonly` | full-text Drive search in `assistant/tools/google/docs.ts` |
| Google Meet transcripts | off | `meetings.space.readonly` | `connectors/meetings/google-meet.ts`, on demand |

Confirmed in code:

- Connect asks only for the base scopes plus the products that are on (`connectors/products.ts` `scopesFor`). Turning a product on later sends the person back to Google for just that access.
- `GET /api/connectors/google/picker` mints a short-lived token narrowed to `drive.file` from the refresh token and refuses one that comes back broader (`connectors/oauth.ts` `googleScopedToken`). The browser never sees the Gmail or Calendar grant.
- The Picker allows multi-select and has a Shared Drives view (`hub-web/components/files/google-picker.ts`). Drive reads pass `supportsAllDrives=true`.
- Tokens are encrypted at rest (`connectors/accounts.ts`). Disconnect calls Google's revoke endpoint.

Gaps found:

1. **Gmail is on by default.** A default connection asks for a restricted scope, so a "Drive only" test needs Gmail, Calendar and Meet switched off before connecting.
2. **Fewer products does not mean fewer scopes at Google.** Connect sends `include_granted_scopes=true`, so a reconnect with Gmail switched off still returns the earlier Gmail grant. The only way to drop it is Disconnect (which revokes the whole grant) and connect again, or removing Ensemble in the person's Google Account under third-party access.
3. **No link preselection.** The Picker does not call `DocsView.setFileIds`, so a pasted Drive link cannot open the Picker on that file; the person searches for it instead.
4. **Calendar read and write share one product.** Someone who only wants their agenda still grants `calendar.events` (read and write).

## Decision table (31 December 2026)

| Area | Recommendation | Confirmed | Still needs Google or vendor confirmation | Fallback |
|---|---|---|---|---|
| Drive files, Docs, Sheets, Slides | `drive.file` + Picker, on by default (no change) | Google lists `drive.file` as non-sensitive and recommends it with Picker; Google says projects asking only for non-sensitive or sensitive scopes need no security assessment. Code already does this. | Whether the consent screen's name and logo need brand verification on the production project | Upload or paste a file |
| Search all of Drive | Keep off. Do not offer on the public server unless a feature that cannot work with picked files is written up for Google | `drive.readonly` is restricted | — | Pick the files with Picker |
| Gmail | Off by default on the public server; manual import of chosen messages; decide later whether to verify `gmail.readonly` | All Gmail read scopes (`gmail.readonly`, `gmail.metadata`, `gmail.modify`, full mail) are restricted. Storing or sending restricted data through servers needs a CASA assessment, renewed at least every 12 months. Ensemble stores message text. | Whether the current production project already has `gmail.readonly` approved (check the console's Data Access page before touching it). Any broker's claim that its approval covers Ensemble's use | Forward, upload (`.eml`) or paste a message; self-hosted servers keep Gmail with their own OAuth client |
| Calendar | Keep current scopes now. Follow-up: split into read (`calendar.events.readonly`, `calendar.calendarlist.readonly`, `calendar.freebusy`) and an opt-in "create events" product (`calendar.events`) | `freebusy.query` accepts `calendar.freebusy`, `calendar.events.freebusy`, `calendar.readonly` or `calendar` (so `calendar.events` alone is not enough, which is why `calendar.freebusy` is added) | Sensitivity class of each Calendar scope: Google's Calendar scopes page does not label them. Read it from the console's Data Access page | Read-only calendar product |
| Meet transcripts | Keep off by default | — | Sensitivity class of `meetings.space.readonly` | Paste or upload a transcript |

Minimum Calendar scopes by operation (from Google's Calendar API reference):

| Operation | Minimum scope |
|---|---|
| Read events (sync, agenda) | `calendar.events.readonly` |
| List calendars | `calendar.calendarlist.readonly` |
| Free/busy | `calendar.freebusy` or `calendar.events.freebusy` |
| Create or change events, send invites | `calendar.events` (or `calendar.events.owned` if only calendars the person owns) |

## Gmail options compared

| Route | Who owns the OAuth client | Consent shows | Verification and CASA | Notes |
|---|---|---|---|---|
| Native (today) | Ensemble | Ensemble | Ensemble does restricted verification and CASA every 12 months | Full control of tokens, sync, revoke and portability |
| Manual import, no Gmail scope | — | nothing | none | Covers "read this email" and attachments; loses mailbox search and background sync |
| Nango-managed Gmail app | Nango | Nango | Nango's Gmail page says its managed app works in development and production and that own-app verification and CASA are "not needed with the Nango-managed app". It does not list the approved scopes. **Unverified for this use case.** | Tokens and requests pass through Nango; Limited Use still binds Ensemble |
| Composio Managed Auth | Composio | Composio | Composio's docs say managed apps suit "internal tools, prototypes, and development" and that production users should see your own app name; nothing on Google verification | Custom scopes need your own app approved by Google |
| Pipedream Connect | Pipedream by default, or your own | Pipedream or Ensemble | Pipedream says use of its official clients in production "depends on the use case" | Proxy and tool APIs differ from raw tokens; bringing your own client brings back Google approval |

Bring-your-own OAuth with any broker simplifies token plumbing but leaves Google's approval with Ensemble. None of the vendors' prices or time to pilot were checked; the owner would need a vendor account to see them.

## Data flow

```text
Google APIs ──token (encrypted at rest)──▶ hub-api ──▶ Postgres: mail text as artifacts, Drive items on demand
                                               │
                                               ├──▶ agent-runtime ──▶ the model provider (when the person asks the assistant)
                                               └──▶ Context Bridge / hosted MCP ──▶ the person's editor or agent
With a broker: Google ──▶ broker (holds token, proxies calls) ──▶ hub-api, then as above
```

What Google's Workspace developer policy asks of this flow (page dated 3 September 2026):

- Use data only for features that are "visible and prominent" to the person, and say so in the privacy policy.
- No transfer to third parties except for a user-facing feature the person asked for, security or law. Sending a message to the model provider to answer the person's own request is a user-facing feature; using it to train a general model is banned.
- No human reading without explicit consent, security or legal reasons.
- For MCP, tool or agent actions, the policy asks developers to have the person confirm the tool call and to guard against prompt injection. Ensemble's assistant already waits for an explicit request before reading connected apps (`docs/31` scope rule) and writes wait for Apply.
- Open questions for the owner: retention and deletion of synced mail after Disconnect, which logs can hold message text, and the model provider's own retention and training terms. These decide what the privacy policy and a CASA assessment must say.

## Test project checklist (owner, non-secret)

Evidence available now is everything above. These steps need the owner:

1. Create a separate Google Cloud project for testing, not the production one.
2. Enable only Google Drive API and Google Picker API for the Drive-only test. Add Gmail, Calendar or Meet APIs only when testing those.
3. OAuth consent screen: audience External in Testing mode, add your own test accounts as test users.
4. Create an OAuth client (Web application). Add the redirect URI Ensemble uses: `<API origin>/api/connectors/google/callback` for the test server.
5. Create an API key restricted to the Picker API and to the test Hub's origin as an HTTP referrer.
6. In the test runtime set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_PICKER_API_KEY` and `GOOGLE_PROJECT_NUMBER` (the project number, not its id).
7. In Ensemble, Settings → Connections → Google Workspace: switch off Gmail, Google Calendar, Search all of Drive and Meet, then Connect.
8. Confirm the actual grant: Google's consent screen should list only Drive files you pick, plus name and email. Afterwards check Google Account → Security → third-party access shows the same.

About 30 to 45 minutes for steps 1 to 8. A broker trial would add a vendor account and plan the owner would provision; not estimated here.

## Test checklist

- [ ] Consent asks only for the products switched on.
- [ ] A file picked in the Picker opens, imports and can be edited (Docs, Sheets, Slides).
- [ ] Multi-select picks several files at once.
- [ ] A file on a Shared Drive picked in the Picker opens.
- [ ] A file **not** picked returns the "only sees files it created or that you picked" message, not an error.
- [ ] A file Ensemble creates is reachable later without picking.
- [ ] Revoke Ensemble in the Google Account, then use Drive: Ensemble asks to reconnect.
- [ ] Wait for the access token to expire: refresh works.
- [ ] Turn a product on after connecting: Google asks only for the new access.
- [ ] Turn a product off and reconnect: note that Google still returns the old scope (gap 2); Disconnect then Connect drops it.

## Migration and rollback

- Choosing fewer products does not revoke what people already granted (gap 2). A real downgrade needs Disconnect and Connect, or a change that stops sending `include_granted_scopes`, which needs its own test.
- Do not remove scopes the production project already has approved without coordinating: existing connections and the verification record depend on them. Check the console's Data Access and Verification Center pages first and list which scopes are approved, pending or unapproved.
- Rollback for a default change (for example Gmail off by default) is the catalog default in `packages/shared-types/src/connectors.ts`; saved per-person toggles are not touched.
- Once the owner validates a route, the Verification Center reply should use the wording of Google's own notice. The notice was not available for this write-up, so that reply is left for the owner.

## Proposed follow-ups (after the owner chooses)

1. Gmail off by default on the public server, plus a manual "import this email" path.
2. Split Calendar into read and create-events products.
3. Preselect a pasted Drive link in the Picker with `DocsView.setFileIds`.
4. Make switching a product off actually drop its scope (stop `include_granted_scopes` for downgrades, or revoke and reconnect).

## Sources

- Google, Choose Google Drive API scopes (updated 3 September 2026): https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Google, Choose Gmail API scopes (updated 10 September 2026): https://developers.google.com/workspace/gmail/api/auth/scopes
- Google, Choose Google Calendar API scopes (updated 3 September 2026): https://developers.google.com/workspace/calendar/api/auth
- Google, Freebusy: query: https://developers.google.com/calendar/api/v3/reference/freebusy/query
- Google, minimum scope guidance: https://support.google.com/cloud/answer/13807380?hl=en
- Google, Restricted scope verification (updated 18 November 2026): https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Google, Workspace user data and developer policy (updated 3 September 2026): https://developers.google.com/workspace/workspace-api-user-data-developer-policy
- Nango, Gmail: https://nango.dev/docs/api-integrations/google-mail
- Composio, Controlling scopes: https://docs.composio.dev/docs/authentication/controlling-scopes
- Composio, Managed vs custom auth: https://docs.composio.dev/docs/authentication/custom-app-vs-managed-app
- Pipedream, OAuth clients: https://pipedream.com/docs/connect/managed-auth/oauth-clients
