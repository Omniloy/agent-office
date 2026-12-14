#!/usr/bin/env python3
"""What deploying the floor registry and the new-floor wizard to a real install found, each kept fixed, with a fake HOME
and free ports (never the office's 4317-4322 or 4340):
  repo        office-new-floor finds the repo without ~/.omniloy-office/install.json: --repo, $AGENT_OFFICE_REPO, the
              path setup/install.py writes next to the tools (.agent-office-repo); otherwise a clear error naming both
  --start     the other floors it restarts leave out the ones turned off (floors-off.json): their stand-in holds the port
  look        hub.mjs floorList passes the look through (dark), the same file in both apps, readFileSafe defined once
  stand-in    floor-off.mjs reads the floor registry on every visit (a floor added later is a redirect target without a
              restart), falling back to the OFFICE_FLOORS list it was started with
  colour      --suggest and --suggest-llm propose a colour no floor uses; a spec with a used colour is a warning, not a refusal
Run: python3 bin/tests/wizard-live-fixes.test.py"""
import json, os, shutil, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error, warnings
warnings.simplefilter("ignore", ResourceWarning)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL = f"{ROOT}/bin/office-new-floor"
OFFICE_PORTS = set(range(4317, 4323)) | {4340}

def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if p not in OFFICE_PORTS and p <= 64535: return p   # the builder takes 1024 to 64535; the system hands out up to 65535
def wj(f, v):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w", encoding="utf-8") as fh: json.dump(v, fh)
def spec(**kw):
    s = {"name": "Research Lab", "id": "lab", "purpose": "Run experiments", "vibe": "", "kind": "engineering", "mstack": True,
         "cards": {"localBoard": {"prefix": "LAB"}}, "color": "#7c3aed", "port": free_port(),
         "people": [{"name": "Alma Reyes", "role": "Research lead", "slug": "alma-lab-lead", "runtime": "claude"}]}
    s.update(kw); return s

class Base(unittest.TestCase):
    installed = True
    def setUp(self):
        self.H = H = tempfile.mkdtemp(prefix="wizard-fixes-"); self.addCleanup(shutil.rmtree, H, True)
        for d in (".omniloy-team", ".omniloy-biz"): wj(f"{H}/{d}/team.json", {"personas": []})
        if self.installed:
            wj(f"{H}/.omniloy-office/install.json", {"owner": {"name": "Owner", "id": "owner"}, "language": "English", "runtimes": ["claude"], "repo": ROOT})
        self.procs = []; self.addCleanup(lambda: [(p.kill(), p.wait()) for p in self.procs])
    def env(self, **kw):
        e = {k: v for k, v in os.environ.items() if k != "AGENT_OFFICE_REPO"}; e.update(HOME=self.H, OFFICE_CLAUDE=""); e.update(kw); return e
    def tool(self, *args, exe=TOOL, **env):
        r = subprocess.run([sys.executable, exe, *args], capture_output=True, text=True, env=self.env(**env))
        return r.returncode, r.stdout, r.stderr
    def plan(self, s):
        f = f"{self.H}/spec.json"; wj(f, s)
        rc, out, err = self.tool(f, "--json"); return json.loads(out)

