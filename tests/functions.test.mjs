import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { wwwRedirect, onRequest as middleware, signFormTs, formSecret } from "../functions/_middleware.js";
import * as contact from "../functions/api/contact.js";
import { checkFormTs } from "../functions/api/contact.js";
import { onRequestGet as contactConfig } from "../functions/api/contact-config.js";
import * as byc from "../functions/api/before-you-click.js";
import {
  allowedTurnstileHostname,
  turnstileEnabled,
  verifyTurnstile,
} from "../functions/_turnstile.js";

test("www redirect keeps path and query, forces https", () => {
  assert.equal(wwwRedirect("https://www.actualit.com.au/contact/?a=1&b=two"), "https://actualit.com.au/contact/?a=1&b=two");
  assert.equal(wwwRedirect("http://www.actualit.com.au/services/seo"), "https://actualit.com.au/services/seo");
  assert.equal(wwwRedirect("https://WWW.actualit.com.au/"), "https://actualit.com.au/");
  assert.equal(wwwRedirect("https://actualit.com.au/contact/"), null);
  assert.equal(wwwRedirect("https://feat-ga4-contact-form.actual-it-website.pages.dev/"), null);
  assert.equal(wwwRedirect("https://www.actualit.com.au.evil.example/"), null);
});

test("middleware returns 301 for www", async () => {
  const res = await middleware({ request: new Request("https://www.actualit.com.au/about/?x=1"), env: {}, next: async () => new Response("x") });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://actualit.com.au/about/?x=1");
});

