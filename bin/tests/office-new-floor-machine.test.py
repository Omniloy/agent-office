#!/usr/bin/env python3
"""Creating a room on another machine (docs/machines.md): the "machine" question and `office-new-floor --machine`.
A fake HOME is the building, a folder under it stands for the machine's home, and a fake Herdr runs `hc exec --on`
there (bin/tests/machines.py). Nothing reaches a real machine or the live office.

  - the question: setup/new-floor-questions.json asks it (this computer by default), `--questions` lists Herdr's
    machines for it, the page and the installer's wizard read it from there
  - the plan: says the machine and what it would write there and here; refuses a machine Herdr does not know or has
    lost; never writes, here or there. "machine" in the spec is the same as --machine, and '' is this computer
  - the build: the machine is prepared first, the same builder builds the room there (team.json, RULES.md, the board,
    the lead's role file, its registry with no Dev floor), and this computer gets the registry's entry with `machine`,
    the launcher and the read-only copy; nothing of the room's own is written here. A second build of it is refused
  - a machine that lacks hc: prepared, then refused, nothing built anywhere
  - a port taken over there: the machine picks its own, the registry keeps both, and with --start the room really
    opens: its own server on the machine, this computer's server for it, the tunnel, and the room's state through it
Run: python3 bin/tests/office-new-floor-machine.test.py"""
import json, os, shutil, subprocess, sys, tempfile, unittest
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machines as M
ROOT = M.ROOT
DEV = {"name": "Dev", "lead": "lucia", "runtimes": {"claude": {"cmd": "claude"}}, "localBoard": {"prefix": "DEV"}, "personas": [{"name": "Lucia", "herdrName": "lucia", "slug": "lucia-product", "role": "Product", "runtime": "claude"}]}
def tree(d):
    return sorted(os.path.relpath(os.path.join(p, f), d) for p, _, fs in os.walk(d) for f in fs)


