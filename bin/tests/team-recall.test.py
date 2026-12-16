#!/usr/bin/env python3
"""team-recall on every CLI the office runs, with a fake HOME: each CLI's own record of a conversation that was compacted,
team-recall run as a command of that CLI (a stand-in program with the CLI's name above it), and what was said before the
compaction found again. Then the floor's page: written, refreshed, added to, and what it refuses. Nothing live is touched."""
import json, os, re, sqlite3, subprocess, sys, tempfile, time, unittest, shutil, warnings
warnings.simplefilter("ignore", ResourceWarning)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); TOOL = f"{ROOT}/bin/team-recall"
NOW = time.time(); ISO = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(NOW))
TOLD, CMD, GOT, FILE = "Fix the login page of the clinic", "npm run test:login -- --port 41207", "41 passed, kiosk lane green", "/work/lanes/x/login.ts"
SUMMARY = "SUMMARY-TEXT the user wanted something about login"
FIRST = "Your Herdr name is `{n}`.\n\n" + TOLD

def jl(f, rows):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w") as h: h.write("\n".join(json.dumps(r) for r in rows) + "\nnot json\n")

class Base(unittest.TestCase):
    def setUp(self):
        self.H = os.path.realpath(tempfile.mkdtemp(prefix="recall-")); self.D = f"{self.H}/.omniloy-team"; self.B = f"{self.H}/.local/bin"
        os.makedirs(self.B); os.makedirs(f"{self.D}/memory"); os.makedirs(f"{self.H}/.claude/agents")
        with open(f"{self.D}/team.json", "w") as f:
            json.dump({"name": "Dev", "lead": "lucia", "personas": [{"slug": "lucia-product", "herdrName": "lucia", "name": "Lucia"}], "runtimes": {}}, f)
        for p in (f"{self.D}/RULES.md", f"{self.D}/memory/lucia-product.md", f"{self.H}/.claude/agents/lucia-product.md"): open(p, "w").write("x\n")
        open(f"{self.B}/hc", "w").write('#!/bin/sh\necho \'{"terminals": [{"name": "lucia", "address": "t9"}]}\'\n'); os.chmod(f"{self.B}/hc", 0o755)
        # a stand-in for a CLI: a program with its name that runs one command, as the CLI runs its agent's commands
        for c in ("claude", "codex", "pi", "opencode", "hermes", "agy"):
            open(f"{self.B}/{c}", "w").write("import subprocess, sys\nsys.exit(subprocess.run(sys.argv[1:]).returncode)\n")
        self.env = {"HOME": self.H, "PATH": f"{self.B}:/usr/bin:/bin:/usr/sbin:/sbin", "TEAM_DIR": self.D, "HC_TERMINAL_ID": "t9"}
    def tearDown(self): shutil.rmtree(self.H, ignore_errors=True)
    def run_in(self, cli, *a, env=None, ok=True):
        r = subprocess.run([sys.executable, f"{self.B}/{cli}", sys.executable, TOOL, *a], cwd=self.D, env={**self.env, **(env or {})}, capture_output=True, text=True)
        self.assertEqual(r.returncode == 0, ok, r.stdout + r.stderr); self.assertNotIn("Traceback", r.stderr); return r.stdout + r.stderr

