#!/usr/bin/env python3
"""What the older tools do on a floor in jobs mode (team.json "mode": "jobs"), with the fake HOME and Herdr of their
own tests (team-watch.test.py, team-watch-stuck.test.py, team-temp.test.py: this file borrows their set-up).

  - team-watch: nobody on a jobs floor is nudged, the lead gets no check-in and no stuck-work list; the same floor
    without the mode gets all three, so the silence is the mode's
  - team-watch: a classic floor next to a jobs floor is watched as before
  - team-temp: a worker's entry in temps.json ("worker": true, team-starter's) is not a temp: ls does not list it,
    done and release refuse it and end nothing, it does not count towards maxTemps, and hiring keeps it as it was
Nothing live is touched: HOME, hc and team-ask are fakes in a temporary folder."""
import importlib.machinery, importlib.util, json, os, subprocess, sys, unittest
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))


def borrowed(name):
    """Another test file as a module, for its set-up. Its tests are not run from here (only this file's classes are)."""
    l = importlib.machinery.SourceFileLoader(name.replace("-", "_").replace(".", "_"), f"{HERE}/{name}")
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l))
    main, unittest.main = unittest.main, lambda *a, **k: None   # one of them runs its tests wherever it is loaded
    try: l.exec_module(m)
    finally: unittest.main = main
    return m
def get(path):
    with open(path, encoding="utf-8") as f: return json.load(f)
def put(path, value):
    with open(path, "w", encoding="utf-8") as f: json.dump(value, f)
WATCH, STUCK, TEMP = borrowed("team-watch.test.py"), borrowed("team-watch-stuck.test.py"), borrowed("team-temp.test.py")


class Borrowing(unittest.TestCase):
    """A test that stands on another test file's floor: `self.f` is that file's test case, set up and torn down here."""
    OF = None
    def setUp(self): self.f = self.OF("setUp"); self.f.setUp(); self.addCleanup(self.f.tearDown)
    def mode(self, d, mode):
        t = get(f"{d}/team.json"); t.pop("mode", None)
        if mode: t["mode"] = mode
        put(f"{d}/team.json", t)


class WatchOnAJobsFloor(Borrowing):
    OF = WATCH.Watch   # Dan holds a card and has been idle for 15 minutes; Lea is the lead
    def test_nobody_is_nudged_and_the_lead_gets_no_check_in(self):
        f = self.f; d = f"{f.H}/.omniloy-team"; f.cfg({"leadCheckIn": True, "leadCheckInAfter": 600, "repeatAfter": 86400})
        self.mode(d, "jobs")
        out = f.once() + f.once()
        self.assertEqual(f.sends(), [], out); self.assertNotIn("CAUGHT", out)
        st = f.state(); self.assertEqual(st.get("events") or [], []); self.assertEqual(st.get("stalls") or [], [])
        self.assertFalse(os.path.exists(f"{f.H}/ask.log"), "the owner is not asked either")
        self.mode(d, None); f.once()
        self.assertEqual(f.sends(), ["dan", "lea"], "the same floor without the mode: the nudge and the check-in")

    def test_a_classic_floor_next_to_a_jobs_floor_is_watched_as_before(self):
        f = self.f; j = f"{f.H}/.omniloy-acme"; os.makedirs(j)
        put(f"{j}/team.json", {"name": "Acme", "lead": "harper", "tabPrefix": "acme-", "mode": "jobs", "runtimes": {"claude": {"argv": [f"{f.T}/claude", "--agent", "{slug}"]}},
                              "personas": [{"name": "Harper Lead", "herdrName": "harper", "slug": "harper-lead", "runtime": "claude"}]})
        put(f"{j}/temps.json", [{"herdrName": "j1-acme", "slug": "job-1", "name": "fix login", "role": "worker", "temp": True, "worker": True, "job": 1, "state": "working", "hiredAt": "2026-03-02T10:00:00"}])
        put(f"{f.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": 4317, "dir": ".omniloy-team"}, {"name": "Acme", "port": 4390, "dir": ".omniloy-acme"}])
        t = get(f"{f.H}/terms.json"); t["harper"] = dict(t["lea"]); t["j1-acme"] = dict(t["dan"]); put(f"{f.H}/terms.json", t)
        f.once(); f.once()
        self.assertEqual(f.sends(), ["dan", "lea"], "Dan is nudged, then his lead, as ever; the jobs floor's lead and worker are left alone")


class StuckWorkOnAJobsFloor(Borrowing):
    OF = STUCK.Stuck
    def test_no_stuck_work_list(self):
        f = self.f; f.cards({"DEV-1": ("dan", None)}); f.verdict("DEV-1")   # verified an hour ago and still open: stuck work on a classic floor
        self.mode(f.D, "jobs")
        self.assertEqual(f.found(), []); f.once(); self.assertEqual(f.msgs(), [])
        self.mode(f.D, None)
        found = f.found(); self.assertEqual(len(found), 1, found); self.assertIn("DEV-1", found[0]); self.assertEqual(len(f.msgs()), 1)


class TempsNextToWorkers(Borrowing):
    OF = TEMP.Hire   # the Business floor: Irene leads, Pablo can be copied
    WORKER = {"herdrName": "j12-biz", "slug": "job-12", "name": "fix login", "role": "worker", "temp": True, "worker": True, "job": 12, "kind": "work",
              "runtime": "claude", "state": "working", "hiredAt": "2026-03-02T10:00:00", "task": "Users land on the dashboard"}
    def temp(self, *a):
        return subprocess.run([sys.executable, f"{self.f.H}/.local/bin/team-temp", *a], env=self.f.env, capture_output=True, text=True, timeout=120)
    def test_a_workers_entry_is_left_alone(self):
        f = self.f; t = get(f"{f.D}/team.json"); t["maxTemps"] = 1; put(f"{f.D}/team.json", t)
        put(f"{f.D}/temps.json", [self.WORKER]); put(f"{f.H}/terms.json", {"j12-biz": {"state": "live", "status": {"state": "working"}}})
        r = self.temp("ls"); self.assertEqual(r.returncode, 0, r.stderr); self.assertNotIn("j12-biz", r.stdout)
        for cmd in (("done", "j12-biz", "all finished"), ("release", "j12-biz", "--as", "irene")):
            r = self.temp(*cmd); self.assertEqual(r.returncode, 1, r.stdout); self.assertIn("j12-biz is a job's worker, not a temp", r.stderr)
        self.assertEqual(get(f"{f.D}/temps.json"), [self.WORKER]); self.assertIn("j12-biz", get(f"{f.H}/terms.json"), "its terminal was not ended")
        f.hire()   # the worker does not use up the floor's one temp
        now = get(f"{f.D}/temps.json")
        self.assertEqual(now[0], self.WORKER, "kept as it was"); self.assertEqual([x["herdrName"] for x in now], ["j12-biz", "pablo2"])
        r = self.temp("ls"); self.assertIn("pablo2", r.stdout); self.assertNotIn("j12-biz", r.stdout)
        self.assertIn("already has 1 temps at work", f.hire(ok=False).stderr.replace("CRM-1", ""), "the limit counts temps, and only temps")
        with open(f"{f.H}/hc.log") as h: calls = [json.loads(l) for l in h]
        self.assertEqual([c for c in calls if c[:1] in (["kill"], ["rm"]) and "j12-biz" in c], [])


if __name__ == "__main__": unittest.main()