class Build(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.T = tempfile.mkdtemp(prefix="newroom-"); cls.H = f"{cls.T}/here"; cls.G = f"{cls.H}/machines/gpu-box"; cls.B = f"{cls.H}/machines/bare-box"
        cls.P1, cls.P2, cls.DEVP = M.free_port(), M.free_port(), M.free_port(); cls.ports = [cls.P1, cls.P2, cls.DEVP]
        M.fakes(cls.H, [{"name": "gpu-box"}, {"name": "bare-box"}, {"name": "old-box", "state": "unreachable"}]); M.install(cls.H)
        M.put(f"{cls.G}/.local/bin/hc", M.HC, 0o755); os.makedirs(cls.B)          # gpu-box has Herdr's command; bare-box has not
        M.put(f"{cls.H}/.omniloy-team/team.json", DEV); M.put(f"{cls.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": cls.DEVP, "dir": ".omniloy-team"}])
    @classmethod
    def tearDownClass(cls):
        for p in cls.ports: M.stop_port(p)
        for pid in (open(f"{cls.H}/ssh.pids").read().split() if os.path.exists(f"{cls.H}/ssh.pids") else []):   # a tunnel whose server did not end it
            if M.alive(pid): os.kill(int(pid), 9)
        shutil.rmtree(cls.T, ignore_errors=True)
    def spec(self, **kw):
        s = {"name": "Vision Lab", "id": "vis", "purpose": "Train and measure vision models on the big GPU", "vibe": "", "kind": "research", "mode": "jobs", "mstack": False,
             "cards": {"localBoard": {"prefix": "VIS"}}, "color": "#7c3aed", "port": self.P1, "people": [{"name": "Ada Stone", "role": "Lead", "slug": "ada-vis", "runtime": "claude"}]}
        s.update(kw); return s
    def builder(self, spec, *a, **env):
        f = f"{self.T}/spec.json"; M.put(f, spec)
        c, out, err = M.run(self.H, "office-new-floor", f, *a, **env); return c, out + err
    def here(self): return {f["name"]: f for f in M.get(f"{self.H}/.omniloy-team/floors.json")}

    def test_1_the_question(self):
        q = M.get(f"{ROOT}/setup/new-floor-questions.json")["questions"][-1]
        self.assertEqual((q["id"], q["field"], q["type"], q["required"], q["default"]), ("machine", "machine", "machine", False, "")); self.assertEqual(q["here"]["label"], "This computer")
        c, out, err = M.run(self.H, "office-new-floor", "--questions"); self.assertEqual(c, 0, err); d = json.loads(out)
        self.assertEqual(d["questions"][-1]["id"], "machine")
        self.assertEqual(d["machines"], [{"name": "gpu-box", "state": "connected"}, {"name": "bare-box", "state": "connected"}, {"name": "old-box", "state": "unreachable"}])
        M.put(f"{self.H}/machines.json", "not json"); c, out, err = M.run(self.H, "office-new-floor", "--questions"); self.assertEqual(json.loads(out)["machines"], [])   # Herdr closed: only this computer
        M.fakes(self.H, [{"name": "gpu-box"}, {"name": "bare-box"}, {"name": "old-box", "state": "unreachable"}])
        for app in ("team-office", "biz-office"):
            js = open(f"{ROOT}/offices/{app}/public/js/newfloor.js").read()
            for w in ("q.type === 'machine'", "Q.machines", "spec.machine = radio(q.id)"): self.assertIn(w, js, (app, w))
            self.assertNotIn(q["ask"], js)                                           # the page reads the question, it does not copy it
        ins = open(f"{ROOT}/setup/install.py").read()
        for w in ('qid == "machine"', 'out["machine"] = S["machine"]', "B.machine_plan("): self.assertIn(w, ins, w)
        hb = open(f"{ROOT}/teams/admin/HANDBOOK.md").read(); self.assertIn("`machine` (this computer, the default", hb)

    def test_2_the_plan_writes_nothing(self):
        before = (tree(self.G), tree(f"{self.H}/.omniloy-team"), sorted(os.listdir(self.H)))
        c, out = self.builder(self.spec(), "--machine", "gpu-box", "--json"); self.assertEqual(c, 0, out); pl = json.loads(out)
        self.assertTrue(pl["ok"], pl["errors"]); m = pl["machine"]
        self.assertEqual((m["name"], m["reachable"], m["prepared"], m["same"], m["missing"]), ("gpu-box", True, False, False, []), m)
        self.assertIn("  machine: gpu-box (reachable, it gets this computer's tools first (office-machine prepare))", pl["preview"])
        self.assertIn("on gpu-box: ~/.omniloy-vis/team.json", pl["preview"]); self.assertIn("~/.omniloy-vis/ here: a read-only copy for the tools (.machine, team.json, temps.json)", pl["preview"])
        self.assertIn(f"~/.omniloy-team/floors.json: add Vision Lab on {self.P1} (team-office), on gpu-box", pl["preview"])
        self.assertIn("NOTE: gpu-box does not have this computer's tools yet: --apply prepares it first", pl["preview"])
        self.assertIn("team-starter start", [x["cmd"] for x in pl["manual"]])
        self.assertEqual((tree(self.G), tree(f"{self.H}/.omniloy-team"), sorted(os.listdir(self.H))), before)
        self.assertEqual(len(M.execs(self.H)), 1)                                    # one look at the machine, nothing else
        c2, out2 = self.builder(self.spec(machine="gpu-box"), "--json"); self.assertEqual(json.loads(out2)["machine"]["name"], "gpu-box")   # the wizard's way: in the spec
        c3, out3 = self.builder(self.spec(machine=""), "--json"); p3 = json.loads(out3); self.assertTrue(p3["ok"]); self.assertNotIn("machine", p3); self.assertNotIn("gpu-box", out3)
        for bad, why in (("no-such", "machine: no-such cannot be reached: Herdr does not know a machine called no-such"), ("old-box", "machine: old-box cannot be reached: Herdr says it is unreachable")):
            c, out = self.builder(self.spec(), "--machine", bad); self.assertEqual(c, 1, out); self.assertIn("REFUSED: " + why, out)
            c, out = self.builder(self.spec(), "--machine", bad, "--apply"); self.assertEqual(c, 1, out); self.assertIn("REFUSED: " + why, out)
        c, out = self.builder(self.spec(), "--machine", "Bad Name"); self.assertEqual(c, 1); self.assertIn("is not a machine name", out)
        c, out = self.builder(self.spec(), "--machine"); self.assertEqual(c, 2, out)
        c, out = self.builder(self.spec(port=self.DEVP), "--machine", "gpu-box"); self.assertEqual(c, 1, out); self.assertIn(f"REFUSED: port: {self.DEVP} is already a floor in the registry", out)   # taken on this computer
        self.assertEqual((tree(self.G), tree(f"{self.H}/.omniloy-team"), sorted(os.listdir(self.H))), before)

    def test_3_the_build(self):
        c, out = self.builder(self.spec(), "--machine", "gpu-box", "--apply"); self.assertEqual(c, 0, out)
        for w in ("Preparing gpu-box (office-machine prepare):", "gpu-box: prepared with this computer's version", "Building on gpu-box:", "Built on gpu-box. Still to do",
                  f"$ office-restart {self.P1}", "$ team-starter start", "$ omniloy-vis start"): self.assertIn(w, out)
        G, H = self.G, self.H
        # there: the room, as the builder makes any floor
        t = M.get(f"{G}/.omniloy-vis/team.json"); self.assertEqual((t["mode"], t["lead"], [p["herdrName"] for p in t["personas"]]), ("jobs", "ada", ["ada"]))
        for f in (".omniloy-vis/RULES.md", ".omniloy-vis/jobs.db", ".omniloy-vis/memory/ada-vis.md", ".claude/agents/ada-vis.md", ".local/bin/omniloy-vis"): self.assertTrue(os.path.exists(f"{G}/{f}"), f)
        self.assertNotIn("__OWNER__", open(f"{G}/.omniloy-vis/RULES.md").read()); self.assertIn("Boss", open(f"{G}/.claude/agents/ada-vis.md").read())   # the owner's name went with the tools
        theirs = M.get(f"{G}/.omniloy-team/floors.json"); self.assertEqual([(f["name"], f["port"]) for f in theirs], [("Vision Lab", self.P1)]); self.assertNotIn("machine", theirs[0])   # no Dev floor there, and there it is a plain floor
        # here: a floor of the building that says where it runs, and a copy for the tools; nothing of the room's own
        f = self.here()["Vision Lab"]; self.assertEqual((f["port"], f["dir"], f["machine"], f["id"], f["app"]), (self.P1, ".omniloy-vis", "gpu-box", "vis", "team-office"), f); self.assertNotIn("machinePort", f)
        self.assertEqual(sorted(os.listdir(f"{H}/.omniloy-vis")), [".machine", "team.json", "temps.json"]); self.assertEqual(open(f"{H}/.omniloy-vis/.machine").read(), "gpu-box\n")
        self.assertEqual(M.get(f"{H}/.omniloy-vis/team.json"), t)
        self.assertFalse(os.path.exists(f"{H}/.claude/agents/ada-vis.md")); self.assertTrue(os.access(f"{H}/.local/bin/omniloy-vis", os.X_OK))
        c, o, e = M.run(H, "office-floors", "ls"); self.assertRegex(o, rf"Vision Lab \({self.P1}\): .*, on gpu-box")
        r = subprocess.run([sys.executable, "-c", "import sys, json; sys.path.insert(0, sys.argv[1]); import teamlib as L; print(L.address('ada'))", f"{H}/.local/bin"], capture_output=True, text=True, env=M.env_of(H))
        self.assertEqual(r.stdout.strip(), "gpu-box/ada")
        M.stubs(G, "omniloy-team"); r = subprocess.run([f"{H}/.local/bin/omniloy-vis", "start", "--dry"], capture_output=True, text=True, env=M.env_of(H)); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)     # this computer's launcher reaches the room's people
        self.assertEqual(open(f"{G}/calls.log").read().strip(), "omniloy-team start --dry")
        # the same room again: refused here, nothing more written there
        was = tree(f"{G}/.omniloy-vis"); c, out = self.builder(self.spec(), "--machine", "gpu-box", "--apply"); self.assertEqual(c, 1, out); self.assertIn("REFUSED", out)
        self.assertEqual(tree(f"{G}/.omniloy-vis"), was)
        # a room that exists over there but not here: the machine's own refusal comes back
        c, out = self.builder(self.spec(name="Other Lab", id="oth", port=M.free_port(), cards={"localBoard": {"prefix": "OTH"}}, people=[{"name": "Bea Stone", "role": "Lead", "slug": "bea-oth", "runtime": "claude"}]), "--machine", "gpu-box")
        self.assertEqual(c, 0, out); self.assertIn("  machine: gpu-box (reachable, it has this computer's tools)", out)   # asked there too, and free there
        shutil.rmtree(f"{H}/.omniloy-vis"); M.put(f"{H}/.omniloy-team/floors.json", [x for x in M.get(f"{H}/.omniloy-team/floors.json") if x["name"] != "Vision Lab"]); os.remove(f"{H}/.local/bin/omniloy-vis")
        c, out = self.builder(self.spec(), "--machine", "gpu-box"); self.assertEqual(c, 1, out); self.assertIn("REFUSED: on gpu-box:", out)

    def test_4_a_machine_that_lacks_hc(self):
        c, out = self.builder(self.spec(name="Bare Lab", id="bare", port=M.free_port(), people=[{"name": "Cy Stone", "role": "Lead", "slug": "cy-bare", "runtime": "claude"}]), "--machine", "bare-box", "--apply")
        self.assertEqual(c, 1, out); self.assertIn("REFUSED: machine: bare-box is missing hc", out)
        self.assertFalse(os.path.exists(f"{self.B}/.omniloy-bare")); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-bare")); self.assertNotIn("Bare Lab", self.here())
        self.assertEqual(os.listdir(self.B), [])                                     # refused at the plan: not even prepared

    def test_5_a_port_taken_there_and_start(self):
        # P2 is free here but a floor of the machine already has it: the room gets its own port over there
        r = subprocess.run([sys.executable, f"{self.G}/.local/bin/office-floors", "add", json.dumps({"name": "Theirs", "port": self.P2, "dir": ".omniloy-theirs"})], capture_output=True, text=True, env=M.env_of(self.G))
        self.assertEqual(r.returncode, 0, r.stderr)
        M.stubs(self.G, "team-starter", "omniloy-team")                               # the people and the starter are only noted (paid sessions in real life)
        if os.path.exists(f"{self.G}/calls.log"): os.remove(f"{self.G}/calls.log")
        sp = self.spec(name="Depth Lab", id="depth", port=self.P2, cards={"localBoard": {"prefix": "DEP"}}, people=[{"name": "Dana Stone", "role": "Lead", "slug": "dana-depth", "runtime": "claude"}])
        c, out = self.builder(sp, "--machine", "gpu-box"); self.assertEqual(c, 0, out); self.assertRegex(out, rf"NOTE: port {self.P2} is taken on gpu-box: the room's own server listens on \d+ there")
        c, out = self.builder(sp, "--machine", "gpu-box", "--apply", "--start", OFFICE_REMOTE_RETRY_MS="300", OFFICE_REMOTE_POLL_MS="400"); self.assertEqual(c, 0, out)
        f = self.here()["Depth Lab"]; rp = f["machinePort"]; self.ports.append(rp)
        self.assertEqual((f["port"], f["machine"]), (self.P2, "gpu-box")); self.assertNotEqual(rp, self.P2)
        self.assertEqual({x["name"]: x["port"] for x in M.get(f"{self.G}/.omniloy-team/floors.json")}["Depth Lab"], rp)
        self.assertNotIn("Preparing gpu-box", out)                                   # it already had this computer's tools
        self.assertIn(f"run: office-restart {self.P2}", out); self.assertIn(f"Depth Lab ({self.P2}) runs on gpu-box: restarting its server there (office-restart {rp})", out)
        self.assertEqual([l.strip() for l in open(f"{self.G}/calls.log").read().splitlines()], ["omniloy-team start", "team-starter start --here"])   # there, by this computer's own commands
        # the room is open: its own server on the machine, this computer's server for it, the tunnel between them
        self.assertTrue(M.call(rp, "/health")[1]["ok"])
        M.wait("the room is reached through the tunnel", lambda: M.call(self.P2, "/health")[1].get("reachable") is True, 40)
        page = M.call(self.P2, "/")[1]; token = __import__("re").search(r"__TOKEN__ = '([0-9a-f]+)'", page).group(1)
        s = M.wait("the room's state", lambda: (lambda c, s: c == 200 and [a["herdrName"] for a in s.get("agents", [])] == ["dana"] and s)(*M.call(self.P2, "/api/state", token=token)), 30)
        self.assertEqual((s["team"]["mode"], s["team"]["lead"]), ("jobs", "dana"))
        c, o, e = M.run(self.H, "office-restart", "status"); self.assertIn(f"Depth Lab ({self.P2}): up, on gpu-box", o)
        c, o, e = M.run(self.H, "office-machine", "status"); self.assertRegex(o, r"gpu-box: reachable, prepared, the same version as this computer \([0-9a-f]+\); rooms: .*Depth Lab")


if __name__ == "__main__": unittest.main(verbosity=1)