class Conversations(Base):
    def check(self, cli, env=None, name="lucia"):
        out = self.run_in(cli, env=env)
        self.assertIn(f"You are Lucia ({name})", out); self.assertIn(TOLD, out); self.assertIn(CMD, out); self.assertIn(FILE, out)
        self.assertNotIn("SUMMARY-TEXT", out, "the CLI's own summary is not something the agent was told")
        for f in ("agents/lucia-product.md", "memory/lucia-product.md", "RULES.md"): self.assertIn(f, out)
        hit = self.run_in(cli, "find", "kiosk", "41", env=env); self.assertIn(GOT, hit); self.assertIn("(1 of 1", hit)
        n = re.search(r"\[(\d+)\]", hit)[1]; self.assertIn(GOT, self.run_in(cli, "show", n, env=env))
        miss = self.run_in(cli, "find", "zebra", env=env); self.assertIn("No entry of this", miss); self.assertIn(CMD, miss)
        self.assertIn("hold 1 of the 2 words", self.run_in(cli, "find", "kiosk", "zebra", env=env))
        if cli != "claude": self.assertIn("No entry of this", self.run_in(cli, "find", "clinic", env=env), "the question itself is no answer")   # Claude's was told something else since
    def test_claude(self):
        u = lambda t, c, **k: {"type": t, "timestamp": ISO, "message": {"role": t, "content": c}, **k}
        jl(f"{self.H}/.claude-personal/projects/-x/abcd-1234.jsonl", [
            u("user", TOLD), u("assistant", [{"type": "thinking", "thinking": "hm"}, {"type": "tool_use", "name": "Bash", "input": {"command": CMD}}]),
            u("user", [{"type": "tool_result", "content": [{"type": "text", "text": GOT}]}]),
            u("assistant", [{"type": "tool_use", "name": "Edit", "input": {"file_path": FILE, "old_string": "a"}}]),
            {"type": "attachment", "timestamp": ISO, "attachment": {"type": "queued_command", "prompt": "and the logout too"}},
            {"type": "attachment", "timestamp": ISO, "attachment": {"type": "queued_command", "prompt": "<task-notification> NOTICED"}},
            {"type": "system", "subtype": "compact_boundary"}, u("user", SUMMARY, isCompactSummary=True), u("assistant", [{"type": "text", "text": "Going on."}])])
        env = {"CLAUDE_CODE_SESSION_ID": "abcd-1234", "CLAUDE_CONFIG_DIR": f"{self.H}/.claude-personal"}; self.check("claude", env)
        out = self.run_in("claude", env=env); self.assertIn("and the logout too", out); self.assertNotIn("NOTICED", out)
    def codex(self, first=FIRST.format(n="lucia")):
        p = lambda **k: {"type": "response_item", "timestamp": ISO, "payload": k}
        m = lambda role, t: p(type="message", role=role, content=[{"type": "input_text", "text": t}])
        jl(f"{self.H}/.codex/sessions/2026/12/16/rollout-2026-12-16T10-00-00-c0de-77.jsonl", [
            {"type": "session_meta", "payload": {}}, m("user", "# AGENTS.md instructions for /x\nNOT-TOLD"), m("user", first),
            p(type="custom_tool_call", name="exec", input='const r = await tools.exec_command({cmd: "%s"})' % CMD), p(type="custom_tool_call_output", output=GOT),
            p(type="custom_tool_call", name="apply_patch", input=f"*** Begin Patch\n*** Update File: {FILE}\n@@"),
            {"type": "compacted", "timestamp": ISO, "payload": {"message": SUMMARY}}])
    def test_codex(self):
        self.codex(); self.check("codex", {"CODEX_THREAD_ID": "c0de-77"})
        self.assertNotIn("NOT-TOLD", self.run_in("codex", env={"CODEX_THREAD_ID": "c0de-77"}))
    def test_codex_where_ps_is_refused(self):
        """Codex's sandbox allows neither ps nor Herdr: the variables and the first message say it all."""
        self.codex(); fake = f"{self.H}/nops"; os.makedirs(fake); open(f"{fake}/ps", "w").write("#!/bin/sh\nexit 1\n"); os.chmod(f"{fake}/ps", 0o755); os.remove(f"{self.B}/hc")
        self.check("codex", {"CODEX_THREAD_ID": "c0de-77", "CLAUDE_CODE_SESSION_ID": "somebody-else", "PATH": f"{fake}:{self.env['PATH']}"})
    def test_a_session_started_from_another_is_itself(self):
        """Claude Code started by a Codex agent has Codex's variable too: the nearest program wins."""
        self.codex(); jl(f"{self.H}/.claude/projects/-x/in-ner.jsonl", [{"type": "user", "timestamp": ISO, "message": {"role": "user", "content": "review this"}}])
        out = self.run_in("claude", env={"CODEX_THREAD_ID": "c0de-77", "CLAUDE_CODE_SESSION_ID": "in-ner"}); self.assertIn("review this", out); self.assertNotIn(TOLD, out)
    def pi(self, n, name, age=0, told=TOLD):
        m = lambda role, c: {"type": "message", "id": "a", "timestamp": ISO, "message": {"role": role, "content": c}}
        f = f"{self.H}/.pi/agent/sessions/--{self.D.lstrip('/').replace('/', '-')}--/{n}.jsonl"
        jl(f, [{"type": "session"}, m("user", [{"type": "text", "text": f"Your Herdr name is `{name}`.\n\n{told}"}]),
               m("assistant", [{"type": "toolCall", "name": "bash", "arguments": {"command": CMD}}]), m("toolResult", [{"type": "text", "text": GOT}]),
               m("assistant", [{"type": "toolCall", "name": "write", "arguments": {"path": FILE}}]), {"type": "compaction", "summary": SUMMARY}])
        os.utime(f, (time.time() + 60 - age,) * 2)
    def test_pi_among_others_in_the_folder(self):
        self.pi("2", "lucia", 10); self.pi("3", "daniel", 0, "Somebody else's job"); self.check("pi")
        self.assertIn("Where things are", self.page_then("pi"))
    def test_pi_unnamed_sessions_side_by_side(self):
        """Nobody is named and two run in one folder: the one whose last entry is this very command, though the other wrote later."""
        os.remove(f"{self.B}/hc"); self.pi("a", "x", 20, "The right one"); self.pi("b", "x", 0, "The other one")
        for n in "ab":
            f = f"{self.H}/.pi/agent/sessions/--{self.D.lstrip('/').replace('/', '-')}--/{n}.jsonl"; s = open(f).read().replace("Your Herdr name is `x`.", ""); t = os.path.getmtime(f)
            if n == "a": s += json.dumps({"type": "message", "timestamp": ISO, "message": {"role": "assistant", "content": [{"type": "toolCall", "name": "bash", "arguments": {"command": "team-recall"}}]}}) + "\n"
            open(f, "w").write(s); os.utime(f, (t, t))
        out = self.run_in("pi"); self.assertIn("The right one", out); self.assertNotIn("The other one", out)
    def page_then(self, cli):
        subprocess.run([sys.executable, TOOL, "setup", self.D], env=self.env, check=True, capture_output=True); return self.run_in(cli)
    def test_pi_never_takes_another_agents(self):
        self.pi("3", "daniel", 0, "Somebody else's job"); out = self.run_in("pi"); self.assertNotIn("Somebody else's job", out); self.assertIn("was not found", out)
    def test_agy(self):
        s = lambda t, c="", **k: {"type": t, "created_at": ISO, "content": c, **k}
        jl(f"{self.H}/.gemini/antigravity-cli/brain/ag-1234/.system_generated/logs/transcript_full.jsonl", [
            s("USER_INPUT", f"<USER_REQUEST>\n{FIRST.format(n='lucia')}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x"),
            s("PLANNER_RESPONSE", "On it", tool_calls=[{"name": "run_command", "args": {"CommandLine": CMD}}]), s("RUN_COMMAND", GOT),
            s("PLANNER_RESPONSE", "", tool_calls=[{"name": "replace_file_content", "args": {"TargetFile": FILE}}]), s("CHECKPOINT", SUMMARY)])
        self.check("agy", {"ANTIGRAVITY_CONVERSATION_ID": "ag-1234"})
    def test_hermes_across_the_session_compaction_started(self):
        os.makedirs(f"{self.H}/.hermes"); db = sqlite3.connect(f"{self.H}/.hermes/state.db")
        db.executescript("CREATE TABLE sessions(id TEXT, parent_session_id TEXT); CREATE TABLE messages(id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, timestamp REAL, active INTEGER)")
        db.executemany("INSERT INTO sessions VALUES(?,?)", [("h-old1", None), ("h-new1", "h-old1")])
        c = lambda n, a: json.dumps([{"function": {"name": n, "arguments": json.dumps(a)}}])
        db.executemany("INSERT INTO messages(session_id, role, content, tool_calls, timestamp, active) VALUES(?,?,?,?,?,?)", [
            ("h-old1", "user", FIRST.format(n="lucia"), None, NOW, 0), ("h-old1", "assistant", "", c("terminal", {"command": CMD}), NOW, 0), ("h-old1", "tool", json.dumps({"output": GOT, "exit_code": 0}), None, NOW, 0),
            ("h-new1", "assistant", "", c("terminal", {"command": "team-recall find kiosk"}), NOW, 1), ("h-new1", "tool", json.dumps({"output": f"[3] 12-16 got: {GOT}\n(1 of 1, newest first; `team-recall show <number>` for one in full)"}), None, NOW, 1),
            ("h-new1", "user", "[CONTEXT COMPACTION] " + SUMMARY, None, NOW, 1), ("h-new1", "assistant", "", c("write_file", {"path": FILE}), NOW, 1)]); db.commit(); db.close()
        self.check("hermes", {"HERMES_SESSION_ID": "h-new1"})
    def test_opencode(self):
        d = f"{self.H}/.local/share/opencode"; os.makedirs(d); db = sqlite3.connect(f"{d}/opencode.db"); ms = int((time.time() + 60) * 1000)
        db.executescript("CREATE TABLE session(id TEXT, directory TEXT, parent_id TEXT, time_updated INTEGER); CREATE TABLE message(id TEXT, data TEXT); CREATE TABLE part(id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)")
        db.executemany("INSERT INTO session VALUES(?,?,?,?)", [("s1", self.D, None, ms), ("s2", self.D, None, ms + 9), ("s3", self.D, "s1", ms + 20)])
        db.executemany("INSERT INTO message VALUES(?,?)", [("m1", '{"role":"user"}'), ("m2", '{"role":"assistant"}'), ("m3", '{"role":"assistant","summary":true}'), ("n1", '{"role":"user"}')])
        tool = lambda n, i, o: json.dumps({"type": "tool", "tool": n, "state": {"input": i, "output": o}}); text = lambda t: json.dumps({"type": "text", "text": t})
        db.executemany("INSERT INTO part VALUES(?,?,?,?,?)", [("p1", "m1", "s1", ms, text(FIRST.format(n="lucia"))), ("p2", "m2", "s1", ms, tool("bash", {"command": CMD}, GOT)),
            ("p3", "m2", "s1", ms, tool("edit", {"filePath": FILE}, "ok")), ("p4", "m3", "s1", ms, text(SUMMARY)), ("q1", "n1", "s2", ms, text("Your Herdr name is `daniel`. Other work"))]); db.commit(); db.close()
        self.check("opencode")
    def test_no_conversation_still_says_who_and_where(self):
        out = self.run_in("claude"); self.assertIn("You are Lucia", out); self.assertIn("was not found", out)
        self.assertIn("was not found", self.run_in("claude", "find", "x", ok=False))
        self.assertIn("was not found", self.run_in("claude", env={"CLAUDE_CODE_SESSION_ID": "../../etc"}), "an id is never a path")

