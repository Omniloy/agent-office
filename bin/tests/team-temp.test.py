#!/usr/bin/env python3
"""team-temp hire with a fake HOME, Herdr and team-card: a temp can be hired on another runtime with its own model and
reasoning level, the choice is kept in temps.json, each CLI gets the hiring brief its own way, and bad choices are
refused before anything starts. Nothing live is touched."""
import json, os, subprocess, sys, tempfile, unittest, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]; f = f"{H}/terms.json"
st = json.load(open(f)) if os.path.exists(f) else {}
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, **v} for n, v in st.items()]}))
elif a[:1] == ["get"]: print(json.dumps({"state": "gone"}))
elif a[:1] == ["kill"]: st.pop(a[1], None)
elif a[:1] == ["send"]: open(f"{H}/sent.log", "a").write(json.dumps(a[1:]) + "\n")
elif a[:1] == ["run"]:
    n = a[a.index("--name") + 1]; argv = a[a.index("--") + 1:]
    st[n] = {"state": "live", "agent": "x", "argv": argv, "labels": a[:a.index("--")], "created_ms": 0, "status": {"state": "idle"}}
if a[:1] not in (["ls"], ["get"]): json.dump(st, open(f, "w"))
'''


class Hire(unittest.TestCase):
    def setUp(self):
        self.H = tempfile.mkdtemp(prefix="temp-"); B = f"{self.H}/.local/bin"; os.makedirs(B)
        for n in ("team-temp", "team-start", "teamlib.py", "office-floors"):
            if os.path.exists(f"{ROOT}/bin/{n}"): os.symlink(f"{ROOT}/bin/{n}", f"{B}/{n}")
        self.D = f"{self.H}/.omniloy-biz"; os.makedirs(self.D); os.makedirs(f"{self.H}/.claude/agents")
        for n, body in (("hc", HC), ("herdr-app", '#!/bin/sh\necho \'{"spaces": []}\'\n'), ("team-card", "#!/bin/sh\nexit 0\n"),
                        *((c, "#!/bin/sh\n") for c in ("claude", "codex", "opencode", "hermes", "pi"))):
            if not os.path.exists(f"{B}/{n}"): open(f"{B}/{n}", "w").write(body); os.chmod(f"{B}/{n}", 0o755)
        json.dump({"name": "Business", "lead": "irene", "tabPrefix": "biz-", "runtimes": {
            "claude": {"argv": ["claude", "--agent", "{slug}"]},
            "pi": {"argv": ["pi"], "promptFromFile": True},
            "hermes": {"argv": ["hermes", "--yolo"], "promptFromFile": True, "firstMessage": "type"}},
            "personas": [{"slug": "irene-coordinator", "herdrName": "irene", "name": "Irene", "role": "Coordinator", "runtime": "claude", "color": "#fff"},
                         {"slug": "pablo-clients", "herdrName": "pablo", "name": "Pablo Rivas", "role": "Clients", "runtime": "claude", "color": "#0af"}]},
            open(f"{self.D}/team.json", "w"))
        open(f"{self.H}/.claude/agents/pablo-clients.md", "w").write("---\nname: pablo-clients\n---\nYou are Pablo, clients lead.\n")
        os.makedirs(f"{self.H}/.omniloy-team", exist_ok=True)
        json.dump([{"port": 4318, "name": "Business", "dir": ".omniloy-biz"}], open(f"{self.H}/.omniloy-team/floors.json", "w"))
        self.env = {**os.environ, "HOME": self.H, "PATH": f"{B}:/usr/bin:/bin"}; self.env.pop("CLAUDE_CONFIG_DIR", None); self.env.pop("TEAM_DIR", None)
    def tearDown(self): shutil.rmtree(self.H, ignore_errors=True)
    def hire(self, *a, ok=True):
        r = subprocess.run([sys.executable, f"{self.H}/.local/bin/team-temp", "hire", "pablo", "--as", "irene", "--ticket", "CRM-1", *a, "find the deck"],
                           env=self.env, capture_output=True, text=True, timeout=120)
        if ok: self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r
    def temps(self): return json.load(open(f"{self.D}/temps.json"))
    def argv(self, n="pablo2"): return [os.path.basename(x) if x.startswith(self.H) else x for x in json.load(open(f"{self.H}/terms.json"))[n]["argv"]]

    def test_hired_on_pi_with_a_model_and_level(self):
        r = self.hire("--runtime", "pi", "--model", "openrouter/moonshotai/kimi-k3.1-pro", "--effort", "high")
        self.assertIn("on pi", r.stdout)
        x = self.temps()[0]
        self.assertEqual(x["runtime"], "pi"); self.assertEqual(x["harness"], {"pi": {"model": "openrouter/moonshotai/kimi-k3.1-pro", "effort": "high"}})
        a = self.argv(); self.assertEqual(a[2], "pi")
        self.assertIn("openrouter/moonshotai/kimi-k3.1-pro", a); self.assertIn("high", a)
        self.assertIn("You are Pablo, clients lead.", a[-1], "pi gets the instructions as its first message")
        self.assertIn("You are a TEMP", a[-1], "and the whole hiring brief, not the restart one"); self.assertIn("CRM-1: find the deck", a[-1])

    def test_hermes_gets_the_brief_typed_in(self):
        self.hire("--runtime", "hermes")
        self.assertEqual(self.argv()[2:], ["hermes", "--yolo"])
        sent = [json.loads(l) for l in open(f"{self.H}/sent.log")]
        self.assertTrue(any(s[0] == "pablo2" and "You are a TEMP" in s[-1] for s in sent))

    def test_claude_still_takes_its_short_names(self):
        self.hire("--model", "sonnet")
        a = self.argv(); self.assertEqual(a[a.index("--model") + 1], "claude-sonnet-5-5")
        self.assertEqual(self.temps()[0]["harness"], {"claude": {"model": "claude-sonnet-5-5"}})

    def test_bad_choices_start_nothing(self):
        self.assertIn("no runtime", self.hire("--runtime", "gpt", ok=False).stderr)
        self.assertIn("own settings", self.hire("--runtime", "hermes", "--effort", "high", ok=False).stderr)
        self.assertIn("only", self.hire("--runtime", "pi", "--model", "x;rm", ok=False).stderr)
        self.assertIn("claude-", self.hire("--model", "gpt-x", ok=False).stderr)
        self.assertFalse(os.path.exists(f"{self.H}/terms.json"), "nothing was started")


if __name__ == "__main__":
    unittest.main()
