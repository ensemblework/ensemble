/**
 * How a bare link reads in a message (GrokBot's link items): a GitHub pull request or issue as
 * "owner/repo #12", a repository as "owner/repo", anything else as its site and a short path. Pure
 * formatting: nothing is fetched and no link leaves the page.
 */
export type LinkLabel = { kind: "github" | "web"; site: string; label: string };

export function linkLabel(href: string): LinkLabel | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const site = url.hostname.replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  if (site === "github.com" && parts.length >= 2) {
    const repo = `${parts[0]}/${parts[1]}`;
    const number = /^(pull|issues)$/.test(parts[2] ?? "") && /^\d+$/.test(parts[3] ?? "") ? parts[3] : null;
    if (number) return { kind: "github", site, label: `${repo} #${number}` };
    if (parts[2] === "commit" && parts[3]) return { kind: "github", site, label: `${repo}@${parts[3].slice(0, 7)}` };
    return { kind: "github", site, label: parts.length === 2 ? repo : `${repo}/${parts.slice(2).join("/")}` };
  }
  const path = parts.join("/");
  const short = path.length > 28 ? `${path.slice(0, 27)}…` : path;
  return { kind: "web", site, label: short ? `${site}/${short}` : site };
}
