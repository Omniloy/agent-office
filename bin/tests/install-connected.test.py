#!/usr/bin/env python3
"""install.py with "machine": "connected" (a server the owner's computer links to as another building) into a scratch
HOME that already runs its own team on ~/.omniloy-team: only the Dev floor is installed (no Business or Admin floor,
no biz-office app, no mail round, the registry keeps only its own floor), the existing team folder is kept as it is,
and role and memory files are written only for the people its team.json lists. Without "machine" all three fixed
floors are still installed. A connected config that asks for other floors or a mail round is refused.
Run: python3 bin/tests/install-connected.test.py"""
import os, sys, json, tempfile, importlib.util, unittest, shutil, atexit, glob, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
H = tempfile.mkdtemp(prefix="install-connected-"); os.environ["HOME"] = H; atexit.register(shutil.rmtree, H, True)
spec = importlib.util.spec_from_file_location("install", f"{ROOT}/setup/install.py"); ins = importlib.util.module_from_spec(spec); spec.loader.exec_module(ins)
assert ins.HOME == H, "install.py must read HOME at import"
CFG = {"owner": {"name": "Boss", "id": "boss"}, "language": "Spanish", "runtimes": ["claude"], "machine": "connected"}
TEAM = {"name": "Ops Team", "lead": "ana", "personas": [{"slug": "ana-ops", "name": "Ana Ops", "role": "Lead", "herdrName": "ana", "runtime": "claude"}]}
PRE = {".omniloy-team/team.json": json.dumps(TEAM), ".omniloy-team/PROTOCOL.md": "# our own protocol\n",
       ".omniloy-team/memory/ana-ops.md": "# notes\n", ".omniloy-team/floors.json": json.dumps([{"name": "Ops", "port": 4317, "dir": ".omniloy-team"}]),
       ".omniloy-team/building.json": json.dumps({"id": "b1", "name": "Ops building"}), ".claude/agents/ana-ops.md": "our own role\n"}
def read(rel):
    with open(f"{H}/{rel}") as fh: return fh.read()
class Connected(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for rel, body in PRE.items():
            os.makedirs(os.path.dirname(f"{H}/{rel}"), exist_ok=True); open(f"{H}/{rel}", "w").write(body)
        r = ins.Run(CFG, False, quiet=True); cls.r = r   # quiet: no npm install
        r.apps(); r.teams(); r.floors_file(); r.people()
    def test_only_the_dev_floor(self):
        self.assertEqual(self.r.floors(), {"dev": f"{H}/.omniloy-team"})
        for rel in (".omniloy-biz", ".omniloy-admin", ".omniloy-misc", ".omniloy-office/biz-office"): self.assertFalse(os.path.exists(f"{H}/{rel}"), rel)
        self.assertTrue(os.path.exists(f"{H}/.omniloy-office/team-office/server.mjs"))
    def test_existing_team_kept(self):
        for rel in (".omniloy-team/team.json", ".omniloy-team/PROTOCOL.md", ".omniloy-team/memory/ana-ops.md", ".omniloy-team/building.json", ".claude/agents/ana-ops.md"):
            self.assertEqual(read(rel), PRE[rel], rel)
    def test_no_repo_people_on_an_existing_team(self):
        self.assertEqual(sorted(os.listdir(f"{H}/.omniloy-team/memory")), ["ana-ops.md"])
        self.assertEqual(sorted(os.listdir(f"{H}/.claude/agents")), ["ana-ops.md"])
    def test_registry_keeps_its_one_floor(self):
        self.assertEqual(json.loads(read(".omniloy-team/floors.json")), json.loads(PRE[".omniloy-team/floors.json"]))
    def test_dev_floor_gets_mstack(self):
        self.assertEqual(len(glob.glob(f"{H}/.omniloy-team/.claude/skills/mx-*/SKILL.md")), ins.MX_SKILLS)
    def test_default_is_every_fixed_floor(self):
        r = ins.Run({**CFG, "machine": None}, True, quiet=True)
        self.assertEqual(set(r.floors()), {"dev", "biz", "admin"})
        self.assertEqual(set(ins.fixed({})), {"dev", "biz", "admin"}); self.assertEqual(set(ins.fixed(CFG)), {"dev"})
    def test_fresh_connected_machine_gets_the_repo_dev_team(self):
        h2 = tempfile.mkdtemp(prefix="install-connected-fresh-"); atexit.register(shutil.rmtree, h2, True)
        old = (ins.HOME, dict(ins.TEAMS))
        try:
            ins.HOME = h2; ins.TEAMS["dev"] = f"{h2}/.omniloy-team"
            r = ins.Run(CFG, False, quiet=True); r.teams()
        finally: ins.HOME = old[0]; ins.TEAMS.clear(); ins.TEAMS.update(old[1])
        repo = {p["slug"] for p in json.load(open(f"{ROOT}/teams/dev/team.json"))["personas"]}
        self.assertEqual({f[:-3] for f in os.listdir(f"{h2}/.omniloy-team/memory")}, repo)
        self.assertFalse(os.path.exists(f"{h2}/.omniloy-biz"))
    def test_refused_with_other_floors_or_mail(self):
        for extra in ({"floors": ["misc"]}, {"mailRound": {"everyHours": 2}}, {"machine": "other"}):
            f = f"{H}/cfg.json"; json.dump({**CFG, **extra}, open(f, "w"))
            p = subprocess.run([sys.executable, f"{ROOT}/setup/install.py", "--config", f, "--dry-run"], capture_output=True, text=True, env={**os.environ, "HOME": H})
            self.assertNotEqual(p.returncode, 0, extra); self.assertIn("machine", p.stderr, extra)
if __name__ == "__main__": unittest.main(verbosity=1)
