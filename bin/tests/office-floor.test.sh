#!/bin/bash
# office-floor with a fake HOME: status, the stand-in of an off floor (health, the page when no floor runs, the redirect to
# a running floor), and the refusal to turn off the last floor. Floors come from a floors.json on free ports, so no real
# office port is touched; there is no hc, so Herdr counts as not answering. Nothing live is touched.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; T="$(mktemp -d)"
pass=0; fail=0; ok() { echo "ok   $1"; pass=$((pass+1)); }; no() { echo "FAIL $1"; fail=$((fail+1)); }
free() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
P1=$(free); P2=$(free)
pid_on() { /usr/sbin/lsof -nP -iTCP@127.0.0.1:$1 -sTCP:LISTEN -t 2>/dev/null | head -1; }
cleanup() { for p in $P1 $P2; do k=$(pid_on $p); [ -n "$k" ] && kill $k 2>/dev/null; done; rm -rf "$T"; }
trap cleanup EXIT
export HOME="$T/home"; mkdir -p "$HOME/.omniloy-team" "$HOME/.omniloy-biz" "$HOME/.local/bin" "$HOME/.omniloy-office/team-office"
echo '{"personas": []}' > "$HOME/.omniloy-team/team.json"; echo '{"personas": []}' > "$HOME/.omniloy-biz/team.json"
printf '[{"name": "Alpha", "port": %s, "dir": ".omniloy-team"}, {"name": "Beta", "port": %s, "dir": ".omniloy-biz"}]' $P1 $P2 > "$HOME/.omniloy-team/floors.json"
cp "$ROOT/offices/team-office/floor-off.mjs" "$HOME/.omniloy-office/team-office/"
F="$ROOT/bin/office-floor"

# status: Beta is marked off, nothing runs
printf '{"%s": {"at": "2026-12-01T10:00:00", "dir": ".omniloy-biz", "parked": []}}' $P2 > "$HOME/.omniloy-team/floors-off.json"
python3 "$F" status --json | python3 -c '
import json, sys; r = {x["name"]: x for x in json.load(sys.stdin)}
assert set(r) == {"Alpha", "Beta"}, r
assert r["Beta"]["off"] and r["Beta"]["since"] == "2026-12-01T10:00:00" and not r["Alpha"]["off"], r
assert not r["Alpha"]["server"] and r["Alpha"]["people"] == 0, r' && ok "status --json: floors from floors.json, Beta off since its time" || no "status --json"
python3 "$F" status | grep -q "Beta ($P2): OFF since" && ok "status: plain text" || no "status: $(python3 "$F" status)"

# stand-ins: Beta gets one; it says ok: false on /health and, with no floor running, a page that says so
OUT=$(python3 "$F" stand-ins)
echo "$OUT" | grep -q "Beta ($P2): stand-in started" && ok "stand-ins starts the missing one" || no "stand-ins: $OUT $(cat "$HOME/.omniloy-team/logs/floor-off-$P2.log" 2>/dev/null)"
curl -s "http://127.0.0.1:$P2/health" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["ok"] is False and d["off"] is True' && ok "stand-in /health: ok false, off true" || no "stand-in /health"
code=$(curl -s -o "$T/page" -w '%{http_code}' "http://127.0.0.1:$P2/")
[ "$code" = 503 ] && grep -q "Beta is turned off" "$T/page" && ok "no floor running: 503 page with the floor's name" || no "stand-in page: $code $(head -c 300 "$T/page")"
[ -z "$(python3 "$F" stand-ins)" ] && ok "stand-ins again: nothing to start" || no "stand-ins started a second one"

# a real floor on Alpha: the stand-in sends visitors there, to the building view
node -e 'require("http").createServer((q, s) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify({ ok: true })); }).listen(Number(process.argv[1]), "127.0.0.1")' $P1 & disown
for i in $(seq 50); do curl -s "http://127.0.0.1:$P1/health" >/dev/null && break; sleep 0.1; done
loc=$(curl -s -o /dev/null -w '%{redirect_url}' "http://127.0.0.1:$P2/somewhere")
[ "$loc" = "http://127.0.0.1:$P1/#floors-off=$P2" ] && ok "stand-in redirects to the running floor's building view" || no "redirect: '$loc'"
python3 "$F" status --json | python3 -c 'import json,sys; r={x["name"]: x for x in json.load(sys.stdin)}; assert r["Alpha"]["server"] and not r["Beta"]["server"], r' && ok "status: a real office up, the stand-in is not a server" || no "status server flags"

# off: Herdr is not there, so nothing changes; turning off the only running floor is refused
rm -f "$HOME/.omniloy-team/floors-off.json"
out=$(python3 "$F" off $P2 2>&1); rc=$?
[ $rc != 0 ] && echo "$out" | grep -q "Herdr does not answer" && [ ! -e "$HOME/.omniloy-team/floors-off.json" ] && ok "off without Herdr: refused, nothing written" || no "off without Herdr: rc=$rc $out"
out=$(python3 "$F" off $P1 2>&1); rc=$?
[ $rc != 0 ] && echo "$out" | grep -q "last floor" && ok "off of the last running floor: refused" || no "off last floor: rc=$rc $out"
python3 "$F" off 1 >/dev/null 2>&1; [ $? = 2 ] && ok "unknown port: usage, exit 2" || no "unknown port"

echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
