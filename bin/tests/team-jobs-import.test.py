#!/usr/bin/env python3
"""team-jobs-import with a fake HOME: the cards a classic floor's agents hold become jobs on the floor's board.
  board     the tables are the ones docs/jobs.md gives (the SQL block of the contract is run as it is written there);
            one more run on a board made by bin/team-jobs init, when that tool is in the repo
  dry       --dry prints the table and changes no file under HOME (every file's checksum, and no new file), also
            while another connection holds the board open in WAL mode; it still sees what is on the board
  import    an active card -> ready; a card waiting on a teammate's answer, on the owner's answer (with its options)
            and on something outside -> waiting with one open question; an approval wait -> waiting with an
            `approval` question, pr and repo from its link; a temp's card with its own handover; a card in the
            owner's hands -> draft; another floor's card is left out
  notes     the history and the holder's handover, cut, with the path of the full file
  safe      a second run inserts nothing and lists what is there; --only; cards.json, the log, the requests and the
            notes are byte-identical afterwards; a classic floor, a floor with no board, an unreadable store and a
            key nobody holds are refused with nothing written; --help, and bad options exit 2
Run: python3 bin/tests/team-jobs-import.test.py"""
import hashlib, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL, JOBS = f"{ROOT}/bin/team-jobs-import", f"{ROOT}/bin/team-jobs"
SCHEMA = re.search(r"```sql\n(.*?)```", open(f"{ROOT}/docs/jobs.md", encoding="utf-8").read(), re.S).group(1)   # the contract's own tables

def wj(f, v):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w", encoding="utf-8") as fh: json.dump(v, fh, indent=1)
def wt(f, t):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w", encoding="utf-8") as fh: fh.write(t)
def sums(root, skip=()):
    """{path: sha256} of every file under root (links not followed), without the ones whose name starts with a skip."""
    out = {}
    for d, _, files in os.walk(root):
        for f in files:
            p = os.path.join(d, f)
            if any(os.path.basename(p).startswith(s) for s in skip): continue
            with open(p, "rb") as fh: out[os.path.relpath(p, root)] = hashlib.sha256(fh.read()).hexdigest()
    return out

HANDOVER = """# Handover: Nico Varela (nico)

## What I did
Reproduced the redirect loop on Safari and found the cookie that causes it.

## State
LAB-1: branch LAB-1-redirect pushed, no PR yet. LAB-2: waiting for the export format.

```json
{"person": "nico", "openCards": [{"key": "LAB-1"}, {"key": "LAB-2"}], "pending": []}
```

## Things I created or changed
A test user `redirect-probe` in the staging tenant (password in the Keychain, service lab-staging).

## What is left
- LAB-1: the fix for the SameSite cookie, and a test that logs in on WebKit
- LAB-2: write the exporter once the format is known
- tidy my notes

## Things worth knowing
""" + "\n".join(f"- trap {i}: the staging login page caches its redirect for five minutes, clear it between runs" for i in range(60)) + "\n"
TEMP_NOTE = """# Handover: tmp1

## What I did
Measured the three models on the March set, enough to fill this note past the template.

## State
LAB-5: numbers in reports/march.md, PR https://github.com/acme/bench/pull/31 open, checks green.

## Things I created or changed
Nothing outside the PR.

## What is left
- rerun the large model with seed 2
- add the table to the report

## Things worth knowing
The large model needs the GPU queue.
"""

