#!/usr/bin/env python3
"""The wall board of a floor in the office (docs/jobs.md, "The office"; offices/team-office/wall-api.mjs).
The office server runs on a free port with a fake HOME, a fake Herdr and a made-up `team-jira` that answers from files
and notes every call: no network. The local board is the real `team-board`, on a board made here.

  - a jobs floor on a Jira project: GET /api/wall gives the board's columns in the board's order under its names, a
    column that holds several statuses as one per status, each card under its status, the finished column cut to the
    last ones with the count of all, and no column for the lead or for a worker; the card a worker is on carries the
    job's label
  - many polls ask Jira once (the columns, the open cards, the finished ones); the dev board and another project are
    one request away
  - Jira cannot be read: one plain line saying why and no columns, and it is not asked again on every poll
  - a jobs floor on a local board: that board's own columns, its cards under them
  - a jobs floor that tracks no board shows its jobs by state
  - a classic floor: no wall by status, its people keep their cards (the board by person is unchanged)
Nothing live is touched."""
import json, os, re, shutil, socket, sqlite3, subprocess, tempfile, time, unittest, urllib.request, urllib.error, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCHEMA = re.search(r"```sql\n(.*?)```", open(f"{ROOT}/docs/jobs.md", encoding="utf-8").read(), re.S).group(1)
HC = r'''#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]; H = os.environ["HOME"]; pid = int(open(H + "/pid").read())
ts = [{"name": n, "address": "t%d" % i, "state": "live", "pid": pid, "agent": "claude", "status_ms": 0, "status": {"state": "idle"}} for i, n in enumerate(json.load(open(H + "/terminals.json")))]
if a[:1] == ["ls"]: print(json.dumps({"terminals": ts}))
elif a[:1] == ["get"]: print(json.dumps(next((t for t in ts if a[1] in (t["name"], t["address"])), {"state": "gone"})))
else: print("")
'''
JIRA = r'''#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]; H = os.environ["HOME"]
open(H + "/jira.calls", "a").write(json.dumps(a) + "\n")
if os.path.exists(H + "/jira.down"): sys.exit("HTTP 503: Jira is down")
d = json.load(open(H + "/jira.json"))
if a[:1] != ["board"]: sys.exit(0)
if not a[1].isdigit(): print(json.dumps({"boards": d["boards"].get(a[1], [])}))
elif len(a) == 2: print(json.dumps(d["config"][a[1]]))
else:
    done = {s["name"] for c in d["config"][a[1]]["columns"] for s in c["statuses"] if s["category"] == "done"}
    rows = [c for c in d["cards"] if (c[1] not in done) == a[3].startswith("statusCategory != Done")]
    print("total\t%d" % len(rows))
    for k, st, typ, summary in rows[:int(a[4])]: print("\t".join([k, st, typ, "", summary]))
'''
st = lambda name, cat="new": {"name": name, "category": cat}
CONFIG = {"7": {"id": 7, "name": "Shop product board", "type": "kanban", "columns": [
            {"name": "Backlog", "statuses": []},
            {"name": "Later", "statuses": [st("Later")]}, {"name": "Next", "statuses": [st("Next")]},
            {"name": "In Progress", "statuses": [st("Stg", "indeterminate"), st("In Progress", "indeterminate"), st("Dev", "indeterminate")]},
            {"name": "Prod", "statuses": [st("Released", "done"), st("Rejected", "done")]}]},
          "8": {"id": 8, "name": "Shop dev board", "type": "kanban", "columns": [{"name": "To Do", "statuses": [st("Later"), st("Next")]}, {"name": "Done", "statuses": [st("Released", "done")]}]},
          "9": {"id": 9, "name": "Web board", "type": "kanban", "columns": [{"name": "Open", "statuses": [st("Later")]}]}}
CARDS = [["SHOP-1", "Later", "Feature", "Export to CSV"], ["SHOP-2", "Later", "Bug", "Login loops"], ["SHOP-3", "Dev", "Feature", "Dark mode"], ["SHOP-4", "Stg", "Feature", "New checkout"],
         ["SHOP-5", "Next", "Feature", "Search"], ["SHOP-6", "Odd", "Task", "A status the board maps nowhere"]] + [[f"SHOP-{120 - i}", "Released", "Feature", f"Shipped {i}"] for i in range(20)]
