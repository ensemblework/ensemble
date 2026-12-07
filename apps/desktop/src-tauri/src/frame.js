// Every page's top frame (`frame_script`, desktop.rs; docs/DESKTOP.md §3.1).
(function () {
  if (window.top !== window || window.__ensembleFrame) return;
  window.__ensembleFrame = true;
  function core() {
    return window.__TAURI__ && window.__TAURI__.core;
  }
  var desktop = window.__ENSEMBLE_DESKTOP__ || {};

  // Windows and Linux: no menu bar, so Ctrl+R reloads (on the start page it connects again) and Ctrl+Q
  // closes the window, which quits. The key as typed, or by its position on another alphabet's layout.
  if (desktop.titleBar === "custom")
    document.addEventListener(
      "keydown",
      function (e) {
        if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
        var k = String(e.key || "").toLowerCase();
        if (!/^[a-z]$/.test(k) && /^\p{L}$/u.test(k)) k = e.code === "KeyR" ? "r" : e.code === "KeyQ" ? "q" : k;
        if (k !== "r" && k !== "q") return;
        e.preventDefault();
        if (k === "q") {
          var t = core();
          if (t) t.invoke("plugin:window|close").catch(function () {});
          return;
        }
        var shell = location.protocol === "tauri:" || location.hostname === "tauri.localhost";
        var connect = shell && document.getElementById("connect");
        if (connect) connect.click();
        else location.reload();
      },
      true
    );

  // Zoom (`zoom`, lib.rs): Cmd on macOS, Ctrl elsewhere, with = or + to zoom in, - to zoom out and 0 for 100%,
  // read by the key as typed (Ctrl+Insert, the keypad's 0 with Num Lock off, stays Copy). Decided once the page's
  // own listeners have run: one that takes the key (Code's font size, a diagram's own zoom) keeps it.
  var mac = desktop.platform === "macos";
  function zoomOf(e) {
    if (e.altKey || e.isComposing || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
    var k = e.key;
    // macOS: the View menu answers Cmd =, - and 0 itself, and only when the page leaves them alone. It does not answer
    // them typed with Shift (= is Shift+0 on a German keyboard), so the script does; should both answer one press, the
    // app counts one step (`same_press`, zoom.rs).
    if (mac && !e.shiftKey && (k === "=" || k === "-" || k === "0")) return null;
    if (k === "=" || k === "+") return "in";
    if (k === "-" || k === "_") return "out";
    // 0 resets only as itself: with Shift it is another key (= on a German keyboard, ) on a US one).
    if (k === "0" && !e.shiftKey) return "reset";
    return null;
  }
  function zoom(change) {
    var t = core();
    if (t) t.invoke("zoom", { change: change }).catch(function () {});
  }
  window.addEventListener("keydown", function (e) {
    var change = zoomOf(e);
    if (!change || !core()) return;
    // After every listener: nothing in the window has a default for these keys to prevent.
    setTimeout(function () {
      if (!e.defaultPrevented) zoom(change);
    }, 0);
  });
  // Ctrl with the mouse wheel: a step at a time. The page's own elements come first (a diagram's canvas).
  var wheel = 0,
    stepped = 0,
    seen = 0;
  window.addEventListener(
    "wheel",
    function (e) {
      if (!e.ctrlKey || e.defaultPrevented || !core()) return;
      e.preventDefault();
      var now = Date.now();
      if (now - seen > 300) wheel = 0;
      seen = now;
      wheel += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      if (Math.abs(wheel) < 50 || now - stepped < 120) return;
      zoom(wheel < 0 ? "in" : "out");
      wheel = 0;
      stepped = now;
    },
    { passive: false }
  );

  // Whether the page draws the title bar (`page_frame`).
  function report() {
    var t = core();
    if (t) t.invoke("page_frame", { drawn: document.documentElement.hasAttribute("data-title-bar") }).catch(function () {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", report, { once: true });
  else report();
})();
