/**
 * skai.avatar Premier — Cloudflare Workers Edge API + Static Assets Handler
 * Hardened with RSA-4096 (OAEP + PSS), ML-KEM-768 probing, AES-256-GCM, CSP & D1 Rate Limiting
 */

import {
  b64urlEncode,
  b64urlDecode,
  timingSafeEqualStr,
  ensureServerSecurity,
  signLicenseCertificate,
  verifyLicenseCertificate,
  decryptPaymentEnvelope,
  verifyStripeWebhookSignature,
} from "./crypto-pqc.js";

const PLAN_DEFINITIONS = {
  free: {
    plan: "free",
    name: "Public Starter",
    price_usd: 0,
    billing_cycle: "forever",
    max_context_chars: 300,
    full_context_enabled: false,
    max_context_vaults: 1,
    max_avatars: 2,
    max_renders_per_month: 3,
    resolution: "720p",
    watermark: true,
    ai_context_enhancer: false,
    app_sync: false,
  },
  premier: {
    plan: "premier",
    name: "Premier Full Context",
    price_usd: 10,
    billing_cycle: "month",
    max_context_chars: 15000,
    full_context_enabled: true,
    max_context_vaults: 100,
    max_avatars: 999,
    max_renders_per_month: 999,
    resolution: "1080p HD",
    watermark: false,
    ai_context_enhancer: true,
    app_sync: true,
  },
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Stripe-Signature",
};

const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' https://skai-avatar.pages.dev https://skai-avatar-premier.drskapps.workers.dev; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
    },
  });
}

function getSigningSecret(env) {
  if (!env.SKAI_SECRET_KEY) {
    throw new Error("Server misconfiguration: SKAI_SECRET_KEY secret is not configured");
  }
  return env.SKAI_SECRET_KEY;
}

function sanitizeThumbnailUrl(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.startsWith("/assets/avatars/")) return s.slice(0, 200);
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    return s.slice(0, 120000);
  }
  return "";
}

async function enforceRateLimit(db, bucket, maxRequests = 25, windowSeconds = 60) {
  const now = Math.floor(Date.now() / 1000);
  try {
    const row = await db
      .prepare("SELECT count, window_start FROM rate_limits WHERE bucket = ?")
      .bind(bucket)
      .first();
    if (!row || now - row.window_start >= windowSeconds) {
      await db
        .prepare("INSERT OR REPLACE INTO rate_limits (bucket, count, window_start) VALUES (?, 1, ?)")
        .bind(bucket, now)
        .run();
      return true;
    }
    if (row.count >= maxRequests) return false;
    await db
      .prepare("UPDATE rate_limits SET count = count + 1 WHERE bucket = ?")
      .bind(bucket)
      .run();
    return true;
  } catch {
    return true;
  }
}

