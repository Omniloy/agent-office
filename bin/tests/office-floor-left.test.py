#!/usr/bin/env python3
"""office-floor on: people who left a floor while it was off are not started again.
The floor's own decision, run on its real source with a made-up team folder; no Herdr, no server.
Run: python3 -W ignore bin/tests/office-floor-left.test.py"""
import ast, json, os, shutil, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); SRC = f"{ROOT}/bin/office-floor"
def tool(*names):
    """The named functions of office-floor, as the tool has them."""
    src = open(SRC, encoding="utf-8").read(); ns = {"json": json, "os": os}
    fns = [n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name in names]
    assert len(fns) == len(names), f"office-floor has no {names}"
    exec(compile(ast.Module(fns, []), SRC, "exec"), ns); return [ns[n] for n in names]
class Left(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="floor-left-"); self.addCleanup(shutil.rmtree, self.d, True)
        json.dump({"lead": "ada", "personas": [{"herdrName": "ada"}]}, open(f"{self.d}/team.json", "w"))
        json.dump([{"herdrName": "ada2"}], open(f"{self.d}/temps.json", "w"))
    def test_only_those_still_on_the_floor_come_back(self):
        left, people_names = tool("left", "people_names")
        parked = [{"name": "ada", "person": True}, {"name": "ada2", "person": True}, {"name": "bo", "person": True}, {"name": "bo3", "person": True},
                  {"name": "nightly-run", "person": False}]
        self.assertEqual(left(parked, people_names(self.d)), ["bo", "bo3"], "the lead and a temp that is still listed stay; a run is not a person")
        self.assertEqual(left(parked, {"ada", "ada2", "bo", "bo3"}), [])
    def test_turning_on_uses_it(self):
        src = open(SRC, encoding="utf-8").read(); on = src[src.index("def turn_on("):]
        self.assertIn('gone = left(rec["parked"], people_names(team_of(port)))', on); self.assertIn("if n in tabs or n in gone: continue", on)
        self.assertIn("no longer on this floor", on)
if __name__ == "__main__": unittest.main(verbosity=1)
