#!/bin/bash
# The floor registry (office-floors, ~/.omniloy-team/floors.json) with a fake HOME and free ports: without the file the
# built-in floors are used (Miscelaneous only where it is set up); the office apps (hub.mjs) read the same list as the
# Python tools; and a floor added ONLY to the registry is listed, restarted (office-restart), turned off and on again
# (office-floor) and seen by the team tools. A fake app answers /health; a fake hc says Herdr has no terminals.
# Nothing live is touched: no real office port, no ~/.local/bin, no team folder.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; T="$(mktemp -d)"
pass=0; fail=0; ok() { echo "ok   $1"; pass=$((pass+1)); }; no() { echo "FAIL $1"; fail=$((fail+1)); }
free() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
P1=$(free); P2=$(free); P3=$(free)   # never a real office port: these tools stop what listens on a floor's port
pid_on() { /usr/sbin/lsof -nP -iTCP@127.0.0.1:$1 -sTCP:LISTEN -t 2>/dev/null | head -1; }
cleanup() { for p in $P1 $P2 $P3; do k=$(pid_on $p); [ -n "$k" ] && kill $k 2>/dev/null; done; rm -rf "$T"; }
trap cleanup EXIT
export HOME="$T/home"; B="$HOME/.local/bin"
mkdir -p "$HOME/.omniloy-team" "$HOME/.omniloy-biz" "$B" "$HOME/.omniloy-office/team-office"
echo '{"personas": []}' > "$HOME/.omniloy-team/team.json"; echo '{"personas": []}' > "$HOME/.omniloy-biz/team.json"
F="$ROOT/bin/office-floors"
# the JS side: hub.mjs's OFFICES, imported with the same HOME (it reads the registry at import)
hub() { (cd "$ROOT/offices/team-office" && node --input-type=module -e 'const m = await import("./hub.mjs"); console.log(JSON.stringify(m.OFFICES))'); }
same() { # python and JS agree on every field both carry
  python3 - "$(python3 "$F" ls --json)" "$(hub)" <<'PY'
import json, sys
py, js = json.loads(sys.argv[1]), json.loads(sys.argv[2])
K = ("id", "name", "port", "dir", "app", "kind", "color", "look", "optional")
a = [{k: f.get(k) for k in K} for f in py]; b = [{k: f.get(k) for k in K} for f in js]
assert a == b, (a, b)
PY
}

# 1. no registry: the built-in floors that are set up
python3 "$F" ls --json | python3 -c 'import json,sys; l=json.load(sys.stdin); assert [f["port"] for f in l]==[4317,4318], l; assert l[1]["app"]=="biz-office" and l[0]["launcher"]=="omniloy-team", l' && ok "no registry: Dev and Business, Miscelaneous left out while not set up" || no "no registry: $(python3 "$F" ls)"
same && ok "hub.mjs lists the same built-in floors as office-floors" || no "hub.mjs and office-floors differ (no registry)"
mkdir -p "$HOME/.omniloy-misc"; echo '{"personas": []}' > "$HOME/.omniloy-misc/team.json"
[ "$(python3 "$F" dirs | wc -l | tr -d ' ')" = 3 ] && ok "Miscelaneous listed once its team folder exists" || no "misc: $(python3 "$F" dirs)"
same && ok "hub.mjs agrees with Miscelaneous set up" || no "hub.mjs and office-floors differ (misc)"
python3 "$F" check | grep -q "built-in" && ok "check without a registry: fine, built-in floors" || no "check without registry"

# 2. init writes the registry from what runs; a second init refuses
python3 "$F" init >/dev/null && python3 -c 'import json,sys; l=json.load(open(sys.argv[1])); assert [x["port"] for x in l]==[4317,4318,4322], l' "$HOME/.omniloy-team/floors.json" && ok "init: registry written with the three floors" || no "init"
python3 "$F" init >/dev/null 2>&1; [ $? = 1 ] && ok "init again: refused, file kept" || no "second init not refused"