class Base(unittest.TestCase):
    def setUp(self):
        self.H = H = tempfile.mkdtemp(prefix="jobs-import-test-"); self.addCleanup(shutil.rmtree, H, True)
        self.S, self.F, self.C = f"{H}/.omniloy-team", f"{H}/.omniloy-lab", f"{H}/.omniloy-old"
        people = [{"herdrName": h, "slug": f"{h}-lab", "name": n} for h, n in (("alma", "Alma Reyes"), ("nico", "Nico Varela"), ("vera", "Vera Lindqvist"), ("yuki", "Yuki Tanabe"))]
        wj(f"{self.S}/team.json", {"name": "Dev Team", "lead": "lucia", "personas": [{"herdrName": "lucia", "slug": "lucia-product", "name": "Lucia Romero"}]})
        wj(f"{self.F}/team.json", {"name": "Lab Team", "mode": "jobs", "shape": "person", "lead": "alma", "personas": people, "owner": {"id": "owner", "name": "Owner"},
                                   "jobs": {"ceiling": 12}})
        wj(f"{self.C}/team.json", {"name": "Old Team", "lead": "rosa", "personas": [{"herdrName": "rosa", "slug": "rosa-old", "name": "Rosa Prado"}]})
        wj(f"{self.S}/floors.json", [{"name": "Dev", "port": 4317, "dir": ".omniloy-team"}, {"name": "Lab", "port": 4399, "dir": ".omniloy-lab"}, {"name": "Old", "port": 4398, "dir": ".omniloy-old"}])
        wj(f"{self.F}/temps.json", [{"herdrName": "tmp1", "name": "Temp One", "temp": True, "ticket": "LAB-5", "state": "working"},
                                    {"herdrName": "j3-lab", "name": "a worker", "temp": True, "worker": True, "job": 3}])
        t = "2026-11-0{}T10:00:00"
        wj(f"{self.S}/cards.json", {
            "LAB-1": {"owner": "nico", "team": "Lab Team", "since": t.format(1), "title": "Fix the login redirect loop on Safari", "waiting": None},
            "LAB-2": {"owner": "nico", "team": "Lab Team", "since": t.format(2), "title": "LAB-2: Export of the weekly report", "waiting": {"on": "request #7 to vera", "since": t.format(3), "req": "7"}},
            "LAB-3": {"owner": "vera", "team": "Lab Team", "since": t.format(3), "title": "Benchmark storage format", "waiting": {"on": "request #8 to owner", "since": t.format(4), "req": "8"}},
            "LAB-4": {"owner": "yuki", "team": "Lab Team", "since": t.format(4), "title": "Rotate the staging keys", "waiting": {"on": "https://github.com/acme/widgets/pull/12 review passed, checks green", "since": t.format(5), "req": None, "kind": "approval"}},
            "LAB-5": {"owner": "tmp1", "team": "Lab Team", "since": t.format(5), "title": "March model comparison", "waiting": None},
            "LAB-6": {"owner": "owner", "team": "Lab Team", "since": t.format(6), "title": "", "waiting": None},
            "LAB-7": {"owner": "alma", "team": "Lab Team", "since": t.format(7), "title": "Move the demo to the new cluster", "waiting": {"on": "the hosting provider's maintenance window", "since": t.format(8), "req": None}},
            "DEV-1": {"owner": "lucia", "team": "Dev Team", "since": t.format(1), "title": "Someone else's floor", "waiting": None}})
        wt(f"{self.S}/cards-log.jsonl", "\n".join(json.dumps(x) for x in (
            {"ts": t.format(1), "key": "LAB-1", "ev": "take", "by": "alma", "to": "alma", "prev": ""},
            {"ts": t.format(1), "key": "LAB-1", "ev": "pass", "by": "alma", "to": "nico", "msg": "Reproduce it on Safari 17 first, then fix the cookie"},
            {"ts": t.format(5), "key": "LAB-4", "ev": "approval", "by": "yuki", "on": "pull requests ready"})) + "\nnot json\n")
        wj(f"{self.S}/requests.json", {"next": 9, "items": [
            {"id": 7, "kind": "request", "from": "nico", "to": "vera", "title": "Which export format do you need?", "body": "", "ticket": "LAB-2", "options": [], "status": "open", "created": t.format(3)},
            {"id": 8, "kind": "request", "from": "vera", "to": "owner", "title": "CSV or Parquet for the benchmark files?", "body": "Parquet is smaller; CSV opens anywhere.", "ticket": "LAB-3",
             "options": ["CSV", "Parquet"], "status": "open", "created": t.format(4)}]})
        wt(f"{self.F}/handover/nico.md", HANDOVER); wt(f"{self.F}/handovers/LAB-5-tmp1.md", TEMP_NOTE)
        wt(f"{self.F}/handover/vera.md", "# Handover: Vera\n\n## What I did\n<short account of the work since the last handover>\n")   # an unfilled template: not copied
        wj(f"{self.F}/board/board.json", {"cards": {"LAB-7": {"type": "Task", "summary": "Move the demo", "description": "The demo runs on the old cluster until Friday.", "status": "In Progress"}}})
        self.board(self.F)
        self.env = {**os.environ, "HOME": H, "PYTHONDONTWRITEBYTECODE": "1"}; self.env.pop("TEAM_DIR", None)
    def board(self, d):
        db = sqlite3.connect(f"{d}/jobs.db"); db.execute("PRAGMA journal_mode = WAL"); db.executescript(SCHEMA); db.commit(); db.close()
    def run_tool(self, *a, env=None):
        r = subprocess.run([sys.executable, TOOL, *a], capture_output=True, text=True, env={**self.env, **(env or {})})
        return r.returncode, r.stdout, r.stderr
    def rows(self, sql, d=None):
        db = sqlite3.connect(f"{d or self.F}/jobs.db"); db.row_factory = sqlite3.Row
        try: return [dict(r) for r in db.execute(sql)]
        finally: db.close()
    def jobs(self): return {r["card"]: r for r in self.rows("SELECT * FROM jobs")}

