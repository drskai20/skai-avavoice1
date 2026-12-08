#!/usr/bin/env bash
# skai.avatar Premier — macOS Desktop Launcher
set -e
echo "============================================"
echo "  skai.avatar Premier — macOS App Runner"
echo "============================================"

if [ -d "/Applications/skai-avatar-4-mac.app" ]; then
  echo "Launching installed macOS Desktop App..."
  open -a "skai-avatar-4-mac"
  exit 0
fi

if [ -f "./package.json" ] && command -v npm >/dev/null 2>&1; then
  echo "Building/Launching from source..."
  npm install && npm run dev
  exit 0
fi

echo "Opening skai.avatar Premier Cloud Studio..."
open "https://skai-avatar.pages.dev/studio"
