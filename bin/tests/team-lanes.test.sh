#!/bin/bash
# T7: team-lanes on a scratch repo, in a temporary TEAM_DIR.   bash bin/tests/team-lanes.test.sh
set -u
BIN="$(cd "$(dirname "$0")/.." && pwd)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0; ok() { echo "ok   $1"; pass=$((pass+1)); }; no() { echo "FAIL $1"; fail=$((fail+1)); }
export TEAM_DIR="$T/team"; mkdir -p "$TEAM_DIR/evidence/MSC-7"; echo keep > "$TEAM_DIR/evidence/MSC-7/manifest.json"
echo '{"name":"t","verification":{"maxLanes":4,"laneCap":8,"diskAlarmGiB":1}}' > "$TEAM_DIR/team.json"
R="$T/src"; mkdir -p "$R"; git -C "$R" init -q -b main; echo 1 > "$R/a"; git -C "$R" add .; git -C "$R" -c user.name=t -c user.email=t@t commit -qm a
L="$BIN/team-lanes"
"$L" --help | grep -q "team-lanes create" && ok "help" || no "help"
"$L" create --repo Omniloy/x --base main --slug MSC-7 -n 2 --dry-run | python3 -c 'import json,sys;d=json.load(sys.stdin);assert d["dryRun"] and len(d["lanes"])==2' && ok "dry-run lists 2 lanes" || no "dry-run"
[ ! -e "$TEAM_DIR/work/lanes/MSC-7-1" ] && ok "dry-run creates nothing" || no "dry-run created a lane"
OUT=$("$L" create --repo Omniloy/x --base main --slug MSC-7 -n 2 --source "$R" --json)
echo "$OUT" | python3 -c '
import json,sys; d=json.load(sys.stdin); l=d["lanes"]
assert d["ok"] and len(l)==2, d
assert l[0]["port"]!=l[1]["port"] and l[0]["profileDir"]!=l[1]["profileDir"]
assert all(41000<=x["port"]<43000 for x in l)' && ok "create N=2: JSON, distinct ports and profiles" || no "create N=2: $OUT"
[ "$(git -C "$TEAM_DIR/work/lanes/MSC-7-1" rev-parse HEAD)" = "$(git -C "$R" rev-parse main)" ] && ok "lane is at the base commit" || no "lane at base"
"$L" create --repo Omniloy/x --base main --slug MSC-8 -n 9 --source "$R" >/dev/null 2>&1; [ $? = 1 ] && ok "N=9 refused" || no "N=9 not refused"
"$L" create --repo Omniloy/x --base main --slug MSC-8 -n 5 --source "$R" >/dev/null 2>&1; [ $? = 1 ] && ok "N=5 refused without --force-n" || no "N=5 without --force-n"
"$L" create --repo Omniloy/x --base main --slug MSC-8 -n 7 --force-n --source "$R" >/dev/null 2>&1; [ $? = 1 ] && ok "2 alive + 7 refused by laneCap 8" || no "laneCap"
mkdir -p "$HOME/Omniloy"; TEAM_DIR="$HOME/Omniloy/.lanes-test-should-not-exist" "$L" create --repo Omniloy/x --base main --slug X -n 1 --dry-run >/dev/null 2>&1; [ $? = 1 ] && ok "a path under ~/Omniloy is refused" || no "~/Omniloy not refused"
[ ! -e "$HOME/Omniloy/.lanes-test-should-not-exist" ] && ok "nothing written under ~/Omniloy" || { no "wrote under ~/Omniloy"; rm -rf "$HOME/Omniloy/.lanes-test-should-not-exist"; }
mkdir -p "$TEAM_DIR/work/lanes/handmade"; "$L" remove --slug handmade >/dev/null 2>&1; [ $? = 1 ] && [ -d "$TEAM_DIR/work/lanes/handmade" ] && ok "remove refuses lanes it did not create" || no "remove handmade"
"$L" remove --slug MSC-7 >/dev/null; [ ! -e "$TEAM_DIR/work/lanes/MSC-7-1" ] && [ ! -e "$TEAM_DIR/work/lanes/MSC-7-2" ] && ok "remove deletes its lanes" || no "remove"
[ -f "$TEAM_DIR/evidence/MSC-7/manifest.json" ] && ok "evidence survives" || no "evidence gone"
[ -z "$(git -C "$TEAM_DIR/work/x" worktree list | sed 1d)" ] && ok "worktrees pruned" || no "worktrees left"
# a commit upstream after the first clone: the next create must be at the new SHA, and the clone follows it
echo 2 > "$R/a"; git -C "$R" -c user.name=t -c user.email=t@t commit -qam b; NEW=$(git -C "$R" rev-parse main)
"$L" create --repo Omniloy/x --base main --slug MSC-9-verify --role verify -n 1 --source "$R" >/dev/null
[ "$(git -C "$TEAM_DIR/work/lanes/MSC-9-verify-1" rev-parse HEAD)" = "$NEW" ] && ok "a new create is at today's origin/main" || no "stale base: lane at $(git -C "$TEAM_DIR/work/lanes/MSC-9-verify-1" rev-parse HEAD), main $NEW"
[ "$(git -C "$TEAM_DIR/work/x" rev-parse HEAD)" = "$NEW" ] && ok "work/<repo> fast-forwarded" || no "work/<repo> stale"
# roles get their own slugs; remove takes the exact slug and keeps uncommitted work
"$L" create --repo Omniloy/x --base main --slug MSC-9-dev --role dev -n 1 --source "$R" >/dev/null && ok "dev and verify lanes coexist" || no "dev lane refused next to the verify lane"
echo wip > "$TEAM_DIR/work/lanes/MSC-9-dev-1/a"
"$L" remove --slug MSC-9-verify >/dev/null; [ -d "$TEAM_DIR/work/lanes/MSC-9-dev-1" ] && ok "remove --slug X-verify leaves X-dev" || no "remove touched the dev lane"
"$L" remove --slug MSC-9-dev >/dev/null 2>&1; [ $? = 1 ] && grep -q wip "$TEAM_DIR/work/lanes/MSC-9-dev-1/a" && ok "remove refuses a dirty lane" || no "dirty lane removed"
"$L" list --json | python3 -c 'import json,sys;l=json.load(sys.stdin)["lanes"];assert any(x.get("role")=="dev" for x in l)' && ok "the role is recorded" || no "role not recorded"
"$L" remove --slug MSC-9-dev --force >/dev/null; [ ! -e "$TEAM_DIR/work/lanes/MSC-9-dev-1" ] && ok "--force removes a dirty lane" || no "--force"
# audit: every worktree of a clone under work/ that is not a lane is reported, and the audit fails while one exists
"$L" create --repo Omniloy/x --base main --slug MSC-10-dev --role dev -n 1 --source "$R" >/dev/null
"$L" audit >/dev/null 2>&1; [ $? = 0 ] && ok "audit passes with only lanes" || no "audit fails with only lanes"
W="$TEAM_DIR/work/temps/x/vh-adhoc"; git -C "$TEAM_DIR/work/x" worktree add -q -b MSC-10-adhoc "$W" main 2>/dev/null; echo wip > "$W/a"
AUD=$("$L" audit 2>&1); [ $? = 1 ] && ok "audit exits 1 with a worktree outside the lanes" || no "audit exit with an ad-hoc worktree: $AUD"
echo "$AUD" | grep -q "$W" && ok "audit names its path" || no "audit path: $AUD"
echo "$AUD" | grep -q "team-lanes create" && ok "audit names the fix" || no "audit fix: $AUD"
echo "$AUD" | grep -q "MSC-10-dev-1" && no "audit reports a lane: $AUD" || ok "audit leaves lanes out"
"$L" audit --json | python3 -c '
import json,sys; d=json.load(sys.stdin); [w]=d["outside"]
assert w["owner"]=="temps/x" and w["branch"]=="MSC-10-adhoc" and w["card"]=="MSC-10" and w["changed"]==1, w' && ok "audit --json: owner, branch, card, changed" || no "audit --json: $("$L" audit --json 2>&1 | head -c 300)"
"$L" audit --findings >/dev/null; [ $? = 0 ] && ok "audit --findings exits 0: it feeds the ledger" || no "audit --findings exits non-zero"
O2="$T/elsewhere/spike-wt"; git -C "$TEAM_DIR/work/x" worktree add -q --detach "$O2" main 2>/dev/null
"$L" audit --findings | python3 -c '
import json,sys; f={r["file"].rsplit("/",1)[-1]: r for r in json.load(sys.stdin)}
assert f["vh-adhoc"]["class"]=="fix" and f["spike-wt"]["class"]=="ask", f' && ok "audit --findings: fix for a temps/<name> owner, ask for a folder with no person" || no "audit --findings classes: $("$L" audit --findings 2>&1 | head -c 300)"
git -C "$TEAM_DIR/work/x" worktree remove --force "$O2"
"$L" audit --findings | python3 -c '
import json,sys; [f]=json.load(sys.stdin)
assert f["smell"]=="worktree-outside-lanes" and f["file"].endswith("temps/x/vh-adhoc") and f["card"]=="MSC-10" and f["class"]=="fix", f' && ok "audit --findings: one ledger row for the gardener" || no "audit --findings: $("$L" audit --findings 2>&1 | head -c 300)"
mkdir -p "$TEAM_DIR/garden"; printf 'ts\trepo\tpr\tsmell\tfile_line\tclass\tcard\n2026-12-04T15:00:00\tx\t-\tworktree-outside-lanes\t%s:0\tfix\tMSC-10\n' "$W" > "$TEAM_DIR/garden/ledger.tsv"
[ "$("$L" audit --findings)" = "[]" ] && ok "audit --findings leaves out a path already in the ledger" || no "audit --findings repeats a ledger path"
git -C "$TEAM_DIR/work/x" worktree remove --force "$W"
"$L" audit >/dev/null 2>&1; [ $? = 0 ] && ok "audit passes again once it is removed" || no "audit after remove"
"$L" remove --slug MSC-10-dev >/dev/null
# sweep: the lanes of finished cards go when nothing in them would be lost; the rest stay, with the reason
for s in MSC-20-dev MSC-20-verify MSC-21-dev MSC-22-dev MSC-200-dev; do "$L" create --repo Omniloy/x --base main --slug $s --source "$R" >/dev/null; done
echo wip > "$TEAM_DIR/work/lanes/MSC-21-dev-1/new.txt"
echo 3 > "$TEAM_DIR/work/lanes/MSC-22-dev-1/a"; git -C "$TEAM_DIR/work/lanes/MSC-22-dev-1" -c user.name=t -c user.email=t@t commit -qam "not pushed"
"$L" sweep --cards MSC-20,MSC-21,MSC-22 --dry-run --json | python3 -c 'import json,sys;d=json.load(sys.stdin);assert len(d["removed"])==2 and len(d["left"])==2, d' && [ -d "$TEAM_DIR/work/lanes/MSC-20-dev-1" ] && ok "sweep --dry-run says what would go and removes nothing" || no "sweep --dry-run"
OUT=$("$L" sweep --cards MSC-20,MSC-21,MSC-22 --json)
echo "$OUT" | python3 -c '
import json,sys; d=json.load(sys.stdin); why={x["slug"]: x["why"] for x in d["left"]}
assert sorted(p.rsplit("/",1)[1] for p in d["removed"])==["MSC-20-dev-1","MSC-20-verify-1"], d
assert "changed or not in git" in why["MSC-21-dev"] and "no remote branch" in why["MSC-22-dev"], d' && ok "sweep removes the clean, pushed lanes of those cards and says why it left the others" || no "sweep: $OUT"
[ ! -e "$TEAM_DIR/work/lanes/MSC-20-dev-1" ] && [ ! -e "$TEAM_DIR/work/lanes/MSC-20-verify-1" ] && grep -q wip "$TEAM_DIR/work/lanes/MSC-21-dev-1/new.txt" && [ -d "$TEAM_DIR/work/lanes/MSC-22-dev-1" ] && ok "a lane with unsaved work is never swept" || no "sweep touched unsaved work"
[ -d "$TEAM_DIR/work/lanes/MSC-200-dev-1" ] && ok "sweep of MSC-20 leaves MSC-200 alone" || no "sweep took another card's lane"
"$L" list --json | python3 -c 'import json,sys;l=[x["slug"] for x in json.load(sys.stdin)["lanes"]];assert sorted(l)==["MSC-200-dev","MSC-21-dev","MSC-22-dev"], l' && ok "the swept lanes left the list" || no "sweep list"
for s in MSC-21-dev MSC-22-dev MSC-200-dev; do "$L" remove --slug $s --force >/dev/null; done
E="$T/empty"; mkdir -p "$E"; echo '{}' > "$E/team.json"; TEAM_DIR="$E" "$L" list >/dev/null; TEAM_DIR="$E" "$L" sweep --cards X-1 >/dev/null; [ ! -e "$E/work" ] && ok "list and sweep create nothing on a floor with no lanes" || no "list or sweep created a folder"
S="$T/sym"; mkdir -p "$S/team" "$T/elsewhere/work"; ln -s "$T/elsewhere/work" "$S/team/work"; echo '{}' > "$S/team/team.json"
TEAM_DIR="$S/team" "$L" create --repo Omniloy/x --base main --slug SYM-1 -n 2 --source "$R" >/dev/null && TEAM_DIR="$S/team" "$L" remove --slug SYM-1 >/dev/null && [ ! -e "$T/elsewhere/work/lanes/SYM-1-1" ] && ok "remove works when work/ is a link to another disk" || no "remove refused lanes under a linked work/"
for i in 1 2 3; do TEAM_DIR="$S/team" "$L" create --repo Omniloy/y --base main --slug PAR-$i -n 1 --source "$R" >/dev/null 2>&1 & done; wait
[ "$(ls -d "$T"/elsewhere/work/lanes/PAR-* 2>/dev/null | wc -l | tr -d ' ')" = 3 ] && ok "three first lanes of one repo made at once all succeed" || no "parallel first create"
echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
