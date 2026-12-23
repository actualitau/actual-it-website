/* Contact page: optional Cloudflare Turnstile widget.
   Does nothing unless TURNSTILE_SITE_KEY (and TURNSTILE_SECRET_KEY) are set on the Pages project. */
(function () {
  "use strict";
  var form = document.getElementById("contact-form");
  var slot = document.getElementById("cf-turnstile-slot");
  if (!form || !slot || !window.fetch) return;
  fetch("/api/contact-config", { credentials: "same-origin" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (cfg) {
      if (!cfg || !cfg.turnstileSiteKey) return;
      var widget = document.createElement("div");
      widget.className = "cf-turnstile";
      widget.setAttribute("data-sitekey", cfg.turnstileSiteKey);
      widget.setAttribute("data-action", "contact");
      slot.appendChild(widget);
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
      s.async = true;
      s.defer = true;
      document.head.appendChild(s);
    })
    .catch(function () {});
})();
