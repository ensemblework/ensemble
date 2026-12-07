//! Server URL and navigation rules shared by desktop and future mobile shells.
//!
//! Nothing in this file opens a window, talks to a tray, or calls a desktop-only API.

use serde::Serialize;
use url::Url;

pub const DEFAULT_SITE_URL: &str = "http://localhost:3000";

/// localStorage key for appearance. Motion is the JSON field `motion`, not a separate key.
pub const MOTION_THEME_KEY: &str = "ensemble.appearance";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SiteSource {
    Environment,
    Saved,
    Build,
    Default,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedSite {
    pub url: String,
    pub source: SiteSource,
    pub error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NavDecision {
    /// Stay inside the Ensemble window. This is the configured site, or the local shell.
    Allow,
    /// Hand the URL to the system browser.
    OpenExternal,
    /// Drop the navigation. `javascript:`, `file:`, and other schemes never leave the app.
    Block,
}

/// Pick the URL the shell opens.
///
/// Runtime `ENSEMBLE_SITE_URL`, then the saved first-run value, then the value baked
/// in at compile time, then <http://localhost:3000>. An invalid value is skipped
/// unless it is the runtime variable: that one is kept on screen with an error so
/// a typo in the environment is visible.
pub fn resolve_site_url(
    env_value: Option<&str>,
    saved: Option<&str>,
    compiled: Option<&str>,
) -> ResolvedSite {
    if let Some(value) = nonempty(env_value) {
        return match parse_site_url(value) {
            Ok(_) => ResolvedSite {
                url: value.to_string(),
                source: SiteSource::Environment,
                error: None,
            },
            Err(message) => ResolvedSite {
                url: value.to_string(),
                source: SiteSource::Environment,
                error: Some(message),
            },
        };
    }
    for (value, source) in [(saved, SiteSource::Saved), (compiled, SiteSource::Build)] {
        if let Some(value) = nonempty(value) {
            if parse_site_url(value).is_ok() {
                return ResolvedSite {
                    url: value.to_string(),
                    source,
                    error: None,
                };
            }
        }
    }
    ResolvedSite {
        url: DEFAULT_SITE_URL.to_string(),
        source: SiteSource::Default,
        error: None,
    }
}

pub fn parse_site_url(raw: &str) -> Result<Url, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("Enter the Ensemble server URL.".into());
    }
    let url = Url::parse(raw)
        .map_err(|_| "Use a full URL, for example http://localhost:3000.".to_string())?;
    match url.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http and https servers are supported.".into()),
    }
    if url.host_str().is_none() {
        return Err("The URL needs a host, for example http://localhost:3000.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Remove the username and password from the URL.".into());
    }
    Ok(url)
}

pub fn is_shell(url: &Url) -> bool {
    url.host_str() == Some("tauri.localhost")
        || url.host_str() == Some("asset.localhost")
        || url.host_str() == Some("ensemble.localhost")
        || matches!(url.scheme(), "tauri" | "asset" | "ensemble")
}

/// Where the packaged UI is served. Windows serves custom protocols as http.
pub fn local_app_url() -> Url {
    // `/` is a Next redirect, which a static export cannot finish. Open Today directly.
    if cfg!(windows) {
        Url::parse("http://ensemble.localhost/today/").expect("app origin")
    } else {
        Url::parse("ensemble://localhost/today/").expect("app origin")
    }
}

pub fn decide(target: &Url, site: &Url) -> NavDecision {
    if is_shell(target) || matches!(target.scheme(), "about" | "blob") {
        return NavDecision::Allow;
    }
    if matches!(target.scheme(), "http" | "https") && target.origin() == site.origin() {
        return NavDecision::Allow;
    }
    match target.scheme() {
        "http" | "https" | "mailto" | "tel" => NavDecision::OpenExternal,
        _ => NavDecision::Block,
    }
}

/// A page the site's own pages show in a frame, from another origin.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Framed {
    /// Ensemble Node's site, in the Hub's Nodes tab.
    Node,
    /// Google's file picker (and Google's sign-in in it) or Cloudflare's check on the sign-up page.
    Other,
}

