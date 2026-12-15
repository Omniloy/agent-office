#!/usr/bin/env python3
"""team-names check in a scratch HOME: Herdr names with a number or inside a path are found, ordinary words and the
owner are not, and the office's own paths in a command do not stop it. Run: python3 bin/tests/team-names.test.py"""
import json, os, shutil, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); NAMES = f"{ROOT}/bin/team-names"
class Names(unittest.TestCase):
    def setUp(self):
        self.H = tempfile.mkdtemp(prefix="names-"); d = f"{self.H}/.omniloy-x"; os.makedirs(d); self.addCleanup(shutil.rmtree, self.H, True)
        json.dump({"owner": {"name": "Owner Person"}, "personas": [{"name": "Vera Example", "herdrName": "vera", "slug": "vera-x"}, {"name": "Owner Person", "herdrName": "owner", "slug": "owner-x"}]}, open(f"{d}/team.json", "w"))
        json.dump([{"name": "Zoltan 2 (temp)", "herdrName": "zoltan2", "slug": "zoltan-temp2"}], open(f"{d}/temps.json", "w"))
    def check(self, text):
        return subprocess.run([sys.executable, NAMES, "check", "--text", text], env={**os.environ, "HOME": self.H}, capture_output=True, text=True).returncode
    def test_names_with_a_number_and_in_a_path(self):
        for t in ("vera5 ran it", "Zoltan7 ran it", "see http://127.0.0.1:4340/vera/page/"): self.assertNotEqual(self.check(t), 0, t)
        for t in ("la vera del camino", "owner2 is free", "reveras5 is a word", "nothing here"): self.assertEqual(self.check(t), 0, t)
    def test_the_offices_own_paths_in_a_command(self):
        code = open(NAMES, encoding="utf-8").read().split("\ndef hook():")[0] + "\nt = outgoing('Bash', {'command': sys.argv[1]}); print(json.dumps(find(t[1])))\n"
        def hits(cmd):
            r = subprocess.run([sys.executable, "-c", code, cmd], env={**os.environ, "HOME": self.H}, capture_output=True, text=True); self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout)
        self.assertEqual(hits("git -C ~/.omniloy-x/work/vera5/repo commit -m 'a fix'"), [])
        self.assertEqual(hits("git commit -m 'a fix by vera5'"), ["vera5"])
if __name__ == "__main__": unittest.main()
