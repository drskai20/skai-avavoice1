#!/usr/bin/env bash
#
# skai-avatar-4-mac macOS — AI Services Manager
# ========================================
# Sets up and starts the open-source AI services (no NVIDIA CUDA required):
#   - ASR      (faster-whisper)      : port 10095
#   - TTS      (Coqui TTS XTTS v2)   : port 18180
#   - VIDEO    (Wav2Lip lip-sync)    : port 8383
#
# Usage:
#   bash run_services.sh --setup   # install Python deps + download models
#   bash run_services.sh --start   # start all three services
#   bash run_services.sh           # same as --start
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

PYTHON_BIN="${PYTHON_BIN:-python3}"
PIP_BIN="${PIP_BIN:-pip3}"

ASR_PORT="${ASR_PORT:-10095}"
TTS_PORT="${TTS_PORT:-18180}"
VIDEO_PORT="${VIDEO_PORT:-8383}"

log() { echo "[$(date '+%H:%M:%S')] $*"; }

cmd_setup() {
  log "=== skai-avatar-4-mac macOS AI Services Setup ==="
  log "Python: $($PYTHON_BIN --version 2>/dev/null || echo 'not found')"
  log "Project dir: $PROJECT_DIR"

  # 1. Install Python dependencies
  log "Installing Python dependencies (this may take several minutes)..."
  $PIP_BIN install --upgrade pip
  $PIP_BIN install -r "$SCRIPT_DIR/requirements.txt"

  # 2. Create data directories
  log "Creating data directories..."
  mkdir -p "$HOME/skai_avatar_data/voice/data"
  mkdir -p "$HOME/skai_avatar_data/voice/data/origin_audio"
  mkdir -p "$HOME/skai_avatar_data/face2face/temp"
  mkdir -p "$HOME/skai_avatar_data/face2face/jobs"

  # 3. Download Wav2Lip checkpoint (open-source model)
  log "Downloading Wav2Lip checkpoint (open-source, ~130MB)..."
  WAV2LIP_DIR="$SCRIPT_DIR/models"
  mkdir -p "$WAV2LIP_DIR"
  if [ ! -f "$WAV2LIP_DIR/wav2lip.pth" ]; then
    log "Fetching wav2lip.pth..."
    $PYTHON_BIN -c "
import urllib.request
url='https://github.com/Rudrabha/Wav2Lip/releases/download/v1.0/wav2lip.pth'
out='$WAV2LIP_DIR/wav2lip.pth'
urllib.request.urlretrieve(url, out)
print('Downloaded', out)
" || log "WARNING: Could not auto-download wav2lip.pth. You can place it manually at $WAV2LIP_DIR/wav2lip.pth"
  else
    log "wav2lip.pth already present."
  fi

  log "=== Setup complete ==="
  log "Next: run 'bash run_services.sh --start' to launch the AI services."
}

cmd_start() {
  log "=== Starting skai-avatar-4-mac macOS AI Services ==="

  # Verify ffmpeg is available
  if ! command -v ffmpeg &>/dev/null; then
    log "ERROR: ffmpeg not found. Install it first: brew install ffmpeg"
    exit 1
  fi

  export ASR_PORT TTS_PORT VIDEO_PORT
  export VIDEO_OUTPUT_DIR="$HOME/skai_avatar_data/face2face/temp"
  export JOBS_DIR="$HOME/skai_avatar_data/face2face/jobs"
  export TTS_OUTPUT_DIR="$HOME/skai_avatar_data/voice/data"

  # Start ASR
  log "Starting ASR service on port $ASR_PORT..."
  $PYTHON_BIN "$SCRIPT_DIR/asr_service.py" &
  ASR_PID=$!

  # Start TTS
  log "Starting TTS service on port $TTS_PORT..."
  $PYTHON_BIN "$SCRIPT_DIR/tts_service.py" &
  TTS_PID=$!

  # Start Video
  log "Starting Video service on port $VIDEO_PORT..."
  $PYTHON_BIN "$SCRIPT_DIR/video_service.py" &
  VIDEO_PID=$!

  log "All services launched (ASR=$ASR_PID, TTS=$TTS_PID, VIDEO=$VIDEO_PID)."
  log "Press Ctrl+C to stop all services."

  # Wait for any process to exit, then terminate the rest
  wait -n
  log "A service exited. Shutting down the others..."
  kill "$ASR_PID" "$TTS_PID" "$VIDEO_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  log "All services stopped."
}

case "${1:-start}" in
  --setup|setup)   cmd_setup ;;
  --start|start|"") cmd_start ;;
  *)
    echo "Usage: $0 {--setup|--start}"
    exit 1
    ;;
esac
