#!/usr/bin/env python3
"""A floor in jobs mode in the office (docs/jobs.md): the board's API, the workers in the room, and the
people-or-computers setting. The office server runs on a free port with a fake HOME and a fake Herdr, against a made-up
floor whose board is built here with the schema docs/jobs.md gives. Every check runs against the team office and
against the business office (the Biz* classes): the two apps are the same office for a jobs floor, but for the
people-or-computers setting and the list of one person's commands, which only the team office has.

  - GET /api/jobs gives each part of the board: waiting for the owner, running (used and limit, from the job or the
    floor's defaults), ready, waiting on other jobs, finished today (verdict and PR), unseen problems, today's spend
    against the daily budget, the ceiling
  - answer / add / cancel / problem-seen write the right columns; bad input, a second answer, a label of four words and
    a request without the office's token are refused and change nothing
  - close shuts a question without an answer (its answer is the empty text), once, and the question leaves the board
  - a job that waits for another job of the board (a row of `needs`) says which; a board without that table reads as before
  - a request in For you is closed with `team-ask cancel` (which tells nobody), once; a terminal menu cannot be closed
  - a floor that is not in jobs mode has no board, and a jobs floor without jobs.db says it has none yet
  - a worker (temps.json, `worker`) is in the room's state under its job's label, with no "temp copy" wording, and its
    chat is called by the label; the lead is marked
  - `shape` is saved for the floor and for one person, read back, and applied to the room without a restart; only the
    owner changes it
  - /api/jobs?name= still answers as before (one person's commands)
  - a jobs floor with three standing agents (a lead and two more, as a business floor has) keeps the three with their
    names and roles, the lead first, and its workers come and go after them
Nothing live is touched."""
import json, os, re, shutil, socket, sqlite3, subprocess, tempfile, time, unittest, urllib.request, urllib.error, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEAM, BIZ = "team-office", "biz-office"
SCHEMA = re.search(r"```sql\n(.*?)```", open(f"{ROOT}/docs/jobs.md", encoding="utf-8").read(), re.S).group(1)   # the contract's own
owner_of = lambda app: (re.search(r"jobsRoute\(req, res, p, \{[^}]*owner: '(.*?)'", open(f"{ROOT}/offices/{app}/server.mjs", encoding="utf-8").read()) or [0, "(this app has no board)"])[1]   # a placeholder here
HC = r'''#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]; pid = int(open(os.environ["HOME"] + "/pid").read())
ts = [{"name": n, "address": "t%d" % i, "state": "live", "pid": pid, "agent": "claude", "status_ms": int(os.path.getmtime(os.environ["HOME"] + "/pid") * 1000), "status": {"state": "working" if n.startswith("j") else "idle"}} for i, n in enumerate(json.load(open(os.environ["HOME"] + "/terminals.json")))]
if a[:1] == ["ls"]: print(json.dumps({"terminals": ts}))
elif a[:1] == ["get"]: print(json.dumps(next((t for t in ts if a[1] in (t["name"], t["address"])), {"state": "gone"})))
else: print("")
'''
ASK = r'''#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]; f = os.environ["HOME"] + "/.omniloy-team/requests.json"
open(os.environ["HOME"] + "/ask.calls", "a").write(json.dumps(a) + "\n")
if a[:1] != ["cancel"]: sys.exit("the test's team-ask only cancels")
d = json.load(open(f)); x = next((x for x in d["items"] if str(x["id"]) == a[1]), None)
if not x or x["status"] != "open": sys.exit("nothing changed")
x["status"] = "cancelled"; json.dump(d, open(f, "w")); print("ok")
'''
NOW = datetime.datetime.now().replace(microsecond=0)
DAY = (NOW - NOW.replace(hour=0, minute=0, second=0)).total_seconds()
at = lambda n=0: (NOW - datetime.timedelta(seconds=int(DAY * n / 400))).isoformat()   # a time earlier today: at(0) is now, a larger n is earlier, never before midnight
TODAY, YESTERDAY = at()[:10], (NOW - datetime.timedelta(days=1)).isoformat()
PR = "https://github.com/acme/shop/pull/"


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


