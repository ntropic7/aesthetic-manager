#!/usr/bin/env bash
# One-time local setup for browser tests on Ubuntu/WSL without root.
# - Playwright (Python) in ./.venv
# - Chromium headless shell in ~/.cache/ms-playwright
# - Missing shared libraries and Korean fonts unpacked into ~/.local/share (no sudo)
# Afterwards:  . scripts/dev_env.sh && npm run test:all-local
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEV="${ONGEOL_DEV:-$HOME/.local/share/ongeol-dev}"
mkdir -p "$DEV/debs"

if [ ! -x "$REPO_ROOT/.venv/bin/python" ]; then
  python3 -m venv "$REPO_ROOT/.venv"
fi
"$REPO_ROOT/.venv/bin/pip" install -q --upgrade playwright
if ! find "$HOME/.cache/ms-playwright" -type f -name chrome-headless-shell 2>/dev/null | grep -q .; then
  "$REPO_ROOT/.venv/bin/python" -m playwright install chromium-headless-shell
fi

# Shared libraries Chromium needs that a minimal WSL image lacks (Ubuntu 24.04 names).
cd "$DEV/debs"
apt-get download libasound2t64 libnspr4 libnss3 fonts-nanum >/dev/null
for f in libasound2t64_*.deb libnspr4_*.deb libnss3_*.deb; do dpkg-deb -x "$f" "$DEV/chromium-libs"; done

# Korean fonts so screenshots are readable (real users' devices have their own fonts).
mkdir -p "$DEV/fonts-x" "$HOME/.local/share/fonts/nanum"
dpkg-deb -x fonts-nanum_*.deb "$DEV/fonts-x"
cp "$DEV"/fonts-x/usr/share/fonts/truetype/nanum/*.ttf "$HOME/.local/share/fonts/nanum/"
command -v fc-cache >/dev/null && fc-cache -f "$HOME/.local/share/fonts" >/dev/null || true

. "$REPO_ROOT/scripts/dev_env.sh"
missing="$(ldd "$CHROMIUM_PATH" | grep 'not found' || true)"
if [ -n "$missing" ]; then echo "Still missing libraries:"; echo "$missing"; exit 1; fi
echo "OK: $CHROMIUM_PATH"
