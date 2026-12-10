import "../ui-test-dom.js";
import assert from "node:assert/strict";
import test from "node:test";
import { navigationDestinations, navigationScore } from "./navigation-destinations.js";
import { SETTINGS_DESTINATIONS, findSettingsTarget } from "../settings/navigation.js";
import { parseSettingsLocation } from "../settings/url-state.js";

const options = {modules:"code,workspace,runs,metrics,skills,diagrams,plots",template:"mkt.branch-desk"};
test("Jump to ranks deep controls and app sections ahead of their parent views",()=>{
  for (const [query, label, path] of [
    ["Accent","Accent","/settings?tab=appearance#jump-appearance-accent"],
    ["people","People","/context?tab=people"],
    ["graph","Graph","/context?tab=graph"],
    ["Local repositories","Local repositories","/code#local-repositories"],
    ["diagrams","Diagrams","/diagrams"],
    ["files","Files","/files"],
    ["time zone","Time zone","/settings?tab=account#jump-you-time-zone"],
  ]) {
    const first=navigationDestinations(query,options)[0]; assert.equal(first?.label,label,query); assert.equal(first?.href,path,query);
  }
  const google=navigationDestinations("Google",options); assert.equal(new Set(google.map(row=>row.href)).size,google.length);
  assert.ok(navigationDestinations("font",options).some(row=>row.label==="App font"));
  assert.ok(navigationDestinations("reasoning",options).some(row=>row.label==="Low model thinking"));
  assert.ok(navigationDestinations("Google Calendar",options).some(row=>row.href.includes("connector=google_workspace")));
  assert.ok(navigationDestinations("color",options).some(row=>row.label==="Accent"));
  // The Connected items page is gone: nothing jumps there, or to Context's old Artifacts tab.
  assert.ok(!navigationDestinations("from your apps",options).some(row=>row.href.includes("view=apps")));
  assert.ok(!navigationDestinations("artifacts",options).some(row=>row.href.includes("view=apps")||row.href.includes("tab=artifacts")));
  assert.equal(navigationScore("appearance colour","Accent","Settings › Appearance","color"),20);
});
test("Jump to has no record-name lookup and respects optional modules and shared-space access",()=>{
  assert.deepEqual(navigationDestinations("ML Model to Classifier",options),[]);
  assert.deepEqual(navigationDestinations("Mira Chen",options),[]);
  assert.ok(!navigationDestinations("local repositories",{modules:""}).some(row=>row.href.startsWith("/code")));
  assert.ok(!navigationDestinations("custom accent",{...options,guest:true}).some(row=>row.href.includes("tab=connections")));
  assert.ok(!navigationDestinations("Trash",{...options,guest:true}).some(row=>row.href.includes("tab=data")));
  assert.equal(new Set(SETTINGS_DESTINATIONS.map(row=>row.id)).size,SETTINGS_DESTINATIONS.length);
  for(const row of SETTINGS_DESTINATIONS) assert.equal(parseSettingsLocation("",`#${row.id}`).tab,row.tab);
});
test("deep Settings navigation resolves a rendered label without jumping to its parent heading",()=>{
  const root=document.createElement("div");root.innerHTML='<section data-setting-label="Appearance"><h2>Appearance</h2><div data-jump-label="Accent">Accent</div><label>Time zone<input></label><input aria-label="Full name"></section>';
  assert.equal(findSettingsTarget(root,"Accent")?.dataset.jumpLabel,"Accent");
  assert.equal(findSettingsTarget(root,"Time zone")?.tagName,"LABEL");
  assert.equal(findSettingsTarget(root,"Full name")?.tagName,"INPUT");
});
test("Jump to offers Code, Runs and Skills only to profiles that build software",()=>{
  const code=(profile:string|null)=>navigationDestinations("code",{...options,profile}).some(row=>row.href.startsWith("/code"));
  assert.equal(code("engineer"),true);
  assert.equal(code("vibe"),true);
  assert.equal(code(null),true,"no profile known: nothing is hidden");
  for (const profile of ["lawyer","teacher","student","manager"]) {
    assert.equal(code(profile),false,profile);
    assert.ok(navigationDestinations("diagrams",{...options,profile})[0]?.href==="/diagrams",`${profile} keeps Diagrams`);
  }
});
test("queue and history share Runs without dropping queue-only accounts or keeping a Workspace tab", () => {
  for (const modules of ["workspace", "runs", "workspace,runs"]) {
    const destinations = navigationDestinations("", { modules, profile: "engineer" });
    assert.ok(destinations.some(row => row.href === "/runs"), modules);
    assert.ok(!destinations.some(row => row.href === "/workspace"), modules);
    assert.ok(navigationDestinations("workspace", { modules, profile: "engineer" }).some(row => row.href === "/runs"));
  }
  assert.ok(!navigationDestinations("", { modules: "" }).some(row => row.href === "/runs"));
  assert.ok(!navigationDestinations("workspace", { modules: "workspace", profile: "lawyer" }).some(row => row.href === "/runs"));
});
test("Jump to offers Nodes only where the Hub has the Nodes tab, and never to a guest",()=>{
  const nodes=(extra:Record<string,unknown>)=>navigationDestinations("nodes",{...options,...extra}).some(row=>row.href==="/nodes");
  assert.equal(nodes({nodes:true}),true);
  assert.equal(navigationDestinations("crew",{...options,nodes:true})[0]?.href,"/nodes");
  assert.equal(nodes({}),false,"the desktop app and servers without Node");
  assert.equal(nodes({nodes:true,guest:true}),false);
});

test("the desktop app's Zoom is listed only where the app can zoom", () => {
  const zoom = (zoomable?: boolean) => navigationDestinations("zoom", { zoom: zoomable }).some((row) => row.href.endsWith("#jump-appearance-zoom"));
  assert.equal(zoom(), false, "a browser, or an app without zoom");
  assert.equal(zoom(true), true);
});
test("Jump to lists Whiteboard only where the space has drawings",()=>{
  assert.ok(!navigationDestinations("whiteboard",options).some(row=>row.href==="/whiteboard"));
  const drawn={...options,modules:`${options.modules},drawings`};
  assert.equal(navigationDestinations("whiteboard",drawn)[0]?.href,"/whiteboard");
  assert.equal(navigationDestinations("sketch",drawn)[0]?.href,"/whiteboard");
});
