@echo off
REM skai.avatar Premier — Windows Desktop Launcher
echo ============================================
echo   skai.avatar Premier - Windows App Runner
echo ============================================

if exist "%LOCALAPPDATA%\Programs\skai-avatar-4-mac\skai-avatar-4-mac.exe" (
  start "" "%LOCALAPPDATA%\Programs\skai-avatar-4-mac\skai-avatar-4-mac.exe"
  exit /b 0
)

if exist "package.json" (
  where npm >nul 2>nul
  if %errorlevel%==0 (
    call npm install && call npm run dev
    exit /b 0
  )
)

echo Opening skai.avatar Premier Cloud Studio...
start "" "https://skai-avatar.pages.dev/studio"
