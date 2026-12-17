// POST /api/contact: sends the website contact form to David via Resend.
// Works as a plain HTML form POST (303 redirect on success), no JavaScript required.
//
// Env vars:
//   RESEND_API_KEY        required. Resend API key with send access to outreach.actualit.com.au
//   FORM_TOKEN_SECRET     optional. Secret for the form-start cookie; defaults to RESEND_API_KEY
//   TURNSTILE_SECRET_KEY  optional. Enables Cloudflare Turnstile verification (needs TURNSTILE_SITE_KEY too)
//   TURNSTILE_SITE_KEY    optional. Public site key; the widget is injected by /contact.js

import { FORM_TS_COOKIE, formSecret, readCookie, signFormTs } from "../_middleware.js";

const TO = "david@actualit.com.au";
const FROM = "Actual IT website <no-reply@outreach.actualit.com.au>";
const MIN_SECONDS = 3;
const MAX_SECONDS = 2 * 60 * 60;
const RATE_LIMIT = 5; // submissions per IP
const RATE_WINDOW_MS = 10 * 60 * 1000;
const LIMITS = { name: 100, email: 254, message: 5000 };

// David's full HTML email signature, copied exactly from /workspace/logo/signature.html.
const SIGNATURE = "<table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"border-collapse:collapse;\"><tr><td style=\"border-left:3px solid rgb(24,84,84);padding:4px 0 4px 12px;\">\n<img src=\"https://actualit.com.au/assets/actualit-logo-email.png\" width=\"160\" height=\"36\" alt=\"Actual IT\" style=\"display:block;border:0;margin-bottom:8px;\">\n<div style=\"font-family:Georgia,serif;font-size:16px;font-weight:bold;color:rgb(22,26,46);\">David McClatchey</div>\n<div style=\"font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:rgb(110,110,120);\">Principal Consultant · Actual IT</div>\n<div style=\"font-family:'Segoe UI',Arial,sans-serif;font-size:12px;\"><a href=\"tel:1300792126\" style=\"color:rgb(24,84,84);text-decoration:none;\">1300 792 126</a> <span style=\"color:rgb(110,110,120);\">|</span> <a href=\"mailto:david@actualit.com.au\" style=\"color:rgb(24,84,84);text-decoration:none;\">david@actualit.com.au</a></div>\n<div style=\"font-family:'Segoe UI',Arial,sans-serif;font-size:11px;color:rgb(110,110,120);\">Brisbane, Australia</div>\n</td></tr></table>\n";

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

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clean(v, max) {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max + 1) : "";
}

function validEmail(v) {
  return v.length <= LIMITS.email && /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]{2,}$/.test(v);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Returns "ok", "too_fast", or "missing".
export async function checkFormTs(cookieValue, secret, nowSec) {
  if (!cookieValue || !secret) return "missing";
  const dot = cookieValue.indexOf(".");
  if (dot === -1) return "missing";
  const ts = Number(cookieValue.slice(0, dot));
  if (!Number.isInteger(ts) || ts <= 0) return "missing";
  const expected = await signFormTs(ts, secret);
  if (!timingSafeEqual(expected, cookieValue)) return "missing";
  const age = nowSec - ts;
  if (age < MIN_SECONDS) return "too_fast";
  if (age > MAX_SECONDS) return "missing";
  return "ok";
}

export function buildEmailHtml({ name, email, message }) {
  const msg = escapeHtml(message).replace(/\n/g, "<br>");
  return (
    '<!DOCTYPE html><html lang="en-AU"><body style="font-family:\'Segoe UI\',Arial,sans-serif;font-size:14px;color:rgb(22,26,46);">' +
    '<p style="margin:0 0 12px;">New message from the contact form on actualit.com.au.</p>' +
    '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 0 16px;">' +
    '<tr><td style="padding:2px 12px 2px 0;font-weight:bold;">Name</td><td style="padding:2px 0;">' + escapeHtml(name) + "</td></tr>" +
    '<tr><td style="padding:2px 12px 2px 0;font-weight:bold;">Email</td><td style="padding:2px 0;"><a href="mailto:' + escapeHtml(email) + '" style="color:rgb(24,84,84);">' + escapeHtml(email) + "</a></td></tr>" +
    "</table>" +
    '<p style="margin:0 0 20px;">' + msg + "</p>" +
    "<br>" +
    SIGNATURE +
    "</body></html>"
  );
}

export function buildEmailText({ name, email, message }) {
  return "New message from the contact form on actualit.com.au.\n\nName: " + name + "\nEmail: " + email + "\n\n" + message + "\n";
}