test("middleware sets signed form cookie on contact page only", async () => {
  const res = await middleware({ request: new Request("https://actualit.com.au/contact/"), env: {}, next: async () => new Response("page") });
  assert.match(res.headers.get("set-cookie") || "", /^ait_form_ts=\d+\.[\w-]+; Max-Age=7200; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  const home = await middleware({ request: new Request("https://actualit.com.au/"), env: {}, next: async () => new Response("page") });
  assert.equal(home.headers.get("set-cookie"), null);
});

function post(fields, { cookie, ip = "1.2.3.4" } = {}) {
  const headers = { "content-type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip };
  if (cookie) headers.cookie = cookie;
  return new Request("https://actualit.com.au/api/contact", { method: "POST", headers, body: new URLSearchParams(fields) });
}
async function agedCookie(env, secondsAgo) {
  return "ait_form_ts=" + (await signFormTs(Math.floor(Date.now() / 1000) - secondsAgo, formSecret(env)));
}

test("timing check", async () => {
  const env = {};
  const now = Math.floor(Date.now() / 1000);
  assert.equal(await checkFormTs((await signFormTs(now - 10, formSecret(env))), formSecret(env), now), "ok");
  assert.equal(await checkFormTs((await signFormTs(now - 1, formSecret(env))), formSecret(env), now), "too_fast");
  assert.equal(await checkFormTs((await signFormTs(now - 10, "other")), formSecret(env), now), "missing");
  assert.equal(await checkFormTs(null, formSecret(env), now), "missing");
});

test("honeypot pretends success and sends nothing", async () => {
  let called = false;
  const orig = globalThis.fetch; globalThis.fetch = async () => { called = true; return new Response(""); };
  const res = await contact.onRequest({ request: post({ name: "Bot", email: "b@example.com", message: "spam", company_website: "http://x" }), env: { RESEND_API_KEY: "k" } });
  globalThis.fetch = orig;
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/thank-you");
  assert.equal(called, false);
});

test("missing key fails gracefully", async () => {
  const res = await contact.onRequest({ request: post({ name: "A", email: "a@example.com", message: "hi" }, { cookie: await agedCookie({}, 10), ip: "9.9.9.1" }), env: {} });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /isn't available right now/);
});

test("too fast and missing cookie rejected", async () => {
  const env = { RESEND_API_KEY: "k" };
  let res = await contact.onRequest({ request: post({ name: "A", email: "a@example.com", message: "hi" }, { cookie: await agedCookie(env, 0), ip: "9.9.9.2" }), env });
  assert.equal(res.status, 400);
  res = await contact.onRequest({ request: post({ name: "A", email: "a@example.com", message: "hi" }, { ip: "9.9.9.3" }), env });
  assert.equal(res.status, 400);
});

test("invalid fields rejected", async () => {
  const env = { RESEND_API_KEY: "k" };
  const res = await contact.onRequest({ request: post({ name: "A", email: "not-an-email", message: "hi" }, { cookie: await agedCookie(env, 10), ip: "9.9.9.4" }), env });
  assert.equal(res.status, 400);
});

test("valid submit sends via Resend and redirects", async () => {
  const env = { RESEND_API_KEY: "k" };
  let sent;
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent = { url, body: JSON.parse(init.body), auth: init.headers.Authorization }; return Response.json({ id: "test-id" }); };
  const res = await contact.onRequest({ request: post({ name: "<b>Jo</b>", email: "jo@example.com", message: "Hi & <script>x</script>\nline2" }, { cookie: await agedCookie(env, 10), ip: "9.9.9.5" }), env });
  globalThis.fetch = orig;
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/thank-you");
  assert.equal(sent.url, "https://api.resend.com/emails");
  assert.deepEqual(sent.body.to, ["david@actualit.com.au"]);
  assert.equal(sent.body.reply_to, "jo@example.com");
  assert.match(sent.body.from, /no-reply@outreach\.actualit\.com\.au/);
  assert.ok(sent.body.html.includes("&lt;b&gt;Jo&lt;/b&gt;"));
  assert.ok(sent.body.html.includes("Hi &amp; &lt;script&gt;x&lt;/script&gt;<br>line2"));
  const sig = readFileSync("/workspace/logo/signature.html", "utf8");
  assert.ok(sent.body.html.includes(sig), "signature copied exactly");
  assert.ok(sent.body.html.trimEnd().endsWith("</body></html>"));
  assert.ok(sent.body.html.indexOf(sig) > sent.body.html.indexOf("line2"), "signature at end");
});

test("rate limit after 5 per IP", async () => {
  const env = {};
  const cookie = await agedCookie(env, 10);
  let last;
  for (let i = 0; i < 6; i++) last = await contact.onRequest({ request: post({ name: "A", email: "a@example.com", message: "hi" }, { cookie, ip: "8.8.8.8" }), env });
  assert.equal(last.status, 429);
});

test("GET not allowed", async () => {
  const res = await contact.onRequest({ request: new Request("https://actualit.com.au/api/contact"), env: {} });
  assert.equal(res.status, 405);
});

test("middleware returns 404 for /tests/*", async () => {
  for (const path of ["/tests/functions.test.mjs", "/tests", "/tests/"]) {
    let served = false;
    const res = await middleware({ request: new Request("https://actualit.com.au" + path), env: {}, next: async () => { served = true; return new Response("secret", { status: 200 }); } });
    assert.equal(res.status, 404, path);
  }
});

const TURNSTILE_ENV = { TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key", RESEND_API_KEY: "k" };

function mockFetch(handler) {
  const orig = globalThis.fetch;
  globalThis.fetch = handler;
  return () => { globalThis.fetch = orig; };
}

test("turnstile hostname allowlist covers production and Pages previews", () => {
  assert.equal(allowedTurnstileHostname("actualit.com.au"), true);
  assert.equal(allowedTurnstileHostname("www.actualit.com.au"), true);
  assert.equal(allowedTurnstileHostname("WWW.actualit.com.au"), true);
  assert.equal(allowedTurnstileHostname("actual-it-website.pages.dev"), true);
  assert.equal(allowedTurnstileHostname("feat-turnstile.actual-it-website.pages.dev"), true);
  assert.equal(allowedTurnstileHostname("abc123.actual-it-website.pages.dev"), true);
  assert.equal(allowedTurnstileHostname("evil.example"), false);
  assert.equal(allowedTurnstileHostname("actualit.com.au.evil.example"), false);
  assert.equal(allowedTurnstileHostname("pages.dev"), false);
  assert.equal(allowedTurnstileHostname("other-project.pages.dev"), false);
  assert.equal(allowedTurnstileHostname("localhost"), false);
  assert.equal(allowedTurnstileHostname(""), false);
});

test("turnstile is enabled only when both existing key names are set", () => {
  assert.equal(turnstileEnabled({}), false);
  assert.equal(turnstileEnabled({ TURNSTILE_SITE_KEY: "site-key" }), false);
  assert.equal(turnstileEnabled({ TURNSTILE_SECRET_KEY: "secret-key" }), false);
  assert.equal(turnstileEnabled({ TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" }), true);
});

test("contact-config returns the site key only when both Turnstile keys are set", async () => {
  let res = await contactConfig({ env: {} });
  assert.deepEqual(await res.json(), { turnstileSiteKey: null });
  res = await contactConfig({ env: { TURNSTILE_SITE_KEY: "site-key" } });
  assert.deepEqual(await res.json(), { turnstileSiteKey: null });
  res = await contactConfig({ env: TURNSTILE_ENV });
  assert.deepEqual(await res.json(), { turnstileSiteKey: "site-key" });
});

test("verifyTurnstile requires success, matching action, and an allowed hostname", async () => {
  const restore = mockFetch(async (url, init) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = new URLSearchParams(init.body);
    assert.equal(body.get("secret"), "secret-key");
    assert.equal(body.get("response"), "tok");
    assert.equal(body.get("remoteip"), "1.2.3.4");
    return Response.json({ success: true, action: "contact", hostname: "actualit.com.au" });
  });
  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "tok", ip: "1.2.3.4", action: "contact" }), true);
  restore();

  const restoreBadHost = mockFetch(async () => Response.json({ success: true, action: "contact", hostname: "evil.example" }));
  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "tok", ip: "1.2.3.4", action: "contact" }), false);
  restoreBadHost();

  const restoreBadAction = mockFetch(async () => Response.json({ success: true, action: "signup", hostname: "actualit.com.au" }));
  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "tok", ip: "1.2.3.4", action: "contact" }), false);
  restoreBadAction();

  const restoreFail = mockFetch(async () => Response.json({ success: false, "error-codes": ["invalid-input-response"] }));
  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "tok", ip: "1.2.3.4", action: "contact" }), false);
  restoreFail();

  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "", ip: "1.2.3.4", action: "contact" }), false);
  assert.equal(await verifyTurnstile({ secret: "secret-key", token: "x".repeat(2049), ip: "1.2.3.4", action: "contact" }), false);
});

