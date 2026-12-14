#!/usr/bin/env python3
"""A room on another machine, the tools' side (docs/machines.md). Everything runs in fake HOMEs with a fake Herdr and a
fake ssh (bin/tests/machines.py): the "other machine" is a folder that stands for its home, and `hc exec --on` runs
there. Nothing reaches a real machine or the live office.

  Registry    `machine` in the floor registry: kept, shown, checked (name and port over there); a floor without it is
              as before. teamlib carries it to floors(), teams() and people(), address() gives <machine>/<name>, a
              message goes to that address, and a registry made on a room's machine has no Dev floor of its own.
  Machine     office-machine: status before and after, prepare (what arrives and what does not, the owner's settings,
              what is missing, only changed files the second time, old files deleted, a machine with its own install
              keeps its settings), a machine Herdr does not know or has lost, ls.
  Acting      office-restart, office-floor off/on, office-up, team-start, the launcher and team-starter start run the
              same command there with `hc exec --on <machine>`, and say so when it fails there.
  Installer   what the old link to "other buildings" left behind is removed by an update, and said.
Run: python3 bin/tests/office-machine.test.py"""
import json, os, shutil, stat, subprocess, sys, tempfile, unittest
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machines as M
ROOT = M.ROOT
TEAM = {"name": "Lab", "mode": "jobs", "lead": "ada", "runtimes": {"claude": {"cmd": "claude"}}, "tabPrefix": "lab-",
        "personas": [{"name": "Ada Lead", "herdrName": "ada", "slug": "ada-lab", "role": "Lead", "runtime": "claude"}]}
DEV = {"name": "Dev", "lead": "lucia", "runtimes": {"claude": {"cmd": "claude"}}, "personas": [{"name": "Lucia", "herdrName": "lucia", "slug": "lucia-product", "role": "Product", "runtime": "claude"}]}


class Base(unittest.TestCase):
    installed = True
    @classmethod
    def setUpClass(cls):
        cls.T = tempfile.mkdtemp(prefix="machine-"); cls.H = f"{cls.T}/here"; cls.G = f"{cls.H}/machines/gpu-box"
        cls.LP, cls.RP, cls.DEVP = M.free_port(), M.free_port(), M.free_port()
        M.fakes(cls.H, [{"name": "gpu-box"}, {"name": "old-box", "state": "unreachable"}])
        if cls.installed: M.install(cls.H)
        os.makedirs(cls.G)
        M.put(f"{cls.H}/.omniloy-team/team.json", DEV)
        cls.build()
    @classmethod
    def build(cls): pass
    @classmethod
    def tearDownClass(cls):
        for p in (cls.LP, cls.RP, cls.DEVP): M.stop_port(p)
        for pid in (open(f"{cls.H}/ssh.pids").read().split() if os.path.exists(f"{cls.H}/ssh.pids") else []):   # a tunnel whose server did not end it
            if M.alive(pid): os.kill(int(pid), 9)
        shutil.rmtree(cls.T, ignore_errors=True)
    @classmethod
    def room(cls):
        """Lab, a room of this building that runs on gpu-box: the registry's entry and the copy the tools read."""
        M.put(f"{cls.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": cls.DEVP, "dir": ".omniloy-team"},
                                                     {"name": "Lab", "port": cls.LP, "dir": ".omniloy-lab", "machine": "gpu-box", "machinePort": cls.RP}])
        M.put(f"{cls.H}/.omniloy-lab/.machine", "gpu-box\n"); M.put(f"{cls.H}/.omniloy-lab/team.json", TEAM)
        M.put(f"{cls.H}/.omniloy-lab/temps.json", [{"herdrName": "j4-lab", "name": "Tidy the docs", "role": "worker", "temp": True, "worker": True, "job": 4, "runtime": "claude", "state": "working"}])
    def tool(self, name, *a, **k): return M.run(self.H, name, *a, **k)
    def there(self): return [" ".join(argv) for _, argv in M.execs(self.H, "gpu-box")]
    def calls(self):
        try: return [l.strip() for l in open(f"{self.G}/calls.log").read().splitlines()]
        except OSError: return []
    def forget(self):
        for f in (f"{self.H}/hc.log", f"{self.G}/calls.log", f"{self.G}/rc", f"{self.G}/say"):
            if os.path.exists(f): os.remove(f)


