// POST /api/before-you-click: verifies the signup, then forwards it to Klaviyo.
// The browser no longer posts to Klaviyo directly, so the honeypot and Turnstile
// checks cannot be skipped by calling the public Klaviyo client API.
//
// Env vars:
//   TURNSTILE_SECRET_KEY  optional. Enables Cloudflare Turnstile verification (needs TURNSTILE_SITE_KEY too)
//   TURNSTILE_SITE_KEY    optional. Public site key; the widget is injected by /before-you-click.js

import { turnstileEnabled, verifyTurnstile } from "../_turnstile.js";

const KLAVIYO_URL = "https://a.klaviyo.com/client/subscriptions/?company_id=Rx6bdc";
const KLAVIYO_REVISION = "2026-10-15";
const LIST_ID = "UNT6Te";
const SIGNUP_SOURCE = "before-you-click-page";
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
const LIMITS = { first_name: 100, email: 254, business_name: 200, custom_source: 240, property: 200 };
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;

const hits = new Map();

function rateLimited(ip, now) {
  if (!ip) return false;
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_LIMIT) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

function json(status, body) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function clean(value, max) {
  return typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "";
}

function validEmail(value) {
  return value.length <= LIMITS.email && /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]{2,}$/.test(value);
}

function profileProperties(input) {
  const properties = { signup_source: SIGNUP_SOURCE };
  const source = input && typeof input === "object" ? input : {};
  for (const key of UTM_KEYS) {
    const value = clean(source[key], LIMITS.property);
    if (value) properties[key] = value;
  }
  return properties;
}

function klaviyoPayload({ firstName, email, businessName, customSource, properties }) {
  const attributes = {
    email,
    first_name: firstName,
    properties,
    subscriptions: {
      email: {
        marketing: {
          consent: "SUBSCRIBED",
        },
      },
    },
  };
  if (businessName) attributes.organization = businessName;
  return {
    data: {
      type: "subscription",
      attributes: {
        custom_source: customSource,
        profile: {
          data: {
            type: "profile",
            attributes,
          },
        },
      },
      relationships: {
        list: {
          data: {
            type: "list",
            id: LIST_ID,
          },
        },
      },
    },
  };
}

async function readJson(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (!type.includes("application/json")) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const body = await readJson(request);
  if (!body) return json(415, { ok: false });

  const honeypot = body.company_url;
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    return json(202, { ok: true });
  }

  if (rateLimited(ip, Date.now())) return json(429, { ok: false });

  const firstName = clean(body.first_name, LIMITS.first_name);
  const email = clean(body.email, LIMITS.email);
  const businessName = clean(body.business_name, LIMITS.business_name);
  const customSource = clean(body.custom_source, LIMITS.custom_source);
  if (!firstName || !validEmail(email) || body.consent !== true) {
    return json(400, { ok: false });
  }

  if (turnstileEnabled(env)) {
    const ok = await verifyTurnstile({
      secret: env.TURNSTILE_SECRET_KEY,
      token: body["cf-turnstile-response"],
      ip,
      action: "signup",
    });
    if (!ok) return json(400, { ok: false });
  }

  let response;
  try {
    response = await fetch(KLAVIYO_URL, {
      method: "POST",
      headers: {
        revision: KLAVIYO_REVISION,
        "content-type": "application/vnd.api+json",
        accept: "application/vnd.api+json",
      },
      body: JSON.stringify(
        klaviyoPayload({
          firstName,
          email,
          businessName,
          customSource,
          properties: profileProperties(body.properties),
        })
      ),
    });
  } catch {
    console.log("before-you-click: klaviyo fetch failed");
    return json(502, { ok: false });
  }

  if (response.status !== 202) {
    console.log("before-you-click: klaviyo error status " + response.status);
    return json(502, { ok: false });
  }

  return json(202, { ok: true });
}

export async function onRequest(context) {
  if (context.request.method === "POST") return onRequestPost(context);
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