function page(title, body, status) {
  const html =
    '<!DOCTYPE html><html lang="en-AU"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">' +
    '<meta name="robots" content="noindex"><title>' + escapeHtml(title) + " | Actual IT</title>" +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2"><link rel="stylesheet" href="/styles.css"></head><body>' +
    '<main id="main"><section class="hero" style="padding:60px 0;"><div class="wrap">' + body + "</div></section></main></body></html>";
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

function errorPage(status, heading, detail) {
  return page(
    heading,
    '<h1 style="font-size:clamp(28px,5vw,44px);">' + escapeHtml(heading) + "</h1>" +
      '<p class="hero-sub">' + detail + "</p>" +
      '<div class="hero-actions"><a class="btn btn-solid" href="/contact/">Back to the contact form</a>' +
      '<a class="btn btn-text" href="tel:1300792126">Call 1300 792 126</a></div>',
    status
  );
}

const CALL = 'or call <a href="tel:1300792126">1300 792 126</a>';

async function verifyTurnstile(secret, token, ip) {
  if (!token) return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const j = await r.json();
    return !!(j && j.success);
  } catch {
    return false;
  }
}

async function readForm(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    return await request.formData();
  }
  return null;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const now = Date.now();
  const ip = request.headers.get("CF-Connecting-IP") || "";

  let form;
  try {
    form = await readForm(request);
  } catch {
    form = null;
  }
  if (!form) return errorPage(415, "That didn't send.", "Please use the contact form, " + CALL + ".");

  // Honeypot: real visitors never see or fill this field. Pretend success, send nothing.
  const honeypot = form.get("company_website");
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    return new Response(null, { status: 303, headers: { Location: "/thank-you", "Cache-Control": "no-store" } });
  }

  if (rateLimited(ip, now)) {
    return errorPage(429, "Too many messages.", "Please wait a few minutes and try again, " + CALL + ".");
  }

  const name = clean(form.get("name"), LIMITS.name);
  const email = clean(form.get("email"), LIMITS.email);
  const message = clean(form.get("message"), LIMITS.message);
  if (!name || name.length > LIMITS.name || !validEmail(email) || !message || message.length > LIMITS.message) {
    return errorPage(400, "Please check the form.", "Your name, a valid email address and a message are all needed, " + CALL + ".");
  }

  // Minimum-time check, using the signed cookie set when /contact/ was loaded.
  const secret = formSecret(env);
  if (secret) {
    const ts = await checkFormTs(readCookie(request.headers.get("cookie"), FORM_TS_COOKIE), secret, Math.floor(now / 1000));
    if (ts !== "ok") {
      return errorPage(
        400,
        "That didn't send.",
        ts === "too_fast"
          ? "The form was sent a little too quickly. Please go back and try again, " + CALL + "."
          : "Your session expired or cookies are blocked. Please reload the contact page and try again, " + CALL + "."
      );
    }
  }

  // Optional Cloudflare Turnstile hook: only enforced when both keys are configured.
  if (env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY) {
    const ok = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, form.get("cf-turnstile-response"), ip);
    if (!ok) return errorPage(400, "That didn't send.", "The spam check didn't pass. Please go back and try again, " + CALL + ".");
  }

  if (!env.RESEND_API_KEY) {
    return errorPage(503, "That didn't send.", "The contact form isn't available right now. Please email <a href=\"mailto:david@actualit.com.au\">david@actualit.com.au</a> " + CALL + ".");
  }

  const subjectName = name.replace(/[\r\n]+/g, " ").slice(0, 80);
  let res;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM,
        to: [TO],
        reply_to: email,
        subject: "Website enquiry from " + subjectName,
        html: buildEmailHtml({ name, email, message }),
        text: buildEmailText({ name, email, message }),
      }),
    });
  } catch (e) {
    console.log("contact: resend fetch failed");
    res = null;
  }
  if (!res || !res.ok) {
    console.log("contact: resend error status " + (res ? res.status : "none"));
    return errorPage(502, "That didn't send.", "Something went wrong on our end. Please email <a href=\"mailto:david@actualit.com.au\">david@actualit.com.au</a> " + CALL + ".");
  }
  let id = "";
  try {
    id = (await res.json()).id || "";
  } catch {}
  console.log("contact: sent, resend id " + id);

  return new Response(null, { status: 303, headers: { Location: "/thank-you", "Cache-Control": "no-store" } });
}

export async function onRequest(context) {
  if (context.request.method === "POST") return onRequestPost(context);
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
