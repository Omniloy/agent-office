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


if __name__ == "__main__":
    unittest.main()
