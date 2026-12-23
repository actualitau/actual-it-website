// Shared Cloudflare Turnstile helpers for Pages Functions.
// Underscore prefix keeps this file off the public URL map.
//
// Env vars (existing names, reused):
//   TURNSTILE_SITE_KEY    public site key
//   TURNSTILE_SECRET_KEY  secret used for siteverify
// Verification runs only when both are set, matching the current contact-form behaviour.

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const PAGES_HOST = "actual-it-website.pages.dev";
const PRODUCTION_HOSTS = new Set(["actualit.com.au", "www.actualit.com.au"]);
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function turnstileEnabled(env) {
  return !!(env && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
}

export function allowedTurnstileHostname(hostname) {
  if (typeof hostname !== "string") return false;
  const host = hostname.trim().toLowerCase();
  if (!host || host.length > 253) return false;
  if (PRODUCTION_HOSTS.has(host)) return true;
  if (host === PAGES_HOST) return true;
  if (!host.endsWith("." + PAGES_HOST)) return false;
  const prefix = host.slice(0, -(PAGES_HOST.length + 1));
  if (!prefix) return false;
  return prefix.split(".").every((label) => HOST_LABEL.test(label));
}

export async function verifyTurnstile({ secret, token, ip, action }) {
  if (typeof secret !== "string" || !secret) return false;
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return false;

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);

  let result;
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    result = await response.json();
  } catch {
    return false;
  }

  return !!(
    result &&
    result.success === true &&
    result.action === action &&
    allowedTurnstileHostname(result.hostname)
  );
}
