import { LoopDemo } from "@/components/home/loop-demo";
import { ProductTour } from "@/components/home/product-tour";
import { RoleSwitcher } from "@/components/home/role-switcher";
import { JsonLd } from "@/components/json-ld";
import { Mark, Wordmark } from "@/components/mark";
import { GitHubLink, SiteFooter } from "@/components/site-chrome";
import { pageMetadata } from "@/lib/metadata";
import { faqPage, softwareApplication, webPage, type Faq } from "@/lib/schema";
import { site } from "@/lib/site";
import "./home.css";

export const metadata = pageMetadata({ path: "/", title: site.title, description: site.description });

// Everything on this page says only what Ensemble does today (docs/00_PROJECT_OVERVIEW.md).

const AGENT_NAMES = ["Claude Code", "Codex", "Cursor", "GitHub Copilot", "Gemini CLI"];

const SURFACES = [
  {
    name: "Web app",
    where: "app.ensemblework.com",
    body: "Pages, meetings, diagrams, boards and the assistant, in any browser, phones included.",
  },
  {
    name: "Desktop",
    where: "macOS, Windows, Linux",
    body: "Your account in a window that also runs your agents, or fully local with no Ensemble servers.",
  },
  {
    name: "CLI",
    where: "npm install -g ensemblework",
    body: "Your tasks and what needs you in the terminal, and a chat with Claude Code, Codex or Cursor in that folder.",
  },
  {
    name: "Editors and AI apps",
    where: "MCP",
    body: "Claude, ChatGPT, Cursor and VS Code read your briefs, search your work and update tasks when you allow it.",
  },
];

// Logos are copied from apps/hub-web/components/connectors/brands, where manifest.json records each source.
const APPS: { file: string; name: string }[] = [
  { file: "gmail.svg", name: "Gmail" },
  { file: "googlecalendar.svg", name: "Google Calendar" },
  { file: "googledrive.svg", name: "Google Drive" },
  { file: "googlemeet.svg", name: "Google Meet" },
  { file: "outlook.svg", name: "Outlook" },
  { file: "teams.svg", name: "Microsoft Teams" },
  { file: "slack.svg", name: "Slack" },
  { file: "zoom.svg", name: "Zoom" },
  { file: "github.svg", name: "GitHub" },
  { file: "linear.svg", name: "Linear" },
  { file: "jira.svg", name: "Jira" },
  { file: "confluence.svg", name: "Confluence" },
  { file: "notion.svg", name: "Notion" },
  { file: "figma.svg", name: "Figma" },
  { file: "miro.svg", name: "Miro" },
  { file: "granola.webp", name: "Granola" },
  { file: "otter.webp", name: "Otter.ai" },
  { file: "fireflies.webp", name: "Fireflies.ai" },
  { file: "loom.svg", name: "Loom" },
  { file: "trello.svg", name: "Trello" },
  { file: "asana.svg", name: "Asana" },
  { file: "clickup.svg", name: "ClickUp" },
  { file: "monday.svg", name: "monday.com" },
  { file: "todoist.svg", name: "Todoist" },
  { file: "airtable.svg", name: "Airtable" },
  { file: "dropbox.svg", name: "Dropbox" },
  { file: "hubspot.svg", name: "HubSpot" },
  { file: "salesforce.svg", name: "Salesforce" },
  { file: "stripe.svg", name: "Stripe" },
  { file: "sentry.svg", name: "Sentry" },
  { file: "vercel.svg", name: "Vercel" },
  { file: "canva.svg", name: "Canva" },
];

const TRUST = [
  {
    title: "Apply and Undo",
    body: "Changes in Ensemble come with Undo. Anything that leaves for another app, an agent assignment or a settings change waits for you to press Apply.",
  },
  {
    title: "Evidence for every run",
    body: "Each run keeps the files it changed, the checks Ensemble ran again, a trace of every step and the context it was given.",
  },
  {
    title: "Your computer, your sign-in",
    body: "Agents run on your paired computer with their own sign-in. Ensemble never sees it, and secrets are sealed so a model never reads them.",
  },
  {
    title: "Questions come to you",
    body: "Permission prompts from Claude Code, Codex, Copilot and Cursor arrive in Needs you, with their own options and room for your answer.",
  },
  {
    title: "Fully local, if you like",
    body: "The desktop app can run with a local database and your own keys, with nothing on Ensemble's servers.",
  },
  {
    title: "Read every line",
    body: "Settings shows every prompt Ensemble sends. The code is on GitHub under FSL-1.1-MIT, and each release becomes MIT after two years.",
  },
];

const LEDGER = [
  { hash: "9f2c", who: "Claude Code", what: "opened PR #218 in fieldnote/web", by: "Approved by Mira" },
  { hash: "41ab", who: "Assistant", what: "moved 3 tasks to Done", by: "Undo available" },
  { hash: "c07e", who: "Scout", what: "saved a research page to Pricing", by: "Node, on Mira's account" },
  { hash: "e5d1", who: "Cursor", what: "asked to run pnpm add stripe@17", by: "Allowed once" },
];

