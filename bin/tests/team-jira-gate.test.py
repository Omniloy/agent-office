#!/usr/bin/env python3
"""team-jira's evidence gate against a fake Jira on localhost, in a scratch HOME: a gated move is refused until
team-evidence check passes, --override moves anyway and leaves its trace, Rejected and a floor without the gate are
never checked, and team-evidence attaches through team-jira on a floor whose cards live in Jira.
Run: python3 bin/tests/team-jira-gate.test.py"""
import os, sys, json, tempfile, threading, subprocess, unittest, shutil, atexit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
H = tempfile.mkdtemp(prefix="jira-gate-"); atexit.register(shutil.rmtree, H, True)
TD = f"{H}/.omniloy-team"; os.makedirs(TD)
CALLS = []
def write(p, text):
    with open(p, "w") as f: f.write(text)
def read(p):
    with open(p) as f: return f.read()
TYPES = {"DEV-1": "Task", "DEV-2": "Story", "DEV-3": "Epic"}
class J(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, body):
        b = json.dumps(body).encode(); self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        key = self.path.split("/rest/api/3/issue/")[1].split("/")[0].split("?")[0]
        if self.path.endswith("/transitions"):
            return self.send({"transitions": [{"id": str(i), "name": n, "to": {"name": n}} for i, n in enumerate(("Done", "Validation", "Rejected"))]})
        self.send({"fields": {"issuetype": {"name": TYPES[key]}, "labels": []}})
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0); body = json.loads(self.rfile.read(n) or b"{}")
        CALLS.append((self.path, body)); self.send({"id": "1", "key": "DEV-1"})
srv = ThreadingHTTPServer(("127.0.0.1", 0), J); threading.Thread(target=srv.serve_forever, daemon=True).start()
FAKE = f"{H}/fakebin"; os.makedirs(FAKE)
# team-evidence stand-in: `check` exits $FAKE_EVIDENCE_EXIT with one problem; `attach`'s board calls are logged
write(f"{FAKE}/team-evidence", '#!/bin/sh\necho "$@" >> "$TEAM_DIR/evidence-calls.log"\n'
    '[ "${FAKE_EVIDENCE_EXIT:-0}" = 0 ] && exit 0\necho \'{"problems": [{"rule": "R2", "missing": "no verdict", "fix": "team-evidence verdict"}]}\'\nexit 2\n')
write(f"{FAKE}/team-jira", '#!/bin/sh\necho "jira $@" >> "$TEAM_DIR/board-calls.log"\n')
for f in ("team-evidence", "team-jira"): os.chmod(f"{FAKE}/{f}", 0o755)
def team(gate=True, local=False):
    t = {"name": "Dev", "jira": {"site": f"http://127.0.0.1:{srv.server_port}", "email": "a@b"}, "projects": [{"id": "x", "jiraProject": "DEV", "repos": []}],
         "verification": {"evidenceDir": "evidence", **({"evidenceGate": True} if gate else {})}, "personas": []}
    if local: t["localBoard"] = {"prefix": "DEV", "name": "Dev", "evidenceGate": True}
    write(f"{TD}/team.json", json.dumps(t))
def jira(*a, exit_code=0):
    env = {**os.environ, "HOME": H, "TEAM_EVIDENCE_BIN": f"{FAKE}/team-evidence", "FAKE_EVIDENCE_EXIT": str(exit_code), "TEAM_DIR": TD}
    return subprocess.run([sys.executable, f"{ROOT}/bin/team-jira", *a], capture_output=True, text=True, env=env)
def moved(): return [c for c in CALLS if c[0].endswith("/transitions")]
def checks():
    try: return read(f"{TD}/evidence-calls.log")
    except FileNotFoundError: return ""
