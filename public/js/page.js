(function () {
  "use strict";

  var SHOW_AFTER = 600;

  var toTop = document.getElementById("to-top");
  var reduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function scrollTo(target) {
    var behavior = reduced ? "auto" : "smooth";
    if (target) target.scrollIntoView({ behavior: behavior, block: "start" });
    else window.scrollTo({ top: 0, behavior: behavior });
  }

  if (toTop) {
    toTop.hidden = false;
    toTop.classList.add("to-top-hidden");

    function follow() {
      toTop.classList.toggle("to-top-hidden", window.scrollY < SHOW_AFTER);
    }

    window.addEventListener("scroll", follow, { passive: true });
    follow();

    toTop.addEventListener("click", function () {
      scrollTo(null);
      document.body.focus({ preventScroll: true });
    });
  }

  document.addEventListener("click", function (event) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey
    )
      return;

    var link = event.target.closest && event.target.closest('a[href^="#"]');
    if (!link) return;

    var id = link.getAttribute("href").slice(1);
    var target = id && document.getElementById(id);
    if (!target) return;

    event.preventDefault();
    scrollTo(target);
  });

  function land() {
    if (window.location.hash.length < 2) return;

    var landing = document.getElementById(window.location.hash.slice(1));
    if (!landing) return;

    scrollTo(landing);
    if (window.history.replaceState) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    }
  }

  var reopened = [];

  window.addEventListener("beforeprint", function () {
    reopened = [];
    var sections = document.querySelectorAll("details:not([open])");
    for (var index = 0; index < sections.length; index += 1) {
      sections[index].open = true;
      reopened.push(sections[index]);
    }
  });

  window.addEventListener("afterprint", function () {
    for (var index = 0; index < reopened.length; index += 1)
      reopened[index].open = false;
    reopened = [];
  });

  window.addEventListener("hashchange", land);
  land();
})();