class Floor(unittest.TestCase):
    """One office server on a made-up floor. Subclasses say what the floor is, and which of the two apps serves it."""
    team, temps, terminals, board, app = None, [], [], False, TEAM

    @classmethod
    def setUpClass(cls):
        if cls.team is None: raise unittest.SkipTest("the base class")
        cls.T = tempfile.mkdtemp(prefix="jobs-"); H = cls.H = f"{cls.T}/home"; D = cls.D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(D)
        with open(f"{H}/.local/bin/hc", "w") as f: f.write(HC)
        os.chmod(f"{H}/.local/bin/hc", 0o755)
        with open(f"{H}/.local/bin/team-starter", "w") as f: f.write('#!/bin/sh\necho "$@" >> "$HOME/starter.calls"\n')   # the pass the office asks for after a write: only noted
        os.chmod(f"{H}/.local/bin/team-starter", 0o755)
        with open(f"{H}/.local/bin/team-ask", "w") as f: f.write(ASK)   # only `cancel <id>`: the request is closed in the store, and the call is noted
        os.chmod(f"{H}/.local/bin/team-ask", 0o755)
        with open(f"{H}/.local/bin/team-draft", "w") as f: f.write("#!/bin/sh\n")   # the office's once-a-minute `team-draft sync`: never the machine's own
        os.chmod(f"{H}/.local/bin/team-draft", 0o755)
        cls.OWNER = owner_of(cls.app)
        cls.sleeper = subprocess.Popen(["sleep", "600"])   # the "terminals"
        with open(f"{H}/pid", "w") as f: f.write(str(cls.sleeper.pid))
        with open(f"{H}/terminals.json", "w") as f: json.dump(cls.terminals, f)
        with open(f"{D}/team.json", "w") as f: json.dump(cls.team, f)
        if cls.temps:
            with open(f"{D}/temps.json", "w") as f: json.dump(cls.temps, f)
        if cls.board: cls.build_board()
        cls.port = free_port()
        app = f"{cls.T}/app"; shutil.copytree(f"{ROOT}/offices/{cls.app}", app, ignore=shutil.ignore_patterns(".token*", "*.test.mjs", "node_modules"))
        env = {**os.environ, "HOME": H, "PATH": f"{H}/.local/bin:" + os.environ["PATH"], "TEAM_DIR": D, "PORT": str(cls.port), "OFFICE_TOKEN": "t0k"}
        cls.out = open(f"{cls.T}/log", "w")
        cls.srv = subprocess.Popen(["node", "--no-warnings", "server.mjs"], cwd=app, env=env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try: urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/health", timeout=1); break
            except Exception: time.sleep(0.1)
        else: raise RuntimeError("the office server did not start: " + open(f"{cls.T}/log").read()[-600:])

    @classmethod
    def tearDownClass(cls):
        for p in (cls.srv, cls.sleeper):
            p.kill(); p.wait()
        cls.out.close(); shutil.rmtree(cls.T, ignore_errors=True)

    @classmethod
    def build_board(cls):
        db = sqlite3.connect(f"{cls.D}/jobs.db"); db.execute("PRAGMA journal_mode = WAL"); db.executescript(SCHEMA)
        def job(id, label, state, **k):
            k = {"goal": f"The goal of {label}", "created_at": at(300 - id), "created_by": "ada", **k}
            db.execute(f"INSERT INTO jobs (id, label, state, {', '.join(k)}) VALUES (?, ?, ?, {', '.join('?' * len(k))})", (id, label, state, *k.values()))
        job(1, "Fix login bug", "running", worker="j1-dev", started_at=at(30), spent_s=1800, spent_usd=3.5, attempts=1, repo="acme/shop")   # limits: the floor's
        job(2, "Tidy the docs", "ready")
        job(3, "Big flag sweep", "waiting")                                             # split in two: waits on its pieces
        job(4, "Sweep part one", "ready", parent=3)
        job(5, "Sweep part two", "done", parent=3, ended_at=at(20), result="Nothing left in part two.")
        job(6, "Export the report", "approval", pr=PR + "6", repo="acme/shop")         # checked and passed: the owner approves
        job(7, "Check export", "done", kind="check", parent=6, ended_at=at(15))
        job(8, "Old cleanup", "done", pr=PR + "8", ended_at=at(60), result="Removed the dead flags.")
        job(9, "Rename the flags", "waiting")                                           # asked the owner a question
        job(10, "Pay the provider", "waiting", risky=1)                                 # risky: its plan first
        job(11, "Long data load", "waiting")                                            # hit its limit
        job(12, "Add dark mode", "checking", pr=PR + "12")
        job(13, "Check dark mode", "running", kind="check", parent=12, worker="j13-dev", started_at=at(5), spent_s=300, spent_usd=0.4, time_limit_s=600)
        job(14, "Bad old idea", "failed", ended_at=YESTERDAY, result="Did not work.")   # not today's
        job(15, "Gone already", "cancelled", ended_at=at(90))
        job(16, "Maybe one day", "draft")
        q = lambda id, job, kind, text, options="", answer=None: db.execute("INSERT INTO questions (id, job, at, by, kind, text, options, answer, answered_at, answered_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
                                                                             (id, job, at(40 - id), "j-dev", kind, text, options, answer, at(1) if answer else None, "someone" if answer else None))
        q(1, 9, "question", "Rename them all at once, or one service at a time?", "All at once|One at a time")
        q(2, 6, "approval", "The export passed its check. Merge it?")
        q(3, 10, "plan", "Plan: pay the March invoice from the main account, then mark it paid.")
        q(4, 11, "limit", "Used its 2 hours. Give it the same again?", "Same again|Cancel")
        q(5, 8, "question", "Keep the old names too?", "Yes|No", answer="No")   # answered before
        q(6, 15, "question", "A question of a job that was cancelled.")
        fin = lambda job, verdict, summary, pr: db.execute("INSERT INTO finished (job, at, verdict, summary, pr) VALUES (?,?,?,?,?)", (job, at(16), verdict, summary, pr))
        fin(6, "pass", "The export has every column.", PR + "6"); fin(8, "fail", "Two flags were left.", ""); fin(8, "pass", "All dead flags are gone.", PR + "8")
        db.execute("INSERT INTO problems (id, job, at, by, text, seen_at) VALUES (1, 11, ?, 'starter', 'Long data load stopped at its time limit.', NULL)", (at(12),))
        db.execute("INSERT INTO problems (id, job, at, by, text, seen_at) VALUES (2, NULL, ?, 'starter', 'An old problem.', ?)", (at(200), at(100)))
        run = lambda job, worker, started, usd: db.execute("INSERT INTO runs (job, worker, started_at, spent_usd) VALUES (?,?,?,?)", (job, worker, started, usd))
        run(1, "j1-dev", at(30), 3.5); run(13, "j13-dev", at(5), 0.4); run(8, "j8-dev", at(120), 4.25); run(14, "j14-dev", YESTERDAY, 9)
        db.execute("INSERT INTO meta VALUES ('schema', '1')"); db.commit(); db.close()

    def call(self, path, body=None, token="t0k", ctype="application/json"):
        """(status, json) of one request; body = a POST."""
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode()),
                                     headers={**({"x-office-token": token} if token else {}), **({"content-type": ctype} if body is not None else {})})
        try:
            with urllib.request.urlopen(req, timeout=20) as r: return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try: return e.code, json.loads(raw or b"{}")
            except ValueError: return e.code, {"raw": raw.decode(errors="replace")}

    def passes(self, more_than=None, secs=5):
        """The starter passes the office has asked for (their arguments), waited for until there are more than `more_than`."""
        read = lambda: open(f"{self.H}/starter.calls").read().splitlines() if os.path.exists(f"{self.H}/starter.calls") else []
        end = time.time() + secs
        while more_than is not None and len(read()) <= more_than and time.time() < end: time.sleep(0.05)
        return read()

    def sql(self, q, *a):
        db = sqlite3.connect(f"{self.D}/jobs.db")
        try: return db.execute(q, a).fetchall()
        finally: db.close()

    def state(self, until=lambda s: True, secs=15):
        """The room's state, waited for until it says what is expected."""
        s = {}
        for _ in range(secs * 5):
            s = self.call("/api/state")[1]
            if s.get("agents") and until(s): return s
            time.sleep(0.2)
        self.fail(f"the room's state never got there: team {s.get('team')}, agents {[(a['herdrName'], a.get('shape')) for a in s.get('agents', [])]}")