class T(unittest.TestCase):
    def setUp(self):
        CALLS.clear(); team()
        for f in ("evidence-calls.log", "board-calls.log"):
            if os.path.exists(f"{TD}/{f}"): os.remove(f"{TD}/{f}")
    def test_refused_without_evidence(self):
        r = jira("move", "DEV-1", "Done", exit_code=2)
        self.assertEqual(r.returncode, 3, r.stderr); self.assertIn("no verdict", r.stderr); self.assertEqual(moved(), [])
        self.assertIn("check DEV-1", checks())
    def test_allowed_with_evidence(self):
        r = jira("move", "DEV-1", "Done", exit_code=0)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(len(moved()), 1)
    def test_other_work_types_are_gated_at_validation(self):
        self.assertEqual(jira("move", "DEV-2", "Validation", exit_code=2).returncode, 3)
    def test_epics_and_rejected_are_never_gated(self):
        self.assertEqual(jira("move", "DEV-3", "Done", exit_code=2).returncode, 0)
        self.assertEqual(jira("move", "DEV-1", "Rejected", exit_code=2).returncode, 0)
        self.assertEqual(checks(), "")
    def test_override_moves_and_leaves_a_trace(self):
        r = jira("move", "DEV-1", "Done", "--override", "hotfix agreed", exit_code=2)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(len(moved()), 1)
        self.assertTrue(any("GATE OVERRIDE: hotfix agreed" in json.dumps(b) for p, b in CALLS if p.endswith("/comment")))
        log = [json.loads(l) for l in read(f"{TD}/board/gate-overrides.jsonl").splitlines()]
        self.assertEqual((log[-1]["key"], log[-1]["reason"]), ("DEV-1", "hotfix agreed"))
    def test_empty_override_is_refused(self):
        r = jira("move", "DEV-1", "Done", "--override", " ", exit_code=2)
        self.assertNotEqual(r.returncode, 0); self.assertEqual(moved(), [])
    def test_no_gate_no_check(self):
        team(gate=False)
        self.assertEqual(jira("move", "DEV-1", "Done", exit_code=2).returncode, 0); self.assertEqual(checks(), "")
    def test_team_evidence_uses_team_jira_on_a_jira_floor(self):
        # a real team-evidence: its board calls go to team-jira when the floor has Jira and no local board
        env = {**os.environ, "HOME": H, "TEAM_DIR": TD, "PATH": f"{FAKE}:{os.environ['PATH']}"}
        ev = [sys.executable, f"{ROOT}/bin/team-evidence"]
        r = subprocess.run(ev + ["init", "DEV-1", "--repo", "o/r", "--author", "daniel"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = subprocess.run(ev + ["attach", "DEV-1"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("jira attach DEV-1", read(f"{TD}/board-calls.log"))
        team(local=True); os.remove(f"{TD}/board-calls.log")
        write(f"{FAKE}/team-board", '#!/bin/sh\necho "board $@" >> "$TEAM_DIR/board-calls.log"\n'); os.chmod(f"{FAKE}/team-board", 0o755)
        r = subprocess.run(ev + ["attach", "DEV-1"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("board attach DEV-1", read(f"{TD}/board-calls.log"))
    def test_a_flag_is_never_posted_as_the_text(self):
        f = f"{H}/text.md"; write(f, "From a file.")
        for a in (("comment", "DEV-1", "--file", f), ("comment", "DEV-1", "--body", "From a file."), ("create", "DEV", "Task", "A summary", "--description-file", f)):
            CALLS.clear(); r = jira(*a); self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("From a file.", json.dumps(CALLS)); self.assertNotIn("--", json.dumps(CALLS))
        CALLS.clear()
        for a in (("comment", "DEV-1", "--text"), ("create", "DEV", "Task", "A summary", "--desc")):
            r = jira(*a); self.assertNotEqual(r.returncode, 0); self.assertIn("refused", r.stderr)
        self.assertEqual(CALLS, [])
    def test_tools_find_the_team_folder_they_run_in(self):
        # no TEAM_DIR: team-evidence and team-lanes take the .omniloy-* folder they run in (Dev here), not misc's
        env = {k: v for k, v in os.environ.items() if k != "TEAM_DIR"}; env.update(HOME=H, PATH=f"{FAKE}:{os.environ['PATH']}")
        os.makedirs(f"{TD}/work", exist_ok=True)
        r = subprocess.run([sys.executable, f"{ROOT}/bin/team-evidence", "init", "DEV-9", "--repo", "o/r", "--author", "daniel"], capture_output=True, text=True, env=env, cwd=f"{TD}/work")
        self.assertEqual(r.returncode, 0, r.stderr); self.assertTrue(os.path.exists(f"{TD}/evidence/DEV-9/manifest.json"))
        self.assertFalse(os.path.exists(f"{H}/.omniloy-misc"))
        os.makedirs(f"{TD}/work/lanes", exist_ok=True)   # the floor's own list of lanes: the one that is read
        with open(f"{TD}/work/lanes/lanes.json", "w") as f: json.dump({"lanes": [{"slug": "DEV-9-dev", "path": f"{TD}/work/lanes/DEV-9-dev-1", "port": 41000, "repo": "o/r", "sha": "0" * 40}]}, f)
        r = subprocess.run([sys.executable, f"{ROOT}/bin/team-lanes", "list", "--json"], capture_output=True, text=True, env=env, cwd=TD)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual([l["slug"] for l in json.loads(r.stdout)["lanes"]], ["DEV-9-dev"])
        self.assertFalse(os.path.exists(f"{H}/.omniloy-misc"), "looking at the lanes creates no folder anywhere")
    def test_linked_cards_share_the_evidence(self):
        env = {**os.environ, "HOME": H, "TEAM_DIR": TD, "PATH": f"{FAKE}:{os.environ['PATH']}"}
        ev = [sys.executable, f"{ROOT}/bin/team-evidence"]
        subprocess.run(ev + ["init", "DEV-20", "--repo", "o/r", "--author", "daniel"], capture_output=True, text=True, env=env)
        r = subprocess.run(ev + ["link", "DEV-20", "DEV-21"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertTrue(os.path.islink(f"{TD}/evidence/DEV-21"))
        r = subprocess.run(ev + ["check", "DEV-21", "--json"], capture_output=True, text=True, env=env)
        self.assertEqual(json.loads(r.stdout)["key"], "DEV-21"); self.assertIn(r.returncode, (0, 2))
        self.assertEqual(json.loads(subprocess.run(ev + ["show", "DEV-21", "--json"], capture_output=True, text=True, env=env).stdout)["key"], "DEV-20")
        subprocess.run(ev + ["init", "DEV-22", "--repo", "o/r", "--author", "daniel"], capture_output=True, text=True, env=env)
        self.assertNotEqual(subprocess.run(ev + ["link", "DEV-20", "DEV-22"], capture_output=True, text=True, env=env).returncode, 0)
if __name__ == "__main__": unittest.main()
