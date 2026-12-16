#!/usr/bin/env python3
"""team-starter with a fake HOME, a fake Herdr, a fake clock and fake transcripts: no model anywhere.

  - a whole job: ready -> a worker is started -> the worker's own SQL says checking -> the starter adds the check job
    and starts it -> a pass verdict opens an approval question -> `approve` ends the job done; every run is recorded
  - a fail verdict sends the job back with the findings as a note and rounds + 1; the third fail asks the owner
  - a question makes the job wait and the answer makes it ready; a split parent is ready when its children end
  - a worker whose terminal is gone: the job is ready again, and the third time in a row the owner is asked
  - the ceiling and the day's budget hold; workers start oldest first
  - the limit messages go out once each (half, 80%, the limit), the stop comes five minutes later with a limit
    question, `Same again` gives the same again and `Cancel` cancels; spend is read from the transcript of the right
    account, helpers included
  - a `merge:` rule of `verified` skips the approval question; anything but `approve` sends the job back
  - cancelling stops the worker at once, and the check of a job that has moved on
  - --dry changes nothing; when Herdr cannot be asked nothing is done
  - temps.json gains and loses the worker entry; a hired temp's entry is never touched
  - the starter never ends a terminal it did not start, whatever the board says
  - the lead is asked for the day's summary and restarted with it once a day, only when idle, never when not running
  - the lead is told, once a pass, of each worker that ended and how, a worker that disappeared, went silent or sits
    on a prompt, each verdict and each new question; a lead that is not running is told nothing
  - an open question is also a request in For you (team-ask's store): an answer there reaches the board, an answer on
    the board answers the request, and one closed without an answer parks its job as a draft and tells nobody
  - a job with a `needs` row gets no worker and no check until the job it waits for has ended; two that wait for each
    other are untied
  - the lanes of a card with no open job are removed, each card once, only when nothing would be lost
Nothing live is touched: HOME and hc are fakes in a temporary folder."""
import json, os, signal, sqlite3, subprocess, sys, time, unittest
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jobsfloor as JF