class Registry(Base):
    installed = False
    def floors(self, *a): r = subprocess.run([sys.executable, f"{ROOT}/bin/office-floors", *a], capture_output=True, text=True, env=M.env_of(self.H)); return r.returncode, r.stdout + r.stderr
    def lib(self, code, home=None):
        r = subprocess.run([sys.executable, "-c", "import sys, json, os; sys.path.insert(0, sys.argv[1]); import teamlib as L\n" + code, f"{ROOT}/bin"], capture_output=True, text=True, env=M.env_of(home or self.H))
        self.assertEqual(r.returncode, 0, r.stderr); return json.loads(r.stdout)
    def test_1_the_field(self):
        M.put(f"{self.H}/.omniloy-team/floors.json", [{"name": "Dev", "port": self.DEVP, "dir": ".omniloy-team"}])
        for bad, why in (("GPU Box", "machine"), ("-box", "machine"), ("a/b", "machine"), ("x" * 64, "machine"), ("", None)):
            c, out = self.floors("add", json.dumps({"name": "Bad", "port": self.RP, "dir": ".omniloy-bad", "machine": bad}))
            if why: self.assertEqual(c, 1, (bad, out)); self.assertIn("machine", out)
            else: self.assertEqual(c, 0, out); self.assertEqual(self.floors("remove", str(self.RP))[0], 0)   # '' is this computer
        c, out = self.floors("add", json.dumps({"name": "Bad", "port": self.RP, "dir": ".omniloy-bad", "machine": "gpu-box", "machinePort": 80}))
        self.assertEqual(c, 1, out); self.assertIn("machinePort", out)
        self.assertEqual(len(M.get(f"{self.H}/.omniloy-team/floors.json")), 1)                      # nothing refused was written
        c, out = self.floors("add", json.dumps({"name": "Lab", "port": self.LP, "dir": ".omniloy-lab", "machine": "gpu-box"})); self.assertEqual(c, 0, out)
        c, out = self.floors("add", json.dumps({"name": "Far", "port": self.RP, "dir": ".omniloy-far", "machine": "gpu-box", "machinePort": 4317})); self.assertEqual(c, 0, out)
        self.assertEqual(self.floors("check")[0], 0)
        c, out = self.floors("ls"); self.assertRegex(out, rf"Lab \({self.LP}\): .*, on gpu-box"); self.assertNotRegex(out, r"Dev \(\d+\): .*, on ")
        lab, far, dev = (json.loads(self.floors("get", k, "--json")[1]) for k in ("lab", "far", "team"))
        self.assertEqual((lab["machine"], lab["machinePort"], far["machinePort"], dev["machine"]), ("gpu-box", self.LP, 4317, "")); self.assertNotIn("machinePort", dev)
        saved = {f["name"]: f for f in M.get(f"{self.H}/.omniloy-team/floors.json")}
        self.assertEqual(saved["Lab"]["machine"], "gpu-box"); self.assertNotIn("machine", saved["Dev"])   # a floor of this computer is stored as before
    def test_2_teamlib_carries_it(self):
        self.room(); M.put(f"{self.H}/terms.json", {})
        d = self.lib("P = L.people(admin=True)\n"
                     "ok, why = L.send_now('ada', 'hello'); ok2, _ = L.send_now('lucia', 'hi')\n"
                     "print(json.dumps({'floors': {f['name']: f['machine'] for f in L.floors()}, 'teams': [(t['name'], f['machine']) for _, t, f in L.teams()], 'here': [t['name'] for _, t, _ in L.teams(machines=False)],\n"
                     "  'people': {n: p['machine'] for n, p in P.items() if n in ('ada', 'lucia', 'j4-lab')}, 'address': [L.address(n) for n in ('ada', 'j4-lab', 'lucia', 'nobody')],\n"
                     "  'of': [L.machine_of(sys.argv[1] + '/../../x'), L.machine_of(os.path.expanduser('~/.omniloy-lab')), L.machine_of(os.path.expanduser('~/.omniloy-team'))], 'sent': [ok, ok2], 'pids': L.terminal_pids(['ada', 'lucia']),\n"
                     "  'argv': L.machine_argv('gpu-box', ['team-start', 'ada', '--note', 'a b; c'], 30, True)}))")
        self.assertEqual(d["floors"], {"Dev": "", "Lab": "gpu-box"}); self.assertEqual(d["teams"], [["Dev", ""], ["Lab", "gpu-box"]]); self.assertEqual(d["here"], ["Dev"])
        self.assertEqual(d["people"], {"ada": "gpu-box", "j4-lab": "gpu-box", "lucia": ""})
        self.assertEqual(d["address"], ["gpu-box/ada", "gpu-box/j4-lab", "lucia", "nobody"]); self.assertEqual(d["of"], ["", "gpu-box", ""])
        self.assertEqual([x["to"] for x in M.lines(f"{self.H}/sent.log")], ["gpu-box/ada", "lucia"])     # a bare name is not found from here: Herdr needs the machine
        a = d["argv"]; self.assertEqual(a[1:7], ["exec", "--on", "gpu-box", "--timeout", "30", "-i"]); self.assertEqual(a[7:10], ["--", "/bin/sh", "-c"])
        self.assertEqual(a[11:], ["team-start", "ada", "--note", "a b; c"])                              # the arguments as they are: no shell reads them
        asked = [x for x in M.lines(f"{self.H}/hc.log") if x[:1] == ["get"]]; self.assertFalse(any("ada" in " ".join(x) for x in asked), asked)   # a terminal over there has no process here
        r = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import teamlib as L; L.machine_argv('Bad Name', ['x'])", f"{ROOT}/bin"], capture_output=True, text=True, env=M.env_of(self.H))
        self.assertIn("ValueError", r.stderr)
    def test_3_a_rooms_machine_gets_no_dev_floor(self):
        r = subprocess.run([sys.executable, f"{ROOT}/bin/office-floors", "add", json.dumps({"name": "Lab", "port": self.RP, "dir": ".omniloy-lab"})], capture_output=True, text=True, env=M.env_of(self.G))
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual([f["name"] for f in M.get(f"{self.G}/.omniloy-team/floors.json")], ["Lab"])


