# Source me:  . scripts/dev_env.sh
# Points browser tests at the locally unpacked Chromium + libraries (see setup_dev_env.sh).
_ONGEOL_REPO="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
_ONGEOL_DEV="${ONGEOL_DEV:-$HOME/.local/share/ongeol-dev}"
export LD_LIBRARY_PATH="$_ONGEOL_DEV/chromium-libs/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
if [ -z "${CHROMIUM_PATH:-}" ]; then
  CHROMIUM_PATH="$(find "$HOME/.cache/ms-playwright" -type f -name chrome-headless-shell 2>/dev/null | sort | tail -1)"
  export CHROMIUM_PATH
fi
export PATH="$_ONGEOL_REPO/.venv/bin:$PATH"
