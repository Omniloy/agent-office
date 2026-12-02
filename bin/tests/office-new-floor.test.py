#!/usr/bin/env python3
"""office-new-floor with a fake HOME: --suggest, --plan (text and --json, nothing written), --apply for an engineering
floor on a local board with mstack and for a business floor on Jira without mstack, the registry entry and launcher,
and every refusal (clashes with folders, people, slugs, ports, board prefixes, launchers; a bad spec) leaving nothing
behind. Nothing live is touched: HOME is a temp folder, and the only ports used are free ones the test picks.
Run: python3 bin/tests/office-new-floor.test.py"""
import json, os, glob, socket, subprocess, sys, tempfile, shutil, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL, REG = f"{ROOT}/bin/office-new-floor", f"{ROOT}/bin/office-floors"
MISC_WORDS = ("Inés", "Gonzalo", "Lorena", "Álvaro", ".omniloy-misc", "MSC-", "__OWNER", "__TEAM_", "__LANGUAGE__")

def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if p + 1000 <= 65535: return p
def eng(**kw):
    s = {"name": "Research Lab", "id": "lab", "purpose": "Run speech model experiments and report measured results",
         "vibe": "a quiet lab with whiteboards", "kind": "engineering", "mstack": True, "cards": {"localBoard": {"prefix": "LAB"}},
         "color": "#7c3aed", "port": free_port(),
         "people": [{"name": "Alma Reyes", "role": "Research lead", "slug": "alma-lab-lead", "runtime": "claude"},
                    {"name": "Nico Varela", "role": "Prototype engineer", "slug": "nico-lab-dev", "runtime": "claude"},
                    {"name": "Vera Lindqvist", "role": "Verification", "slug": "vera-lab-qa", "runtime": "codex"},
                    {"name": "Yuki Tanabe", "role": "Infrastructure", "slug": "yuki-lab-infra", "runtime": "claude"}]}
    s.update(kw); return s
def biz(**kw):
    s = {"name": "Sales", "id": "sales", "purpose": "Follow up leads and prepare proposals", "vibe": "", "kind": "business", "mstack": False,
         "cards": {"jira": {"site": "https://example.atlassian.net", "project": "SAL"}}, "color": "#ea580c", "port": free_port(),
         "people": [{"name": "Rosa Prado", "role": "Coordinator", "slug": "rosa-sales", "runtime": "claude"},
                    {"name": "Teo Gil", "role": "Proposals", "slug": "teo-sales", "runtime": "claude"}]}
    s.update(kw); return s

class Base(unittest.TestCase):
    def setUp(self):
        self.H = H = tempfile.mkdtemp(prefix="newfloor-test-"); self.addCleanup(shutil.rmtree, H, True)
        os.makedirs(f"{H}/.omniloy-office"); os.makedirs(f"{H}/.omniloy-team"); os.makedirs(f"{H}/.omniloy-biz")
        json.dump({"owner": {"name": "Owner", "id": "owner"}, "language": "English", "runtimes": ["claude", "codex"], "repo": ROOT}, open(f"{H}/.omniloy-office/install.json", "w"))
        json.dump({"personas": [{"herdrName": "lucia", "slug": "lucia-product", "name": "Lucía Romero"}], "lead": "lucia",
                   "jira": {"site": "https://example.atlassian.net", "email": "someone@example.com"}, "localBoard": {"prefix": "DEV"},
                   "projects": [{"id": "x", "jiraProject": "APP"}]}, open(f"{H}/.omniloy-team/team.json", "w"))
        json.dump({"personas": [{"herdrName": "irene"}]}, open(f"{H}/.omniloy-biz/team.json", "w"))
    def run_tool(self, *args, spec=None):
        env = {**os.environ, "HOME": self.H}
        if spec is not None:
            f = f"{self.H}/spec.json"; json.dump(spec, open(f, "w")); args = (f,) + args
        r = subprocess.run([sys.executable, TOOL, *args], capture_output=True, text=True, env=env)
        return r.returncode, r.stdout + r.stderr
    def written(self):   # what a build writes, besides the spec and the fake install
        return sorted(glob.glob(f"{self.H}/.omniloy-lab*") + glob.glob(f"{self.H}/.omniloy-sales*") + glob.glob(f"{self.H}/.claude/agents/*")
                      + glob.glob(f"{self.H}/.local/bin/*") + glob.glob(f"{self.H}/.omniloy-team/floors.json"))
    def read(self, rel): return open(f"{self.H}/{rel}", encoding="utf-8").read()

