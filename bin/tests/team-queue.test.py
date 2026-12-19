#!/usr/bin/env python3
"""team-queue with a fake HOME: turns in order, N at a time, only for the people on it, never for a build, re-entrant,
dead entries cleared, removal refused while in use, unused queues reported, an adopted metal-slot queue read as is, a
turn kept by a job that is still open, a shared queue that names your floor and can let it in, and the office tools on
the queued command's PATH."""
import json, os, sqlite3, subprocess, sys, tempfile, time, unittest, shutil, signal
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Q = [sys.executable, f"{ROOT}/bin/team-queue"]


class Queue(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="queue-"); self.H = self.T; os.makedirs(f"{self.H}/.local/bin"); os.makedirs(f"{self.H}/.omniloy-team")
        open(f"{self.H}/.local/bin/hc", "w").write('#!/bin/sh\necho \'{"terminals": []}\'\n'); os.chmod(f"{self.H}/.local/bin/hc", 0o755)
        self.env = {**os.environ, "HOME": self.H, "TEAM_USER_PATH": ""}; self.bg = []; self.out = f"{self.T}/order"
    def tearDown(self):
        for p in self.bg:
            try: os.killpg(p.pid, signal.SIGKILL)
            except Exception: pass
            p.wait()
        shutil.rmtree(self.T, ignore_errors=True)
    def q(self, *a, person=None, check=True):
        env = {**self.env, **({"TEAM_PERSON": person} if person else {})}
        r = subprocess.run(Q + list(a), env=env, capture_output=True, text=True, timeout=60)
        if check: self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r
    def start(self, *a, person=None):
        env = {**self.env, **({"TEAM_PERSON": person} if person else {})}
        p = subprocess.Popen(Q + list(a), env=env, start_new_session=True, stderr=subprocess.DEVNULL); self.bg.append(p); return p
    def status(self, i): return json.loads(self.q("show", i, "--json").stdout)
    def floors(self):
        """Two floors in the fake HOME: Dev (ana) and Research Lab, whose board has job 5 open and job 6 done, and
        whose temps.json is empty: the sessions of both workers have ended."""
        json.dump([{"id": "team", "name": "Dev", "port": 4317, "dir": ".omniloy-team"}, {"id": "research", "name": "Research Lab", "port": 4321, "dir": ".omniloy-research", "kind": "research"}],
                  open(f"{self.H}/.omniloy-team/floors.json", "w"))
        json.dump({"name": "Dev", "personas": [{"herdrName": "ana"}]}, open(f"{self.H}/.omniloy-team/team.json", "w"))
        R = f"{self.H}/.omniloy-research"; os.makedirs(R)
        json.dump({"name": "Research Lab", "personas": [{"herdrName": "lab-lead"}]}, open(f"{R}/team.json", "w")); json.dump([], open(f"{R}/temps.json", "w"))
        db = sqlite3.connect(f"{R}/jobs.db"); db.execute("CREATE TABLE jobs (id INTEGER PRIMARY KEY, state TEXT NOT NULL)")
        db.executemany("INSERT INTO jobs VALUES (?, ?)", [(5, "waiting"), (6, "done")]); db.commit(); db.close()
        return f"{self.H}/.omniloy-team", R

    def test_one_at_a_time_in_order(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        for k in "abc":
            self.start("run", "gpu", "--label", k, "--", "/bin/sh", "-c", f"echo {k} >> {self.out}; sleep 3"); time.sleep(0.4)
        s = self.status("gpu")
        self.assertEqual(len(s["holders"]), 1); self.assertEqual([w["label"] for w in s["waiting"]], ["b", "c"]); self.assertEqual(s["waiting"][0]["pos"], 1)
        for p in self.bg: p.wait(timeout=30)
        self.assertEqual(open(self.out).read().split(), ["a", "b", "c"])

    def test_a_priority_turn_goes_ahead_of_normal_ones_still_waiting(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        self.start("run", "gpu", "--label", "a", "--", "/bin/sh", "-c", f"echo a >> {self.out}; sleep 3"); time.sleep(0.5)
        for k in "bc": self.start("run", "gpu", "--label", k, "--", "/bin/sh", "-c", f"echo {k} >> {self.out}; sleep 1"); time.sleep(0.4)
        self.start("run", "gpu", "--label", "p1", "--priority", "--", "/bin/sh", "-c", f"echo p1 >> {self.out}; sleep 1"); time.sleep(0.4)
        self.start("run", "gpu", "--label", "p2", "--priority", "--", "/bin/sh", "-c", f"echo p2 >> {self.out}; sleep 1"); time.sleep(0.4)
        self.assertEqual([w["label"] for w in self.status("gpu")["waiting"]], ["p1", "p2", "b", "c"])
        for p in self.bg: p.wait(timeout=40)
        self.assertEqual(open(self.out).read().split(), ["a", "p1", "p2", "b", "c"], "the holder is not cut off; priority first, each kind in its order")

    def test_a_turn_sees_the_slots_change_while_it_waits(self):
        self.q("create", "m", "--title", "Model", "--why", "one model", "--slots", "0")
        p = self.start("run", "m", "--label", "x", "--", "/bin/sh", "-c", f"echo x >> {self.out}"); time.sleep(1.5)
        self.assertFalse(os.path.exists(self.out), "closed queue: nobody goes in")
        self.q("set", "m", "slots=3"); p.wait(timeout=10)
        self.assertEqual(open(self.out).read().split(), ["x"], "reopened while it waited: it goes in")
        self.q("set", "m", "slots=0")
        p = self.start("run", "m", "--label", "y", "--", "/bin/sh", "-c", f"echo y >> {self.out}"); time.sleep(1.5)
        self.assertEqual(open(self.out).read().split(), ["x"], "closed again: the next one waits")

    def test_slots_let_n_run_together(self):
        self.q("create", "dev", "--title", "Devices", "--why", "two phones", "--slots", "2")
        for k in "ab": self.start("run", "dev", "--label", k, "--", "sleep", "3")
        time.sleep(1.2); self.assertEqual(len(self.status("dev")["holders"]), 2)

    def test_only_the_people_on_it(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU", "--people", "ana")
        r = self.q("run", "gpu", "--", "true", person="bob", check=False)
        self.assertEqual(r.returncode, 77); self.assertIn("team-queue assign gpu bob", r.stderr)
        self.q("run", "gpu", "--", "true", person="ana")
        self.q("assign", "gpu", "bob"); self.q("run", "gpu", "--", "true", person="bob")
        self.q("unassign", "gpu", "bob"); self.assertEqual(self.q("run", "gpu", "--", "true", person="bob", check=False).returncode, 77)

    def test_a_build_is_refused(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        for cmd in (["cargo", "build", "--release"], ["cargo", "test", "--no-run"], ["npm", "install"], ["make", "all"]):
            r = self.q("run", "gpu", "--", *cmd, check=False)
            self.assertEqual(r.returncode, 77, cmd); self.assertIn("Build first", r.stderr)
        self.q("run", "gpu", "--", "true")   # a run is fine

    def test_reentrant_and_exit_code(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        r = self.q("run", "gpu", "--", sys.executable, *Q[1:], "run", "gpu", "--", "/bin/sh", "-c", "exit 3", check=False)
        self.assertEqual(r.returncode, 3, "a run under a holder of the same queue starts at once, and gives back its exit code")

    def test_dead_entries_are_cleared(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        d = f"{self.H}/.omniloy-team/queues/gpu"; os.makedirs(f"{d}/hold"); json.dump({"pid": 999999, "label": "ghost"}, open(f"{d}/hold/999999.json", "w"))
        self.assertEqual(self.status("gpu")["holders"], [], "a holder whose process is gone does not count")
        self.q("run", "gpu", "--wait-max", "5", "--", "true")

    def test_remove_refused_while_in_use(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        self.start("run", "gpu", "--", "sleep", "5"); time.sleep(1)
        self.assertEqual(self.q("remove", "gpu", check=False).returncode, 1)
        self.q("remove", "gpu", "--force"); self.assertNotIn("gpu", self.q("ls").stdout)

    def test_create_needs_a_reason(self):
        r = self.q("create", "gpu", "--title", "GPU", check=False)
        self.assertNotEqual(r.returncode, 0); self.assertIn("--why", r.stderr)

    def test_doctor_reports_unused_queues(self):
        self.q("create", "old", "--title", "Old", "--why", "x", "--people", "ana")
        reg = f"{self.H}/.omniloy-team/queues.json"; r = json.load(open(reg)); r["queues"]["old"]["created"] = int(time.time()) - 20 * 86400; json.dump(r, open(reg, "w"))
        d = json.loads(self.q("doctor", "--json").stdout)
        self.assertEqual([x["queue"] for x in d["unused"]], ["old"]); self.assertEqual(d["neverUse"], [{"queue": "old", "who": "ana"}])

    def test_adopted_metal_slot_is_read_as_is(self):
        S = f"{self.T}/slot"; [os.makedirs(f"{S}/{x}") for x in ("lock", "light", "wait")]
        a, b = (subprocess.Popen(["sleep", "30"], start_new_session=True) for _ in range(2)); self.bg += [a, b]
        open(f"{S}/holder", "w").write(f"gate-1 {a.pid} 2026-12-02 10:00:00 heavy\n")
        open(f"{S}/wait/2000-{b.pid}", "w").write(f"pic-2 {b.pid} 2026-12-02 10:05:00 v5 light\n")
        open(f"{S}/wait/2001-999999", "w").write("dead 999999 2026-12-02 10:06:00 v5 heavy\n")
        self.q("adopt", "metal", "--layout", "metal-slot", "--dir", S, "--runner", "/bin/true", "--title", "Metal slot", "--why", "one Metal compiler")
        s = self.status("metal")
        self.assertEqual([h["label"] for h in s["holders"]], ["gate-1"]); self.assertEqual([w["label"] for w in s["waiting"]], ["pic-2"])
        self.assertEqual(s["waiting"][0]["class"], "light")

    def test_adopted_game_queue_and_why_a_free_metal_slot_waits(self):
        G = f"{self.T}/runs"; [os.makedirs(f"{G}/{x}") for x in ("queue/running", "queue/pending", ".wineprefix-play.lock", ".metal-slot/wait", ".metal-slot/light")]
        game = subprocess.Popen(["sleep", "30"], start_new_session=True); w = subprocess.Popen(["sleep", "30"], start_new_session=True); self.bg += [game, w]
        open(f"{G}/.wineprefix-play.lock/info", "w").write(f"run-a pid={game.pid} since 2026-12-02 10:00:00\n")
        open(f"{G}/queue/running/35-run-a.job", "w").write("ana\nrun-harness.sh\nrun-a\n1500\nX=1\n")
        for n, (who, lab) in enumerate([("bob", "run-b"), ("ana", "run-c")]):
            open(f"{G}/queue/pending/4{n}-{lab}.job", "w").write(f"{who}\nrun-game.sh\n{lab}\n900\n")
        open(f"{G}/.metal-slot/wait/2000-{w.pid}", "w").write(f"pic-1 {w.pid} 2026-12-02 10:05:00 v5 heavy\n")
        self.q("adopt", "game", "--layout", "game-queue", "--dir", G, "--runner", "/bin/true", "--title", "Game", "--why", "one game install")
        self.q("adopt", "metal", "--layout", "metal-slot", "--dir", f"{G}/.metal-slot", "--runner", "/bin/true", "--title", "Metal", "--why", "one compiler")
        g = self.status("game")
        self.assertEqual([(h["who"], h["label"], h["class"]) for h in g["holders"]], [("ana", "run-a", "timed")], "the holder's owner comes from its job file")
        self.assertEqual([(x["who"], x["label"], x["pos"]) for x in g["waiting"]], [("bob", "run-b", 1), ("ana", "run-c", 2)])
        m = self.status("metal")
        self.assertEqual(m["holders"], []); self.assertIn("run-a", m["paused"], "free, but its rules hold the line while a timed game run measures")
        os.remove(f"{G}/.wineprefix-play.lock/info")
        self.assertIsNone(self.status("metal")["paused"])

    def test_an_open_job_keeps_its_place_after_its_session(self):
        _, R = self.floors()
        self.q("create", "screen", "--title", "Screen", "--why", "one screen", "--floor", R)
        r = self.q("run", "screen", "--", "true", person="j5-research", check=False)
        self.assertEqual(r.returncode, 0, "job 5 is still open: its worker keeps its turn after its session left temps.json\n" + r.stderr)
        self.assertEqual(self.q("run", "screen", "--", "true", person="j6-research", check=False).returncode, 77, "job 6 is done")
        self.assertEqual(self.q("run", "screen", "--", "true", person="j5-team", check=False).returncode, 77, "a job number of another floor")

    def test_a_shared_queue_names_your_floor_and_lets_it_in(self):
        dev, R = self.floors()
        self.q("create", "full", "--title", "Full suite", "--why", "one machine", "--floor", dev)
        self.q("run", "full", "--", "true", person="ana")
        r = self.q("run", "full", "--", "true", person="j5-research", check=False)
        self.assertEqual(r.returncode, 77)
        self.assertIn("j5-research (Research Lab floor", r.stderr, "the refusal says which floor the worker is on")
        self.assertIn("everyone on Dev", r.stderr, "and which floor the queue is for, not just '*'")
        self.assertIn(f"team-queue set full floors=~/.omniloy-research", r.stderr, "and the one command that lets that floor in")
        self.q("set", "full", f"floors={R}")
        self.q("run", "full", "--", "true", person="j5-research"); self.q("run", "full", "--", "true", person="ana")
        self.assertEqual(self.status("full")["floors"], [R])
        self.q("set", "full", "floors=*"); self.q("run", "full", "--", "true", person="carla")

    def test_the_queued_command_finds_the_office_tools(self):
        """Started from `hc run`, team-queue gets Herdr's short PATH: the queued script must still find hc and
        team-evidence in ~/.local/bin, and a team-queue run inside it is the same person's."""
        open(f"{self.H}/.local/bin/team-evidence", "w").write("#!/bin/sh\necho evidence\n"); os.chmod(f"{self.H}/.local/bin/team-evidence", 0o755)
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        env = {**self.env, "PATH": "/usr/bin:/bin", "TEAM_PERSON": "ana"}
        r = subprocess.run(Q + ["run", "gpu", "--", "/bin/sh", "-c", 'team-evidence && command -v hc && echo "who=$TEAM_PERSON"'], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertEqual(r.stdout.split(), ["evidence", f"{self.H}/.local/bin/hc", "who=ana"])
        env.pop("TEAM_PERSON")
        r = subprocess.run(Q + ["run", "gpu", "--", "/bin/sh", "-c", "command -v team-evidence"], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.stdout.strip(), f"{self.H}/.local/bin/team-evidence", "the same outside any person's terminal")


if __name__ == "__main__":
    unittest.main()
