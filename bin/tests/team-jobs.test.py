#!/usr/bin/env python3
"""team-jobs with a fake HOME: the door to a jobs floor's board.

  - init creates <floor>/jobs.db with the tables of docs/jobs.md, word for word, in WAL mode, with the schema version
    in meta; running it again changes nothing
  - sql prints rows (a header and " | "), or JSON; :1, :2 take the values after the SQL as text; now() is the board's
    time; several statements are one change (all or none); "-" reads the SQL from standard input
  - the board's own tables cannot be dropped or altered through it; a table of one's own can
  - many writers at once all get through (the busy timeout)
  - ls shows what waits for the owner, what runs, what is ready and what finished today
  - the floor is --floor, TEAM_DIR, or the floor folder it runs in; no floor is an error, never another floor's board
  - bad input exits 1 with a message; --help prints the help
Nothing live is touched: HOME is a temporary folder."""
import json, os, re, sqlite3, subprocess, sys, unittest
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jobsfloor as JF


def squash(s): return re.sub(r"\s+", " ", s).strip()


class Board(JF.Jobs):
    def test_init_makes_the_contracts_schema_once(self):
        with open(f"{JF.ROOT}/docs/jobs.md", encoding="utf-8") as f: doc = f.read()
        contract = re.search(r"```sql\n(.*?)```", doc, re.S).group(1)
        self.assertEqual(squash(JF.tool("team-jobs").SCHEMA), squash(contract), "the tool's schema is the contract's, word for word")
        db = sqlite3.connect(f"{self.D}/jobs.db")
        made = {n: squash(s) for n, s in db.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table'")}
        want = {re.match(r"CREATE TABLE (\w+)", s).group(1): squash(s.rstrip(";")) for s in re.split(r"(?m)^(?=CREATE TABLE )", contract) if s.strip()}
        self.assertEqual(sorted(made), sorted(want))
        for n in want:   # the same columns, in the same order, with the same defaults
            a = sqlite3.connect(":memory:"); a.executescript(re.search(rf"(?ms)^CREATE TABLE {n}\b.*?\);", contract).group(0))
            self.assertEqual(db.execute(f"PRAGMA table_info({n})").fetchall(), a.execute(f"PRAGMA table_info({n})").fetchall(), n); a.close()
        self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        self.assertEqual(db.execute("SELECT value FROM meta WHERE key = 'schema'").fetchone()[0], "1")
        db.close()
        i = self.add()
        r = self.jobs("init", "--floor", self.D, ok=True); self.assertIn("already there", r.stdout)
        self.assertEqual(self.job(i)["label"], "fix login", "a second init keeps what is on the board")
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM meta")[0]["n"], 1)

    def test_path_and_now(self):
        self.assertEqual(self.jobs("path", "--floor", self.D, ok=True).stdout.strip(), f"{self.D}/jobs.db")
        self.assertEqual(self.jobs("now", ok=True).stdout.strip(), "2026-03-02T10:00:00", "the test's clock")
        r = subprocess.run([sys.executable, f"{JF.BIN}/team-jobs", "now"], env=self.env, capture_output=True, text=True)
        self.assertRegex(r.stdout.strip(), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")

    def test_sql_rows_values_and_json(self):
        r = self.jobs("sql", "--floor", self.D, "INSERT INTO jobs(label, goal, created_at) VALUES ('a', :1, now())", "it's; \"quoted\" $HOME", ok=True)
        self.assertIn("1 row(s) changed, new row id 1", r.stdout)
        r = self.jobs("sql", "--floor", self.D, "SELECT id, goal, state, started_at, created_at FROM jobs", ok=True)
        self.assertEqual(r.stdout.splitlines(), ["id | goal | state | started_at | created_at", "1 | it's; \"quoted\" $HOME | ready |  | 2026-03-02T10:00:00"])
        self.assertEqual(self.sql("SELECT id, goal, started_at FROM jobs"), [{"id": 1, "goal": "it's; \"quoted\" $HOME", "started_at": None}])
        self.assertEqual(self.sql("UPDATE jobs SET pace = 'quick'"), {"changed": 1, "last_id": None})
        self.assertIn("(no rows)", self.jobs("sql", "--floor", self.D, "SELECT * FROM notes", ok=True).stdout)
        r = subprocess.run([sys.executable, f"{JF.BIN}/team-jobs", "sql", "--floor", self.D, "-"], input="SELECT label FROM jobs;", env=self.env, capture_output=True, text=True)
        self.assertEqual(r.stdout.split(), ["label", "a"], r.stderr)

    def test_several_statements_are_one_change(self):
        i = self.add()
        r = self.jobs("sql", "--floor", self.D, "INSERT INTO questions(job, at, by, text) VALUES (:1, now(), 'j1', :2); UPDATE jobs SET state = 'waiting' WHERE id = :1", str(i), "Which one; a or b?", ok=True)
        self.assertEqual(self.state(i), "waiting"); self.assertEqual(self.questions(i)[0]["text"], "Which one; a or b?")
        r = self.jobs("sql", "--floor", self.D, f"UPDATE jobs SET state = 'done' WHERE id = {i}; INSERT INTO notes(job, at, text) VALUES (999, now(), 'no such job')", ok=False)
        self.assertIn("nothing was changed", r.stderr); self.assertIn("FOREIGN KEY", r.stderr)
        self.assertEqual(self.state(i), "waiting", "the first statement did not happen either")
        r = self.jobs("sql", "--floor", self.D, "SELEC 1", ok=False); self.assertIn("syntax error", r.stderr)
        r = self.jobs("sql", "--floor", self.D, "SELECT ?", ok=False); self.assertIn(":1, :2", r.stderr)

    def test_own_tables_are_never_dropped_or_altered(self):
        for bad in ("DROP TABLE notes", "ALTER TABLE jobs ADD COLUMN extra TEXT", "ALTER TABLE jobs RENAME TO old_jobs"):
            r = self.jobs("sql", "--floor", self.D, bad, ok=False)
            self.assertIn("never dropped or altered", r.stderr, bad)
        self.jobs("sql", "--floor", self.D, "CREATE TABLE lanes(job INTEGER, path TEXT); INSERT INTO lanes VALUES (1, 'x'); ALTER TABLE lanes ADD COLUMN port INTEGER", ok=True)
        self.assertEqual(self.sql("SELECT * FROM lanes"), [{"job": 1, "path": "x", "port": None}])
        self.jobs("sql", "--floor", self.D, "DROP TABLE lanes", ok=True)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM notes")[0]["n"], 0, "the board is whole")

    def test_writers_at_the_same_time_all_get_through(self):
        i = self.add()
        code = ("import subprocess, sys\n"
                f"for k in range(15): subprocess.run([sys.executable, {JF.BIN + '/team-jobs'!r}, 'sql', '--floor', {self.D!r}, "
                f"\"INSERT INTO notes(job, at, by, text) VALUES ({i}, now(), :1, :2); UPDATE jobs SET attempts = attempts + 1 WHERE id = {i}\", sys.argv[1], str(k)], check=True, capture_output=True)\n")
        ps = [subprocess.Popen([sys.executable, "-c", code, f"w{n}"], env=self.env) for n in range(6)]
        self.assertEqual([p.wait(timeout=120) for p in ps], [0] * 6)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM notes")[0]["n"], 90); self.assertEqual(self.job(i)["attempts"], 90)

    def test_ls_is_the_board_at_a_glance(self):
        a, b, c, d = self.add("asks something"), self.add("at work", state="running", worker="j2-acme", spent_s=1800, spent_usd=3.5), self.add("up next"), self.add("all done", state="done", result="Shipped", ended_at=self.at())
        self.add("old one", state="done", ended_at="2026-02-27T09:00:00"); self.add("an idea", state="draft")
        self.sql("INSERT INTO questions(job, at, by, kind, text, options) VALUES (:1, now(), 'j1-acme', 'question', 'Blue or green?', 'Blue|Green'); UPDATE jobs SET state = 'waiting' WHERE id = :1", a)
        self.sql("INSERT INTO problems(job, at, by, text) VALUES (NULL, now(), 'j2-acme', 'gh is logged out')")
        out = self.jobs("ls", "--floor", self.D, ok=True).stdout
        for want in ("Acme: the board at 10:00", "Waiting for __OWNER__ (1)", "#1 asks something: question q1", "Blue or green? [Blue|Green]", "Running (1)",
                     "#2 at work: j2-acme, 30 min of 2 h, $3.50 of $15.00", "Ready (1)", "#3 up next: Users land on the dashboard", "Finished today (1)",
                     "#4 all done: done: Shipped", "1 draft(s)", "1 problem(s)", "of $150.00"):
            self.assertIn(want, out)
        self.assertNotIn("old one", out, "finished on another day")

    def test_the_floor_is_found_or_it_is_an_error(self):
        self.assertEqual(self.jobs("path", env={"TEAM_DIR": self.D}, ok=True).stdout.strip(), f"{self.D}/jobs.db")
        os.makedirs(f"{self.D}/work/lanes/x")
        got = self.jobs("path", cwd=f"{self.D}/work/lanes/x", ok=True).stdout.strip()
        self.assertEqual(os.path.realpath(got), os.path.realpath(f"{self.D}/jobs.db"), "from a folder inside the floor")
        r = self.jobs("path", cwd="/", ok=False); self.assertIn("no floor here", r.stderr)
        r = self.jobs("path", "--floor", f"{self.T}/nowhere", ok=False); self.assertIn("no such folder", r.stderr)
        os.makedirs(f"{self.H}/.omniloy-empty")
        r = self.jobs("sql", "--floor", f"{self.H}/.omniloy-empty", "SELECT 1", ok=False)
        self.assertIn("no board at", r.stderr); self.assertIn("team-jobs init", r.stderr)
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-empty/jobs.db"), "reading a board never creates one")

    def test_help_and_bad_input(self):
        r = self.jobs("--help", ok=True)
        for want in ("team-jobs init", "team-jobs path", "team-jobs sql", "team-jobs ls", "team-jobs now", "--json", ":1, :2"): self.assertIn(want, r.stdout)
        self.assertEqual(self.jobs(ok=True).stdout, r.stdout, "no argument: the help")
        for bad, why in ((("frobnicate",), "not a command"), (("sql", "--floor", self.D), "usage: team-jobs sql"), (("sql", "--floor"), "--floor needs a folder"),
                         (("ls", "--floor", self.D, "extra"), "takes no"), (("sql", "--floor", self.D, "   ;  "), "no SQL given")):
            r = self.jobs(*bad, ok=False); self.assertIn(why, r.stderr, bad); self.assertEqual(r.returncode, 1)


if __name__ == "__main__": unittest.main()
