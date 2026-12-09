"""Authentication, JWT tokens, and Premier ($10/mo) plan entitlements."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from functools import wraps
from flask import request, jsonify, g
from .config import SECRET_KEY, TOKEN_TTL_SECONDS, PREMIER_PRICE_USD
from .db import db_session

LICENSE_KEY_RE = re.compile(r"^SKAI-PREMIER-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$")

PLAN_DEFINITIONS = {
    "free": {
        "plan": "free",
        "name": "Public Starter",
        "price_usd": 0,
        "billing_cycle": "forever",
        "max_context_chars": 300,
        "full_context_enabled": False,
        "max_context_vaults": 1,
        "max_avatars": 2,
        "max_renders_per_month": 3,
        "resolution": "720p",
        "watermark": True,
        "ai_context_enhancer": False,
        "app_sync": False,
        "features": [
            "Public Web Studio + Desktop App access",
            "Up to 300 characters per script (Basic Context)",
            "Up to 2 custom avatars & 3 renders / month",
            "720p export with skai.avatar watermark",
        ],
    },
    "premier": {
        "plan": "premier",
        "name": "Premier Full Context",
        "price_usd": PREMIER_PRICE_USD,
        "billing_cycle": "month",
        "max_context_chars": 15000,
        "full_context_enabled": True,
        "max_context_vaults": 100,
        "max_avatars": 999,
        "max_renders_per_month": 999,
        "resolution": "1080p HD",
        "watermark": False,
        "ai_context_enhancer": True,
        "app_sync": True,
        "features": [
            "Full Context Engine unlocked (up to 15,000 chars / script)",
            "AI Script & Persona Context Enhancer + Memory Vaults",
            "Unlimited custom avatars & 8-language XTTS v2 voice cloning",
            "1080p HD lip-sync renders with zero watermark",
            "Cross-platform sync across Web Studio & Desktop Apps",
        ],
    },
}


def get_entitlements(plan: str) -> dict:
    return PLAN_DEFINITIONS.get(plan if plan in PLAN_DEFINITIONS else "free", PLAN_DEFINITIONS["free"])


def hash_password(password: str, salt: str = None) -> tuple:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return base64.b64encode(digest).decode("ascii"), salt


def verify_password(password: str, stored_hash: str, salt: str) -> bool:
    candidate, _ = hash_password(password, salt)
    return hmac.compare_digest(candidate, stored_hash)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(s: str) -> bytes:
    padding = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + padding)


def create_token(user_id: int, email: str) -> str:
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    now = int(time.time())
    payload = _b64url_encode(
        json.dumps({"sub": user_id, "email": email, "iat": now, "exp": now + TOKEN_TTL_SECONDS}).encode()
    )
    signing_input = f"{header}.{payload}".encode()
    sig = _b64url_encode(hmac.new(SECRET_KEY.encode(), signing_input, hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def decode_token(token: str) -> dict | None:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b, payload_b, sig_b = parts
        signing_input = f"{header_b}.{payload_b}".encode()
        expected_sig = _b64url_encode(hmac.new(SECRET_KEY.encode(), signing_input, hashlib.sha256).digest())
        if not hmac.compare_digest(sig_b, expected_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def generate_license_key() -> str:
    blocks = [secrets.token_hex(2).upper() for _ in range(3)]
    return f"SKAI-PREMIER-{'-'.join(blocks)}"


def _hkdf_sha512(info: bytes, length: int = 32) -> bytes:
    """RFC 5869 HKDF-Extract + Expand (SHA-512) deriving purpose-separated subkeys from SECRET_KEY."""
    salt = b"skai.avatar-premier-hkdf-v2"
    prk = hmac.new(salt, SECRET_KEY.encode("utf-8"), hashlib.sha512).digest()
    okm = bytearray()
    t = b""
    counter = 1
    while len(okm) < length:
        t = hmac.new(prk, t + info + bytes([counter]), hashlib.sha512).digest()
        okm.extend(t)
        counter += 1
    return bytes(okm[:length])


def sign_license_certificate(payload: dict) -> str:
    """Sign a Premier license payload using HKDF-SHA-512 derived HMAC-SHA-512."""
    body_b = _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    key = _hkdf_sha512(b"skai-license-cert-v2", 64)
    sig_b = _b64url_encode(hmac.new(key, body_b.encode("ascii"), hashlib.sha512).digest())
    return f"SKAI-CERT-PY.{body_b}.{sig_b}"


def verify_license_certificate(cert: str) -> dict | None:
    try:
        parts = cert.strip().split(".")
        if len(parts) != 3 or parts[0] != "SKAI-CERT-PY":
            return None
        key = _hkdf_sha512(b"skai-license-cert-v2", 64)
        expected = _b64url_encode(hmac.new(key, parts[1].encode("ascii"), hashlib.sha512).digest())
        if not hmac.compare_digest(parts[2], expected):
            return None
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
        if payload.get("exp", 0) and payload["exp"] < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def create_checkout_challenge(user_id: int, ttl_seconds: int = 900) -> tuple[str, str]:
    """Create a single-use HMAC-SHA-512 signed checkout nonce for $10/mo Premier upgrades."""
    nonce = secrets.token_urlsafe(24)
    now = int(time.time())
    payload = {"sub": user_id, "nonce": nonce, "plan": "premier", "amount_usd": 10, "iat": now, "exp": now + ttl_seconds}
    body_b = _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    key = _hkdf_sha512(b"skai-checkout-challenge-v2", 64)
    sig_b = _b64url_encode(hmac.new(key, body_b.encode("ascii"), hashlib.sha512).digest())
    return nonce, f"SKAI-CHK.{body_b}.{sig_b}"


def verify_checkout_challenge(challenge_token: str, expected_user_id: int) -> dict | None:
    try:
        parts = str(challenge_token or "").strip().split(".")
        if len(parts) != 3 or parts[0] != "SKAI-CHK":
            return None
        key = _hkdf_sha512(b"skai-checkout-challenge-v2", 64)
        expected = _b64url_encode(hmac.new(key, parts[1].encode("ascii"), hashlib.sha512).digest())
        if not hmac.compare_digest(parts[2], expected):
            return None
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        if int(payload.get("sub", -1)) != int(expected_user_id):
            return None
        if payload.get("plan") != "premier" or payload.get("amount_usd") != 10:
            return None
        return payload
    except Exception:
        return None


def serialize_user(row) -> dict:
    plan = row["plan"]
    # Auto-downgrade if subscription expired
    now = int(time.time())
    if plan == "premier" and row["current_period_end"] and row["current_period_end"] < now:
        plan = "free"
    entitlements = get_entitlements(plan)
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "plan": plan,
        "subscription_status": row["subscription_status"],
        "license_key": row["license_key"] if plan == "premier" else "",
        "current_period_end": row["current_period_end"],
        "is_guest": bool(row["is_guest"]),
        "entitlements": entitlements,
    }


def get_current_user():
    auth_header = request.headers.get("Authorization", "")
    token = ""
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()

    if not token:
        return None

    payload = decode_token(token)
    if not payload:
        return None

    with db_session() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (payload["sub"],)).fetchone()
        if not row:
            return None
        return serialize_user(row)


def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"code": 401, "msg": "Authentication required"}), 401
        g.current_user = user
        return fn(*args, **kwargs)

    return wrapper