class Dry(Base):
    def test_dry_changes_no_file(self):
        before = sums(self.H)
        rc, out, err = self.run_tool("--floor", self.F, "--dry"); self.assertEqual(rc, 0, out + err)
        self.assertEqual(sums(self.H), before, "--dry left every file as it was, and made none")
        for w in ("LAB-1       ready     Fix login redirect", "LAB-2       waiting", "LAB-3       waiting", "approval: LAB-4 waits for your approval", "LAB-6       draft",
                  "7 held card(s): 7 would be inserted, 0 already on the board", "Dry run: nothing was written"): self.assertIn(w, out)
        self.assertNotIn("DEV-1", out)
        self.assertEqual(self.rows("SELECT count(*) AS n FROM jobs")[0]["n"], 0)
    def test_dry_reads_a_board_another_program_holds_open(self):
        other = sqlite3.connect(f"{self.F}/jobs.db")   # the starter, say: the board stays open in WAL mode, its last write not yet folded in
        try:
            other.execute("INSERT INTO jobs (label, goal, card, created_at) VALUES ('Old one', 'x', 'LAB-1', '2026-11-09T09:00:00')"); other.commit()
            self.assertTrue(os.path.exists(f"{self.F}/jobs.db-wal"))
            before = sums(self.H)
            rc, out, err = self.run_tool("--floor", self.F, "--dry", "--json"); self.assertEqual(rc, 0, out + err)
            self.assertEqual(sums(self.H), before)
            d = json.loads(out); by = {r["key"]: r for r in d["rows"]}
            self.assertEqual((d["dry"], d["inserted"]), (True, 0)); self.assertEqual(by["LAB-1"]["skipped"], {"job": 1, "state": "ready"}); self.assertIsNone(by["LAB-2"]["skipped"])
        finally: other.close()