class Machine(Base):
    def test_1_status_before(self):
        c, out, _ = self.tool("office-machine", "status", "gpu-box"); self.assertEqual(c, 3, out); self.assertIn("gpu-box: reachable, not prepared (office-machine prepare gpu-box)", out)
        c, out, _ = self.tool("office-machine", "status", "old-box"); self.assertEqual(c, 1, out); self.assertIn("old-box: cannot be reached: Herdr says it is unreachable", out)
        c, out, _ = self.tool("office-machine", "status", "no-such"); self.assertEqual(c, 1, out); self.assertIn("Herdr does not know a machine called no-such", out)
        c, out, _ = self.tool("office-machine", "status"); self.assertEqual(c, 0, out); self.assertIn("No room of this building runs on another machine", out)
        for bad in ("old-box", "no-such", "Bad Name"):
            c, out, _ = self.tool("office-machine", "prepare", bad); self.assertEqual(c, 1, out); self.assertIn("Nothing was sent", out)
        self.assertEqual({m for m, _ in M.execs(self.H)}, {"gpu-box"})                                 # a machine Herdr has lost is not even asked
        self.assertEqual(os.listdir(self.G), [])
    def test_2_prepare(self):
        M.put(f"{self.H}/.omniloy-office/team-office/old-part.mjs", "// a file a later version no longer has\n")
        M.put(f"{self.H}/.omniloy-office/team-office/.token-4317", "secret"); M.put(f"{self.H}/.omniloy-office/team-office/node_modules/three/x.js", "//")
        c, out, err = self.tool("office-machine", "prepare", "gpu-box"); self.assertEqual(c, 3, out + err)   # sent, but hc is missing there
        self.assertRegex(out, r"gpu-box: prepared with this computer's version \([0-9a-f]{16}\): \d+ file\(s\) sent\.")
        self.assertIn("missing there: hc", out); self.assertIn("Nothing was installed", out); self.assertNotIn("missing there: node", out); self.assertNotIn("missing there: python3", out)
        G = self.G
        for f in (".local/bin/team-ask", ".local/bin/office-restart", ".local/bin/omniloy-team", ".local/bin/teamlib.py", ".omniloy-office/team-office/server.mjs", ".omniloy-office/team-office/remote.mjs",
                  ".omniloy-office/team-office/public/js/main.js", ".omniloy-office/team-office/old-part.mjs", ".omniloy-office/repo/setup/new-floor-questions.json", ".omniloy-office/repo/setup/install.py",
                  ".omniloy-office/repo/teams/jobs/RULES.md", ".omniloy-office/repo/bin/teamlib.py", ".omniloy-office/repo/docs/mstack.md", ".omniloy-office/machine.json"):
            self.assertTrue(os.path.isfile(f"{G}/{f}"), f)
        self.assertTrue(os.listdir(f"{G}/.omniloy-office/repo/mstack/skills")); self.assertTrue(os.path.isdir(f"{G}/.omniloy-team/logs"))
        self.assertTrue(os.stat(f"{G}/.local/bin/team-ask").st_mode & stat.S_IXUSR)
        self.assertEqual(open(f"{G}/.local/bin/team-ask").read(), open(f"{self.H}/.local/bin/team-ask").read())   # the same tools
        for f in (".local/bin/omniloy-lab", ".local/bin/tests", ".local/bin/hc", ".omniloy-office/team-office/node_modules", ".omniloy-office/team-office/.token-4317", ".omniloy-office/repo/bin/tests", ".omniloy-office/repo/.git"):
            self.assertFalse(os.path.lexists(f"{G}/{f}"), f)                                              # another floor's launcher, tests, tokens and npm packages stay here
        cfg = M.get(f"{G}/.omniloy-office/install.json")
        self.assertEqual((cfg["owner"], cfg["language"], cfg["repo"], cfg["preparedBy"]), ({"name": "Boss", "id": "boss"}, "English", f"{G}/.omniloy-office/repo", "office-machine")); self.assertNotIn("floors", cfg)
        self.assertEqual(open(f"{G}/.local/bin/.agent-office-repo").read().strip(), f"{G}/.omniloy-office/repo")
        self.assertFalse(os.path.exists(f"{self.H}/ssh.log"))                                          # all through Herdr: no ssh of its own
        c, out, _ = self.tool("office-machine", "status", "gpu-box"); self.assertEqual(c, 3, out); self.assertIn("the same version as this computer", out); self.assertIn("missing there: hc", out)
    def test_3_ready_and_only_what_changed(self):
        M.put(f"{self.G}/bin/hc", "#!/bin/sh\nexit 0\n", 0o755); M.put(f"{self.G}/.local/bin/node", '#!/bin/sh\necho v18.19.0\n', 0o755)
        c, out, _ = self.tool("office-machine", "status", "gpu-box"); self.assertEqual(c, 3, out); self.assertIn("missing there: node 22.5 or later (it has v18.19.0)", out); self.assertIn("missing there: hc", out)
        os.remove(f"{self.G}/.local/bin/node"); os.symlink(f"{self.G}/bin/hc", f"{self.G}/.local/bin/hc")
        c, out, _ = self.tool("office-machine", "status", "gpu-box", "--json"); s = json.loads(out)[0]
        self.assertEqual((c, s["ok"], s["reachable"], s["prepared"], s["same"], s["missing"]), (0, True, True, True, True, []), s)
        before = M.get(f"{self.G}/.omniloy-office/machine.json")
        with open(f"{self.H}/.local/bin/team-ask", "a") as f: f.write("# a newer version\n")
        os.remove(f"{self.H}/.omniloy-office/team-office/old-part.mjs")
        M.put(f"{self.G}/.local/bin/my-own-tool", "the machine's own\n"); M.put(f"{self.G}/.omniloy-office/install.json", {"owner": {"name": "Theirs"}})
        c, out, _ = self.tool("office-machine", "status", "gpu-box"); self.assertEqual(c, 3, out); self.assertIn("prepared with another version than this computer's", out)
        self.forget()
        c, out, err = self.tool("office-machine", "prepare", "gpu-box"); self.assertEqual(c, 0, out + err)
        self.assertRegex(out, r"1 file\(s\) sent, \d+ already there, 1 old one\(s\) deleted\."); self.assertNotIn("missing there", out)
        self.assertIn("# a newer version", open(f"{self.G}/.local/bin/team-ask").read()); self.assertFalse(os.path.exists(f"{self.G}/.omniloy-office/team-office/old-part.mjs"))
        self.assertEqual(open(f"{self.G}/.local/bin/my-own-tool").read(), "the machine's own\n")        # what it did not send, it does not delete
        self.assertEqual(M.get(f"{self.G}/.omniloy-office/install.json"), {"owner": {"name": "Theirs"}})  # a machine's own settings are kept
        after = M.get(f"{self.G}/.omniloy-office/machine.json"); self.assertNotEqual(after["version"], before["version"]); self.assertNotIn(".omniloy-office/team-office/old-part.mjs", after["files"])
        self.assertEqual(self.tool("office-machine", "status", "gpu-box")[0], 0)
        self.assertLessEqual(len(M.execs(self.H)), 8)                                                   # a few calls, not one per file
    def test_4_ls_and_rooms(self):
        self.room()
        c, out, _ = self.tool("office-machine", "ls"); self.assertEqual(c, 0, out)
        self.assertRegex(out, r"gpu-box: reachable, prepared, the same version as this computer \([0-9a-f]{16}\); rooms: Lab"); self.assertIn("old-box: cannot be reached: Herdr says it is unreachable", out)
        c, out, _ = self.tool("office-machine", "status"); self.assertEqual(c, 0, out); self.assertIn("gpu-box: reachable", out); self.assertNotIn("old-box", out)   # only the machines that hold a room
        c, out, _ = self.tool("office-machine", "ls", "--json"); self.assertEqual([(m["machine"], m["reachable"]) for m in json.loads(out)], [("gpu-box", True), ("old-box", False)])
        M.fakes(self.H, []); c, out, _ = self.tool("office-machine", "ls"); self.assertIn("Herdr knows no other machine", out)
        M.fakes(self.H, [{"name": "gpu-box"}, {"name": "old-box", "state": "unreachable"}])
        self.assertEqual(self.tool("office-machine", "nonsense")[0], 2); self.assertEqual(self.tool("office-machine", "prepare")[0], 2)


