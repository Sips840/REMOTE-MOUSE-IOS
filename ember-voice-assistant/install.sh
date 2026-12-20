#!/usr/bin/env bash
# Install Ember on Linux (also works on macOS, without the app-menu parts).
#
#   ./install.sh                 interactive
#   ./install.sh --yes           accept the defaults (offline voice on, start at login off)
#   ./install.sh --voice --autostart --start
#
# What it does (no sudo needed):
#   ~/.local/share/ember-app/     the app and its private Python environment
#   ~/.local/bin/ember            the "ember" command
#   ~/.local/share/applications/  an "Ember" entry in your app menu
#   ~/.local/share/ember/         your data (conversations, notes, exports)
# Re-running it upgrades Ember and keeps your data. Remove with ./uninstall.sh
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APP="$DATA_HOME/ember-app"
BIN="$HOME/.local/bin"
APPS="$DATA_HOME/applications"
ICONS="$DATA_HOME/icons/hicolor"
PY="${PYTHON:-python3}"

VOICE=ask; AUTOSTART=ask; START=ask; YES=0
for arg in "$@"; do
  case "$arg" in
    --voice) VOICE=yes ;; --no-voice) VOICE=no ;;
    --autostart) AUTOSTART=yes ;; --no-autostart) AUTOSTART=no ;;
    --start) START=yes ;; --no-start) START=no ;;
    --yes|-y) YES=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
step() { printf '\n\033[38;5;209m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
ok()   { printf '    \033[32mok\033[0m %s\n' "$*"; }
warn() { printf '    \033[33m!\033[0m  %s\n' "$*"; }
fail() { printf '\n\033[31mInstall stopped:\033[0m %s\n' "$*" >&2; exit 1; }
ask() {  # ask "question" default(y/n) -> sets REPLY_YES=1/0
  local q="$1" def="$2" ans
  if [ "$YES" = 1 ] || [ ! -t 0 ]; then ans="$def"; else
    read -r -p "    $q [$( [ "$def" = y ] && echo Y/n || echo y/N )] " ans || ans=""
    ans="${ans:-$def}"
  fi
  case "$ans" in [Yy]*) REPLY_YES=1 ;; *) REPLY_YES=0 ;; esac
}
pkg_hint() {
  if command -v apt-get >/dev/null; then echo "sudo apt install $1";
  elif command -v dnf >/dev/null; then echo "sudo dnf install $2";
  elif command -v pacman >/dev/null; then echo "sudo pacman -S $3";
  elif command -v zypper >/dev/null; then echo "sudo zypper install $2";
  else echo "install $2 with your package manager"; fi
}

bold "Ember installer"
echo "    Your voice AI, running on your PC. Nothing here needs sudo."

# ------------------------------------------------------------------ checks
step "Checking Python"
command -v "$PY" >/dev/null || fail "Python 3 is not installed. Run: $(pkg_hint python3 python3 python)"
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' \
  || fail "Ember needs Python 3.10 or newer (you have $("$PY" -V 2>&1)). Run: $(pkg_hint python3 python3 python)"
ok "$("$PY" -V 2>&1)"
TMPV="$(mktemp -d)"
if ! "$PY" -m venv "$TMPV/v" >/dev/null 2>&1; then
  rm -rf "$TMPV"
  PYVER="$("$PY" -c 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}")')"
  fail "Python can't create environments yet. Run: $(pkg_hint "python${PYVER}-venv" python3 python) and run this installer again."
fi
rm -rf "$TMPV"
ok "venv available"

# --------------------------------------------------------------- questions
if [ "$VOICE" = ask ]; then
  echo
  echo "    Offline speech (Whisper) lets Ember hear you without the internet and works in any"
  echo "    browser. Chrome's own speech engine often doesn't work on Linux, so this is recommended."
  echo "    It also enables voice lock (Ember ignores music and other people's voices)."
  echo "    It downloads about 280 MB now, and a 150 MB speech model the first time you talk."
  ask "Install offline speech?" y; VOICE=$([ "$REPLY_YES" = 1 ] && echo yes || echo no)
fi
if [ "$AUTOSTART" = ask ]; then
  ask "Start Ember in the background when you log in?" n; AUTOSTART=$([ "$REPLY_YES" = 1 ] && echo yes || echo no)
fi

# ----------------------------------------------------------------- install
step "Installing Ember into $APP"
if [ -x "$BIN/ember" ]; then "$BIN/ember" stop >/dev/null 2>&1 || true; fi
mkdir -p "$APP" "$BIN"
if [ ! -x "$APP/venv/bin/python" ]; then
  "$PY" -m venv "$APP/venv" || fail "couldn't create the Python environment"
fi
"$APP/venv/bin/python" -m pip install --disable-pip-version-check -q --upgrade pip setuptools wheel \
  || fail "couldn't update pip. Check your internet connection."
"$APP/venv/bin/python" -m pip install --disable-pip-version-check -q -r "$SRC/requirements.txt" \
  || fail "couldn't install Ember's components. Check your internet connection and try again."
