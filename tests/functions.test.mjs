import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { wwwRedirect, onRequest as middleware, signFormTs, formSecret } from "../functions/_middleware.js";
import * as contact from "../functions/api/contact.js";
import { checkFormTs } from "../functions/api/contact.js";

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
