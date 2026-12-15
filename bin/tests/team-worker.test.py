#!/usr/bin/env python3
"""team-worker with a fake HOME and a fake Herdr: one fresh worker for one job.

  - --dry prints the command and the first message (goal, why, done when, both limits) and starts nothing
  - start claims the job (running, attempts + 1), records the run with the session id it gave Claude Code, lists the
    worker in temps.json and launches it: no persona (--agent), the house rules as --append-system-prompt, not kept
  - the job's own runtime, model and level win over the floor's; a check uses the floor's `check` settings
  - another CLI gets the rules at the top of its first message; one that takes no first message gets it typed in
    through the outbox
  - a check is told what was asked, what the worker wrote, what earlier checks found and who merges
  - a later worker is told the notes, the questions and their answers, and the pieces the job was split into
  - the texts are the floor's own (worker.md, check.md, RULES.md) when it has them, else the repo's; with neither,
    nothing starts; the owner's name is filled in
  - several starts of one job at the same time give one worker
  - refused: a job that is not ready, a runtime the floor does not list, a terminal of that name still open or not
    ours; a start that fails leaves the job ready and the run closed
Nothing live is touched: HOME and hc are fakes in a temporary folder."""
import json, os, re, subprocess, sys, unittest
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jobsfloor as JF


