/* The Meta Pixel for the scorecard's static pages. The pixel ID and the consent mode come from the server.
   Pages call window.wgcPixel.track(...) at any time; events wait until the pixel is allowed to load.
   Nothing personal is sent: no form values, automatic collection is off, and private ids are taken out of the address
   before the pixel reads it. */
(function () {
  var CONSENT_KEY = "wgc_analytics_consent"; /* the same choice name www.wgcpayments.com uses */
  var PRIVATE_PARAMS = ["transfer_id", "transfer", "transferId", "id", "org", "group", "lead"];
  var query = new URLSearchParams(location.search);
  /* Invited board and team members aren't ad traffic, and a follow-up email link needs its ?lead= to stay put. */
  var skip = ["as", "org", "lead"].some(function (k) { return query.has(k); });
  var queue = [], pixelId = "", live = false, denied = false;

  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }

  function send(ev) {
    var mark = ev.once ? "wgcPixel:" + ev.once : "";
    if (mark && read(mark)) return;
    window.fbq(ev.custom ? "trackCustom" : "track", ev.name, ev.params, ev.eventId ? { eventID: ev.eventId } : undefined);
    if (mark) write(mark, "1");
  }

  function scrubAddress() {
    var url = new URL(location.href), changed = false;
    PRIVATE_PARAMS.forEach(function (k) { if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; } });
    if (changed) history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  function load() {
    if (live) return;
    live = true;
    scrubAddress();
    (function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n;
      n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
      t = b.createElement(e); t.async = true; t.src = v;
      s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
    })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
    window.fbq("set", "autoConfig", false, pixelId); /* no automatic button or form collection */
    window.fbq("init", pixelId);
    window.fbq("track", "PageView");
    queue.splice(0).forEach(send);
  }

  function note(text, buttons) {
    var box = document.createElement("div");
    box.className = "pixel-note";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Cookie choice");
    var p = document.createElement("p");
    p.textContent = text;
    box.appendChild(p);
    buttons.forEach(function (b) {
      var el = document.createElement("button");
      el.type = "button";
      el.className = "small" + (b.plain ? " secondary" : "");
      el.textContent = b.label;
      el.addEventListener("click", function () { box.remove(); document.body.style.paddingBottom = ""; b.run(); });
      box.appendChild(el);
    });
    document.body.appendChild(box);
    document.body.style.paddingBottom = box.offsetHeight + "px";
  }

  function accept() { write(CONSENT_KEY, "granted"); load(); }
  function decline() {
    write(CONSENT_KEY, "denied");
    denied = true;
    queue.length = 0;
    if (live) window.fbq("consent", "revoke");
  }

  window.wgcPixel = {
    track: function (name, params, opts) {
      if (skip || denied) return;
      var o = opts || {};
      var ev = { name: name, params: params || {}, eventId: o.eventId, once: o.once, custom: !!o.custom };
      if (live) send(ev); else queue.push(ev);
    },
  };

  if (skip) return;
  fetch("/api/scorecard/config", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (cfg) {
      if (!cfg || !cfg.metaPixelId) { denied = true; queue.length = 0; return; }
      pixelId = cfg.metaPixelId;
      var choice = read(CONSENT_KEY);
      if (choice === "denied") { decline(); return; }
      if (choice === "granted") { load(); return; }
      if (cfg.pixelConsent === "optout") {
        if (navigator.globalPrivacyControl) { denied = true; queue.length = 0; return; }
        load();
        note("We use the Meta Pixel to measure our ads.", [{ label: "OK", run: accept }, { label: "Turn off", plain: true, run: decline }]);
        return;
      }
      note("We use analytics cookies to measure our ads. We won't turn them on until you say it's okay.", [
        { label: "Accept", run: accept },
        { label: "Decline", plain: true, run: decline },
      ]);
    })
    .catch(function () {});
})();
