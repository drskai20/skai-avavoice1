#!/usr/bin/env bash
# skai.avatar Premier — Linux Desktop Launcher
set -e
echo "============================================"
echo "  skai.avatar Premier — Linux App Runner"
echo "============================================"

APPIMAGE="$(ls ./skai-avatar*.AppImage 2>/dev/null | head -n 1 || true)"
if [ -n "$APPIMAGE" ]; then
  chmod +x "$APPIMAGE"
  "$APPIMAGE" &
  exit 0
fi

if [ -f "./package.json" ] && command -v npm >/dev/null 2>&1; then
  npm install && npm run dev
  exit 0
fi

echo "Opening skai.avatar Premier Cloud Studio..."
xdg-open "https://skai-avatar.pages.dev/studio" 2>/dev/null || echo "Open: https://skai-avatar.pages.dev/studio"
