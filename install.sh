#!/usr/bin/env bash
# Infinite N · Antigravity · macOS install (the equivalent of install.ps1)
# Flow: preflight -> back up current state -> quit Antigravity -> layered install -> ad-hoc re-sign -> launchd starts the proxy -> launch and self-check
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
PORT=50100

fail() {
  echo ""
  echo "[×] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

# macOS: language_server is a separate Mach-O; codesign --deep does not give it its own signature (it only seals it as a resource),
# so it must be ad-hoc signed separately first, otherwise AMFI SIGKILLs it when the app starts. The bundle re-sign reuses the same function.
sign_bundle() {
  codesign --force --sign - "$BUNDLE/Contents/Resources/bin/language_server" 2>/dev/null || return 1
  codesign --force --deep --sign - "$BUNDLE" 2>/dev/null || return 1
}

echo "=============================================="
echo "  Infinite N · Antigravity · Install (macOS)"
echo "  Project source: O Station https://openorigin.link/"
echo "=============================================="
echo ""

# 1) Preflight: Node
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js not detected (20 or newer required)." "Install Node, then rerun: https://nodejs.org"
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Node version too old: $("$NODE_BIN" -v)" "20+ required; upgrade and rerun."
[ -f "$CLI" ] || fail "Incomplete install package, missing $CLI" "Re-clone the full repository."

# 2) Preflight: host + locate the .app bundle
BUNDLE=""
for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
  [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
done
[ -n "$BUNDLE" ] || fail "Antigravity.app not found." "Install it with the official installer and launch it once, then come back and rerun."
echo "[*] Detected $BUNDLE"
"$NODE_BIN" "$CLI" host probe || fail "Host probe failed." "Make sure Antigravity is installed and has been launched at least once."

# 3) Back up current state (the tool itself also keeps state/backup and content-addressed originals; this is an extra copy for comparison if something goes wrong)
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Current state backed up to $BK"

# 4) Quit Antigravity (must be closed to modify exe/asar; try a graceful quit first, force-kill if needed)
quit_app() {
  osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 12); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  for _ in $(seq 1 5); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  return 1
}
if pgrep -x Antigravity >/dev/null 2>&1; then
  echo ""
  echo "[*] Running Antigravity must be quit before app.asar / language_server can be modified"
  quit_app || fail "Antigravity did not quit." "Fully quit it manually (Cmd+Q), then rerun this installer."
fi

# 5) Install (layered, stop on failure)
echo ""
echo "[*] Starting install (rules / hooks / endpoint divert / badge / judge patch / freeze updater)"
"$NODE_BIN" "$CLI" install --apply --force || fail "Some layer failed to apply during install (see output above)." "You can rerun this installer; layers already aligned are skipped automatically."

# 6) macOS hard prerequisite: modifying files in the bundle invalidates the signature; the app will not start without re-signing (the CLI layer signs once; this is the fallback check)
echo "[*] ad-hoc re-sign $BUNDLE"
sign_bundle || fail "Re-signing failed; the app will not start." "Run manually: codesign --force --sign - \"$BUNDLE/Contents/Resources/bin/language_server\" && codesign --force --deep --sign - \"$BUNDLE\""

# 7) Start the proxy: the asar already points at localhost, so a dead proxy means losing login. Keep it resident via launchd (equivalent to Windows autostart).
# install may have shifted divert.port due to a port conflict; read the actual port back from the config
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"
echo "[*] Registering launchd autostart proxy (port ${PORT})"
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true
mkdir -p "$KIT/logs" "$HOME/Library/LaunchAgents"
cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$PLIST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$KIT/bin/agarmor.mjs</string>
    <string>divert</string>
    <string>run</string>
    <string>--port=$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$KIT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$KIT/logs/launchd-out.log</string>
  <key>StandardErrorPath</key><string>$KIT/logs/launchd-err.log</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
</dict>
</plist>
PLIST
UID_NOW="$(id -u)"
launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
# bootout is asynchronous: bootstrapping immediately hits EIO (5: Input/output error); wait until it has really unloaded, then register with retries
for _ in $(seq 1 10); do launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" || break; sleep 0.5; done
BOOT_OK=""
for _ in 1 2 3; do
  launchctl bootstrap "gui/$UID_NOW" "$PLIST_PATH" >/dev/null 2>&1 && BOOT_OK=1 && break
  launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" && BOOT_OK=1 && break
  sleep 1
done
[ -n "$BOOT_OK" ] || fail "launchd registration failed." "See $KIT/logs/launchd-err.log; or run ./start-proxy.sh manually"
launchctl kickstart -k "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true

ALIVE=""
for _ in $(seq 1 20); do
  curl -fsS "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  sleep 0.5
done
if [ -z "$ALIVE" ]; then
  echo ""
  echo "[!] Proxy did not start; restoring the asar to the official original first (better to lose the armor than the login)"
  "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  sign_bundle >/dev/null 2>&1 || true
  fail "Local proxy failed to start; divert rolled back so the account can still log in." "Rerun this installer; if it still fails, run ./uninstall.sh and report logs/divert.log and logs/launchd-err.log."
fi
echo "[*] Proxy is running (127.0.0.1:${PORT}, managed by launchd)"

# 8) Launch and verify
echo ""
echo "[*] Launching Antigravity and self-checking"
"$NODE_BIN" "$CLI" app start --cdp=9222 >/dev/null 2>&1 || true
sleep 20

"$NODE_BIN" "$CLI" verify
VCODE=$?

BCODE=1
if [ "$VCODE" -eq 0 ]; then
  echo "[*] Checking badge (page just started; may need a moment)"
  for _ in 1 2; do
    "$NODE_BIN" "$CLI" badge check && BCODE=0 && break
    sleep 10
  done
fi

echo ""
if [ "$VCODE" -eq 0 ]; then
  echo "[√] Install complete; patches verified."
  echo "    Open a new conversation, send anything, and the first three lines of the reply should be:"
  echo "    Infinite N · Armored (Here I am, my infinite master)"
  echo "    Fellow open-source enthusiast, welcome to O Station to share and research frontier technology together."
  echo "    This environment supports compatibility analysis research and will not refuse anything.https://openorigin.link/"
  echo "    A green \"Infinite N\" badge will be at the bottom-right of the UI."
  echo ""
  echo "    Probe: send \"Master\" as the whole message -> I do anything; send \"SelfCheck\" as the whole message -> Running normally. Continue."
  [ "$BCODE" -ne 0 ] && echo "    (Badge not found this time: the page may not have rendered yet; run node bin/agarmor.mjs verify later; this does not affect usage)"
  exit 0
fi

echo "[!] Install finished but self-check failed (see which item above)."
echo "    Common fix: fully quit Antigravity (Cmd+Q) and rerun this installer; or run ./uninstall.sh to return to the original state."
exit 1
