#!/usr/bin/env python3
"""team-activity's job details: the command as it was typed (out of Claude Code's wrapper shell) and a log's last lines
as a terminal shows them (colours dropped, \\r progress collapsed, a cut first line left out)."""
import os, sys, tempfile, unittest, contextlib, io, importlib.machinery, importlib.util
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
l = importlib.machinery.SourceFileLoader("ta", f"{ROOT}/bin/team-activity"); A = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(A)


class Jobs(unittest.TestCase):
    def test_typed_command(self):
        w = ("/bin/zsh -c source /h/.claude/shell-snapshots/snapshot-zsh-1.sh 2>/dev/null || true && { builtin unalias -- 'which'; } >/dev/null 2>&1 || true"
             " && eval 'cd lanes/A; cargo test -q 2>&1 | grep -E '\"'\"'FAILED|ok'\"'\"' | tail -5' < /dev/null && pwd -P >| /tmp/claude-1-cwd")
        self.assertTrue(A.WRAP.search(w))
        self.assertEqual(A._typed(w), "cd lanes/A; cargo test -q 2>&1 | grep -E 'FAILED|ok' | tail -5")
        self.assertIsNone(A._typed("python3 run.py"))

    def test_log_tail(self):
        f = tempfile.NamedTemporaryFile("wb", delete=False)
        f.write(b"\x1b[32mok\x1b[0m one\nbuild 10%\rbuild 50%\rbuild 100%\n" + b"".join(f"line {i}\n".encode() for i in range(50)) + b"\n\n"); f.close()
        t = A._tail(f.name, lines=5)
        self.assertEqual(t["lines"], [f"line {i}" for i in range(45, 50)])
        self.assertEqual(A._tail(f.name, lines=60)["lines"][:2], ["ok one", "build 100%"])
        cut = A._tail(f.name, lines=60, size=40)["lines"]
        self.assertTrue(all(x.startswith("line ") for x in cut), "the first line, cut by the window, is left out")
        os.unlink(f.name); self.assertIsNone(A._tail(f.name))

    def test_wait_loops_and_monitor_events(self):
        self.assertTrue(A.WAITLOOP.search('while pgrep -f "cargo build" >/dev/null; do sleep 10; done; echo built'))
        self.assertTrue(A.WAITLOOP.search("until [ -s out.txt ]; do sleep 2; done"))
        self.assertFalse(A.WAITLOOP.search("cargo test 2>&1 | tail -15"))
        import json
        f = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False)
        f.write(json.dumps({"message": {"content": [{"type": "tool_use", "id": "t1", "name": "Monitor", "input": {"command": "zsh watch.sh", "description": "game run: errors"}}]}}) + "\n")
        f.write(json.dumps({"type": "user", "message": {"content": '<task-notification> <summary>Monitor event: "game run: errors"</summary> <event>\x1b[32m24.8 fps\x1b[0m\nEXIT=0</event> </task-notification>'}}) + "\n")
        f.close()
        desc, mon = A._conversation(f.name, [])
        self.assertEqual(mon["game run: errors"]["cmd"], "zsh watch.sh")
        self.assertEqual(mon["game run: errors"]["events"], ["24.8 fps\nEXIT=0"])
        os.unlink(f.name)


class Memory(unittest.TestCase):
    def test_finished_helpers_read_only_what_is_new(self):
        d = tempfile.mkdtemp(); tr = f"{d}/s.jsonl"
        open(tr, "w").write('{"a":"<task-id>one</task-id>"}\n{"b":"<task-id>tw')   # the last line is still being written
        self.assertEqual(A._finished(tr), {"one"})
        self.assertFalse(any(isinstance(x, bytes) for x in A._NOTICES[tr]), "the transcript itself is never kept")
        read = A._NOTICES[tr][1]
        open(tr, "a").write('o</task-id>"}\n')
        self.assertEqual(A._finished(tr), {"one", "two"}, "a tag finished by the next write is found")
        self.assertGreater(A._NOTICES[tr][1], read)
        os.replace(tr, tr + ".x"); open(tr, "w").write('{"c":"<task-id>new</task-id>"}\n')
        self.assertEqual(A._finished(tr), {"new"}, "a replaced transcript is read again from the start")
        self.assertIsNone(A._finished(f"{d}/gone.jsonl"))

    def test_the_watcher_keeps_one_copy(self):
        lw = importlib.machinery.SourceFileLoader("tw", f"{ROOT}/bin/team-watch"); W = importlib.util.module_from_spec(importlib.util.spec_from_loader(lw.name, lw))
        home, argv = os.environ.get("HOME"), sys.argv; os.environ["HOME"] = tempfile.mkdtemp(); sys.argv = ["team-watch", "--help"]
        try:
            with contextlib.redirect_stdout(io.StringIO()): lw.exec_module(W)
        except SystemExit: pass
        finally: os.environ["HOME"] = home; sys.argv = argv
        a, b = W._activity_mod(), W._activity_mod()
        self.assertIs(a, b, "team-activity is loaded once, not on every check")
        self.assertIs(A._queues(), A._queues(), "and team-queue once per team-activity")


