// Sets the reduce-motion choice before anything is drawn. There is one theme (dark), so nothing else to pick.
(function () {
  try {
    var prefs = JSON.parse(localStorage.getItem("opendiag.coder.prefs")) || {};
    if (prefs.reduceMotion === true) document.documentElement.setAttribute("data-motion", "reduce");
  } catch (e) {
    // Storage is off or unreadable: the device's own setting is still followed.
  }
})();