const FAQ: Faq[] = [
  {
    q: "What is Ensemble?",
    a: "Ensemble is a workspace for notes, meetings, diagrams, files and tasks that your AI agents can read. It turns that context into briefs, hands work to the coding agents you already use, such as Claude Code, Codex and Cursor, and records what they did so you can check it, accept it or undo it.",
  },
  {
    q: "Is Ensemble Work the same as Ensemble?",
    a: "Yes. Ensemble lives at ensemblework.com, the web app is at app.ensemblework.com, Ensemble Node is at node.ensemblework.com, and the command-line tool is the ensemblework package on npm. People call it Ensemble or Ensemble Work.",
  },
  {
    q: "Which agents and models work with it?",
    a: "Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, Grok Build, OpenCode, Antigravity, Mistral Vibe, Qwen Code and Kimi Code run on your computer with your own sign-in, and Ensemble's own agent runs with a model key. Claude, ChatGPT, Cursor and VS Code can also read your work over MCP.",
  },
  {
    q: "What is Ensemble Node?",
    a: "Ensemble Node gives you AI teammates that persist: each node has a role, its own memory and your permissions. Chat with one, put up to 24 in a crew, or open a room where other people bring their own nodes. It is at node.ensemblework.com and in the Nodes tab inside Ensemble.",
  },
  {
    q: "Can I write by hand?",
    a: "Yes, in preview. Write and draw in pages, meeting notes and diagrams with a stylus, mark up PDFs and slides, and draw together on a whiteboard. If you turn it on, the AI can read your handwriting and write in your hand when you ask.",
  },
  {
    q: "Is Ensemble free?",
    a: "Creating an account is free and includes monthly AI credits on small models. For more, bring your own model key or your existing Claude, ChatGPT, Cursor or Copilot subscription. Your provider bills you directly, and Ensemble adds no markup.",
  },
  {
    q: "Where does my data live?",
    a: "On the web, in your own account. On the desktop you can choose fully local mode, which keeps everything on your computer with no Ensemble servers. Connected apps are read when you ask, and writes back to them wait for your Apply.",
  },
];