class Suggest(Base):
    def test_kinds_and_a_skeleton_that_plans(self):
        for purpose, kind in (("Fix bugs and ship features in our web app", "engineering"), ("Follow up customers and proposals", "business"),
                              ("Run model benchmarks and experiments", "research"), ("Plan the summer party", "custom")):
            rc, out = self.run_tool("--suggest", purpose); self.assertEqual(rc, 0, out)
            s = json.loads(out); self.assertEqual(s["kind"], kind, purpose); self.assertTrue(s["mstack"]); self.assertIn("Lauren Tan", s["_about"])
            self.assertIn("localBoard", s["cards"])
        s.pop("_about"); s["id"] = "lab"; s["cards"] = {"localBoard": {"prefix": "LAB"}}
        rc, out = self.run_tool("--json", spec=s); self.assertEqual(rc, 0, out); self.assertTrue(json.loads(out)["ok"])

class Plan(Base):
    def test_text_preview_writes_nothing(self):
        rc, out = self.run_tool(spec=eng())
        self.assertEqual(rc, 0, out)
        for want in ("New floor: Research Lab", "mstack:  on", "docs/mstack.md", "local board, prefix LAB", "~/.omniloy-lab/PROTOCOL.md",
                     "~/.claude/agents/vera-lab-qa.md", "~/.local/bin/omniloy-lab", "floors.json: add Research Lab", "omniloy-lab start", "--apply"):
            self.assertIn(want, out)
        self.assertEqual(self.written(), [])
    def test_json_and_auto_port(self):
        s = eng(); s.pop("port")
        rc, out = self.run_tool("--json", spec=s); p = json.loads(out)
        self.assertTrue(p["ok"], p["errors"]); self.assertGreaterEqual(p["floor"]["port"], 4323)
        self.assertNotIn(p["floor"]["port"], (4330, 4340)); self.assertEqual(p["roles"], {"lead": "alma", "development": "nico", "verification": "vera", "infrastructure": "yuki"})
        # that port taken by a registry entry: the next free one is picked
        subprocess.run([sys.executable, REG, "add", json.dumps({"name": "X", "port": p["floor"]["port"], "dir": ".omniloy-other"})], env={**os.environ, "HOME": self.H}, capture_output=True)
        rc, out = self.run_tool("--json", spec=s); q = json.loads(out); self.assertGreater(q["floor"]["port"], p["floor"]["port"])
    def test_mstack_not_answered_is_on_with_a_note(self):
        s = eng(); s.pop("mstack"); rc, out = self.run_tool(spec=s)
        self.assertEqual(rc, 0, out); self.assertIn("mstack was not answered", out); self.assertIn("pstack by Lauren Tan", out)
    def test_stdin(self):
        r = subprocess.run([sys.executable, TOOL, "-", "--json"], input=json.dumps(eng()), capture_output=True, text=True, env={**os.environ, "HOME": self.H})
        self.assertTrue(json.loads(r.stdout)["ok"], r.stdout + r.stderr)