JOBS_TEAM = {"name": "Dev Team", "mode": "jobs", "shape": "person", "lead": "ada", "runtimes": {}, "projects": [],
             "jobs": {"ceiling": 12, "dailyBudgetUsd": 150, "defaults": {"time_limit_s": 7200, "runtime": "claude", "model": "", "effort": ""},
                      "check": {"time_limit_s": 3600, "runtime": "claude", "model": "", "effort": ""}, "leadRestartAt": "05:00"},
             "personas": [{"name": "Ben Standing", "herdrName": "ben", "slug": "ben", "role": "Development", "color": "#2563eb"},   # a standing agent, listed before the lead
                          {"name": "Ada Lead", "herdrName": "ada", "slug": "ada", "role": "Lead", "color": "#e11d48"}]}
WORKERS = [{"herdrName": "j1-dev", "slug": "job-1", "name": "Fix login bug", "role": "worker", "temp": True, "worker": True, "job": 1, "kind": "work", "runtime": "claude", "state": "working", "hiredAt": at(30), "task": "Make the login form accept long emails"},
           {"herdrName": "j13-dev", "slug": "job-13", "name": "Check dark mode", "role": "worker", "temp": True, "worker": True, "job": 13, "kind": "check", "runtime": "claude", "state": "working", "hiredAt": at(5), "task": "Judge the dark mode change", "shape": "computer"}]


