#!/usr/bin/env python3
"""team-activity's job details: the command as it was typed (out of Claude Code's wrapper shell) and a log's last lines
as a terminal shows them (colours dropped, \\r progress collapsed, a cut first line left out)."""
import os, sys, tempfile, unittest, importlib.machinery, importlib.util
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


if __name__ == "__main__":
    unittest.main()