class Apply(Base):
    def test_engineering_local_board_with_mstack(self):
        s = eng(); rc, out = self.run_tool("--apply", spec=s); self.assertEqual(rc, 0, out)
        t = json.loads(self.read(".omniloy-lab/team.json"))
        self.assertEqual(t["localBoard"], {"prefix": "LAB", "name": "Research Lab local board", "evidenceGate": True}); self.assertNotIn("jira", t)
        self.assertEqual(t["verification"]["kitOwner"], "vera"); self.assertEqual(t["lead"], "alma"); self.assertEqual(t["tabPrefix"], "lab-")
        self.assertEqual([p["herdrName"] for p in t["personas"]], ["alma", "nico", "vera", "yuki"]); self.assertEqual(t["personas"][2]["runtime"], "codex")
        self.assertEqual((t["kind"], t["mstack"], t["owner"]["id"]), ("engineering", True, "owner"))
        proto = self.read(".omniloy-lab/PROTOCOL.md")
        for w in ("# Research Lab team protocol", "Run speech model experiments", "| Vera Lindqvist | Verification | `vera` |", "## How we work: mstack",
                  "the lead is Alma", "Verification is Vera", "## The tier ladder", "## Credits", "Lauren Tan", "`LAB`", "~/.omniloy-lab/", "## Names outside the office", "## Commands for Owner's terminal"):
            self.assertIn(w, proto)
        for w in MISC_WORDS: self.assertNotIn(w, proto, w)
        for p in t["personas"]:
            role = self.read(f".claude/agents/{p['slug']}.md")
            self.assertTrue(role.startswith(f"---\nname: {p['slug']}\n"), role[:80])
            for w in MISC_WORDS + ("## Your routines",): self.assertNotIn(w, role, (p["slug"], w))
            self.assertIn(f"~/.omniloy-lab/memory/{p['slug']}.md", role)
            self.assertTrue(os.path.exists(f"{self.H}/.omniloy-lab/memory/{p['slug']}.md"))
        self.assertIn("You are **Vera Lindqvist**", self.read(".claude/agents/vera-lab-qa.md"))
        self.assertEqual(len(glob.glob(f"{self.H}/.omniloy-lab/.claude/skills/mx-*/SKILL.md")), len(glob.glob(f"{ROOT}/mstack/skills/mx-*/SKILL.md")))
        self.assertIn("~/.omniloy-lab/.claude/skills/mx-mode/worker.md", self.read(".omniloy-lab/.claude/skills/mx-mode/SKILL.md"))
        for sub in ("evidence", "verify/registry.json", "work/lanes", "garden/ledger.tsv", "handovers", "reports"): self.assertTrue(os.path.exists(f"{self.H}/.omniloy-lab/{sub}"), sub)
        reg = json.loads(self.read(".omniloy-team/floors.json"))
        self.assertEqual([x["port"] for x in reg], [4317, 4318, s["port"]])
        self.assertEqual({k: reg[2][k] for k in ("id", "dir", "app", "kind", "color", "vibe")},
                         {"id": "lab", "dir": ".omniloy-lab", "app": "team-office", "kind": "engineering", "color": "#7c3aed", "vibe": "a quiet lab with whiteboards"})
        ls = json.loads(subprocess.run([sys.executable, REG, "ls", "--json"], capture_output=True, text=True, env={**os.environ, "HOME": self.H}).stdout)
        self.assertIn(("Research Lab", s["port"], True), [(f["name"], f["port"], f["present"]) for f in ls])
        lp = f"{self.H}/.local/bin/omniloy-lab"; self.assertTrue(os.access(lp, os.X_OK)); self.assertIn('OMNILOY_TEAM_DIR="$HOME/.omniloy-lab"', open(lp).read())
        self.assertIn(f"$ office-restart {s['port']}", out); self.assertIn("$ omniloy-lab start", out)
    def test_business_on_jira_without_mstack(self):
        s = biz(); rc, out = self.run_tool("--apply", spec=s); self.assertEqual(rc, 0, out)
        t = json.loads(self.read(".omniloy-sales/team.json"))
        self.assertEqual(t["jira"]["site"], "https://example.atlassian.net"); self.assertEqual(t["projects"][0]["jiraProject"], "SAL")
        self.assertNotIn("localBoard", t); self.assertNotIn("verification", t); self.assertFalse(t["mstack"])
        self.assertIn("team-jira search", t["personas"][0]["kickoff"])
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-sales/.claude/skills"))
        self.assertTrue(os.path.isdir(f"{self.H}/.omniloy-sales/handovers")); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-sales/evidence"))
        proto = self.read(".omniloy-sales/PROTOCOL.md")
        for w in ("## Where the cards live: Jira", "project `SAL`", "team-jira move", "built without mstack", "## Drafts, never sends", "## Nothing is done without proof"): self.assertIn(w, proto)
        for w in ("## Credits", "## The tier ladder", "mx-mode") + MISC_WORDS: self.assertNotIn(w, proto, w)
        role = self.read(".claude/agents/rosa-sales.md")
        self.assertIn("project = SAL", role); self.assertNotIn("mx-mode", role)
        reg = json.loads(self.read(".omniloy-team/floors.json")); self.assertEqual(reg[-1]["app"], "biz-office")

