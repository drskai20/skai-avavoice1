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
  updated_at INTEGER NOT NULL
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
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  reference TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS security_keys (
  kid TEXT PRIMARY KEY,
  alg TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  private_jwk_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS used_nonces (
  nonce TEXT PRIMARY KEY,
  user_id INTEGER,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS security_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  event_type TEXT NOT NULL,
  ip TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

INSERT OR REPLACE INTO avatars (id, user_id, name, role, voice_lang, accent_color, thumbnail_url, video_path, is_preset, created_at)
VALUES
  (1, NULL, 'Rush', '3D Doodle Cyber Fox • Executive Keynotes', 'en', '#6366f1', '/assets/avatars/rush.svg', '', 1, 1733650000),
  (2, NULL, 'Magil', '3D Doodle Studio Owl • Product & Tech', 'en', '#0ea5e9', '/assets/avatars/magil.svg', '', 1, 1733650000),
  (3, NULL, 'Lishi', '3D Doodle Red Panda • Bilingual Creator', 'zh', '#ec4899', '/assets/avatars/lishi.svg', '', 1, 1733650000),
  (4, NULL, 'Vedh', '3D Doodle Tech Koala • AI Engineering', 'en', '#10b981', '/assets/avatars/vedh.svg', '', 1, 1733650000);
