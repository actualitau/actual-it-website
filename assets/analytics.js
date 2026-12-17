/* GA4 events for actualit.com.au. Loaded on every page after the gtag.js snippet. */
(function () {
  "use strict";

  function track(name, params) {
    if (typeof window.gtag === "function") {
      window.gtag("event", name, params || {});
    }
  }

  // phone_click / email_click (delegated, capture phase so it runs before navigation)
  document.addEventListener(
    "click",
    function (e) {
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (!a) return;
      var href = (a.getAttribute("href") || "").trim();
      var lower = href.toLowerCase();
      if (lower.indexOf("tel:") === 0) {
        var digits = lower.slice(4).replace(/[^\d+]/g, "");
        if (digits === "1300792126" || digits === "+611300792126") {
          track("phone_click", { link_url: href, page_location: location.href });
        }
      } else if (lower.indexOf("mailto:") === 0) {
        track("email_click", { link_url: href.split("?")[0], page_location: location.href });
      }
    },
    true
  );

  // sign_up: Klaviyo embedded forms fire a "klaviyoForms" window event.
  window.addEventListener("klaviyoForms", function (e) {
    var d = (e && e.detail) || {};
    if (d.type === "submit") {
      track("sign_up", { method: "klaviyo", form_name: d.formName || d.formId || "klaviyo" });
    }
  });

  // sign_up: the site's own "Before you click" form (Klaviyo client API), which dispatches
  // "actualit:signup" after Klaviyo accepts the subscription.
  window.addEventListener("actualit:signup", function (e) {
    var d = (e && e.detail) || {};
    track("sign_up", { method: "klaviyo", form_name: d.form_name || "before-you-click" });
  });

  // generate_lead: fired on /thank-you, which the contact form reaches only after a successful send.
  var path = location.pathname.replace(/\.html$/, "").replace(/\/$/, "");
  if (path === "/thank-you") {
    var sent = false;
    try {
      sent = sessionStorage.getItem("ait_lead_sent") === "1";
      if (!sent) sessionStorage.setItem("ait_lead_sent", "1");
    } catch (err) {}
    if (!sent) track("generate_lead", { form_name: "contact" });
  }
})();
