"use client";

/** The Nodes tab's own states while Ensemble Node's site is not on screen: loading, and not loading. Styles in `nodes.css`. */
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Component, type CSSProperties, type ReactNode } from "react";
import { NodeFace } from "@/components/task/node-face";
import { Skeleton } from "@/components/ui";
import { inAccountApp, openNodeInBrowser } from "@/lib/native-app";

/** Node's own layout, quietly: its chat list and a chat with the composer at the foot. */
export function NodesSkeleton() {
  return (
    <div className="nodes-cover" role="status" aria-busy="true" aria-label="Loading Ensemble Node">
      <div className="nodes-skeleton-list">
        <Skeleton className="mb-2 h-8 w-full rounded-lg" />
        {[0.72, 0.55, 0.64, 0.48, 0.6].map((width, index) => (
          <div key={index} className="nodes-skeleton-row">
            <Skeleton index={index} className="nodes-skeleton-face" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton index={index} className="h-3 rounded" style={{ width: `${width * 100}%` }} />
              <Skeleton index={index} className="h-2.5 w-4/5 rounded" />
            </div>
          </div>
        ))}
      </div>
      <div className="nodes-skeleton-chat">
        <Skeleton className="h-4 w-2/5 rounded" />
        <Skeleton index={1} className="h-4 w-3/5 rounded" />
        <Skeleton index={2} className="nodes-skeleton-composer" />
      </div>
    </div>
  );
}

/**
 * No `hello` from the frame in time: try again, or open Node's own site on the same page. In a browser that is a new
 * window; the desktop app keeps Node in this tab, so it offers the system browser instead. There the link still opens
 * a new window, which an app that cannot open Node's site itself (0.9.17, or a site whose Node it does not know) sends
 * to the browser, while a newer app shows that page here (where it already is) and opens it in the browser.
 */
export function NodesFailed({ onRetry, standalone }: { onRetry: () => void; standalone: string | null }) {
  const app = inAccountApp();
  return (
    <div className="nodes-cover">
      <section className="nodes-failed" role="alert" aria-labelledby="nodes-failed-title">
        <span className="nodes-failed-face" aria-hidden>
          <NodeFace look={{ shape: "orb", color: "#D7B56F", eyes: "line" }} paused size={26} />
        </span>
        <div>
          <h2 id="nodes-failed-title" className="text-[15px] font-semibold text-ink">Ensemble Node did not load</h2>
          <p className="mt-1 text-[13px] text-muted">Your nodes keep working in the meantime.</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" className="btn-primary min-h-9" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden /> Retry
          </button>
          {standalone && app ? (
            <a className="btn min-h-9" href={standalone} target="_blank" rel="noopener noreferrer" onClick={() => void openNodeInBrowser(standalone)}>
              Open in your browser <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : standalone ? (
            <a className="btn min-h-9" href={standalone} target="_blank" rel="noopener noreferrer">
              Open in a new window <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/** A fault in the Nodes tab stays in the Nodes tab: the rest of the Hub keeps working. */
export class NodesBoundary extends Component<{ active: boolean; style?: CSSProperties; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="nodes-host" hidden={!this.props.active} style={this.props.style}>
        <NodesFailed onRetry={() => this.setState({ failed: false })} standalone={null} />
      </div>
    );
  }
}
