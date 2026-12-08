"""Configuration for skai-avatar Premier Public Web & API Server."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
WEBSITE_DIR = BASE_DIR / "website"
DATA_DIR = Path(os.environ.get("SKAI_DATA_DIR", BASE_DIR / "server_data"))
UPLOAD_DIR = DATA_DIR / "uploads"
OUTPUT_DIR = DATA_DIR / "outputs"
DB_PATH = Path(os.environ.get("SKAI_DB_PATH", DATA_DIR / "skai_premier.db"))

for _d in (DATA_DIR, UPLOAD_DIR, OUTPUT_DIR):
    _d.mkdir(parents=True, exist_ok=True)

HOST = os.environ.get("SKAI_HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", os.environ.get("SKAI_PORT", "8080")))
PUBLIC_URL = os.environ.get("PUBLIC_URL", f"http://127.0.0.1:{PORT}")

SECRET_KEY = os.environ.get("SKAI_SECRET_KEY", "skai-premier-dev-secret-change-in-production")
TOKEN_TTL_SECONDS = int(os.environ.get("SKAI_TOKEN_TTL", str(60 * 60 * 24 * 30)))

# Optional Stripe billing configuration ($10/month Premier Full Context)
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_PUBLISHABLE_KEY = os.environ.get("STRIPE_PUBLISHABLE_KEY", "")
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
STRIPE_PRICE_ID_PREMIER = os.environ.get("STRIPE_PRICE_ID_PREMIER", "")
PREMIER_PRICE_USD = 10
PREMIER_PRICE_CENTS = 1000

# Downstream AI microservices (local or remote GPU cluster)
ASR_URL = os.environ.get("ASR_URL", "http://127.0.0.1:10095")
TTS_URL = os.environ.get("TTS_URL", "http://127.0.0.1:18180")
VIDEO_URL = os.environ.get("VIDEO_URL", "http://127.0.0.1:8383")

# Optional LLM key for live AI Context Enhancement
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
