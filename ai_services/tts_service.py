"""
skai.avatar Premier — TTS / Voice-Cloning Service
=================================================
Local voice cloning & text-to-speech service powered by Coqui TTS (XTTS v2).
Runs on macOS CPU / Apple Silicon, Linux, and Windows.

API:
    POST /v1/invoke
        JSON: { speaker, text, format, topP, max_new_tokens, chunk_length,
                repetition_penalty, temperature, need_asr, streaming,
                is_fixed_seed, is_norm, reference_audio, reference_text }
        Returns: audio binary (wav) — Content-Type: audio/wav

    POST /v1/preprocess_and_tran
        JSON: { format, reference_audio, lang }
        Returns: { code: 0, asr_format_audio_url, reference_audio_text }

    GET  /health
        Returns: { status: "ok" }

Port: 18180
"""

import os
import sys
import json
import logging
import tempfile
import uuid as uuid_lib
from pathlib import Path
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger("tts-service")

app = Flask(__name__)
CORS(app)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
HOST = os.environ.get("TTS_HOST", "0.0.0.0")
PORT = int(os.environ.get("TTS_PORT", "18180"))
TTS_MODEL = os.environ.get("TTS_MODEL", "tts_models/multilingual/multi-dataset/xtts_v2")
DEVICE = os.environ.get("TTS_DEVICE", "auto")
OUTPUT_DIR = os.environ.get("TTS_OUTPUT_DIR", os.path.expanduser("~/skai_avatar_data/voice/data"))
SAMPLE_RATE = 24000

os.makedirs(OUTPUT_DIR, exist_ok=True)

ASR_URL = os.environ.get("ASR_URL", "http://127.0.0.1:10095")

# ---------------------------------------------------------------------------
# Lazy TTS model loader
# ---------------------------------------------------------------------------
_tts = None


def get_tts():
    global _tts
    if _tts is None:
        from TTS.api import TTS
        log.info(f"Loading Coqui TTS model: {TTS_MODEL} (device={DEVICE})")
        tts_device = None if DEVICE == "auto" else DEVICE
        _tts = TTS(TTS_MODEL, progress_bar=False, device=tts_device)
        log.info("Coqui TTS model loaded successfully")
    return _tts


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def resolve_audio_path(audio_ref: str) -> str:
    if not audio_ref:
        return None
    p = Path(audio_ref)
    if p.exists():
        return str(p)
    expanded = os.path.expandvars(os.path.expanduser(audio_ref))
    if Path(expanded).exists():
        return expanded
    return audio_ref


def run_asr_on_file(audio_path: str, lang: str = "zh") -> str:
    try:
        import requests
        with open(audio_path, "rb") as f:
            files = {"file": (Path(audio_path).name, f, "audio/wav")}
            data = {"lang": lang}
            resp = requests.post(f"{ASR_URL}/transcribe", files=files, data=data, timeout=120)
            if resp.status_code == 200:
                return resp.json().get("text", "")
    except Exception as e:
        log.warning(f"ASR service unavailable, using empty reference text: {e}")
    return ""


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "service": "tts", "model": TTS_MODEL})


@app.route("/v1/preprocess_and_tran", methods=["POST"])
def preprocess_and_tran():
    """
    Voice-cloning preprocessing.
    Input JSON:
        { format: "wav", reference_audio: "/path/to/ref.wav", lang: "zh" }
    Returns:
        { code: 0, asr_format_audio_url: "<path>", reference_audio_text: "<text>" }
    """
    try:
        data = request.get_json(force=True) or {}
        reference_audio = data.get("reference_audio", "")
        lang = data.get("lang", "zh")

        if not reference_audio:
            return jsonify({"code": 400, "msg": "reference_audio is required"}), 400

        local_path = resolve_audio_path(reference_audio)
        if not local_path or not Path(local_path).exists():
            return jsonify({"code": 404, "msg": f"Reference audio not found: {reference_audio}"}), 404

        reference_text = run_asr_on_file(local_path, lang=lang)
        asr_format_audio_url = str(Path(local_path).resolve())

        log.info(f"Preprocess done: audio={asr_format_audio_url}, text={reference_text[:60]}...")
        return jsonify({
            "code": 0,
            "msg": "success",
            "asr_format_audio_url": asr_format_audio_url,
            "reference_audio_text": reference_text,
        })
    except Exception as e:
        log.exception("preprocess_and_tran failed")
        return jsonify({"code": 500, "msg": str(e)}), 500


@app.route("/v1/invoke", methods=["POST"])
def invoke():
    """
    Text-to-speech with voice cloning.
    Returns: wav audio binary
    """
    try:
        data = request.get_json(force=True) or {}
        text = data.get("text", "").strip()
        reference_audio = data.get("reference_audio", "")
        speaker = data.get("speaker", str(uuid_lib.uuid4()))

        if not text:
            return jsonify({"code": 400, "msg": "text is required"}), 400

        tts = get_tts()
        local_ref = resolve_audio_path(reference_audio) if reference_audio else None

        out_name = f"{speaker}.wav"
        out_path = Path(OUTPUT_DIR) / out_name

        log.info(f"TTS synthesize: speaker={speaker}, text={text[:60]}..., ref={local_ref}")

        tts.tts_to_file(
            text=text,
            speaker_wav=local_ref,
            language=data.get("lang", "zh") or "zh",
            file_path=str(out_path),
        )

        if not out_path.exists():
            return jsonify({"code": 500, "msg": "TTS output not generated"}), 500

        log.info(f"TTS done: {out_path}")
        return send_file(str(out_path), mimetype="audio/wav", as_attachment=False,
                         download_name=out_name)

    except Exception as e:
        log.exception("TTS invoke failed")
        return jsonify({"code": 500, "msg": str(e)}), 500


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "service": "skai-avatar-4-mac TTS (Coqui TTS XTTS v2)",
        "port": PORT,
        "endpoints": {
            "GET /health": "Health check",
            "POST /v1/invoke": "Synthesize cloned-voice audio",
            "POST /v1/preprocess_and_tran": "Preprocess reference audio (ASR)",
        },
    })


if __name__ == "__main__":
    log.info(f"Starting TTS service on {HOST}:{PORT} (model={TTS_MODEL})")
    app.run(host=HOST, port=PORT, debug=False, threaded=True)

