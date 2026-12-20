#!/usr/bin/env bash
# Remove Ember from Linux/macOS. Your data is kept unless you pass --purge.
#   ./uninstall.sh            remove the app, keep conversations, notes and exports
#   ./uninstall.sh --purge    also delete your data (asks first)
set -euo pipefail
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APP="$DATA_HOME/ember-app"
BIN="$HOME/.local/bin/ember"
PURGE=0
[ "${1:-}" = "--purge" ] && PURGE=1

[ -x "$BIN" ] && "$BIN" stop >/dev/null 2>&1 || true
if [ -f "$HOME/.config/systemd/user/ember.service" ]; then
  systemctl --user disable --now ember.service >/dev/null 2>&1 || true
  rm -f "$HOME/.config/systemd/user/ember.service"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi
rm -f "$HOME/.config/autostart/ember-assistant.desktop" "$DATA_HOME/applications/ember-assistant.desktop" "$BIN"
rm -f "$DATA_HOME"/icons/hicolor/*/apps/ember-assistant.*
command -v update-desktop-database >/dev/null && update-desktop-database "$DATA_HOME/applications" >/dev/null 2>&1 || true
rm -rf "$APP"
echo "Ember was removed."

DATA="$DATA_HOME/ember"
[ -d "$HOME/.ember" ] && DATA="$HOME/.ember"
if [ "$PURGE" = 1 ] && [ -d "$DATA" ]; then
  read -r -p "Delete all conversations, notes and exports in $DATA? This can't be undone. [y/N] " ans || ans=""
  case "$ans" in [Yy]*) rm -rf "$DATA"; echo "Your data was deleted." ;; *) echo "Kept your data in $DATA" ;; esac
elif [ -d "$DATA" ]; then
  echo "Your data is still in $DATA (reinstall to pick it up again, or delete that folder)."
fi
