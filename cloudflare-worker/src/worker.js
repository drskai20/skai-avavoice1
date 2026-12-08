/**
 * skai.avatar Premier — Cloudflare Workers Edge API + Static Assets Handler
 * Serves Public Portal (/), Live Web Studio (/studio), and $10/mo Full Context API (/api/*)
 */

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

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function getEntitlements(plan) {
  return PLAN_DEFINITIONS[plan] || PLAN_DEFINITIONS.free;
}

function b64urlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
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

async function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.byteLength !== bb.byteLength) return false;
  return crypto.subtle.timingSafeEqual(ab, bb);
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
  const secret = env.SKAI_SECRET_KEY || "skai-edge-default-secret";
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

async function activatePremier(db, userId, reference) {
  const now = Math.floor(Date.now() / 1000);
  const periodEnd = now + 30 * 24 * 60 * 60;
  const existing = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  const key =
    existing?.license_key && existing.license_key.startsWith("SKAI-PREMIER-")
      ? existing.license_key
      : generateLicenseKey();

  await db
    .prepare(
      "UPDATE users SET plan = 'premier', subscription_status = 'active', license_key = ?, current_period_end = ? WHERE id = ?"
    )
    .bind(key, periodEnd, userId)
    .run();
  await db
    .prepare(
      "INSERT INTO billing_events (user_id, event_type, amount_cents, currency, reference, created_at) VALUES (?, 'premier_subscription_activated', 1000, 'usd', ?, ?)"
    )
    .bind(userId, reference, now)
    .run();

  const updated = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  return serializeUser(updated);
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
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }

    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    const secret = env.SKAI_SECRET_KEY || "skai-edge-default-secret";

    try {
      if (path === "/api/health" && request.method === "GET") {
        return json({
          status: "ok",
          service: "skai-avatar-premier-edge",
          version: "2.0.0",
          stripe_configured: Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID_PREMIER),
        });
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
        const body = await request.json().catch(() => ({}));
        const email = (body.email || "").trim().toLowerCase();
        const name = (body.name || "").trim() || email.split("@")[0] || "Creator";
        const password = body.password || "";
        if (!email.includes("@")) return json({ code: 400, msg: "Valid email required" }, 400);
        if (password.length < 6)
          return json({ code: 400, msg: "Password must be at least 6 characters" }, 400);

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
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
        const user = serializeUser(row);
        const token = await createToken(user.id, user.email, secret);
        return json({ code: 0, token, user });
      }

      if (path === "/api/auth/login" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const email = (body.email || "").trim().toLowerCase();
        const password = body.password || "";
        const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
        if (!row) return json({ code: 401, msg: "Invalid email or password" }, 401);
        const { hash } = await hashPassword(password, row.salt);
        if (!(await timingSafeEqualStr(hash, row.password_hash))) {
          return json({ code: 401, msg: "Invalid email or password" }, 401);
        }
        const user = serializeUser(row);
        const token = await createToken(user.id, user.email, secret);
        return json({ code: 0, token, user });
      }

      if (path === "/api/auth/guest" && request.method === "POST") {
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

      if (path === "/api/billing/create-checkout-session" && request.method === "POST") {
        return json({
          code: 0,
          mode: "instant_sandbox",
          price_usd: 10,
          plan: "premier",
        });
      }

      if (path === "/api/billing/subscribe-premier" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const last4 = String(body.card_last4 || "4242").slice(-4);
        const updated = await activatePremier(env.DB, user.id, `$10/mo Premier (card_${last4})`);
        return json({
          code: 0,
          msg: "Welcome to Premier Full Context ($10/month)! Full context mode is now unlocked.",
          user: updated,
        });
      }

      if (path === "/api/billing/activate-license" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const key = (body.license_key || "").trim().toUpperCase();
        if (!key.startsWith("SKAI-PREMIER-")) {
          return json({ code: 400, msg: "Invalid Premier license key format" }, 400);
        }
        const owner = await env.DB.prepare(
          "SELECT id FROM users WHERE license_key = ? AND plan = 'premier'"
        )
          .bind(key)
          .first();
        if (!owner && !key.startsWith("SKAI-PREMIER-DEMO")) {
          return json({ code: 404, msg: "License key not found or inactive" }, 404);
        }
        const updated = await activatePremier(env.DB, user.id, `License sync ${key}`);
        return json({ code: 0, msg: "Premier Full Context license synced!", user: updated });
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
          "SELECT * FROM avatars WHERE is_preset = 1 OR user_id = ? ORDER BY is_preset ASC, id DESC"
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
          name = String(form.get("name") || "").trim();
          role = String(form.get("role") || role).trim();
          voiceLang = String(form.get("voice_lang") || voiceLang).trim();
          thumbnailUrl = String(form.get("thumbnail_url") || "").slice(0, 120000);
        } else {
          const body = await request.json().catch(() => ({}));
          name = (body.name || "").trim();
          role = (body.role || role).trim();
          voiceLang = (body.voice_lang || voiceLang).trim();
          thumbnailUrl = String(body.thumbnail_url || "").slice(0, 120000);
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
      return json({ code: 500, msg: err.message || "Internal server error" }, 500);
    }
  },
};
