/* Light or dark, the same on the website, the help and the web app. It follows
   the device until someone presses the sun or moon ([data-theme-toggle]).
   Runs before the first paint, so a page never flashes the wrong one.

   The choice is kept in this browser's storage, not a cookie (privacy.html
   says there are none). The website and the web app are different addresses,
   which can't read each other's storage, so a link from one to the other
   carries the choice, and it's taken out of the address on arrival. */
(function () {
  var KEY = "church-slides.theme";
  var HOSTS = ["churchslides.app", "app.churchslides.app"];
  var root = document.documentElement;
  var device = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var memory = null; // Storage can be off: it still works on this page.

  function valid(v) {
    return v === "light" || v === "dark" ? v : null;
  }
  function choice() {
    try {
      return valid(localStorage.getItem(KEY));
    } catch (_) {
      return memory;
    }
  }
  function keep(v) {
    memory = valid(v);
    try {
      if (memory) localStorage.setItem(KEY, memory);
      else localStorage.removeItem(KEY);
    } catch (_) {
      /* Kept in memory. */
    }
  }
  function deviceTheme() {
    return !device || device.matches ? "dark" : "light";
  }
  function apply() {
    var theme = choice() || deviceTheme();
    root.classList.toggle("dark", theme === "dark");
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme; // Before the styles arrive, too.
    var bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.setAttribute("content", theme === "dark" ? "#0d0c11" : "#ffffff");
  }

  // Arriving from the other address.
  try {
    var here = new URL(location.href);
    var carried = here.searchParams.get("theme");
    if (carried !== null) {
      keep(carried);
      here.searchParams.delete("theme");
      history.replaceState(history.state, "", here.href);
    }
  } catch (_) {
    /* An old browser: it follows the device. */
  }
  apply();

  document.addEventListener("click", function (e) {
    var at = e.target instanceof Element ? e.target : null;
    if (!at) return;
    if (at.closest("[data-theme-toggle]")) {
      var next = root.classList.contains("dark") ? "light" : "dark";
      // Back to what the device says is back to following it.
      keep(next === deviceTheme() ? null : next);
      apply();
      return;
    }
    carry(at.closest("a[href]"));
  }, true);
  // A middle click opens a new tab without a "click".
  document.addEventListener("auxclick", function (e) {
    if (e.target instanceof Element) carry(e.target.closest("a[href]"));
  }, true);

  function ours(url) {
    if (HOSTS.indexOf(location.hostname) >= 0) return HOSTS.indexOf(url.hostname) >= 0;
    return location.hostname === "localhost" && url.hostname === "localhost";
  }
  function carry(link) {
    if (!link || !/^https?:/.test(link.href)) return;
    var url = new URL(link.href);
    if (url.origin === location.origin || !ours(url)) return;
    url.searchParams.set("theme", choice() || "auto");
    link.href = url.href;
  }

  // Changed on the device, in another tab, or on the page Back returns from.
  if (device && device.addEventListener) device.addEventListener("change", apply);
  window.addEventListener("storage", apply);
  window.addEventListener("pageshow", apply);
  document.addEventListener("DOMContentLoaded", apply);

  // From one of our pages to another, the words fade (shell.css). Browsers
  // without that fade, or that skip it this time, fade the new words in.
  function arrive(e) {
    if (e && e.viewTransition) return;
    var came = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
    if (!came || came.type === "reload" || document.referrer.indexOf(location.origin + "/") !== 0) return;
    root.classList.add("cs-arrive");
    setTimeout(function () {
      root.classList.remove("cs-arrive");
    }, 400);
  }
  // While it fades, the browser gives presses to nobody. So a press ends the
  // fade, and goes to what was under it.
  function pressThrough(e) {
    var fade = e.viewTransition;
    if (!fade) return;
    var press = null;
    function down() {
      fade.skipTransition();
    }
    function click(c) {
      if (c.target !== root) return;
      c.stopPropagation();
      press = c;
    }
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("click", click, true);
    function over() {
      window.removeEventListener("pointerdown", down, true);
      // A finger or button still down lets go a moment after the fade ends.
      setTimeout(function () {
        window.removeEventListener("click", late, true);
      }, 1000);
      window.removeEventListener("click", click, true);
      window.addEventListener("click", late, true);
      if (press) send(press);
    }
    function late(c) {
      if (c.target !== root) return;
      window.removeEventListener("click", late, true);
      send(c);
    }
    function send(c) {
      var on = document.elementFromPoint(c.clientX, c.clientY);
      if (!on || on === root) return;
      var field = on.closest("input, button, a, summary");
      if (field) field.focus({ preventScroll: true });
      on.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true, cancelable: true, clientX: c.clientX, clientY: c.clientY,
          ctrlKey: c.ctrlKey, metaKey: c.metaKey, shiftKey: c.shiftKey, altKey: c.altKey,
        }),
      );
    }
    fade.finished.then(over, over);
  }
  window.addEventListener("pagereveal", pressThrough);
  if ("onpagereveal" in window) window.addEventListener("pagereveal", arrive);
  else arrive();

  // Fetch the help pages this one links to while nothing else is happening, so
  // opening one doesn't wait for the internet. They're small (about 7 KB each),
  // and kept for a few minutes (_headers).
  window.addEventListener("load", function () {
    if (!window.fetch || (navigator.connection && navigator.connection.saveData)) return;
    var links = document.querySelectorAll('a[href^="/docs/"]');
    var pages = [];
    [].forEach.call(links, function (a) {
      var page = a.pathname;
      if (page !== location.pathname && /\/$/.test(page) && pages.indexOf(page) < 0) pages.push(page);
    });
    setTimeout(function next() {
      var page = pages.shift();
      if (page) fetch(page, { priority: "low" }).then(function (r) { return r.text(); }).then(next, function () {});
    }, 300);
  });
  // And the first picture of a help page someone is about to open.
  function picture(e) {
    var link = e.target instanceof Element && e.target.closest('a[href^="/docs/"]');
    if (!link || link.pathname === location.pathname || link.dataset.ready) return;
    link.dataset.ready = "1";
    fetch(link.pathname).then(function (r) { return r.text(); }).then(function (page) {
      var found = page.match(/src="(\/docs\/[^"]+\.webp)"/);
      if (found) new Image().src = found[1];
    }, function () {});
  }
  document.addEventListener("pointerover", picture, { passive: true });
  document.addEventListener("touchstart", picture, { passive: true });

  // A picture still on its way holds its place in grey, then fades in (shell.css).
  document.addEventListener("DOMContentLoaded", function () {
    [].forEach.call(document.querySelectorAll("main img[width]"), function (img) {
      if (img.complete) return;
      img.classList.add("cs-loading");
      function done() {
        img.classList.remove("cs-loading");
        img.classList.add("cs-loaded");
      }
      img.addEventListener("load", done);
      img.addEventListener("error", done);
    });
  });
})();
