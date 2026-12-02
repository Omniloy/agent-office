#!/usr/bin/env python3
"""team-queue with a fake HOME: turns in order, N at a time, only for the people on it, never for a build, re-entrant,
dead entries cleared, removal refused while in use, unused queues reported, and an adopted metal-slot queue read as is."""
import json, os, subprocess, sys, tempfile, time, unittest, shutil, signal
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Q = [sys.executable, f"{ROOT}/bin/team-queue"]


class Queue(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="queue-"); self.H = self.T; os.makedirs(f"{self.H}/.local/bin"); os.makedirs(f"{self.H}/.omniloy-team")
        open(f"{self.H}/.local/bin/hc", "w").write('#!/bin/sh\necho \'{"terminals": []}\'\n'); os.chmod(f"{self.H}/.local/bin/hc", 0o755)
        self.env = {**os.environ, "HOME": self.H}; self.bg = []; self.out = f"{self.T}/order"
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

    def test_one_at_a_time_in_order(self):
        self.q("create", "gpu", "--title", "GPU", "--why", "one GPU")
        for k in "abc":
            self.start("run", "gpu", "--label", k, "--", "/bin/sh", "-c", f"echo {k} >> {self.out}; sleep 3"); time.sleep(0.4)
        s = self.status("gpu")
        self.assertEqual(len(s["holders"]), 1); self.assertEqual([w["label"] for w in s["waiting"]], ["b", "c"]); self.assertEqual(s["waiting"][0]["pos"], 1)
        for p in self.bg: p.wait(timeout=30)
        self.assertEqual(open(self.out).read().split(), ["a", "b", "c"])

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


if __name__ == "__main__":
    unittest.main()
