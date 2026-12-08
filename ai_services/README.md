# skai.avatar Premier — Local AI Services

Open-source local AI microservices powering **skai.avatar Premier** on macOS (Apple Silicon MPS / CPU), Linux, and Windows.

| Service | Port | Engine | Endpoints |
|---|---|---|---|
| **ASR** (`asr_service.py`) | `10095` | `faster-whisper` | `POST /transcribe`, `GET /health` |
| **TTS** (`tts_service.py`) | `18180` | Coqui `XTTS v2` | `POST /v1/invoke`, `POST /v1/preprocess_and_tran` |
| **Video** (`video_service.py`) | `8383` | `Wav2Lip` + FFmpeg | `POST /easy/submit`, `GET /easy/query?code=` |

## Quick Start

```bash
cd ai_services
bash run_services.sh --setup   # Install deps + download Wav2Lip model
bash run_services.sh --start   # Launch ASR (10095), TTS (18180), Video (8383)
```

Data is stored under `~/skai_avatar_data` (or `D:\skai_avatar_data` on Windows).
