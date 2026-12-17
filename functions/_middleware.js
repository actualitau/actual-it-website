// Pages Functions middleware: canonical-host redirect + signed form-start cookie.
//
// 1. www.actualit.com.au -> https://actualit.com.au (301), keeping path and query.
// 2. When the contact page is served, set a signed, HttpOnly cookie recording when the
//    form was loaded. /api/contact uses it for the minimum-time spam check, and it works
//    with JavaScript disabled.

export const CANONICAL_HOST = "actualit.com.au";
export const WWW_HOST = "www.actualit.com.au";
export const FORM_TS_COOKIE = "ait_form_ts";
const CONTACT_PATHS = new Set(["/contact", "/contact/", "/contact/index.html"]);

export function wwwRedirect(requestUrl) {
  const url = new URL(requestUrl);
  if (url.hostname.toLowerCase() !== WWW_HOST) return null;
  url.protocol = "https:";
  url.hostname = CANONICAL_HOST;
  url.port = "";
  return url.toString();
}

function b64url(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function formSecret(env) {
  // Always available, so the timing check works even before RESEND_API_KEY is configured.
  // Mixing in a server-side secret stops clients forging the cookie once one is set.
  return "actualit-form-v1:" + ((env && (env.FORM_TOKEN_SECRET || env.RESEND_API_KEY)) || "");
}

export async function signFormTs(ts, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("ait-form-ts:" + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(ts)));
  return ts + "." + b64url(sig);
}

export function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export async function onRequest(context) {
  const { request, env, next } = context;
  // Test files live in the repo (the Pages output dir is the repo root); never serve them.
  const pathname = new URL(request.url).pathname;
  if (pathname === "/tests" || pathname.startsWith("/tests/")) {
    const notFound = await next("/404.html").catch(() => null);
    return new Response(notFound ? notFound.body : "Not found", {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" },
    });
  }

  const target = wwwRedirect(request.url);
  if (target) {
    return new Response(null, {
      status: 301,
      headers: { Location: target, "Cache-Control": "no-store" },
    });
  }

  const response = await next();

  const url = new URL(request.url);
  const secret = formSecret(env);
  if (
    request.method === "GET" &&
    CONTACT_PATHS.has(url.pathname) &&
    response.status === 200 &&
    secret
  ) {
    const value = await signFormTs(Math.floor(Date.now() / 1000), secret);
    const out = new Response(response.body, response);
    out.headers.append(
      "Set-Cookie",
      FORM_TS_COOKIE + "=" + value + "; Max-Age=7200; Path=/; Secure; HttpOnly; SameSite=Lax"
    );
    out.headers.set("Cache-Control", "no-store");
    return out;
  }

  return response;
}
