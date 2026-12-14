// Sets the theme and the motion choice before anything is drawn. Same rules as packages/ui/src/theme.ts.
(function () {
  var root = document.documentElement;
  var choice = null;
  var prefs = {};
  try {
    choice = localStorage.getItem("opendiag.theme");
    prefs = JSON.parse(localStorage.getItem("opendiag.coder.prefs")) || {};
  } catch (e) {
    // Storage is off or unreadable: follow the device.
  }
  if ((choice !== "light" && choice !== "dark") || prefs.systemTheme === choice) choice = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  root.setAttribute("data-theme", choice);
  if (prefs.reduceMotion === true) root.setAttribute("data-motion", "reduce");
  var bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.setAttribute("content", choice === "light" ? "#f3f4f6" : "#0b0e13");
})();
