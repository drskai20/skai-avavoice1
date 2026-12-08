"""
skai.avatar Premier — ASR Service (Speech-to-Text)
==================================================
Local speech recognition service using faster-whisper (CTranslate2).

Runs natively on macOS (Apple Silicon MPS or CPU), Linux, and Windows.

API:
    POST /transcribe
        form-data: file (audio), lang (optional, default 'zh')
        returns: { code: 0, text: "..." }

    GET  /health
        returns: { status: "ok" }

Port: 10095
"""

import os
import sys
import json
import logging
import tempfile
from flask import Flask, request, jsonify
from flask_cors import CORS

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger("asr-service")

app = Flask(__name__)
CORS(app)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
HOST = os.environ.get("ASR_HOST", "0.0.0.0")
PORT = int(os.environ.get("ASR_PORT", "10095"))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "base")  # tiny, base, small, medium, large-v3
DEVICE = os.environ.get("WHISPER_DEVICE", "auto")  # auto, cpu, cuda
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")  # int8, float16, float32

# Language map: common short codes -> whisper-friendly
LANG_MAP = {
    "zh": "zh", "en": "en", "ja": "ja", "ko": "ko",
    "fr": "fr", "de": "de", "es": "es", "ar": "ar",
}

# ---------------------------------------------------------------------------
# Lazy model loader (loads on first request to keep startup fast)
# ---------------------------------------------------------------------------
_whisper_model = None


def get_whisper_model():
    global _whisper_model
    if _whisper_model is None:
        from faster_whisper import WhisperModel
        log.info(f"Loading Whisper model: {WHISPER_MODEL} (device={DEVICE}, compute={COMPUTE_TYPE})")
        _whisper_model = WhisperModel(
            WHISPER_MODEL,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            cpu_threads=os.cpu_count() or 4,
        )
        log.info("Whisper model loaded successfully")
    return _whisper_model


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "service": "asr", "model": WHISPER_MODEL})


@app.route("/transcribe", methods=["POST"])
def transcribe():
    """
    Transcribe an audio file to text.
    Form fields:
        file  - audio file (wav/mp3/m4a/flac)
        lang  - optional language code (zh, en, ja, ko, ...)
    """
    if "file" not in request.files:
        return jsonify({"code": 400, "msg": "No audio file provided", "text": ""}), 400

    audio_file = request.files["file"]
    lang = request.form.get("lang", "zh")
    lang = LANG_MAP.get(lang, lang) if lang else None

    # Save to temp file
    suffix = os.path.splitext(audio_file.filename or "")[1] or ".wav"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        audio_file.save(tmp.name)
        tmp_path = tmp.name

    try:
        model = get_whisper_model()
        segments, info = model.transcribe(
            tmp_path,
            language=lang,
            beam_size=5,
            vad_filter=True,
        )
        text = "".join(seg.text for seg in segments).strip()
        log.info(f"ASR result (lang={info.language}): {text[:80]}...")
        return jsonify({
            "code": 0,
            "msg": "success",
            "text": text,
            "language": info.language,
        })
    except Exception as e:
        log.exception("ASR transcription failed")
        return jsonify({"code": 500, "msg": str(e), "text": ""}), 500
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "service": "skai-avatar-4-mac ASR (faster-whisper)",
        "port": PORT,
        "endpoints": {
            "GET /health": "Health check",
            "POST /transcribe": "Transcribe audio to text",
        },
    })


if __name__ == "__main__":
    log.info(f"Starting ASR service on {HOST}:{PORT} (model={WHISPER_MODEL})")
    app.run(host=HOST, port=PORT, debug=False, threaded=True)