class JobsFloor(Floor):
    team, temps, terminals, board = JOBS_TEAM, WORKERS, ["ada", "ben", "j1-dev", "j13-dev"], True

    def board_now(self):
        code, d = self.call("/api/jobs"); self.assertEqual(code, 200, d); self.assertEqual(d["mode"], "jobs"); self.assertIsNotNone(d["board"], d)
        return d["board"]

    def test_01_board_has_every_part(self):
        b = self.board_now()
        # waiting for the owner: every open question of a job that has not ended, with its job's label, kind, text and options
        qs = {q["id"]: q for q in b["questions"]}
        self.assertEqual(sorted(qs), [1, 2, 3, 4])   # 5 is answered, 6 belongs to a cancelled job
        self.assertEqual((qs[1]["label"], qs[1]["kind"], qs[1]["options"]), ("Rename the flags", "question", ["All at once", "One at a time"]))
        self.assertIn("one service at a time", qs[1]["text"])
        self.assertEqual((qs[2]["label"], qs[2]["kind"], qs[2]["options"], qs[2]["pr"]), ("Export the report", "approval", [], PR + "6"))
        self.assertEqual((qs[3]["kind"], qs[4]["kind"], qs[4]["options"]), ("plan", "limit", ["Same again", "Cancel"]))
        # running: used and limit, the job's own columns or else the floor's (defaults for work, check for a check)
        run = {j["id"]: j for j in b["running"]}
        self.assertEqual(sorted(run), [1, 13])
        j = run[1]; self.assertEqual((j["label"], j["kind"], j["worker"], j["started_at"]), ("Fix login bug", "work", "j1-dev", at(30)))
        self.assertEqual((j["spent_s"], j["time_limit_s"], j["spent_usd"]), (1800, 7200, 3.5)); self.assertNotIn("spend_limit_usd", j, "what a job spends is shown, never capped")
        j = run[13]; self.assertEqual((j["label"], j["kind"], j["worker"], j["of"]), ("Check dark mode", "check", "j13-dev", "Add dark mode"))
        self.assertEqual((j["spent_s"], j["time_limit_s"], j["spent_usd"]), (300, 600, 0.4))
        self.assertEqual([(j["id"], j["label"]) for j in b["ready"]], [(2, "Tidy the docs"), (4, "Sweep part one")])
        self.assertEqual([j["label"] for j in b["drafts"]], ["Maybe one day"])
        # waiting: why each one waits
        w = {j["id"]: j for j in b["waiting"]}
        self.assertEqual(sorted(w), [3, 6, 9, 10, 11, 12])
        self.assertEqual((w[3]["why"], w[3]["on"]), ("jobs", ["Sweep part one"]))   # part two has ended
        self.assertEqual((w[12]["why"], w[12]["state"]), ("check", "checking"))
        self.assertEqual({w[i]["why"] for i in (6, 9, 10, 11)}, {"you"})
        # finished today: work jobs that ended today, newest first, with the last verdict and the PR; checks are not listed
        f = b["finished"]
        self.assertEqual([j["id"] for j in f], [5, 8, 15])
        self.assertEqual((f[1]["label"], f[1]["state"], f[1]["verdict"], f[1]["pr"], f[1]["summary"]), ("Old cleanup", "done", "pass", PR + "8", "All dead flags are gone."))
        self.assertEqual((f[0]["verdict"], f[0]["summary"], f[2]["state"]), ("", "Nothing left in part two.", "cancelled"))
        self.assertEqual([(p["id"], p["label"], p["text"]) for p in b["problems"]], [(1, "Long data load", "Long data load stopped at its time limit.")])
        self.assertEqual(b["spend"], {"today_usd": 8.15, "dailyBudgetUsd": 150}); self.assertEqual(b["ceiling"], 12)

    def test_02_answer_once(self):
        for bad, code in (({}, 400), ({"question": 1}, 400), ({"question": 1, "answer": "  "}, 400), ({"question": "x", "answer": "Yes"}, 400), ({"question": 1, "answer": 7}, 400), ({"question": 999, "answer": "Yes"}, 404)):
            c, d = self.call("/api/jobs/answer", bad); self.assertEqual(c, code, (bad, d)); self.assertTrue(d["error"])
        self.assertEqual(self.call("/api/jobs/answer", b"question=1&answer=x", ctype="application/x-www-form-urlencoded")[0], 415)
        self.assertEqual(self.call("/api/jobs/answer", b"{not json")[0], 400)
        self.assertEqual(self.sql("SELECT answer, answered_at, answered_by FROM questions WHERE id = 1"), [(None, None, None)])
        time.sleep(0.4); self.assertEqual(self.passes(), [])   # a refused write asks nothing of the starter
        c, d = self.call("/api/jobs/answer", {"question": 1, "answer": " One at a time "}); self.assertEqual((c, d["ok"]), (200, True), d)
        self.assertEqual(self.passes(more_than=0)[0], f"once --floor {self.D}")   # an answer takes effect at once: a pass of the starter over this floor, not the wait for its next one
        (answer, when, by), = self.sql("SELECT answer, answered_at, answered_by FROM questions WHERE id = 1")
        self.assertEqual((answer, by), ("One at a time", self.OWNER)); self.assertRegex(when, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$"); self.assertEqual(when[:10], TODAY)
        c, d = self.call("/api/jobs/answer", {"question": 1, "answer": "All at once"}); self.assertEqual(c, 409, d); self.assertIn("already answered", d["error"])   # only once
        c, d = self.call("/api/jobs/answer", {"question": 5, "answer": "Yes"}); self.assertEqual(c, 409, d)                                                          # answered by someone else before
        self.assertEqual(self.sql("SELECT answer FROM questions WHERE id IN (1, 5) ORDER BY id"), [("One at a time",), ("No",)])
        c, d = self.call("/api/jobs/answer", {"question": 2, "answer": "approve"}); self.assertEqual(c, 200, d)   # the Approve button
        self.assertEqual(self.sql("SELECT answer, answered_by FROM questions WHERE id = 2"), [("approve", self.OWNER)])
        self.assertEqual(self.sql("SELECT state FROM jobs WHERE id IN (6, 9)"), [("approval",), ("waiting",)])     # the states are the starter's to move
        self.assertEqual({j["id"]: j["why"] for j in self.board_now()["waiting"] if j["id"] in (6, 9)}, {6: "closing", 9: "soon"})   # until it has, the approved one says so
        self.assertEqual(sorted(q["id"] for q in self.board_now()["questions"]), [3, 4])

    def test_03_add_a_job(self):
        n = self.sql("SELECT COUNT(*) FROM jobs")[0][0]
        for bad in ({}, {"label": "Ship it", "goal": ""}, {"label": "", "goal": "x"}, {"label": "One two three four", "goal": "Too many words"}, {"label": "Ship it", "goal": "x", "repo": "not a repo"},
                    {"label": "Ship it", "goal": "x", "risky": "yes"}, {"label": "Ship <it>", "goal": "x"}, {"label": ["Ship"], "goal": "x"}):
            c, d = self.call("/api/jobs/add", bad); self.assertEqual(c, 400, (bad, d)); self.assertTrue(d["error"])
        self.assertIn("three words", self.call("/api/jobs/add", {"label": "One two three four", "goal": "x"})[1]["error"])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM jobs")[0][0], n)
        c, d = self.call("/api/jobs/add", {"label": "  Ship  the banner ", "goal": "Put the spring banner on the home page", "why": "The sale starts on Monday", "done_when": "The banner shows on the home page", "repo": "acme/shop", "risky": True})
        self.assertEqual((c, d["ok"], d["label"]), (200, True, "Ship the banner"), d)
        row, = self.sql("SELECT label, goal, why, done_when, repo, risky, state, kind, created_by, created_at, parent, worker FROM jobs WHERE id = ?", d["job"])
        self.assertEqual(row[:9], ("Ship the banner", "Put the spring banner on the home page", "The sale starts on Monday", "The banner shows on the home page", "acme/shop", 1, "ready", "work", self.OWNER))
        self.assertRegex(row[9], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$"); self.assertEqual(row[10:], (None, ""))
        c, d2 = self.call("/api/jobs/add", {"label": "Research", "goal": "Find out which pages are slow"}); self.assertEqual(c, 200, d2)   # only what is needed
        self.assertEqual(self.sql("SELECT why, done_when, repo, risky, state FROM jobs WHERE id = ?", d2["job"]), [("", "", "", 0, "ready")])
        self.assertEqual([j["id"] for j in self.board_now()["ready"]][-2:], [d["job"], d2["job"]])

    def test_04_cancel(self):
        for bad, code in (({}, 400), ({"job": "two"}, 400), ({"job": 999}, 404), ({"job": 8}, 409), ({"job": 15}, 409)):   # 8 is done, 15 cancelled before
            c, d = self.call("/api/jobs/cancel", bad); self.assertEqual(c, code, (bad, d)); self.assertTrue(d["error"])
        self.assertEqual(self.sql("SELECT state FROM jobs WHERE id IN (8, 15) ORDER BY id"), [("done",), ("cancelled",)])
        c, d = self.call("/api/jobs/cancel", {"job": 2}); self.assertEqual((c, d["ok"]), (200, True), d)
        self.assertEqual(self.sql("SELECT state FROM jobs WHERE id = 2"), [("cancelled",)])
        self.assertEqual(self.call("/api/jobs/cancel", {"job": 2})[0], 409)
        self.assertEqual(self.call("/api/jobs/cancel", {"job": 11})[0], 200)   # a waiting one: its question goes with it
        b = self.board_now()
        self.assertNotIn(2, [j["id"] for j in b["ready"]]); self.assertNotIn(4, [q["id"] for q in b["questions"]])

    def test_05_problem_seen(self):
        for bad, code in (({}, 400), ({"problem": 0}, 400), ({"problem": 999}, 404)):
            c, d = self.call("/api/jobs/problem-seen", bad); self.assertEqual(c, code, (bad, d))
        was = self.sql("SELECT seen_at FROM problems WHERE id = 2")
        c, d = self.call("/api/jobs/problem-seen", {"problem": 1}); self.assertEqual((c, d["ok"]), (200, True), d)
        seen = self.sql("SELECT seen_at FROM problems WHERE id = 1")[0][0]; self.assertRegex(seen, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")
        self.assertEqual(self.call("/api/jobs/problem-seen", {"problem": 1})[0], 200)   # twice is harmless, and keeps the first time
        n = len(self.passes()); time.sleep(0.4); self.assertEqual(len(self.passes()), n)   # nothing for the starter to do about a problem that was seen
        self.assertEqual(self.sql("SELECT seen_at FROM problems WHERE id = 1")[0][0], seen); self.assertEqual(self.sql("SELECT seen_at FROM problems WHERE id = 2"), was)
        self.assertEqual(self.board_now()["problems"], [])

    def test_06_only_the_owner(self):
        before = self.sql("SELECT (SELECT COUNT(*) FROM jobs), (SELECT group_concat(state) FROM jobs), (SELECT group_concat(coalesce(answer, '-')) FROM questions), (SELECT group_concat(coalesce(seen_at, '-')) FROM problems)")
        writes = (("/api/jobs/answer", {"question": 3, "answer": "Go"}), ("/api/jobs/close", {"question": 3}), ("/api/jobs/add", {"label": "Sneak in", "goal": "x"}), ("/api/jobs/cancel", {"job": 1}), ("/api/jobs/problem-seen", {"problem": 1}))
        for path, body in writes:
            for token in ("", "wrong"):
                c, d = self.call(path, body, token=token); self.assertEqual((c, d.get("error")), (401, "bad token"), (path, d))
        self.assertEqual(self.call("/api/jobs", token="")[0], 401)
        for path in ("/api/jobs/answer", "/api/jobs/close", "/api/jobs/add", "/api/jobs/cancel", "/api/jobs/problem-seen"): self.assertEqual(self.call(path)[0], 405)   # a GET writes nothing
        self.assertEqual(self.call("/api/jobs/drop", {})[0], 404)
        self.assertEqual(self.sql("SELECT (SELECT COUNT(*) FROM jobs), (SELECT group_concat(state) FROM jobs), (SELECT group_concat(coalesce(answer, '-')) FROM questions), (SELECT group_concat(coalesce(seen_at, '-')) FROM problems)"), before)

    def test_06b_close_a_question_without_an_answer(self):
        for bad, code in (({}, 400), ({"question": "x"}, 400), ({"question": 999}, 404), ({"question": 5}, 409)):   # 5 was answered before
            c, d = self.call("/api/jobs/close", bad); self.assertEqual(c, code, (bad, d)); self.assertTrue(d["error"])
        self.assertEqual(self.sql("SELECT answer FROM questions WHERE id IN (3, 5) ORDER BY id"), [(None,), ("No",)])
        self.assertIn(3, [q["id"] for q in self.board_now()["questions"]])
        n = len(self.passes())
        c, d = self.call("/api/jobs/close", {"question": 3}); self.assertEqual((c, d), (200, {"ok": True, "question": 3, "closed": True}))
        self.assertEqual(self.passes(more_than=n)[-1], f"once --floor {self.D}")   # the starter parks the job at once
        (answer, when, by), = self.sql("SELECT answer, answered_at, answered_by FROM questions WHERE id = 3")
        self.assertEqual((answer, by), ("", self.OWNER), "closed is the empty answer, which no answer can be"); self.assertEqual(when[:10], TODAY)
        c, d = self.call("/api/jobs/close", {"question": 3}); self.assertEqual(c, 409, d); self.assertIn("already closed", d["error"])   # only once
        c, d = self.call("/api/jobs/answer", {"question": 3, "answer": "Go"}); self.assertEqual(c, 409, d); self.assertIn("already closed", d["error"])   # and it takes no answer after
        self.assertEqual(self.sql("SELECT answer FROM questions WHERE id = 3"), [("",)])
        b = self.board_now(); self.assertNotIn(3, [q["id"] for q in b["questions"]])
        self.assertEqual(self.sql("SELECT state FROM jobs WHERE id = 10"), [("waiting",)])   # the state is the starter's to move
        self.assertEqual({j["id"]: j["why"] for j in b["waiting"] if j["id"] == 10}, {10: "soon"})

    def test_06c_a_job_that_waits_for_another_job(self):
        self.assertEqual(self.sql("SELECT COUNT(*) FROM sqlite_master WHERE name = 'needs'")[0][0] and self.sql("SELECT COUNT(*) FROM needs")[0][0], 0)   # no table, or an empty one: the board reads as before
        w = {j["id"]: j for j in self.board_now()["waiting"]}; self.assertEqual((w[3]["why"], w[3]["on"], w[12]["why"]), ("jobs", ["Sweep part one"], "check"))
        db = sqlite3.connect(f"{self.D}/jobs.db")
        db.execute("CREATE TABLE IF NOT EXISTS needs (job INTEGER NOT NULL, needs INTEGER NOT NULL, at TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT '', met_at TEXT, PRIMARY KEY (job, needs))")
        db.execute("INSERT INTO jobs (id, label, state, goal, created_at) VALUES (40, 'Write the guide', 'waiting', 'x', ?)", (at(3),))
        rows = [(40, 1, None), (40, 8, None), (40, 12, at(2)), (40, 40, None), (40, 999, None),   # 1 runs; 8 has ended; 12 was met before; itself and a job that is not there do not count
                (3, 1, None), (12, 1, None)]                                                       # a split job that also waits for another; a job being checked that waits for one
        db.executemany("INSERT INTO needs (job, needs, at, by, met_at) VALUES (?, ?, ?, 'ada', ?)", [(j, n, at(3), met) for j, n, met in rows]); db.commit(); db.close()
        try:
            w = {j["id"]: j for j in self.board_now()["waiting"]}
            self.assertEqual((w[40]["why"], w[40]["on"]), ("jobs", ["Fix login bug"]))
            self.assertEqual((w[3]["why"], w[3]["on"]), ("jobs", ["Sweep part one", "Fix login bug"]))
            self.assertEqual((w[12]["why"], w[12]["on"]), ("jobs", ["Fix login bug"]))
            db = sqlite3.connect(f"{self.D}/jobs.db"); db.execute("UPDATE needs SET met_at = ? WHERE job = 40", (at(),)); db.commit(); db.close()
            self.assertEqual({j["id"]: (j["why"], j["on"]) for j in self.board_now()["waiting"] if j["id"] == 40}, {40: ("soon", [])})
        finally:
            db = sqlite3.connect(f"{self.D}/jobs.db"); db.execute("DELETE FROM needs"); db.execute("DELETE FROM jobs WHERE id = 40"); db.commit(); db.close()

    def test_06d_close_a_request_without_a_message(self):
        store = f"{self.H}/.omniloy-team/requests.json"; item = lambda i, status="open", **k: {"id": i, "kind": "request", "from": "ada", "title": f"Question {i}", "body": "", "ticket": "", "options": [], "status": status, "created": at(2), "answer": "", "answeredAt": "", **k}
        with open(store, "w") as f: json.dump({"next": 10, "items": [item(7), item(8, "answered", answer="Yes", answeredAt=at(1)), item(9, kind="note")]}, f)
        calls = lambda: [json.loads(l) for l in open(f"{self.H}/ask.calls")] if os.path.exists(f"{self.H}/ask.calls") else []
        try:
            self.assertEqual(sorted(x["id"] for x in self.call("/api/requests")[1]["items"] if not str(x["id"]).startswith("menu:")), [7, 9])
            for bad, code in (({}, 400), ({"id": "menu:ada"}, 400), ({"id": 999}, 404), ({"id": 8}, 409)):   # a terminal menu is not closed from here; 8 was answered
                c, d = self.call("/api/requests/cancel", bad); self.assertEqual(c, code, (bad, d)); self.assertTrue(d["error"])
            self.assertEqual(self.call("/api/requests/cancel", {"id": 7}, token="")[0], 401)
            self.assertEqual(calls(), [], "a refused close asks nothing of team-ask")
            c, d = self.call("/api/requests/cancel", {"id": 7}); self.assertEqual((c, d.get("ok")), (200, True), d)
            self.assertEqual(calls(), [["cancel", "7"]], "closed with `team-ask cancel`, which tells nobody: never `answer`")
            self.assertEqual({x["id"]: x["status"] for x in json.load(open(store))["items"]}, {7: "cancelled", 8: "answered", 9: "open"})
            self.assertEqual(self.call("/api/requests/cancel", {"id": 7})[0], 409)   # only once
            self.assertEqual(calls(), [["cancel", "7"]])
            self.assertEqual(sorted(x["id"] for x in self.call("/api/requests")[1]["items"] if not str(x["id"]).startswith("menu:")), [9])
        finally:
            os.remove(store)
            if os.path.exists(f"{self.H}/ask.calls"): os.remove(f"{self.H}/ask.calls")

    def test_07_no_board_yet(self):
        os.rename(f"{self.D}/jobs.db", f"{self.D}/jobs.db.away")
        try:
            c, d = self.call("/api/jobs"); self.assertEqual((c, d["mode"], d["board"]), (200, "jobs", None), d); self.assertIn("no board yet", d["why"])
            c, d = self.call("/api/jobs/add", {"label": "Ship it", "goal": "x"}); self.assertEqual(c, 409, d)
            self.assertFalse(os.path.exists(f"{self.D}/jobs.db"))   # never created by the office
            with open(f"{self.D}/jobs.db", "w") as f: f.write("")   # an empty file, and one that is not a board
            self.assertIsNone(self.call("/api/jobs")[1]["board"])
            db = sqlite3.connect(f"{self.D}/jobs.db"); db.execute("CREATE TABLE other (x)"); db.commit(); db.close()
            c, d = self.call("/api/jobs"); self.assertIsNone(d["board"]); self.assertIn("not a board", d["why"])
            self.assertEqual(self.call("/api/jobs/add", {"label": "Ship it", "goal": "x"})[0], 409)
            self.assertEqual(sqlite3.connect(f"{self.D}/jobs.db").execute("SELECT name FROM sqlite_master").fetchall(), [("other",)])   # and its schema never either
        finally:
            for f in ("jobs.db", "jobs.db-wal", "jobs.db-shm"):
                if os.path.exists(f"{self.D}/{f}"): os.remove(f"{self.D}/{f}")
            os.rename(f"{self.D}/jobs.db.away", f"{self.D}/jobs.db")
        self.assertIsNotNone(self.call("/api/jobs")[1]["board"])

    def test_08_workers_in_the_room(self):
        s = self.state(lambda s: len(s["agents"]) == 4)
        self.assertEqual((s["team"]["mode"], s["team"]["lead"]), ("jobs", "ada"))
        a = {x["herdrName"]: x for x in s["agents"]}
        w, k = a["j1-dev"], a["j13-dev"]
        self.assertEqual((w["name"], w["role"], w["worker"], w["job"], w["kind"], w["of"], w.get("tickets", [])), ("Fix login bug", "worker", True, 1, "work", "", []))
        self.assertEqual((k["name"], k["role"], k["kind"]), ("Check dark mode", "check", "check"))
        for x in (w, k):
            self.assertNotRegex(json.dumps(x), r"(?i)temp copy|undefined|\(temp\)"); self.assertTrue(x["online"]); self.assertRegex(x["color"], r"^#[0-9a-f]{6}$")
        self.assertIn("Make the login form accept long emails", w["description"])
        self.assertEqual([x["herdrName"] for x in s["agents"] if x.get("lead")], ["ada"])
        self.assertEqual([x["herdrName"] for x in s["agents"]], ["ada", "ben", "j1-dev", "j13-dev"])   # the lead has the first desk, whatever team.json's order
        self.assertEqual((a["ada"]["name"], a["ada"].get("worker"), a["ben"].get("lead")), ("Ada Lead", None, False))
        # the chat with a worker: called by its label, whole; its Setup has no look to copy from anybody
        c, d = self.call("/api/chat?name=j1-dev"); self.assertEqual((c, d["person"]["name"], d["person"]["role"]), (200, "Fix login bug", "worker"), d)
        self.assertEqual(self.call("/api/chat?name=ada")[1]["person"]["name"], "Ada")
        c, d = self.call("/api/chat/look?name=j1-dev"); self.assertEqual((c, d), (200, {"worker": True, "name": "Fix login bug", "kind": "work"}))
        c, d = self.call("/api/chat/look", {"name": "j1-dev", "set": {"color": "#112233"}}); self.assertEqual(c, 400, d); self.assertNotRegex(d["error"], r"(?i)temp|copy")
        # /api/jobs?name= is still one person's commands (the chat's Now strip), not the board; the business office has no such list
        c, d = self.call("/api/jobs?name=nobody"); self.assertEqual((c, d), (404, {"error": "nobody by that name on this floor" if self.app == TEAM else "not found"}))
        c, d = self.call("/api/jobs?name=ada"); self.assertNotIn("board", d)

    def test_09_shape(self):
        if self.app == BIZ: self.skipTest("the business room draws people only: it has no shape setting")
        team = lambda: json.load(open(f"{self.D}/team.json")); ada = lambda: team()["personas"][1]
        shapes = lambda s: {x["herdrName"]: x["shape"] for x in s["agents"]}
        c, d = self.call("/api/shape"); self.assertEqual((c, d["shape"]), (200, "person"), d)
        self.assertEqual(d["people"], [{"herdrName": "ben", "name": "Ben Standing", "shape": ""}, {"herdrName": "ada", "name": "Ada Lead", "shape": ""}])
        # a worker's entry may carry its own shape; everybody else follows the floor
        self.assertEqual(shapes(self.state(lambda s: len(s["agents"]) == 4)), {"ada": "person", "ben": "person", "j1-dev": "person", "j13-dev": "computer"})
        raw = open(f"{self.D}/team.json").read()
        for bad, code in (({}, 400), ({"shape": "robot"}, 400), ({"shape": ""}, 400), ({"shape": 3}, 400), ({"name": "ada", "shape": "robot"}, 400), ({"name": "", "shape": "computer"}, 400),
                          ({"name": "nobody", "shape": "computer"}, 404), ({"name": "j1-dev", "shape": "computer"}, 404)):
            c, d = self.call("/api/shape", bad); self.assertEqual(c, code, (bad, d)); self.assertTrue(d["error"])
        for token in ("", "wrong"):   # not the owner
            c, d = self.call("/api/shape", {"shape": "computer"}, token=token); self.assertEqual(c, 401, d)
            c, d = self.call("/api/shape", {"name": "ada", "shape": "computer"}, token=token); self.assertEqual(c, 401, d)
        self.assertEqual(self.call("/api/shape", b"shape=computer", ctype="text/plain")[0], 415)
        self.assertEqual(open(f"{self.D}/team.json").read(), raw)
        # the floor's, saved and applied without a restart
        c, d = self.call("/api/shape", {"shape": "computer"}); self.assertEqual((c, d["ok"], d["shape"]), (200, True, "computer"), d)
        self.assertEqual(team()["shape"], "computer"); self.assertNotIn("shape", ada())
        s = self.state(lambda s: s["team"]["shape"] == "computer"); self.assertEqual(set(shapes(s).values()), {"computer"})
        # one person's own, which wins over the floor's; '' takes it away
        c, d = self.call("/api/shape", {"name": "ada", "shape": "person"}); self.assertEqual((c, d["people"][1]["shape"]), (200, "person"), d)
        self.assertEqual((ada()["shape"], team()["shape"]), ("person", "computer"))
        self.assertEqual(shapes(self.state(lambda s: shapes(s)["ada"] == "person")), {"ada": "person", "ben": "computer", "j1-dev": "computer", "j13-dev": "computer"})
        self.assertEqual(self.call("/api/shape")[1], {"shape": "computer", "people": [{"herdrName": "ben", "name": "Ben Standing", "shape": ""}, {"herdrName": "ada", "name": "Ada Lead", "shape": "person"}]})
        c, d = self.call("/api/shape", {"name": "ada", "shape": ""}); self.assertEqual(c, 200, d); self.assertNotIn("shape", ada())
        self.state(lambda s: shapes(s)["ada"] == "computer")
        c, d = self.call("/api/shape", {"shape": "person"}); self.assertEqual(c, 200, d)
        self.assertEqual(shapes(self.state(lambda s: s["team"]["shape"] == "person")), {"ada": "person", "ben": "person", "j1-dev": "person", "j13-dev": "computer"})
        t = team(); self.assertEqual((t["mode"], t["lead"], t["jobs"], [p["name"] for p in t["personas"]]), ("jobs", "ada", JOBS_TEAM["jobs"], ["Ben Standing", "Ada Lead"]))   # nothing else moved
        self.assertTrue(os.listdir(f"{self.D}/history"))   # the old file is kept, as for a look

    def test_10_the_page_has_the_tab(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/?token=t0k", timeout=10) as r: html = r.read().decode()
        self.assertIn('src="/js/board.js"', html)
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/js/board.js", timeout=10) as r: js = r.read().decode()
        self.assertIn("/api/jobs", js); self.assertIn("/api/jobs/close", js)   # a question can be closed without an answer
        for f in ("main.js", "inbox.js"):
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/js/{f}", timeout=10) as r: page = r.read().decode()
            if "data-send" in page and "Write an answer" in page: self.assertIn("data-close-req", page, f"{f}: a request card has Close")
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/js/main.js", timeout=10) as r: self.assertIn("/api/requests/cancel", r.read().decode())
        self.assertRegex(js, r"mode === 'jobs'")   # the tab is shown on what the state says the floor is


class PlainFloor(Floor):
    """A floor as before: four roles, no `mode`. It has no board, even with a jobs.db lying in its folder."""
    team = {"name": "Dev Team", "lead": "lea", "runtimes": {}, "projects": [], "personas": [
        {"name": "Lea Lead", "herdrName": "lea", "slug": "lea", "role": "Product", "color": "#e11d48"},
        {"name": "Dan Dev", "herdrName": "dan", "slug": "dan", "role": "Development", "color": "#2563eb"}]}
    temps = [{"herdrName": "dan2", "slug": "dan-2", "agentSlug": "dan", "name": "Dan 2 (temp)", "role": "Development (temp)", "temp": True, "of": "dan", "hiredBy": "lea", "ticket": "DEV-7", "task": "Fix the build", "state": "working"}]
    terminals, board = ["lea", "dan", "dan2"], True

    def test_no_board_and_no_tab(self):
        c, d = self.call("/api/jobs"); self.assertEqual((c, d), (200, {"mode": "", "board": None}))
        n = self.sql("SELECT COUNT(*) FROM jobs")
        for path, body in (("/api/jobs/add", {"label": "Ship it", "goal": "x"}), ("/api/jobs/answer", {"question": 1, "answer": "Yes"}), ("/api/jobs/cancel", {"job": 2}), ("/api/jobs/problem-seen", {"problem": 1})):
            c, d = self.call(path, body); self.assertEqual(c, 409, d); self.assertIn("not in jobs mode", d["error"])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM jobs"), n); self.assertEqual(self.sql("SELECT answer FROM questions WHERE id = 1"), [(None,)])
        s = self.state(lambda s: len(s["agents"]) == 3)
        self.assertEqual(s["team"]["mode"], ""); self.assertFalse(any(x.get("worker") for x in s["agents"]))   # what the page shows the Board tab on
        if self.app == TEAM: self.assertEqual((s["team"]["shape"], {x.get("shape") for x in s["agents"]}), ("person", {"person"}))

    def test_a_temp_is_still_a_temp(self):
        t = next(x for x in self.state(lambda s: len(s["agents"]) == 3)["agents"] if x["herdrName"] == "dan2")
        self.assertEqual((t["name"], t["temp"], t["of"], t["color"]), ("Dan 2 (temp)", True, "dan", "#2563eb")); self.assertIn("Temp copy of dan", t["description"])
        self.assertEqual(self.call("/api/chat?name=dan2")[1]["person"]["name"], "Dan 2")
        self.assertEqual(self.call("/api/chat/look?name=dan2")[1], {"temp": True, "name": "Dan 2 (temp)", "of": "dan", "ofName": "Dan"})


class ThreeStanding(Floor):
    """A jobs floor as a business floor is: three standing agents with three roles (a lead and two more, listed on purpose),
    a board, and workers that come and go."""
    team = {**JOBS_TEAM, "name": "Business Team", "lead": "lea", "personas": [
        {"name": "Cal Clients", "herdrName": "cal", "slug": "cal", "role": "Clients", "color": "#2563eb"},   # listed before the lead
        {"name": "Lea Lead", "herdrName": "lea", "slug": "lea", "role": "Coordinator", "color": "#e11d48"},
        {"name": "Pat Partner", "herdrName": "pat", "slug": "pat", "role": "Partner", "color": "#16a34a"}]}
    temps, terminals, board, app = WORKERS[:1], ["cal", "lea", "pat", "j1-dev"], True, BIZ

    def test_three_stay_and_workers_come_and_go(self):
        s = self.state(lambda s: len(s["agents"]) == 4)
        self.assertEqual((s["team"]["mode"], s["team"]["lead"]), ("jobs", "lea"))
        self.assertEqual([(x["herdrName"], x["name"], x["role"], bool(x.get("lead")), bool(x.get("worker"))) for x in s["agents"]],
                         [("lea", "Lea Lead", "Coordinator", True, False), ("cal", "Cal Clients", "Clients", False, False), ("pat", "Pat Partner", "Partner", False, False),
                          ("j1-dev", "Fix login bug", "worker", False, True)])   # the lead first, the other two as listed, the worker after them under its job's label
        self.assertEqual([x["color"] for x in s["agents"][:3]], ["#e11d48", "#2563eb", "#16a34a"])   # their own colours
        c, d = self.call("/api/jobs"); self.assertEqual((c, d["mode"], d["lead"]), (200, "jobs", "lea"), d)
        self.assertEqual(([q["id"] for q in d["board"]["questions"]], [j["worker"] for j in d["board"]["running"]]), ([1, 2, 3, 4], ["j1-dev", "j13-dev"]))
        c, d = self.call("/api/jobs/answer", {"question": 1, "answer": "One at a time"}); self.assertEqual(c, 200, d)
        self.assertEqual(self.passes(more_than=0)[0], f"once --floor {self.D}")
        for name, shown in (("j1-dev", "Fix login bug"), ("lea", "Lea"), ("cal", "Cal")):
            self.assertEqual(self.call(f"/api/chat?name={name}")[1]["person"]["name"], shown)
        # the job ends: its worker leaves the room and the three stay as they were; the next job's worker takes a desk after them
        with open(f"{self.D}/temps.json", "w") as f: json.dump([], f)
        s = self.state(lambda s: len(s["agents"]) == 3)
        self.assertEqual([(x["herdrName"], x["name"], x["role"]) for x in s["agents"]], [("lea", "Lea Lead", "Coordinator"), ("cal", "Cal Clients", "Clients"), ("pat", "Pat Partner", "Partner")])
        with open(f"{self.H}/terminals.json", "w") as f: json.dump(["cal", "lea", "pat", "j2-dev"], f)
        with open(f"{self.D}/temps.json", "w") as f: json.dump([{**WORKERS[0], "herdrName": "j2-dev", "slug": "job-2", "name": "Tidy the docs", "job": 2}], f)
        s = self.state(lambda s: len(s["agents"]) == 4)
        self.assertEqual([x["herdrName"] for x in s["agents"]], ["lea", "cal", "pat", "j2-dev"]); self.assertEqual((s["agents"][3]["name"], s["agents"][3]["online"]), ("Tidy the docs", True))


class ThreeStandingTeam(ThreeStanding):
    app = TEAM


class BizJobsFloor(JobsFloor):
    app = BIZ


class BizPlainFloor(PlainFloor):
    app = BIZ


if __name__ == "__main__":
    unittest.main(verbosity=2)
