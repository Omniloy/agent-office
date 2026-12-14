#!/usr/bin/env python3
"""A jobs floor from the new-floor wizard, with a fake HOME and free ports (docs/jobs.md is the contract):
  questions   `mode` (jobs suggested, classic kept) and `shape` (person, computer) are in the one question file, between
              the kind and the people, and the builder and the handbook agree with it
  names       every name the builder makes up is English: a jobs lead gets a first name and surname, a computer-shaped
              lead a made-up word and a number; the same floor gives the same name again, --seed another; a name
              someone on this computer has (people, temps, the repo's own, the owner) is never given
  preview     it states the mode, the shape, the one lead and its name, and that workers come and go with the work;
              and that the board is not created when team-jobs is not installed
  build       team.json has "mode": "jobs", "shape" and the "jobs" block exactly as docs/jobs.md prints it, one persona
              (the lead); RULES.md and the lead's role file come from teams/jobs with every placeholder filled; the
              board is made by team-jobs init; more standing agents only when the spec lists them, with a note;
              a missing teams/jobs file or an unknown placeholder is refused in the preview
  classic     a spec without `mode`, or with "classic", builds the team of roles as before: no mode, no jobs, no RULES.md
  installer   setup/install.py --new-floor asks both questions and builds the jobs floor it previews
The repo the builder reads is a folder of links to this one, with stand-in teams/jobs files (so the test does not
depend on what those files say today) and without team-jobs where a test needs it missing; one more build uses the
repo's own teams/jobs and bin/team-jobs when they are there.
Run: python3 bin/tests/new-floor-jobs.test.py"""
import glob, json, os, re, shutil, socket, sqlite3, subprocess, sys, tempfile, unittest
import importlib.machinery, importlib.util, warnings
warnings.simplefilter("ignore", ResourceWarning)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL, QFILE = f"{ROOT}/bin/office-new-floor", f"{ROOT}/setup/new-floor-questions.json"
REAL = all(os.path.exists(f"{ROOT}/teams/jobs/{f}") for f in ("RULES.md", "agents/lead.md"))
CONTRACT = json.loads(re.search(r"```json\n(.*?)```", open(f"{ROOT}/docs/jobs.md", encoding="utf-8").read(), re.S).group(1))   # "Floor settings"
OFFICE_PORTS = set(range(4317, 4323)) | {4340}

def module(name, f):
    l = importlib.machinery.SourceFileLoader(name, f); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m
B = module("nf_jobs", TOOL)
def wj(f, v):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w", encoding="utf-8") as fh: json.dump(v, fh)
def wt(f, t):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w", encoding="utf-8") as fh: fh.write(t)
def rj(f):
    with open(f, encoding="utf-8") as fh: return json.load(fh)
def rt(f):
    with open(f, encoding="utf-8") as fh: return fh.read()
def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if p not in OFFICE_PORTS: return p

RULES = "# House rules\n\nThe __FLOOR_NAME__ floor (`__TEAM_DIR__`, id __TEAM_ID__, board key __BOARD_KEY__). You write as __OWNER__ (`__OWNER_ID__`), in __LANGUAGE__.\n"
LEAD = ('---\nname: example-lead\ndescription: "The lead of a jobs floor."\nmodel: claude-test-model\ncolor: "#000000"\n---\n\n'
        "You are **__LEAD_NAME__** (`__LEAD__`, __LEAD_ROLE__), the lead of __OWNER__'s __FLOOR_NAME__ floor: __FLOOR_PURPOSE__.\n"
        "Read `__TEAM_DIR__/RULES.md`. The board is `__TEAM_HOME__/jobs.db`. Agents here are drawn as a __SHAPE__. Sign jobs as '__LEAD__'.\n")
# team-jobs, standing in: it records what it was asked and makes the file
FAKE_JOBS = '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/team-jobs-args"\n[ "$1" = init ] && : > "$3/jobs.db"\nexit 0\n'

def spec(**kw):
    s = {"name": "Research Lab", "id": "lab", "purpose": "Run speech model experiments and report measured results", "vibe": "a quiet lab", "kind": "engineering",
         "mode": "jobs", "shape": "computer", "mstack": False, "cards": {"localBoard": {"prefix": "LAB"}}, "color": "#7c3aed", "port": free_port(),
         "people": [{"name": "Vanta-3", "role": "Lead", "slug": "vanta3-lab", "herdrName": "vanta3", "runtime": "claude"}]}
    s.update(kw); return {k: v for k, v in s.items() if v is not None}
CLASSIC = [{"name": "Alma Reyes", "role": "Research lead", "slug": "alma-lab", "runtime": "claude"}, {"name": "Nico Varela", "role": "Prototype engineer", "slug": "nico-lab", "runtime": "claude"},
           {"name": "Vera Lindqvist", "role": "Verification", "slug": "vera-lab", "runtime": "codex"}]

