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
    st[n] = {"state": "live", "address": "t-" + n, "agent": "codex" if any(os.path.basename(x) == "codex" for x in argv) else "claude-code", "argv": argv}
if a[:1] != ["ls"]: json.dump(st, open(f, "w"))
'''
# pi as its --list-models answers: the models it has credentials for, and whether each thinks
PI = r'''#!/bin/sh
[ "$1" = "--list-models" ] || exit 0
cat <<'T'
provider    model                         context  max-out  thinking  images
openrouter  deepseek/deepseek-v4.1-flash  1.0M     393.2K   yes       yes
openrouter  moonshotai/kimi-k3.1-pro      1.0M     943.7K   yes       yes
openrouter  openai/gpt-5.1-chat           128K     16.4K    no        yes
openrouter  qwen/qwen3-max                256K     32.8K    yes       no
T
'''
PI_MODELS = {"providers": {"openrouter": {"models": [
    {"id": "moonshotai/kimi-k3.1-pro", "reasoning": True, "thinkingLevelMap": {"minimal": None, "low": None, "medium": None, "high": "high"}},
    {"id": "deepseek/deepseek-v4.1-flash", "reasoning": True, "thinkingLevelMap": {"minimal": None, "low": None, "medium": None, "high": "high", "xhigh": "max"}},
    {"id": "acme/no-key-for-it", "reasoning": True}]}}}
CODEX_MODELS = {"models": [
    {"slug": "gpt-big", "visibility": "list", "supported_reasoning_levels": [{"effort": e} for e in ("low", "medium", "high", "xhigh", "max", "ultra")]},
    {"slug": "gpt-small", "visibility": "list", "supported_reasoning_levels": [{"effort": e} for e in ("low", "medium", "high")]},
    {"slug": "gpt-old", "visibility": "hide", "supported_reasoning_levels": [{"effort": "minimal"}, {"effort": "low"}]}]}


class Start(unittest.TestCase):
    def setUp(self):
        self.H = tempfile.mkdtemp(prefix="start-"); B = f"{self.H}/.local/bin"; os.makedirs(B)
        self.D = f"{self.H}/.omniloy-team"; os.makedirs(self.D); os.makedirs(f"{self.H}/.claude/agents")
        for n, body in (("hc", HC), ("herdr-app", '#!/bin/sh\necho \'{"spaces": []}\'\n'), ("pi", PI), *((c, "#!/bin/sh\n") for c in ("claude", "codex", "opencode", "hermes"))):
            open(f"{B}/{n}", "w").write(body); os.chmod(f"{B}/{n}", 0o755)
        json.dump({"name": "Dev Team", "lead": "lucia", "tabPrefix": "team-", "runtimes": {
            "claude": {"argv": ["claude", "--agent", "{slug}"]},
            "codex": {"argv": ["codex", "--no-daemon", "-C", "{teamDir}"], "promptFromFile": True},
            "opencode": {"argv": ["opencode"], "promptFromFile": True, "promptFlag": "--prompt"},
            "hermes": {"argv": ["hermes", "--yolo"], "promptFromFile": True, "firstMessage": "type"},
            "pi": {"argv": ["pi"], "promptFromFile": True}},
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

    def test_herdr_not_answering_is_opened_and_asked_again(self):
        B = f"{self.H}/.local/bin"
        open(f"{B}/herdr-app", "w").write(f'#!/bin/sh\n[ -e {self.H}/app-open ] || exit 1\n'
            'echo \'{"spaces": [{"id": "sp-dev", "name": "Dev Team", "tabs": [{"id": "team-office"}]}]}\'\n')
        open(f"{B}/open-herdr", "w").write(f"#!/bin/sh\ntouch {self.H}/app-open\n"); os.chmod(f"{B}/open-herdr", 0o755)
        self.env["TEAM_HERDR_OPEN"] = f"{B}/open-herdr"
        self.run_("daniel")
        self.assertTrue(os.path.exists(f"{self.H}/app-open"), "the app was opened")
        self.assertIn("herdr.space=sp-dev", self.runs()[-1], "and the terminal got the floor's space")

    def test_herdr_that_never_answers_still_starts_and_warns(self):
        B = f"{self.H}/.local/bin"
        open(f"{B}/herdr-app", "w").write("#!/bin/sh\nexit 1\n")
        open(f"{B}/open-herdr", "w").write("#!/bin/sh\n"); os.chmod(f"{B}/open-herdr", 0o755)
        self.env.update(TEAM_HERDR_OPEN=f"{B}/open-herdr", TEAM_HERDR_WAIT="3")
        r = self.run_("daniel")
        self.assertIn("no tab", r.stderr); self.assertFalse(any(x.startswith("herdr.space=") for x in self.runs()[-1]))
        self.assertIn("daniel", self.terms(), "the person is started anyway")
        import time; t0 = time.time(); self.run_("lucia")
        self.assertLess(time.time() - t0, 2.5, "a second start right after does not wait for the app again")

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

    def test_restarting_yourself_goes_on_after_your_session_ends(self):
        self.run_("daniel")
        r = subprocess.run([sys.executable, START, "daniel", "--runtime", "codex", "--restart"], env={**self.env, "HC_TERMINAL_ID": "t-daniel"},
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr); self.assertIn("from outside this session", r.stdout)
        import time
        for _ in range(100):
            if self.terms().get("daniel", {}).get("agent") == "codex": break
            time.sleep(0.2)
        self.assertEqual(self.terms()["daniel"]["agent"], "codex", "the new session came up although the old one (and the command's terminal) ended")

    def test_a_move_to_another_claude_account_starts_a_new_conversation_from_the_handover(self):
        B = f"{self.H}/.local/bin"
        open(f"{B}/claude-personal", "w").write('#!/bin/sh\nexport CLAUDE_CONFIG_DIR="$HOME/.claude-personal"\nexec claude "$@"\n'); os.chmod(f"{B}/claude-personal", 0o755)
        t = json.load(open(f"{self.D}/team.json")); t["runtimes"]["claude-personal"] = {"argv": ["claude-personal", "--agent", "{slug}"]}; json.dump(t, open(f"{self.D}/team.json", "w"))
        P = f"{self.H}/.claude/projects/" + "".join(c if c.isalnum() else "-" for c in self.D); os.makedirs(P)
        open(f"{P}/bbbb.jsonl", "w").write('{"agentSetting":"daniel-dev","x":"Start your shift"}\n')
        os.makedirs(f"{self.D}/handover"); open(f"{self.D}/handover/daniel.md", "w").write("state\n")
        self.run_("daniel")
        a = self.terms()["daniel"]["argv"]; self.assertIn("--resume", a, "same account: resumed")
        self.run_("daniel", "--runtime", "claude-personal", "--restart")
        a = self.terms()["daniel"]["argv"]
        self.assertNotIn("--resume", a, "another account's conversation is not resumed (it would stop at Claude's account question)")
        self.assertIn("read your handover first", a[-1])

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

    def test_a_continued_conversation_wins_over_the_one_the_terminal_started_with(self):
        P = f"{self.H}/.claude/projects/" + "".join(c if c.isalnum() else "-" for c in self.D); os.makedirs(P)
        for sid in ("aaaa", "cccc"): open(f"{P}/{sid}.jsonl", "w").write('{"agentSetting":"daniel-dev","x":"Start your shift"}\n')
        json.dump({"daniel": {"state": "live", "address": "t-daniel", "agent": "claude-code", "argv": ["claude", "--resume", "aaaa"]}}, open(f"{self.H}/terms.json", "w"))
        json.dump({"daniel": {"id": "cccc", "runtime": "claude"}}, open(f"{self.D}/sessions.json", "w"))
        self.run_("daniel", "--restart"); a = self.terms()["daniel"]["argv"]; self.assertEqual(a[a.index("--resume") + 1], "cccc")

    def test_a_floor_that_is_not_in_the_registry_is_found_through_its_own_folder(self):
        # a floor being tried by hand: its office page and its starter say which floor they act for (TEAM_DIR)
        d = f"{self.H}/.omniloy-tryout"; os.makedirs(d); t = json.load(open(f"{self.D}/team.json"))
        t["personas"] = [{"slug": "harper-lead", "herdrName": "harper", "name": "Harper Lane", "role": "Lead", "runtime": "claude"}]
        json.dump(t, open(f"{d}/team.json", "w"))
        self.assertIn("not on any floor", self.run_("harper", "--info", ok=False).stderr)
        self.env["TEAM_DIR"] = d
        i = json.loads(self.run_("harper", "--info").stdout); self.assertEqual((i["who"], i["name"]), ("harper", "Harper Lane"))
        self.assertEqual(json.loads(self.run_("daniel", "--info").stdout)["who"], "daniel", "people of the registered floors are found as before")
        self.assertIn("not on any floor", self.run_("nobody", "--info", ok=False).stderr)
        self.run_("harper", "--runtime", "codex", "--save-only")
        self.assertEqual(json.load(open(f"{d}/team.json"))["personas"][0]["runtime"], "codex", "saved in that floor's own file")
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

    # A runtime whose argv already names a model (its default), and people who chose another one: a temp hired as
    # Fable before `harness` existed (only its older "model") and a person with harness[runtime].model and effort.
    def with_default_model(self):
        t = json.load(open(f"{self.D}/team.json"))
        t["runtimes"]["claude-personal"] = {"argv": ["claude", "--model", "claude-opus-5-5", "--chrome", "--agent", "{slug}"]}
        t["personas"][0].update(runtime="claude-personal", harness={"claude-personal": {"model": "claude-fable-5-2", "effort": "high"}})
        json.dump(t, open(f"{self.D}/team.json", "w"))
        lst = json.load(open(f"{self.D}/temps.json")); lst[0].update(runtime="claude-personal", model="claude-fable-5-2"); lst[0].pop("harness", None)
        json.dump(lst, open(f"{self.D}/temps.json", "w"))
    def assertFable(self, a, effort=None):
        self.assertEqual(a.count("--model"), 1, f"one --model, the runtime's default replaced: {a}")
        self.assertEqual(a[a.index("--model") + 1], "claude-fable-5-2", "the saved model, not the runtime's default")
        if effort: self.assertEqual(a[a.index("--effort") + 1], effort)

    def test_a_temps_legacy_model_replaces_the_runtimes_default_model(self):
        self.with_default_model()
        self.run_("daniel2"); self.assertFable(self.terms()["daniel2"]["argv"])
        self.run_("daniel", "--restart"); self.assertFable(self.terms()["daniel"]["argv"], "high")

    def test_launchers_that_build_their_own_command_line_keep_the_saved_model(self):
        self.with_default_model()
        r = subprocess.run([sys.executable, f"{ROOT}/bin/omniloy-team", "start", "daniel"], env={**self.env, "OMNILOY_TEAM_DIR": self.D}, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout); self.assertFable(self.terms()["daniel"]["argv"], "high")
        os.remove(f"{self.H}/terms.json")
        r = subprocess.run([sys.executable, f"{ROOT}/bin/office-up", "--team", self.D, "--revive", "daniel"], env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout); self.assertFable(self.terms()["daniel"]["argv"], "high")
        # office-floor on: a parked temp's command line (as Herdr kept it: env, the full path) gets its saved model now
        probe = ("import ast, os, re, sys, json\nsrc = open(sys.argv[1]).read()\n"
                 "fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == 'chosen_now')\n"
                 "ns = {'os': os, 're': re, 'sys': sys, 'team_of': lambda port: sys.argv[2], '__file__': sys.argv[1]}\n"
                 "exec(compile(ast.Module([fn], []), sys.argv[1], 'exec'), ns)\n"
                 "argv = ['env', 'TEAM_DIR=' + sys.argv[2], '/somewhere/claude', '--model', 'claude-opus-5-5', '--chrome', '--agent', 'daniel-dev', '--resume', 'sid', 'note']\n"
                 "print(json.dumps([ns['chosen_now']('4317', 'daniel2', {'labels': {'team.runtime': 'claude-personal'}}, argv),\n"
                 "                  ns['chosen_now']('4317', 'someone', {'labels': {}}, argv)]))\n")
        r = subprocess.run([sys.executable, "-c", probe, f"{ROOT}/bin/office-floor", self.D], env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr); temp, other = json.loads(r.stdout)
        self.assertEqual(temp[:3], ["env", f"TEAM_DIR={self.D}", "/somewhere/claude"]); self.assertFable(temp)
        self.assertEqual(other[other.index("--model") + 1], "claude-opus-5-5", "not a temp: its command line as parked")

    def test_turning_a_floor_on_starts_a_cli_that_reads_its_prompt_after_a_flag(self):
        # office-floor on -> office-up --revive: Antigravity takes its first message only after -i (a bare argument is
        # an error and the session ends at once); the reason they were started leads that message
        t = json.load(open(f"{self.D}/team.json"))
        t["runtimes"]["antigravity"] = {"argv": ["agy", "--model", "gemini-4-neon"], "promptFromFile": True, "promptFlag": "-i"}
        t["personas"][0]["runtime"] = "antigravity"; json.dump(t, open(f"{self.D}/team.json", "w"))
        open(f"{self.H}/.local/bin/agy", "w").write("#!/bin/sh\n"); os.chmod(f"{self.H}/.local/bin/agy", 0o755)
        r = subprocess.run([sys.executable, f"{ROOT}/bin/office-up", "--team", self.D, "--revive", "daniel", "--note", "Your floor was turned on again."],
                           env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        a = self.terms()["daniel"]["argv"]; i = a.index("-i")
        self.assertEqual(a[i - 2:i], ["--model", "gemini-4-neon"]); self.assertEqual(len(a), i + 2, "the message is the one value after -i")
        self.assertTrue(a[i + 1].startswith("Your Herdr name is `daniel`."), a[i + 1][:80])
        self.assertIn("Your floor was turned on again.", a[i + 1]); self.assertIn("You are Daniel, a developer.", a[i + 1])

    def omniloy_team(self, *a, team=None):
        return subprocess.run([sys.executable, f"{ROOT}/bin/omniloy-team", "start", *a], env={**self.env, "OMNILOY_TEAM_DIR": team or self.D},
                              capture_output=True, text=True, timeout=60)

    def test_omniloy_team_start_goes_through_team_start(self):
        r = self.omniloy_team("daniel", "--dry"); self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertIn("cwd ", r.stdout); self.assertFalse(os.path.exists(f"{self.H}/terms.json"), "--dry starts nobody")
        self.assertIn("unknown option", self.omniloy_team("daniel", "--restart").stderr)
        r = self.omniloy_team("daniel"); self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertEqual(self.terms()["daniel"]["argv"][:2], ["env", f"TEAM_DIR={self.D}"]); self.assertIn("started", r.stdout)
        self.assertIn("already running", self.omniloy_team("daniel").stdout)
        # a name team-start finds on another floor: refused, nothing started there
        M = f"{self.H}/.omniloy-misc"; os.makedirs(M); shutil.copy(f"{self.D}/team.json", f"{M}/team.json")
        os.remove(f"{self.H}/terms.json")
        r = self.omniloy_team("daniel", team=M); self.assertIn("another floor", r.stdout); self.assertFalse(os.path.exists(f"{self.H}/terms.json"))

    def test_context_settings_reach_the_launch(self):
        t = json.load(open(f"{self.D}/team.json")); t["context"] = {"claudeaiConnectors": False}; t["personas"][0]["context"] = {"autoCompactWindow": 200000}
        json.dump(t, open(f"{self.D}/team.json", "w"))
        self.run_("daniel"); a = self.terms()["daniel"]["argv"]
        self.assertIn("ENABLE_CLAUDEAI_MCP_SERVERS=false", a); self.assertLess(a.index("ENABLE_CLAUDEAI_MCP_SERVERS=false"), a.index("claude"))
        self.assertEqual(a[a.index("--settings") + 1], '{"autoCompactWindow": 200000}')
        self.run_("lucia"); self.assertNotIn("--settings", self.terms()["lucia"]["argv"], "the person's own setting only")

    def test_pi_offers_each_model_the_levels_pi_gives_it(self):
        os.makedirs(f"{self.H}/.pi/agent"); json.dump(PI_MODELS, open(f"{self.H}/.pi/agent/models.json", "w"))
        pi = {r["key"]: r for r in json.loads(self.run_("daniel", "--info").stdout)["runtimes"]}["pi"]
        self.assertEqual(pi["models"][:2], ["openrouter/moonshotai/kimi-k3.1-pro", "openrouter/deepseek/deepseek-v4.1-flash"], "models.json's own first, in its order")
        self.assertNotIn("openrouter/acme/no-key-for-it", pi["models"], "only what pi has credentials for")
        by = pi["effortsBy"]
        self.assertEqual(by["openrouter/moonshotai/kimi-k3.1-pro"], ["off", "high"])
        self.assertEqual(by["openrouter/deepseek/deepseek-v4.1-flash"], ["off", "high", "xhigh"], "xhigh only when the map names it")
        self.assertEqual(by["openrouter/qwen/qwen3-max"], ["off", "minimal", "low", "medium", "high"], "a thinking model: pi's default levels")
        self.assertEqual(by["openrouter/openai/gpt-5.1-chat"], [], "a model that does not think: no level")
        self.assertEqual(pi["efforts"], ["off", "minimal", "low", "medium", "high", "xhigh"])
        kimi = "openrouter/moonshotai/kimi-k3.1-pro"
        self.assertIn("levels: off, high", self.run_("daniel", "--runtime", "pi", "--model", kimi, "--effort", "xhigh", ok=False).stderr)
        self.assertFalse(os.path.exists(f"{self.H}/hc.log") and self.runs(), "nothing started")
        self.run_("daniel", "--runtime", "pi", "--model", kimi, "--effort", "high")
        a = self.terms()["daniel"]["argv"]; self.assertEqual(a[2:7], ["pi", "--thinking", "high", "--model", kimi])
        r = self.run_("daniel", "--runtime", "pi", "--effort", "low", "--restart", ok=False)
        self.assertIn(f"{kimi} levels", r.stderr, "the saved model's levels when no --model is given")
        self.assertIn("takes no reasoning level", self.run_("daniel", "--runtime", "pi", "--model", "openrouter/openai/gpt-5.1-chat", "--effort", "low", "--restart", ok=False).stderr)
        self.assertIn("levels: off, high, xhigh", self.run_("daniel", "--runtime", "pi", "--model", "deepseek/deepseek-v4.1-flash", "--effort", "medium", "--restart", ok=False).stderr, "pi takes a model without its provider")
        self.run_("daniel", "--runtime", "pi", "--model", "some/unknown-model", "--effort", "minimal", "--restart")   # pi does not say: its own list
        self.assertIn("pi levels", self.run_("daniel", "--runtime", "pi", "--model", "some/unknown-model", "--effort", "max", "--restart", ok=False).stderr)

    def test_without_pi_nothing_breaks(self):
        os.remove(f"{self.H}/.local/bin/pi"); self.env["PATH"] = f"{self.H}/.local/bin:/usr/bin:/bin"
        pi = {r["key"]: r for r in json.loads(self.run_("daniel", "--info").stdout)["runtimes"]}["pi"]
        self.assertEqual((pi["models"], pi["effortsBy"]), ([], {})); self.assertIn("xhigh", pi["efforts"])

    def test_codex_levels_come_from_its_model_list(self):
        os.makedirs(f"{self.H}/.codex"); json.dump(CODEX_MODELS, open(f"{self.H}/.codex/models_cache.json", "w"))
        cx = {r["key"]: r for r in json.loads(self.run_("daniel", "--info").stdout)["runtimes"]}["codex"]
        self.assertEqual(cx["models"], ["gpt-big", "gpt-small"], "a hidden model is not offered")
        self.assertEqual(cx["efforts"], ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"])
        self.assertEqual(cx["effortsBy"]["gpt-old"], ["minimal", "low"], "but its levels are known")
        self.assertIn("gpt-small levels: low, medium, high", self.run_("daniel", "--runtime", "codex", "--model", "gpt-small", "--effort", "ultra", ok=False).stderr)
        self.run_("daniel", "--runtime", "codex", "--model", "gpt-big", "--effort", "ultra")
        self.assertIn('model_reasoning_effort="ultra"', self.terms()["daniel"]["argv"])

    def test_antigravity_model_level_and_environment(self):
        B = f"{self.H}/.local/bin"
        open(f"{B}/agy", "w").write('#!/bin/sh\n[ "$1" = models ] && [ "$AGY_ADC_AUTH" = true ] && printf "Fetching available models...\\ngemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-xhigh\\tGemini 4 Neon (XHigh)\\ngemini-4-neon-low\\tGemini 4 Neon (Low)\\ngemini-3.5-flash\\tGemini 3.5 Flash (High)\\ngemini-3.1-flash-lite\\tGemini 3.1 Flash Lite\\n"\nexit 0\n'); os.chmod(f"{B}/agy", 0o755)
        t = json.load(open(f"{self.D}/team.json"))
        t["runtimes"]["antigravity"] = {"argv": ["agy", "--dangerously-skip-permissions"], "promptFromFile": True, "promptFlag": "-i", "env": {"AGY_ADC_AUTH": "true", "BAD;": "x"}}
        json.dump(t, open(f"{self.D}/team.json", "w"))
        by = {r["key"]: r for r in json.loads(self.run_("daniel", "--info").stdout)["runtimes"]}["antigravity"]
        self.assertEqual(by["models"], ["gemini-4-neon", "gemini-3.5-flash", "gemini-3.1-flash-lite"], "one entry per model, the level is not part of it")
        self.assertEqual(by["effortsBy"]["gemini-4-neon"], ["low", "high", "xhigh"]); self.assertEqual(by["effortsBy"]["gemini-3.1-flash-lite"], [])
        self.assertIn("levels", self.run_("daniel", "--runtime", "antigravity", "--model", "gemini-4-neon", "--effort", "max", ok=False).stderr)
        self.run_("daniel", "--runtime", "antigravity", "--model", "gemini-4-neon", "--effort", "xhigh")
        a = self.terms()["daniel"]["argv"]
        self.assertEqual(a[2:4], ["AGY_ADC_AUTH=true", "agy"], "its own environment, and only names that are safe"); self.assertNotIn("BAD;=x", a)
        self.assertEqual(a[4:9], ["--effort", "xhigh", "--model", "gemini-4-neon", "--dangerously-skip-permissions"])
        self.assertEqual(a[-2], "-i"); self.assertIn("You are Daniel, a developer.", a[-1])

    def test_other_clis_get_the_featured_skills_note(self):
        B = f"{self.H}/.local/bin"
        open(f"{B}/team-skills", "w").write('#!/bin/sh\n[ "$1" = note ] && [ -n "$2" ] && echo "Featured skills on this floor: mx-tdd"\nexit 0\n'); os.chmod(f"{B}/team-skills", 0o755)
        self.run_("daniel", "--runtime", "opencode")
        self.assertTrue(self.terms()["daniel"]["argv"][-1].endswith("Featured skills on this floor: mx-tdd"), "Claude gets it from its hook; the others in their first message")
        open(f"{B}/team-skills", "w").write('#!/bin/sh\necho "(no featured skills on this floor)"\n'); os.chmod(f"{B}/team-skills", 0o755)
        self.run_("daniel", "--runtime", "opencode", "--restart")
        self.assertNotIn("featured skills", self.terms()["daniel"]["argv"][-1])


if __name__ == "__main__":
    unittest.main()