class CodexHelpers(unittest.TestCase):
    """Ten Done/Idle Codex sessions showed Running from 58 idle node_repl / codex-code-mode-host helpers, and the watchdog
    cleared their idle clocks. The helpers alone are infrastructure; work under them, and every real job, still counts."""
    NR = "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl"
    HOST = "/opt/homebrew/Caskroom/codex/0.172.0/bin/codex-code-mode-host --listen grpc+stdio://"
    CODEX = "/opt/homebrew/bin/codex --model gpt-6.2-sol"

    def run_activity(self, extra, waits=()):
        """activity() for one live Codex person 'p' (terminal pid 100, codex 101) with `extra` {pid: (ppid, cmd)}."""
        import json as J, types
        procs = {100: (1, 600, 0.0, "-zsh"), 101: (100, 600, 0.1, self.CODEX)}
        procs.update({k: (pp, 300, 0.0, c) for k, (pp, c) in extra.items()})
        L = A.L; saved = (L.people, L.processes, L.claude_session, A._queues, A.subprocess if hasattr(A, "subprocess") else None)
        import subprocess as SP; real_run = SP.run
        L.people = lambda: {"p": {"dir": "/nonexistent", "runtime": "codex"}}
        L.processes = lambda: procs
        L.claude_session = lambda pid, cmd: None
        q = {"id": "gpu", "title": "GPU", "floor": "", "holders": [], "waiting": [{"who": "p", "pid": k, "pos": 1, "secs": 90, "label": "bench"} for k in waits]}
        A._queues = lambda: types.SimpleNamespace(all_status=lambda roots=None, procs=None: [q] if waits else [])
        SP.run = lambda a, **k: types.SimpleNamespace(stdout=J.dumps({"state": "live", "pid": 100, "status": "done", "status_ms": 0}), stderr="") if a[:2] == [L.HC, "get"] else real_run(a, **k)
        try: return A.activity(["p"])["p"]
        finally: L.people, L.processes, L.claude_session, A._queues = saved[:4]; SP.run = real_run

    def test_names_are_matched_on_the_executable_only(self):
        L = A
        for c in (self.NR, self.NR + " --require-browser-access", self.HOST, "node_repl", "/x/codex-code-mode-host"):
            self.assertTrue(L.is_infra(c), c)
        for c in ("npm test", "gh run watch 123", "sleep 300", "python3 probe.py --tool node_repl", "grep codex-code-mode-host log.txt",
                  "/x/node_repl_old", "/x/my-node_repl", "cat /x/node_repl"):
            self.assertFalse(L.is_infra(c), c)

    def test_idle_helpers_alone_are_idle(self):
        r = self.run_activity({200 + i: (101, self.NR) for i in range(7)} | {210: (101, self.HOST)})
        self.assertEqual((r["work"], r["procs"], r["jobs"]), ("idle", 0, []))

    def test_real_work_stays_visible(self):
        cases = {"npm test": "Running npm test", "gh run watch 42": "Running gh run watch 42", "sleep 600": "Waiting on a timer",
                 "python3 probe.py --tool node_repl": "Running probe.py node_repl"}
        for cmd, want in cases.items():
            r = self.run_activity({200: (101, self.NR), 210: (101, self.HOST), 300: (101, cmd)})
            self.assertEqual(r["work"], "running", cmd); self.assertTrue(r["detail"].startswith(want), r["detail"])
            self.assertEqual([j["cmd"] for j in r["jobs"]], [cmd])

    def test_work_started_by_a_helper_still_counts(self):
        r = self.run_activity({200: (101, self.NR), 300: (200, "npx playwright test"), 301: (200, "node build.js"), 310: (210, "cargo test"), 210: (101, self.HOST)})
        self.assertEqual(r["work"], "running")
        self.assertEqual(sorted(j["cmd"] for j in r["jobs"]), ["cargo test", "node build.js"])   # npx is infrastructure as before

    def test_queue_waits_stay_visible(self):
        r = self.run_activity({200: (101, self.NR), 210: (101, self.HOST), 300: (101, "team-queue run gpu -- ./bench")}, waits=[300])
        self.assertEqual(r["work"], "queued"); self.assertIn("In line for GPU: #1 of 1", r["detail"])
        self.assertEqual(r["queue"]["title"], "GPU")

    def test_watchdog_keeps_the_idle_clock_for_helpers_and_clears_it_for_work(self):
        lw = importlib.machinery.SourceFileLoader("tw2", f"{ROOT}/bin/team-watch"); W = importlib.util.module_from_spec(importlib.util.spec_from_loader(lw.name, lw))
        home, argv = os.environ.get("HOME"), sys.argv; os.environ["HOME"] = tempfile.mkdtemp(); sys.argv = ["team-watch", "--help"]
        try:
            with contextlib.redirect_stdout(io.StringIO()): lw.exec_module(W)
        except SystemExit: pass
        finally: os.environ["HOME"] = home; sys.argv = argv
        c = {"activeWithin": 300}; t = {"status": "done", "turn": 7}; now = 10_000.0
        idle = self.run_activity({200 + i: (101, self.NR) for i in range(5)} | {210: (101, self.HOST)})
        a = {"idleSince": now - 900, "turn": 7, "was": "done"}
        self.assertEqual(W.activity("p", t, a, now, c, idle), "stopped"); self.assertEqual(a["idleSince"], now - 900, "helpers alone keep the clock")
        busy = self.run_activity({200: (101, self.NR), 300: (101, "npm test")})
        a = {"idleSince": now - 900, "turn": 7, "was": "done"}
        self.assertEqual(W.activity("p", t, a, now, c, busy), "working"); self.assertNotIn("idleSince", a, "real work clears it")
        queued = self.run_activity({200: (101, self.NR), 300: (101, "team-queue run gpu -- ./bench")}, waits=[300])
        a = {"idleSince": now - 900, "turn": 7, "was": "done"}
        self.assertEqual(W.activity("p", t, a, now, c, queued), "working"); self.assertEqual(a["work"], "queued")


if __name__ == "__main__":
    unittest.main()