class Base(unittest.TestCase):
    JOBS_FILES = {"RULES.md": RULES, "agents/lead.md": LEAD}   # the stand-in teams/jobs
    TOOL_INSTALLED = True                                       # a stand-in team-jobs in ~/.local/bin
    def setUp(self):
        self.H = H = tempfile.mkdtemp(prefix="nfjobs-test-"); self.addCleanup(shutil.rmtree, H, True)
        for d in (".omniloy-office", ".omniloy-team", ".omniloy-biz", ".local/bin"): os.makedirs(f"{H}/{d}")
        wj(f"{H}/.omniloy-office/install.json", {"owner": {"name": "Owner", "id": "owner"}, "language": "English", "runtimes": ["claude", "codex"]})
        wj(f"{H}/.omniloy-team/team.json", {"personas": [{"herdrName": "lucia", "slug": "lucia-product", "name": "Lucia Romero"}], "lead": "lucia", "localBoard": {"prefix": "DEV"}})
        wj(f"{H}/.omniloy-biz/team.json", {"personas": [{"herdrName": "irene"}]})
        self.repo = self.fake_repo(self.JOBS_FILES)
        if self.TOOL_INSTALLED: wt(f"{H}/.local/bin/team-jobs", FAKE_JOBS); os.chmod(f"{H}/.local/bin/team-jobs", 0o755)
        self.env = {**os.environ, "HOME": H, "AGENT_OFFICE_REPO": self.repo, "OFFICE_CLAUDE": "", "PYTHONDONTWRITEBYTECODE": "1"}
    def fake_repo(self, jobs_files, tool=False):
        """The repo as links to this one, with its own teams/jobs (None: the repo's) and bin/ without team-jobs unless asked."""
        r = tempfile.mkdtemp(prefix="nfjobs-repo-"); self.addCleanup(shutil.rmtree, r, True)
        for e in os.listdir(ROOT):
            if e not in ("teams", "bin", ".git"): os.symlink(f"{ROOT}/{e}", f"{r}/{e}")
        for sub, skip in (("teams", {"jobs"} if jobs_files is not None else set()), ("bin", set() if tool else {"team-jobs"})):
            os.makedirs(f"{r}/{sub}")
            for e in os.listdir(f"{ROOT}/{sub}"):
                if e not in skip and e != "__pycache__": os.symlink(f"{ROOT}/{sub}/{e}", f"{r}/{sub}/{e}")
        for f, text in (jobs_files or {}).items(): wt(f"{r}/teams/jobs/{f}", text)
        return r
    def tool(self, *a, spec=None, env=None):
        if spec is not None: wj(f"{self.H}/spec.json", spec); a = (f"{self.H}/spec.json",) + a
        r = subprocess.run([sys.executable, TOOL, *a], capture_output=True, text=True, env={**self.env, **(env or {})})
        return r.returncode, r.stdout + r.stderr
    def plan(self, s): rc, out = self.tool("--json", spec=s); return json.loads(out)
    def suggest(self, *a):
        rc, out = self.tool("--suggest", "Run speech model experiments and report measured results", *a); self.assertEqual(rc, 0, out); return json.loads(out)
    def team(self, fid="lab"): return rj(f"{self.H}/.omniloy-{fid}/team.json")

