/**
 * skai.avatar Premier — Standard RSA-4096 + Post-Quantum (ML-KEM-768) Hybrid Cryptography
 * Provides:
 *   - HKDF-SHA-512 + AES-256-GCM private key wrapping stored in D1 (never plaintext)
 *   - RSA-OAEP-4096 (SHA-512) + AES-256-GCM hybrid payment/checkout envelope decryption
 *   - Optional NIST FIPS 203 ML-KEM-768 probing when exposed by runtime
 *   - RSA-PSS-4096 (SHA-512) tamper-proof Premier License Certificate signing & verification
 *   - Timing-safe Stripe Webhook v1 HMAC-SHA256 verification with 300s replay guard
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function timingSafeEqualStr(a, b) {
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  if (ab.byteLength !== bb.byteLength) return false;
  return crypto.subtle.timingSafeEqual(ab, bb);
}

async function deriveAesWrapKey(secret) {
  const baseKey = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-512",
      salt: enc.encode("skai-avatar-premier-keywrap-salt-v2"),
      info: enc.encode("aes-256-gcm-keystore"),
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptPrivateJwk(jwk, secret) {
  const wrapKey = await deriveAesWrapKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      wrapKey,
      enc.encode(JSON.stringify(jwk))
    )
  );
  return JSON.stringify({ iv: b64urlEncode(iv), ct: b64urlEncode(ct) });
}

async function decryptPrivateJwk(wrappedJson, secret) {
  const { iv, ct } = JSON.parse(wrappedJson);
  const wrapKey = await deriveAesWrapKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64urlDecode(iv) },
    wrapKey,
    b64urlDecode(ct)
  );
  return JSON.parse(dec.decode(new Uint8Array(plain)));
}

async function getOrCreateRsaKeyPair(db, secret, kid, algoParams, usages) {
  const existing = await db
    .prepare("SELECT * FROM security_keys WHERE kid = ?")
    .bind(kid)
    .first();

  if (existing) {
    const publicJwk = JSON.parse(existing.public_jwk);
    const privateJwk = await decryptPrivateJwk(existing.private_jwk_enc, secret);
    const publicKey = await crypto.subtle.importKey("jwk", publicJwk, algoParams, true, [
      usages[0] === "encrypt" ? "encrypt" : "verify",
    ]);
    const privateKey = await crypto.subtle.importKey("jwk", privateJwk, algoParams, false, [
      usages[1] === "decrypt" ? "decrypt" : "sign",
    ]);
    return { kid, publicKey, privateKey, publicJwk };
  }

  const kp = await crypto.subtle.generateKey(algoParams, true, usages);
  const publicJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const wrapped = await encryptPrivateJwk(privateJwk, secret);
  const now = Math.floor(Date.now() / 1000);

  await db
    .prepare(
      "INSERT OR IGNORE INTO security_keys (kid, alg, public_jwk, private_jwk_enc, created_at) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(kid, algoParams.name, JSON.stringify(publicJwk), wrapped, now)
    .run();

  const saved = await db
    .prepare("SELECT * FROM security_keys WHERE kid = ?")
    .bind(kid)
    .first();
  if (saved && saved.public_jwk !== JSON.stringify(publicJwk)) {
    const savedPubJwk = JSON.parse(saved.public_jwk);
    const savedPrivJwk = await decryptPrivateJwk(saved.private_jwk_enc, secret);
    const savedPubKey = await crypto.subtle.importKey("jwk", savedPubJwk, algoParams, true, [
      usages[0] === "encrypt" ? "encrypt" : "verify",
    ]);
    const savedPrivKey = await crypto.subtle.importKey("jwk", savedPrivJwk, algoParams, false, [
      usages[1] === "decrypt" ? "decrypt" : "sign",
    ]);
    return { kid, publicKey: savedPubKey, privateKey: savedPrivKey, publicJwk: savedPubJwk };
  }

  return { kid, publicKey: kp.publicKey, privateKey: kp.privateKey, publicJwk };
}

async function tryDetectMlKem768() {
  try {
    const kp = await crypto.subtle.generateKey("ML-KEM-768", true, [
      "encapsulateKey",
      "decapsulateKey",
    ]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey));
    return { supported: true, spki_b64: b64urlEncode(spki) };
  } catch {
    return { supported: false, spki_b64: null };
  }
}

export async function ensureServerSecurity(db, secret) {
  const [oaep, pss, pqc] = await Promise.all([
    getOrCreateRsaKeyPair(
      db,
      secret,
      "rsa-oaep-4096-v2",
      {
        name: "RSA-OAEP",
        modulusLength: 4096,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-512",
      },
      ["encrypt", "decrypt"]
    ),
    getOrCreateRsaKeyPair(
      db,
      secret,
      "rsa-pss-4096-v2",
      {
        name: "RSA-PSS",
        modulusLength: 4096,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-512",
      },
      ["verify", "sign"]
    ),
    tryDetectMlKem768(),
  ]);

  return { oaep, pss, pqc };
}

export async function signLicenseCertificate(pssKey, payload) {
  const bodyB64 = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "RSA-PSS", saltLength: 64 },
      pssKey.privateKey,
      enc.encode(bodyB64)
    )
  );
  return `SKAI-CERT-V2.${bodyB64}.${b64urlEncode(sig)}`;
}

export async function verifyLicenseCertificate(pssKey, certStr) {
  try {
    const parts = String(certStr || "").split(".");
    if (parts.length !== 3 || parts[0] !== "SKAI-CERT-V2") return null;
    const [, bodyB64, sigB64] = parts;
    const ok = await crypto.subtle.verify(
      { name: "RSA-PSS", saltLength: 64 },
      pssKey.publicKey,
      b64urlDecode(sigB64),
      enc.encode(bodyB64)
    );
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(b64urlDecode(bodyB64)));
    if ((payload.exp || 0) < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function decryptPaymentEnvelope(oaepKey, envelope) {
  if (
    !envelope ||
    !envelope.wrapped_key_b64 ||
    !envelope.iv_b64 ||
    !envelope.ciphertext_b64
  ) {
    throw new Error("Missing RSA-OAEP-4096 + AES-256-GCM encrypted checkout envelope");
  }
  const rawAesKey = await crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    oaepKey.privateKey,
    b64urlDecode(envelope.wrapped_key_b64)
  );
  const aesKey = await crypto.subtle.importKey(
    "raw",
    rawAesKey,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );
  const plainBuf = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: b64urlDecode(envelope.iv_b64),
      additionalData: enc.encode("skai-premier-checkout-v2"),
    },
    aesKey,
    b64urlDecode(envelope.ciphertext_b64)
  );
  return JSON.parse(dec.decode(new Uint8Array(plainBuf)));
}

export async function verifyStripeWebhookSignature(payloadText, sigHeader, webhookSecret) {
  if (!sigHeader || !webhookSecret) return false;
  const parts = {};
  for (const item of sigHeader.split(",")) {
    const idx = item.indexOf("=");
    if (idx > 0) parts[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
  }
  const ts = Number(parts.t || 0);
  const v1 = parts.v1 || "";
  if (!ts || !v1) return false;
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(`${ts}.${payloadText}`))
  );
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqualStr(hex, v1);
}