class Worker(Base):
    def test_a_worker_gets_its_job_back(self):
        jobs = lambda *a: subprocess.run([sys.executable, f"{ROOT}/bin/team-jobs", *a], env=self.env, cwd=self.D, capture_output=True, text=True)
        t = json.load(open(f"{self.D}/team.json")); t["mode"] = "jobs"; json.dump(t, open(f"{self.D}/team.json", "w"))
        r = jobs("init", "--floor", self.D); self.assertEqual(r.returncode, 0, r.stderr)
        for q in ("INSERT INTO jobs(label, goal, done_when, state, repo, created_at, created_by) VALUES ('Login', 'Make login work offline', 'It opens with the network off', 'running', 'o/r', now(), 'lucia')",
                  "INSERT INTO notes(job, at, by, text) VALUES (1, now(), 'j1-dev', 'The kiosk lane needs port 41207')"):
            r = jobs("sql", q); self.assertEqual(r.returncode, 0, r.stderr)
        jl(f"{self.H}/.claude/projects/-x/work-er1.jsonl", [{"type": "user", "timestamp": ISO, "message": {"role": "user", "content": 'You are the worker on job 1 of the Dev floor: "Login".'}}])
        out = self.run_in("claude", env={"CLAUDE_CODE_SESSION_ID": "work-er1"})
        for x in ("Your job: #1 \"Login\" (running)", "Make login work offline", "It opens with the network off", "The kiosk lane needs port 41207", "Repo: o/r"): self.assertIn(x, out)
        self.assertNotIn("You are Lucia", out, "its own first message says who it is")
        lead = self.run_in("claude"); self.assertIn("#1 running: Login", lead)