class Questions(unittest.TestCase):
    def test_mode_and_shape_are_in_the_one_question_file(self):
        qs = rj(QFILE)["questions"]; ids = [q["id"] for q in qs]; by = {q["id"]: q for q in qs}
        self.assertEqual(ids[ids.index("kind") + 1:ids.index("people")], ["mode", "shape"], "asked after the kind and before the people, who follow from them")
        for i in ("mode", "shape"):
            q = by[i]; self.assertEqual((q["field"], q["type"], q["required"]), (i, "choice", True))
            for o in q["options"]: self.assertTrue(o["value"] and o["label"] and o["help"], o)
        self.assertEqual([o["value"] for o in by["mode"]["options"]], list(B.MODES)); self.assertEqual(by["mode"]["default"], B.DEFAULT_MODE); self.assertEqual(B.DEFAULT_MODE, "jobs")
        self.assertEqual([o["value"] for o in by["shape"]["options"]], list(B.SHAPES)); self.assertEqual(by["shape"]["default"], B.DEFAULT_SHAPE)
        self.assertEqual((B.MODES, B.SHAPES), (("jobs", "classic"), ("person", "computer")))   # the contract's words
        self.assertIn("lead", by["people"]["help"]); self.assertIn("docs/jobs.md", by["mode"]["options"][0]["help"])
    def test_the_settings_are_the_contracts(self):
        self.assertEqual(B.JOBS_SETTINGS, CONTRACT["jobs"]); self.assertEqual((CONTRACT["mode"], CONTRACT["shape"]), ("jobs", "person"))
        if os.path.exists(f"{ROOT}/teams/jobs/team.json"): self.assertEqual(rj(f"{ROOT}/teams/jobs/team.json").get("jobs"), CONTRACT["jobs"], "teams/jobs/team.json's block is the contract's")
    def test_the_handbook_and_the_rules_table(self):
        hb = rt(f"{ROOT}/teams/admin/HANDBOOK.md"); sec = hb[hb.index("**New floor wizard.**"):]; sec = sec[:sec.index("\n\n**", 10)]
        for w in ("`mode`", "`shape`", "--mode classic", "--shape computer", "RULES.md", "team-jobs init"): self.assertIn(w, sec)
        jf = hb[hb.index("**Jobs floors.**"):]; jf = jf[:jf.index("\n\n**", 10)]
        for w in ("docs/jobs.md", '"mode": "jobs"', "team-jobs init", "team-jobs-import", "--dry", "decision", "Stop its agents"): self.assertIn(w, jf)
        rows = lambda f: [l for l in rt(f"{ROOT}/{f}").splitlines() if l.startswith("|")]
        self.assertEqual(rows("CLAUDE.md"), rows("AGENTS.md"), "the rules table is the same in both files")
        table = "\n".join(rows("CLAUDE.md"))
        for w in ("docs/jobs.md", '"mode": "jobs"', "bin/tests/new-floor-jobs.test.py", "bin/tests/team-jobs-import.test.py", "team-jobs-import"): self.assertIn(w, table)
        for f in re.findall(r"`(bin/tests/[\w.-]+)`", table): self.assertTrue(os.path.exists(f"{ROOT}/{f}"), f"the table names {f}")