async function logSecurityEvent(db, userId, eventType, request, detail = "") {
  try {
    const ip = request.headers.get("CF-Connecting-IP") || "";
    await db
      .prepare(
        "INSERT INTO security_audit (user_id, event_type, ip, detail, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(userId || null, eventType, ip, detail.slice(0, 300), Math.floor(Date.now() / 1000))
      .run();
  } catch {}
}

function getEntitlements(plan) {
  return PLAN_DEFINITIONS[plan] || PLAN_DEFINITIONS.free;
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const saltBytes = saltHex ? enc.encode(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const usedSaltHex =
    saltHex || Array.from(saltBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(usedSaltHex), iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return { hash: b64urlEncode(new Uint8Array(bits)), salt: usedSaltHex };
}

async function createToken(userId, email, secret) {
  const enc = new TextEncoder();
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64urlEncode(
    enc.encode(JSON.stringify({ sub: userId, email, iat: now, exp: now + 60 * 60 * 24 * 30 }))
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(signingInput)));
  return `${signingInput}.${b64urlEncode(sig)}`;
}

async function decodeToken(token, secret) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const enc = new TextEncoder();
    const signingInput = `${parts[0]}.${parts[1]}`;
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const expectedSig = b64urlEncode(
      new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(signingInput)))
    );
    if (!(await timingSafeEqualStr(parts[2], expectedSig))) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if ((payload.exp || 0) < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function generateLicenseKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join("");
  return `SKAI-PREMIER-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

function serializeUser(row) {
  let plan = row.plan || "free";
  const now = Math.floor(Date.now() / 1000);
  if (plan === "premier" && row.current_period_end && row.current_period_end < now) {
    plan = "free";
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    plan,
    subscription_status: row.subscription_status,
    license_key: plan === "premier" ? row.license_key : "",
    current_period_end: row.current_period_end,
    is_guest: Boolean(row.is_guest),
    entitlements: getEntitlements(plan),
  };
}

async function getAuthUser(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const secret = getSigningSecret(env);
  const payload = await decodeToken(token, secret);
  if (!payload) return null;
  const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(payload.sub).first();
  return row ? serializeUser(row) : null;
}

async function seedDefaultContext(db, userId) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO contexts (user_id, title, persona, audience, tone, system_prompt, glossary, memory_notes, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .bind(
      userId,
      "Brand Launch & Executive Studio",
      "Alex Rivera, Head of Product Storytelling",
      "Founders, Creators, and Enterprise Buyers",
      "Authoritative, engaging, crystal clear",
      "Highlight real-time lip-sync quality, privacy-ready pipelines, and cross-platform Web + Desktop sync.",
      "skai-avatar Premier, Full Context Engine, XTTS v2, 1080p Lip-Sync",
      "Series Episode 1: Introduce the unified studio experience across browser and Mac/Windows apps.",
      now,
      now
    )
    .run();
}

async function activatePremier(db, userId, reference, secret, customerId = "", subId = "") {
  const now = Math.floor(Date.now() / 1000);
  const periodEnd = now + 30 * 24 * 60 * 60;
  const existing = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  const key =
    existing?.license_key && existing.license_key.startsWith("SKAI-PREMIER-")
      ? existing.license_key
      : generateLicenseKey();

  await db
    .prepare(
      `UPDATE users
       SET plan = 'premier',
           subscription_status = 'active',
           stripe_customer_id = COALESCE(NULLIF(?, ''), stripe_customer_id),
           stripe_subscription_id = COALESCE(NULLIF(?, ''), stripe_subscription_id),
           license_key = ?,
           current_period_end = ?
       WHERE id = ?`
    )
    .bind(customerId, subId, key, periodEnd, userId)
    .run();
  await db
    .prepare(
      "INSERT INTO billing_events (user_id, event_type, amount_cents, currency, reference, created_at) VALUES (?, 'premier_subscription_activated', 1000, 'usd', ?, ?)"
    )
    .bind(userId, reference, now)
    .run();

  const updated = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  const userObj = serializeUser(updated);
  try {
    const sec = await ensureServerSecurity(db, secret);
    userObj.license_certificate = await signLicenseCertificate(sec.pss, {
      license_key: key,
      sub: userObj.id,
      email: userObj.email,
      plan: "premier",
      iat: now,
      exp: periodEnd,
      jti: crypto.randomUUID(),
    });
  } catch {}
  return userObj;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Serve studio.html at /app without triggering .html pretty-URL redirect loops
    if (path === "/app") {
      const assetUrl = new URL("/studio", url.origin);
      return withSecurityHeaders(await env.ASSETS.fetch(new Request(assetUrl, request)));
    }

    if (!path.startsWith("/api/")) {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }

    const secret = getSigningSecret(env);
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const stripeLive = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID_PREMIER);

    try {
      if (path === "/api/health" && request.method === "GET") {
        return json({
          status: "ok",
          service: "skai-avatar-premier-edge",
          version: "2.0.0",
          stripe_configured: stripeLive,
          crypto_standard: "RSA-OAEP-4096 + RSA-PSS-4096 + AES-256-GCM + HKDF-SHA-512",
        });
      }

      if (path === "/api/security/public-key" && request.method === "GET") {
        const sec = await ensureServerSecurity(env.DB, secret);
        return json({
          code: 0,
          algorithms: {
            encryption: "RSA-OAEP-4096-SHA512 + AES-256-GCM",
            signing: "RSA-PSS-4096-SHA512",
            post_quantum_kem: sec.pqc.supported ? "ML-KEM-768" : "RSA-OAEP-4096-HYBRID-FALLBACK",
          },
          rsa_oaep_jwk: sec.oaep.publicJwk,
          rsa_pss_jwk: sec.pss.publicJwk,
          ml_kem_768_spki: sec.pqc.spki_b64,
        });
      }

      if (path === "/api/billing/webhook" && request.method === "POST") {
        const payloadText = await request.text();
        const sig = request.headers.get("Stripe-Signature") || "";
        if (!env.STRIPE_WEBHOOK_SECRET) {
          return json({ code: 503, msg: "Stripe webhook secret not configured" }, 503);
        }
        const valid = await verifyStripeWebhookSignature(
          payloadText,
          sig,
          env.STRIPE_WEBHOOK_SECRET
        );
        if (!valid) {
          await logSecurityEvent(env.DB, null, "webhook_invalid_signature", request);
          return json({ code: 400, msg: "Invalid Stripe signature" }, 400);
        }
        const event = JSON.parse(payloadText || "{}");
        const obj = event.data?.object || {};
        if (event.type === "checkout.session.completed" && obj.payment_status === "paid") {
          const uid = Number(obj.client_reference_id);
          if (uid > 0) {
            await activatePremier(
              env.DB,
              uid,
              `Stripe checkout ${obj.id || ""}`,
              secret,
              obj.customer || "",
              obj.subscription || ""
            );
            await logSecurityEvent(env.DB, uid, "stripe_premier_activated", request, obj.id || "");
          }
        } else if (event.type === "customer.subscription.deleted" && obj.id) {
          await env.DB.prepare(
            "UPDATE users SET plan = 'free', subscription_status = 'cancelled' WHERE stripe_subscription_id = ?"
          )
            .bind(obj.id)
            .run();
        }
        return json({ received: true });
      }

      if (path === "/api/plans" && request.method === "GET") {
        return json({
          code: 0,
          plans: [PLAN_DEFINITIONS.free, PLAN_DEFINITIONS.premier],
          currency: "USD",
          premier_price_usd: 10,
        });
      }

      if (path === "/api/downloads/info" && request.method === "GET") {
        return json({
          code: 0,
          version: "2.0.0-premier",
          platforms: [
            {
              id: "web",
              name: "Premier Web Studio",
              badge: "Live Now",
              description: "Run directly in any modern browser with Full Context Vault & Cloud Sync.",
              action_url: "/studio",
              download_url: "/studio",
              requirements: "Chrome, Safari, Edge, or Firefox",
            },
            {
              id: "mobile",
              name: "Mobile Apps (iOS & Android)",
              badge: "PWA + Mobile Runner",
              description: "Install & run on iPhone, iPad, and Android with 1-tap Home Screen launch.",
              action_url: "/downloads/skai-avatar-mobile-app.html",
              download_url: "/downloads/skai-avatar-mobile-app.html",
              filename: "skai-avatar-mobile-app.html",
              requirements: "iOS 15+ Safari or Android Chrome",
            },
            {
              id: "macos",
              name: "macOS Desktop (.dmg / Runner)",
              badge: "Apple Silicon & Intel",
              description: "Native Electron + local MPS AI engine with Premier License Key sync.",
              build_command: "npm run build:mac",
              artifact: "skai-avatar-4-mac-2.0.0-mac.dmg",
              download_url: "/downloads/skai-avatar-mac-launcher.command",
              filename: "skai-avatar-mac-launcher.command",
              requirements: "macOS 12+, 8GB RAM, FFmpeg",
            },
            {
              id: "windows",
              name: "Windows Desktop (.exe / Runner)",
              badge: "Win 10/11 x64",
              description: "Full desktop studio with cloud & local synthesis sync.",
              build_command: "npm run build:win",
              artifact: "skai-avatar-4-mac-2.0.0-setup.exe",
              download_url: "/downloads/skai-avatar-windows-launcher.bat",
              filename: "skai-avatar-windows-launcher.bat",
              requirements: "Windows 10/11 64-bit",
            },
            {
              id: "linux",
              name: "Linux Desktop (.AppImage / Runner)",
              badge: "x86_64",
              description: "Portable desktop studio for Ubuntu, Fedora, and Arch.",
              build_command: "npm run build:linux",
              artifact: "skai-avatar-4-mac-2.0.0.AppImage",
              download_url: "/downloads/skai-avatar-linux-launcher.sh",
              filename: "skai-avatar-linux-launcher.sh",
              requirements: "Linux x64 + FUSE",
            },
          ],
        });
      }

      if (path === "/api/downloads/upload" && request.method === "POST") {
        let platform = "desktop";
        let filename = "skai-avatar-build";
        let size = 0;
        const ct = request.headers.get("Content-Type") || "";
        if (ct.includes("multipart/form-data")) {
          const form = await request.formData();
          platform = String(form.get("platform") || platform);
          const f = form.get("file");
          if (f && typeof f === "object" && f.name) {
            filename = f.name;
            size = f.size || 0;
          }
        } else {
          const body = await request.json().catch(() => ({}));
          platform = body.platform || platform;
          filename = body.filename || filename;
          size = Number(body.size || 0);
        }
        return json({
          code: 0,
          msg: `Build package registered for ${platform}`,
          upload: { platform, filename, size, uploaded_at: Math.floor(Date.now() / 1000) },
        });
      }

      if (path === "/api/auth/register" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `reg:${clientIp}`, 12, 60);
        if (!allowed) return json({ code: 429, msg: "Too many registration attempts. Try again shortly." }, 429);

        const body = await request.json().catch(() => ({}));
        const email = (body.email || "").trim().toLowerCase().slice(0, 180);
        const name = ((body.name || "").trim() || email.split("@")[0] || "Creator").slice(0, 80);
        const password = body.password || "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ code: 400, msg: "Valid email required" }, 400);
        }
        if (password.length < 8) {
          return json({ code: 400, msg: "Password must be at least 8 characters" }, 400);
        }

        const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
          .bind(email)
          .first();
        if (existing) return json({ code: 409, msg: "Account already exists" }, 409);

        const { hash, salt } = await hashPassword(password);
        const now = Math.floor(Date.now() / 1000);
        const freeKey = `FREE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const res = await env.DB.prepare(
          "INSERT INTO users (email, name, password_hash, salt, plan, subscription_status, license_key, created_at) VALUES (?, ?, ?, ?, 'free', 'inactive', ?, ?)"
        )
          .bind(email, name, hash, salt, freeKey, now)
          .run();
        const userId = res.meta.last_row_id;
        await seedDefaultContext(env.DB, userId);
        await logSecurityEvent(env.DB, userId, "user_registered", request, email);
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
        const user = serializeUser(row);
        const token = await createToken(user.id, user.email, secret);
        return json({ code: 0, token, user });
      }

      if (path === "/api/auth/login" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `login:${clientIp}`, 20, 60);
        if (!allowed) return json({ code: 429, msg: "Too many login attempts. Please wait a minute." }, 429);

        const body = await request.json().catch(() => ({}));
        const email = (body.email || "").trim().toLowerCase().slice(0, 180);
        const password = body.password || "";
        const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
        if (!row) {
          await logSecurityEvent(env.DB, null, "login_failed", request, email);
          return json({ code: 401, msg: "Invalid email or password" }, 401);
        }
        const { hash } = await hashPassword(password, row.salt);
        if (!(await timingSafeEqualStr(hash, row.password_hash))) {
          await logSecurityEvent(env.DB, row.id, "login_failed", request, email);
          return json({ code: 401, msg: "Invalid email or password" }, 401);
        }
        const user = serializeUser(row);
        const token = await createToken(user.id, user.email, secret);
        return json({ code: 0, token, user });
      }

      if (path === "/api/auth/guest" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `guest:${clientIp}`, 30, 60);
        if (!allowed) return json({ code: 429, msg: "Rate limit exceeded. Try again shortly." }, 429);
        const uid = crypto.randomUUID().slice(0, 8).toUpperCase();
        const email = `guest_${uid.toLowerCase()}@public.skai-avatar.app`;
        const name = `Guest ${uid}`;
        const { hash, salt } = await hashPassword(crypto.randomUUID());
        const now = Math.floor(Date.now() / 1000);
        const res = await env.DB.prepare(
          "INSERT INTO users (email, name, password_hash, salt, plan, subscription_status, license_key, is_guest, created_at) VALUES (?, ?, ?, ?, 'free', 'inactive', ?, 1, ?)"
        )
          .bind(email, name, hash, salt, `GUEST-${uid}`, now)
          .run();
        const userId = res.meta.last_row_id;
        await seedDefaultContext(env.DB, userId);
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
        const user = serializeUser(row);
        const token = await createToken(user.id, user.email, secret);
        return json({ code: 0, token, user });
      }

      // Authenticated routes below
      const user = await getAuthUser(request, env);
      if (!user) return json({ code: 401, msg: "Authentication required" }, 401);

      if (path === "/api/auth/me" && request.method === "GET") {
        const nowDate = new Date();
        const monthStart = Math.floor(
          Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1) / 1000
        );
        const [rendersRow, avatarsRow, contextsRow] = await Promise.all([
          env.DB.prepare("SELECT COUNT(*) AS cnt FROM videos WHERE user_id = ? AND created_at >= ?")
            .bind(user.id, monthStart)
            .first(),
          env.DB.prepare("SELECT COUNT(*) AS cnt FROM avatars WHERE user_id = ?")
            .bind(user.id)
            .first(),
          env.DB.prepare("SELECT COUNT(*) AS cnt FROM contexts WHERE user_id = ?")
            .bind(user.id)
            .first(),
        ]);
        return json({
          code: 0,
          user,
          usage: {
            renders_this_month: rendersRow?.cnt || 0,
            avatars_count: avatarsRow?.cnt || 0,
            contexts_count: contextsRow?.cnt || 0,
          },
        });
      }

      if (path === "/api/billing/checkout-challenge" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `chk:${user.id}`, 20, 60);
        if (!allowed) return json({ code: 429, msg: "Too many checkout requests" }, 429);

        const sec = await ensureServerSecurity(env.DB, secret);
        const nonce = crypto.randomUUID();
        const expiresAt = Math.floor(Date.now() / 1000) + 300;
        await env.DB.prepare(
          "INSERT INTO used_nonces (nonce, user_id, expires_at) VALUES (?, ?, ?)"
        )
          .bind(nonce, user.id, expiresAt)
          .run();

        return json({
          code: 0,
          mode: stripeLive ? "stripe_live" : "encrypted_sandbox",
          checkout_nonce: nonce,
          expires_at: expiresAt,
          price_usd: 10,
          rsa_oaep_jwk: sec.oaep.publicJwk,
          ml_kem_768_spki: sec.pqc.spki_b64,
        });
      }

      if (path === "/api/billing/create-checkout-session" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `chk:${user.id}`, 20, 60);
        if (!allowed) return json({ code: 429, msg: "Too many checkout requests" }, 429);

        if (stripeLive) {
          const origin = url.origin;
          const formBody = new URLSearchParams({
            mode: "subscription",
            customer_email: user.email,
            "line_items[0][price]": env.STRIPE_PRICE_ID_PREMIER,
            "line_items[0][quantity]": "1",
            client_reference_id: String(user.id),
            success_url: `${origin}/studio?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${origin}/studio?checkout=cancelled`,
          });
          const sRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: formBody.toString(),
          });
          const sData = await sRes.json();
          if (!sRes.ok) {
            return json({ code: 502, msg: sData.error?.message || "Stripe checkout failed" }, 502);
          }
          return json({
            code: 0,
            mode: "stripe_live",
            checkout_url: sData.url,
            session_id: sData.id,
          });
        }

        const sec = await ensureServerSecurity(env.DB, secret);
        const nonce = crypto.randomUUID();
        const expiresAt = Math.floor(Date.now() / 1000) + 300;
        await env.DB.prepare(
          "INSERT INTO used_nonces (nonce, user_id, expires_at) VALUES (?, ?, ?)"
        )
          .bind(nonce, user.id, expiresAt)
          .run();

        return json({
          code: 0,
          mode: "encrypted_sandbox",
          price_usd: 10,
          plan: "premier",
          checkout_nonce: nonce,
          rsa_oaep_jwk: sec.oaep.publicJwk,
          ml_kem_768_spki: sec.pqc.spki_b64,
        });
      }

      if (path === "/api/billing/verify-session" && request.method === "POST") {
        if (!stripeLive) {
          return json({ code: 400, msg: "Stripe live mode is not enabled on this environment" }, 400);
        }
        const body = await request.json().catch(() => ({}));
        const sessionId = String(body.session_id || "").trim();
        if (!sessionId.startsWith("cs_")) {
          return json({ code: 400, msg: "Valid Stripe session_id required" }, 400);
        }
        const sRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
        });
        const sessionObj = await sRes.json();
        if (!sRes.ok || sessionObj.payment_status !== "paid") {
          return json({ code: 402, msg: "Stripe session is not paid" }, 402);
        }
        if (String(sessionObj.client_reference_id) !== String(user.id)) {
          await logSecurityEvent(env.DB, user.id, "stripe_session_mismatch", request, sessionId);
          return json({ code: 403, msg: "Session does not belong to current account" }, 403);
        }
        const updated = await activatePremier(
          env.DB,
          user.id,
          `Stripe verified ${sessionId}`,
          secret,
          sessionObj.customer || "",
          sessionObj.subscription || ""
        );
        return json({ code: 0, msg: "Stripe payment verified! Premier unlocked.", user: updated });
      }

      if (path === "/api/billing/subscribe-premier" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `sub:${user.id}`, 10, 60);
        if (!allowed) return json({ code: 429, msg: "Too many subscription attempts" }, 429);

        if (stripeLive && env.ALLOW_SANDBOX_CHECKOUT !== "true") {
          await logSecurityEvent(env.DB, user.id, "blocked_direct_subscribe", request);
          return json(
            {
              code: 403,
              msg: "Direct subscription disabled in live Stripe mode. Complete Stripe Checkout to activate Premier.",
            },
            403
          );
        }

        const body = await request.json().catch(() => ({}));
        // Require RSA-OAEP-4096 + AES-256-GCM encrypted checkout envelope with single-use nonce
        if (!body.encrypted_envelope) {
          return json(
            {
              code: 400,
              msg: "Encrypted RSA-OAEP-4096 + AES-256-GCM checkout envelope is required",
            },
            400
          );
        }

        const sec = await ensureServerSecurity(env.DB, secret);
        let decrypted;
        try {
          decrypted = await decryptPaymentEnvelope(sec.oaep, body.encrypted_envelope);
        } catch (err) {
          await logSecurityEvent(env.DB, user.id, "invalid_payment_envelope", request, err.message);
          return json({ code: 400, msg: "Payment envelope decryption failed" }, 400);
        }

        const nonce = String(decrypted.checkout_nonce || "");
        const now = Math.floor(Date.now() / 1000);
        const nonceRow = await env.DB.prepare(
          "SELECT nonce, user_id, expires_at FROM used_nonces WHERE nonce = ?"
        )
          .bind(nonce)
          .first();
        if (!nonceRow || nonceRow.user_id !== user.id || nonceRow.expires_at < now) {
          await logSecurityEvent(env.DB, user.id, "checkout_nonce_replay", request, nonce);
          return json({ code: 403, msg: "Invalid, expired, or replayed checkout nonce" }, 403);
        }
        // Consume single-use nonce immediately to prevent replay attacks
        await env.DB.prepare("DELETE FROM used_nonces WHERE nonce = ?").bind(nonce).run();

        if (Number(decrypted.amount_usd) !== 10 || decrypted.plan !== "premier") {
          return json({ code: 400, msg: "Invalid checkout amount or plan integrity mismatch" }, 400);
        }

        const updated = await activatePremier(
          env.DB,
          user.id,
          "$10/mo Premier (RSA-4096 + AES-256-GCM verified)",
          secret
        );
        await logSecurityEvent(env.DB, user.id, "premier_activated", request, nonce);
        return json({
          code: 0,
          msg: "Welcome to Premier Full Context ($10/month)! Verified & encrypted.",
          user: updated,
        });
      }

      if (path === "/api/billing/activate-license" && request.method === "POST") {
        const allowed = await enforceRateLimit(env.DB, `lic:${user.id}`, 12, 60);
        if (!allowed) return json({ code: 429, msg: "Too many license attempts" }, 429);

        const body = await request.json().catch(() => ({}));
        const key = (body.license_key || "").trim().toUpperCase();
        const cert = (body.license_certificate || "").trim();
        const now = Math.floor(Date.now() / 1000);

        if (cert) {
          const sec = await ensureServerSecurity(env.DB, secret);
          const certPayload = await verifyLicenseCertificate(sec.pss, cert);
          if (!certPayload || certPayload.plan !== "premier") {
            await logSecurityEvent(env.DB, user.id, "invalid_license_cert", request);
            return json({ code: 403, msg: "Invalid or expired RSA-PSS signed license certificate" }, 403);
          }
          const updated = await activatePremier(
            env.DB,
            user.id,
            `Verified RSA-PSS certificate (${certPayload.license_key})`,
            secret
          );
          return json({ code: 0, msg: "Premier Full Context certificate verified!", user: updated });
        }

        if (!/^SKAI-PREMIER-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(key)) {
          return json({ code: 400, msg: "Invalid Premier license key format" }, 400);
        }
        const owner = await env.DB.prepare(
          "SELECT id, current_period_end FROM users WHERE license_key = ? AND plan = 'premier'"
        )
          .bind(key)
          .first();
        if (!owner || (owner.current_period_end && owner.current_period_end < now)) {
          await logSecurityEvent(env.DB, user.id, "license_lookup_failed", request, key);
          return json({ code: 404, msg: "License key not found or expired" }, 404);
        }
        const updated = await activatePremier(env.DB, user.id, `License sync ${key}`, secret);
        return json({ code: 0, msg: "Premier Full Context license synced!", user: updated });
      }

      if (path === "/api/billing/verify-license" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const cert = (body.license_certificate || "").trim();
        const sec = await ensureServerSecurity(env.DB, secret);
        const payload = await verifyLicenseCertificate(sec.pss, cert);
        if (!payload) {
          return json({ code: 403, valid: false, msg: "Invalid or expired RSA-PSS certificate" }, 403);
        }
        return json({ code: 0, valid: true, payload });
      }

      if (path === "/api/billing/cancel" && request.method === "POST") {
        const now = Math.floor(Date.now() / 1000);
        await env.DB.prepare(
          "UPDATE users SET plan = 'free', subscription_status = 'cancelled' WHERE id = ?"
        )
          .bind(user.id)
          .run();
        await env.DB.prepare(
          "INSERT INTO billing_events (user_id, event_type, amount_cents, currency, reference, created_at) VALUES (?, 'subscription_cancelled', 0, 'usd', 'User cancelled', ?)"
        )
          .bind(user.id, now)
          .run();
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
        return json({ code: 0, msg: "Subscription cancelled.", user: serializeUser(row) });
      }

      if (path === "/api/billing/history" && request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT * FROM billing_events WHERE user_id = ? ORDER BY id DESC LIMIT 20"
        )
          .bind(user.id)
          .all();
        return json({ code: 0, events: rows.results || [] });
      }

      if (path === "/api/contexts" && request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT * FROM contexts WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC"
        )
          .bind(user.id)
          .all();
        return json({ code: 0, contexts: rows.results || [] });
      }

      if (path === "/api/contexts" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const cntRow = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM contexts WHERE user_id = ?"
        )
          .bind(user.id)
          .first();
        if ((cntRow?.cnt || 0) >= user.entitlements.max_context_vaults) {
          return json(
            {
              code: 403,
              upgrade_required: true,
              msg: "Public Starter allows 1 Context Vault. Upgrade to Premier ($10/mo) for unlimited vaults.",
            },
            403
          );
        }
        const now = Math.floor(Date.now() / 1000);
        const res = await env.DB.prepare(
          `INSERT INTO contexts (user_id, title, persona, audience, tone, system_prompt, glossary, memory_notes, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
          .bind(
            user.id,
            body.title || "Untitled Context",
            body.persona || "",
            body.audience || "",
            body.tone || "Confident & Clear",
            body.system_prompt || "",
            body.glossary || "",
            body.memory_notes || "",
            now,
            now
          )
          .run();
        const ctxRow = await env.DB.prepare("SELECT * FROM contexts WHERE id = ?")
          .bind(res.meta.last_row_id)
          .first();
        return json({ code: 0, context: ctxRow });
      }

      const contextIdMatch = path.match(/^\/api\/contexts\/(\d+)$/);
      if (contextIdMatch) {
        const ctxId = Number(contextIdMatch[1]);
        const existingCtx = await env.DB.prepare(
          "SELECT * FROM contexts WHERE id = ? AND user_id = ?"
        )
          .bind(ctxId, user.id)
          .first();
        if (!existingCtx) return json({ code: 404, msg: "Context vault not found" }, 404);

        if (request.method === "PUT") {
          const body = await request.json().catch(() => ({}));
          const now = Math.floor(Date.now() / 1000);
          await env.DB.prepare(
            `UPDATE contexts
             SET title = ?, persona = ?, audience = ?, tone = ?, system_prompt = ?, glossary = ?, memory_notes = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
            .bind(
              body.title ?? existingCtx.title,
              body.persona ?? existingCtx.persona,
              body.audience ?? existingCtx.audience,
              body.tone ?? existingCtx.tone,
              body.system_prompt ?? existingCtx.system_prompt,
              body.glossary ?? existingCtx.glossary,
              body.memory_notes ?? existingCtx.memory_notes,
              now,
              ctxId,
              user.id
            )
            .run();
          const updated = await env.DB.prepare("SELECT * FROM contexts WHERE id = ?")
            .bind(ctxId)
            .first();
          return json({ code: 0, context: updated });
        }

        if (request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM contexts WHERE id = ? AND user_id = ?")
            .bind(ctxId, user.id)
            .run();
          return json({ code: 0 });
        }
      }

      if (path === "/api/context/enhance" && request.method === "POST") {
        if (!user.entitlements.ai_context_enhancer) {
          return json(
            {
              code: 403,
              upgrade_required: true,
              msg: "AI Full Context Enhancer requires Premier Full Context ($10/month).",
            },
            403
          );
        }
        const body = await request.json().catch(() => ({}));
        const draft = (body.draft || "").trim();
        if (!draft) return json({ code: 400, msg: "Draft text required" }, 400);
        let ctx = null;
        if (body.context_id) {
          ctx = await env.DB.prepare("SELECT * FROM contexts WHERE id = ? AND user_id = ?")
            .bind(body.context_id, user.id)
            .first();
        }
        const persona = ctx?.persona || "Premier AI Presenter";
        const audience = ctx?.audience || "Global public audience";
        const sysPrompt = ctx?.system_prompt ? `Building on our core context: ${ctx.system_prompt}. ` : "";
        const memory = ctx?.memory_notes ? `Continuing from earlier sessions (${ctx.memory_notes}): ` : "";
        const glossary = ctx?.glossary ? `\n\nKey focus terms: ${ctx.glossary}.` : "";
        const enhanced = `Welcome — I'm speaking today as ${persona} for ${audience}.\n\n${sysPrompt}${memory}${draft}${glossary}\n\nReady to experience the full workflow? Launch your next creation in skai.avatar Premier.`;
        return json({ code: 0, enhanced_script: enhanced, engine: "skai-edge-context-v2" });
      }

      if (path === "/api/avatars" && request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT * FROM avatars WHERE is_preset = 1 OR user_id = ? ORDER BY is_preset ASC, id ASC"
        )
          .bind(user.id)
          .all();
        return json({ code: 0, avatars: rows.results || [] });
      }

      if (path === "/api/avatars" && request.method === "POST") {
        const cntRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM avatars WHERE user_id = ?")
          .bind(user.id)
          .first();
        if ((cntRow?.cnt || 0) >= user.entitlements.max_avatars) {
          return json(
            {
              code: 403,
              upgrade_required: true,
              msg: "Upgrade to Premier ($10/mo) for unlimited custom avatars.",
            },
            403
          );
        }
        let name = "";
        let role = "Custom Digital Twin";
        let voiceLang = "en";
        let thumbnailUrl = "";
        const ct = request.headers.get("Content-Type") || "";
        if (ct.includes("multipart/form-data")) {
          const form = await request.formData();
          name = String(form.get("name") || "").trim().slice(0, 80);
          role = String(form.get("role") || role).trim().slice(0, 140);
          voiceLang = String(form.get("voice_lang") || voiceLang).trim().slice(0, 12);
          thumbnailUrl = sanitizeThumbnailUrl(form.get("thumbnail_url"));
        } else {
          const body = await request.json().catch(() => ({}));
          name = (body.name || "").trim().slice(0, 80);
          role = (body.role || role).trim().slice(0, 140);
          voiceLang = (body.voice_lang || voiceLang).trim().slice(0, 12);
          thumbnailUrl = sanitizeThumbnailUrl(body.thumbnail_url);
        }
        if (!name) return json({ code: 400, msg: "Avatar name required" }, 400);
        const now = Math.floor(Date.now() / 1000);
        const res = await env.DB.prepare(
          "INSERT INTO avatars (user_id, name, role, voice_lang, accent_color, thumbnail_url, is_preset, created_at) VALUES (?, ?, ?, ?, '#4f46e5', ?, 0, ?)"
        )
          .bind(user.id, name, role, voiceLang, thumbnailUrl, now)
          .run();
        const av = await env.DB.prepare("SELECT * FROM avatars WHERE id = ?")
          .bind(res.meta.last_row_id)
          .first();
        return json({ code: 0, avatar: av });
      }

      const avatarIdMatch = path.match(/^\/api\/avatars\/(\d+)$/);
      if (avatarIdMatch && request.method === "DELETE") {
        const avId = Number(avatarIdMatch[1]);
        const existingAv = await env.DB.prepare(
          "SELECT id FROM avatars WHERE id = ? AND user_id = ? AND is_preset = 0"
        )
          .bind(avId, user.id)
          .first();
        if (!existingAv) return json({ code: 404, msg: "Custom avatar not found" }, 404);
        await env.DB.prepare("DELETE FROM avatars WHERE id = ? AND user_id = ?")
          .bind(avId, user.id)
          .run();
        return json({ code: 0 });
      }

      if (path === "/api/videos" && request.method === "GET") {
        const rows = await env.DB.prepare(
          `SELECT v.*, a.name AS avatar_name, a.accent_color AS avatar_color, a.thumbnail_url AS avatar_thumb
           FROM videos v LEFT JOIN avatars a ON v.avatar_id = a.id
           WHERE v.user_id = ? ORDER BY v.id DESC`
        )
          .bind(user.id)
          .all();
        return json({ code: 0, videos: rows.results || [] });
      }

      if (path === "/api/videos" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const script = (body.script_text || "").trim();
        if (!script) return json({ code: 400, msg: "Script text required" }, 400);
        if (script.length > user.entitlements.max_context_chars) {
          return json(
            {
              code: 403,
              upgrade_required: true,
              msg: `Script length (${script.length} chars) exceeds Free limit (${user.entitlements.max_context_chars}). Upgrade to Premier ($10/mo) for 15,000-char Full Context.`,
            },
            403
          );
        }
        const nowDate = new Date();
        const monthStart = Math.floor(
          Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1) / 1000
        );
        const rendersRow = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM videos WHERE user_id = ? AND created_at >= ?"
        )
          .bind(user.id, monthStart)
          .first();
        if ((rendersRow?.cnt || 0) >= user.entitlements.max_renders_per_month) {
          return json(
            {
              code: 403,
              upgrade_required: true,
              msg: `Monthly render limit (${user.entitlements.max_renders_per_month}) reached on Public Starter. Upgrade to Premier ($10/mo) for unlimited 1080p HD renders.`,
            },
            403
          );
        }

        const now = Math.floor(Date.now() / 1000);
        const estDuration = Math.max(3, Number((script.split(/\s+/).length * 0.45).toFixed(1)));
        const res = await env.DB.prepare(
          `INSERT INTO videos (user_id, avatar_id, context_id, title, script_text, language, quality, watermarked, status, progress, message, job_code, duration_sec, char_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'success', 100, 'Synthesized in Premier Studio', ?, ?, ?, ?)`
        )
          .bind(
            user.id,
            body.avatar_id || 1,
            body.context_id || null,
            (body.title || "Avatar Video").trim() || "Avatar Video",
            script,
            body.language || "en",
            user.entitlements.resolution,
            user.entitlements.watermark ? 1 : 0,
            crypto.randomUUID(),
            estDuration,
            script.length,
            now
          )
          .run();
        const video = await env.DB.prepare(
          `SELECT v.*, a.name AS avatar_name, a.accent_color AS avatar_color, a.thumbnail_url AS avatar_thumb
           FROM videos v LEFT JOIN avatars a ON v.avatar_id = a.id
           WHERE v.id = ?`
        )
          .bind(res.meta.last_row_id)
          .first();
        return json({ code: 0, video });
      }

      const videoIdMatch = path.match(/^\/api\/videos\/(\d+)$/);
      if (videoIdMatch) {
        const videoId = Number(videoIdMatch[1]);
        const existingVid = await env.DB.prepare(
          `SELECT v.*, a.name AS avatar_name, a.accent_color AS avatar_color
           FROM videos v LEFT JOIN avatars a ON v.avatar_id = a.id
           WHERE v.id = ? AND v.user_id = ?`
        )
          .bind(videoId, user.id)
          .first();
        if (!existingVid) return json({ code: 404, msg: "Video not found" }, 404);

        if (request.method === "GET") {
          return json({ code: 0, video: existingVid });
        }

        if (request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM videos WHERE id = ? AND user_id = ?")
            .bind(videoId, user.id)
            .run();
          return json({ code: 0 });
        }
      }

      return json({ code: 404, msg: "API endpoint not found" }, 404);
    } catch (err) {
      console.error(JSON.stringify({ level: "error", path, message: err.message }));
      return json({ code: 500, msg: "Internal server error" }, 500);
    }
  },
};