class Starter(JF.Jobs):
    def rest(self, job, secs=120):
        """The worker has finished its turn: time passes and its terminal has been idle for most of it."""
        self.tick(secs); self.term(self.name(job), "idle", secs - 10)
    def check_of(self, job): return self.sql("SELECT id FROM jobs WHERE kind = 'check' AND parent = :1 ORDER BY id DESC", job)[0]["id"]
    def to_check(self, job, pr="https://example.test/acme/app/pull/4"):
        """The worker's own SQL: the change is ready to be judged. Then a pass: the check job is added and started."""
        self.sql("UPDATE jobs SET state = 'checking', pr = :1 WHERE id = :2", pr, job); self.rest(job); self.once()
        return self.check_of(job)
    def verdict(self, job, check, v, summary="Each claim holds", evidence="make e2e: 12 passed"):
        """The check's own SQL: one verdict, and its own job ended. Then a pass."""
        self.sql("INSERT INTO finished(job, at, verdict, summary, pr, commit_sha, evidence) VALUES (:1, now(), :2, :3, '', 'abc123', :4); UPDATE jobs SET state = 'done', result = :3 WHERE id = :5",
                 job, v, summary, evidence, check)
        self.rest(check); return self.once()
    def kills(self): return [c[-1] for c in self.calls("kill")]

    # ---------------------------------------------------------------- the life of a job
    def test_a_whole_job_from_ready_to_done(self):
        hired = {"herdrName": "dan2", "slug": "dan-dev-temp2", "name": "Dan 2 (temp)", "temp": True, "of": "dan", "ticket": "ACM-1", "state": "working", "hiredAt": "2026-03-01T09:00:00"}
        JF.put(f"{self.D}/temps.json", [hired])
        i = self.add(repo="acme/app")
        out = self.once(); self.assertIn("worker j1-acme started on claude", out)
        j = self.job(i); self.assertEqual((j["state"], j["worker"], j["attempts"]), ("running", "j1-acme", 1))
        cmd = self.runs_started()["j1-acme"]; self.assertNotIn("--agent", cmd); self.assertIn("Goal: Users land on the dashboard after signing in", cmd[-1])
        self.assertEqual(self.temps(), [hired, {"herdrName": "j1-acme", "slug": "job-1", "name": "fix login", "role": "worker", "temp": True, "worker": True, "job": 1, "kind": "work",
                                                "runtime": "claude", "state": "working", "hiredAt": "2026-03-02T10:00:00", "task": "Users land on the dashboard after signing in"}])
        self.once(); self.assertEqual(len(self.calls("run")), 1, "a running job is not started twice")
        # the worker says the change is ready; the starter closes its terminal, adds the check and starts it
        c = self.to_check(i)
        self.assertEqual(self.kills(), ["j1-acme"]); self.assertNotIn("j1-acme", self.terms())
        cj = self.job(c); self.assertEqual((cj["kind"], cj["parent"], cj["state"], cj["worker"], cj["created_by"], cj["pr"]), ("check", i, "running", "j2-acme", "starter", "https://example.test/acme/app/pull/4"))
        self.assertEqual(self.state(i), "checking"); self.assertEqual(self.job(i)["worker"], "")
        self.assertIn('You are the check on job 1 of the Acme floor: "fix login"', self.runs_started()["j2-acme"][-1])
        self.assertEqual([t["herdrName"] for t in self.temps()], ["dan2", "j2-acme"]); self.assertEqual(self.temps()[1]["kind"], "check")
        self.once(); self.assertEqual(len(self.sql("SELECT id FROM jobs WHERE kind = 'check'")), 1, "one open check is enough")
        # the check passes it: an approval question for the owner
        out = self.verdict(i, c, "pass"); self.assertIn("passed its check", out)
        self.assertEqual(self.state(i), "approval"); q, = self.questions(i)
        self.assertEqual((q["kind"], q["options"], q["by"], q["answer"]), ("approval", "approve", "starter", None)); self.assertIn("Each claim holds", q["text"]); self.assertIn("pull/4", q["text"])
        self.assertEqual(self.temps(), [hired], "the workers are gone, the hired temp is as it was")
        self.once(); self.assertEqual(self.state(i), "approval"); self.assertEqual(len(self.questions(i)), 1)
        # the owner approves in the office
        self.answer(q["id"], "approve"); self.tick(60); self.once()
        j = self.job(i); self.assertEqual((j["state"], j["result"], j["ended_at"], j["worker"]), ("done", "Approved by owner.", "2026-03-02T10:05:00", ""))
        self.assertEqual([(r["job"], r["worker"], r["ended_why"], bool(r["ended_at"]), r["runtime"]) for r in self.runs()],
                         [(1, "j1-acme", "checking", True, "claude"), (2, "j2-acme", "done", True, "claude")])
        self.assertEqual(self.job(i)["spent_s"], 120); self.assertEqual(len(self.calls("run")), 2)
        self.assertEqual(self.sql("SELECT key FROM meta WHERE key LIKE 'starter:%'"), [], "nothing of the starter's is left for an ended job")

    def test_a_fail_goes_back_with_a_note_and_the_third_asks_the_owner(self):
        i = self.add(); self.once()
        for n in (1, 2):
            c = self.to_check(i); out = self.verdict(i, c, "fail", f"Round {n}: the blank page still shows on Safari", "Safari 19: screenshot at evidence/safari.png")
            j = self.job(i); self.assertEqual((j["state"], j["rounds"], j["attempts"], j["worker"]), ("running", n, n + 1, "j1-acme"), out)
            self.assertIn(f"The check failed this (round {n}). Round {n}: the blank page still shows on Safari\nEvidence: Safari 19: screenshot at evidence/safari.png", self.notes(i))
            self.assertEqual(self.questions(i), [])
            self.assertIn(f"Round {n}: the blank page still shows on Safari", self.runs_started()["j1-acme"][-1], "the next worker reads the finding")
        c = self.to_check(i); self.verdict(i, c, "fail", "Round 3: still there")
        j = self.job(i); self.assertEqual((j["state"], j["rounds"], j["attempts"]), ("waiting", 3, 3)); q, = self.questions(i)
        self.assertEqual((q["kind"], q["options"]), ("question", "Try again|Cancel")); self.assertIn("failed \"fix login\" 3 times", q["text"]); self.assertIn("Round 3: still there", q["text"])
        self.once(); self.assertEqual(self.state(i), "waiting"); self.assertEqual(len(self.calls("run")), 6, "nobody works on it while the owner is asked")
        self.answer(q["id"], "Try again"); self.once()
        self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 4))
        self.assertEqual(len(self.sql("SELECT id FROM jobs WHERE kind = 'check'")), 3, "a new check each round")

    def test_a_question_makes_the_job_wait_and_the_answer_makes_it_ready(self):
        i = self.add(); self.once()
        self.sql("INSERT INTO questions(job, at, by, kind, text, options) VALUES (:1, now(), 'j1-acme', 'question', 'Keep the old cookie for a week?', 'Yes|No'); UPDATE jobs SET state = 'waiting' WHERE id = :1", i)
        self.rest(i); self.once()
        self.assertEqual(self.state(i), "waiting"); self.assertEqual(self.kills(), ["j1-acme"]); self.assertEqual(self.runs(i)[0]["ended_why"], "waiting"); self.assertEqual(self.temps(), [])
        self.tick(3600); self.once(); self.assertEqual(len(self.calls("run")), 1, "no worker waits for the owner")
        self.assertEqual(self.job(i)["spent_s"], 120, "waiting costs the job no time")
        self.answer(self.questions(i)[0]["id"], "Yes"); self.once()
        self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 2))
        self.assertIn("Keep the old cookie for a week? -> answered by owner: Yes", self.runs_started()["j1-acme"][-1])
        # a worker that wrote `waiting` before its question is not started again in between
        k = self.add("asks late"); self.once()
        self.sql("UPDATE jobs SET state = 'waiting' WHERE id = :1", k); self.once(); self.assertEqual(self.state(k), "ready", "nothing to wait for yet")
        self.sql("INSERT INTO questions(job, at, by, text) VALUES (:1, now(), 'j3-acme', 'Which region?')", k); self.rest(k); self.once()
        self.assertEqual(self.state(k), "waiting"); self.assertEqual(self.job(k)["attempts"], 1)

    def test_a_split_parent_is_ready_when_its_children_end(self):
        i = self.add("big sweep"); self.once()
        for n in ("north", "south"):
            self.sql("INSERT INTO jobs(label, goal, done_when, parent, created_at, created_by) VALUES (:1, :2, 'The slice is listed', :3, now(), 'j1-acme')", f"sweep {n}", f"Sweep the {n} half", i)
        self.sql("INSERT INTO notes(job, at, by, text) VALUES (:1, now(), 'j1-acme', 'Split by region; merge the two lists'); UPDATE jobs SET state = 'waiting' WHERE id = :1", i)
        self.rest(i); self.once()
        self.assertEqual([self.state(x) for x in (1, 2, 3)], ["waiting", "running", "running"], "the children run side by side")
        self.sql("UPDATE jobs SET state = 'done', result = 'north: 12 rows' WHERE id = 2"); self.rest(2); self.once()
        self.assertEqual(self.state(i), "waiting", "one piece is still open")
        self.sql("UPDATE jobs SET state = 'failed', result = 'south: the API is down' WHERE id = 3"); self.rest(3); self.once()
        self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 2)); m = self.runs_started()["j1-acme"][-1]
        for want in ('#2 "sweep north" done: north: 12 rows', '#3 "sweep south" failed: south: the API is down', "Split by region; merge the two lists"): self.assertIn(want, m)

    def test_a_pause_of_the_starter_is_not_charged_to_the_job(self):
        i = self.add(time_limit_s=1800); self.once(); self.tick(120); self.once()   # seen at work two minutes in
        self.gone("j1-acme"); self.tick(3600); out = self.once()   # the terminal went, and no pass ran for an hour
        self.assertIn("its worker j1-acme is gone; the job is ready again", out); self.assertNotIn("at its limit", out)
        r = self.runs(i)[0]; self.assertEqual((r["ended_why"], r["ended_at"]), ("vanished", self.at(3600)), "it ended when it was last seen")
        j = self.job(i); self.assertEqual((j["state"], j["attempts"]), ("running", 2), "started again, not sent to the owner as over its limit")
        self.assertLessEqual(j["spent_s"], 125); self.assertEqual(self.questions(i), [])

    def test_a_vanished_terminal_puts_the_job_back_and_the_third_time_asks(self):
        i = self.add(); self.once()
        self.gone("j1-acme"); self.once(); self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 1), "just started: Herdr may not list it yet")
        self.tick(60); out = self.once(); self.assertIn("its worker j1-acme is gone; the job is ready again", out)
        self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 2), "ready again, and started again in the same pass")
        self.assertEqual(self.runs(i)[0]["ended_why"], "vanished"); self.assertEqual(self.kills(), [], "nothing to end")
        t = self.terms(); t["j1-acme"]["state"] = "finished"; self.save_terms(t)   # its program ended by itself
        self.tick(60); self.once(); self.assertEqual(self.job(i)["attempts"], 3); self.assertIn(["rm", "j1-acme"], self.calls("rm"))
        self.gone("j1-acme"); self.tick(60); self.once()
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["worker"]), ("waiting", 3, "")); q, = self.questions(i)
        self.assertEqual(q["options"], "Try again|Cancel"); self.assertIn("disappeared 3 times in a row", q["text"]); self.assertEqual(self.temps(), [])
        self.assertEqual([r["ended_why"] for r in self.runs(i)], ["vanished"] * 3)
        self.answer(q["id"], "Try again"); self.once(); self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 4))
        # running on the board with nobody on it at all
        k = self.add("left running", state="running", worker="j9-acme"); self.once()
        self.assertEqual((self.state(k), self.job(k)["worker"]), ("running", self.name(k)), "put back, then started properly")

    def test_a_worker_that_cannot_be_started_is_a_question_the_third_time(self):
        i = self.add(runtime="gemini")
        for n in (1, 2): self.assertIn("no worker", self.once()); self.assertEqual(self.state(i), "ready")
        self.once(); self.assertEqual(self.state(i), "waiting"); q, = self.questions(i)
        self.assertIn("could not be started 3 times in a row", q["text"]); self.assertIn("has no runtime 'gemini'", q["text"])
        self.assertIn("has no runtime 'gemini'", self.problems()[0]); self.assertEqual(self.calls("run"), [])

    # ---------------------------------------------------------------- ceilings
    def test_the_ceiling_holds_and_the_oldest_start_first(self):
        self.team["jobs"]["ceiling"] = 2; self.save_team()
        a, b, c = self.add("newest", created_at=self.at(10)), self.add("middle", created_at=self.at(20)), self.add("oldest", created_at=self.at(30))
        out = self.once(); self.assertIn("2 workers are open (the ceiling)", out)
        self.assertEqual([self.state(x) for x in (a, b, c)], ["ready", "running", "running"])
        self.once(); self.assertEqual(self.state(a), "ready"); self.assertEqual(len(self.calls("run")), 2)
        self.sql("UPDATE jobs SET state = 'done', result = 'ok' WHERE id = :1", c); self.tick(30); self.once()
        self.assertEqual(self.state(a), "ready", "its terminal is still open: it counts until it is closed")
        self.rest(c); self.once(); self.assertEqual(self.state(a), "running")

    def test_a_floor_has_no_days_cap_unless_it_sets_one(self):
        self.team["jobs"].pop("dailyBudgetUsd", None); self.save_team()
        a = self.add("first"); self.once(); self.spend(self.runs(a)[0], 900)
        b = self.add("second"); out = self.once()
        self.assertEqual(self.state(b), "running", out); self.assertNotIn("budget", out); self.assertEqual([p for p in self.problems() if "budget" in p], [])

    def test_the_days_budget_holds_and_is_said_once(self):
        self.team["jobs"]["dailyBudgetUsd"] = 5; self.save_team()
        a = self.add("first"); self.once(); self.spend(self.runs(a)[0], 6.25)
        b = self.add("second"); out = self.once()
        self.assertIn("the day's budget is used up ($6.25 of $5.00)", out); self.assertEqual(self.state(b), "ready")
        self.once(); self.once()
        said = [p for p in self.problems() if "day's budget" in p]; self.assertEqual(len(said), 1, self.problems()); self.assertIn("$6.25 of $5.00", said[0])
        self.assertEqual(len(self.calls("run")), 1); self.assertEqual(self.state(a), "running", "what runs is not stopped by the budget")
        self.tick(86400); self.once(); self.assertEqual(self.state(b), "running", "a new day")

    # ---------------------------------------------------------------- limits
    def test_the_limit_messages_go_out_once_each_and_the_stop_comes_after_the_grace(self):
        i = self.add(time_limit_s=1000); self.once(); w = "j1-acme"
        self.assertIn("16 min of work for the whole job", self.runs_started()[w][-1]); self.assertIn("There is no limit on what the job spends", self.runs_started()[w][-1])
        self.tick(400); self.once(); self.assertEqual(self.typed(w), [])
        self.tick(100); self.once(); self.once()
        self.assertEqual(len(self.typed(w)), 1); self.assertIn("Job 1 has used half of its time: 8 min of 16 min.", self.typed(w)[0]); self.assertNotIn("$", self.typed(w)[0])
        self.tick(300); self.once(); self.once()
        self.assertEqual(len(self.typed(w)), 2); self.assertIn("has used 80% of its time: 13 min of 16 min", self.typed(w)[1])
        self.tick(200); self.once(); self.once()
        self.assertEqual(len(self.typed(w)), 3); self.assertIn("has used all of its time: 16 min of 16 min", self.typed(w)[2]); self.assertIn("In five minutes this session is stopped", self.typed(w)[2])
        self.tick(299); self.once(); self.assertEqual(self.state(i), "running"); self.assertTrue(self.live(w)); self.assertEqual(self.kills(), [])
        self.tick(1); out = self.once(); self.assertIn("stopped at its time limit", out)
        self.assertEqual(self.kills(), [w]); self.assertNotIn(w, self.terms())
        j = self.job(i); self.assertEqual((j["state"], j["worker"], j["spent_s"]), ("waiting", "", 1300)); q, = self.questions(i)
        self.assertEqual((q["kind"], q["options"]), ("limit", "Same again|Cancel")); self.assertIn("21 min of 16 min", q["text"])
        self.assertEqual(self.runs(i)[0]["ended_why"], "limit"); self.assertEqual(len(self.typed(w)), 3); self.assertEqual(self.temps(), [])
        self.once(); self.assertEqual(len(self.questions(i)), 1); self.assertEqual(len(self.calls("run")), 1)
        # the same again, on top of what it has used; the next worker is not told "half" a second time
        self.answer(q["id"], "Same again"); self.once()
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["time_limit_s"]), ("running", 2, 2300))
        self.assertIn("38 min of work", self.runs_started()[w][-1]); self.assertIn("so far it has used 21 min", self.runs_started()[w][-1])
        self.tick(100); self.once(); self.assertEqual(len(self.typed(w)), 3)
        self.tick(500); self.once(); self.assertEqual(len(self.typed(w)), 4); self.assertIn("80%", self.typed(w)[3])

    def test_cancel_on_a_limit_question_cancels_the_job(self):
        i = self.add(time_limit_s=100); self.once(); self.tick(100); self.once(); self.tick(300); self.once()
        q, = self.questions(i, open_only=True); self.answer(q["id"], "cancel"); out = self.once()
        j = self.job(i); self.assertEqual(j["state"], "cancelled", out); self.assertIn("Cancelled by owner", j["result"]); self.assertEqual(len(self.calls("run")), 1)
        # a job already at its limit gets the question, not a worker
        k = self.add("used up")
        self.sql("INSERT INTO runs(job, worker, started_at, ended_at, ended_why) VALUES (:1, :2, :3, :4, 'checking')", k, self.name(k), self.at(8000), self.at(100))
        self.once(); self.assertEqual(self.state(k), "waiting"); q, = self.questions(k)
        self.assertEqual(q["kind"], "limit"); self.assertIn("at its time limit before its next worker starts", q["text"]); self.assertEqual(len(self.calls("run")), 1)

    def test_no_amount_spent_stops_a_job_or_asks_anyone(self):
        i = self.add("costs a fortune"); self.once(); r, = self.runs()
        self.spend(r, 950.0); self.tick(120); out = self.once()
        j = self.job(i); self.assertEqual((j["state"], j["spent_usd"]), ("running", 950.0)); self.assertEqual(self.typed("j1-acme"), [])
        self.assertEqual(self.questions(i), []); self.assertNotIn("limit", out); self.assertNotIn("spend_limit_usd", " ".join(j.keys()))
        self.assertNotIn("spend_limit_usd", open(f"{JF.ROOT}/teams/jobs/team.json").read(), "a new floor is not given a money limit either")

    def test_spend_is_read_from_the_sessions_transcript_on_its_own_account(self):
        a, b, c = self.add("on the first account"), self.add("on the second", runtime="claude-b"), self.add("not claude", runtime="codex")
        self.once(); ra, rb, rc = self.runs()
        self.spend(ra, 5.5); self.spend(rb, 3.0, cfg=self.cc2); self.tick(60); self.once()
        self.assertEqual([self.job(x)["spent_usd"] for x in (a, b, c)], [5.5, 3.0, 0]); self.assertEqual([r["spent_usd"] for r in self.runs()], [5.5, 3.0, 0])
        self.assertEqual(self.typed("j1-acme"), [], "what a job spends is counted; nobody is told about it")
        self.assertEqual(self.typed("j2-acme"), []); self.assertEqual(self.job(a)["spent_s"], 60)
        self.spend(ra, 6.0, helper=2.5); self.tick(60); self.once()   # its helpers' own transcripts count
        self.assertEqual(self.job(a)["spent_usd"], 8.5); self.assertEqual(self.typed("j1-acme"), [])
        self.assertIn("workers have spent $11.50 today", self.jobs("ls", "--floor", self.D).stdout)
        out = self.starter("status", ok=True).stdout
        self.assertIn("not running, but passes are being made", out)   # `once` made one a moment ago: the jobs do move, and status says so
        os.utime(f"{self.H}/.omniloy-team/starter.pass.lock", (time.time() - 900,) * 2); out = self.starter("status", ok=True).stdout
        for want in ("NOT RUNNING (the last pass was 15 min ago)", "Acme (~/.omniloy-acme): 3 of 12 workers open; spent today by workers $11.50 of $150.00; 3 running", "j1-acme", "2 min of 2 h, $8.50 spent"):
            self.assertIn(want, out.replace(self.H, "~"))

    def test_an_idle_worker_is_reminded_once_and_a_stuck_one_is_a_problem(self):
        a, b = self.add("stops early"), self.add("on a menu"); self.once()
        self.tick(700); self.term("j1-acme", "idle", 650); self.term("j2-acme", "blocked", 650); self.once(); self.tick(60); self.once()
        self.assertEqual(len(self.typed("j1-acme")), 1); self.assertIn("job 1 is still marked running on the board", self.typed("j1-acme")[0])
        self.assertEqual(self.typed("j2-acme"), []); p, = self.problems(); self.assertIn("j2-acme has had a question on its screen", p)
        self.assertEqual([self.state(a), self.state(b)], ["running", "running"]); self.assertEqual(self.kills(), [])

    # ---------------------------------------------------------------- approval
    def test_a_verified_merge_rule_skips_the_approval_question(self):
        self.sql("INSERT INTO rules(key, value, at, said) VALUES ('merge:acme/app', 'verified', now(), 'merge that repo when the check passes')")
        i, other = self.add(repo="acme/app"), self.add("other repo", repo="acme/site"); self.once()
        c = self.to_check(i); self.assertIn("merge the pull request yourself", self.runs_started()[self.name(c)][-1])
        c2 = self.to_check(other); self.assertIn("You do not merge", self.runs_started()[self.name(c2)][-1])
        self.verdict(i, c, "pass"); self.verdict(other, c2, "pass")
        j = self.job(i); self.assertEqual(j["state"], "done"); self.assertIn("Check passed: Each claim holds", j["result"]); self.assertEqual(self.questions(i), [])
        self.assertTrue(any("merge:acme/app is `verified`" in n for n in self.notes(i)))
        self.assertEqual(self.state(other), "approval", "the rule is for that repo and nothing wider"); self.assertEqual(len(self.questions(other)), 1)

    def test_anything_but_approve_sends_the_job_back_with_the_answer(self):
        i = self.add(); self.once(); c = self.to_check(i); self.verdict(i, c, "pass")
        q, = self.questions(i); self.answer(q["id"], "The button is still blue"); self.once()
        j = self.job(i); self.assertEqual((j["state"], j["attempts"], j["rounds"]), ("running", 2, 0)); self.assertIn("Not approved. The answer: The button is still blue", self.notes(i))
        # the next round asks again: the old answer does not count for it
        c = self.to_check(i); self.verdict(i, c, "pass"); self.once()
        self.assertEqual(self.state(i), "approval"); self.assertEqual([q["answer"] for q in self.questions(i)], ["The button is still blue", None])
        self.answer(self.questions(i)[1]["id"], " Approve "); self.once(); self.assertEqual(self.state(i), "done")

    def test_checks_that_give_no_verdict(self):
        i = self.add(); self.once(); c1 = self.to_check(i)
        self.sql("UPDATE jobs SET state = 'done', result = 'looked fine' WHERE id = :1", c1); self.rest(c1); self.once()
        c2 = self.check_of(i); self.assertNotEqual(c2, c1, "a check that ended with no verdict: another one"); self.assertEqual(self.state(i), "checking")
        self.sql("UPDATE jobs SET state = 'failed', result = 'could not run it' WHERE id = :1", c2); self.rest(c2); self.once()
        c3 = self.check_of(i); self.sql("UPDATE jobs SET state = 'done' WHERE id = :1", c3); self.rest(c3); self.once()
        self.assertEqual(self.state(i), "waiting"); q, = self.questions(i); self.assertIn("3 checks of \"fix login\" in a row ended without a verdict", q["text"])
        self.assertEqual(len(self.sql("SELECT id FROM jobs WHERE kind = 'check'")), 3)
        # a verdict written by anyone while no check has ended is not taken
        k = self.add("self approved"); self.once(); ck = self.to_check(k)
        self.sql("INSERT INTO finished(job, at, verdict, summary) VALUES (:1, now(), 'pass', 'trust me')", k); self.once()
        self.assertEqual(self.state(k), "checking", "its check is still at work")

    # ---------------------------------------------------------------- cancel
    def test_cancelling_stops_the_worker_at_once(self):
        i = self.add(); self.once(); self.assertTrue(self.live("j1-acme"))
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", i); out = self.once()   # the terminal is still working
        self.assertIn("its worker j1-acme was closed", out); self.assertEqual(self.kills(), ["j1-acme"]); self.assertIn(["rm", "j1-acme"], self.calls("rm"))
        j = self.job(i); self.assertEqual((j["state"], j["worker"], j["ended_at"]), ("cancelled", "", "2026-03-02T10:00:00"))
        self.assertEqual(self.runs(i)[0]["ended_why"], "cancelled"); self.assertEqual(self.temps(), [])
        self.once(); self.assertEqual(len(self.calls("run")), 1)
        # a job cancelled while it is being checked: its check is cancelled and stopped too
        k = self.add("being checked"); self.once(); c = self.to_check(k)
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", k); self.once(); self.once()
        self.assertEqual(self.state(c), "cancelled"); self.assertIn(self.name(c), self.kills()); self.assertEqual(self.temps(), [])

    def test_a_terminal_that_will_not_end_stays_tracked(self):
        i = self.add(); self.once(); JF.put(f"{self.H}/hc.nokill", "")
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", i); out = self.once()
        self.assertIn("did not end; trying again next pass", out); self.assertIsNone(self.runs(i)[0]["ended_at"]); self.assertEqual(len(self.temps()), 1, "still in the office: it is still there")
        os.remove(f"{self.H}/hc.nokill"); self.once(); self.assertIsNotNone(self.runs(i)[0]["ended_at"]); self.assertEqual(self.temps(), [])

    # ---------------------------------------------------------------- nothing it should not touch
    def dump(self):
        db = sqlite3.connect(f"{self.D}/jobs.db"); rows = list(db.iterdump()); db.close()
        files = {}
        for root in (self.D, f"{self.H}/.omniloy-team"):
            for d, _, fs in os.walk(root):
                for f in fs:
                    if not f.startswith("jobs.db"):
                        with open(os.path.join(d, f), "rb") as h: files[os.path.join(d, f)] = h.read()
        return rows, files, self.terms(), [c for c in self.calls() if c[0] != "ls"], self.typed()
    def test_dry_changes_nothing(self):
        self.team["jobs"]["leadRestartAt"] = "09:00"; self.save_team(); self.not_the_first_day()
        a, b, c = self.add("runs past its limit", time_limit_s=100), self.add("gets cancelled"), self.add("is approved")
        self.once(); self.tick(200); self.once(); self.tick(400)                       # a: told of the limit, due to be stopped
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", b)                # b: its worker is to be stopped
        self.sql("UPDATE jobs SET state = 'checking' WHERE id = :1", c); self.term(self.name(c), "idle", 300)   # c: to be closed and checked
        d = self.add("up next"); e = self.add("waits no more", state="waiting"); f = self.add("in approval", state="approval")
        g = self.add("has a question", state="ready"); self.sql("INSERT INTO questions(job, at, by, text) VALUES (:1, now(), 'x', 'Well?')", g)
        JF.put(f"{self.D}/temps.json", self.temps() + [{"herdrName": "dan2", "temp": True, "of": "dan"}]); self.term("lea", "idle", 600)
        before = self.dump()
        out = self.once("--dry")
        self.assertEqual(self.dump(), before, "no row, no file, no terminal, no message")
        for want in ("dry: end the terminal j1-acme", 'dry: job 1 "runs past its limit": stopped at its time limit', 'dry: job 2 "gets cancelled" is cancelled: its worker j2-acme was closed',
                     'dry: job 3 "is approved" is to be checked', 'dry: start the worker j4-acme for job 4 "up next"', 'dry: job 5 "waits no more" has its answers', "dry: tell lea: It is time for your daily restart",
                     'dry: job 7 "has a question" still has an open question'):
            self.assertIn(want, out)
        self.once(); self.assertNotEqual(self.dump(), before, "the same pass for real does all of it")
        self.assertEqual(sorted(self.kills()), ["j1-acme", "j2-acme", "j3-acme"])

    def test_nothing_is_done_when_herdr_cannot_be_asked(self):
        i = self.add(); self.once(); k = self.add("next"); self.tick(600); JF.put(f"{self.H}/hc.down", "")
        r = self.starter("once"); self.assertEqual(r.returncode, 1); self.assertIn("Herdr cannot be asked", r.stdout)
        self.assertEqual((self.state(i), self.state(k)), ("running", "ready"), "not seeing a terminal is not the same as it being gone")
        self.assertEqual(len(self.runs()), 1); self.assertIsNone(self.runs()[0]["ended_at"]); self.assertEqual(len(self.temps()), 1)

    def test_it_never_ends_a_terminal_it_did_not_start(self):
        a, b, c = self.add("cancelled one", state="cancelled"), self.add("cancelled two", state="cancelled"), self.add("cancelled three", state="cancelled")
        for name in ("lea", "j77-acme", "j2-biz", "j9-acme", "dan2"): self.term(name, "idle", 9999)
        JF.put(f"{self.H}/.omniloy-team/outbox/lea.jsonl", json.dumps({"ts": 1, "at": self.at(), "to": "lea", "text": "an answer for Lea", "source": "team-ask"}) + "\n") if os.makedirs(f"{self.H}/.omniloy-team/outbox", exist_ok=True) is None else None
        t = self.terms(); t["lea"]["status"] = {"state": "blocked"}; self.save_terms(t)   # on a menu: her message waits
        # the board says these terminals are workers of cancelled jobs; none of them has a name this floor gives that job
        for job, name in ((a, "lea"), (b, "j2-biz"), (c, "j9-acme")):
            self.sql("INSERT INTO runs(job, worker, started_at) VALUES (:1, :2, :3)", job, name, self.at(900))
        JF.put(f"{self.D}/temps.json", [{"herdrName": "dan2", "temp": True, "of": "dan", "state": "done"}])
        out = self.once(); self.tick(900); self.once()
        self.assertEqual(self.calls("kill"), []); self.assertEqual(self.calls("rm"), [])
        for name in ("lea", "j77-acme", "j2-biz", "j9-acme", "dan2"): self.assertTrue(self.live(name), name)
        self.assertIn("is not this floor's for job 1: closed on the board, the terminal left alone", out)
        self.assertEqual([r["ended_why"] for r in self.runs()], ["not this floor's name"] * 3)
        self.assertTrue(os.path.exists(f"{self.H}/.omniloy-team/outbox/lea.jsonl"), "a person's queued messages are not dropped")
        self.assertEqual(self.temps(), [{"herdrName": "dan2", "temp": True, "of": "dan", "state": "done"}])

    def test_temps_json_follows_the_workers_and_leaves_the_rest(self):
        hired = [{"herdrName": "dan2", "temp": True, "of": "dan", "state": "working", "harness": {"claude": {"model": "x"}}}, {"herdrName": "vera2", "temp": True, "of": "vera", "state": "leaving"}]
        stale = {"herdrName": "j40-acme", "worker": True, "temp": True, "job": 40, "name": "left over", "hiredAt": "2026-03-01T08:00:00"}
        JF.put(f"{self.D}/temps.json", [hired[0], stale, hired[1]])
        a, b = self.add("one"), self.add("two"); self.once()
        self.assertEqual([t["herdrName"] for t in self.temps()], ["dan2", "vera2", "j1-acme", "j2-acme"], "a worker entry with no worker behind it goes")
        self.assertEqual(self.temps()[:2], hired)
        self.sql("UPDATE jobs SET state = 'done', result = 'ok' WHERE id = :1", a); self.rest(a); self.once()
        self.assertEqual([t["herdrName"] for t in self.temps()], ["dan2", "vera2", "j2-acme"]); self.assertEqual(self.temps()[:2], hired)
        JF.put(f"{self.D}/temps.json", "{ not json"); self.tick(60); r = self.starter("once", ok=True)
        with open(f"{self.D}/temps.json") as f: self.assertEqual(f.read(), "{ not json", "a file that cannot be read is never replaced")

    # ---------------------------------------------------------------- the lead
    def lead_runs(self): return [c for c in self.calls("run") if c[c.index("--name") + 1] == "lea"]
    def not_the_first_day(self): self.sql("INSERT OR REPLACE INTO meta(key, value) VALUES ('starter:lead', :1)", '{"day": "2026-01-01", "done": true}')
    def test_on_the_floors_first_day_the_lead_is_not_restarted(self):
        self.team["jobs"]["leadRestartAt"] = "09:00"; self.save_team()
        self.term("lea", "idle", 300); self.once(); self.tick(60); self.term("lea", "idle", 360); self.once()
        self.assertEqual((self.typed("lea"), self.lead_runs()), ([], []), "a lead that has only just begun has no day to sum up")
        self.tick(86400); self.term("lea", "idle", 300); self.once(); ask, = self.typed("lea"); self.assertIn("It is time for your daily restart", ask)
    def test_the_lead_is_asked_for_the_days_summary_and_restarted_with_it(self):
        self.team["jobs"]["leadRestartAt"] = "09:00"; self.save_team(); self.not_the_first_day()
        self.once(); self.assertEqual(self.typed(), [], "a lead that is not running is not asked, and never started"); self.assertEqual(self.calls("run"), [])
        self.term("lea", "working"); self.once(); self.assertEqual(self.typed("lea"), [], "at work: later")
        self.term("lea", "idle", 30); self.once(); self.assertEqual(self.typed("lea"), [], "only just stopped")
        self.term("lea", "idle", 300); self.once(); self.once()
        ask, = self.typed("lea"); self.assertIn("Write the summary of 2026-03-01 into the board's `days` table", ask)
        self.assertIn("INSERT OR REPLACE INTO days(day, summary, at, by) VALUES ('2026-03-01', :1, now(), 'lea')", ask)
        self.tick(120); self.once(); self.assertEqual(self.lead_runs(), [], "no summary yet")
        self.sql("INSERT OR REPLACE INTO days(day, summary, at, by) VALUES ('2026-03-01', :1, now(), 'lea')", "Login fix shipped; the export job waits for the owner")
        self.term("lea", "working"); self.once(); self.assertEqual(self.lead_runs(), [], "still writing")
        self.tick(120); self.term("lea", "idle", 100); out = self.once(); self.assertIn("restarted lea for the day", out)
        run, = self.lead_runs(); cmd = run[run.index("--") + 1:]
        self.assertIn("lea", self.kills()); self.assertIn("--session-id", cmd); self.assertNotIn("--resume", cmd); self.assertIn("lea-lead", cmd, "the lead keeps its persona")
        self.assertIn("Your summary of 2026-03-01, as you wrote it on the board:\n\nLogin fix shipped; the export job waits for the owner", cmd[-1])
        self.term("lea", "idle", 300); self.tick(3600); self.once(); self.assertEqual(len(self.lead_runs()), 1); self.assertEqual(len(self.typed("lea")), 1, "once a day")
        self.tick(86400); self.term("lea", "idle", 300); self.once()
        self.assertEqual(len(self.typed("lea")), 2); self.assertIn("summary of 2026-03-02", self.typed("lea")[1])
        self.assertEqual(self.sql("SELECT day FROM days ORDER BY day"), [{"day": "2026-03-01"}], "every day's summary stays")

    def test_a_lead_that_writes_no_summary_is_restarted_anyway_and_it_is_said(self):
        self.team["jobs"]["leadRestartAt"] = "09:00"; self.save_team(); self.not_the_first_day()
        self.sql("INSERT INTO days(day, summary, at, by) VALUES ('2026-02-27', 'Friday: two jobs open', '2026-02-28T05:00:00', 'lea')")
        self.term("lea", "idle", 300); self.once(); self.tick(600); self.term("lea", "idle", 600); self.once(); self.assertEqual(self.lead_runs(), [])
        self.tick(301); self.term("lea", "idle", 900); self.once()
        run, = self.lead_runs(); first = run[-1]
        self.assertIn("No summary of 2026-03-01 was written before this restart; the last one on the board is of 2026-02-27:\n\nFriday: two jobs open", first)
        self.assertIn("lea did not write the summary of 2026-03-01 within 15 min", self.problems()[0])
        self.once(); self.assertEqual(len(self.lead_runs()), 1)
        self.team["jobs"]["leadRestartAt"] = "23:30"; self.save_team(); self.tick(86400); self.term("lea", "idle", 900); self.once()
        self.assertEqual(len(self.typed("lea")), 1, "not yet that time today")

    # ---------------------------------------------------------------- the lead hears what happens
    def news(self): return [t for t in self.typed("lea") if t.startswith("Board news from the starter")]
    def test_the_lead_is_told_when_a_worker_ends_and_how(self):
        i = self.add(); self.once()
        self.sql("UPDATE jobs SET state = 'failed', result = 'The sign-in service has no test account' WHERE id = :1", i); self.rest(i); self.once()
        self.assertEqual(self.typed("lea"), [], "a lead that is not running is told nothing, and nothing is queued for it")
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-team/outbox/lea.jsonl"))
        self.term("lea", "idle", 300)
        k = self.add("export dates"); self.once(); self.assertEqual(self.news(), [], "a start is not news")
        self.sql("UPDATE jobs SET state = 'failed', result = 'The export has no date to show' WHERE id = :1", k); self.rest(k); self.once()
        n, = self.news(); self.assertIn('- job 2 "export dates": its worker has ended and the job is failed: The export has no date to show', n); self.assertIn("Nothing to answer", n)
        # a worker that disappears, and a verdict
        g = self.add("gone twice"); self.once(); self.tick(60); self.gone(self.name(g)); self.once()
        self.assertIn('job 3 "gone twice": its worker disappeared while the job was still running (its terminal closed; time 1 in a row). A new worker starts on it.', self.news()[-1])
        c = self.to_check(g); self.assertIn('job 3 "gone twice": its worker has ended and the job is checking: a check judges it next', self.news()[-1])
        self.verdict(g, c, "fail", "The blank page still shows"); last = self.news()[-1]
        self.assertIn('job 3 "gone twice" failed its check (round 1); it is ready again with the findings as a note. The finding: The blank page still shows', last)
        self.assertNotIn("check gone", last, "a check that left its verdict is told once, by the verdict")
        # one message a pass, however much happened
        a, b = self.add("one"), self.add("two"); self.once(); before = len(self.news())
        for x in (a, b): self.sql("UPDATE jobs SET state = 'done', result = 'listed' WHERE id = :1", x); self.rest(x, 60)
        self.tick(60); self.once(); self.assertEqual(len(self.news()), before + 1); self.assertEqual(self.news()[-1].count("its worker has ended and the job is done: listed"), 2)

    def test_a_worker_that_goes_silent_or_sits_on_a_prompt_is_said_to_the_lead(self):
        self.term("lea", "idle", 300); i = self.add(); self.once()
        self.tick(700); self.term(self.name(i), "idle", 650); self.once()
        self.assertIn("stopped 10 min ago without saying on the board where the job stands; it was reminded once", self.news()[-1]); n = len(self.news())
        self.tick(60); self.term(self.name(i), "idle", 710); self.once(); self.assertEqual(len(self.news()), n, "said once")
        k = self.add("needs login"); self.once(); self.tick(700); self.term(self.name(k), "blocked", 650); self.once()
        self.assertIn("has had a question on its screen for 10 min and nobody answers there", self.news()[-1])

    # ---------------------------------------------------------------- questions reach the owner as requests
    def ask_on(self, job, text="Keep the old cookie for a week?", options="Yes|No"):
        """The worker's own SQL: a question, and its job waits. Then a pass. The question's id."""
        self.sql("INSERT INTO questions(job, at, by, kind, text, options) VALUES (:1, now(), :2, 'question', :3, :4); UPDATE jobs SET state = 'waiting' WHERE id = :1", job, self.name(job), text, options)
        self.rest(job); self.once(); return self.questions(job)[-1]["id"]
    def test_a_question_is_a_request_in_for_you_and_its_answer_there_reaches_the_board(self):
        self.term("lea", "idle", 300); i = self.add(); self.once(); q = self.ask_on(i)
        r, = self.requests()
        self.assertEqual((r["from"], r["to"], r["kind"], r["status"], r["options"]), ("lea", "__OWNER_ID__", "request", "open", ["Yes", "No"]))
        self.assertEqual(r["title"], "fix login: Keep the old cookie for a week?"); self.assertIn(f"(Question {q} on the Acme board, job 1 \"fix login\". Answering here answers it on the board.)", r["body"])
        self.assertIn(f'a question for __OWNER__ on job 1 "fix login" (question {q}, in For you as request #{r["id"]}): Keep the old cookie for a week? [Yes | No]', self.news()[-1])
        self.once(); self.assertEqual(len(self.requests()), 1, "one request per question")
        # answered in For you: the starter writes it on the question and the job goes on
        self.ask("answer", str(r["id"]), "Yes", "--as", "__OWNER_ID__", ok=True); self.once()
        got = self.questions(i)[0]; self.assertEqual((got["answer"], got["answered_by"]), ("Yes", "__OWNER_ID__"))
        self.assertEqual((self.state(i), self.job(i)["attempts"]), ("running", 2)); self.assertIn("-> answered by __OWNER_ID__: Yes", self.runs_started()["j1-acme"][-1])
        self.assertEqual(self.sql("SELECT key FROM meta WHERE key LIKE 'starter:q:%'"), [])
        # answered on the Board: its request is answered too, with the same words
        q2 = self.ask_on(i, "Which region first?", "North|South"); r2 = self.requests()[-1]; self.assertEqual(r2["status"], "open")
        self.answer(q2, "South"); self.once(); r2 = [x for x in self.requests() if x["id"] == r2["id"]][0]
        self.assertEqual((r2["status"], r2["answer"]), ("answered", "South")); self.assertEqual(self.job(i)["attempts"], 3)
        # an approval has one button; a job that ends takes its open request with it
        c = self.to_check(i); self.verdict(i, c, "pass"); r3 = self.requests()[-1]
        self.assertEqual((r3["options"], r3["status"]), (["approve"], "open")); self.assertIn("Answer `approve` to approve", r3["body"])
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", i); self.once()
        self.assertEqual([x for x in self.requests() if x["id"] == r3["id"]][0]["status"], "cancelled")

    def test_a_question_closed_without_an_answer_parks_the_job_and_nobody_is_told(self):
        self.term("lea", "idle", 300); i = self.add(); self.once(); q = self.ask_on(i); r, = self.requests(); said = len(self.typed())
        self.answer(q, ""); out = self.once()   # closed on the Board
        self.assertIn("a question was closed without an answer; parked as a draft", out); self.assertEqual(self.state(i), "draft")
        self.assertIn('owner closed a question without answering it ("Keep the old cookie for a week?"): the job is parked as a draft. Set it to ready when it should go on.', self.notes(i))
        self.assertEqual(self.requests()[0]["status"], "cancelled"); self.assertEqual(len(self.typed()), said, "no message to anyone")
        self.tick(600); self.once(); self.assertEqual((self.state(i), len(self.calls("run"))), ("draft", 1), "a draft is left alone")
        self.sql("UPDATE jobs SET state = 'ready' WHERE id = :1", i); self.once(); self.assertEqual(self.job(i)["attempts"], 2)
        self.assertIn("-> closed by owner without an answer", self.runs_started()["j1-acme"][-1])
        # closed in For you: the same, the other way round
        q2 = self.ask_on(i, "Which region first?", "North|South"); r2 = self.requests()[-1]; said = len(self.typed())
        self.ask("cancel", str(r2["id"]), "--as", "__OWNER_ID__", ok=True); self.once()
        self.assertEqual(self.questions(i)[-1]["answer"], ""); self.assertEqual(self.state(i), "draft"); self.assertEqual(len(self.typed()), said)
        # an approval closed: parked, not sent back to be reworked
        k = self.add("export dates"); self.once(); c = self.to_check(k); self.verdict(k, c, "pass"); qa = self.questions(k)[0]["id"]
        self.answer(qa, ""); self.once(); self.assertEqual((self.state(k), self.job(k)["attempts"]), ("draft", 1))
        # a check's own question closed: the job it judges is parked and the check is cancelled
        m = self.add("third"); self.once(); c = self.to_check(m); qc = self.ask_on(c, "Which browser counts?", "Safari|Chrome")
        self.answer(qc, ""); self.once(); self.assertEqual((self.state(m), self.state(c)), ("draft", "cancelled"))

    def test_a_close_on_the_board_after_an_answer_in_for_you_keeps_the_answer(self):
        # What happened twice on a floor: the owner pressed an option in For you, the board still listed the question
        # until the next pass, and Close was pressed there seconds later. The answer is kept and the job goes on.
        self.term("lea", "idle", 300); i = self.add(); self.once(); q = self.ask_on(i, "Which region first?", "North|South"); r, = self.requests(); said = len(self.typed())
        self.ask("answer", str(r["id"]), "South", "--as", "__OWNER_ID__", ok=True)
        self.answer(q, "")   # the Close on the board, before any pass
        out = self.once()
        self.assertIn(f"question {q} was closed on the board after it was answered in For you (request #{r['id']}): the answer is kept", out)
        self.assertNotIn("parked as a draft", out)
        self.assertEqual(self.questions(i)[-1]["answer"], "South"); self.assertNotEqual(self.state(i), "draft")
        self.once(); self.assertEqual(self.job(i)["attempts"], 2, "it goes on with the answer")
        self.assertEqual([x for x in self.requests() if x["id"] == r["id"]][0]["status"], "answered")
        # an approval answered in For you and then closed on the board: approved, not parked
        k = self.add("export dates"); self.once(); c = self.to_check(k); self.verdict(k, c, "pass"); qa = self.questions(k)[0]["id"]; ra = self.requests()[-1]
        self.ask("answer", str(ra["id"]), "approve", "--as", "__OWNER_ID__", ok=True); self.answer(qa, ""); self.once(); self.once()
        self.assertEqual(self.state(k), "done")
        # closed on the board with the request still open: parked as before
        q3 = self.ask_on(i, "Keep the old cookie?", "Yes|No"); self.answer(q3, ""); self.once()
        self.assertEqual(self.questions(i)[-1]["answer"], ""); self.assertEqual(self.state(i), "draft")

    # ---------------------------------------------------------------- a job that waits for another
    def test_a_job_that_waits_for_another_gets_no_worker_until_that_one_has_ended(self):
        api = self.add("pdf api"); docs = self.add("pdf docs")
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'lea')", docs, api)
        out = self.once(); self.assertIn('job 2 "pdf docs" waits for job 1 "pdf api": no worker until then', out)
        self.assertEqual((self.state(api), self.state(docs)), ("running", "waiting")); self.assertIn("j1-acme", self.runs_started()); self.assertNotIn("j2-acme", self.runs_started())
        self.assertIn("#2 pdf docs: waits for #1 pdf api (running)", self.jobs("ls", "--floor", self.D, ok=True).stdout)
        self.tick(3600); self.once(); self.assertEqual((self.state(docs), self.job(docs)["attempts"]), ("waiting", 0), "however long it takes")
        self.sql("UPDATE jobs SET state = 'done', result = 'Merged in develop', pr = 'https://example.test/acme/api/pull/9' WHERE id = :1", api); self.rest(api); self.once()
        self.assertEqual((self.state(docs), self.job(docs)["attempts"]), ("running", 1))
        note = 'Job 1 "pdf api", which this job waited for, has ended: done. Merged in develop Pull request: https://example.test/acme/api/pull/9'
        self.assertIn(note, self.notes(docs)); self.assertIn(note, self.runs_started()["j2-acme"][-1], "its worker reads how the other one ended")
        self.assertTrue(self.sql("SELECT met_at FROM needs")[0]["met_at"])
        # a worker that finds out half way: it says so and ends; nobody is started on its job meanwhile
        late = self.add("late api"); self.once()
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'j2-acme'); UPDATE jobs SET state = 'waiting' WHERE id = :1", docs, late); self.rest(docs); self.once(); self.once()
        self.assertEqual((self.state(docs), self.job(docs)["attempts"]), ("waiting", 1))
        self.sql("UPDATE jobs SET state = 'cancelled' WHERE id = :1", late); self.once()
        self.assertEqual(self.job(docs)["attempts"], 2); self.assertIn('Job 3 "late api", which this job waited for, has ended: cancelled.', self.notes(docs))

    def test_a_check_that_cannot_judge_yet_waits_and_no_other_check_is_added(self):
        api = self.add("pdf api"); docs = self.add("pdf docs"); self.once()
        c = self.to_check(docs); self.assertEqual(self.state(c), "running")
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'j3-acme'); UPDATE jobs SET state = 'waiting' WHERE id = :1", c, api); self.rest(c); self.once(); self.tick(600); self.once()
        self.assertEqual((self.state(docs), self.state(c), self.job(docs)["rounds"]), ("checking", "waiting", 0), "not a fail, and not a round")
        self.assertEqual(len(self.sql("SELECT id FROM jobs WHERE kind = 'check'")), 1); self.assertEqual(self.job(c)["attempts"], 1)
        self.sql("UPDATE jobs SET state = 'done', result = 'Merged' WHERE id = :1", api); self.rest(api); self.once()
        self.assertEqual((self.state(c), self.job(c)["attempts"]), ("running", 2), "a fresh check judges once the other job has ended")
        # the judged job itself told to wait: no check starts on it
        other = self.add("still open"); late = self.add("docs two"); self.once()
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'lea'); UPDATE jobs SET state = 'checking' WHERE id = :1", late, other); self.rest(late); self.once()
        self.assertEqual(self.sql("SELECT id FROM jobs WHERE kind = 'check' AND parent = :1", late), [])

    def test_two_jobs_that_wait_for_each_other_are_untied_and_it_is_said(self):
        self.term("lea", "idle", 300); a = self.add("first", state="draft"); b = self.add("second", state="draft")
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'lea'), (:2, :1, now(), 'lea'); UPDATE jobs SET state = 'ready'", a, b)
        out = self.once(); self.assertIn("waited for each other: the wait was dropped", out)
        self.assertEqual(len(self.sql("SELECT * FROM needs")), 1); self.assertIn("neither could ever go on", self.problems()[0]); self.assertIn("Say which goes first.", self.news()[-1])
        self.assertEqual(sorted((self.state(a), self.state(b))), ["running", "waiting"])
        # a check told to wait for the very job it judges
        k = self.add("third"); self.once(); c = self.to_check(k)
        self.sql("INSERT INTO needs(job, needs, at, by) VALUES (:1, :2, now(), 'x'); UPDATE jobs SET state = 'waiting' WHERE id = :1", c, k); self.rest(c); self.once()
        self.assertEqual(self.sql("SELECT * FROM needs WHERE job = :1", c), []); self.assertEqual(self.state(c), "running", "it goes on at once")

    # ---------------------------------------------------------------- lanes of a finished card
    def test_the_lanes_of_a_card_with_no_open_job_are_removed_when_nothing_would_be_lost(self):
        git = lambda *a, cwd: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t.test", *a], cwd=cwd, capture_output=True, text=True, check=True)
        src = f"{self.T}/src"; os.makedirs(src); git("init", "-q", "-b", "main", cwd=src); JF.put(f"{src}/a", "1"); git("add", ".", cwd=src); git("commit", "-qm", "a", cwd=src)
        self.team["verification"] = {"diskAlarmGiB": 0}; self.save_team()
        def lane(slug):
            r = self.run_("team-lanes", "create", "--repo", "acme/app", "--base", "main", "--slug", slug, "--source", src, env={"TEAM_DIR": self.D}); self.assertEqual(r.returncode, 0, r.stderr)
            return f"{self.D}/work/lanes/{slug}-1"
        clean, verify, dirty, ahead, other, open_ = (lane(s) for s in ("ACM-1-dev", "ACM-1-verify", "ACM-2-dev", "ACM-3-dev", "ACM-12-dev", "ACM-4-dev"))
        JF.put(f"{dirty}/notes.txt", "half a thought"); JF.put(f"{ahead}/a", "2"); git("commit", "-qam", "not pushed", cwd=ahead)
        jobs = {k: self.add(f"card {k}", card=f"ACM-{k}") for k in (1, 2, 3, 4)}; self.once()
        self.assertTrue(all(os.path.isdir(p) for p in (clean, verify, dirty, ahead, open_)), "nothing is touched while its card has an open job")
        for k in (1, 2, 3): self.sql("UPDATE jobs SET state = 'done', result = 'ok' WHERE id = :1", jobs[k]); self.rest(jobs[k], 60)
        out = self.once(); self.assertIn("/work/lanes/ACM-1-dev-1: its card has no open job", out); self.assertIn("removed the lane ", out)
        self.assertEqual([os.path.isdir(p) for p in (clean, verify, dirty, ahead, other, open_)], [False, False, True, True, True, True])
        with open(f"{dirty}/notes.txt") as f: self.assertEqual(f.read(), "half a thought")
        left = [p for p in self.problems() if "was left in place" in p]; self.assertEqual(len(left), 2)
        self.assertTrue(any("ACM-2-dev-1" in p and "1 file(s) changed or not in git" in p for p in left)); self.assertTrue(any("ACM-3-dev-1" in p and "on no remote branch" in p for p in left))
        self.once(); self.assertEqual(len([p for p in self.problems() if "was left in place" in p]), 2, "each card once")

    # ---------------------------------------------------------------- the commands
    def test_only_floors_in_jobs_mode_are_passed(self):
        self.team.pop("mode"); self.save_team(); i = self.add()
        self.assertIn("no floor is in jobs mode", self.once()); self.assertEqual(self.state(i), "ready"); self.assertEqual(self.calls("run"), [])
        r = self.starter("once", "--floor", self.D, ok=False); self.assertIn("is not a jobs floor", r.stderr)
        self.team["mode"] = "jobs"; self.save_team(); os.remove(f"{self.D}/jobs.db")
        self.starter("once", "--dry", ok=False); self.assertFalse(os.path.exists(f"{self.D}/jobs.db"), "--dry does not even make the board")
        self.starter("once", "--floor", self.D, ok=True); self.assertTrue(os.path.exists(f"{self.D}/jobs.db"), "a jobs floor with no board gets an empty one")

    def test_run_is_one_at_a_time_and_passes_by_itself(self):
        i = self.add(); env = {**self.env}   # the real clock: `run` is a loop
        def spawn(log): return subprocess.Popen([sys.executable, f"{JF.BIN}/team-starter", "run"], env=env, stdout=open(log, "w"), stderr=subprocess.STDOUT, start_new_session=True)
        def wait_for(fn, what):
            for _ in range(100):
                if fn(): return
                time.sleep(0.1)
            self.fail(what)
        def text(p):
            with open(p) as f: return f.read()
        a = spawn(f"{self.T}/a.log"); b = None
        try:
            wait_for(lambda: self.state(i) == "running", "the loop made no pass: " + text(f"{self.T}/a.log"))
            self.assertIn(f"running (pid {a.pid})", self.starter("status", ok=True).stdout)
            b = spawn(f"{self.T}/b.log"); wait_for(lambda: "standing by until it stops" in text(f"{self.T}/b.log"), "the second copy did not stand by")
            self.assertIn(f"another starter is running (pid {a.pid})", text(f"{self.T}/b.log"))
            os.killpg(a.pid, signal.SIGTERM); a.wait(timeout=10)
            wait_for(lambda: f"pid {b.pid}" in text(f"{self.T}/b.log"), "the second copy did not take over")
        finally:
            for p in (a, b):
                if p and p.poll() is None: os.killpg(p.pid, signal.SIGKILL); p.wait()
        self.assertEqual(len(self.calls("run")), 1)

    def test_help_and_bad_input(self):
        r = self.starter("--help", ok=True)
        for want in ("team-starter run", "team-starter once [--dry]", "team-starter status", "Same again|Cancel", "j<id>-<floor key>"): self.assertIn(want, r.stdout)
        for bad, why in ((("go",), "not a command"), (("once", "--fast"), "takes no '--fast'"), (("status", "--dry"), "takes no '--dry'"), (("run", "--floor", self.D), "--floor DIR goes with `once`"),
                         (("once", "--floor"), "--floor DIR goes with `once`"), (("once", "--floor", f"{self.T}/nowhere"), "no such folder")):
            r = self.starter(*bad, ok=False); self.assertIn(why, r.stderr, bad); self.assertEqual(r.returncode, 1)
        for n in ("team-jobs", "team-starter", "team-worker"):
            r = subprocess.run([sys.executable, "-c", "import sys; compile(open(sys.argv[1]).read(), sys.argv[1], 'exec')", f"{JF.BIN}/{n}"], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__": unittest.main()