class Names(Base):
    PERSON, MACHINE = re.compile(r"[A-Z][a-z]+ [A-Z][a-z]+"), re.compile(r"[A-Z][a-z]+-[2-9]")
    def test_a_jobs_floor_is_suggested_with_one_named_lead(self):
        s = self.suggest(); lead = s["people"][0]
        self.assertEqual((s["mode"], s["shape"], len(s["people"]), s["lead"], s["layout"]), ("jobs", "person", 1, lead["herdrName"], "studio"))
        self.assertRegex(lead["name"], self.PERSON); first, last = lead["name"].split()
        self.assertIn(first, B.FIRST_NAMES); self.assertIn(last, B.SURNAMES); self.assertEqual((lead["herdrName"], lead["slug"], lead["role"]), (first.lower(), f"{first.lower()}-{s['id']}", "Lead"))
        self.assertEqual(self.suggest()["people"], s["people"], "the same floor, the same name")
        self.assertNotEqual(self.suggest("--seed", "1")["people"][0]["name"], lead["name"])
        ok = {k: v for k, v in s.items() if not k.startswith("_")}; ok.update(id="lab", cards={"localBoard": {"prefix": "LAB"}})
        p = self.plan(ok); self.assertTrue(p["ok"], p["errors"])   # the suggestion plans as it is
    def test_a_computer_shaped_lead_gets_a_computer_like_name(self):
        s = self.suggest("--shape", "computer"); lead = s["people"][0]
        self.assertEqual((s["mode"], s["shape"], len(s["people"])), ("jobs", "computer", 1))
        self.assertRegex(lead["name"], self.MACHINE); word, n = lead["name"].split("-")
        self.assertIn(word, B.MACHINE_WORDS); self.assertEqual((lead["herdrName"], lead["slug"]), (f"{word.lower()}{n}", f"{word.lower()}{n}-{s['id']}"))
        self.assertTrue(B.machine_name(lead["name"])); self.assertFalse(B.machine_name(self.suggest()["people"][0]["name"]))
    def test_classic_is_still_suggested_when_asked(self):
        s = self.suggest("--mode", "classic")
        self.assertEqual((s["mode"], s["shape"], s["lead"], s["layout"]), ("classic", "person", "person1", "pods"))
        self.assertEqual([p["name"] for p in s["people"]], ["Person 1", "Person 2", "Person 3", "Person 4"])
        s = self.suggest("--mode", "classic", "--shape", "computer")   # the lead of a computer-shaped floor, classic too
        self.assertRegex(s["people"][0]["name"], self.MACHINE); self.assertEqual(s["lead"], s["people"][0]["herdrName"]); self.assertEqual(s["people"][1]["name"], "Person 2")
        for bad in (("--mode", "roles"), ("--shape", "robot"), ("--seed", "x")):
            rc, out = self.tool("--suggest", "Plan things", *bad); self.assertEqual(rc, 2, out); self.assertIn(bad[0], out)
    def test_every_list_is_english_and_free_of_the_repos_people(self):
        reserved = B.reserved_names(ROOT); self.assertIn("lucia", reserved)
        for n in B.FIRST_NAMES + B.SURNAMES + B.MACHINE_WORDS: self.assertRegex(n, r"^[A-Z][a-z]{2,9}$", "plain English letters, short")
        self.assertFalse({n.lower() for n in B.FIRST_NAMES} & reserved); self.assertEqual(len(set(B.FIRST_NAMES)), len(B.FIRST_NAMES))
        repo = {os.path.basename(f)[:-3].split("-")[0] for f in glob.glob(f"{ROOT}/teams/*/agents/*.md")}   # the first names of the repo's own people
        self.assertFalse({n.lower() for n in B.FIRST_NAMES + B.MACHINE_WORDS} & repo)
    def test_a_name_in_use_on_this_computer_is_never_given(self):
        free_first, free_machine = "Phoebe", "Tessel-4"
        people = [{"herdrName": n.lower(), "name": f"{n} Someone"} for n in B.FIRST_NAMES if n != free_first]
        temps = [{"herdrName": f"{w.lower()}{n}", "name": f"{w}-{n}", "temp": True} for w in B.MACHINE_WORDS for n in range(2, 10) if f"{w}-{n}" != free_machine]
        wj(f"{self.H}/.omniloy-biz/team.json", {"personas": people}); wj(f"{self.H}/.omniloy-biz/temps.json", temps)
        for seed in ("0", "1", "2", "7"):   # whatever the draw: the one name nobody has
            self.assertEqual(self.suggest("--seed", seed)["people"][0]["name"].split()[0], free_first)
            self.assertEqual(self.suggest("--seed", seed, "--shape", "computer")["people"][0]["name"], free_machine)
        # a person's first name counts even when their herdrName is something else; the owner's id too
        wj(f"{self.H}/.omniloy-biz/team.json", {"personas": people + [{"herdrName": "pm", "name": "Phoebe Stone"}]})
        lead = self.suggest()["people"][0]; taken = {p["herdrName"] for p in people} | {"phoebe", "pm", "lucia", "owner"}
        self.assertNotIn(lead["herdrName"], taken); self.assertRegex(lead["herdrName"], r"^[a-z]+\d+$")   # every first name is taken: a numbered one
        p = self.plan(spec(people=None, shape="person")); self.assertNotIn(p["people"][0]["herdrName"], taken); self.assertTrue(p["ok"], p["errors"])
    def test_claude_codes_names_are_english_and_a_computer_keeps_its_own(self):
        fake = f"{self.H}/claude"
        wt(fake, '#!/usr/bin/env python3\nimport json, os, sys\nopen(os.path.expanduser("~/claude-args"), "w").write(json.dumps(sys.argv[1:]))\nprint(json.dumps({"structured_output": json.loads(os.environ["FAKE"])}))\n')
        os.chmod(fake, 0o755)
        def llm(answer, *a):
            rc, out = self.tool("--suggest-llm", "Run model experiments", *a, env={"OFFICE_CLAUDE": fake, "FAKE": json.dumps(answer)}); self.assertEqual(rc, 0, out); return json.loads(out)
        good = {"name": "Whiteboard Lab", "protocolFocus": "Measure first.", "people": [{"name": "Miriam Okafor", "role": "Lead"}, {"name": "Theo Lindqvist", "role": "Engineer"}]}
        s = llm(good); self.assertEqual((s["_source"], s["mode"], [p["name"] for p in s["people"]], s["lead"], s["focus"]), ("llm", "jobs", ["Miriam Okafor"], "miriam", "Measure first."))
        self.assertIn("English", json.loads(rt(f"{self.H}/claude-args"))[1])
        s = llm({**good, "people": [{"name": "Inés Carrasco", "role": "Lead"}]}); self.assertEqual(s["_source"], "rules"); self.assertIn("plain English letters", s["_why"])
        s = llm({"name": "Whiteboard Lab", "protocolFocus": "Measure first."}, "--shape", "computer")   # no person is asked for
        self.assertEqual((s["_source"], s["name"], len(s["people"])), ("llm", "Whiteboard Lab", 1)); self.assertRegex(s["people"][0]["name"], self.MACHINE)
        args = json.loads(rt(f"{self.H}/claude-args")); self.assertNotIn("people", json.loads(args[args.index("--json-schema") + 1])["properties"])

