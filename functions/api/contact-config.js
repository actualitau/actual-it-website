// GET /api/contact-config: tells the contact page whether the optional Turnstile widget is enabled.
// Returns the public site key only when both Turnstile env vars are set (matching server-side enforcement).
export async function onRequestGet({ env }) {
  const enabled = !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
  return new Response(JSON.stringify({ turnstileSiteKey: enabled ? env.TURNSTILE_SITE_KEY : null }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