class Import(Base):
    def test_each_kind_of_card(self):
        keep = sums(self.H, skip=("jobs.db",)); cards = open(f"{self.S}/cards.json", "rb").read()
        rc, out, err = self.run_tool("--floor", self.F); self.assertEqual(rc, 0, out + err)
        self.assertIn("7 held card(s): 7 inserted, 0 already on the board", out)
        self.assertEqual(open(f"{self.S}/cards.json", "rb").read(), cards, "cards.json is byte-identical")
        self.assertEqual(sums(self.H, skip=("jobs.db",)), keep, "only the board changed: no other file is new or different")
        j = self.jobs(); self.assertEqual(sorted(j), [f"LAB-{i}" for i in range(1, 8)])
        self.assertEqual({k: v["state"] for k, v in j.items()}, {"LAB-1": "ready", "LAB-2": "waiting", "LAB-3": "waiting", "LAB-4": "waiting", "LAB-5": "ready", "LAB-6": "draft", "LAB-7": "waiting"})
        for k, v in j.items():
            self.assertLessEqual(len(v["label"].split()), 3, v["label"]); self.assertTrue(v["label"] and v["goal"] and v["done_when"] and v["why"], k)
            self.assertEqual((v["kind"], v["created_by"], v["worker"], v["attempts"], v["parent"]), ("work", "team-jobs-import", "", 0, None))
            self.assertRegex(v["created_at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")
        self.assertEqual([j[k]["label"] for k in ("LAB-1", "LAB-2", "LAB-4", "LAB-6")], ["Fix login redirect", "Export weekly report", "Rotate staging keys", "LAB-6"])
        # the active card: the title, what the last hand-over asked for, and the lines of the handover that name it
        self.assertIn("Fix the login redirect loop on Safari", j["LAB-1"]["goal"]); self.assertIn("Reproduce it on Safari 17 first", j["LAB-1"]["goal"])
        self.assertEqual(j["LAB-1"]["done_when"], "- LAB-1: the fix for the SameSite cookie, and a test that logs in on WebKit")
        self.assertIn("Nico Varela (nico) held LAB-1", j["LAB-1"]["why"])
        # a temp's card: its own note for that card, whole "What is left", and the pull request it names
        self.assertEqual(j["LAB-5"]["done_when"], "- rerun the large model with seed 2\n- add the table to the report")
        self.assertEqual((j["LAB-5"]["pr"], j["LAB-5"]["repo"]), ("https://github.com/acme/bench/pull/31", "acme/bench"))
        # nothing in the stores says what done means: the line says so
        self.assertIn("no done-when was found in the local stores", j["LAB-3"]["done_when"])
        self.assertIn("The demo runs on the old cluster until Friday.", j["LAB-7"]["goal"]); self.assertIn("on the board: In Progress", j["LAB-7"]["why"])
        # the questions: one per waiting card, open
        q = {r["card"]: r for r in self.rows("SELECT q.*, j.card FROM questions q JOIN jobs j ON j.id = q.job")}
        self.assertEqual(sorted(q), ["LAB-2", "LAB-3", "LAB-4", "LAB-7"]); self.assertEqual(len(self.rows("SELECT id FROM questions")), 4)
        for r in q.values(): self.assertEqual((r["answer"], r["answered_at"], r["by"]), (None, None, "team-jobs-import"))
        self.assertEqual({k: r["kind"] for k, r in q.items()}, {"LAB-2": "question", "LAB-3": "question", "LAB-4": "approval", "LAB-7": "question"})
        self.assertIn("LAB-2 waited on vera (request #7 from nico): Which export format do you need?", q["LAB-2"]["text"])
        self.assertTrue(q["LAB-3"]["text"].startswith("CSV or Parquet for the benchmark files?\nParquet is smaller; CSV opens anywhere."), q["LAB-3"]["text"])
        self.assertEqual(q["LAB-3"]["options"], "CSV|Parquet")
        self.assertIn("https://github.com/acme/widgets/pull/12", q["LAB-4"]["text"]); self.assertEqual(q["LAB-4"]["options"], "approve")
        self.assertEqual((j["LAB-4"]["pr"], j["LAB-4"]["repo"]), ("https://github.com/acme/widgets/pull/12", "acme/widgets"))
        self.assertIn("LAB-7 waits for: the hosting provider's maintenance window", q["LAB-7"]["text"])
        # the notes: where it came from, its history, and the handover cut to size with where the full file is
        n = {}
        for r in self.rows("SELECT n.text, n.by, j.card FROM notes n JOIN jobs j ON j.id = n.job ORDER BY n.id"): n.setdefault(r["card"], []).append(r["text"])
        self.assertIn("Imported from card LAB-1 by team-jobs-import", n["LAB-1"][0]); self.assertIn("pass by=alma to=nico msg=Reproduce it on Safari 17", n["LAB-1"][0])
        self.assertEqual(len(n["LAB-1"]), 2); note = n["LAB-1"][1]
        self.assertIn("~/.omniloy-lab/handover/nico.md", note); self.assertIn("it covers all 2 cards nico held", note); self.assertIn("redirect-probe", note)
        self.assertIn("[cut here:", note); self.assertTrue(note.rstrip().endswith("The full note: ~/.omniloy-lab/handover/nico.md")); self.assertLess(len(note), 3400)
        self.assertNotIn('"openCards"', note, "the state block is cards.json again: left out")
        self.assertIn("~/.omniloy-lab/handovers/LAB-5-tmp1.md", n["LAB-5"][1]); self.assertNotIn("[cut here:", n["LAB-5"][1])
        self.assertEqual(len(n["LAB-3"]), 1, "an unfilled handover template is not copied"); self.assertIn("Left as a draft", n["LAB-6"][0])
    def test_a_second_run_inserts_nothing(self):
        self.assertEqual(self.run_tool("--floor", self.F)[0], 0); first = self.rows("SELECT * FROM jobs ORDER BY id")
        counts = lambda: [self.rows(f"SELECT count(*) AS n FROM {t}")[0]["n"] for t in ("jobs", "notes", "questions")]
        was = counts(); cards = open(f"{self.S}/cards.json", "rb").read()
        rc, out, err = self.run_tool("--floor", self.F); self.assertEqual(rc, 0, out + err)
        self.assertIn("7 held card(s): 0 inserted, 7 already on the board", out); self.assertIn("LAB-1       skipped   already on the board: job #1 (ready)", out)
        self.assertEqual(counts(), was); self.assertEqual(self.rows("SELECT * FROM jobs ORDER BY id"), first); self.assertEqual(open(f"{self.S}/cards.json", "rb").read(), cards)
    def test_only_then_the_rest(self):
        rc, out, err = self.run_tool("--floor", self.F, "--only", "LAB-4,LAB-1"); self.assertEqual(rc, 0, out + err)
        self.assertEqual(sorted(self.jobs()), ["LAB-1", "LAB-4"])
        rc, out, err = self.run_tool("--only", "LAB-2", env={"TEAM_DIR": self.F}); self.assertEqual(rc, 0, out + err)   # the floor from TEAM_DIR
        self.assertEqual(sorted(self.jobs()), ["LAB-1", "LAB-2", "LAB-4"])
        rc, out, err = self.run_tool("--floor", self.F); self.assertIn("7 held card(s): 4 inserted, 3 already on the board", out)
        self.assertEqual(len(self.jobs()), 7); self.assertEqual(len(self.rows("SELECT id FROM jobs")), 7)
    @unittest.skipUnless(os.path.exists(JOBS), "bin/team-jobs is not in the repo yet: the board here is the contract's SQL only")
    def test_on_a_board_made_by_team_jobs_init(self):
        for ext in ("", "-wal", "-shm"):
            if os.path.exists(f"{self.F}/jobs.db{ext}"): os.remove(f"{self.F}/jobs.db{ext}")
        r = subprocess.run([sys.executable, JOBS, "init", "--floor", self.F], capture_output=True, text=True, env=self.env); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        rc, out, err = self.run_tool("--floor", self.F); self.assertEqual(rc, 0, out + err)
        self.assertEqual({k: v["state"] for k, v in self.jobs().items()}["LAB-4"], "waiting"); self.assertEqual(len(self.jobs()), 7)

class Refuse(Base):
    def untouched(self, *a, want, rc=1, env=None):
        before = sums(self.H)
        code, out, err = self.run_tool(*a, env=env); self.assertEqual(code, rc, out + err)
        for w in want if isinstance(want, tuple) else (want,): self.assertIn(w, out + err)
        self.assertEqual(sums(self.H), before, "a refusal writes nothing")
    def test_a_classic_floor(self):
        self.board(self.C)   # even with a board file in it: the mode decides
        self.untouched("--floor", self.C, want=("is not in jobs mode", "nothing was read or written")); self.untouched("--floor", self.C, "--dry", want="is not in jobs mode")
        self.assertEqual(self.rows("SELECT count(*) AS n FROM jobs", self.C)[0]["n"], 0)
    def test_no_board_or_not_a_board(self):
        os.remove(f"{self.F}/jobs.db"); self.untouched("--floor", self.F, want=("has no board", "team-jobs init --floor"))
        sqlite3.connect(f"{self.F}/jobs.db").close(); wt(f"{self.F}/jobs.db", ""); self.untouched("--floor", self.F, want="is not a board")
    def test_bad_stores_and_keys(self):
        self.untouched("--floor", self.F, "--only", "LAB-99", want="LAB-99 is not held by anyone of ~/.omniloy-lab")
        self.untouched("--floor", self.F, "--only", "DEV-1", want="DEV-1 is not held by anyone")
        self.untouched("--floor", f"{self.H}/nowhere", want="is not a floor's team folder")
        wt(f"{self.S}/cards.json", '{"LAB-1": '); self.untouched("--floor", self.F, want=("cards.json cannot be read", "nothing was written"))
    def test_usage(self):
        self.untouched("--floor", self.F, "--only", "lab-1", want="--only takes card keys", rc=2); self.untouched("--floor", self.F, "--force", want="is not an option", rc=2)
        self.untouched(want="which floor?", rc=2); self.untouched("--floor", want="its value is missing", rc=2)
        rc, out, err = self.run_tool("--help"); self.assertEqual(rc, 0); self.assertIn("team-jobs-import --floor DIR --dry", out); self.assertIn("Exit codes", out)

if __name__ == "__main__": unittest.main()