class Preview(Base):
    def test_it_states_mode_shape_lead_and_that_workers_come_and_go(self):
        rc, out = self.tool(spec=spec()); self.assertEqual(rc, 0, out)
        for w in ("mode:    jobs: one standing lead and a board of jobs. Workers come and go with the work", "at most 12 at once, $150 a day",
                  "shape:   computer (its agents are drawn as computers", "lead:    Vanta-3, the floor's one standing agent and the only one with a name", "The lead:",
                  '~/.omniloy-lab/team.json ("mode": "jobs", "shape": "computer"', "~/.omniloy-lab/RULES.md (the house rules every worker gets, from teams/jobs/RULES.md)",
                  "~/.omniloy-lab/jobs.db (the board: team-jobs init)", "~/.claude/agents/vanta3-lab.md (Vanta-3, Lead: the lead, from teams/jobs/agents/lead.md)",
                  "start the lead (1 paid agent session", "omniloy-lab start", "Ready: run again with --apply"): self.assertIn(w, out)
        self.assertNotIn("PROTOCOL.md", out); self.assertNotIn("People:", out)
        self.assertFalse(glob.glob(f"{self.H}/.omniloy-lab*") + glob.glob(f"{self.H}/.claude/agents/*"), "a preview writes nothing")
        p = self.plan(spec()); self.assertEqual((p["floor"]["mode"], p["floor"]["shape"], p["floor"]["lead"], len(p["people"])), ("jobs", "computer", "vanta3", 1))
        self.assertIn("mode:    jobs", p["preview"])
    def test_a_classic_preview_says_classic(self):
        rc, out = self.tool(spec=spec(mode="classic", shape="person", people=CLASSIC)); self.assertEqual(rc, 0, out)
        for w in ("mode:    classic: a team of roles, every person below a standing agent", "shape:   person (its agents are drawn as people", "lead:    Alma Reyes", "People:",
                  "~/.omniloy-lab/PROTOCOL.md", "start the people (3 paid agent session(s)"): self.assertIn(w, out)
        for w in ("RULES.md", "jobs.db", "Workers come and go"): self.assertNotIn(w, out)
    def test_a_person_named_lead_on_a_computer_floor_gets_a_note(self):
        p = self.plan(spec(people=[{"name": "Alma Reyes", "role": "Lead", "slug": "alma-lab", "runtime": "claude"}]))
        self.assertTrue(p["ok"], p["errors"]); self.assertTrue(any("reads as a person's name" in w and re.search(r"[A-Z][a-z]+-[2-9]", w) for w in p["warnings"]), p["warnings"])
    def test_bad_mode_and_shape_are_refused(self):
        p = self.plan(spec(mode="swarm", shape="robot")); self.assertFalse(p["ok"])
        self.assertIn("mode: one of jobs, classic", p["errors"]); self.assertIn("shape: one of person, computer", p["errors"])
        p = self.plan(spec(people=[{"name": "Vanta-3", "role": "Lead", "slug": "vanta3-lab", "shape": "robot"}])); self.assertIn("Vanta-3: shape must be one of person, computer", p["errors"])

class NoTool(Base):
    TOOL_INSTALLED = False
    def test_the_preview_says_the_board_is_not_created_and_the_build_goes_on(self):
        rc, out = self.tool(spec=spec()); self.assertEqual(rc, 0, out)
        self.assertIn("NOTE: team-jobs is not installed here", out); self.assertIn("the board is NOT created; run `team-jobs init --floor ~/.omniloy-lab` once it is", out); self.assertNotIn("jobs.db (the board", out)
        rc, out = self.tool("--apply", spec=spec()); self.assertEqual(rc, 0, out)
        self.assertIn("NOTE: the board was not created (team-jobs is not installed here)", out); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-lab/jobs.db"))
        self.assertEqual(self.team()["mode"], "jobs"); self.assertTrue(os.path.exists(f"{self.H}/.omniloy-lab/RULES.md"))