/// Hosts of the third-party frames the Hub shows: Google's file picker (`components/files/google-picker.ts`)
/// with Google's account and API frames, and Cloudflare Turnstile (`components/auth-turnstile.tsx`).
const FRAMED_HOSTS: [&str; 6] = [
    "docs.google.com",
    "drive.google.com",
    "accounts.google.com",
    "apis.google.com",
    "content.googleapis.com",
    "challenges.cloudflare.com",
];

/// Whether `target` is one of the sites the Hub frames, with `node` as Ensemble Node's site.
pub fn framed(target: &Url, node: Option<&Url>) -> Option<Framed> {
    if !matches!(target.scheme(), "http" | "https") {
        return None;
    }
    if node.is_some_and(|node| node.origin() == target.origin()) {
        return Some(Framed::Node);
    }
    let third_party = target.scheme() == "https"
        && target.port().is_none()
        && target.host_str().is_some_and(|host| FRAMED_HOSTS.contains(&host));
    (third_party && !is_oauth_page(target)).then_some(Framed::Other)
}

/// Google's OAuth consent pages never load in a frame (Google refuses that). A connection's sign-in
/// that reaches the window goes to the browser before it loads, at the address it started from.
fn is_oauth_page(target: &Url) -> bool {
    target.host_str() == Some("accounts.google.com")
        && (target.path().starts_with("/o/oauth2") || target.path().starts_with("/signin/oauth"))
}

/// Ensemble Node's site for the Ensemble site at `site`. The official site and the testing site have
/// their own, whatever `configured` says. `configured` (`ENSEMBLE_NODE_URL`, one http(s) origin, read
/// at run time) names it for any other site, a developer's or a self-hosted one, and never the site's
/// own origin, which would send every page of the site to the Nodes tab.
pub fn node_origin(site: &Url, configured: Option<&str>) -> Option<Url> {
    if site.scheme() == "https" && site.port().is_none() {
        match site.host_str() {
            Some("app.ensemblework.com") => return Url::parse("https://node.ensemblework.com").ok(),
            Some("test.ensemblework.com") => return Url::parse("https://node-test.ensemblework.com").ok(),
            _ => {}
        }
    }
    let url = parse_site_url(nonempty(configured)?).ok()?;
    let bare = matches!(url.path(), "" | "/") && url.query().is_none() && url.fragment().is_none();
    let origin = Url::parse(&url.origin().ascii_serialization()).ok()?;
    (bare && origin.origin() != site.origin()).then_some(origin)
}

/// The Hub's Nodes tab path.
const NODES_PATH: &str = "/nodes";
/// The Node page `/nodes` shows.
const NODE_HOME: &str = "/chat";
/// Query keys of a Node page in a frame (`embed`, `theme`) and keys the Hub acts on wherever they
/// appear (`openSpace`, `peek`, `kind`, `match`): never carried from Node's address to the Hub's.
const DROPPED_KEYS: [&str; 6] = ["embed", "theme", "openSpace", "peek", "kind", "match"];
/// The longest Node path the Hub takes (`MAX_PATH` in `apps/hub-web/lib/node-bridge.ts`).
const MAX_NODE_PATH: usize = 2048;

