#!/usr/bin/env python3
"""install.py into a scratch HOME: mstack lands on every floor (the 44 mx- skills and the two helpers as project skills
of each team folder, every path pointing at that floor), the scripts keep their executable bit, misc gets no jira
block, Dev keeps its local board only without Jira, and a persona assigned to an absent runtime falls back.
Run: python3 bin/tests/install-misc.test.py"""
import os, sys, json, tempfile, importlib.util, unittest, shutil, atexit, glob
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
H = tempfile.mkdtemp(prefix="install-test-"); os.environ["HOME"] = H; atexit.register(shutil.rmtree, H, True)
spec = importlib.util.spec_from_file_location("install", f"{ROOT}/setup/install.py"); ins = importlib.util.module_from_spec(spec); spec.loader.exec_module(ins)
assert ins.HOME == H, "install.py must read HOME at import"
CFG = {"owner": {"name": "Owner", "id": "owner"}, "runtimes": ["claude"], "floors": ["misc"], "jira": {"site": "https://x.atlassian.net", "email": "a@b"},
       "assign": {"kenji": "codex"}}
def txt(f):
    with open(f, encoding="utf-8", errors="ignore") as fh: return fh.read()
class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = ins.Run(CFG, False); cls.r = r
        try: r.teams()
        except Exception as e: raise AssertionError(f"teams() failed: {e!r}")
    FLOORS = {"misc": ".omniloy-misc", "dev": ".omniloy-team", "biz": ".omniloy-biz", "admin": ".omniloy-admin"}
    def test_every_floor_gets_mstack(self):
        for kind, rel in self.FLOORS.items():
            d = f"{H}/{rel}/.claude"
            self.assertEqual(len(glob.glob(f"{d}/skills/mx-*/SKILL.md")), ins.MX_SKILLS, kind)
            self.assertEqual(len(glob.glob(f"{d}/skills/mx-*/SKILL.md")), len(glob.glob(f"{ROOT}/mstack/skills/mx-*/SKILL.md")), kind)
            for h in ("mx-worker.md", "mx-comment-sicko.md"): self.assertTrue(os.path.exists(f"{d}/agents/{h}"), (kind, h))
    def test_paths_point_at_each_floor(self):
        for kind, rel in self.FLOORS.items():
            d = f"{H}/{rel}/.claude"
            mode = txt(f"{d}/skills/mx-mode/SKILL.md")
            self.assertIn(f"~/{rel}/.claude/skills/mx-mode/worker.md", mode, kind)
            self.assertIn(f"env TEAM_DIR=$HOME/{rel} ", txt(f"{d}/skills/mx-mode/adapter.md"), kind)
            self.assertIn(f'"team": "{rel.split("-", 1)[1]}"', txt(f"{d}/skills/mx-bot-maker/templates/entry.json.tmpl"), kind)
            left = [f for f in glob.glob(f"{d}/**/*", recursive=True) if os.path.isfile(f) and f.endswith((".md", ".tmpl", ".js", ".mjs")) and "__TEAM_" in txt(f)]
            self.assertEqual(left, [], kind)
            if kind != "misc": self.assertNotIn(".omniloy-misc", mode, kind)
    def test_folders_for_floors_that_write_code(self):
        for rel in (".omniloy-misc", ".omniloy-team"):
            for sub in ("evidence", "verify/registry.json", "work/lanes", "garden/ledger.tsv", "handovers"): self.assertTrue(os.path.exists(f"{H}/{rel}/{sub}"), (rel, sub))
        self.assertFalse(os.path.exists(f"{H}/.omniloy-biz/work/lanes")); self.assertFalse(os.path.exists(f"{H}/.omniloy-team/routines.json"))
    def test_dev_board_follows_jira(self):
        t = json.load(open(f"{H}/.omniloy-team/team.json")); self.assertIn("site", t["jira"]); self.assertNotIn("localBoard", t)
        self.assertTrue(t["verification"]["evidenceGate"])
        h2 = tempfile.mkdtemp(prefix="install-test-nojira-"); atexit.register(shutil.rmtree, h2, True)
        old = (ins.HOME, dict(ins.TEAMS))
        try:
            ins.HOME = h2; ins.TEAMS["dev"] = f"{h2}/.omniloy-team"
            r = ins.Run({**CFG, "jira": {}, "floors": []}, False); r.floors = lambda: {"dev": ins.TEAMS["dev"]}; r.teams()
        finally: ins.HOME, ins.TEAMS = old[0], old[1]
        t = json.load(open(f"{h2}/.omniloy-team/team.json")); self.assertEqual(t["localBoard"]["prefix"], "DEV"); self.assertTrue(t["localBoard"]["evidenceGate"])
    def test_scripts_stay_executable(self):
        for rel in self.FLOORS.values():
            d = f"{H}/{rel}/.claude/skills"
            for s in ("mx-statechart/scripts/statechart", "mx-show-me-your-work/scripts/log.sh", "mx-mode/scripts/watch-pr/watch-pr", "mx-mode/scripts/worktree-audit.sh"):
                self.assertTrue(os.access(f"{d}/{s}", os.X_OK), (rel, s))
            self.assertFalse(os.access(f"{d}/mx-help/SKILL.md", os.X_OK))
    def test_every_cli_sees_the_floor_skills(self):
        for rel in self.FLOORS.values():
            link = f"{H}/{rel}/.agents/skills"
            self.assertEqual(os.readlink(link), "../.claude/skills", rel)
            self.assertTrue(os.path.isfile(f"{link}/mx-mode/SKILL.md"), rel)
    def test_misc_has_no_jira_block(self):
        t = json.load(open(f"{H}/.omniloy-misc/team.json")); self.assertNotIn("jira", t); self.assertIn("localBoard", t)
    def test_absent_runtime_falls_back(self):
        for f in ("dev", "biz", "admin"):
            t = json.load(open(f"{H}/.omniloy-{'team' if f == 'dev' else f}/team.json"))
            for p in t["personas"]: self.assertIn(p["runtime"], ("claude", "claude-personal"), (f, p["herdrName"], p["runtime"]))