LEAD = {"name": "Ada Lovelace", "slug": "ada", "herdrName": "ada-dev", "role": "Lead", "color": "#7c9cff"}
PROJECTS = [{"id": "shop", "name": "Shop", "jiraProject": "SHOP", "productBoard": 7, "devBoard": 8}, {"id": "web", "name": "Web", "jiraProject": "WEB", "productBoard": None, "devBoard": None}]
JOBS = {"name": "Acme", "mode": "jobs", "lead": "ada-dev", "tabPrefix": "dev", "personas": [LEAD], "jobs": {"ceiling": 4}}
WORKER = {"name": "Dark mode work", "herdrName": "j1-dev", "worker": True, "job": 1, "role": "Worker", "color": "#22c55e", "runtime": "claude"}


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


class Floor(unittest.TestCase):
    team, temps, jobs, real_board = None, [], None, False

    @classmethod
    def setUpClass(cls):
        if cls.team is None: raise unittest.SkipTest("the base class")
        cls.T = tempfile.mkdtemp(prefix="wall-"); H = cls.H = f"{cls.T}/home"; D = cls.D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(D)
        tools = {"hc": HC, "team-jira": JIRA, "team-starter": "#!/bin/sh\n", "team-draft": "#!/bin/sh\n", "team-board": open(f"{ROOT}/bin/team-board").read() if cls.real_board else "#!/bin/sh\nexit 1\n"}
        for n, text in tools.items():
            with open(f"{H}/.local/bin/{n}", "w") as f: f.write(text)
            os.chmod(f"{H}/.local/bin/{n}", 0o755)
        cls.sleeper = subprocess.Popen(["sleep", "600"])
        with open(f"{H}/pid", "w") as f: f.write(str(cls.sleeper.pid))
        with open(f"{H}/terminals.json", "w") as f: json.dump([p["herdrName"] for p in cls.team["personas"]] + [t["herdrName"] for t in cls.temps], f)
        with open(f"{H}/jira.json", "w") as f: json.dump({"config": CONFIG, "cards": CARDS, "boards": {"WEB": [{"id": 9, "name": "Web board", "type": "kanban"}]}}, f)
        with open(f"{D}/team.json", "w") as f: json.dump(cls.team, f)
        if cls.temps:
            with open(f"{D}/temps.json", "w") as f: json.dump(cls.temps, f)
        if cls.jobs is not None:
            db = sqlite3.connect(f"{D}/jobs.db"); db.executescript(SCHEMA); now = datetime.datetime.now().replace(microsecond=0).isoformat()
            for id, label, state, card in cls.jobs:
                db.execute("INSERT INTO jobs (id, label, goal, state, card, created_at, ended_at) VALUES (?,?,?,?,?,?,?)", (id, label, f"The goal of {label}", state, card, now, now if state == "done" else None))
            db.commit(); db.close()
        cls.env = {**os.environ, "HOME": H, "PATH": f"{H}/.local/bin:" + os.environ["PATH"], "TEAM_DIR": D, "PORT": "0", "OFFICE_TOKEN": "t0k"}
        cls.prepare()
        cls.port = free_port(); cls.env["PORT"] = str(cls.port)
        app = f"{cls.T}/app"; shutil.copytree(f"{ROOT}/offices/team-office", app, ignore=shutil.ignore_patterns(".token*", "*.test.mjs", "node_modules"))
        cls.out = open(f"{cls.T}/log", "w")
        cls.srv = subprocess.Popen(["node", "--no-warnings", "server.mjs"], cwd=app, env=cls.env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try: urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/health", timeout=1); break
            except Exception: time.sleep(0.1)
        else: raise RuntimeError("the office server did not start: " + open(f"{cls.T}/log").read()[-600:])

    @classmethod
    def prepare(cls): pass

    @classmethod
    def tearDownClass(cls):
        for p in (cls.srv, cls.sleeper):
            p.kill(); p.wait()
        cls.out.close(); shutil.rmtree(cls.T, ignore_errors=True)

    def get(self, path):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers={"x-office-token": "t0k"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e: return e.code, {"raw": e.read().decode(errors="replace")}

    def wall(self, q=""):
        code, d = self.get("/api/wall" + q); self.assertEqual(code, 200, d); return d

    def calls(self):
        try: return [json.loads(l) for l in open(f"{self.H}/jira.calls")]
        except FileNotFoundError: return []


class JiraWall(Floor):
    team = {**JOBS, "jira": {"site": "https://jira.example", "email": "owner@example.com"}, "projects": PROJECTS}
    temps = [WORKER]
    jobs = [(1, "Dark mode work", "running", "SHOP-3"), (2, "Checkout sign-off", "approval", "SHOP-4"), (3, "Tidy the docs", "ready", "")]

    def test_1_the_boards_columns_in_its_order_with_each_card_under_its_status(self):
        d = self.wall()
        self.assertEqual((d["mode"], d["error"], d["stale"]), ("jobs", "", False))
        self.assertEqual([c["name"] for c in d["columns"]], ["Later", "Next", "Dev", "Stg", "Prod"])   # the board's order; no Backlog (nothing mapped to it)
        self.assertEqual([c["group"] for c in d["columns"]], ["", "", "In Progress", "In Progress", ""])   # one board column, a status each
        by = {c["name"]: c for c in d["columns"]}
        self.assertEqual([k["key"] for k in by["Later"]["cards"]], ["SHOP-1", "SHOP-2"])
        self.assertEqual([k["key"] for k in by["Next"]["cards"]], ["SHOP-5"])
        self.assertEqual([k["key"] for k in by["Dev"]["cards"]], ["SHOP-3"])
        self.assertEqual([k["key"] for k in by["Stg"]["cards"]], ["SHOP-4"])
        self.assertEqual(by["Later"]["cards"][0], {"key": "SHOP-1", "status": "Later", "type": "Feature", "title": "Export to CSV", "mine": "", "url": "https://jira.example/browse/SHOP-1"})
        self.assertNotIn("SHOP-6", [k["key"] for c in d["columns"] for k in c["cards"]])
        self.assertEqual((by["Prod"]["done"], by["Prod"]["total"], len(by["Prod"]["cards"]), by["Prod"]["cards"][0]["key"]), (True, 20, 12, "SHOP-120"))   # the last ones, and how many in all
        self.assertEqual(d["board"]["title"], "Shop product board"); self.assertEqual((d["board"]["project"], d["board"]["view"]), ("shop", "product"))

    def test_2_nobody_has_a_column_and_a_workers_card_carries_the_jobs_label(self):
        d = self.wall(); names = " ".join(c["name"] + " " + c["group"] for c in d["columns"]).lower()
        code, state = self.get("/api/state"); self.assertEqual(code, 200)
        people = [a["name"] for a in state["agents"]]
        self.assertIn("Dark mode work", people)   # the worker is in the room
        for who in people + ["ada", "j1-dev"]: self.assertNotIn(who.lower(), names)   # and has no column, nor has the lead
        cards = {k["key"]: k for c in d["columns"] for k in c["cards"]}
        self.assertEqual((cards["SHOP-3"]["job"], cards["SHOP-3"]["tone"]), ("Dark mode work", "working"))
        self.assertEqual((cards["SHOP-4"]["job"], cards["SHOP-4"]["tone"]), ("Checkout sign-off", "approval"))
        self.assertNotIn("job", cards["SHOP-1"])

    def test_3_many_polls_ask_jira_once(self):
        for _ in range(12): self.wall()
        mine = [c for c in self.calls() if c[:2] == ["board", "7"]]
        self.assertEqual(sorted(len(c) for c in mine), [2, 5, 5], mine)   # the columns once, the open cards once, the finished ones once

    def test_4_the_dev_board_and_another_project_are_one_request_away(self):
        d = self.wall("?project=shop&view=dev")
        self.assertEqual((d["board"]["view"], d["board"]["title"], [c["name"] for c in d["columns"]]), ("dev", "Shop dev board", ["Later", "Next", "Done"]))
        self.assertEqual([c["project"] for c in d["choices"]], ["shop", "web", "jobs"])
        w = self.wall("?project=web")   # no board ids in team.json: the boards Jira lists for the project
        self.assertEqual((w["board"]["views"], [c["name"] for c in w["columns"]]), ([{"id": "b9", "label": "Web board"}], ["Open"]))


class JiraDown(Floor):
    team = JiraWall.team; jobs = []

    @classmethod
    def prepare(cls): open(f"{cls.H}/jira.down", "w").close()

    def test_a_plain_line_says_why_and_jira_is_not_asked_on_every_poll(self):
        for _ in range(6): d = self.wall()
        self.assertEqual((d["columns"], d["stale"], d["at"]), ([], False, 0))
        self.assertIn("Jira could not be read: HTTP 503: Jira is down", d["error"])
        self.assertEqual(len(self.calls()), 1, self.calls())
        self.assertIn("jobs", [c["project"] for c in d["choices"]])   # the floor's jobs are still one press away


class LocalWall(Floor):
    team = {**JOBS, "localBoard": {"prefix": "LOC", "name": "Acme board"}, "projects": []}
    jobs = [(1, "Search work", "running", "LOC-2")]; real_board = True

    @classmethod
    def prepare(cls):
        tb = lambda *a: subprocess.run(["python3", f"{cls.H}/.local/bin/team-board", *a], env=cls.env, cwd=cls.D, capture_output=True, text=True, check=True)
        tb("create", "LOC", "Feature", "Export to CSV", "As a shopper I export my orders."); tb("create", "LOC", "Feature", "Search", "Find a product."); tb("create", "LOC", "Feature", "Old banner", "Remove it.")
        tb("create", "LOC", "Task", "Rotate the keys", "A dev task: not on the product board.")
        tb("move", "LOC-2", "In Progress"); tb("move", "LOC-3", "Released")

    def test_the_local_boards_own_columns_with_its_cards_under_them(self):
        d = self.wall(); by = {c["name"]: c for c in d["columns"]}
        self.assertEqual((d["error"], d["board"]["source"], d["board"]["view"]), ("", "local", "product"))
        self.assertEqual([c["name"] for c in d["columns"]], ["Later", "Next", "Discovery", "Ready for development", "In Progress", "Verification", "Validation", "Ready for release", "Released"])
        self.assertEqual([k["key"] for k in by["Later"]["cards"]], ["LOC-1"])
        self.assertEqual([(k["key"], k.get("job")) for k in by["In Progress"]["cards"]], [("LOC-2", "Search work")])
        self.assertEqual((by["Released"]["done"], by["Released"]["total"], [k["key"] for k in by["Released"]["cards"]]), (True, 1, ["LOC-3"]))
        self.assertEqual([k for c in d["columns"] for k in c["cards"] if k["key"] == "LOC-4"], [])
        dev = self.wall("?view=dev")
        self.assertEqual([(c["group"], c["name"]) for c in dev["columns"] if c["cards"]], [("To Do", "Discovery")]); self.assertEqual(self.calls(), [])   # no Jira at all


class JobsOnlyWall(Floor):
    team = {**JOBS, "projects": []}
    jobs = [(1, "Fix login bug", "running", ""), (2, "Tidy the docs", "ready", ""), (3, "Old cleanup", "done", "")]

    def test_a_floor_that_tracks_no_board_shows_its_jobs_by_state(self):
        d = self.wall()
        self.assertEqual((d["board"]["source"], [c["name"] for c in d["columns"]]), ("jobs", ["Ready", "Running", "Waiting", "Checking", "Your approval", "Done"]))
        self.assertEqual([[k["title"] for k in c["cards"]] for c in d["columns"]], [["Tidy the docs"], ["Fix login bug"], [], [], [], ["Old cleanup"]])


class ClassicWall(Floor):
    team = {"name": "Acme", "tabPrefix": "dev", "jira": JiraWall.team["jira"], "projects": PROJECTS,
            "personas": [LEAD, {"name": "Grace Hopper", "slug": "grace", "herdrName": "grace-dev", "role": "Developer", "color": "#f59e0b"}]}

    def test_a_classic_floor_keeps_its_board_by_person(self):
        self.assertEqual(self.wall(), {"mode": "", "columns": None})
        code, state = self.get("/api/state"); self.assertEqual(code, 200)
        self.assertEqual([(a["herdrName"], a["tickets"]) for a in state["agents"]], [("ada-dev", []), ("grace-dev", [])])   # each person's cards, as before
        self.assertEqual(state["team"]["mode"], ""); self.assertEqual([c for c in self.calls() if c[:1] == ["board"]], [])
        code, cards = self.get("/api/cards"); self.assertEqual((code, cards["open"]), (200, []))


if __name__ == "__main__":
    unittest.main(verbosity=1)