/// The Hub address that shows a Node page: `hubPathFor` in `apps/hub-web/lib/node-bridge.ts`.
/// `/nodes<path>`, with Node's home as `/nodes` itself, its settings as Settings › Nodes and its
/// routines on the Hub's Routines page; the frame's flags and the Hub's own keys left out.
pub fn hub_path_for(page: &Url) -> String {
    let length = page.path().len() + page.query().map_or(0, |query| query.len() + 1) + page.fragment().map_or(0, |hash| hash.len() + 1);
    if length > MAX_NODE_PATH {
        return NODES_PATH.to_string();
    }
    let mut pairs: Vec<(String, String)> = page
        .query_pairs()
        .filter(|(key, _)| !DROPPED_KEYS.contains(&key.as_ref()))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    let hash = page.fragment().filter(|hash| !hash.is_empty()).map(|hash| format!("#{hash}")).unwrap_or_default();
    let path = match page.path() {
        "/settings" => {
            match pairs.iter_mut().find(|(key, _)| key == "tab") {
                Some(pair) => pair.1 = "nodes".into(),
                None => pairs.push(("tab".into(), "nodes".into())),
            }
            pairs.retain({
                let mut seen = false;
                move |(key, _)| key != "tab" || !std::mem::replace(&mut seen, true)
            });
            "/settings".to_string()
        }
        "/routines" => "/routines".to_string(),
        path if path == NODE_HOME || path == "/" => NODES_PATH.to_string(),
        path => format!("{NODES_PATH}{path}"),
    };
    let query = if pairs.is_empty() {
        String::new()
    } else {
        format!("?{}", url::form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs).finish())
    };
    format!("{path}{query}{hash}")
}

/// A Node page's path, query and hash (what the Hub's `openNode` takes), or None when it is longer
/// than the Hub takes.
pub fn node_page_path(page: &Url) -> Option<String> {
    let query = page.query().map(|query| format!("?{query}")).unwrap_or_default();
    let hash = page.fragment().filter(|hash| !hash.is_empty()).map(|hash| format!("#{hash}")).unwrap_or_default();
    let path = format!("{}{query}{hash}", page.path());
    (path.starts_with('/') && !path.starts_with("//") && path.len() <= MAX_NODE_PATH).then_some(path)
}

/// The page on the Ensemble site at `site` that shows the Node page `page`.
pub fn hub_url_for(site: &Url, page: &Url) -> Option<Url> {
    Url::parse(&format!("{}{}", site.origin().ascii_serialization(), hub_path_for(page))).ok()
}

fn nonempty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

/// Normalize legacy brand styles to Expressive. Anything else is ignored so a page cannot
/// store an arbitrary string in the shell.
pub fn parse_motion_theme(raw: Option<&str>) -> Option<&'static str> {
    match raw.map(str::trim) {
        Some("expressive") => Some("expressive"),
        Some("minimal-quiet") => Some("expressive"),
        Some("minimal-dot") => Some("expressive"),
        _ => None,
    }
}

/// `target="_blank"` on Linux WebKit does not raise the new-window handler.
/// A click is turned into `window.open`, which does, and the shell applies the
/// same in-app versus browser rule. The listener does not write storage.
pub fn blank_target_script() -> &'static str {
    r#"(function(){document.addEventListener("click",function(event){if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;var node=event.target;if(!node||!node.closest)return;var link=node.closest("a[href]");if(!link)return;if((link.getAttribute("target")||"").toLowerCase()!=="_blank")return;event.preventDefault();window.open(link.href,"_blank");},true);})();"#
}

/// `blank_target_script` for the frames of a page (the Nodes tab's Node page), on Linux. It acts
/// after the frame's own handlers, so a link the page already handles is left to it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn frame_target_script() -> &'static str {
    r#"(function(){if(window.top===window)return;window.addEventListener("click",function(event){if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;var node=event.target;if(!node||!node.closest)return;var link=node.closest("a[href]");if(!link)return;if((link.getAttribute("target")||"").toLowerCase()!=="_blank")return;event.preventDefault();window.open(link.href,"_blank");});})();"#
}

/// Read-only probe. It parses `localStorage["ensemble.appearance"].motion` and
/// reports a known style. It does not write storage, including on the app origin.
pub fn motion_probe_script(report_prefix: &str) -> String {
    let key = serde_json::to_string(MOTION_THEME_KEY).expect("key");
    let prefix = serde_json::to_string(report_prefix).expect("prefix");
    format!(
        r#"(function(){{var key={key};var prefix={prefix};var allowed={{expressive:1,"minimal-quiet":1,"minimal-dot":1}};function report(){{var raw;try{{raw=localStorage.getItem(key);}}catch(e){{return;}}var motion;try{{motion=JSON.parse(raw).motion;}}catch(e){{return;}}if(!allowed[motion])return;var img=new Image();img.src=prefix+"expressive"+"?t="+Date.now();}}report();setTimeout(report,1000);setInterval(report,3000);}})();"#
    )
}