test("contact skips Turnstile when keys are not configured", async () => {
  const env = { RESEND_API_KEY: "k" };
  let sent = false;
  const restore = mockFetch(async (url) => {
    sent = String(url).includes("api.resend.com");
    return Response.json({ id: "test-id" });
  });
  const res = await contact.onRequest({
    request: post({ name: "A", email: "a@example.com", message: "hi" }, { cookie: await agedCookie(env, 10), ip: "9.9.9.6" }),
    env,
  });
  restore();
  assert.equal(res.status, 303);
  assert.equal(sent, true);
});

test("contact rejects missing or failed Turnstile when keys are configured", async () => {
  const cookie = await agedCookie(TURNSTILE_ENV, 10);
  let calledSiteverify = false;
  const restore = mockFetch(async (url) => {
    if (String(url).includes("siteverify")) {
      calledSiteverify = true;
      return Response.json({ success: false });
    }
    throw new Error("resend should not be called");
  });
  let res = await contact.onRequest({
    request: post({ name: "A", email: "a@example.com", message: "hi" }, { cookie, ip: "9.9.9.7" }),
    env: TURNSTILE_ENV,
  });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /spam check didn't pass/);
  assert.equal(calledSiteverify, false);

  res = await contact.onRequest({
    request: post({ name: "A", email: "a@example.com", message: "hi", "cf-turnstile-response": "bad" }, { cookie, ip: "9.9.9.8" }),
    env: TURNSTILE_ENV,
  });
  restore();
  assert.equal(res.status, 400);
  assert.equal(calledSiteverify, true);
});

test("contact accepts a valid Turnstile token from an allowed hostname", async () => {
  const cookie = await agedCookie(TURNSTILE_ENV, 10);
  let sent;
  const restore = mockFetch(async (url, init) => {
    if (String(url).includes("siteverify")) {
      return Response.json({ success: true, action: "contact", hostname: "www.actualit.com.au" });
    }
    sent = { url, body: JSON.parse(init.body) };
    return Response.json({ id: "test-id" });
  });
  const res = await contact.onRequest({
    request: post({ name: "A", email: "a@example.com", message: "hi", "cf-turnstile-response": "good" }, { cookie, ip: "9.9.9.9" }),
    env: TURNSTILE_ENV,
  });
  restore();
  assert.equal(res.status, 303);
  assert.equal(sent.url, "https://api.resend.com/emails");
});

test("contact rejects a Turnstile token issued for another hostname", async () => {
  const cookie = await agedCookie(TURNSTILE_ENV, 10);
  const restore = mockFetch(async (url) => {
    if (String(url).includes("siteverify")) {
      return Response.json({ success: true, action: "contact", hostname: "evil.example" });
    }
    throw new Error("resend should not be called");
  });
  const res = await contact.onRequest({
    request: post({ name: "A", email: "a@example.com", message: "hi", "cf-turnstile-response": "good" }, { cookie, ip: "9.9.9.10" }),
    env: TURNSTILE_ENV,
  });
  restore();
  assert.equal(res.status, 400);
});