class Acting(Base):
    @classmethod
    def build(cls):
        cls.room(); M.stubs(cls.G, "office-restart", "office-floor", "office-up", "team-start", "team-starter", "omniloy-team")
        M.put(f"{cls.H}/terms.json", {"ada": {"state": "live", "address": "gpu-box/t1", "agent": "claude"}, "other": {"state": "live", "address": "gpu-box/t2"}})
    def env(self): return {"OFFICE_REMOTE_RETRY_MS": "300", "OFFICE_REMOTE_POLL_MS": "400"}
    def health(self, port): return M.call(port, "/health")[1]
    def test_1_office_restart(self):
        c, out, err = self.tool("office-restart", str(self.LP), **self.env()); self.assertEqual(c, 0, out + err)
        self.assertIn(f"Lab ({self.LP}) runs on gpu-box: restarting its server there (office-restart {self.RP})", out); self.assertRegex(out, rf"Lab \({self.LP}\): back after")
        self.assertEqual(self.calls(), [f"office-restart {self.RP}"]); self.assertEqual(self.there(), [f"office-restart {self.RP}"])
        h = self.health(self.LP); self.assertEqual((h["ok"], h["machine"]), (True, "gpu-box"), h)       # this computer's server for the room
        c, out, _ = self.tool("office-restart", "status"); self.assertRegex(out, rf"Lab \({self.LP}\): (DOWN on gpu-box \(.+\)|up, on gpu-box)"); self.assertRegex(out, rf"Dev \({self.DEVP}\): DOWN\n")
        self.forget(); pid = M.listener(self.LP)
        c, out, _ = self.tool("office-restart", str(self.LP), "--here", **self.env()); self.assertEqual(c, 0, out)
        self.assertEqual(self.calls(), []); self.assertNotEqual(M.listener(self.LP), pid)                # only here
        M.put(f"{self.G}/rc", "1")                                                                     # it fails there: said, and the exit code says so
        c, out, _ = self.tool("office-restart", str(self.LP), "--new-token", **self.env()); self.assertEqual(c, 1, out)
        self.assertIn("its server on gpu-box was NOT restarted (exit 1)", out); self.assertEqual(self.calls(), [f"office-restart {self.RP} --new-token"])
        self.forget(); c, out, _ = self.tool("office-restart", str(self.DEVP)); self.assertEqual(c, 0, out); self.assertEqual(self.there(), [])   # a floor of this computer: nothing asked of the machine
    def test_2_office_floor_off_and_on(self):
        self.assertTrue(self.health(self.DEVP)["ok"]); self.forget()
        c, out, _ = self.tool("office-floor", "status", "--json"); lab = next(x for x in json.loads(out) if x["name"] == "Lab")
        self.assertEqual((lab["server"], lab["people"]), (True, 1), lab)                               # ada, a terminal of that machine; "other" is not this room's
        M.put(f"{self.G}/rc", "1")
        c, out, err = self.tool("office-floor", "off", str(self.LP)); self.assertNotEqual(c, 0); self.assertIn("could not be turned off on gpu-box (exit 1); nothing was changed here", out + err)
        self.assertTrue(self.health(self.LP)["ok"]); self.assertFalse(os.path.exists(f"{self.H}/.omniloy-team/floors-off.json") and M.get(f"{self.H}/.omniloy-team/floors-off.json"))
        self.forget()
        c, out, err = self.tool("office-floor", "off", str(self.LP)); self.assertEqual(c, 0, out + err); self.assertIn(f"Lab ({self.LP}): off here and on gpu-box.", out)
        self.assertEqual(self.calls(), [f"office-floor off {self.RP} --from-building"])
        off = M.get(f"{self.H}/.omniloy-team/floors-off.json"); self.assertEqual(off[str(self.LP)]["machine"], "gpu-box")
        self.assertIs(self.health(self.LP)["ok"], False)                                               # the stand-in of an off floor
        self.forget()
        c, out, err = self.tool("office-floor", "on", str(self.LP), **self.env()); self.assertEqual(c, 0, out + err); self.assertIn(f"Lab ({self.LP}): on.", out)
        self.assertEqual(self.calls(), [f"office-floor on {self.RP}"]); self.assertEqual(M.get(f"{self.H}/.omniloy-team/floors-off.json"), {})
        h = self.health(self.LP); self.assertEqual((h["ok"], h["machine"]), (True, "gpu-box"), h)
    def test_3_people_and_starter(self):
        self.forget()
        c, out, err = self.tool("team-start", "ada", "--note", "back after a reboot"); self.assertEqual(c, 0, out + err)
        c, out, err = self.tool("team-start", "ada", "--info"); self.assertEqual(c, 0, out + err)
        M.put(f"{self.G}/rc", "4"); M.put(f"{self.G}/say", "ada is already running\n")
        c, out, err = self.tool("team-start", "ada"); self.assertEqual(c, 4); self.assertIn("ada is already running", out)   # its answer and exit code, as they came
        os.remove(f"{self.G}/rc"); os.remove(f"{self.G}/say")
        c, out, err = M.run(self.H, "omniloy-team", "stop", "ada", OMNILOY_TEAM_DIR=f"{self.H}/.omniloy-lab"); self.assertEqual(c, 0, out + err)
        c, out, err = M.run(self.H, "omniloy-team", "start", "--dry", OMNILOY_TEAM_DIR=f"{self.H}/.omniloy-lab"); self.assertEqual(c, 0, out + err)
        self.assertEqual(self.calls(), ["team-start ada --note back after a reboot", "team-start ada --info", "team-start ada", "omniloy-team stop ada", "omniloy-team start --dry"])
        self.assertEqual(self.there()[-1], f'/bin/sh -c OMNILOY_TEAM_DIR="$HOME/$0" exec omniloy-team "$@" .omniloy-lab start --dry')   # the room's folder under that machine's home
        self.assertFalse([x for x in M.lines(f"{self.H}/hc.log") if x[:1] == ["run"]])                  # nobody was started on this computer
        self.forget()
        c, out, err = self.tool("team-start", "lucia", "--dry"); self.assertEqual(self.calls(), [], out + err)   # someone of this computer: not sent anywhere
        M.put(f"{self.G}/say", "starter: started in the Herdr terminal \"starter\"\n")
        c, out, err = self.tool("team-starter", "start"); self.assertEqual(c, 0, out + err)
        self.assertIn("starter: no floor is in jobs mode: nothing to run", out); self.assertIn('starter on gpu-box: started in the Herdr terminal "starter"', out)   # here no jobs floor of its own; the room's starter is there
        self.assertEqual(self.calls(), ["team-starter start --here"]); self.forget()
        c, out, err = self.tool("team-starter", "start", "--here"); self.assertEqual(self.calls(), [])
        c, out, err = self.tool("team-starter", "once", "--floor", f"{self.H}/.omniloy-lab"); self.assertEqual(c, 1); self.assertIn("is the copy of a room that runs on gpu-box", err)
        c, out, err = self.tool("team-starter", "once", "--dry"); self.assertEqual(c, 0, out + err); self.assertIn("no floor is in jobs mode", out)   # the copy here is never run as a board
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-lab/jobs.db"))
    def test_4_office_up(self):
        self.forget(); M.put(f"{self.H}/terms.json", {})
        c, out, err = self.tool("office-up", "--dry"); self.assertEqual(c, 0, out + err); self.assertIn("would: gpu-box: running office-up there", out); self.assertEqual(self.calls(), [])
        self.assertNotIn("ada", out)                                                                   # the room's people are not this computer's to resume
        M.put(f"{self.G}/say", "resumed 1 person\n")
        c, out, err = self.tool("office-up"); self.assertEqual(c, 0, out + err); self.assertIn("gpu-box: running office-up there", out); self.assertIn("resumed 1 person", out)
        self.assertEqual([x for x in self.calls() if x.startswith("office-up")], ["office-up"])
        M.fakes(self.H, [{"name": "gpu-box", "state": "unreachable"}]); self.forget()
        c, out, err = self.tool("office-up", "--dry"); self.assertIn("gpu-box: Herdr is not connected to it", out); self.assertEqual(self.calls(), [])
        M.fakes(self.H, [{"name": "gpu-box"}, {"name": "old-box", "state": "unreachable"}])
        for word in ("peer", "building"): self.assertNotIn(word, open(f"{ROOT}/bin/office-up").read().lower().replace("building view", ""))