/// Points the bundled UI at the local API. The launch token stays in this closure.
///
/// The webview runs this on every page it loads, including an Ensemble account's own web app.
/// It does nothing unless the page is the bundled Hub (`ensemble://localhost`, or
/// `http://ensemble.localhost` on Windows), so no other page can reach this computer's API.
///
/// `fetch` accepts a string, a `URL` or a `Request`. Next's router passes a `URL`
/// for route data (`/board/index.txt?_rsc=…`), so the wrapper reads its `href`.
/// A request that is not for the API goes through with the caller's own input
/// and options, so a `Request` keeps its method, body and signal. Links are left
/// to Next's router, which switches pages in place; a full page load for every
/// click repainted the whole app each time.
pub fn desktop_init_script(api_base: &str, token: &str) -> String {
    let api = serde_json::to_string(api_base).expect("api");
    let token = serde_json::to_string(token).expect("token");
    format!(
        r##"(function(){{if(!(location.protocol==="ensemble:"||location.hostname==="ensemble.localhost"))return;var api={api};var token={token};window.__ENSEMBLE_DESKTOP__={{apiBase:api}};var baked=["http://127.0.0.1:4000","http://localhost:4000"];function rewrite(input){{if(typeof input!=="string")return input;if(input.indexOf("/api")===0||input==="/health"||input.indexOf("/health?")===0)return api+input;for(var i=0;i<baked.length;i++){{if(input.indexOf(baked[i])===0)return api+input.slice(baked[i].length);}}return input;}}function target(input){{if(typeof input==="string")return input;if(typeof URL!=="undefined"&&input instanceof URL)return input.href;if(input&&typeof input.url==="string")return input.url;return String(input);}}var orig=window.fetch;window.fetch=function(input,init){{var raw=target(input);var url=rewrite(raw);if(!api||(url===raw&&url.indexOf(api)!==0))return orig.call(this,input,init);var isRequest=typeof Request!=="undefined"&&input instanceof Request;var next=isRequest?new Request(url,input):url;var headers=new Headers((init&&init.headers)||(isRequest?next.headers:undefined));if(token&&!headers.has("Authorization"))headers.set("Authorization","Bearer "+token);var options=Object.assign({{}},init||{{}});options.headers=headers;return orig.call(this,next,options);}};var OrigES=window.EventSource;if(OrigES){{var Wrapped=function(url,opts){{return new OrigES(rewrite(String(url)),opts);}};Wrapped.prototype=OrigES.prototype;window.EventSource=Wrapped;}}var xhr=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url){{var next=rewrite(String(url));this.__ensembleUrl=next;var args=[method,next];for(var i=2;i<arguments.length;i++)args.push(arguments[i]);return xhr.apply(this,args);}};var send=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(){{try{{if(this.__ensembleUrl&&String(this.__ensembleUrl).indexOf(api)===0&&token)this.setRequestHeader("Authorization","Bearer "+token);}}catch(e){{}}return send.apply(this,arguments);}};}})();"##
    )
}

/// The app's own start page (the first-run choice, sign-in and offline screens), with an optional `#screen`.
pub fn shell_page_url(screen: &str) -> Url {
    let base = if cfg!(windows) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" };
    let mut url = Url::parse(base).expect("shell page");
    if !screen.is_empty() {
        url.set_fragment(Some(screen));
    }
    url
}

/// `motion://localhost/minimal-quiet` on macOS and Linux, `http://motion.localhost/...` on Windows.
pub fn motion_report_prefix() -> &'static str {
    if cfg!(any(windows, target_os = "android")) {
        "http://motion.localhost/"
    } else {
        "motion://localhost/"
    }
}

pub fn theme_from_motion_path(path: &str) -> Option<&'static str> {
    let path = path.trim_start_matches('/');
    let name = path.split(['?', '#']).next().unwrap_or("");
    let name = percent_decode(name);
    parse_motion_theme(Some(&name))
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_default()
}

