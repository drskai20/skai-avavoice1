# Integration Guide & Application Blueprints

This guide explains how developers and product teams can understand **skai.avatar Premier** under the hood and integrate its **Full Context Engine**, **Web Studio**, **Desktop App Sync**, and **REST APIs** into further applications.

---

## 1. System Architecture

skai.avatar Premier separates **Edge/Cloud Control Plane** (authentication, `$10/mo` subscription entitlements, Context Vaults, job orchestration) from **AI Synthesis Engines** (ASR, Voice Cloning TTS, Lip-Sync Video):

```mermaid
flowchart LR
    Ext["External Apps / AI Agents"] -->|REST / JS & Python SDK| API
    Web["Live Web Studio (/studio)"] -->|JWT + HTTPS| API
    Desktop["Electron Desktop Apps (Mac/Win/Linux)"] -->|License Key + Cloud Sync| API

    subgraph API ["Cloud & Edge Control Plane"]
        Edge["Cloudflare Worker + D1<br/>(Public Edge)"]
        Flask["Python Flask Server + SQLite<br/>(Self-Hosted / Docker)"]
    end

    API -->|Full Context Vaults| Ctx["Context Engine<br/>(Persona, Audience, Glossary, Memory)"]
    API -->|Synthesis Jobs| AI

    subgraph AI ["Open-Source AI Microservices"]
        ASR["ASR :10095<br/>faster-whisper"]
        TTS["TTS :18180<br/>Coqui XTTS v2"]
        VID["Video :8383<br/>Wav2Lip + FFmpeg"]
    end
```

---

## 2. How the Full Context Engine Works

Unlike single-prompt text-to-video tools, **skai.avatar Premier** models **Context Vaults** as structured memory records attached to every avatar video request:

| Field | Purpose | Example |
|---|---|---|
| `persona` | Who the avatar represents | `"Alex Rivera, Head of Product"` |
| `audience` | Who is watching | `"Enterprise CTOs & Founders"` |
| `tone` | Spoken delivery register | `"Authoritative, warm, concise"` |
| `system_prompt` | Brand positioning & compliance rules | `"Always emphasize offline privacy + cloud sync"` |
| `glossary` | Brand names & pronunciation terms | `"skai.avatar, XTTS v2, Wav2Lip"` |
| `memory_notes` | Cross-session narrative continuity | `"Episode 2: follow up on Q4 launch metrics"` |

### Plan Entitlement Matrix

| Capability | Public Starter (`$0/mo`) | Premier Full Context (`$10/mo`) |
|---|---|---|
| Script Context Window | `300` chars | `15,000` chars |
| Context Vaults | `1` vault | `100` vaults |
| AI Full Context Enhancer | Locked (`403 upgrade_required`) | Unlocked (`POST /api/context/enhance`) |
| Custom Avatars | `2` | Unlimited (`999`) |
| Monthly Renders | `3` / month | Unlimited (`999`) |
| Export Quality | `720p` (watermarked) | `1080p HD` (zero watermark) |
| Web + Desktop Sync Key | — | `SKAI-PREMIER-XXXX-XXXX-XXXX` |

---

## 3. REST API Reference

Base URL (Live Public Edge): `https://skai-avatar-premier.drskapps.workers.dev`

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Service & AI subsystem health check |
| `GET` | `/api/plans` | Public | Starter vs `$10/mo` Premier plan specs |
| `GET` | `/api/downloads/info` | Public | Web & Desktop platform manifests |
| `POST` | `/api/auth/guest` | Public | Instant guest JWT session |
| `POST` | `/api/auth/register` | Public | Create persistent public account |
| `POST` | `/api/auth/login` | Public | Authenticate and receive JWT |
| `GET` | `/api/auth/me` | Bearer | Current user, plan, and usage counters |
| `POST` | `/api/billing/create-checkout-session` | Bearer | Start Stripe Checkout (or sandbox mode) |
| `POST` | `/api/billing/subscribe-premier` | Bearer | Activate `$10/mo` Premier + generate license key |
| `POST` | `/api/billing/activate-license` | Bearer | Sync Premier across apps with `SKAI-PREMIER-...` |
| `POST` | `/api/billing/webhook` | Stripe Sig | Handle Stripe subscription lifecycle webhooks |
| `GET/POST` | `/api/contexts` | Bearer | Read or create Context Vaults |
| `POST` | `/api/context/enhance` | Bearer (Premier) | Expand & polish draft using Context Vault |
| `GET/POST` | `/api/avatars` | Bearer | List presets or upload custom avatars |
| `GET/POST` | `/api/videos` | Bearer | List renders or submit lip-sync job |

---

## 4. Five Blueprints for Further Applications

### Blueprint A: SaaS Personalized Customer Onboarding
1. Store your product's onboarding Context Vault (`persona: "Customer Success Lead"`, `glossary: your product terms`).
2. When a new user signs up in your SaaS app, trigger a webhook calling `SkaiAvatarClient.enhanceWithContext()` with the user's company name and goals.
3. Call `generateVideo()` and embed the resulting avatar walkthrough inside your welcome email or onboarding modal.

### Blueprint B: Autonomous AI Agent Video Reporter
1. Connect an LLM research agent (or scheduled cron job) to summarize daily analytics, GitHub PRs, or market briefs.
2. Pipe the bullet summary through `/api/context/enhance` using your `"Executive Daily Brief"` Context Vault (`memory_notes` updated each day for continuity).
3. Render a `1080p HD` presenter video and post it to Slack, Discord, or an internal portal.

### Blueprint C: Multilingual E-Learning & Training Generator
1. Author a single Context Vault with course glossary terms and pedagogical tone.
2. Call `/api/context/enhance` across `en`, `zh`, `ja`, `ko`, `fr`, `de`, `es`, `ar` and synthesize voice-cloned lessons using `ai_services/tts_service.py` (Coqui XTTS v2) + `video_service.py` (Wav2Lip).

### Blueprint D: Hybrid Privacy-First Enterprise Studio
1. Host the control plane on Cloudflare Workers + D1 (`cloudflare-worker/`) or Docker (`docker-compose.yml`).
2. Run `ai_services/` (`asr_service.py`, `tts_service.py`, `video_service.py`) on an internal GPU/Apple Silicon workstation so sensitive voice and face media never leave the local network.
3. Sync team entitlements with `SKAI-PREMIER-...` license keys inside the Electron Desktop App.

### Blueprint E: Monetized White-Label Creator SaaS
1. Fork this repository, set your own `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID_PREMIER`, and `STRIPE_WEBHOOK_SECRET`, and customize `PLAN_DEFINITIONS` in `server/auth.py` and `cloudflare-worker/src/worker.js`.
2. Customize `website/index.html` and `website/studio.html` branding to launch your own niche vertical (real estate tours, healthcare explainers, legal briefings, or creator studios).