function bycRequest(body, { ip = "3.3.3.3" } = {}) {
  return new Request("https://actualit.com.au/api/before-you-click", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify(body),
  });
}

const BYC_OK = {
  first_name: "Jo",
  email: "jo@example.com",
  business_name: "Jo Co",
  consent: true,
  company_url: "",
  custom_source: "https://actualit.com.au/before-you-click?utm_source=print",
  properties: { signup_source: "before-you-click-page", utm_source: "print" },
};

test("before-you-click honeypot pretends success and does not call Klaviyo", async () => {
  let called = false;
  const restore = mockFetch(async () => { called = true; return new Response("", { status: 202 }); });
  const res = await byc.onRequest({ request: bycRequest({ ...BYC_OK, company_url: "http://spam.example" }), env: {} });
  restore();
  assert.equal(res.status, 202);
  assert.equal(called, false);
});

test("before-you-click rejects missing consent or invalid email", async () => {
  let res = await byc.onRequest({ request: bycRequest({ ...BYC_OK, consent: false }, { ip: "3.3.3.4" }), env: {} });
  assert.equal(res.status, 400);
  res = await byc.onRequest({ request: bycRequest({ ...BYC_OK, email: "not-an-email" }, { ip: "3.3.3.5" }), env: {} });
  assert.equal(res.status, 400);
});

test("before-you-click forwards consenting signups to Klaviyo when Turnstile is off", async () => {
  let sent;
  const restore = mockFetch(async (url, init) => {
    sent = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
    return new Response(null, { status: 202 });
  });
  const res = await byc.onRequest({ request: bycRequest(BYC_OK, { ip: "3.3.3.6" }), env: {} });
  restore();
  assert.equal(res.status, 202);
  assert.match(sent.url, /^https:\/\/a\.klaviyo\.com\/client\/subscriptions\/\?company_id=Rx6bdc$/);
  assert.equal(sent.headers.revision, "2026-10-15");
  assert.equal(sent.body.data.attributes.profile.data.attributes.email, "jo@example.com");
  assert.equal(sent.body.data.attributes.profile.data.attributes.first_name, "Jo");
  assert.equal(sent.body.data.attributes.profile.data.attributes.organization, "Jo Co");
  assert.equal(sent.body.data.attributes.profile.data.attributes.subscriptions.email.marketing.consent, "SUBSCRIBED");
  assert.equal(sent.body.data.attributes.profile.data.attributes.properties.signup_source, "before-you-click-page");
  assert.equal(sent.body.data.attributes.profile.data.attributes.properties.utm_source, "print");
  assert.equal(sent.body.data.attributes.custom_source, BYC_OK.custom_source);
  assert.equal(sent.body.data.relationships.list.data.id, "UNT6Te");
});

test("before-you-click requires Turnstile when keys are configured", async () => {
  let calledKlaviyo = false;
  const restore = mockFetch(async (url) => {
    if (String(url).includes("klaviyo.com")) calledKlaviyo = true;
    if (String(url).includes("siteverify")) return Response.json({ success: true, action: "signup", hostname: "actualit.com.au" });
    return new Response(null, { status: 202 });
  });
  let res = await byc.onRequest({ request: bycRequest(BYC_OK, { ip: "3.3.3.7" }), env: TURNSTILE_ENV });
  assert.equal(res.status, 400);
  assert.equal(calledKlaviyo, false);

  res = await byc.onRequest({
    request: bycRequest({ ...BYC_OK, "cf-turnstile-response": "good" }, { ip: "3.3.3.8" }),
    env: TURNSTILE_ENV,
  });
  restore();
  assert.equal(res.status, 202);
  assert.equal(calledKlaviyo, true);
});

test("before-you-click rejects Turnstile tokens from disallowed hostnames", async () => {
  const restore = mockFetch(async (url) => {
    if (String(url).includes("siteverify")) {
      return Response.json({ success: true, action: "signup", hostname: "evil.example" });
    }
    throw new Error("klaviyo should not be called");
  });
  const res = await byc.onRequest({
    request: bycRequest({ ...BYC_OK, "cf-turnstile-response": "good" }, { ip: "3.3.3.9" }),
    env: TURNSTILE_ENV,
  });
  restore();
  assert.equal(res.status, 400);
});

test("before-you-click GET is not allowed", async () => {
  const res = await byc.onRequest({ request: new Request("https://actualit.com.au/api/before-you-click"), env: {} });
  assert.equal(res.status, 405);
});