# 3. a floor added ONLY to the registry: Dev on P1 and "Lab" on P3, both on a fake app
APP="$T/fakeapp"; mkdir -p "$APP" "$HOME/.omniloy-lab"
cat > "$APP/server.mjs" <<'JS'
import http from 'node:http';
http.createServer((q, s) => {
  if (q.url === '/health') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ ok: true, team: process.env.TEAM_DIR || '' })); }
  s.writeHead(200, { 'content-type': 'text/html' }); s.end("<script>window.__TOKEN__ = 'ab12';</script>");
}).listen(Number(process.env.PORT), '127.0.0.1');
JS
echo '{"personas": [{"herdrName": "zed", "name": "Zed Lab", "slug": "zed-lab", "role": "Research"}], "lead": "zed"}' > "$HOME/.omniloy-lab/team.json"
printf '[{"name": "Dev", "port": %s, "dir": ".omniloy-team", "appDir": "%s"}, {"name": "Business", "port": %s, "dir": ".omniloy-biz", "appDir": "%s"}]' $P1 "$APP" $P2 "$T/no-app" > "$HOME/.omniloy-team/floors.json"
python3 "$F" add "{\"name\": \"Lab\", \"port\": $P3, \"dir\": \".omniloy-lab\", \"appDir\": \"$APP\", \"kind\": \"research\", \"color\": \"#7c3aed\"}" >/dev/null && ok "add: Lab written to the registry" || no "add Lab"
python3 "$F" add "{\"name\": \"Lab 2\", \"port\": $P3, \"dir\": \".omniloy-lab2\"}" >/dev/null 2>&1; [ $? = 1 ] && ok "add: a port already listed is refused" || no "add duplicate port accepted"
python3 "$F" get lab --json | python3 -c 'import json,sys; f=json.load(sys.stdin); assert f["app"]=="team-office" and f["launcher"]=="omniloy-lab" and f["look"]["line"]=="#7c3aed" and f["look"]["floor"].startswith("#"), f' && ok "Lab: app, launcher and look derived from kind and color" || no "Lab fields: $(python3 "$F" get lab)"
same && ok "hub.mjs lists Lab with the same fields (look derived the same way)" || no "hub.mjs and office-floors differ (Lab)"
(cd "$ROOT/offices/team-office" && node --input-type=module -e 'const m = await import("./hub.mjs"); const l = m.floorList(); const f = l.find((x) => x.name === "Lab"); if (!f || f.desks !== 1 || f.line !== 0x7c3aed) throw new Error(JSON.stringify(l)); const h = m.withFloors("a=%%OFFICE_FLOORS%%;b=%%OFFICE_FLOOR_LIST%%"); if (!h.includes(`"${process.argv[1]}"`) || !h.includes("\"Lab\"")) throw new Error(h);' $P3) && ok "page: floorList and withFloors carry Lab (desks from its team.json)" || no "floorList/withFloors"

# tools that list every floor's people see Lab's
for t in team-ask team-card team-person team-temp team-watch team-artifact team-draft office-floor office-restart office-up office-floors; do ln -sf "$ROOT/bin/$t" "$B/$t"; done
printf '#!/bin/sh\nexit 0\n' > "$B/team-peer"; chmod +x "$B/team-peer"
printf '#!/bin/sh\n[ "$1" = ls ] && { echo "{\\"terminals\\": []}"; exit 0; }\nexit 0\n' > "$B/hc"; chmod +x "$B/hc"
python3 "$B/team-person" ls 2>&1 | grep -q "Zed" && ok "team-person ls lists Lab's people" || no "team-person: $(python3 "$B/team-person" ls 2>&1 | tail -3)"
python3 "$B/team-ask" note --from zed "registry test" >/dev/null 2>&1 && ok "team-ask knows Lab's people" || no "team-ask: $(python3 "$B/team-ask" note --from zed x 2>&1 | tail -1)"

# office-restart: lists, starts and keeps the token of the registry-only floor; TEAM_DIR is the floor's folder
python3 "$B/office-restart" status | grep -q "Lab ($P3): DOWN" && ok "office-restart status lists Lab" || no "restart status: $(python3 "$B/office-restart" status)"
python3 "$B/office-restart" $P3 | grep -q "Lab ($P3): back" && ok "office-restart starts Lab" || no "office-restart $P3"
curl -s "http://127.0.0.1:$P3/health" | grep -q "\"team\":\"$HOME/.omniloy-lab\"" && ok "Lab runs with TEAM_DIR = its folder" || no "TEAM_DIR: $(curl -s http://127.0.0.1:$P3/health)"
python3 "$B/office-restart" $P1 >/dev/null; curl -s "http://127.0.0.1:$P1/health" | grep -q '"team":""' && ok "Dev runs without TEAM_DIR (it lists every floor's requests)" || no "Dev TEAM_DIR"

# office-floor: off and on for the registry-only floor
cp "$ROOT/offices/team-office/floor-off.mjs" "$HOME/.omniloy-office/team-office/"
python3 "$B/office-floor" status | grep -q "Lab ($P3): on, server up" && ok "office-floor status lists Lab" || no "floor status: $(python3 "$B/office-floor" status)"
out=$(python3 "$B/office-floor" off $P3 2>&1)
echo "$out" | grep -q "Lab ($P3): off" && curl -s "http://127.0.0.1:$P3/health" | grep -q '"off":true' && ok "office-floor off: Lab stops, the stand-in answers" || no "off: $out"
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d[sys.argv[2]]["dir"]==".omniloy-lab", d' "$HOME/.omniloy-team/floors-off.json" $P3 && ok "floors-off.json records Lab's folder" || no "floors-off.json"
out=$(python3 "$B/office-restart" all 2>&1)
echo "$out" | grep -q "Lab ($P3): turned off, left off" && ok "office-restart all leaves Lab off" || no "restart all: $out"
echo "$out" | grep -q "Business ($P2): app not found" && ! echo "$out" | grep -q Traceback && ok "office-restart: a floor whose app is missing is reported, not a crash" || no "missing app: $out"
out=$(python3 "$B/office-floor" on $P3 2>&1)
echo "$out" | grep -q "Lab ($P3): on" && curl -s "http://127.0.0.1:$P3/health" | grep -q '"ok":true' && ok "office-floor on: Lab's server is back" || no "on: $out"
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert sys.argv[2] not in d, d' "$HOME/.omniloy-team/floors-off.json" $P3 && ok "Lab no longer marked off" || no "still off"

# remove: out of the list, team folder untouched
python3 "$F" remove $P3 >/dev/null && ! python3 "$F" dirs | grep -q omniloy-lab && [ -f "$HOME/.omniloy-lab/team.json" ] && ok "remove: Lab out of the registry, its folder kept" || no "remove"

echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
