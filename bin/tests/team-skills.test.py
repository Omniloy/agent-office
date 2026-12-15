#!/usr/bin/env python3
"""team-skills with a fake HOME: for each CLI it lists the skills that CLI loads for one person (from the places that
CLI reads, a same-named skill resolved the CLI's way), turns one off or on for that person only (saved in team.json or
temps.json), team-start then passes each CLI's own switch, and bad input is refused. Nothing live is touched."""
import json, os, subprocess, sys, tempfile, time, unittest, shutil, warnings
warnings.simplefilter("ignore", ResourceWarning)   # the fixtures' one-line open().write()
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKILLS, START = f"{ROOT}/bin/team-skills", f"{ROOT}/bin/team-start"
HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]; f = f"{H}/terms.json"
st = json.load(open(f)) if os.path.exists(f) else {}
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, **v} for n, v in st.items()]}))
elif a[:1] == ["kill"]: st.pop(a[1], None)
elif a[:1] == ["run"]:
    n = a[a.index("--name") + 1]; st[n] = {"state": "live", "agent": "x", "argv": a[a.index("--") + 1:]}
if a[:1] != ["ls"]: json.dump(st, open(f, "w"))
'''

def sk(path, name, desc="does a thing", body="The body.\n"):
    os.makedirs(path, exist_ok=True)
    head = f"---\nname: {name}\n" + (f"description: {desc}\n" if desc is not None else "") + "---\n"
    with open(f"{path}/SKILL.md", "w") as f: f.write(head + body)


class Skills(unittest.TestCase):
    def setUp(self):
        H = self.H = tempfile.mkdtemp(prefix="skills-"); B = f"{H}/.local/bin"; os.makedirs(B)
        D = self.D = f"{H}/.omniloy-team"; os.makedirs(f"{H}/.claude/agents")
        for n, body in (("hc", HC), ("herdr-app", '#!/bin/sh\necho \'{"spaces": []}\'\n'),
                        ("claude-personal", '#!/bin/sh\nexport CLAUDE_CONFIG_DIR="$HOME/.claude-personal"\nexec claude "$@"\n'),
                        *((c, "#!/bin/sh\nexit 0\n") for c in ("claude", "codex", "opencode", "pi", "hermes", "agy"))):
            open(f"{B}/{n}", "w").write(body); os.chmod(f"{B}/{n}", 0o755)
        os.makedirs(D)
        json.dump({"name": "Dev Team", "lead": "lucia", "tabPrefix": "team-", "runtimes": {
            "claude": {"argv": ["claude", "--agent", "{slug}"]},
            "claude-personal": {"argv": ["claude-personal", "--agent", "{slug}"]},
            "codex": {"argv": ["codex", "--no-daemon", "-C", "{teamDir}"], "promptFromFile": True},
            "opencode": {"argv": ["opencode"], "promptFromFile": True, "promptFlag": "--prompt"},
            "pi": {"argv": ["pi"], "promptFromFile": True},
            "hermes": {"argv": ["hermes", "--yolo"], "promptFromFile": True, "firstMessage": "type"},
            "antigravity": {"argv": ["agy"], "promptFromFile": True, "promptFlag": "-i"}},
            "personas": [{"slug": "daniel-dev", "herdrName": "daniel", "name": "Daniel", "role": "Dev", "runtime": "claude"},
                         {"slug": "lucia-product", "herdrName": "lucia", "name": "Lucia", "role": "Product", "runtime": "claude"}]},
            open(f"{D}/team.json", "w"))
        json.dump([{"slug": "daniel-dev-temp2", "agentSlug": "daniel-dev", "herdrName": "daniel2", "name": "Daniel 2 (temp)", "runtime": "codex",
                    "temp": True, "of": "daniel", "ticket": "DEV-7", "state": "working"}], open(f"{D}/temps.json", "w"))
        open(f"{H}/.claude/agents/daniel-dev.md", "w").write("---\nname: daniel-dev\n---\nYou are Daniel, a developer.\n")
        # Claude Code: user, floor (the team folder), plugin and claude.ai-synced skills; the personal account's own
        sk(f"{H}/.claude/skills/alpha", "alpha", "the user's alpha")
        sk(f"{D}/.claude/skills/alpha", "alpha", "the floor's alpha")
        sk(f"{D}/.claude/skills/floorie", "floorie", 'a "quoted" one', body="# Floorie\n\nStep one.\n")
        sk(f"{H}/.claude-personal/skills/beta", "beta")
        ip = f"{H}/.claude/plugins/cache/mk/plug/1.0"; sk(f"{ip}/skills/pskill", "pskill")
        json.dump({"version": 2, "plugins": {"plug@mk": [{"installPath": ip}], "offplug@mk": [{"installPath": ip}]}}, open(f"{H}/.claude/plugins/installed_plugins.json", "w"))
        json.dump({"enabledPlugins": {"plug@mk": True, "offplug@mk": False}}, open(f"{H}/.claude/settings.json", "w"))
        sk(f"{H}/.claude/skills/synced/acct1/docx", "docx"); json.dump({"lastUpdated": 5}, open(f"{H}/.claude/skills/synced/acct1/manifest.json", "w"))
        sk(f"{H}/.claude/skills/synced/acct0/old", "old"); json.dump({"lastUpdated": 1}, open(f"{H}/.claude/skills/synced/acct0/manifest.json", "w"))
        # the shared folder, Codex's own, pi's own, opencode's, Hermes', Antigravity's
        sk(f"{H}/.agents/skills/shared-one", "shared-one", "from the shared folder")
        sk(f"{H}/.agents/skills/synced/x/nested", "nested")
        sk(f"{H}/.agents/skills/.trash/gone", "gone")
        sk(f"{D}/.agents/skills/shared-one", "shared-one", "the floor's copy")
        sk(f"{H}/.codex/skills/cx-user", "cx-user"); sk(f"{H}/.codex/skills/.system/cx-sys", "cx-sys")
        sk(f"{H}/.codex/plugins/cache/mk2/cp/2.0/skills/cps", "cps"); sk(f"{H}/.codex/plugins/cache/mk2/cp/10.0/skills/cps", "cps", "the newest version")
        open(f"{H}/.codex/config.toml", "w").write('[plugins."cp@mk2"]\nenabled = true\n')
        sk(f"{H}/.pi/agent/skills/pi-user", "pi-user"); sk(f"{D}/.pi/skills/pi-floor", "pi-floor"); sk(f"{H}/.pi/agent/skills/no-desc", "no-desc", None)
        sk(f"{H}/.config/opencode/skills/oc-user", "oc-user")
        sk(f"{H}/.hermes/skills/cat/h-one", "h-one")
        sk(f"{H}/.gemini/antigravity-cli/builtin/skills/ag-b", "ag-b")
        self.env = {**os.environ, "HOME": H, "PATH": f"{B}:/usr/bin:/bin"}
        for k in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_DIR", "HERMES_HOME", "XDG_CONFIG_HOME", "TEAM_DIR"): self.env.pop(k, None)
    def tearDown(self): shutil.rmtree(self.H, ignore_errors=True)
    def run_(self, tool, *a, ok=True):
        r = subprocess.run([sys.executable, tool, *a], env=self.env, capture_output=True, text=True, timeout=60)
        if ok: self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r
    def js(self, who="daniel", *a):
        return json.loads(self.run_(SKILLS, who, *a, "--json").stdout)
    def by(self, j):
        out = {}
        for s in j["skills"]: out.setdefault(s["name"], []).append(s)
        return out
    def team(self): return json.load(open(f"{self.D}/team.json"))["personas"][0]
    def argv(self, who="daniel"):
        return [os.path.basename(x) if x.startswith(f"{self.H}/.local/bin/") else x for x in json.load(open(f"{self.H}/terms.json"))[who]["argv"]]

    def test_claude_code(self):
        t0 = time.time(); j = self.js(); self.assertLess(time.time() - t0, 3)
        self.assertEqual((j["who"], j["runtime"], j["cli"], j["running"], j["applyOn"]), ("daniel", "claude", "claude", False, "restart"))
        b = self.by(j)
        alpha = {s["source"]: s for s in b["alpha"]}
        self.assertTrue(alpha["user"]["active"]); self.assertFalse(alpha["floor"]["active"], "the personal skill beats the project one")
        self.assertIn("shadowed", alpha["floor"]["why"])
        self.assertEqual(b["floorie"][0]["source"], "floor"); self.assertEqual(b["floorie"][0]["description"], 'a "quoted" one')
        self.assertEqual(b["floorie"][0]["path"], f"{self.D}/.claude/skills/floorie")
        self.assertEqual((b["plug:pskill"][0]["source"], b["plug:pskill"][0]["invoke"]), ("plugin:plug", "/plug:pskill"))
        self.assertEqual(b["anthropic-skills:docx"][0]["invoke"], "/anthropic-skills:docx")
        self.assertNotIn("anthropic-skills:old", b, "only the newest synced account")
        for n in ("beta", "shared-one", "cx-user", "pi-user"): self.assertNotIn(n, b, f"{n} is not a Claude Code skill here")
        act = [s["active"] for s in j["skills"]]; self.assertEqual(act, sorted(act, reverse=True), "active first")
        self.assertEqual(b["alpha"][0]["invoke"], "/alpha")
        self.assertIn("The body.", self.run_(SKILLS, "daniel", "--summary", "alpha").stdout)
        self.assertIn("Step one.", self.run_(SKILLS, "daniel", "--summary", "floorie").stdout)

    def test_the_personal_account_has_its_own_user_skills(self):
        b = self.by(self.js("daniel", "--runtime", "claude-personal"))
        self.assertEqual(b["beta"][0]["source"], "user"); self.assertEqual(b["alpha"][0]["source"], "floor", "~/.claude/skills is the other account's")
        self.assertTrue(b["alpha"][0]["active"]); self.assertNotIn("plug:pskill", b)

    def test_codex(self):
        j = self.js("daniel2"); b = self.by(j)
        self.assertEqual((j["cli"], j["runtime"]), ("codex", "codex")); self.assertEqual(b["cx-user"][0]["invoke"], "$cx-user")
        self.assertEqual(b["cx-sys"][0]["source"], "builtin"); self.assertEqual(b["nested"][0]["source"], "shared")
        self.assertNotIn("gone", b, "a dot folder is skipped"); self.assertNotIn("alpha", b, "Codex does not read .claude/skills")
        self.assertNotIn("cps", b, "a plugin's skill is plugin:name")
        self.assertEqual(b["cp:cps"][0]["description"], "the newest version"); self.assertEqual(b["cp:cps"][0]["source"], "plugin:cp")
        self.assertEqual({s["source"] for s in b["shared-one"]}, {"floor", "shared"}); self.assertTrue(all(s["active"] for s in b["shared-one"]), "Codex keeps both")

    def test_pi_opencode_hermes_agy(self):
        j = self.js("daniel", "--runtime", "pi"); b = self.by(j)
        self.assertEqual(b["pi-user"][0]["invoke"], "/skill:pi-user"); self.assertEqual(b["pi-floor"][0]["source"], "floor")
        sh = {s["source"]: s for s in b["shared-one"]}; self.assertTrue(sh["floor"]["active"]); self.assertFalse(sh["shared"]["active"], "pi keeps the first")
        self.assertNotIn("no-desc", b, "pi does not load a skill without a description"); self.assertNotIn("alpha", b)
        b = self.by(self.js("daniel", "--runtime", "opencode"))
        self.assertEqual(b["customize-opencode"][0]["source"], "builtin"); self.assertEqual(b["oc-user"][0]["source"], "user")
        self.assertEqual(sum(s["active"] for s in b["alpha"]), 1, "one alpha is loaded"); self.assertIn("floorie", b)
        for rk, n in (("hermes", "h-one"), ("antigravity", "ag-b")):
            j = self.js("daniel", "--runtime", rk); s = self.by(j)[n][0]
            self.assertFalse(s["canToggle"]); self.assertTrue(s["why"]); self.assertTrue(s["active"])
            r = self.run_(SKILLS, "daniel", "--runtime", rk, "--off", n, ok=False)
            self.assertEqual(r.returncode, 1); self.assertIn("cannot turn one skill off", r.stderr)
        self.assertNotIn("skillsOff", self.team())

    def test_turning_off_and_on(self):
        r = self.run_(SKILLS, "daniel", "--off", "alpha"); self.assertIn("alpha off", r.stdout)
        self.assertEqual(self.team()["skillsOff"], {"claude": ["alpha"]})
        b = self.by(self.js()); self.assertFalse(any(s["active"] for s in b["alpha"])); self.assertIn("off for this person", b["alpha"][0]["why"])
        self.assertTrue(self.by(self.js("daniel", "--runtime", "pi"))["pi-user"][0]["active"], "only that runtime")
        self.assertTrue(all(s["active"] for s in self.by(self.js("lucia"))["alpha"][:1]), "only that person")
        self.run_(SKILLS, "daniel", "--off", "plug:pskill")
        self.assertEqual(self.team()["skillsOff"]["claude"], ["alpha", "plug:pskill"])
        self.run_(SKILLS, "daniel", "--on", "alpha"); self.run_(SKILLS, "daniel", "--on", "plug:pskill")
        self.assertNotIn("skillsOff", self.team(), "nothing left: the key goes")
        self.run_(SKILLS, "daniel2", "--off", "cx-user")
        self.assertEqual(json.load(open(f"{self.D}/temps.json"))[0]["skillsOff"], {"codex": ["cx-user"]}, "a temp's is kept in temps.json")

    def test_team_start_passes_each_clis_switch(self):
        self.run_(SKILLS, "daniel", "--off", "alpha"); self.run_(START, "daniel")
        a = self.argv(); i = a.index("--settings")
        self.assertEqual(json.loads(a[i + 1]), {"skillOverrides": {"alpha": "off"}}); self.assertEqual(a[2], "claude")
        self.run_(SKILLS, "daniel2", "--off", "cx-user"); self.run_(SKILLS, "daniel2", "--off", "cp:cps"); self.run_(START, "daniel2")
        a = self.argv("daniel2"); self.assertIn('skills.config=[{name="cp:cps",enabled=false},{name="cx-user",enabled=false}]', a)
        self.assertEqual(a[a.index('skills.config=[{name="cp:cps",enabled=false},{name="cx-user",enabled=false}]') - 1], "-c")
        self.run_(SKILLS, "daniel", "--runtime", "pi", "--off", "pi-user"); self.run_(START, "daniel", "--runtime", "pi", "--restart")
        a = self.argv(); self.assertIn("--no-skills", a)
        kept = [a[i + 1] for i, x in enumerate(a) if x == "--skill"]
        self.assertIn(f"{self.D}/.pi/skills/pi-floor", kept); self.assertIn(f"{self.D}/.agents/skills/shared-one", kept)
        self.assertNotIn(f"{self.H}/.pi/agent/skills/pi-user", kept); self.assertNotIn(f"{self.H}/.agents/skills/shared-one", kept, "only the one pi loads")
        self.assertNotIn("--settings", a, "Claude's switch stays with Claude")
        self.run_(SKILLS, "daniel", "--runtime", "opencode", "--off", "oc-user"); self.run_(START, "daniel", "--runtime", "opencode", "--restart")
        a = self.argv(); oc = [x for x in a if x.startswith("OPENCODE_CONFIG_CONTENT=")]
        self.assertEqual(len(oc), 1); self.assertEqual(json.loads(oc[0].split("=", 1)[1]), {"permission": {"skill": {"oc-user": "deny"}}})
        self.assertLess(a.index(oc[0]), a.index("opencode"), "an environment word, before the program")
        self.assertTrue(self.js()["running"])
        self.run_(START, "lucia"); self.assertNotIn("--settings", self.argv("lucia"), "nobody else's")

    def test_a_launcher_that_passes_no_team_folder(self):
        """omniloy-team, office-up and office-floor call with_choice without the folder: pi still gets its --skill list."""
        self.run_(SKILLS, "daniel", "--runtime", "pi", "--off", "pi-user")
        code = ("import importlib.machinery as m, importlib.util as u, json, sys\n"
                f"l = m.SourceFileLoader('ts', {START!r}); ts = u.module_from_spec(u.spec_from_loader('ts', l)); l.exec_module(ts)\n"
                "d, t, p, temp = ts.find('daniel')\n"
                "print(json.dumps(ts.with_choice(['pi'], p, 'pi', t['runtimes']['pi'])))")
        r = subprocess.run([sys.executable, "-c", code], env=self.env, capture_output=True, text=True, timeout=60, cwd=self.H)
        self.assertEqual(r.returncode, 0, r.stderr)
        a = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertIn("--no-skills", a); kept = [a[i + 1] for i, x in enumerate(a) if x == "--skill"]
        self.assertIn(f"{self.D}/.pi/skills/pi-floor", kept, "the person's floor, not the caller's cwd")
        self.assertNotIn(f"{self.H}/.pi/agent/skills/pi-user", kept)

    def test_bad_input(self):
        for bad in ("x;rm", "a b", "", "x" * 101, "../up"):
            r = self.run_(SKILLS, "daniel", "--off", bad, ok=False); self.assertEqual(r.returncode, 1, bad); self.assertIn("only", r.stderr)
        r = self.run_(SKILLS, "daniel", "--off", "nope", ok=False); self.assertEqual(r.returncode, 1); self.assertIn("no skill named", r.stderr)
        r = self.run_(SKILLS, "daniel", "--off", "alpha", "--on", "alpha", ok=False); self.assertEqual(r.returncode, 1)
        self.assertIn("not on any floor", self.run_(SKILLS, "nobody", "--json", ok=False).stderr)
        self.assertIn("no runtime", self.run_(SKILLS, "daniel", "--runtime", "gpt", "--json", ok=False).stderr)
        self.assertIn("no skill named", self.run_(SKILLS, "daniel", "--summary", "nope", ok=False).stderr)
        self.run_(SKILLS, "daniel", "--off", "--json", ok=False)
        self.assertNotIn("skillsOff", self.team(), "nothing saved")
        t = json.load(open(f"{self.D}/team.json")); t["personas"][0]["skillsOff"] = {"claude": ["ok-one", "bad;one", 7]}
        json.dump(t, open(f"{self.D}/team.json", "w"))
        self.run_(START, "daniel", "--dry")
        out = self.run_(START, "daniel", "--dry").stdout; self.assertIn('{"skillOverrides":{"ok-one":"off"}}', out, "a bad saved name never reaches a command line")

    def test_one_tool_answers_both_kinds_of_command(self):
        """team-skills is both the per-person skills list and the featured-skills note: a person's name and the
        note/hook/status words each reach their own half."""
        os.makedirs(f"{self.D}/.claude/skills/fix-it"); open(f"{self.D}/.claude/skills/fix-it/SKILL.md", "w").write("---\nname: fix-it\ndescription: Fix one thing.\n---\n")
        json.dump({"skills": [{"id": "fix-it", "note": "use it for bugs"}]}, open(f"{self.D}/skill-focus.json", "w"))
        self.assertIn("`fix-it`: use it for bugs", self.run_(SKILLS, "note", self.D).stdout)
        r = subprocess.run([sys.executable, SKILLS, "hook"], input=json.dumps({"agent_type": "daniel-dev"}), env={**self.env, "TEAM_DIR": self.D}, capture_output=True, text=True, timeout=60)
        self.assertEqual(json.loads(r.stdout)["hookSpecificOutput"]["hookEventName"], "SessionStart")
        self.assertIn("OFF", self.run_(SKILLS, "status").stdout)
        self.assertEqual(self.js()["who"], "daniel", "a person's name still lists their skills")

    def test_the_session_hook_remembers_a_continued_conversation(self):
        """Resume and compact give a conversation a new id; the hook keeps sessions.json on it, for that person only."""
        json.dump({"daniel": {"state": "live", "address": "t-daniel", "argv": []}}, open(f"{self.H}/terms.json", "w"))
        def hook(sid, agent, term="t-daniel"):
            r = subprocess.run([sys.executable, SKILLS, "hook"], input=json.dumps({"agent_type": agent, "session_id": sid}), capture_output=True, text=True, timeout=60,
                               env={**self.env, "TEAM_DIR": self.D, "HC_TERMINAL_ID": term, "TEAM_HC": f"{self.H}/.local/bin/hc"})
            self.assertEqual(r.returncode, 0, r.stderr)
            f = f"{self.D}/sessions.json"; return (json.load(open(f)) if os.path.exists(f) else {}).get("daniel", {}).get("id")
        self.assertEqual(hook("s1", "daniel-dev"), "s1"); self.assertEqual(hook("s2", "daniel-dev"), "s2", "the newest one")
        self.assertEqual(hook("s3", "lucia-product"), "s2", "another persona in that terminal changes nothing")
        self.assertEqual(hook("s4", ""), "s2", "nor a nested claude with no persona"); self.assertEqual(hook("s5", "daniel-dev", "t-none"), "s2", "nor a terminal Herdr does not know")

if __name__ == "__main__":
    unittest.main()
