(function () {
  var form = document.getElementById("byc-form");
  if (!form) return;

  var formWrap = document.getElementById("byc-form-wrap");
  var success = document.getElementById("byc-success");
  var submitBtn = document.getElementById("byc-submit");
  var firstName = document.getElementById("byc-first-name");
  var email = document.getElementById("byc-email");
  var business = document.getElementById("byc-business");
  var consent = document.getElementById("byc-consent");
  var honeypot = document.getElementById("byc-company-url");
  var firstNameError = document.getElementById("byc-first-name-error");
  var emailError = document.getElementById("byc-email-error");
  var consentError = document.getElementById("byc-consent-error");
  var serverError = document.getElementById("byc-server-error");
  var sending = false;

  var UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];

  function setError(input, errorEl, message) {
    if (message) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", errorEl.id);
      errorEl.textContent = message;
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
      errorEl.textContent = "";
    }
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function pageUrl() {
    var url = window.location.origin + window.location.pathname + window.location.search;
    return url.slice(0, 240);
  }

  function profileProperties() {
    var params = new URLSearchParams(window.location.search);
    var properties = { signup_source: "before-you-click-page" };
    UTM_KEYS.forEach(function (key) {
      var value = params.get(key);
      if (value && value.trim()) properties[key] = value.trim().slice(0, 200);
    });
    return properties;
  }

  function showSuccess() {
    formWrap.hidden = true;
    success.hidden = false;
    success.focus();
  }

  function showServerError() {
    var link = document.createElement("a");
    link.href = "tel:1300792126";
    link.textContent = "1300 792 126";
    serverError.textContent = "Something went wrong on our end. Please try again, or call ";
    serverError.appendChild(link);
    serverError.appendChild(document.createTextNode("."));
    form.setAttribute("aria-describedby", "byc-server-error");
    serverError.focus();
  }

  [firstName, email, consent].forEach(function (input) {
    input.addEventListener("input", function () {
      var errorEl = document.getElementById(input.getAttribute("aria-describedby") || "");
      if (errorEl) setError(input, errorEl, "");
    });
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (sending) return;

    serverError.textContent = "";
    form.removeAttribute("aria-describedby");

    var nameValue = firstName.value.trim();
    var emailValue = email.value.trim();
    var businessValue = business.value.trim();
    var firstInvalid = null;

    if (!nameValue) {
      setError(firstName, firstNameError, "Please add your first name.");
      firstInvalid = firstInvalid || firstName;
    } else {
      setError(firstName, firstNameError, "");
    }

    if (!validEmail(emailValue)) {
      setError(email, emailError, "That email doesn't look right. Can you check it?");
      firstInvalid = firstInvalid || email;
    } else {
      setError(email, emailError, "");
    }

    if (!consent.checked) {
      setError(consent, consentError, "Tick the box so we know it's OK to email you.");
      firstInvalid = firstInvalid || consent;
    } else {
      setError(consent, consentError, "");
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    if (honeypot && honeypot.value) {
      showSuccess();
      return;
    }

    var attributes = {
      email: emailValue,
      first_name: nameValue,
      properties: profileProperties(),
      subscriptions: {
        email: {
          marketing: {
            consent: "SUBSCRIBED"
          }
        }
      }
    };
    if (businessValue) attributes.organization = businessValue;

    var payload = {
      data: {
        type: "subscription",
        attributes: {
          custom_source: pageUrl(),
          profile: {
            data: {
              type: "profile",
              attributes: attributes
            }
          }
        },
        relationships: {
          list: {
            data: {
              type: "list",
              id: "UNT6Te"
            }
          }
        }
      }
    };

    sending = true;
    submitBtn.setAttribute("aria-disabled", "true");
    submitBtn.textContent = "Sending...";
    form.setAttribute("aria-busy", "true");

    var timeout = typeof AbortSignal !== "undefined" && AbortSignal.timeout
      ? AbortSignal.timeout(20000)
      : undefined;

    fetch("https://a.klaviyo.com/client/subscriptions/?company_id=Rx6bdc", {
      method: "POST",
      headers: {
        "revision": "2026-10-15",
        "content-type": "application/vnd.api+json",
        "accept": "application/vnd.api+json"
      },
      body: JSON.stringify(payload),
      signal: timeout
    }).then(function (response) {
      if (response.status === 202) {
        showSuccess();
        try {
          window.dispatchEvent(new CustomEvent("actualit:signup", { detail: { form_name: "before-you-click" } }));
        } catch (e) {}
        return;
      }
      showServerError();
    }).catch(function () {
      showServerError();
    }).then(function () {
      sending = false;
      form.removeAttribute("aria-busy");
      if (!success.hidden) return;
      submitBtn.removeAttribute("aria-disabled");
      submitBtn.textContent = "Send me the cheat sheet";
    });
  });
})();