class Repo(Base):
    installed = False
    def installed_copy(self):   # the tool as setup/install.py leaves it: in ~/.local/bin, away from the repo
        b = f"{self.H}/.local/bin"; os.makedirs(b, exist_ok=True)
        for t in ("office-new-floor", "office-floors"): shutil.copy2(f"{ROOT}/bin/{t}", f"{b}/{t}")
        return f"{b}/office-new-floor"
    def test_no_repo_is_a_clear_error(self):
        rc, out, err = self.tool("--questions", exe=self.installed_copy())
        self.assertEqual(rc, 1); self.assertIn("agent-office repo was not found", err); self.assertIn("--repo", err); self.assertIn("AGENT_OFFICE_REPO", err)
        f = f"{self.H}/spec.json"; wj(f, spec())
        rc, out, err = self.tool(f, "--apply", exe=self.installed_copy())
        self.assertEqual(rc, 1); self.assertIn("REFUSED", err); self.assertIn("AGENT_OFFICE_REPO", err); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-lab"))
    def test_env_repo_and_flag(self):
        exe = self.installed_copy()
        rc, out, err = self.tool("--questions", exe=exe, AGENT_OFFICE_REPO=ROOT); self.assertEqual(rc, 0, err); self.assertEqual(json.loads(out)["questions"][0]["id"], "purpose")
        rc, out, err = self.tool("--questions", "--repo", ROOT, exe=exe); self.assertEqual(rc, 0, err)
        rc, out, err = self.tool("--questions", "--repo", self.H, exe=exe); self.assertEqual(rc, 1); self.assertIn(f"--repo: {self.H}", err)
        f = f"{self.H}/spec.json"; wj(f, spec())
        rc, out, err = self.tool(f, "--json", exe=exe, AGENT_OFFICE_REPO=ROOT)
        self.assertNotIn("agent-office repo was not found", " ".join(json.loads(out)["errors"]))
    def test_the_installed_builder_suggests_as_many_agents_that_stay_as_asked(self):
        exe = self.installed_copy(); ask = ("--suggest", "Answer client email and prepare proposals with partners", "--repo", ROOT)
        rc, out, err = self.tool(*ask, exe=exe); self.assertEqual(rc, 0, err); one = json.loads(out)
        self.assertEqual((one["mode"], one["standing"], len(one["people"])), ("jobs", 1, 1))
        rc, out, err = self.tool(*ask, "--standing", "3", exe=exe); self.assertEqual(rc, 0, err); s = json.loads(out)
        self.assertEqual((s["standing"], [p["role"] for p in s["people"]], s["people"][0]["name"]), (3, ["Coordinator", "Clients", "Partners and proposals"], one["people"][0]["name"]))
        self.assertEqual(len({p["herdrName"] for p in s["people"]}), 3)
        rc, out, err = self.tool(*ask, "--standing", "7", exe=exe); self.assertEqual((rc, out), (2, "")); self.assertIn("--standing is a whole number from 1 to 6", err)
        f = f"{self.H}/spec.json"; wj(f, {**{k: v for k, v in s.items() if not k.startswith("_")}, "people": [], "port": free_port()})   # "standing" alone in a spec: the builder names the three
        rc, out, err = self.tool(f, "--json", "--repo", ROOT, exe=exe); p = json.loads(out); self.assertEqual([x["role"] for x in p["people"]], ["Coordinator", "Clients", "Partners and proposals"], p["errors"])
    def test_installer_records_the_repo_next_to_the_tools(self):
        r = subprocess.run([sys.executable, "-c", "import importlib.util,sys; s=importlib.util.spec_from_file_location('i', sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); "
                            "m.Run({'owner': {'name': 'Owner', 'id': 'owner'}, 'runtimes': ['claude']}, False).tools()", f"{ROOT}/setup/install.py"],
                           capture_output=True, text=True, env=self.env())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(open(f"{self.H}/.local/bin/.agent-office-repo").read().strip(), ROOT)
        rc, out, err = self.tool("--questions", exe=f"{self.H}/.local/bin/office-new-floor"); self.assertEqual(rc, 0, err)

class Start(Base):
    def test_off_floors_are_not_restarted(self):
        a, b, c = free_port(), free_port(), free_port()
        wj(f"{self.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": a, "dir": ".omniloy-team"}, {"name": "Business", "port": b, "dir": ".omniloy-biz"},
                                                   {"name": "Other", "port": c, "dir": ".omniloy-other"}])
        wj(f"{self.H}/.omniloy-team/floors-off.json", {str(b): {"at": "2026-12-01T10:00:00", "dir": ".omniloy-biz", "parked": []}})
        p = self.plan(spec()); self.assertTrue(p["ok"], p["errors"])
        cmd = next(m["cmd"] for m in p["manual"] if m["what"].startswith("restart the other floors"))
        self.assertIn(f"office-restart {a}", cmd); self.assertIn(f"office-restart {c}", cmd); self.assertNotIn(f"office-restart {b}", cmd)

class Look(Base):
    def test_floor_list_carries_dark(self):
        wj(f"{self.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": 4317, "dir": ".omniloy-team"},
                                                   {"name": "Night", "port": free_port(), "dir": ".omniloy-biz", "color": "#22d3ee",
                                                    "look": {"floor": "#18214a", "wall": "#0f1533", "line": "#22d3ee", "dark": True}}])
        for app in ("team-office", "biz-office"):
            r = subprocess.run(["node", "--input-type=module", "-e", 'const m = await import("./hub.mjs"); console.log(JSON.stringify(m.floorList()))'],
                               cwd=f"{ROOT}/offices/{app}", capture_output=True, text=True, env=self.env())
            self.assertEqual(r.returncode, 0, r.stderr); l = {f["name"]: f for f in json.loads(r.stdout)}
            self.assertIs(l["Night"]["dark"], True, app); self.assertEqual(l["Night"]["floor"], 0x18214a, app); self.assertNotIn("dark", l["Dev"], app)
    def test_hub_same_in_both_apps_and_one_read_file_safe(self):
        t, b = (open(f"{ROOT}/offices/{a}/hub.mjs", encoding="utf-8").read() for a in ("team-office", "biz-office"))
        self.assertEqual(t, b); self.assertEqual(t.count("const readFileSafe ="), 1)

