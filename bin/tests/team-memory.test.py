#!/usr/bin/env python3
"""team-memory check with a fake HOME and a fake Herdr: a notes file over the limit gets one reminder, and no crash.

  - over the limit, running and not working: a full copy is saved, the reminder names the limit and the target,
    the state is saved and the check ends well (exit 0)
  - a second check right after: nobody is told again and no second copy is made
  - a floor with its own limit and target (memory-config.json "floors"): the reminder names that floor's numbers
  - under the limit, or working right now: not told
  - --dry says who would be told; it saves and sends nothing
Nothing live is touched: HOME and hc are fakes in a temporary folder. TEAM_BIN=<folder> runs the same checks on the
tools in another folder (team-memory, teamlib.py and office-floors side by side)."""
import glob, json, os, shutil, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = os.environ.get("TEAM_BIN") or f"{ROOT}/bin"

HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
st = json.load(open(f"{H}/terms.json"))   # {name: "idle" | "working"}
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, "state": "live", "status": s} for n, s in st.items()]}))
elif a[:1] == ["send"]: print(json.dumps({"ok": True}))
'''


class Memory(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="memory-"); self.H = H = f"{self.T}/home"
        self.D = f"{H}/.omniloy-team"; self.B = f"{H}/.omniloy-biz"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(f"{self.D}/memory"); os.makedirs(f"{self.B}/memory")
        with open(f"{H}/.local/bin/hc", "w") as f: f.write(HC)
        os.chmod(f"{H}/.local/bin/hc", 0o755)
        dev = {"name": "Dev Team", "lead": "lea", "tabPrefix": "team-", "runtimes": {}, "personas": [
            {"name": "Lea Lead", "herdrName": "lea", "slug": "lea-lead"},
            {"name": "Dan Dev", "herdrName": "dan", "slug": "dan-dev"},
            {"name": "Vera QA", "herdrName": "vera", "slug": "vera-qa"}]}
        biz = {"name": "Business", "lead": "pia", "tabPrefix": "biz-", "runtimes": {}, "personas": [
            {"name": "Pia Clients", "herdrName": "pia", "slug": "pia-clients"}]}
        with open(f"{self.D}/team.json", "w") as f: json.dump(dev, f)
        with open(f"{self.B}/team.json", "w") as f: json.dump(biz, f)
        # 4 characters a token: the limit is 100 tokens (target 50); the Business floor has its own, 300 (target 120)
        with open(f"{self.D}/memory-config.json", "w") as f:
            json.dump({"limitTokens": 100, "targetTokens": 50, "floors": {"biz": {"limitTokens": 300, "targetTokens": 120}}}, f)
        self.notes(self.D, "dan-dev", 1000)     # 250 tokens: over
        self.notes(self.D, "vera-qa", 200)      # 50 tokens: under
        self.notes(self.D, "lea-lead", 1000)    # over, but she is working right now
        self.notes(self.B, "pia-clients", 800)  # 200 tokens: over the general limit, under her floor's
        with open(f"{H}/terms.json", "w") as f: json.dump({"lea": "working", "dan": "idle", "vera": "idle", "pia": "idle"}, f)
        self.env = {**os.environ, "HOME": H, "PYTHONDONTWRITEBYTECODE": "1"}
    def tearDown(self): shutil.rmtree(self.T, ignore_errors=True)

    def notes(self, d, slug, chars):
        with open(f"{d}/memory/{slug}.md", "w") as f: f.write("x" * chars)
    def check(self, *a): return subprocess.run([sys.executable, f"{BIN}/team-memory", "check", *a], env=self.env, capture_output=True, text=True, timeout=60)
    def reminders(self):
        """{name: text} of the reminders hc send was asked to type in."""
        out = {}
        try:
            with open(f"{self.H}/hc.log") as f: calls = [json.loads(l) for l in f]
        except FileNotFoundError: return out
        for a in calls:
            if a[:1] == ["send"] and "Memory check:" in a[-1]:
                to = [x for x in a[1:] if not x.startswith("--")][0]
                self.assertNotIn(to, out, "reminded twice"); out[to] = a[-1]
        return out
    def copies(self, d, slug): return glob.glob(f"{d}/memory/archive/{slug}-*.md")
    def state(self):
        try:
            with open(f"{self.D}/memory-watch.json") as f: return json.load(f)
        except FileNotFoundError: return {}

    def test_over_the_limit_one_reminder_with_the_limit_and_the_target(self):
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stderr)                      # it used to stop here with KeyError: 'limit'
        self.assertIn("told: dan", r.stdout)
        m = self.reminders(); self.assertEqual(sorted(m), ["dan"], m)    # not vera (under), lea (working) or pia (her floor's limit)
        self.assertIn("the limit is 100 tokens", m["dan"]); self.assertIn("under 50 tokens", m["dan"])
        c = self.copies(self.D, "dan-dev"); self.assertEqual(len(c), 1, c)
        with open(c[0]) as f: self.assertEqual(f.read(), "x" * 1000)     # the full file, and the reminder says where it is
        self.assertIn(c[0], m["dan"])
        s = self.state().get("dan-dev") or {}
        self.assertEqual(s.get("pings"), 1, s); self.assertTrue(s.get("last"), s)
        r = self.check()                                                 # right after: nobody again, no second copy
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("told: nobody", r.stdout)
        self.assertEqual(sorted(self.reminders()), ["dan"]); self.assertEqual(len(self.copies(self.D, "dan-dev")), 1)
        self.assertEqual(self.state()["dan-dev"]["pings"], 1)

    def test_a_floor_with_its_own_limit_names_its_own_numbers(self):
        self.notes(self.B, "pia-clients", 2000)                          # 500 tokens: over her floor's 300
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stderr)
        m = self.reminders(); self.assertEqual(sorted(m), ["dan", "pia"], m)
        self.assertIn("the limit is 300 tokens", m["pia"]); self.assertIn("under 120 tokens", m["pia"])
        self.assertIn("the limit is 100 tokens", m["dan"]); self.assertIn("under 50 tokens", m["dan"])
        self.assertEqual(len(self.copies(self.B, "pia-clients")), 1)

    def test_dry_saves_and_sends_nothing(self):
        r = self.check("--dry")
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("told: dan", r.stdout)
        self.assertEqual(self.reminders(), {}); self.assertEqual(self.copies(self.D, "dan-dev"), []); self.assertEqual(self.state(), {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
