#!/bin/bash
# The watchdog settings popup's API (team-office server, fake HOME, a free port): GET gives the values, the defaults
# and the limits; POST saves only known fields within limits (keeping everything else in the file, `paused` of other
# floors included), refuses values out of range without writing, and switches only this office's team on and off.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; T="$(mktemp -d)"
pass=0; fail=0; ok() { echo "ok   $1"; pass=$((pass+1)); }; no() { echo "FAIL $1"; fail=$((fail+1)); }
export HOME="$T/home"; D="$HOME/.omniloy-team"; mkdir -p "$D" "$HOME/.local/bin"
printf '#!/bin/sh\necho "{\\"terminals\\": []}"\n' > "$HOME/.local/bin/hc"; chmod +x "$HOME/.local/bin/hc"
echo '{"name": "Dev Team", "lead": "lea", "personas": [], "runtimes": {}}' > "$D/team.json"
echo '{"paused": ["Other Team"], "futureField": 7, "idleAfter": 120}' > "$D/watch-config.json"
PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
cp -R "$ROOT/offices/team-office" "$T/app"; rm -f "$T/app/.token"
(cd "$T/app" && PATH="$HOME/.local/bin:$PATH" TEAM_DIR="$D" PORT="$PORT" OFFICE_TOKEN=t0k exec node server.mjs > "$T/log" 2>&1) & SRV=$!   # exec: $SRV is the server itself, so the trap stops it (not just the subshell)
trap 'kill $SRV 2>/dev/null; rm -rf "$T"' EXIT
for i in $(seq 100); do curl -s "http://127.0.0.1:$PORT/health" >/dev/null && break; sleep 0.1; done
U="http://127.0.0.1:$PORT/api/watchdog/config"; H=(-H "x-office-token: t0k" -H "content-type: application/json")
g=$(curl -s "${H[@]}" "$U")
echo "$g" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["on"] and d["values"]["idleAfter"]==120 and d["values"]["activeWithin"]==300 and d["defaults"]["graceAfter"]==300 and d["limits"]["maxPings"]["max"]==10 and d["values"]["leadCheckIn"] is True and d["values"]["leadCheckInAfter"]==600 and d["defaults"]["leadCheckIn"] is True and d["limits"]["leadCheckInAfter"]=={"def":600,"min":120,"max":14400}' && ok "GET: values with defaults filled in, defaults and limits (lead check-in on, 10 min)" || no "GET: $g"
c=$(curl -s -o /dev/null -w '%{http_code}' "$U"); [ "$c" = 401 ] && ok "no token: 401" || no "no token gave $c"
r=$(curl -s "${H[@]}" -d '{"on": false, "values": {"idleAfter": 180, "graceAfter": 300, "maxPings": 3, "quiet": false, "hours": [8, 22], "leadCheckIn": false, "leadCheckInAfter": 900, "bogus": 1}}' "$U")
python3 - "$D/watch-config.json" <<'PY' && ok "POST saves known fields, keeps the rest, pauses only this team" || no "POST: $r"
import json, sys; c = json.load(open(sys.argv[1]))
assert c["idleAfter"] == 180 and c["maxPings"] == 3 and c["quiet"] is False and c["hours"] == [8, 22], c
assert c["leadCheckIn"] is False and c["leadCheckInAfter"] == 900, c
assert c["futureField"] == 7 and "bogus" not in c and sorted(c["paused"]) == ["Dev Team", "Other Team"], c
PY
before=$(cat "$D/watch-config.json")
c=$(curl -s -o "$T/out" -w '%{http_code}' "${H[@]}" -d '{"values": {"idleAfter": 5}}' "$U")
[ "$c" = 400 ] && [ "$before" = "$(cat "$D/watch-config.json")" ] && grep -q "idleAfter must be between" "$T/out" && ok "out of range: 400, nothing written" || no "out of range gave $c $(cat "$T/out")"
c=$(curl -s -o /dev/null -w '%{http_code}' "${H[@]}" -d '{"values": {"hours": [9, 9]}}' "$U"); [ "$c" = 400 ] && ok "same hour twice: 400" || no "hours [9,9] gave $c"
c=$(curl -s -o "$T/out" -w '%{http_code}' "${H[@]}" -d '{"values": {"leadCheckInAfter": 60}}' "$U")
[ "$c" = 400 ] && [ "$before" = "$(cat "$D/watch-config.json")" ] && grep -q "leadCheckInAfter must be between 120 and 14400" "$T/out" && ok "lead check-in under 2 min: 400, nothing written" || no "leadCheckInAfter 60 gave $c $(cat "$T/out")"
c=$(curl -s -o "$T/out" -w '%{http_code}' "${H[@]}" -d '{"values": {"leadCheckIn": "yes", "idleAfter": 200}}' "$U")
[ "$c" = 400 ] && [ "$before" = "$(cat "$D/watch-config.json")" ] && grep -q "leadCheckIn must be true or false" "$T/out" && ok "lead check-in not a boolean: 400, nothing written (not even the good field)" || no "leadCheckIn yes gave $c $(cat "$T/out")"
curl -s "${H[@]}" -d '{"on": true, "values": {"hours": null}}' "$U" >/dev/null
python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); assert c["paused"]==["Other Team"] and c["hours"] is None and c["leadCheckIn"] is False, c' "$D/watch-config.json" && ok "on again: only this team leaves paused; hours cleared; lead check-in left as saved" || no "on again: $(cat "$D/watch-config.json")"
g=$(curl -s "${H[@]}" "$U")
echo "$g" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["stuck"] is True and d["values"]["stuckAfter"]==900 and d["limits"]["stuckAfter"]=={"def":900,"min":120,"max":14400}, d' && ok "GET: stuck-work check on by default, its threshold and limits" || no "GET stuck: $g"
curl -s "${H[@]}" -d '{"stuck": false, "values": {"stuckAfter": 1800}}' "$U" >/dev/null
python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); assert c["stuckOff"]==["Dev Team"] and c["stuckAfter"]==1800 and c["paused"]==["Other Team"] and c["futureField"]==7, c' "$D/watch-config.json" && ok "stuck-work off: only this team, the rest of the file kept" || no "stuck off: $(cat "$D/watch-config.json")"
g=$(curl -s "${H[@]}" "$U"); echo "$g" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["stuck"] is False and d["on"] is True, d' && ok "GET says stuck-work off, the watchdog still on" || no "GET after off: $g"
before=$(cat "$D/watch-config.json")
c=$(curl -s -o "$T/out" -w '%{http_code}' "${H[@]}" -d '{"stuck": "no", "values": {"idleAfter": 200}}' "$U")
[ "$c" = 400 ] && [ "$before" = "$(cat "$D/watch-config.json")" ] && grep -q "stuck must be true or false" "$T/out" && ok "stuck not a boolean: 400, nothing written" || no "stuck 'no' gave $c"
c=$(curl -s -o /dev/null -w '%{http_code}' "${H[@]}" -d '{"values": {"stuckAfter": 30}}' "$U"); [ "$c" = 400 ] && ok "stuckAfter under 2 min: 400" || no "stuckAfter 30 gave $c"
curl -s "${H[@]}" -d '{"stuck": true, "values": {}}' "$U" >/dev/null
python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); assert c["stuckOff"]==[], c' "$D/watch-config.json" && ok "stuck-work on again" || no "stuck on again"
echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