class Refuse(Base):
    def refused(self, spec, *want):
        rc, out = self.run_tool("--apply", spec=spec)
        self.assertEqual(rc, 1, out)
        for w in want: self.assertIn(w, out)
        self.assertEqual(self.written(), [], out)
    def test_existing_floor_folder(self):
        os.makedirs(f"{self.H}/.omniloy-lab"); open(f"{self.H}/.omniloy-lab/keep", "w").write("x")
        rc, out = self.run_tool("--apply", spec=eng()); self.assertEqual(rc, 1, out); self.assertIn("exists already", out)
        self.assertEqual(os.listdir(f"{self.H}/.omniloy-lab"), ["keep"]); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-team/floors.json"))
    def test_second_apply_of_the_same_spec(self):
        s = eng(); self.assertEqual(self.run_tool("--apply", spec=s)[0], 0)
        before = self.read(".omniloy-team/floors.json")
        rc, out = self.run_tool("--apply", spec=s); self.assertEqual(rc, 1, out)
        for w in ("~/.omniloy-lab exists already", "alma-lab-lead.md exists already", "already someone on ~/.omniloy-lab", "launcher"): self.assertIn(w, out)
        self.assertEqual(self.read(".omniloy-team/floors.json"), before)
    def test_person_clashes(self):
        os.makedirs(f"{self.H}/.claude/agents"); open(f"{self.H}/.claude/agents/nico-lab-dev.md", "w").write("someone else")
        s = eng(); s["people"][0]["herdrName"] = "lucia"
        s["people"].append({"name": "Vera Lindqvist", "role": "QA", "slug": "vera-lab-qa", "runtime": "claude", "herdrName": "vera2"})
        rc, out = self.run_tool("--apply", spec=s); self.assertEqual(rc, 1, out)
        for w in ("herdrName 'lucia' is already someone on ~/.omniloy-team", "nico-lab-dev.md exists already", "name 'Vera Lindqvist' is used twice", "slug 'vera-lab-qa' is used twice"): self.assertIn(w, out)
        self.assertEqual(open(f"{self.H}/.claude/agents/nico-lab-dev.md").read(), "someone else"); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-lab"))
    def test_reserved_and_repo_people(self):
        s = eng(); s["people"][1]["herdrName"] = "ines"; s["people"][2]["slug"] = "lorena-qa"; s["people"][3]["herdrName"] = "owner"
        self.refused(s, "herdrName 'ines' is reserved", "slug 'lorena-qa' belongs to a person of the repo's floors", "herdrName 'owner' is reserved")
    def test_port_in_registry_and_in_use(self):
        self.refused(eng(port=4317), "port: 4317 is already a floor in the registry")
        s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(); p = s.getsockname()[1]
        try: self.refused(eng(port=p), f"port: {p} (or its guest listener {p + 1000}) is in use")
        finally: s.close()
    def test_board_prefix_taken(self):
        self.refused(eng(cards={"localBoard": {"prefix": "DEV"}}), "prefix: DEV is already the board of ~/.omniloy-team")
    def test_jira_needs_this_computers_site(self):
        self.refused(biz(cards={"jira": {"site": "https://other.atlassian.net", "project": "SAL"}}), "another site is not supported yet")
        t = json.load(open(f"{self.H}/.omniloy-team/team.json")); t.pop("jira"); json.dump(t, open(f"{self.H}/.omniloy-team/team.json", "w"))
        self.refused(biz(), "Jira is not set up on this computer")
    def test_launcher_exists(self):
        os.makedirs(f"{self.H}/.local/bin"); open(f"{self.H}/.local/bin/omniloy-lab", "w").write("mine")
        rc, out = self.run_tool("--apply", spec=eng()); self.assertEqual(rc, 1, out); self.assertIn("launcher ~/.local/bin/omniloy-lab exists already", out)
        self.assertEqual(open(f"{self.H}/.local/bin/omniloy-lab").read(), "mine"); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-lab"))
    def test_bad_spec(self):
        self.refused({"name": "", "kind": "space", "people": [], "cards": {"jira": {}, "localBoard": {}}, "color": "red", "mstack": "yes"},
                     "name: required", "kind: one of", "people: 1 to 8", "cards: exactly one", "color:", "mstack: true or false")
        self.refused(eng(people=[{"name": "A B", "role": "x", "slug": "Bad Slug", "runtime": "gpt"}]), "slug 'Bad Slug'", "runtime 'gpt' is not installed")
    def test_not_installed(self):
        os.remove(f"{self.H}/.omniloy-office/install.json")
        rc, out = self.run_tool("--apply", spec=eng()); self.assertEqual(rc, 1, out); self.assertIn("not installed", out); self.assertEqual(self.written(), [])

if __name__ == "__main__": unittest.main()
