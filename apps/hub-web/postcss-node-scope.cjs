/**
 * Ensemble Node's styles inside the Hub's own page (the native Nodes view, apps/node-web/native): every rule of a
 * stylesheet from apps/node-web applies only inside `#node-root`, so Node's tokens and the Hub's never meet.
 * `:root`, `html` and `body` become `#node-root` itself (Node's theme lives on that element), every other
 * selector is put under it, and keyframes the file defines get a `node-` prefix (with the animations that use
 * them), so a Hub animation of the same name keeps its own. Node's own files (`url(/doodles/…)`) are served
 * under `/node-assets` (scripts/node-assets.mjs). Other files pass through untouched.
 */
const path = require("node:path");

const NODE_WEB = `${path.sep}apps${path.sep}node-web${path.sep}`;
const ROOT = "#node-root";
const PREFIX = "node-";
const ASSETS = "/node-assets";

/** One selector under Node's root. */
function scope(selector) {
  const trimmed = selector.trim();
  if (!trimmed || trimmed.startsWith(ROOT)) return trimmed;
  // `:root`, `html` and `body` (with their own attributes or pseudo-classes) are the root element itself.
  const own = /^(?::root|html|body)(?![\w-])/.exec(trimmed);
  if (own) return `${ROOT}${trimmed.slice(own[0].length)}`;
  return `${ROOT} ${trimmed}`;
}

/** A comma list of selectors, leaving commas inside `:is()`, `:not()` and attribute values alone. */
function splitSelectors(text) {
  const out = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      out.push(text.slice(start, index));
      start = index + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

const insideKeyframes = (node) => {
  for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "atrule" && /keyframes$/i.test(parent.name)) return true;
  return false;
};

module.exports = () => ({
  postcssPlugin: "ensemble-node-scope",
  Once(root, { result }) {
    const file = root.source?.input?.file ?? result.opts.from ?? "";
    if (!file.includes(NODE_WEB)) return;
    const names = new Set();
    root.walkAtRules(/keyframes$/i, (rule) => {
      names.add(rule.params.trim());
      rule.params = `${PREFIX}${rule.params.trim()}`;
    });
    root.walkRules((rule) => {
      if (insideKeyframes(rule)) return;
      rule.selector = splitSelectors(rule.selector).map(scope).join(", ");
    });
    root.walkDecls((decl) => {
      if (decl.value.includes("url(")) decl.value = decl.value.replace(/url\(\s*(["']?)\/(?!\/)/g, `url($1${ASSETS}/`);
    });
    if (!names.size) return;
    root.walkDecls(/^(?:-webkit-)?animation(?:-name)?$/i, (decl) => {
      decl.value = decl.value.replace(/[\w-]+/g, (word) => (names.has(word) ? `${PREFIX}${word}` : word));
    });
  },
});
module.exports.postcss = true;
module.exports.scope = scope;
module.exports.splitSelectors = splitSelectors;