class Registry(unittest.TestCase):
    """floors_file(): the floor registry is written from the config, extended without touching other floors, and NOT
    written on a computer whose unknown team folders it cannot place (their floors would vanish from every tool)."""
    def run_in(self, h, cfg, pre=None):
        old = ins.HOME; ins.HOME = h; os.environ["HOME"] = h
        try:
            for d, body in (pre or {}).items(): os.makedirs(os.path.dirname(f"{h}/{d}"), exist_ok=True); open(f"{h}/{d}", "w").write(body)
            r = ins.Run(cfg, False); r.floors_file(); return r
        finally: ins.HOME = old; os.environ["HOME"] = H
    def fresh(self):
        h = tempfile.mkdtemp(prefix="install-reg-"); atexit.register(shutil.rmtree, h, True); return h
    def test_written_from_config(self):
        h = self.fresh(); self.run_in(h, CFG)
        l = json.load(open(f"{h}/.omniloy-team/floors.json"))
        self.assertEqual([(x["port"], x["dir"], x["app"]) for x in l], [(4317, ".omniloy-team", "team-office"), (4318, ".omniloy-biz", "biz-office"), (4322, ".omniloy-misc", "team-office")])
        self.assertTrue(l[2]["optional"])
    def test_other_floors_kept_and_missing_added(self):
        h = self.fresh(); lab = [{"name": "Dev", "port": 4317, "dir": ".omniloy-team"}, {"name": "Lab", "port": 4323, "dir": ".omniloy-lab", "kind": "research"}]
        self.run_in(h, CFG, {".omniloy-team/floors.json": json.dumps(lab)})
        l = json.load(open(f"{h}/.omniloy-team/floors.json"))
        self.assertEqual([x["port"] for x in l], [4317, 4323, 4318, 4322]); self.assertEqual(l[1], lab[1])
    def test_unknown_team_folders_block_the_first_write(self):
        h = self.fresh(); r = self.run_in(h, CFG, {".omniloy-private/team.json": "{}"})
        self.assertFalse(os.path.exists(f"{h}/.omniloy-team/floors.json"))
        self.assertTrue(any("registry NOT written" in w and ".omniloy-private" in w for w in r.warn), r.warn)
if __name__ == "__main__": unittest.main()