fn hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).expect(raw)
    }

    #[test]
    fn defaults_to_local_dev_server() {
        let resolved = resolve_site_url(None, None, None);
        assert_eq!(resolved.url, DEFAULT_SITE_URL);
        assert_eq!(resolved.source, SiteSource::Default);
        assert!(resolved.error.is_none());
    }

    #[test]
    fn runtime_env_beats_saved_and_build() {
        let resolved = resolve_site_url(
            Some("https://hub.example.com"),
            Some("http://localhost:3000"),
            Some("https://build.example.com"),
        );
        assert_eq!(resolved.url, "https://hub.example.com");
        assert_eq!(resolved.source, SiteSource::Environment);
    }

    #[test]
    fn saved_beats_build_default() {
        let resolved = resolve_site_url(
            None,
            Some(" https://saved.example.com/app "),
            Some("https://build.example.com"),
        );
        assert_eq!(resolved.url, "https://saved.example.com/app");
        assert_eq!(resolved.source, SiteSource::Saved);
    }

    #[test]
    fn invalid_saved_url_falls_through() {
        let resolved = resolve_site_url(None, Some("not a url"), Some("https://build.example.com"));
        assert_eq!(resolved.source, SiteSource::Build);
        assert_eq!(resolved.url, "https://build.example.com");
    }

    #[test]
    fn invalid_runtime_env_is_shown() {
        let resolved =
            resolve_site_url(Some("localhost:3000"), Some("http://localhost:3000"), None);
        assert_eq!(resolved.source, SiteSource::Environment);
        assert!(resolved.error.is_some());
    }

    #[test]
    fn rejects_credentials_and_other_schemes() {
        assert!(parse_site_url("http://user:secret@localhost:3000").is_err());
        assert!(parse_site_url("javascript:alert(1)").is_err());
        assert!(parse_site_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn in_app_paths_stay_and_other_origins_leave() {
        let site = url("http://localhost:3000");
        assert_eq!(
            decide(&url("http://localhost:3000/today"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("http://localhost:3000/api/auth/me"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("http://127.0.0.1:3000/"), &site),
            NavDecision::OpenExternal
        );
        assert_eq!(
            decide(&url("http://localhost:4000/health"), &site),
            NavDecision::OpenExternal
        );
        assert_eq!(
            decide(&url("https://localhost:3000/"), &site),
            NavDecision::OpenExternal
        );
        assert_eq!(
            decide(&url("https://github.com/ensemblework/ensemble"), &site),
            NavDecision::OpenExternal
        );
        assert_eq!(
            decide(&url("mailto:mira@fieldnote.dev"), &site),
            NavDecision::OpenExternal
        );
        assert_eq!(
            decide(&url("javascript:alert(1)"), &site),
            NavDecision::Block
        );
        assert_eq!(decide(&url("file:///tmp/x"), &site), NavDecision::Block);
        assert_eq!(
            decide(&url("http://tauri.localhost/"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("https://tauri.localhost/index.html"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("tauri://localhost/"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("ensemble://localhost/today"), &site),
            NavDecision::Allow
        );
        assert_eq!(
            decide(&url("http://ensemble.localhost/tasks/abc"), &site),
            NavDecision::Allow
        );
        assert_eq!(decide(&url("about:blank"), &site), NavDecision::Allow);
    }

    #[test]
    fn node_site_pairs_with_the_ensemble_site() {
        let official = url("https://app.ensemblework.com/today");
        assert_eq!(node_origin(&official, None), Some(url("https://node.ensemblework.com")));
        assert_eq!(node_origin(&url("https://test.ensemblework.com"), None), Some(url("https://node-test.ensemblework.com")));
        assert_eq!(node_origin(&url("http://localhost:3000"), None), None);
        assert_eq!(node_origin(&url("http://app.ensemblework.com"), None), None);
        assert_eq!(node_origin(&url("https://app.ensemblework.com:8443"), None), None);
        assert_eq!(
            node_origin(&url("http://127.0.0.1:8765"), Some(" http://localhost:8766 ")),
            Some(url("http://localhost:8766"))
        );
        let dev = url("http://127.0.0.1:8765");
        assert_eq!(node_origin(&dev, Some("http://localhost:8766/")), Some(url("http://localhost:8766")));
        for wrong in ["http://localhost:8766/chat", "http://localhost:8766/?x=1", "localhost:8766", "file:///tmp", "http://user:pw@localhost:8766", "http://127.0.0.1:8765", "http://127.0.0.1:8765/"] {
            assert_eq!(node_origin(&dev, Some(wrong)), None, "{wrong}");
        }
        // The official and testing sites keep their own Node whatever the environment says.
        assert_eq!(node_origin(&official, Some("http://localhost:8766")), Some(url("https://node.ensemblework.com")));
        assert_eq!(node_origin(&url("https://test.ensemblework.com/today"), Some("http://localhost:8766")), Some(url("https://node-test.ensemblework.com")));
        assert_eq!(node_origin(&official, Some("  ")), Some(url("https://node.ensemblework.com")));
        assert_eq!(node_origin(&dev, Some("  ")), None);
    }

    #[test]
    fn framed_sites_are_node_and_a_closed_list() {
        let node = url("https://node.ensemblework.com");
        assert_eq!(framed(&url("https://node.ensemblework.com/r/abc?embed=ensemble"), Some(&node)), Some(Framed::Node));
        assert_eq!(framed(&url("https://node.ensemblework.com/r/abc"), None), None);
        assert_eq!(framed(&url("http://node.ensemblework.com/"), Some(&node)), None);
        assert_eq!(framed(&url("https://node-test.ensemblework.com/"), Some(&node)), None);
        assert_eq!(framed(&url("https://docs.google.com/picker?x=1"), None), Some(Framed::Other));
        assert_eq!(framed(&url("https://accounts.google.com/ServiceLogin?passive=1"), None), Some(Framed::Other));
        assert_eq!(framed(&url("https://accounts.google.com/o/oauth2/v2/auth?client_id=x"), None), None, "OAuth goes to the browser");
        assert_eq!(framed(&url("https://accounts.google.com/signin/oauth/consent"), None), None);
        assert_eq!(framed(&url("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x"), None), Some(Framed::Other));
        assert_eq!(framed(&url("http://docs.google.com/"), None), None);
        assert_eq!(framed(&url("https://docs.google.com:444/"), None), None);
        assert_eq!(framed(&url("https://evil.docs.google.com.example/"), None), None);
        assert_eq!(framed(&url("https://google.com/"), None), None);
        assert_eq!(framed(&url("https://github.com/ensemblework"), Some(&node)), None);
        assert_eq!(framed(&url("blob:https://node.ensemblework.com/1"), Some(&node)), None);
        let local = url("http://localhost:8766");
        assert_eq!(framed(&url("http://localhost:8766/r/x"), Some(&local)), Some(Framed::Node));
        assert_eq!(framed(&url("http://127.0.0.1:8766/r/x"), Some(&local)), None);
    }

    #[test]
    fn node_pages_map_to_the_hub_like_hub_path_for() {
        // The same cases as `hubPathFor` in apps/hub-web/lib/node-bridge.test.ts.
        let page = |path: &str| url(&format!("https://node.ensemblework.com{path}"));
        assert_eq!(hub_path_for(&page("/r/abc?theme=dark&embed=ensemble")), "/nodes/r/abc");
        assert_eq!(hub_path_for(&page("/r/abc?openSpace=s2&peek=t1&kind=page&match=x&tab=crew")), "/nodes/r/abc?tab=crew");
        assert_eq!(hub_path_for(&page("/r/abc")), "/nodes/r/abc");
        assert_eq!(hub_path_for(&page("/chat")), "/nodes");
        assert_eq!(hub_path_for(&page("/")), "/nodes");
        assert_eq!(hub_path_for(&page("")), "/nodes");
        assert_eq!(hub_path_for(&page("/r/abc?tab=crew&embed=ensemble#m1")), "/nodes/r/abc?tab=crew#m1");
        assert_eq!(hub_path_for(&page("/chat?embed=ensemble&theme=light#")), "/nodes");
        assert_eq!(hub_path_for(&page("/settings?embed=ensemble&section=models")), "/settings?section=models&tab=nodes");
        assert_eq!(hub_path_for(&page("/settings?tab=general&x=1&tab=again")), "/settings?tab=nodes&x=1");
        assert_eq!(hub_path_for(&page("/routines?embed=ensemble&id=r1")), "/routines?id=r1");
        assert_eq!(hub_path_for(&page("/r/a%20b?q=two words")), "/nodes/r/a%20b?q=two+words");
        assert_eq!(hub_path_for(&page(&format!("/r/{}", "x".repeat(2100)))), "/nodes");
        assert_eq!(node_page_path(&page("/r/abc?embed=ensemble&x=1#m-1")).as_deref(), Some("/r/abc?embed=ensemble&x=1#m-1"));
        assert_eq!(node_page_path(&page("")).as_deref(), Some("/"));
        assert_eq!(node_page_path(&page(&format!("/r/{}", "x".repeat(2100)))), None);
        let site = url("https://app.ensemblework.com/today");
        assert_eq!(
            hub_url_for(&site, &page("/r/abc?embed=ensemble")).map(String::from),
            Some("https://app.ensemblework.com/nodes/r/abc".to_string())
        );
    }

    #[test]
    fn motion_theme_is_a_closed_set() {
        assert_eq!(parse_motion_theme(Some(" expressive ")), Some("expressive"));
        assert_eq!(
            parse_motion_theme(Some("minimal-quiet")),
            Some("expressive")
        );
        assert_eq!(parse_motion_theme(Some("minimal-dot")), Some("expressive"));
        assert_eq!(parse_motion_theme(Some("expressive;")), None);
        assert_eq!(parse_motion_theme(None), None);
        assert_eq!(parse_motion_theme(Some("")), None);
    }

    #[test]
    fn motion_probe_only_reads_the_one_key() {
        let script = motion_probe_script(motion_report_prefix());
        assert!(script.contains(MOTION_THEME_KEY));
        assert!(script.contains("JSON.parse"));
        assert!(script.contains(".motion"));
        assert!(!script.contains("ensemble:motion-theme"));
        assert!(script.contains("getItem"));
        assert!(!script.contains("setItem"));
        let init = desktop_init_script("http://127.0.0.1:54321", "token-value");
        assert!(init.contains("http://127.0.0.1:54321"));
        assert!(init.contains("__ENSEMBLE_DESKTOP__"));
        assert!(!init.contains("location.assign"), "links switch pages in place");
        assert!(!init.contains("tasks|projects"));
        assert!(!init.contains("setItem"));
        assert!(
            init.starts_with(r#"(function(){if(!(location.protocol==="ensemble:"||location.hostname==="ensemble.localhost"))return;"#),
            "the token is only used on the bundled Hub"
        );
        assert!(is_shell(&shell_page_url("welcome")));
        assert_eq!(shell_page_url("account").fragment(), Some("account"));
        assert!(!script.contains("document.cookie"));
        let frames = frame_target_script();
        assert!(frames.starts_with("(function(){if(window.top===window)return;"), "only inside frames");
        assert!(frames.contains("event.defaultPrevented"));
        assert!(frames.contains("window.open"));
        assert!(!frames.contains("__TAURI"));
        assert!(!frames.contains("localStorage"));
        let blanks = blank_target_script();
        assert!(blanks.contains("window.open"));
        assert!(blanks.contains("preventDefault"));
        assert!(!blanks.contains("setItem"));
        assert!(!blanks.contains("localStorage"));
        assert_eq!(theme_from_motion_path("/minimal-dot"), Some("expressive"));
        assert_eq!(
            theme_from_motion_path("/minimal-dot?t=1"),
            Some("expressive")
        );
        assert_eq!(theme_from_motion_path("/nope"), None);
        assert_eq!(theme_from_motion_path("/%2e%2e/expressive"), None);
    }
}
