#!/usr/bin/env python3
"""team-jira board: the board as Jira configures it, who reads it, and whose each card is.
A made-up Jira on a local port; no network, no keychain entry needed. Run: python3 -W ignore bin/tests/team-jira-board.test.py"""
import atexit, json, os, shutil, subprocess, sys, tempfile, threading, unittest, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
H = tempfile.mkdtemp(prefix="jira-board-"); atexit.register(shutil.rmtree, H, True)
TD = f"{H}/.omniloy-team"; os.makedirs(TD)
ME = "712020:aa-11"; ASKED = []; DOWN = set()
FIELDS = [{"id": "summary", "name": "Summary", "schema": {"type": "string"}},
          {"id": "customfield_20001", "name": "Reviewer", "schema": {"type": "user"}},
          {"id": "customfield_20002", "name": "Code reviewers", "schema": {"type": "array", "items": "user"}},
          {"id": "customfield_20003", "name": "Review notes", "schema": {"type": "string"}},
          {"id": "customfield_20004", "name": "Approvers", "schema": {"type": "array", "items": "user"}}]
def issue(key, status, assignee=None, reviewer=None, many=None, summary=None):
    return {"key": key, "fields": {"summary": summary or f"The card {key}", "status": {"name": status}, "issuetype": {"name": "Feature"}, "labels": ["api"],
                                   "assignee": {"accountId": assignee} if assignee else None, "customfield_20001": {"accountId": reviewer} if reviewer else None,
                                   "customfield_20002": [{"accountId": x} for x in many] if many else None}}
ISSUES = [issue("SHOP-1", "Later"), issue("SHOP-2", "Later", assignee=ME, reviewer=ME), issue("SHOP-3", "Next", assignee="other", reviewer=ME),
          issue("SHOP-4", "Next", assignee="other", many=["x", ME]), issue("SHOP-5", "Next", assignee="other", reviewer="other", summary="A tab\there")]
class J(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, body, code=200):
        b = json.dumps(body).encode(); self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query); ASKED.append((u.path, q))
        if u.path in DOWN: return self.send({"errorMessages": ["no"]}, 500)
        if u.path == "/rest/agile/1.0/board/7/configuration":
            return self.send({"id": 7, "name": "Shop board", "type": "kanban", "columnConfig": {"columns": [{"name": "To Do", "statuses": [{"id": "1"}, {"id": "2"}]}, {"name": "Done", "statuses": [{"id": "3"}]}]}})
        if u.path == "/rest/api/3/status":
            return self.send([{"id": "1", "name": "Later", "statusCategory": {"key": "new"}}, {"id": "2", "name": "Next", "statusCategory": {"key": "new"}}, {"id": "3", "name": "Released", "statusCategory": {"key": "done"}}])
        if u.path == "/rest/api/3/myself": return self.send({"accountId": ME, "displayName": "Someone"})
        if u.path == "/rest/api/3/field": return self.send(FIELDS)
        if u.path == "/rest/agile/1.0/board/7/issue": return self.send({"total": len(ISSUES), "issues": ISSUES})
        self.send({}, 404)
srv = ThreadingHTTPServer(("127.0.0.1", 0), J); threading.Thread(target=srv.serve_forever, daemon=True).start()
json.dump({"name": "Shop", "jira": {"site": f"http://127.0.0.1:{srv.server_port}", "email": "a@b"}, "projects": [{"id": "shop", "jiraProject": "SHOP", "repos": []}], "personas": []}, open(f"{TD}/team.json", "w"))
def jira(*a): return subprocess.run([sys.executable, f"{ROOT}/bin/team-jira", *a], capture_output=True, text=True, env={**os.environ, "HOME": H, "TEAM_DIR": TD})
def rows(out): return [l.split("\t") for l in out.splitlines() if l and not l.startswith("total\t")]
class Board(unittest.TestCase):
    def setUp(self): ASKED.clear(); DOWN.clear()
    def test_the_board_says_who_reads_and_which_fields_name_a_reviewer(self):
        r = jira("board", "7"); self.assertEqual(r.returncode, 0, r.stderr); d = json.loads(r.stdout)
        self.assertEqual([c["name"] for c in d["columns"]], ["To Do", "Done"]); self.assertEqual(d["me"], ME)
        self.assertEqual(d["review"], ["customfield_20001", "customfield_20002"], "a user field, or a list of users, with review in its name: not notes about a review, not the approvers")
    def test_the_board_still_comes_when_jira_will_not_say_who_reads(self):
        DOWN.add("/rest/api/3/myself"); r = jira("board", "7"); self.assertEqual(r.returncode, 0, r.stderr); d = json.loads(r.stdout)
        self.assertEqual(len(d["columns"]), 2); self.assertNotIn("me", d); self.assertNotIn("review", d)
    def test_cards_say_whose_they_are_when_asked_as_someone(self):
        r = jira("board", "7", "cards", "statusCategory != Done ORDER BY Rank ASC", "50", "--mine", ME, "--review", "customfield_20001,customfield_20002,not_a_field")
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(r.stdout.splitlines()[0], "total\t5")
        got = {x[0]: x for x in rows(r.stdout)}
        self.assertEqual([got[k][4] for k in ("SHOP-1", "SHOP-2", "SHOP-3", "SHOP-4", "SHOP-5")], ["", "assignee", "reviewer", "reviewer", ""], "assigned wins over reviewing; a list of reviewers counts")
        self.assertEqual(got["SHOP-2"][:4], ["SHOP-2", "Later", "Feature", "api"]); self.assertEqual(got["SHOP-5"][5], "A tab here"); self.assertTrue(all(len(x) == 6 for x in got.values()))
        fields = next(q for p, q in ASKED if p.endswith("/issue"))["fields"][0].split(",")
        self.assertIn("assignee", fields); self.assertIn("customfield_20001", fields); self.assertNotIn("not_a_field", fields)
    def test_cards_without_a_reader_are_printed_as_before(self):
        r = jira("board", "7", "cards", "statusCategory != Done", "50"); self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(all(len(x) == 5 for x in rows(r.stdout)), r.stdout); self.assertEqual(rows(r.stdout)[1][4], "The card SHOP-2")
        self.assertNotIn("assignee", next(q for p, q in ASKED if p.endswith("/issue"))["fields"][0])
if __name__ == "__main__": unittest.main(verbosity=1)
