"""SQLite persistence layer for skai-avatar Premier."""

import sqlite3
import time
from contextlib import contextmanager
from .config import DB_PATH


SCHEMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free',
    subscription_status TEXT NOT NULL DEFAULT 'inactive',
    stripe_customer_id TEXT DEFAULT '',
    stripe_subscription_id TEXT DEFAULT '',
    license_key TEXT UNIQUE DEFAULT '',
    current_period_end INTEGER DEFAULT 0,
    is_guest INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contexts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    persona TEXT DEFAULT '',
    audience TEXT DEFAULT '',
    tone TEXT DEFAULT 'Confident & Clear',
    system_prompt TEXT DEFAULT '',
    glossary TEXT DEFAULT '',
    memory_notes TEXT DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS avatars (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    name TEXT NOT NULL,
    role TEXT DEFAULT 'Presenter',
    voice_lang TEXT DEFAULT 'en',
    accent_color TEXT DEFAULT '#6366f1',
    thumbnail_url TEXT DEFAULT '',
    video_path TEXT DEFAULT '',
    is_preset INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    avatar_id INTEGER,
    context_id INTEGER,
    title TEXT NOT NULL,
    script_text TEXT NOT NULL,
    enhanced_script TEXT DEFAULT '',
    language TEXT DEFAULT 'en',
    quality TEXT DEFAULT '720p',
    watermarked INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'draft',
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT DEFAULT '',
    job_code TEXT DEFAULT '',
    output_url TEXT DEFAULT '',
    duration_sec REAL DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'usd',
    reference TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    hits INTEGER NOT NULL DEFAULT 1,
    reset_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS used_nonces (
    nonce TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'checkout',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS security_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    event TEXT NOT NULL,
    detail TEXT DEFAULT '',
    ip TEXT DEFAULT '',
    created_at INTEGER NOT NULL
);
"""

PRESET_AVATARS = [
    ("Rush", "3D Doodle Cyber Fox • Executive Keynotes", "en", "#6366f1", "/assets/avatars/rush.svg"),
    ("Magil", "3D Doodle Studio Owl • Product & Tech", "en", "#0ea5e9", "/assets/avatars/magil.svg"),
    ("Lishi", "3D Doodle Red Panda • Bilingual Creator", "zh", "#ec4899", "/assets/avatars/lishi.svg"),
    ("Vedh", "3D Doodle Tech Koala • AI Engineering", "en", "#10b981", "/assets/avatars/vedh.svg"),
]


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


@contextmanager
def db_session():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
        existing = conn.execute("SELECT COUNT(*) AS cnt FROM avatars WHERE is_preset = 1").fetchone()["cnt"]
        if existing == 0:
            now = int(time.time())
            for name, role, lang, color, thumb in PRESET_AVATARS:
                conn.execute(
                    """
                    INSERT INTO avatars (user_id, name, role, voice_lang, accent_color, thumbnail_url, is_preset, created_at)
                    VALUES (NULL, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (name, role, lang, color, thumb, now),
                )