class StandIn(Base):
    def start(self, port, env_list=None):
        e = self.env(PORT=str(port)); e.pop("OFFICE_FLOORS", None)
        if env_list is not None: e["OFFICE_FLOORS"] = json.dumps(env_list)
        p = subprocess.Popen(["node", f"{ROOT}/offices/team-office/floor-off.mjs"], env=e, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); self.procs.append(p)
        self.wait(port); return p
    def real(self, port):
        js = 'require("http").createServer((q, s) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify({ ok: true })); }).listen(Number(process.argv[1]), "127.0.0.1")'
        self.procs.append(subprocess.Popen(["node", "-e", js, str(port)])); self.wait(port)
    def wait(self, port):
        for _ in range(100):
            try: socket.create_connection(("127.0.0.1", port), 0.2).close(); return
            except OSError: time.sleep(0.05)
        self.fail(f"nothing listens on {port}")
    def visit(self, port):
        class No(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a): return None
        try: r = urllib.request.build_opener(No).open(f"http://127.0.0.1:{port}/x", timeout=5); return r.status, r.headers.get("location"), r.read().decode()
        except urllib.error.HTTPError as e: return e.code, e.headers.get("location"), e.read().decode()
    def test_reads_the_registry_on_every_visit(self):
        off, new = free_port(), free_port()
        wj(f"{self.H}/.omniloy-team/floors.json", [{"name": "Gone", "port": off, "dir": ".omniloy-team"}])
        self.start(off, [[off, "Gone"]]); self.real(new)
        code, loc, body = self.visit(off); self.assertEqual(code, 503); self.assertIn("Gone is turned off", body)
        # a floor created after the stand-in started: in its redirects without a restart
        wj(f"{self.H}/.omniloy-team/floors.json", [{"name": "Gone", "port": off, "dir": ".omniloy-team"}, {"name": "New", "port": new, "dir": ".omniloy-new"}])
        code, loc, body = self.visit(off); self.assertEqual(code, 302); self.assertEqual(loc, f"http://127.0.0.1:{new}/#floors-off={off}")
    def test_falls_back_to_the_list_it_was_given(self):
        off, up = free_port(), free_port()
        self.start(off, [[off, "Gone"], [up, "Up"]]); self.real(up)   # no registry: OFFICE_FLOORS
        code, loc, body = self.visit(off); self.assertEqual(code, 302); self.assertEqual(loc, f"http://127.0.0.1:{up}/#floors-off={off}")
        with open(f"{self.H}/.omniloy-team/floors.json", "w") as fh: fh.write("not json")   # unusable registry: the same
        self.assertEqual(self.visit(off)[0], 302)

class Colour(Base):
    def setUp(self):
        super().setUp()
        wj(f"{self.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": free_port(), "dir": ".omniloy-team", "color": "#2563eb"},
                                                   {"name": "Red", "port": free_port(), "dir": ".omniloy-biz", "color": "#e11d48"}])
    def test_suggestions_pick_an_unused_colour(self):
        for flag in ("--suggest", "--suggest-llm"):   # OFFICE_CLAUDE="": the LLM suggestion falls back to the rules'
            rc, out, err = self.tool(flag, "Fix bugs in our web app"); self.assertEqual(rc, 0, err); s = json.loads(out)
            self.assertNotIn(s["color"], ("#2563eb", "#e11d48"), flag); self.assertRegex(s["color"], r"^#[0-9a-f]{6}$")
        rc, out, err = self.tool("--suggest", "Run model benchmarks"); self.assertEqual(json.loads(out)["color"], "#7c3aed")   # the kind's own when free
    def test_used_colour_warns_not_refuses(self):
        p = self.plan(spec(color="#2563EB")); self.assertTrue(p["ok"], p["errors"])
        self.assertTrue(any("#2563eb is already Dev's colour" in w for w in p["warnings"]), p["warnings"])
        p = self.plan(spec(color="#123456")); self.assertFalse(any("already" in w and "colour" in w for w in p["warnings"]), p["warnings"])
        s = spec(); s.pop("color"); p = self.plan(s); self.assertNotIn(p["floor"]["color"], ("#2563eb", "#e11d48"))

if __name__ == "__main__": unittest.main()
