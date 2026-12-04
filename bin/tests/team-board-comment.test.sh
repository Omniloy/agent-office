#!/bin/bash
# team-board comment: 'comment KEY "text"' and 'comment KEY --file PATH' are the two forms. The file's text is the
# comment and gets the same checks; anything else starting with '--' is refused and adds nothing.
# Runs in a temporary TEAM_DIR only (never the live boards).
#   bash bin/tests/team-board-comment.test.sh [path to the team-board under test]
set -u
BIN="$(cd "$(dirname "$0")/.." && pwd)"; TB="${1:-$BIN/team-board}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0
ok() { echo "ok   $1"; pass=$((pass+1)); }
no() { echo "FAIL $1"; fail=$((fail+1)); }
expect() { local want="$1" got="$2" what="$3"; [ "$want" = "$got" ] && ok "$what" || no "$what (exit $got, want $want)"; }
last() { python3 -c 'import json,sys; c=json.load(open(sys.argv[1]))["cards"]["MSC-1"]["comments"]; print(c[-1]["text"] if c else "")' "$TEAM_DIR/board/board.json"; }
count() { python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["cards"]["MSC-1"]["comments"]))' "$TEAM_DIR/board/board.json"; }

export TEAM_DIR="$T/misc"; mkdir -p "$TEAM_DIR"
echo '{"name":"t","localBoard":{"prefix":"MSC","name":"t"}}' > "$TEAM_DIR/team.json"
"$TB" create MSC Task "Comment forms" "d" >/dev/null || { echo "FAIL could not create a card"; exit 1; }

"$TB" comment MSC-1 "plain text" >/dev/null; expect 0 $? "a plain comment is stored"
[ "$(last)" = "plain text" ] && ok "its text is the argument" || no "its text is the argument (got '$(last)')"

printf 'Plan note.\n\nSecond paragraph with "quotes" and a $sign.\n' > "$T/note.md"
"$TB" comment MSC-1 --file "$T/note.md" >/dev/null; expect 0 $? "comment --file PATH is stored"
[ "$(last)" = "$(cat "$T/note.md")" ] && ok "its text is the file's text, not '--file'" || no "its text is the file's text, not '--file' (got '$(last)')"

"$TB" comment MSC-1 "--- a rule, then text" >/dev/null; expect 0 $? "text that only starts with dashes is still a comment"
n=$(count)
"$TB" comment MSC-1 --bogus >/dev/null 2>"$T/err"; got=$?
[ "$got" != 0 ] && ok "an unknown --option is refused" || no "an unknown --option is refused (exit 0)"
grep -q -- '--file PATH' "$T/err" && ok "the refusal names the --file form" || no "the refusal names the --file form ($(head -c 200 "$T/err"))"
"$TB" comment MSC-1 --file "$T/missing.md" >/dev/null 2>&1; got=$?
[ "$got" != 0 ] && ok "a missing file is refused" || no "a missing file is refused (exit 0)"
: > "$T/empty.md"; "$TB" comment MSC-1 --file "$T/empty.md" >/dev/null 2>&1; got=$?
[ "$got" != 0 ] && ok "an empty file is refused" || no "an empty file is refused (exit 0)"
"$TB" comment MSC-1 --file >/dev/null 2>&1; got=$?
[ "$got" != 0 ] && ok "--file with no path is refused" || no "--file with no path is refused (exit 0)"
"$TB" comment MSC-1 >/dev/null 2>&1; got=$?
[ "$got" != 0 ] && ok "a comment with no text is refused" || no "a comment with no text is refused (exit 0)"
printf '**[someone]** signed note\n' > "$T/signed.md"
"$TB" comment MSC-1 --file "$T/signed.md" >/dev/null 2>&1; got=$?
[ "$got" != 0 ] && ok "a signature in the file is refused as in plain text" || no "a signature in the file is refused as in plain text (exit 0)"
[ "$(count)" = "$n" ] && ok "no refused comment was stored" || no "no refused comment was stored ($n before, $(count) after)"

echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