class Build(Base):
    def test_a_jobs_floor_from_a_spec(self):
        s = spec(); rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out)
        t = self.team(); d = f"{self.H}/.omniloy-lab"
        self.assertEqual({k: t[k] for k in CONTRACT}, {**CONTRACT, "shape": "computer"}, "mode, shape and the jobs block, as docs/jobs.md prints them")
        self.assertEqual([(p["herdrName"], p["name"], p["slug"], p["role"]) for p in t["personas"]], [("vanta3", "Vanta-3", "vanta3-lab", "Lead")]); self.assertEqual(t["lead"], "vanta3")
        self.assertIn("{team}/RULES.md", t["personas"][0]["kickoff"]); self.assertIn("team-jobs ls", t["personas"][0]["kickoff"]); self.assertNotIn("team-card", t["personas"][0]["kickoff"])
        self.assertEqual((t["kind"], t["owner"]["id"], t["localBoard"]["prefix"], t["tabPrefix"]), ("engineering", "owner", "LAB", "lab-")); self.assertIn("claude", t["runtimes"])
        # the house rules and the lead's role file, from teams/jobs, every placeholder filled
        self.assertEqual(rt(f"{d}/RULES.md"), "# House rules\n\nThe Research Lab floor (`~/.omniloy-lab`, id lab, board key LAB). You write as Owner (`owner`), in English.\n")
        role = rt(f"{self.H}/.claude/agents/vanta3-lab.md")
        self.assertTrue(role.startswith('---\nname: vanta3-lab\ndescription: "The lead of a jobs floor."\nmodel: claude-test-model\ncolor: "'), role[:160])
        self.assertIn("You are **Vanta-3** (`vanta3`, Lead), the lead of Owner's Research Lab floor: Run speech model experiments and report measured results.", role)
        self.assertIn("Read `~/.omniloy-lab/RULES.md`. The board is `$HOME/.omniloy-lab/jobs.db`. Agents here are drawn as a computer. Sign jobs as 'vanta3'.", role)
        for f in (f"{d}/RULES.md", f"{self.H}/.claude/agents/vanta3-lab.md", f"{d}/team.json"): self.assertNotRegex(rt(f), r"__[A-Z_]+__", f)
        self.assertFalse(os.path.exists(f"{d}/PROTOCOL.md")); self.assertEqual(os.listdir(f"{d}/memory"), ["vanta3-lab.md"]); self.assertEqual(glob.glob(f"{self.H}/.claude/agents/*"), [f"{self.H}/.claude/agents/vanta3-lab.md"])
        # the board: team-jobs init on the floor's folder
        self.assertEqual(rt(f"{self.H}/team-jobs-args").split(), ["init", "--floor", d]); self.assertTrue(os.path.exists(f"{d}/jobs.db")); self.assertIn("jobs.db (the board: team-jobs init)", out)
        reg = rj(f"{self.H}/.omniloy-team/floors.json"); self.assertEqual((reg[-1]["id"], reg[-1]["port"], reg[-1]["app"]), ("lab", s["port"], "team-office"))
        self.assertTrue(os.access(f"{self.H}/.local/bin/omniloy-lab", os.X_OK)); self.assertIn("$ omniloy-lab start", out)
        rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 1, out); self.assertIn("exists already", out)   # never overwritten
    def test_an_installed_builder_still_fills_the_owner_in_the_house_rules(self):
        """setup/install.py writes the owner's name into every tool it copies, this builder too: the copy must still
        know the three owner placeholders of teams/jobs, and fill them from install.json."""
        b = f"{self.H}/.local/bin"; text = rt(TOOL)
        for k, v in (("__OWNER_ID__", "owner"), ("__OWNER__", "Owner"), ("__LANGUAGE__", "English")): text = text.replace(k, v)
        self.assertNotRegex(text, r"__OWNER(_ID)?__|__LANGUAGE__", "the installed copy has no placeholder left, as the installer leaves it")
        wt(f"{b}/office-new-floor", text)
        for f in ("teamlib.py", "office-floors"): shutil.copy(f"{ROOT}/bin/{f}", f"{b}/{f}")
        wj(f"{self.H}/spec.json", spec())
        r = subprocess.run([sys.executable, f"{b}/office-new-floor", f"{self.H}/spec.json", "--apply"], capture_output=True, text=True, env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertNotIn("REFUSED", r.stdout + r.stderr)
        self.assertEqual(rt(f"{self.H}/.omniloy-lab/RULES.md"), "# House rules\n\nThe Research Lab floor (`~/.omniloy-lab`, id lab, board key LAB). You write as Owner (`owner`), in English.\n")
        self.assertIn("the lead of Owner's Research Lab floor", rt(f"{self.H}/.claude/agents/vanta3-lab.md"))
    def test_the_lead_is_named_by_the_builder_when_the_spec_names_nobody(self):
        for shape, pat in (("computer", r"^[A-Z][a-z]+-[2-9]$"), ("person", r"^[A-Z][a-z]+ [A-Z][a-z]+$")):
            s = spec(id=f"lab{shape[0]}", people=None, shape=shape, cards={"localBoard": {"prefix": f"LB{shape[0].upper()}"}})
            p = self.plan(s); self.assertTrue(p["ok"], p["errors"]); name = p["people"][0]["name"]; self.assertRegex(name, pat); self.assertEqual(p["people"][0]["role"], "Lead")
            rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out)
            t = self.team(s["id"]); self.assertEqual([x["name"] for x in t["personas"]], [name], "the build has the name the preview showed"); self.assertEqual(t["shape"], shape)
        names = [self.team(f"lab{c}")["personas"][0]["herdrName"] for c in "cp"]; self.assertEqual(len(set(names)), 2)
    def test_more_standing_agents_only_when_the_spec_lists_them(self):
        people = [{"name": "Vanta-3", "role": "Lead", "slug": "vanta3-lab"}, {"name": "Nico Varela", "role": "Infrastructure", "slug": "nico-lab", "shape": "person"}, {"name": "Vera Lindqvist", "role": "Reviewer", "slug": "vera-lab"}]
        s = spec(people=people); p = self.plan(s); self.assertTrue(p["ok"], p["errors"])
        self.assertTrue(any("this spec lists 2 more on purpose (Nico Varela, Vera Lindqvist)" in w for w in p["warnings"]), p["warnings"])
        self.assertIn("lead:    Vanta-3, with 2 more standing agent(s) listed on purpose", p["preview"]); self.assertIn("Standing agents:", p["preview"])
        rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out); t = self.team()
        self.assertEqual([(x["herdrName"], x.get("shape")) for x in t["personas"]], [("vanta3", None), ("nico", "person"), ("vera", None)]); self.assertEqual((t["lead"], t["mode"]), ("vanta3", "jobs"))
        role = rt(f"{self.H}/.claude/agents/nico-lab.md")
        for w in ("You are **Nico Varela**, Infrastructure", "~/.omniloy-lab/RULES.md", "team-jobs ls", "nobody hands you a card"): self.assertIn(w, role)
        for w in ("PROTOCOL.md", "team-card", "__OWNER"): self.assertNotIn(w, role)
        self.assertIn("team-jobs ls", t["personas"][1]["kickoff"])
    def test_a_classic_floor_builds_as_before(self):
        s = spec(mode=None, shape=None, people=CLASSIC); p = self.plan(s); self.assertTrue(p["ok"], p["errors"])
        self.assertTrue(any(w.startswith("mode was not answered: a classic team of roles, as before") for w in p["warnings"]), p["warnings"])
        rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out); t = self.team(); d = f"{self.H}/.omniloy-lab"
        for k in ("mode", "jobs", "shape"): self.assertNotIn(k, t, "a floor that does not set it is as before")
        self.assertEqual([x["herdrName"] for x in t["personas"]], ["alma", "nico", "vera"]); self.assertIn("team-card mine alma", t["personas"][0]["kickoff"]); self.assertEqual(t["verification"]["kitOwner"], "vera")
        self.assertTrue(os.path.exists(f"{d}/PROTOCOL.md")); self.assertFalse(os.path.exists(f"{d}/RULES.md")); self.assertFalse(os.path.exists(f"{d}/jobs.db")); self.assertFalse(os.path.exists(f"{self.H}/team-jobs-args"))
        self.assertIn("| Vera Lindqvist | Verification | `vera` |", rt(f"{d}/PROTOCOL.md")); self.assertIn("You are **Alma Reyes**", rt(f"{self.H}/.claude/agents/alma-lab.md"))
        s = spec(id="labb", mode="classic", shape="computer", people=[{"name": "Orbit-7", "role": "Coordinator", "slug": "orbit7-labb"}], cards={"localBoard": {"prefix": "LBB"}}, kind="custom")
        rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out); t = self.team("labb")   # classic, said so, drawn as computers
        self.assertEqual((t.get("mode"), t.get("jobs"), t["shape"], t["lead"]), (None, None, "computer", "orbit7")); self.assertTrue(os.path.exists(f"{self.H}/.omniloy-labb/PROTOCOL.md"))
    def test_a_failed_board_is_said_and_the_floor_is_still_registered(self):
        wt(f"{self.H}/.local/bin/team-jobs", "#!/bin/sh\necho 'disk full' >&2\nexit 1\n")
        rc, out = self.tool("--apply", spec=spec()); self.assertEqual(rc, 1, out)
        self.assertIn("FAILED to create the board: disk full", out); self.assertIn("run `team-jobs init --floor", out); self.assertEqual(rj(f"{self.H}/.omniloy-team/floors.json")[-1]["id"], "lab")

