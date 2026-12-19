#!/usr/bin/env bash
# Start Ember on macOS or Linux. First run creates a private Python environment.
set -euo pipefail
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
if ! "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
  echo "Ember needs Python 3.10 or newer (https://www.python.org/downloads/)." >&2
  exit 1
fi
if [ ! -x .venv/bin/python ]; then
  echo "First run: setting up Ember..."
  "$PY" -m venv .venv
fi
if ! cmp -s requirements.txt .venv/requirements.installed; then
  echo "Installing Ember's components..."
  .venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
  cp requirements.txt .venv/requirements.installed
fi
exec .venv/bin/python -m ember "$@"
