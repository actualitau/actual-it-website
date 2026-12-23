// GET /api/contact-config: tells the contact and Before You Click pages whether Turnstile is enabled.
// Returns the public site key only when both Turnstile env vars are set (matching server-side enforcement).
import { turnstileEnabled } from "../_turnstile.js";

export async function onRequestGet({ env }) {
  const enabled = turnstileEnabled(env);
  return new Response(JSON.stringify({ turnstileSiteKey: enabled ? env.TURNSTILE_SITE_KEY : null }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