class MissingTemplates(Base):
    JOBS_FILES = {"RULES.md": RULES + "See __NOPE__.\n"}   # no lead file, and a placeholder nobody fills
    def test_refused_in_the_preview_with_nothing_written(self):
        rc, out = self.tool("--apply", spec=spec()); self.assertEqual(rc, 1, out)
        self.assertIn("REFUSED: mode: a jobs floor needs teams/jobs/agents/lead.md (the lead's role file) and the repo has none", out)
        self.assertIn("REFUSED: mode: teams/jobs/RULES.md has placeholders this builder does not fill: __NOPE__", out)
        self.assertFalse(glob.glob(f"{self.H}/.omniloy-lab*") + glob.glob(f"{self.H}/.claude/agents/*") + glob.glob(f"{self.H}/.omniloy-team/floors.json"))
        rc, out = self.tool("--apply", spec=spec(mode="classic", shape="person", people=CLASSIC)); self.assertEqual(rc, 0, out)   # a classic floor needs none of it

@unittest.skipUnless(REAL, "teams/jobs/RULES.md and agents/lead.md are not in the repo yet: only the stand-ins were built")
class RealTemplates(Base):
    JOBS_FILES = None   # the repo's own teams/jobs
    def setUp(self):
        super().setUp(); self.real_tool = os.path.exists(f"{ROOT}/bin/team-jobs")
        if self.real_tool: os.remove(f"{self.H}/.local/bin/team-jobs"); self.repo = self.fake_repo(None, tool=True); self.env["AGENT_OFFICE_REPO"] = self.repo
    def test_the_repos_own_files_build_a_floor_with_nothing_left_of_the_example(self):
        s = spec(); rc, out = self.tool("--apply", spec=s); self.assertEqual(rc, 0, out)
        t = self.team(); d = f"{self.H}/.omniloy-lab"; tpl = rj(f"{ROOT}/teams/jobs/team.json") if os.path.exists(f"{ROOT}/teams/jobs/team.json") else {}
        self.assertEqual({k: t[k] for k in CONTRACT}, {**CONTRACT, "shape": "computer"}); self.assertEqual(len(t["personas"]), 1)
        rules, role = rt(f"{d}/RULES.md"), rt(f"{self.H}/.claude/agents/vanta3-lab.md")
        self.assertTrue(rules.strip() and role.startswith("---\nname: vanta3-lab\n")); self.assertIn("Vanta-3", role); self.assertIn("~/.omniloy-lab", role)
        if "__FLOOR_PURPOSE__" not in rt(f"{ROOT}/teams/jobs/agents/lead.md"):   # what the floor is for reaches the lead either way
            self.assertIn("## What this floor is for\n\nRun speech model experiments and report measured results\n", role)
        ex = next((p for p in tpl.get("personas") or [] if p.get("herdrName") == tpl.get("lead")), None)
        for text in (rules, role, json.dumps(t["personas"])):
            self.assertNotRegex(text, r"__[A-Z_]+__")
            if ex:
                for w in (ex["name"], ex["name"].split()[0], ex["slug"], f"`{ex['herdrName']}`", f"'{ex['herdrName']}'", f".omniloy-{tpl['tabPrefix'].rstrip('-')}"): self.assertNotIn(w, text, w)
        if self.real_tool:   # the real board, as bin/team-jobs makes it
            db = sqlite3.connect(f"{d}/jobs.db"); tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}; db.close()
            self.assertLessEqual({"jobs", "notes", "questions", "finished", "problems", "days", "rules", "runs", "meta"}, tables)

