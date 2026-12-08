#!/bin/bash
# Launch the app copied from the DMG with LaunchServices on a disposable runner.
set -euo pipefail

fail() { echo "macOS install check: $*" >&2; exit 1; }
[[ $# == 1 && -f "$1" ]] || fail "expected one DMG file"
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   $(uname -s) == Darwin && $(uname -m) == arm64 ]] || fail "requires a hosted Apple Silicon runner"

profile="$HOME/Library/Application Support/com.meetily.ko"
[[ ! -e "$profile" && ! -L "$profile" && ! -e /usr/local/var/meetily/meeting_minutes.db ]] ||
  fail "requires a fresh runner profile"
db="$profile/meeting_minutes.sqlite"
work=$(mktemp -d "${RUNNER_TEMP:?}/meetily-install.XXXXXX")
mount="$work/volume"
mounted=false
pid=
executable=

cleanup() {
  if [[ -n "$pid" ]] && lsof -nP -a -p "$pid" -d txt "$executable" >/dev/null 2>&1; then
    kill -TERM "$pid" 2>/dev/null || true
  fi
  if [[ "$mounted" == true ]]; then hdiutil detach "$mount" || return; fi
  rm -rf "$work"
}
trap cleanup EXIT

mkdir "$mount"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$1"
mounted=true
shopt -s nullglob
apps=("$mount"/*.app)
[[ ${#apps[@]} == 1 ]] || fail "expected one application at the root of the DMG"
app="$work/${apps[0]##*/}"
ditto "${apps[0]}" "$app"
hdiutil detach "$mount"
mounted=false

plist="$app/Contents/Info.plist"
[[ $(plutil -extract CFBundleIdentifier raw -o - "$plist") == com.meetily.ko ]] ||
  fail "unexpected bundle identifier"
python3 - "$plist" <<'PY'
import plistlib, re, sys
with open(sys.argv[1], "rb") as source:
    plist = plistlib.load(source)
for key in ("NSMicrophoneUsageDescription", "NSScreenCaptureUsageDescription", "NSAudioCaptureUsageDescription"):
    if not re.search("[가-힣]", plist.get(key, "")):
        sys.exit(f"Missing Korean permission description: {key}")
PY
bin="$app/Contents/MacOS"
executable="$bin/$(plutil -extract CFBundleExecutable raw -o - "$plist")"
codesign --verify --deep --strict --verbose=2 "$app"
for binary in "$executable" "$bin/ffmpeg" "$bin/llama-helper"; do
  [[ -x "$binary" ]] || fail "missing executable: ${binary##*/}"
  lipo "$binary" -verify_arch arm64
done
"$bin/ffmpeg" -version >/dev/null

launch_and_wait() {
  local attempt
  open -n "$app"
  for ((attempt=0; attempt<60; attempt++)); do
    # Match the mapped main executable in this particular copy of the DMG.
    pid=$(lsof -nP -t -a -d txt "$executable" 2>/dev/null || true)
    if [[ "$pid" =~ ^[0-9]+$ && -f "$db" ]] &&
       lsof -nP -a -p "$pid" "$db" >/dev/null 2>&1 &&
       [[ $(sqlite3 -readonly "$db" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('meetings','transcripts','summary_processes','codex_summary_requests');") == 4 ]]; then
      echo "Packaged app PID $pid opened the migrated database."
      return
    fi
    sleep 1
  done
  fail "app did not open the migrated database"
}

launch_and_wait
first_pid=$pid
kill -TERM "$first_pid"
for ((attempt=0; attempt<30; attempt++)); do
  kill -0 "$first_pid" 2>/dev/null || break
  sleep 1
done
if kill -0 "$first_pid" 2>/dev/null; then fail "first app process did not exit"; fi
pid=
# Use only the newly created runner profile. The fixture exercises persistence on relaunch.
sqlite3 "$db" "INSERT INTO meetings(id,title,created_at,updated_at) VALUES ('arm64-smoke','맥 설치 시험',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);"
launch_and_wait
[[ "$pid" != "$first_pid" ]] || fail "app did not relaunch in a new process"
[[ $(sqlite3 -readonly "$db" "SELECT title FROM meetings WHERE id='arm64-smoke';") == '맥 설치 시험' ]] ||
  fail "fixture missing after relaunch"
echo "DMG passed signature, arm64 executables, Korean permissions, first launch and database relaunch checks."
shasum -a 256 "$1"
