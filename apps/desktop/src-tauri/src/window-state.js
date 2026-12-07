// The window's state as the app pushes it (`push_window_state`, lib.rs; docs/DESKTOP.md §3.1), in every page's top
// frame: the zoom, whether the window is full screen or maximised, and the room the macOS traffic lights take at the
// left of the title row, in the page's px. The app calls `__ensembleWindowState` when the page starts, when it has
// loaded, and whenever one of these changes; the page reads them from here and never asks the window itself.
(function () {
  if (window.top !== window) return;
  function desktop() {
    return window.__ENSEMBLE_DESKTOP__ || (window.__ENSEMBLE_DESKTOP__ = {});
  }
  var current = null;
  var waiting = null;
  function apply() {
    var root = document.documentElement;
    if (!root) return false;
    root.style.setProperty("--window-zoom", String(current.zoom / 100));
    root.style.setProperty("--title-room", current.room + "px");
    // macOS: full screen hides the traffic lights, and the room kept for them goes too (window-frame.css). Windows and
    // Linux keep the window's buttons over the top in full screen, so their title row stays.
    if (current.fullscreen && desktop().titleBar === "overlay") root.setAttribute("data-window-fullscreen", "");
    else root.removeAttribute("data-window-fullscreen");
    return true;
  }
  window.__ensembleWindowState = function (state) {
    if (!state || typeof state.zoom !== "number" || typeof state.room !== "number") return;
    current = { zoom: state.zoom, fullscreen: state.fullscreen === true, maximized: state.maximized === true, room: state.room };
    var d = desktop();
    d.zoom = current.zoom;
    d.fullscreen = current.fullscreen;
    d.maximized = current.maximized;
    if (!apply() && !waiting) {
      // At the very start of a page <html> is not there yet.
      waiting = new MutationObserver(function () {
        if (apply()) {
          waiting.disconnect();
          waiting = null;
        }
      });
      waiting.observe(document, { childList: true });
    }
    window.dispatchEvent(new CustomEvent("ensemble:window", { detail: { zoom: current.zoom, fullscreen: current.fullscreen, maximized: current.maximized } }));
  };
})();
