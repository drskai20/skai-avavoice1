# skai-avatar Premier Production Guide (Web & Desktop Apps)

## Overview

**skai-avatar Premier v2.0** provides both a **Live Public Web Studio** and **Native Desktop Apps** (macOS `.dmg`, Windows `.exe`, Linux `.AppImage`) backed by a unified Public API & `$10/month` **Premier Full Context** subscription engine.

| Tier | Price | Context Window | Features |
|------|-------|----------------|----------|
| **Public Starter** | **$0 / mo** | 300 chars | Public Web Studio & Desktop Apps, 1 Context Vault, 2 custom avatars, 3 renders/mo (720p watermarked) |
| **Premier Full Context** | **$10 / mo** | **15,000 chars + AI Memory** | Unlimited Context Vaults, AI Script Enhancer, unlimited avatars & 8-lang voice cloning, 1080p HD no-watermark, Web + Desktop App License Key sync |

---

## Live Public Web & API Server

Run locally or deploy publicly with Docker / Render (`render.yaml`, `Dockerfile`, `docker-compose.yml`):

```bash
# 1. Start the Premier Public Web Studio + Subscription API
cd skai-Avatar
python3 -m server.app
# Opens at http://127.0.0.1:8080 (Landing: /, Live Studio: /studio)

# 2. Or launch via Docker Compose for public hosting
cp .env.example .env
docker compose up -d --build
```

### Stripe $10/month Subscription Setup
1. Create a **$10/month** recurring Price in your Stripe Dashboard and set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID_PREMIER`, and `STRIPE_WEBHOOK_SECRET` in `.env` (or Render dashboard).
2. Point your Stripe webhook to `https://<your-domain>/api/billing/webhook` for `checkout.session.completed` and `customer.subscription.deleted`.
3. Without Stripe keys set, the built-in sandbox checkout flow lets you test the `$10/mo` upgrade and `SKAI-PREMIER-...` desktop license key sync immediately.

---

## Desktop App Installation & Sync

```bash
# Install prerequisites
brew install ffmpeg

# Install Python dependencies
cd ai_services
pip3 install -r requirements.txt

# Start AI services
bash run_services.sh --setup    # Install deps + download models
bash run_services.sh --start    # Start ASR(10095) + TTS(18180) + Video(8383)

# Build macOS client
cd ..
npm run build:mac              # Produces .dmg in dist/

# Launch and use
open dist/skai-avatar-1.0.6-mac.dmg
```

---

## Architecture

<center><img src="skai_avatar/architecture.svg" alt="skai-avatar Architecture Diagram" width="500"/></center>

*Diagram: Data flow between macOS System → Electron Client → Three Open-Source AI Services*

### Data Flow

```mermaid
graph LR
    A[macOS System] -->|video + audio| B[Electron Client]
    B -->|audio recording| C[ASR Service]
    B -->|text + ref audio| D[TTS Service]
    B -->|avatar video + text/audio| E[Video Service]
    C -->|reference text| D
    D -->|audio URL| E
    C -->|synthesized audio| E
```

### Component Details

| Component | Technology | Port | Description |
|-----------|-----------|------|-------------|
| **macOS System** | Apple Silicon MPS / Intel CPU | N/A | Homebrew ffmpeg, SQLite storage, 8GB+ RAM |
| **Electron Client** | Vue 3 + Pinia + TDesign | N/A | Desktop app, SQLite DB, IPC + HTTP localhost |
| **ASR Service** | faster-whisper | 10095 | Speech-to-text (OpenAI Whisper via CTranslate2) |
| **TTS Service** | Coqui TTS XTTS v2 | 18180 | Voice cloning + text-to-speech |
| **Video Service** | Wav2Lip | 8383 | Lip-sync video synthesis (CPU only) |

---

## AI Services

### ASR Service (Port 10095)
- **Technology**: `faster-whisper` (OpenAI Whisper via CTranslate2)
- **Purpose**: Speech-to-text transcription
- **Endpoint**: `POST /transcribe`
- **Input**: Audio file (wav/m4a/mp3/flac) + optional language code
- **Output**: Transcribed text + language detection
- **Models**: tiny, base, small, medium, large-v3 (Apple Silicon optimized)

### TTS Service (Port 18180)
- **Technology**: `Coqui TTS XTTS v2`
- **Purpose**: Voice cloning and text-to-speech
- **Endpoint**: `POST /v1/invoke`, `POST /v1/preprocess_and_tran`
- **Input**: Text + reference audio + reference text (optional)
- **Output**: WAV audio binary (24kHz)
- **Voice Cloning**: Clone from 5-10 second audio sample
- **Languages**: en, ja, ko, zh, fr, de, es, ar

### Video Service (Port 8383)
- **Technology**: `Wav2Lip` lip-sync
- **Purpose**: Generate talking-head videos driven by audio
- **Endpoint**: `POST /easy/submit`, `GET /easy/query?code=`
- **Input**: Avatar video + synthesized audio
- **Output**: MP4 video with lip-synced speech
- **CPU Optimization**: Optimized for Apple Silicon MPS, runs on Intel CPU

---

## License

**MIT License**

- **skai-avatar client**: MIT License (see LICENSE)
- **AI Models**:
  - `faster-whisper`: MIT License
  - `Coqui TTS XTTS v2`: Coqui Public Model License
  - `Wav2Lip`: Apache 2.0 License
- **Third-party**: See third-party licenses

*Free for personal and educational use. Commercial use may require checking individual model licenses.*

---

## Contact

- **GitHub**: [drskai20/skai-avavoice1](https://github.com/drskai20/skai-avavoice1)
- **Issues**: [GitHub Issues](https://github.com/drskai20/skai-avavoice1/issues)
- **Discussions**: [GitHub Discussions](https://github.com/drskai20/skai-avavoice1/discussions)

---

<p align="center">
  <small>Generated for skai.avatar Premier v2.0.0</small>
</p>