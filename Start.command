#!/bin/bash
# Brotkasten – C64-Spiele starten (Doppelklick)
cd "$(dirname "$0")" || exit 1
PORT=8064
URL="http://localhost:$PORT/"

laeuft() { curl -s --max-time 1 "${URL}api/ping" 2>/dev/null | grep -q "c64-launcher"; }

# Läuft noch ein alter Server (z. B. von einer früheren Version)? Dann beenden,
# damit immer der Server aus diesem Ordner läuft.
if laeuft; then
  curl -s --max-time 2 "${URL}api/quit" >/dev/null 2>&1
  for i in $(seq 1 15); do sleep 0.2; laeuft || break; done
fi
pkill -f "system/server.pl" >/dev/null 2>&1
pkill -f "system/server.py" >/dev/null 2>&1
sleep 0.3

if ! laeuft; then
  if command -v perl >/dev/null 2>&1; then
    nohup perl system/server.pl "$PORT" >/tmp/brotkasten.log 2>&1 &
  elif xcode-select -p >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    nohup python3 system/server.py "$PORT" >/tmp/brotkasten.log 2>&1 &
  else
    osascript -e 'display alert "Brotkasten" message "Weder Perl noch Python gefunden – der Launcher kann nicht starten."'
    exit 1
  fi
  disown 2>/dev/null
  for i in $(seq 1 40); do sleep 0.2; laeuft && break; done
fi

if ! laeuft; then
  osascript -e 'display alert "Brotkasten" message "Der lokale Server startet nicht. Details stehen in /tmp/brotkasten.log"'
  exit 1
fi

# Am liebsten als eigenes Fenster in Chrome (beste Joystick-Unterstützung), sonst Standardbrowser
if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL" --window-size=1280,860
else
  open "$URL"
fi
echo ""
echo "Brotkasten läuft. Dieses Terminal-Fenster kannst du schließen."
exit 0
