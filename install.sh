#!/bin/sh
set -eu
if ! command -v node >/dev/null 2>&1; then
  if ! command -v codex >/dev/null 2>&1 && ! command -v agy >/dev/null 2>&1; then
    echo 'Install Codex CLI or Antigravity CLI (agy) first.' >&2
  else
    echo 'Install Node.js 20+ first.' >&2
  fi
  exit 1
fi
exec node "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/installer/install.mjs" "$@"