export default function Home() {
  return (
    <>
      <div className="grain" aria-hidden="true" />
      <header className="nav home-nav">
        <a href="#top" className="nav-brand" aria-label="Ensemble home">
          <Wordmark />
        </a>
        <nav className="nav-links" aria-label="Sections">
          <a href="#how" className="nav-extra">
            How it works
          </a>
          <a href="#tour">Product</a>
          <a href="#node">Node</a>
          <a href="#for">Who it's for</a>
          <a href="/download">Download</a>
          <a href="https://docs.ensemblework.com" className="nav-extra">
            Docs
          </a>
          <GitHubLink />
        </nav>
        <a className="btn btn-small" href={site.appUrl}>
          Open the app
        </a>
      </header>

      <main id="top">
        <section className="h-hero">
          <div className="h-hero-light" aria-hidden="true" />
          <div className="h-hero-copy">
            <p className="h-new">
              <span className="h-new-dot" aria-hidden="true" />
              New: handwriting in pages, and AI teammates in Ensemble Node
            </p>
            <h1 className="h-title">
              <span className="h-title-1">
                Write it down once.
                <svg className="h-underline" viewBox="0 0 400 20" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M4 13C70 7 160 5 250 7c50 1 100 3 144 0" />
                </svg>
              </span>
              <span className="h-title-2">Every agent you run will know it.</span>
            </h1>
            <p className="h-lede">
              Ensemble is one workspace for your notes, meetings, diagrams and tasks. The agents you already pay for read that
              context, do the work on your own computer, and bring back proof you can check.
            </p>
            <div className="h-ctas">
              <a className="btn" href={site.signupUrl}>
                Start free
              </a>
              <a className="btn btn-ghost" href="/download">
                Download the app
              </a>
            </div>
            <p className="h-agents">
              Works with {AGENT_NAMES.join(", ")} <a href="#tour">and six more</a>
            </p>
          </div>
        </section>

        <section id="how" className="h-section h-how" aria-labelledby="how-title">
          <div className="h-head">
            <h2 id="how-title">From a sentence in a meeting to a reviewed change.</h2>
            <p>
              Chat makes you retype the background every time. In Ensemble the background is already there, linked, and your
              agent starts from it.
            </p>
          </div>
          <LoopDemo />
        </section>

        <section id="tour" className="h-section" aria-labelledby="tour-title">
          <div className="h-head">
            <h2 id="tour-title">Everything you work on, in one place.</h2>
            <p>
              Pages, meetings, diagrams, boards, files and agents share one graph of people and projects. Open any of them and
              the rest are a link away.
            </p>
          </div>
          <ProductTour />
        </section>

        <section className="h-section h-surfaces" aria-labelledby="surfaces-title">
          <div className="h-head h-head-row">
            <h2 id="surfaces-title">The same context wherever you work.</h2>
            <p>One account and one set of permissions, read by every app below.</p>
          </div>
          <div className="surfaces">
            {SURFACES.map((s) => (
              <div key={s.name} className="surface">
                <h3>{s.name}</h3>
                <code className="surface-where">{s.where}</code>
                <p>{s.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="node" className="h-section h-node" aria-labelledby="node-title">
          <div className="node-copy">
            <p className="h-kicker">Ensemble Node</p>
            <h2 id="node-title">AI teammates that remember, and keep working.</h2>
            <p>
              A node is a teammate with a role, its own memory and your permissions. Chat with one, gather up to 24 in a crew,
              or open a room where colleagues bring their own nodes. Coding work runs in your own agent&apos;s sessions on your
              computer.
            </p>
            <ul className="node-roles" aria-label="Node templates">
              {["Manager", "Software developer", "Tester", "Researcher", "Research writer", "Designer", "DevOps", "Data analyst"].map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <div className="h-ctas">
              <a className="btn" href="https://node.ensemblework.com">
                Open Ensemble Node
              </a>
            </div>
          </div>
          <div className="room" role="img" aria-label="A room where Mira, Dev and their nodes plan a launch together">
            <div className="room-head">
              <span className="room-name">Launch room</span>
              <span className="room-who">Mira, Dev and 3 nodes</span>
            </div>
            <ol className="room-msgs">
              <li className="msg msg-person">
                <span className="msg-who">Mira</span>
                <p>
                  <span className="mention">@Scout</span> find three competitors that added yearly plans this year
                </p>
              </li>
              <li className="msg msg-node">
                <span className="msg-who">
                  Scout <span className="msg-role">Researcher, Mira&apos;s</span>
                </span>
                <p>Found three, each with a source. Saved them to the Pricing project.</p>
                <span className="msg-card">Page: Yearly plans, three competitors</span>
              </li>
              <li className="msg msg-person">
                <span className="msg-who">Dev</span>
                <p>
                  <span className="mention">@Patch</span> is the checkout PR green?
                </p>
              </li>
              <li className="msg msg-node">
                <span className="msg-who">
                  Patch <span className="msg-role">Software developer, Dev&apos;s</span>
                </span>
                <p>All 42 checks pass. Waiting on Mira&apos;s review.</p>
              </li>
            </ol>
            <div className="room-input">Message the room, or @ a node</div>
          </div>
        </section>

        <section className="h-section h-apps" aria-labelledby="apps-title">
          <div className="h-head">
            <h2 id="apps-title">Your apps, read when you ask.</h2>
            <p>
              Connect more than 70 apps, from mail and calendars to code, trackers and meeting recorders, plus any MCP server.
              Ensemble reads them when you ask, and anything it would write back waits for your Apply.
            </p>
          </div>
          <ul className="app-wall">
            {APPS.map((a) => (
              <li key={a.file} className="app-tile" title={a.name}>
                <img src={`/apps/${a.file}`} alt={a.name} width={28} height={28} loading="lazy" decoding="async" />
                <span>{a.name}</span>
              </li>
            ))}
          </ul>
        </section>

        <section id="for" className="h-section" aria-labelledby="for-title">
          <div className="h-head">
            <h2 id="for-title">Set up for the work you do.</h2>
            <p>Pick your role when you sign up and start with a desk and templates made for it.</p>
          </div>
          <RoleSwitcher />
        </section>

        <section id="trust" className="h-section h-trust" aria-labelledby="trust-title">
          <div className="trust-copy">
            <h2 id="trust-title">Nothing leaves without your yes.</h2>
            <p>Agents get real access to real work. So every action is recorded, every risky step asks first, and you can undo.</p>
            <ol className="ledger" aria-label="An example of the audit ledger">
              {LEDGER.map((l, i) => (
                <li key={l.hash}>
                  <span className="ledger-hash">{l.hash}</span>
                  <span className="ledger-what">
                    <strong>{l.who}</strong> {l.what}
                  </span>
                  <span className="ledger-by">{l.by}</span>
                  {i < LEDGER.length - 1 && <span className="ledger-link" aria-hidden="true" />}
                </li>
              ))}
            </ol>
          </div>
          <dl className="trust-list">
            {TRUST.map((t) => (
              <div key={t.title}>
                <dt>{t.title}</dt>
                <dd>{t.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="faq" className="h-section h-faq" aria-labelledby="faq-title">
          <h2 id="faq-title">Questions</h2>
          <div className="faq-list">
            {FAQ.map((f, i) => (
              <details key={f.q} open={i === 0}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="h-final" aria-labelledby="final-title">
          <Mark size={48} />
          <h2 id="final-title">Give your agents the whole picture.</h2>
          <p>Start with your notes. Bring your agents when you are ready.</p>
          <div className="h-ctas h-ctas-center">
            <a className="btn" href={site.signupUrl}>
              Start free
            </a>
            <GitHubLink className="btn btn-ghost" />
          </div>
        </section>
      </main>

      <SiteFooter />
      <JsonLd data={[webPage("/", site.title, site.description), softwareApplication, faqPage(FAQ, "/")]} />
    </>
  );
}
