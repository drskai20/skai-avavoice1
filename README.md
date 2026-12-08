# skai.avatar Premier — AI Avatar Studio for Web, Cloud & Desktop Apps

[![Live Web Studio](https://img.shields.io/badge/Live%20Web%20Studio-skai--avatar--premier.drskapps.workers.dev-6366f1?style=for-the-badge)](https://skai-avatar-premier.drskapps.workers.dev/studio)
[![Premier Plan](https://img.shields.io/badge/Premier%20Full%20Context-%2410%2Fmonth-06b6d4?style=for-the-badge)](https://skai-avatar-premier.drskapps.workers.dev/#pricing)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=for-the-badge)](LICENSE)

**skai.avatar Premier** is an open, full-stack **AI Avatar Video Platform** spanning:
1. **Live Public Web Portal & Browser Studio** (`website/` deployed on Cloudflare Workers + Static Assets)
2. **\$10/month Premier Full Context Subscription & Billing Engine** (`cloudflare-worker/` on D1 + `server/` on Flask/SQLite with Stripe Checkout & webhook support)
3. **Cross-Platform Desktop Apps** (`src/` built with Electron + Vue 3 + Pinia + TDesign for macOS, Windows, and Linux)
4. **Open-Source Local/GPU AI Microservices** (`ai_services/`: `faster-whisper` ASR, Coqui `XTTS v2` 8-language voice cloning, and `Wav2Lip` lip-sync synthesis)
5. **Zero-Dependency JS & Python SDKs** (`sdk/`) so developers can embed avatar synthesis and Full Context memory into their own applications.

- **Live Public Landing & Pricing**: https://skai-avatar-premier.drskapps.workers.dev
- **Live Browser Web Studio**: https://skai-avatar-premier.drskapps.workers.dev/studio
- **Developer Integration & App Blueprints**: [docs/INTEGRATION_GUIDE.md](docs/INTEGRATION_GUIDE.md)
- **SDK Quickstarts**: [sdk/README.md](sdk/README.md)

---

## Why skai.avatar Premier? (Public Starter vs. \$10/mo Full Context)

| Feature | Public Starter (`$0/mo`) | Premier Full Context (`$10/mo`) |
|---|---|---|
| **Script Context Window** | `300` characters / clip | **`15,000` characters / clip (50×)** |
| **Context Vaults** | 1 basic profile | **Unlimited Persona, Audience, Tone, Glossary & Memory Vaults** |
| **AI Context Enhancer** | — | **Built-in 1-click script expansion & tone optimization** |
| **Avatars & Voice Cloning** | 2 custom avatars, 3 renders/mo | **Unlimited avatars & 8-language XTTS v2 voice cloning** |
| **Video Output** | 720p (watermarked) | **1080p HD, zero watermark** |
| **Cross-Platform Sync** | Browser / Local only | **Universal `SKAI-PREMIER-...` License Key across Web & Desktop Apps** |

---

## Architecture Overview

```mermaid
flowchart LR
    U[Public Users & External Apps] -->|Browser / REST / SDK| Edge[Cloudflare Worker + D1<br/>skai-avatar-premier.drskapps.workers.dev]
    D[Desktop Apps<br/>Electron + Vue 3] -->|License Key & Context Sync| Edge
    D -->|Local HTTP| AI
    Self[Self-Hosted Python Server<br/>server/app.py + Docker] -->|Orchestration| AI
    subgraph AI [Open-Source AI Engines]
        ASR[ASR :10095<br/>faster-whisper]
        TTS[TTS :18180<br/>Coqui XTTS v2]
        VID[Video :8383<br/>Wav2Lip + FFmpeg]
    end
```

---

## Quick Start for Users & Builders

### 1. Use Live in Browser (Zero Setup)
Open **https://skai-avatar-premier.drskapps.workers.dev/studio** to test instant guest mode, create avatars, manage Context Vaults, or upgrade to **Premier Full Context (\$10/month)** and copy your `SKAI-PREMIER-...` license key.

### 2. Run Self-Hosted Web Studio + API Server (Python / Docker)
```bash
cd skai-Avatar
pip install -r server/requirements.txt
python3 -m server.app
# Opens Landing at http://127.0.0.1:8080 and Studio at http://127.0.0.1:8080/studio
```
Or with Docker:
```bash
cp .env.example .env
docker compose up -d --build
```

### 3. Deploy to Cloudflare Workers + D1
```bash
cd skai-Avatar/cloudflare-worker
wrangler d1 execute skai-avatar-premier-db --remote --file=schema.sql
wrangler secret put SKAI_SECRET_KEY
wrangler deploy
```

### 4. Run Local AI Microservices + Native Desktop App
```bash
# Start local open-source AI engines (ASR:10095, TTS:18180, Video:8383)
npm run setup:mac-ai
npm run start:mac-ai

# Run or package Electron Desktop App (macOS .dmg / Windows .exe / Linux .AppImage)
npm install
npm run dev          # Live desktop development
npm run build:mac    # Package macOS .dmg
```

---

## Build Further Applications with the SDK

Install nothing — copy [sdk/skai-avatar-sdk.js](sdk/skai-avatar-sdk.js) or [sdk/skai_avatar_client.py](sdk/skai_avatar_client.py) into your project:

```js
import { SkaiAvatarClient } from "./sdk/skai-avatar-sdk.js";

const skai = new SkaiAvatarClient();
await skai.guestLogin();

// Or activate your $10/mo Premier license key for 15,000-char Full Context:
// await skai.activateLicense("SKAI-PREMIER-XXXX-XXXX-XXXX");

const { avatars } = await skai.listAvatars();
const { video } = await skai.generateVideo({
  title: "Product Onboarding Clip",
  scriptText: "Welcome! Your personalized AI workspace is ready.",
  avatarId: avatars[0].id,
});
```

See **[docs/INTEGRATION_GUIDE.md](docs/INTEGRATION_GUIDE.md)** for full REST API schemas, Context Vault architecture, and 5 complete application blueprints (SaaS onboarding, autonomous AI news anchors, multilingual e-learning, enterprise hybrid deployments, and white-label creator SaaS).

---

## Repository Map

```text
skai-Avatar/
├── cloudflare-worker/       # Live Cloudflare Workers Edge API + D1 SQLite schema
│   ├── src/worker.js        # Edge auth, $10/mo Premier billing, Context Engine, videos
│   ├── schema.sql           # D1 relational schema + preset avatars
│   └── wrangler.jsonc       # Workers Assets, D1 binding, observability config
├── server/                  # Self-hosted Python Flask + SQLite backend & tests
│   ├── app.py               # REST API + static web server + Stripe webhook handler
│   ├── auth.py              # PBKDF2-SHA256 + HMAC JWT + plan entitlements
│   ├── context_engine.py    # Full Context Vault script enhancer (LLM optional)
│   └── test_premier_api.py  # Automated API & billing test suite
├── website/                 # Public portal & Live Web Studio UI
│   ├── index.html           # Landing page, Full Context comparison & pricing
│   └── studio.html          # Browser Avatar Studio, Context Vaults & Checkout modal
├── sdk/                     # Zero-dependency JS & Python SDKs for external apps
├── docs/                    # Architecture & Application Blueprints
├── src/                     # Electron + Vue 3 + Pinia + TDesign Desktop App
├── ai_services/             # faster-whisper (ASR), Coqui XTTS v2 (TTS), Wav2Lip (Video)
├── Dockerfile               # Production container image
├── docker-compose.yml       # Local/cloud container orchestration
└── render.yaml              # One-click Render deployment manifest
```

---

## Verification & Tests

```bash
# Python backend & billing test suite
python3 -m unittest server.test_premier_api -v

# JavaScript & Edge Worker syntax checks
node --check cloudflare-worker/src/worker.js
node --check sdk/skai-avatar-sdk.js
node --check website/studio.js
```

---

## License

MIT License — see individual AI model licenses (`faster-whisper` MIT, `Coqui TTS XTTS v2` CPML, `Wav2Lip` Apache 2.0) in [PRODUCTION_GUIDE.md](PRODUCTION_GUIDE.md).