class Installer(unittest.TestCase):
    def test_the_old_link_is_removed(self):
        T = tempfile.mkdtemp(prefix="retired-"); self.addCleanup(shutil.rmtree, T, True); H = f"{T}/home"
        fake = f"{T}/fakebin"   # launchctl and systemctl are played: the real ones are never asked about a real service
        for n in ("launchctl", "systemctl"): M.put(f"{fake}/{n}", f'#!/bin/sh\necho "{n} $*" >> "{T}/services.log"\nexit 0\n', 0o755)
        gone = [".local/bin/team-peer", ".omniloy-office/team-office/peer-link.mjs", ".omniloy-office/team-office/peers.mjs", ".omniloy-office/team-office/public/js/peers.js", ".omniloy-office/biz-office/peers.mjs",
                ".omniloy-team/peers.json", ".omniloy-team/peers-seen.json", ".omniloy-team/peer-slots.json", ".omniloy-team/peer-outbox.json", ".omniloy-team/building.json", ".omniloy-team/push/peer-abc.json"]
        kept = [".omniloy-team/team.json", ".omniloy-team/push/local-4317.json", ".omniloy-office/team-office/server.mjs", ".local/bin/team-ask"]
        svc = ".config/systemd/user/omniloy-peer-link.service" if sys.platform.startswith("linux") else "Library/LaunchAgents/com.omniloy.peer-link.plist"
        for f in gone + kept + [svc]: M.put(f"{H}/{f}", '{"key": "0123456789abcdef"}')
        code = ("import importlib.util, json, sys, io, contextlib\n"
                "s = importlib.util.spec_from_file_location('install', sys.argv[1]); ins = importlib.util.module_from_spec(s); s.loader.exec_module(ins)\n"
                "cfg = {'owner': {'name': 'Boss', 'id': 'boss'}, 'language': 'English', 'runtimes': ['claude']}\n"
                "dry = ins.Run(cfg, True); dry.retired(); import os; assert os.path.exists(ins.HOME + '/.omniloy-team/peers.json'), 'a dry run deletes nothing'\n"
                "r = ins.Run(cfg, False); r.retired(); r.retired()\n")
        r = subprocess.run([sys.executable, "-c", code, f"{ROOT}/setup/install.py"], capture_output=True, text=True, env={**M.env_of(H), "PATH": f"{fake}:/usr/bin:/bin"})
        self.assertEqual(r.returncode, 0, r.stderr)
        for f in gone + [svc]: self.assertFalse(os.path.lexists(f"{H}/{f}"), f)
        for f in kept: self.assertTrue(os.path.exists(f"{H}/{f}"), f)
        self.assertEqual(r.stdout.count('the old link to "other buildings" is gone from this version'), 2, r.stdout)   # the dry look and the real run say it; a second run has nothing left to say
        self.assertIn(f"{len(gone) + 1} leftover file(s) removed", r.stdout); self.assertIn("~/.omniloy-team/peers.json", r.stdout)
        log = open(f"{T}/services.log").read(); self.assertEqual(log.count("\n"), 1, log); self.assertIn("peer-link", log)   # stopped once, by its name
        backups = [os.path.join(d, f) for d, _, fs in os.walk(f"{H}/.omniloy-office/backups") for f in fs]
        self.assertEqual([os.path.basename(b) for b in backups], [os.path.basename(svc)])               # the service file is kept in the backups; the data, which held keys, is not
        src = open(f"{ROOT}/setup/install.py").read()
        for word in ("peer-link.mjs\"]", "team-peer\",", "guest listener", "as another building"): self.assertNotIn(word, src, word)


class Portable(unittest.TestCase):
    def test_no_tool_names_lsof_by_its_macos_path_alone(self):
        """A room's machine may be Linux, where lsof is /usr/bin/lsof: a tool that runs there finds it on PATH."""
        bad = []
        for f in sorted(os.listdir(f"{ROOT}/bin")):
            p = f"{ROOT}/bin/{f}"
            if not os.path.isfile(p): continue
            for i, line in enumerate(open(p, encoding="utf-8", errors="replace"), 1):
                if "/usr/sbin/lsof" in line and "os.path.exists" not in line and "shutil.which" not in line: bad.append(f"{f}:{i}")
        self.assertEqual(bad, [])

if __name__ == "__main__": unittest.main(verbosity=1)
