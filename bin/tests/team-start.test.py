#!/usr/bin/env python3
"""team-start with a fake HOME and a fake Herdr: anyone (a person or a temp) starts on any runtime their team lists,
the switch is saved where they live, a running session is never ended without --restart, Claude resumes the
conversation that is theirs, and Codex gets the instructions as its first message. Nothing live is touched."""
import json, os, subprocess, sys, tempfile, unittest, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
START = f"{ROOT}/bin/team-start"
HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]; f = f"{H}/terms.json"
st = json.load(open(f)) if os.path.exists(f) else {}
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, **v} for n, v in st.items()]}))
elif a[:1] == ["kill"]: st.pop(a[1], None)
elif a[:1] == ["send"]: open(f"{H}/sent.log", "a").write(json.dumps(a[1:]) + "\n")
elif a[:1] == ["run"]:
    n = a[a.index("--name") + 1]; argv = a[a.index("--") + 1:]
    st[n] = {"state": "live", "agent": "codex" if any(os.path.basename(x) == "codex" for x in argv) else "claude-code", "argv": argv}
if a[:1] != ["ls"]: json.dump(st, open(f, "w"))
'''


class Start(unittest.TestCase):
    def setUp(self):
        self.H = tempfile.mkdtemp(prefix="start-"); B = f"{self.H}/.local/bin"; os.makedirs(B)
        self.D = f"{self.H}/.omniloy-team"; os.makedirs(self.D); os.makedirs(f"{self.H}/.claude/agents")
        for n, body in (("hc", HC), ("herdr-app", '#!/bin/sh\necho \'{"spaces": []}\'\n'), *((c, "#!/bin/sh\n") for c in ("claude", "codex", "opencode", "hermes"))):
            open(f"{B}/{n}", "w").write(body); os.chmod(f"{B}/{n}", 0o755)
        json.dump({"name": "Dev Team", "lead": "lucia", "tabPrefix": "team-", "runtimes": {
            "claude": {"argv": ["claude", "--agent", "{slug}"]},
            "codex": {"argv": ["codex", "--no-daemon", "-C", "{teamDir}"], "promptFromFile": True},
            "opencode": {"argv": ["opencode"], "promptFromFile": True, "promptFlag": "--prompt"},
            "hermes": {"argv": ["hermes", "--yolo"], "promptFromFile": True, "firstMessage": "type"}},
            "personas": [{"slug": "daniel-dev", "herdrName": "daniel", "name": "Daniel Okafor", "role": "Dev", "runtime": "claude"},
                         {"slug": "lucia-product", "herdrName": "lucia", "name": "Lucia", "role": "Product", "runtime": "claude"}]},
            open(f"{self.D}/team.json", "w"))
        json.dump([{"slug": "daniel-dev-temp2", "agentSlug": "daniel-dev", "herdrName": "daniel2", "name": "Daniel 2 (temp)", "runtime": "claude",
                    "temp": True, "of": "daniel", "ticket": "DEV-7", "state": "working"}], open(f"{self.D}/temps.json", "w"))
        open(f"{self.H}/.claude/agents/daniel-dev.md", "w").write("---\nname: daniel-dev\n---\nYou are Daniel, a developer.\n")
        self.env = {**os.environ, "HOME": self.H, "PATH": f"{B}:{os.environ['PATH']}"}; self.env.pop("CLAUDE_CONFIG_DIR", None)
    def tearDown(self): shutil.rmtree(self.H, ignore_errors=True)
    def run_(self, *a, ok=True):
        r = subprocess.run([sys.executable, START, *a], env=self.env, capture_output=True, text=True, timeout=60)
        if ok: self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r
    def terms(self):   # the programs by name: team-start gives Herdr their full path
        t = json.load(open(f"{self.H}/terms.json"))
        for v in t.values(): v["argv"] = [os.path.basename(x) if x.startswith(f"{self.H}/.local/bin/") else x for x in v["argv"]]
        return t
    def runs(self): return [json.loads(l) for l in open(f"{self.H}/hc.log") if l.startswith('["run"')]

    def test_a_person_moves_to_codex(self):
        self.run_("daniel", "--runtime", "codex")
        argv = self.terms()["daniel"]["argv"]
        self.assertEqual(argv[:6], ["env", f"TEAM_DIR={self.D}", "codex", "--no-daemon", "-C", self.D])
        self.assertIn("You are Daniel, a developer.", argv[-1], "the instructions are Codex's first message")
        self.assertIn("team.runtime=codex", self.runs()[-1])
        self.assertEqual(json.load(open(f"{self.D}/team.json"))["personas"][0]["runtime"], "codex", "saved for the next start")

    def test_a_running_session_needs_restart(self):
        self.run_("daniel")
        r = self.run_("daniel", "--runtime", "codex", ok=False)
        self.assertEqual(r.returncode, 1); self.assertIn("--restart", r.stderr)
        self.assertEqual(self.terms()["daniel"]["agent"], "claude-code", "nothing was ended")
        self.assertEqual(json.load(open(f"{self.D}/team.json"))["personas"][0]["runtime"], "claude", "nor saved")
        self.run_("daniel", "--runtime", "codex", "--restart")
        self.assertEqual(self.terms()["daniel"]["agent"], "codex")
        self.assertIn(["kill", "daniel"], [json.loads(l) for l in open(f"{self.H}/hc.log")])

    def test_a_temp_starts_on_codex_and_it_is_saved_in_temps(self):
        self.run_("daniel2", "--runtime", "codex")
        argv = self.terms()["daniel2"]["argv"]
        self.assertIn("You are daniel2, a TEMP copy of daniel", argv[-1]); self.assertIn("DEV-7", argv[-1])
        self.assertIn("team.temp=1", self.runs()[-1])
        self.assertEqual(json.load(open(f"{self.D}/temps.json"))[0]["runtime"], "codex")

    def test_claude_resumes_their_own_conversation(self):
        P = f"{self.H}/.claude/projects/" + "".join(c if c.isalnum() else "-" for c in self.D); os.makedirs(P)
        open(f"{P}/aaaa.jsonl", "w").write('{"agentSetting":"daniel-dev","x":"You are a TEMP: Your Herdr name is `daniel2`"}\n')
        open(f"{P}/bbbb.jsonl", "w").write('{"agentSetting":"daniel-dev","x":"Start your shift"}\n')
        os.utime(f"{P}/aaaa.jsonl", (1, 1))
        self.run_("daniel2")
        a = self.terms()["daniel2"]["argv"]; self.assertEqual(a[a.index("--resume") + 1], "aaaa", "the temp's own, not the newest of its persona")
        self.run_("daniel", "--restart")
        a = self.terms()["daniel"]["argv"]; self.assertEqual(a[a.index("--resume") + 1], "bbbb")
        self.run_("daniel", "--restart", "--fresh")
        a = self.terms()["daniel"]["argv"]; sid = a[a.index("--session-id") + 1]
        self.assertEqual(json.load(open(f"{self.D}/sessions.json"))["daniel"]["id"], sid, "remembered for the next start")

    def test_unknown_names_and_runtimes(self):
        self.assertIn("not on any floor", self.run_("nobody", ok=False).stderr)
        self.assertIn("its runtimes are: claude, codex", self.run_("daniel", "--runtime", "gpt", ok=False).stderr)
        os.remove(f"{self.H}/.local/bin/hermes"); self.env["PATH"] = f"{self.H}/.local/bin:/usr/bin:/bin"
        self.assertIn("hermes is not installed", self.run_("daniel", "--runtime", "hermes", ok=False).stderr)
        self.assertFalse(os.path.exists(f"{self.H}/terms.json") and "daniel" in self.terms(), "no terminal that would die at once")

    def test_save_only_and_dry(self):
        self.run_("daniel2", "--runtime", "codex", "--save-only")
        self.assertEqual(json.load(open(f"{self.D}/temps.json"))[0]["runtime"], "codex")
        out = self.run_("daniel", "--dry").stdout; self.assertIn("claude --agent daniel-dev", out)
        self.assertFalse(os.path.exists(f"{self.H}/hc.log") and self.runs(), "nothing was started")

    def test_each_cli_gets_its_first_message_its_own_way(self):
        self.run_("daniel", "--runtime", "opencode")
        a = self.terms()["daniel"]["argv"]; self.assertEqual(a[2:4], ["opencode", "--prompt"])
        self.assertIn("Your Herdr name is `daniel`", a[4], "the reader finds their session by this line")
        self.run_("daniel2", "--runtime", "hermes")
        a = self.terms()["daniel2"]["argv"]; self.assertEqual(a[2:], ["hermes", "--yolo"], "Hermes takes no first message on its command line")
        sent = [json.loads(l) for l in open(f"{self.H}/sent.log")]
        self.assertEqual(sent[0][0], "daniel2"); self.assertIn("Your Herdr name is `daniel2`", sent[0][1]); self.assertIn("DEV-7", sent[0][1])

    def test_model_and_level_per_runtime(self):
        self.run_("daniel", "--runtime", "codex", "--model", "gpt-x", "--effort", "high")
        a = self.terms()["daniel"]["argv"]
        self.assertEqual(a[2:7], ["codex", "-c", 'model_reasoning_effort="high"', "-m", "gpt-x"])
        p = json.load(open(f"{self.D}/team.json"))["personas"][0]
        self.assertEqual(p["harness"], {"codex": {"model": "gpt-x", "effort": "high"}}, "kept for that runtime")
        self.run_("daniel", "--runtime", "claude", "--restart")
        a = self.terms()["daniel"]["argv"]; self.assertNotIn("gpt-x", a, "a Codex model never reaches Claude")
        self.run_("daniel", "--runtime", "claude", "--effort", "max", "--restart")
        a = self.terms()["daniel"]["argv"]; self.assertEqual(a[2:5], ["claude", "--effort", "max"])
        self.run_("daniel", "--runtime", "codex", "--effort", "", "--restart")
        a = self.terms()["daniel"]["argv"]; self.assertEqual(a[2:5], ["codex", "-m", "gpt-x"], "back on Codex with its model; the level cleared")
        i = json.loads(self.run_("daniel", "--info").stdout)
        self.assertEqual(i["runtime"], "codex"); self.assertTrue(i["running"])
        by = {r["key"]: r for r in i["runtimes"]}
        self.assertEqual((by["codex"]["model"], by["codex"]["effort"]), ("gpt-x", "")); self.assertEqual(by["claude"]["effort"], "max")
        self.assertFalse(by["hermes"]["takesEffort"]); self.assertIn("max", by["claude"]["efforts"])
        self.assertIn("own settings", self.run_("daniel", "--runtime", "hermes", "--effort", "high", ok=False).stderr)
        self.assertIn("levels", self.run_("daniel", "--runtime", "claude", "--effort", "huge", ok=False).stderr)
        self.assertIn("only", self.run_("daniel", "--model", "x;rm -rf", ok=False).stderr)

    def test_a_temps_older_claude_model(self):
        lst = json.load(open(f"{self.D}/temps.json")); lst[0]["model"] = "opus"; json.dump(lst, open(f"{self.D}/temps.json", "w"))
        self.run_("daniel2"); a = self.terms()["daniel2"]["argv"]; self.assertEqual(a[a.index("--model") + 1], "opus")
        self.run_("daniel2", "--model", "sonnet", "--restart"); a = self.terms()["daniel2"]["argv"]; self.assertEqual(a[a.index("--model") + 1], "sonnet")
        x = json.load(open(f"{self.D}/temps.json"))[0]; self.assertNotIn("model", x); self.assertEqual(x["harness"]["claude"]["model"], "sonnet")


if __name__ == "__main__":
    unittest.main()