class Page(Base):
    def tool(self, *a, ok=True):
        r = subprocess.run([sys.executable, TOOL, *a], env=self.env, cwd=self.D, capture_output=True, text=True); self.assertEqual(r.returncode == 0, ok, r.stdout + r.stderr); return r.stdout + r.stderr
    def read(self, n="AGENTS.md"): return open(f"{self.D}/{n}").read()
    def test_setup_keeps_what_the_floor_wrote(self):
        self.assertIn("would write AGENTS.md, CLAUDE.md", self.tool("setup", self.D, "--dry")); self.assertFalse(os.path.exists(f"{self.D}/AGENTS.md"))
        self.tool("setup", self.D); self.assertEqual(self.read("CLAUDE.md"), "@AGENTS.md\n"); self.assertIn("# Dev floor", self.read())
        open(f"{self.D}/AGENTS.md", "w").write(self.read().replace("these commands read it", "OLD TEXT") + "\n## Mine\n\nkeep me\n")
        self.tool("setup", self.D); self.assertIn("keep me", self.read()); self.assertNotIn("OLD TEXT", self.read()); self.assertIn("nothing to do", self.tool("setup", self.D))
        self.assertNotIn("Herdr name is", self.read(), "the office tells whose a conversation is by that phrase")
    def test_setup_next_to_files_somebody_wrote(self):
        open(f"{self.D}/AGENTS.md", "w").write("Our own page\n"); open(f"{self.D}/CLAUDE.md", "w").write("Our own rules\n"); self.tool("setup", self.D)
        self.assertIn("Our own page", self.read()); self.assertTrue(self.read("CLAUDE.md").startswith("@AGENTS.md\n")); self.assertIn("Our own rules", self.read("CLAUDE.md"))
    def test_addons_reach_pi_and_opencode_only_once_they_exist(self):
        import importlib.machinery, importlib.util
        os.environ["HOME"], old = self.H, os.environ["HOME"]
        try:
            sys.path.insert(0, f"{ROOT}/bin"); sys.modules.pop("teamlib", None)
            l = importlib.machinery.SourceFileLoader("ts_recall", f"{ROOT}/bin/team-start"); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m)
        finally: os.environ["HOME"] = old
        pi, oc, cl = {"argv": ["pi"]}, {"argv": ["opencode"]}, {"argv": ["claude"]}; p = {"herdrName": "lucia", "slug": "lucia-product"}
        self.assertEqual((m.with_choice(["pi"], p, "pi", pi, self.D), m.env_of(oc)), (["pi"], []))
        self.assertIn("wrote pi.js, opencode.js", self.tool("setup", self.D)); self.assertIn("recall): nothing to do", self.tool("setup", self.D))
        A = f"{self.H}/.omniloy-office/recall"; self.assertEqual(m.with_choice(["pi"], p, "pi", pi, self.D), ["pi", "-e", f"{A}/pi.js"])
        self.assertEqual(json.loads(m.env_of(oc)[0].split("=", 1)[1]), {"plugin": [f"file://{A}/opencode.js"]}); self.assertEqual(m.with_choice(["claude"], p, "claude", cl, self.D), ["claude"]); self.assertEqual(m.env_of(cl), [])
        off = json.loads(m.skill_env({**p, "skillsOff": {"opencode": ["x"]}}, "opencode", oc)[0].split("=", 1)[1]); self.assertEqual(off, {"plugin": [f"file://{A}/opencode.js"], "permission": {"skill": {"x": "deny"}}})
        js = ("const pi = (await import(process.argv[1] + '/pi.js')).default, oc = await (await import(process.argv[1] + '/opencode.js')).TeamRecall(); let h; pi({ on: (n, f) => { h = f; } });"
              "const r = h({ messages: [{ role: 'user', content: 'a' }, { role: 'compactionSummary', summary: 'S' }] }).messages;"
              "const o = { messages: [{ info: { role: 'assistant', summary: true }, parts: [{ type: 'text', text: 'S' }] }, { info: { role: 'assistant' }, parts: [{ type: 'text', text: 'T' }] }] };"
              "await oc['experimental.chat.messages.transform']({}, o); await oc['experimental.chat.messages.transform']({}, o);"
              "console.log(JSON.stringify([r[0].content, r[1].summary, o.messages[0].parts[0].text, o.messages[1].parts[0].text]))")
        node = shutil.which("node"); r = subprocess.run([node, "--no-warnings", "--input-type=module", "-e", js, A], capture_output=True, text=True); self.assertEqual(r.returncode, 0, r.stderr)
        a, b, c, e = json.loads(r.stdout); self.assertEqual((a, e), ("a", "T")); self.assertTrue(b.startswith("S\n\n[From the office")); self.assertEqual(c.count("From the office"), 1)
    def test_add(self):
        self.assertIn("no page yet", self.tool("add", "The kit is in tools/kit", ok=False)); self.tool("setup", self.D)
        open(f"{self.D}/AGENTS.md", "a").write("\n## Last part\n\nend\n")
        self.tool("add", "The kit is in tools/kit"); self.tool("add", "Run it with Node 24 from the lane's root"); self.assertIn("already", self.tool("add", "the kit is in tools/kit"))
        p = self.read(); self.assertEqual(p.count("not sorted yet"), 1); self.assertLess(p.index("tools/kit"), p.index("Node 24")); self.assertIn("(lucia, ", p); self.assertIn("## Last part\n\nend", p)
        for bad in ("short", "x" * 301, "the login is password=hunter2hunter2", "use key sk-abcdefghijklmnop1234", "db at postgres://u:pw12345@host/db", "ask someone@example.com about it", "call 612 345 678 for the key"):
            before = self.read(); self.tool("add", bad, ok=False); self.assertEqual(before, self.read(), bad)
        open(f"{self.D}/AGENTS.md", "a").write("y" * 9000); self.assertIn("the page is full", self.tool("add", "One more thing that is true", ok=False))

if __name__ == "__main__": unittest.main()
