#!/bin/sh
# Start or stop a headless Chromium-family browser with a DevTools port, for machines
# where Playwright's own browsers are not installed (macOS only; uses `open`).
#   ./cdp-browser.sh start ["Brave Browser"|"Google Chrome"|"Chromium"|"Microsoft Edge"] [port]
#   DEMO_CDP=http://127.0.0.1:9333 npx playwright test --project=chromium
#   ./cdp-browser.sh stop
set -e
APP="${2:-Google Chrome}"
PORT="${3:-9333}"
PROFILE="${TMPDIR:-/tmp}/asteroid-demo-cdp-profile"
case "$1" in
  start)
    open -n -g -a "$APP" --args --headless --no-first-run --no-default-browser-check \
      --remote-debugging-port="$PORT" --user-data-dir="$PROFILE" about:blank
    i=0
    until curl -s -m 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; do
      i=$((i + 1)); [ "$i" -gt 30 ] && { echo "browser did not start" >&2; exit 1; }
      sleep 1
    done
    echo "DEMO_CDP=http://127.0.0.1:$PORT"
    ;;
  stop)
    pkill -f "user-data-dir=$PROFILE" || true
    ;;
  *) echo "usage: $0 start [app] [port] | stop" >&2; exit 2 ;;
esac