class Worker(JF.Jobs):
    def start(self, job, *a, **k): return self.worker("start", str(job), "--floor", self.D, *a, **k)
    def argv(self, job): return self.runs_started()[self.name(job)]
    def first(self, job): return self.argv(job)[-1]

    def test_dry_prints_the_command_and_the_message_and_starts_nothing(self):
        i = self.add(repo="acme/app", card="ACM-7", pace="quick")
        out = self.start(i, "--dry", ok=True).stdout
        for want in ("nothing started (--dry)", "hc run --bg --no-parent --name j1-acme", "--append-system-prompt", "--session-id",
                     "Goal: Users land on the dashboard after signing in", "Why: Today they land on a blank page and write to support",
                     "- Signing in opens the dashboard", "- The blank page is gone", "2 h of work for the whole job", "There is no limit on what the job spends", "Pace: quick.",
                     "Repo: acme/app", "Card: ACM-7", "~/.omniloy-acme/jobs.db", "say so on the board", "then stop"):
            self.assertIn(want, out.replace(self.H, "~"))
        self.assertNotIn("--agent", out); self.assertNotIn("--keep", out)
        self.assertEqual(self.calls("run"), []); self.assertEqual(self.runs(), []); self.assertEqual(self.temps(), [])
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["worker"], j["started_at"]), ("ready", 0, "", None))

    def test_a_floor_with_its_own_skills_says_so_in_the_first_message(self):
        i = self.add(); m = self.start(i, "--dry", ok=True).stdout
        self.assertNotIn("Skills:", m, "a floor without skills says nothing about them")
        S = f"{self.H}/.omniloy-acme/.claude/skills"
        for n in ("mx-mode", "mx-verify-this", "verify-app"):
            os.makedirs(f"{S}/{n}"); open(f"{S}/{n}/SKILL.md", "w").write("---\nname: x\n---\n")
        m = self.start(i, "--dry", ok=True).stdout.replace(self.H, "~")
        for want in ("Skills: this floor works with its own skills", "Load `mx-mode` before anything else", "~/.omniloy-acme/.claude/skills/<name>/SKILL.md", "`verify-app`", "name the skills you used"):
            self.assertIn(want, m)
        # a floor's own older worker.md, written before the word existed, still gets the paragraph
        open(f"{self.H}/.omniloy-acme/worker.md", "w").write("You are the worker on job {id}.\n\nGoal: {goal}\n")
        m = self.start(i, "--dry", ok=True).stdout
        self.assertIn("Skills: this floor works with its own skills", m); self.assertLess(m.index("Skills:"), m.index("Goal:"))
        os.remove(f"{self.H}/.omniloy-acme/worker.md")
        c = self.add("check it", kind="check", parent=i, goal="Judge job 1", why="", done_when="")
        self.sql("UPDATE jobs SET state = 'checking' WHERE id = :1", i)
        m = self.start(c, "--dry", ok=True).stdout
        self.assertIn("Load `mx-verify-this` before anything else", m); self.assertIn("yours counts only when it was reached that way", m)

    def test_the_message_is_short_and_plain(self):
        i = self.add(); self.start(i, ok=True); m = self.first(i)
        self.assertLess(len(m), 4500, "a first message, not a manual")
        shouted = set(re.findall(r"\b[A-Z]{4,}\b", m)) - {"INSERT", "IGNORE", "INTO", "VALUES", "UPDATE", "WHERE", "RULES", "OWNER"}   # SQL, the rules file, the owner's placeholder
        self.assertEqual(shouted, set(), "no words in capitals")
        for verb in ("INSERT INTO notes(job", "INSERT INTO questions(job", "INSERT INTO jobs(label", "INSERT OR IGNORE INTO needs(job, needs", "state = 'checking'", "state = 'done'"): self.assertIn(verb, m)

    def test_start_claims_records_and_launches(self):
        i = self.add(); self.tick(5)
        r = self.start(i, ok=True); self.assertIn("worker j1-acme started on claude", r.stdout)
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["worker"], j["started_at"]), ("running", 1, "j1-acme", "2026-03-02T10:00:05"))
        run, = self.runs(i); a = self.argv(i)
        self.assertEqual((run["worker"], run["runtime"], run["ended_at"], run["started_at"]), ("j1-acme", "claude", None, "2026-03-02T10:00:05"))
        self.assertEqual(a[:3], ["env", f"TEAM_DIR={self.D}", f"{self.T}/claude"])
        self.assertEqual(a[3], "--append-system-prompt"); self.assertIn("THE-RULES-MARKER", a[4])
        self.assertEqual(a[5:7], ["--session-id", run["session"]]); self.assertRegex(run["session"], r"^[0-9a-f-]{36}$")
        self.assertNotIn("--agent", a); self.assertNotIn("job-1", a, "no persona")
        self.assertIn("Goal: Users land on the dashboard after signing in", a[7]); self.assertEqual(len(a), 8)
        opts = self.terms()["j1-acme"]["opts"]
        for want in ("--bg", "--no-parent", "team.worker=1", "team.job=1", "team.runtime=claude", "herdr.tab=acme-j1-acme"): self.assertIn(want, opts)
        self.assertNotIn("--keep", opts, "a lost worker ends with its terminal"); self.assertEqual(opts[opts.index("--cwd") + 1], self.D)
        self.assertEqual(self.temps(), [{"herdrName": "j1-acme", "slug": "job-1", "name": "fix login", "role": "worker", "temp": True, "worker": True, "job": 1, "kind": "work",
                                         "runtime": "claude", "state": "working", "hiredAt": "2026-03-02T10:00:05", "task": "Users land on the dashboard after signing in"}])
        r = self.start(i, ok=False); self.assertIn("job 1 is running: only a ready job gets a worker", r.stderr)
        self.assertEqual(len(self.calls("run")), 1); self.assertEqual(self.job(i)["attempts"], 1)

    def test_a_worker_finds_what_the_owners_own_terminal_finds(self):
        tools = f"{self.T}/nvm/bin"; os.makedirs(tools)   # where a version manager keeps yarn: on PATH in his shell only
        i = self.add(); self.worker("start", str(i), "--floor", self.D, ok=True, env={"TEAM_USER_PATH": f"/usr/bin:{tools}:{self.T}/no such folder:{tools}"})
        a = self.runs_started()["j1-acme"]; self.assertEqual(a[:2], ["env", f"TEAM_DIR={self.D}"])
        self.assertEqual(a[2], f"PATH={self.H}/.local/bin:/usr/bin:/bin:{tools}", "his folders come after the session's own, once each, and only those that exist")
        k = self.add("second"); self.worker("start", str(k), "--floor", self.D, ok=True, env={"TEAM_USER_PATH": "/usr/bin:/bin"})
        self.assertFalse(any(x.startswith("PATH=") for x in self.runs_started()["j2-acme"]), "nothing to add: PATH is left alone")

    def test_the_jobs_own_runtime_model_and_level_win(self):
        self.team["jobs"]["defaults"].update(model="claude-sonnet-5-5", effort="medium"); self.team["jobs"]["check"].update(runtime="claude-b", model="claude-opus-5-5"); self.save_team()
        a, b = self.add("by default"), self.add("its own", runtime="claude-b", model="claude-haiku-5-5", effort="low")
        c = self.add("check by default", kind="check", parent=a)
        for i in (a, b, c): self.start(i, ok=True)
        x = self.argv(a); self.assertEqual(x[2], f"{self.T}/claude")
        self.assertEqual(x[x.index("--model") + 1], "claude-sonnet-5-5"); self.assertEqual(x[x.index("--effort") + 1], "medium")
        y = self.argv(b); self.assertEqual(y[2], f"{self.T}/claude-b")
        self.assertEqual(y[y.index("--model") + 1], "claude-haiku-5-5"); self.assertEqual(y[y.index("--effort") + 1], "low")
        z = self.argv(c); self.assertEqual(z[2], f"{self.T}/claude-b"); self.assertEqual(z[z.index("--model") + 1], "claude-opus-5-5"); self.assertNotIn("--effort", z)
        self.assertEqual([(r["runtime"], r["model"]) for r in self.runs()], [("claude", "claude-sonnet-5-5"), ("claude-b", "claude-haiku-5-5"), ("claude-b", "claude-opus-5-5")])
        self.assertIn("1 h of work for the whole job", z[-1], "a check's time limit is the floor's for checks"); self.assertNotIn("$", z[-1].split("Limits:")[1].split("\n")[0])
        # what the lead set on the board (`rules`: model:work, model:check) comes before the floor's file, and after the job's own
        self.sql("INSERT INTO rules(key, value, at, said) VALUES ('model:work', 'sonnet', '2026-03-02T10:00:00', 'sonnet or haiku only'), ('model:check', 'haiku', '2026-03-02T10:00:00', 'sonnet or haiku only')")
        d, e, f = self.add("by the rule"), self.add("its own still wins", model="claude-haiku-5-5"), self.add("check by the rule", kind="check", parent=a)
        for i in (d, e, f): self.start(i, ok=True)
        self.assertEqual([self.argv(i)[self.argv(i).index("--model") + 1] for i in (d, e, f)], ["sonnet", "claude-haiku-5-5", "haiku"])
        self.sql("DELETE FROM rules")
        bad = self.add("bad model", model="--dangerously-skip-permissions")
        r = self.start(bad, ok=False); self.assertIn("letters, digits", r.stderr); self.assertEqual(self.state(bad), "ready")
        nort = self.add("no such runtime", runtime="gemini")
        r = self.start(nort, ok=False); self.assertIn("has no runtime 'gemini'", r.stderr); self.assertIn("claude, claude-b, codex, typed", r.stderr); self.assertEqual(self.state(nort), "ready")

    def test_another_cli_gets_the_rules_in_its_first_message(self):
        i = self.add(runtime="codex"); self.start(i, ok=True); a = self.argv(i)
        self.assertEqual(a[2:5], [f"{self.T}/codex", "-C", self.D]); self.assertEqual(len(a), 6)
        self.assertTrue(a[5].startswith("The house rules of this floor:\n\n# House rules"), a[5][:80])
        self.assertIn("THE-RULES-MARKER", a[5]); self.assertIn("Goal: Users land on the dashboard", a[5])
        self.assertIn("There is no limit on what the job spends", a[5]); self.assertLess(a[5].index("THE-RULES-MARKER"), a[5].index("Goal:"))
        self.assertNotIn("--append-system-prompt", a); self.assertNotIn("--session-id", a)
        self.assertEqual(self.runs(i)[0]["session"], "", "no transcript to read what it spends")

    def test_a_cli_that_takes_no_first_message_gets_it_typed_in(self):
        JF.put(f"{self.H}/hc.status", "idle")
        i = self.add(runtime="typed"); self.start(i, ok=True)
        self.assertEqual(self.argv(i)[2:], [f"{self.T}/codex"], "nothing on its command line")
        got = self.typed("j1-acme"); self.assertEqual(len(got), 1, self.calls("send"))
        self.assertIn("THE-RULES-MARKER", got[0]); self.assertIn("Goal: Users land on the dashboard", got[0])
        self.assertEqual([c for c in self.calls("send") if "--force" in c], [], "never forced")

    def test_a_check_is_told_what_was_asked_and_what_was_found(self):
        i = self.add(repo="acme/app", state="checking", pr="https://example.test/acme/app/pull/4", rounds=1)
        self.sql("INSERT INTO notes(job, at, by, text) VALUES (:1, now(), 'j1-acme', 'The redirect lives in routes/session.py; run it with make dev')", i)
        self.sql("INSERT INTO finished(job, at, verdict, summary) VALUES (:1, now(), 'fail', 'The blank page still shows on Safari')", i)
        c = self.add("check fix login", kind="check", parent=i, goal="Judge job 1", why="", done_when="")
        self.start(c, ok=True); m = self.first(c)
        for want in ('You are the check on job 1 of the Acme floor: "fix login"', "your own job is 2", "Goal: Users land on the dashboard after signing in", "- Signing in opens the dashboard",
                     "Pull request: https://example.test/acme/app/pull/4", "The redirect lives in routes/session.py", "fail: The blank page still shows on Safari", "never fixes what it judges",
                     "a pass goes to __OWNER__, who approves and merges. You do not merge.", "1 h of work for the whole job",
                     "INSERT INTO finished(job, at, verdict, summary, pr, commit_sha, evidence) VALUES (1, now(), :1, :2, 'https://example.test/acme/app/pull/4', :3, :4); UPDATE jobs SET state = 'done', result = :2 WHERE id = 2"):
            self.assertIn(want, m)
        self.assertNotIn("Judge job 1", m, "the judged job's goal, not the check job's own")
        self.assertNotIn("merge the pull request yourself", m)
        # the owner's rule for this repo lets a passed check stand in for the approval
        self.sql("INSERT INTO rules(key, value, at, said) VALUES ('merge:acme/app', 'verified', now(), 'merge that repo when the check passes')")
        c2 = self.add("check again", kind="check", parent=i)
        m = self.start(c2, "--dry", ok=True).stdout
        self.assertIn("the board's rule for acme/app is `verified`", m); self.assertIn("merge that repo when the check passes", m)
        self.assertIn("merge the pull request yourself and then write the pass", m); self.assertNotIn("You do not merge", m)
        orphan = self.add("check of nothing", kind="check")
        r = self.start(orphan, ok=False); self.assertIn("no job to judge", r.stderr); self.assertEqual(self.state(orphan), "ready")

    def test_a_later_worker_is_told_what_the_board_holds(self):
        i = self.add(risky=1, attempts=1, rounds=1)
        m = self.start(i, "--dry", ok=True).stdout
        self.assertIn("This job is marked risky", m); self.assertIn("write your plan as a question", m); self.assertIn("with the kind 'plan'", m)
        self.sql("INSERT INTO questions(job, at, by, kind, text, answer, answered_at, answered_by) VALUES (:1, now(), 'j1-acme', 'plan', 'I will change the session cookie; ok?', 'Yes, but keep the old cookie for a week', now(), 'owner')", i)
        self.sql("INSERT INTO notes(job, at, by, text) VALUES (:1, now(), 'j1-acme', 'The cookie is set in auth/cookies.py'); INSERT INTO notes(job, at, by, text) VALUES (:1, now(), 'check', 'The check failed this (round 1). Old cookie is dropped at once')", i)
        self.add("cookie writer", parent=i, state="done", result="Writes both cookies", pr="https://example.test/pr/9"); self.add("cookie reader", parent=i, state="failed", result="Could not reproduce")
        m = self.start(i, "--dry", ok=True).stdout
        for want in ("Your plan was put to __OWNER__ and the answer is below", "I will change the session cookie; ok? -> answered by owner: Yes, but keep the old cookie for a week",
                     "j1-acme] The cookie is set in auth/cookies.py", "check] The check failed this (round 1). Old cookie is dropped at once", "started on this job 1 time(s) before you",
                     "the check has sent it back 1 time(s)", '#2 "cookie writer" done: Writes both cookies (https://example.test/pr/9)', '#3 "cookie reader" failed: Could not reproduce'):
            self.assertIn(want, m)
        self.assertNotIn("write your plan as a question", m)
        # a long history is cut to the newest notes, and says where the rest is
        for k in range(40): self.sql("INSERT INTO notes(job, at, by, text) VALUES (:1, now(), 'j1-acme', :2)", i, f"note {k} " + "x" * 300)
        m = self.start(i, "--dry", ok=True).stdout
        self.assertIn("note 39", m); self.assertNotIn("note 0 ", m); self.assertIn("SELECT at, by, text FROM notes WHERE job = 1", m)
        # a goal that looks like a placeholder stays as written
        k = self.add("odd goal", goal="Rename {id} to {worker} in the docs")
        self.assertIn("Goal: Rename {id} to {worker} in the docs", self.start(k, "--dry", ok=True).stdout)

    def installed(self, owner=None):
        """The tools as the installer leaves them: copies in ~/.local/bin, away from the repo, the owner's name filled in."""
        B = f"{self.H}/.local/bin"
        for n in ("team-worker", "team-jobs", "team-start", "teamlib.py", "office-floors"):
            with open(f"{JF.BIN}/{n}", encoding="utf-8") as f: text = f.read()
            JF.put(f"{B}/{n}", text.replace("__OWNER__", owner) if owner else text, 0o755)
        return f"{B}/team-worker"
    def test_the_floors_own_texts_else_the_repos_else_nothing_starts(self):
        i = self.add(); tw = self.installed(owner="Pat Owner")
        def start(*a): return subprocess.run([sys.executable, tw, "start", str(i), "--floor", self.D, *a], env={**self.env, "TEAM_JOBS_NOW": self.at()}, capture_output=True, text=True, timeout=60)
        r = start("--dry"); self.assertEqual(r.returncode, 1, r.stdout); self.assertIn("has no worker.md and the agent-office repo was not found", r.stderr)
        JF.put(f"{self.H}/.local/bin/.agent-office-repo", JF.ROOT + "\n")   # where the installer says the repo is
        r = start("--dry"); self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("A question for Pat Owner.", r.stdout, "the repo's text, with the owner's name"); self.assertNotIn("__OWNER__", r.stdout.split("first message:")[1])
        JF.put(f"{self.D}/worker.md", "Floor's own words for job {id} ({label}) on {worker}. Goal: {goal}\nLimits: {limits}\n{history}\n")
        r = start("--dry"); self.assertIn("Floor's own words for job 1 (fix login) on j1-acme. Goal: Users land", r.stdout); self.assertNotIn("A question for", r.stdout)
        os.remove(f"{self.D}/RULES.md"); os.remove(f"{self.H}/.local/bin/.agent-office-repo")
        r = start(); self.assertEqual(r.returncode, 1); self.assertIn("has no RULES.md", r.stderr)
        self.assertEqual(self.calls("run"), [], "no rules, no worker"); self.assertEqual(self.state(i), "ready"); self.assertEqual(self.runs(), [])

    def test_refused_when_not_ready_not_a_jobs_floor_or_the_name_is_taken(self):
        for st in ("draft", "running", "waiting", "checking", "approval", "done", "cancelled"):
            i = self.add(f"is {st}", state=st); r = self.start(i, ok=False); self.assertIn(f"job {i} is {st}: only a ready job gets a worker", r.stderr)
        r = self.start(999, ok=False); self.assertIn("no job 999", r.stderr)
        i = self.add()
        # a terminal with the job's name that this tool never started: left alone, live or finished
        self.term(self.name(i), "idle"); r = self.start(i, ok=False); self.assertIn("is still open, and it is not one this tool started", r.stderr)
        t = self.terms(); t[self.name(i)]["state"] = "finished"; self.save_terms(t)
        r = self.start(i, ok=False); self.assertIn("this tool did not start", r.stderr); self.assertIn(self.name(i), self.terms())
        self.assertEqual([c for c in self.calls() if c[0] in ("kill", "rm", "run")], []); self.assertEqual(self.state(i), "ready")
        # its own finished terminal (an earlier run of the job) gives the name back
        self.sql("INSERT INTO runs(job, worker, started_at, ended_at, ended_why) VALUES (:1, :2, now(), now(), 'vanished')", i, self.name(i))
        self.start(i, ok=True); self.assertEqual(self.calls("rm"), [["rm", self.name(i)]]); self.assertTrue(self.live(self.name(i)))
        r = self.start(i, ok=False); self.assertIn("is running", r.stderr)
        self.team.pop("mode"); self.save_team(); k = self.add("on a classic floor")
        r = self.start(k, ok=False); self.assertIn("is not a jobs floor", r.stderr)

    def test_starts_at_the_same_time_give_one_worker(self):
        i = self.add(); env = {**self.env, "TEAM_JOBS_NOW": self.at()}
        ps = [subprocess.Popen([sys.executable, f"{JF.BIN}/team-worker", "start", str(i), "--floor", self.D], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(6)]
        res = [(p.wait(timeout=120), p.communicate()[1]) for p in ps]
        self.assertEqual(sorted(rc for rc, _ in res), [0, 1, 1, 1, 1, 1], res)
        self.assertEqual(len(self.calls("run")), 1); self.assertEqual(len(self.runs(i)), 1); self.assertEqual(self.job(i)["attempts"], 1); self.assertEqual(len(self.temps()), 1)

    def test_a_start_that_fails_leaves_the_job_ready(self):
        i = self.add(); JF.put(f"{self.H}/hc.norun", "")
        r = self.start(i, ok=False); self.assertIn("its worker did not start (cannot start it); the job is ready again", r.stderr)
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["worker"]), ("ready", 0, ""))
        run, = self.runs(i); self.assertEqual(run["ended_why"], "not started"); self.assertIsNotNone(run["ended_at"])
        self.assertEqual(self.temps(), [], "nobody is listed for a session that never started")
        JF.put(f"{self.H}/hc.down", "")
        r = self.start(i, ok=False); self.assertIn("Herdr cannot be asked", r.stderr); self.assertEqual(len(self.runs(i)), 1)

    def test_a_queued_message_for_the_jobs_last_worker_is_not_typed_into_the_next(self):
        i = self.add(); os.makedirs(f"{self.H}/.omniloy-team/outbox")
        JF.put(f"{self.H}/.omniloy-team/outbox/j1-acme.jsonl", json.dumps({"ts": 1, "at": self.at(), "to": "j1-acme", "text": "Job 1 has used half of its limits", "source": "team-starter"}) + "\n")
        self.start(i, ok=True)
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-team/outbox/j1-acme.jsonl")); self.assertEqual(self.typed(), [])

    def test_help_and_bad_input(self):
        r = self.worker("--help", ok=True)
        for want in ("team-worker start <job id> [--floor DIR] [--dry]", "--append-system-prompt", "RULES.md"): self.assertIn(want, r.stdout)
        for bad, why in ((("stop", "1"), "not a command"), (("start",), "usage: team-worker start"), (("start", "one", "--floor", self.D), "usage: team-worker start"),
                         (("start", "1", "--floor"), "--floor needs a folder"), (("start", "1", "--force", "--floor", self.D), "takes no --force")):
            r = self.worker(*bad, ok=False); self.assertIn(why, r.stderr, bad); self.assertEqual(r.returncode, 1)
        self.assertEqual(self.calls("run"), [])


if __name__ == "__main__": unittest.main()