class Installer(Base):
    def wizard(self, answers):
        r = subprocess.run([sys.executable, f"{self.repo}/setup/install.py", "--new-floor"], input="\n".join(answers) + "\n", capture_output=True, text=True, env=self.env, timeout=300)
        return r.returncode, r.stdout + r.stderr
    def test_the_terminal_wizard_asks_both_and_builds_the_jobs_floor(self):
        #          purpose,                             name, vibe,      kind, mode (jobs), shape (2: computers), the lead kept, layout, mstack, prefix, colour, props, build, start
        answers = ["Run model benchmarks and experiments", "", "a calm lab", "", "", "2", "", "", "n", "LAB", "2", "n", "yes", "n"]
        rc, out = self.wizard(answers); self.assertEqual(rc, 0, out[-3000:])
        for w in ("How does the floor work?", "1. Jobs:", "(suggested)", "People or computers?", "The lead is called ", "The lead (the floor's one standing agent",
                  "mode:    jobs: one standing lead", "shape:   computer", "the only one with a name", "Ready to build.", "and the lead: a paid agent session"): self.assertIn(w, out)
        t = self.team("model"); self.assertEqual((t["mode"], t["shape"], t["jobs"], len(t["personas"])), ("jobs", "computer", CONTRACT["jobs"], 1))
        self.assertRegex(t["personas"][0]["name"], r"^[A-Z][a-z]+-[2-9]$"); self.assertIn(f"The lead is called {t['personas'][0]['name']}", out)
        self.assertTrue(os.path.exists(f"{self.H}/.omniloy-model/RULES.md")); self.assertTrue(os.path.exists(f"{self.H}/.omniloy-model/jobs.db"))
        sp = rj(glob.glob(f"{self.H}/.omniloy-team/new-floor/spec-model-*.json")[0]); self.assertEqual((sp["mode"], sp["shape"]), ("jobs", "computer"))
    def test_classic_in_the_terminal_wizard_gets_its_team_back(self):
        answers = ["Run model benchmarks and experiments", "", "", "", "2", "",   # mode 2: the classic team; shape as suggested (people)
                   "e1", "Alma Reyes", "", "", "e2", "Nico Varela", "", "", "e3", "Vera Lindqvist", "", "", "e4", "Yuki Tanabe", "", "", "", "", "n", "LAB", "2", "n", "yes", "n"]
        rc, out = self.wizard(answers); self.assertEqual(rc, 0, out[-3000:])
        t = self.team("model"); self.assertEqual([p["herdrName"] for p in t["personas"]], ["alma", "nico", "vera", "yuki"]); self.assertNotIn("mode", t); self.assertEqual(t["shape"], "person")
        self.assertIn("mode:    classic", out); self.assertTrue(os.path.exists(f"{self.H}/.omniloy-model/PROTOCOL.md"))

if __name__ == "__main__": unittest.main()