"$APP/venv/bin/python" -m pip install --disable-pip-version-check -q --no-deps --force-reinstall "$SRC" \
  || fail "couldn't install the Ember app itself."
ok "app installed"
if [ "$VOICE" = yes ]; then
  echo "    Installing offline speech (this is the slow part)..."
  if "$APP/venv/bin/python" -m pip install --disable-pip-version-check -q -r "$SRC/requirements-voice.txt"; then
    ok "offline speech installed"
  else
    warn "offline speech failed to install. Ember still works; retry later with: ./install.sh --voice"
  fi
fi
cp "$SRC/uninstall.sh" "$APP/uninstall.sh" && chmod +x "$APP/uninstall.sh"
cp "$SRC/ember/web/icon-512.png" "$APP/icon.png"

cat > "$BIN/ember" <<EOF
#!/bin/sh
# Ember launcher (installed by install.sh). Try: ember, ember stop, ember doctor
exec "$APP/venv/bin/python" -m ember "\$@"
EOF
chmod +x "$BIN/ember"
ok "command: $BIN/ember"

# --------------------------------------------------------------- app menu
if [ "$(uname -s)" = Linux ]; then
  step "Adding Ember to your app menu"
  mkdir -p "$APPS" "$ICONS/512x512/apps" "$ICONS/256x256/apps" "$ICONS/scalable/apps"
  cp "$SRC/ember/web/icon-512.png" "$ICONS/512x512/apps/ember-assistant.png"
  cp "$SRC/ember/web/icon-256.png" "$ICONS/256x256/apps/ember-assistant.png"
  cp "$SRC/ember/web/icon.svg" "$ICONS/scalable/apps/ember-assistant.svg"
  cat > "$APPS/ember-assistant.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Ember
GenericName=Voice assistant
Comment=Your voice AI, running on your PC
Exec=$BIN/ember
Icon=ember-assistant
Terminal=false
Categories=Utility;Accessibility;
Keywords=voice;assistant;ai;jarvis;speech;
StartupNotify=true
Actions=Stop;Doctor;

[Desktop Action Stop]
Name=Quit Ember
Exec=$BIN/ember stop

[Desktop Action Doctor]
Name=System check
Exec=$BIN/ember doctor
Terminal=true
EOF
  command -v update-desktop-database >/dev/null && update-desktop-database "$APPS" >/dev/null 2>&1 || true
  command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$ICONS" >/dev/null 2>&1 || true
  ok "\"Ember\" is in your app menu"

  # ------------------------------------------------------------ autostart
  SERVICE="$HOME/.config/systemd/user/ember.service"
  AUTOFILE="$HOME/.config/autostart/ember-assistant.desktop"
  if [ "$AUTOSTART" = yes ]; then
    step "Starting Ember when you log in"
    if systemctl --user show-environment >/dev/null 2>&1; then
      mkdir -p "$(dirname "$SERVICE")"
      cat > "$SERVICE" <<EOF
[Unit]
Description=Ember voice assistant (local server on 127.0.0.1:8765)
After=graphical-session.target

[Service]
ExecStart=$BIN/ember --no-browser
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
      systemctl --user daemon-reload
      systemctl --user enable --now ember.service >/dev/null 2>&1 && ok "systemd user service enabled (ember.service)" \
        || warn "couldn't enable the service; see: systemctl --user status ember"
      rm -f "$AUTOFILE"
    else
      mkdir -p "$(dirname "$AUTOFILE")"
      sed "s#^Exec=.*#Exec=$BIN/ember --no-browser#; /^Actions=/d; /^\[Desktop Action/,\$d" \
        "$APPS/ember-assistant.desktop" > "$AUTOFILE"
      ok "added to Autostart"
    fi
  else
    if [ -f "$SERVICE" ]; then systemctl --user disable --now ember.service >/dev/null 2>&1 || true; rm -f "$SERVICE"; fi
    rm -f "$AUTOFILE"
  fi
fi

# ------------------------------------------------------------------- check
step "System check"
"$BIN/ember" doctor || true

case ":$PATH:" in
  *":$BIN:"*) ;;
  *) warn "$BIN is not on your PATH yet. Log out and in again, or run: export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac

bold ""
bold "Ember is installed."
echo "    Start it from your app menu (search \"Ember\") or run: ember"
echo "    Stop it with: ember stop      Remove it with: $APP/uninstall.sh"
echo "    Next: in Ember, open Settings and paste a free NVIDIA key (build.nvidia.com) or choose Ollama."

if [ "$START" = ask ]; then ask "Start Ember now?" y; START=$([ "$REPLY_YES" = 1 ] && echo yes || echo no); fi
if [ "$START" = yes ]; then
  if [ "$AUTOSTART" = yes ] && systemctl --user is-active ember.service >/dev/null 2>&1; then
    "$BIN/ember" open
  else
    nohup "$BIN/ember" >/dev/null 2>&1 &
    echo "    Starting... Ember opens in a moment."
  fi
fi
