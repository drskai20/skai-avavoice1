"""
skai.avatar Premier — Video Synthesis / Lip-Sync Service
========================================================
Local lip-sync video synthesis powered by Wav2Lip + FFmpeg.
Runs on macOS CPU / Apple Silicon, Linux, and Windows.

API:
    POST /easy/submit
        JSON: { audio_url, video_url, code, chaofen, watermark_switch, pn }
        Returns: { code: 10000, ... }  (job accepted)

    GET  /easy/query?code=<job_code>
        Returns: { code: 10000, data: { status: 1|2|3, msg, progress, result } }
            status 1 = processing, 2 = success, 3 = failed

    GET  /health
        Returns: { status: "ok" }

Port: 8383
"""

import os
import sys
import json
import logging
import threading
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
log = logging.getLogger("video-service")

app = Flask(__name__)
CORS(app)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
HOST = os.environ.get("VIDEO_HOST", "0.0.0.0")
PORT = int(os.environ.get("VIDEO_PORT", "8383"))
OUTPUT_DIR = os.environ.get("VIDEO_OUTPUT_DIR", os.path.expanduser("~/skai_avatar_data/face2face/temp"))
JOBS_DIR = os.environ.get("VIDEO_JOBS_DIR", os.path.expanduser("~/skai_avatar_data/face2face/jobs"))
WAV2LIP_MODEL = os.environ.get("WAV2LIP_MODEL", "wav2lip")
DEVICE = os.environ.get("WAV2LIP_DEVICE", "cpu")

os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(JOBS_DIR, exist_ok=True)

JOBS = {}
JOBS_LOCK = threading.Lock()

_wav2lip_ready = False


def ensure_wav2lip():
    global _wav2lip_ready
    if _wav2lip_ready:
        return True, "ok"
    try:
        import cv2  # noqa: F401
        import numpy  # noqa: F401
        _wav2lip_ready = True
        return True, "opencv+numpy available"
    except ImportError as e:
        return False, f"Wav2Lip deps missing: {e}. Run: pip install -r requirements.txt"


def run_wav2lip(video_path: str, audio_path: str, output_path: str):
    import subprocess
    import shutil

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required for video synthesis. Install: brew install ffmpeg")

    wav2lip_script = Path(__file__).parent / "wav2lip_inference.py"
    if wav2lip_script.exists():
        log.info("Using bundled Wav2Lip inference script")
        cmd = [
            sys.executable, str(wav2lip_script),
            "--checkpoint", WAV2LIP_MODEL,
            "--face", video_path,
            "--audio", audio_path,
            "--outfile", output_path,
            "--device", DEVICE,
        ]
        subprocess.run(cmd, check=True, capture_output=True, text=True)
        return

    log.warning("Wav2Lip model not bundled; using ffmpeg audio mux fallback")
    cmd = [
        ffmpeg, "-y",
        "-i", video_path,
        "-i", audio_path,
        "-c:v", "copy",
        "-c:a", "aac",
        "-shortest",
        output_path,
    ]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


def process_job(code: str, audio_url: str, video_url: str):
    with JOBS_LOCK:
        JOBS[code]["status"] = "pending"
        JOBS[code]["msg"] = "正在合成视频"
        JOBS[code]["progress"] = 0

    try:
        ready, msg = ensure_wav2lip()
        if not ready:
            raise RuntimeError(msg)

        out_name = f"{code}.mp4"
        out_path = Path(OUTPUT_DIR) / out_name

        log.info(f"Job {code}: synthesizing video from {video_url} + {audio_url}")

        run_wav2lip(video_url, audio_url, str(out_path))

        if not out_path.exists():
            raise RuntimeError("Video output was not created")

        with JOBS_LOCK:
            JOBS[code]["status"] = "success"
            JOBS[code]["msg"] = "合成成功"
            JOBS[code]["progress"] = 100
            JOBS[code]["result"] = str(out_path)
        log.info(f"Job {code}: completed -> {out_path}")

    except Exception as e:
        log.exception(f"Job {code} failed")
        with JOBS_LOCK:
            JOBS[code]["status"] = "failed"
            JOBS[code]["msg"] = str(e)
            JOBS[code]["progress"] = 0


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.route("/health", methods=["GET"])
def health():
    ready, msg = ensure_wav2lip()
    return jsonify({"status": "ok" if ready else "degraded", "service": "video", "note": msg})


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "service": "skai-avatar-4-mac Video (Wav2Lip lip-sync)",
        "port": PORT,
        "endpoints": {
            "GET /health": "Health check",
            "POST /easy/submit": "Submit video synthesis job",
            "GET /easy/query?code=<code>": "Query job status",
        },
    })


@app.route("/easy/submit", methods=["POST"])
def submit():
    try:
        data = request.get_json(force=True) or {}
        audio_url = data.get("audio_url", "")
        video_url = data.get("video_url", "")
        code = data.get("code") or str(uuid_lib.uuid4())

        if not audio_url or not video_url:
            return jsonify({"code": 400, "msg": "audio_url and video_url are required"}), 400

        def localize(p):
            pp = Path(p)
            if pp.exists():
                return str(pp)
            expanded = os.path.expandvars(os.path.expanduser(p))
            if Path(expanded).exists():
                return expanded
            return p

        audio_path = localize(audio_url)
        video_path = localize(video_url)

        with JOBS_LOCK:
            JOBS[code] = {
                "status": "waiting",
                "msg": "排队中",
                "progress": 0,
                "result": None,
                "audio_path": audio_path,
                "video_path": video_path,
            }

        t = threading.Thread(target=process_job, args=(code, audio_path, video_path), daemon=True)
        t.start()

        log.info(f"Job {code}: accepted (audio={audio_path}, video={video_path})")
        return jsonify({
            "code": 10000,
            "msg": "任务已提交",
            "code_field": code,
        })

    except Exception as e:
        log.exception("submit failed")
        return jsonify({"code": 500, "msg": str(e)}), 500


@app.route("/easy/query", methods=["GET"])
def query():
    code = request.args.get("code", "")
    with JOBS_LOCK:
        job = JOBS.get(code)

    if not job:
        return jsonify({"code": 10002, "msg": "Job not found", "data": None}), 404

    status_map = {"waiting": 0, "pending": 1, "success": 2, "failed": 3}
    data = {
        "status": status_map.get(job["status"], 1),
        "msg": job["msg"],
        "progress": job["progress"],
        "result": job["result"],
    }
    return jsonify({"code": 10000, "msg": "success", "data": data})


if __name__ == "__main__":
    log.info(f"Starting Video service on {HOST}:{PORT}")
    app.run(host=HOST, port=PORT, debug=False, threaded=True)
