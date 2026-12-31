const assert = require("node:assert/strict");
const test = require("node:test");
const postcss = require("postcss");
const plugin = require("./postcss-node-scope.cjs");

const run = (css, from) => postcss([plugin()]).process(css, { from }).css;
const NODE = "/repo/apps/node-web/app/globals.css";

test("Node's rules apply only inside its root; its theme lives on the root itself", () => {
  const out = run(
    ':root { --bg: 1 2 3; } :root[data-theme="light"] .x { color: red; } html, body { height: 100%; } .a, .b > .c:is(.d, .e) { margin: 0; } *, ::before { box-sizing: border-box; } #node-root .done { color: blue; }',
    NODE,
  );
  assert.match(out, /#node-root \{ --bg: 1 2 3; \}/);
  assert.match(out, /#node-root\[data-theme="light"\] \.x \{/);
  assert.match(out, /#node-root, #node-root \{ height: 100%; \}/);
  assert.match(out, /#node-root \.a, #node-root \.b > \.c:is\(\.d, \.e\) \{/);
  assert.match(out, /#node-root \*, #node-root ::before \{/);
  assert.match(out, /#node-root \.done \{ color: blue; \}/, "never twice");
});

test("Node's keyframes get its prefix where the file defines them; its files are served under /node-assets", () => {
  const out = run("@keyframes pop { from { opacity: 0; } } .a { animation: pop 1s, ensemble-morph 2s; } .b { background: url('/doodles/jot.svg'), url(https://x.test/a.png), url(//cdn.test/b.png); }", NODE);
  assert.match(out, /@keyframes node-pop \{ from \{ opacity: 0; \} \}/, "inside a keyframe, `from` stays");
  assert.match(out, /animation: node-pop 1s, ensemble-morph 2s/, "the brand's own keyframes keep their names");
  assert.match(out, /url\('\/node-assets\/doodles\/jot\.svg'\), url\(https:\/\/x\.test\/a\.png\), url\(\/\/cdn\.test\/b\.png\)/);
});

test("the Hub's own stylesheets pass through untouched", () => {
  const css = ":root { --bg: #000; } .a { animation: pop 1s; } @keyframes pop { to { opacity: 1; } }";
  assert.equal(run(css, "/repo/apps/hub-web/app/globals.css"), css);
});
