#!/usr/bin/env python3
"""A room that runs on another machine, end to end (docs/machines.md, offices/*/remote.mjs).

Two office servers on this computer, each with its own fake HOME: "there" is the room's own server (its folder, its
team, a request waiting for the owner), "here" is the building's server for the room's port, started as office-restart
starts any floor, on a registry entry that has "machine". A fake ssh plays the tunnel (a local forward to the other
server's port) and a fake hc says which machines Herdr knows. Nothing reaches a real machine.

  - the page is this building's (its token, its floor list with the room's machine), never the other server's token
  - state and the event stream are the room's; a write (the floor's shape) lands in the room's own team.json
  - the building's routes are answered here: For you and the floor list (with what waits in the room, under its own
    ids and this computer's port), the new-room wizard
  - the tools' mirror: team.json, temps.json and the .machine mark in ~/.omniloy-<id>/, push/local-<port>.json,
    and teamlib's people() and address() from them; teamlib refuses to write into the mirror
  - the room's token is read again after its server restarts with a new one
  - a dropped tunnel is said with its reason (health, 502 on the room's routes, the event stream, the floor list) while
    the building's routes keep answering, and it is opened again
  - a machine Herdr does not know or has lost is said so; the tunnel ends with the server; a business room the same
Run: python3 bin/tests/office-remote.test.py"""
import http.client
import json, os, shutil, signal, subprocess, sys, tempfile, time, unittest, urllib.request
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import machines as M
ROOT, call, wait = M.ROOT, M.call, M.wait
TOK_HERE, TOK_THERE, TOK_NEW = "a1" * 18, "b2" * 18, "c3" * 18
TEAM = {"name": "Lab", "mode": "jobs", "shape": "person", "lead": "ada", "runtimes": {}, "projects": [], "tabPrefix": "lab-",
        "personas": [{"name": "Ada Lead", "herdrName": "ada", "slug": "ada-lab", "role": "Lead", "runtime": "claude", "color": "#7c3aed"}]}
TEMPS = [{"herdrName": "j4-lab", "slug": "job-4", "name": "Tidy the docs", "role": "worker", "temp": True, "worker": True, "job": 4, "kind": "work", "runtime": "claude", "state": "working"}]


class Remote(unittest.TestCase):
    APP = "team-office"

    @classmethod
    def setUpClass(cls):
        cls.T = tempfile.mkdtemp(prefix="remote-"); cls.here, cls.there = f"{cls.T}/here", f"{cls.T}/there"
        cls.LP, cls.RP, cls.DEV = M.free_port(), M.free_port(), M.free_port()
        cls.procs = {}; cls.logs = []
        # there: the room, on its own machine
        M.put(f"{cls.there}/.local/bin/hc", '#!/bin/sh\n[ "$1" = ls ] && echo \'{"terminals": []}\'\nexit 0\n', 0o755)
        M.put(f"{cls.there}/.local/bin/office-new-floor", '#!/bin/sh\necho \'{"where": "there"}\'\n', 0o755)
        M.put(f"{cls.there}/.omniloy-lab/team.json", TEAM); M.put(f"{cls.there}/.omniloy-lab/temps.json", TEMPS)
        M.put(f"{cls.there}/.omniloy-team/floors.json", [{"name": "Lab", "port": cls.RP, "dir": ".omniloy-lab", "app": cls.APP}])
        M.put(f"{cls.there}/.omniloy-team/requests.json", {"items": [{"id": 7, "status": "open", "kind": "request", "from": "ada", "title": "Which database do we use?", "created": "2026-03-02T10:00:00"}]})
        # here: the building. Dev is a floor of this computer (not started), Lab is the room on gpu-box
        M.fakes(cls.here, [{"name": "gpu-box"}])
        M.put(f"{cls.here}/.local/bin/office-new-floor", '#!/bin/sh\necho \'{"where": "here"}\'\n', 0o755)
        M.put(f"{cls.here}/.omniloy-team/team.json", {"name": "Dev", "lead": "lucia", "personas": [{"name": "Lucia", "herdrName": "lucia", "slug": "lucia-product"}]})
        M.put(f"{cls.here}/.omniloy-team/floors.json", [{"name": "Dev", "port": cls.DEV, "dir": ".omniloy-team"},
                                                        {"name": "Lab", "port": cls.LP, "dir": ".omniloy-lab", "app": cls.APP, "machine": "gpu-box", "machinePort": cls.RP}])
        cls.app = f"{cls.T}/app"; shutil.copytree(f"{ROOT}/offices/{cls.APP}", cls.app, ignore=shutil.ignore_patterns(".token*", "*.test.mjs", "node_modules"))
        try:
            cls.start("there", TOK_THERE); cls.start("here", TOK_HERE)
            wait("the room is reachable through the tunnel", lambda: call(cls.LP, "/health")[1].get("reachable") is True, 30)
        except BaseException: cls.tearDownClass(); raise   # unittest does not tear down a class whose set-up failed: nothing is left running

    @classmethod
    def start(cls, side, token):
        home, port = (cls.here, cls.LP) if side == "here" else (cls.there, cls.RP)
        log = open(f"{cls.T}/{side}.log", "a"); cls.logs.append(log)
        env = M.env_of(home, TEAM_DIR=f"{home}/.omniloy-lab", PORT=str(port), OFFICE_TOKEN=token, OFFICE_REMOTE_RETRY_MS="200", OFFICE_REMOTE_POLL_MS="300")
        p = cls.procs[side] = subprocess.Popen(["node", "--no-warnings", "server.mjs"], cwd=cls.app, env=env, stdout=log, stderr=subprocess.STDOUT)
        try: wait(f"the {side} server answers", lambda: call(port, "/health")[0] == 200, 30)
        except AssertionError: raise AssertionError(f"the {side} server did not start: " + open(f"{cls.T}/{side}.log").read()[-1500:])
    @classmethod
    def stop(cls, side, sig=signal.SIGTERM):
        p = cls.procs.pop(side, None)
        if p: p.send_signal(sig); p.wait(timeout=20)
    @classmethod
    def tearDownClass(cls):
        for side in list(cls.procs): cls.stop(side, signal.SIGKILL)
        for pid in (open(f"{cls.here}/ssh.pids").read().split() if os.path.exists(f"{cls.here}/ssh.pids") else []):   # every tunnel the fake ssh played
            if M.alive(pid): os.kill(int(pid), signal.SIGKILL)
        for l in cls.logs: l.close()
        shutil.rmtree(cls.T, ignore_errors=True)

    def log(self, side="here"): return open(f"{self.T}/{side}.log").read()
    def reachable(self): return wait("the room is reachable", lambda: call(self.LP, "/health")[1].get("reachable") is True, 30)
    def stream(self, seconds=6):
        """What the event stream sends first."""
        r = urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{self.LP}/api/stream?token={TOK_HERE}"), timeout=seconds)
        try:
            buf = b""
            while b"\n\n" not in buf: buf += r.read1(65536)
            return buf.decode("utf-8", "replace")
        finally: r.close()

    def test_01_the_page_is_this_buildings(self):
        c, page = call(self.LP, "/"); self.assertEqual(c, 200)
        self.assertIn(f"__TOKEN__ = '{TOK_HERE}'", page); self.assertNotIn(TOK_THERE, page)
        self.assertIn('"machine":"gpu-box"', page)                       # the floor list says where the room runs
        self.assertIn(f'"{self.DEV}"', page)                             # and it is this building's list
        self.assertEqual(call(self.LP, "/js/floors.js")[0], 200)         # the page's own files are served here
        c, d = call(self.LP, "/health"); self.assertEqual((d["ok"], d["machine"], d["reachable"]), (True, "gpu-box", True), d)
        self.assertNotIn(TOK_THERE, self.log()); self.assertNotIn(TOK_THERE, json.dumps(d))   # the room's token is nowhere but in memory

    def test_02_state_events_and_a_write_are_the_rooms(self):
        for token in (None, "nope", TOK_THERE):                          # only this page's token opens the door, not even the room's own
            self.assertEqual(call(self.LP, "/api/state", token=token)[0], 401, token)
        c, s = call(self.LP, "/api/state", token=TOK_HERE); self.assertEqual(c, 200, s)
        self.assertEqual(sorted(a["herdrName"] for a in s["agents"]), ["ada", "j4-lab"], s.get("teamError"))
        first = self.stream(); self.assertIn("event: state", first); self.assertIn('"herdrName":"ada"', first)
        c, d = call(self.LP, "/api/shape", {"shape": "computer"}, token=TOK_HERE); self.assertEqual((c, d.get("ok")), (200, True), d)
        self.assertEqual(M.get(f"{self.there}/.omniloy-lab/team.json")["shape"], "computer")     # written where the room lives
        wait("the copy here follows", lambda: M.get(f"{self.here}/.omniloy-lab/team.json", {}).get("shape") == "computer")
        c, d = call(self.LP, "/api/shape", {"shape": "robot"}, token=TOK_HERE); self.assertEqual(c, 400, d)   # the room's own refusal comes back as it is
        self.assertEqual(call(self.LP, "/api/nothing-like-this", token=TOK_HERE)[0], 404)

    def test_03_the_buildings_routes_are_answered_here(self):
        def lab():
            c, d = call(self.LP, "/api/attention", token=TOK_HERE); assert c == 200, d
            return d if any(x["id"] == "r7@gpu-box" for x in d["items"]) else None
        d = wait("what waits in the room is in this building's For you", lab)
        self.assertEqual(d["here"], self.LP); self.assertEqual([o["port"] for o in d["offices"]], [self.DEV, self.LP])   # this building's floors, not the other machine's
        o = d["offices"][1]; self.assertEqual((o["machine"], o["unreachable"]), ("gpu-box", ""), o)
        x = next(x for x in d["items"] if x["id"] == "r7@gpu-box")
        self.assertEqual((x["port"], x["machine"], x["from"], x["office"]), (self.LP, "gpu-box", "ada", "Lab"), x)
        self.assertNotIn("menu", x)
        c, q = call(self.LP, "/api/floors/questions", token=TOK_HERE); self.assertEqual((c, q), (200, {"where": "here"}))   # the wizard runs this computer's builder
        self.assertEqual(call(self.LP, "/api/floors/questions")[0], 401)
        c, k = call(self.LP, "/api/push/key", token=TOK_HERE); self.assertEqual(c, 200); self.assertTrue(k["key"])
        self.assertTrue(os.path.exists(f"{self.here}/.omniloy-team/push/vapid.json")); self.assertFalse(os.path.exists(f"{self.there}/.omniloy-team/push/vapid.json"))
        c, r = call(self.LP, "/api/requests", token=TOK_HERE); self.assertEqual(c, 200, r)       # the room's own list of requests: its server's
        self.assertEqual([i["id"] for i in r["items"]], [7])

    def test_04_the_mirror_for_the_tools(self):
        d = f"{self.here}/.omniloy-lab"
        wait("the mirror is written", lambda: os.path.exists(f"{d}/temps.json"))
        self.assertEqual(open(f"{d}/.machine").read().strip(), "gpu-box")
        self.assertEqual(M.get(f"{d}/team.json")["personas"], M.get(f"{self.there}/.omniloy-lab/team.json")["personas"])
        self.assertEqual(M.get(f"{d}/temps.json"), TEMPS)
        self.assertEqual(sorted(os.listdir(d)), [".machine", "team.json", "temps.json"])           # nothing else is made here
        p = wait("push/local-<port>.json", lambda: (lambda p: p.get("items") and p.get("people") and p)(M.get(f"{self.here}/.omniloy-team/push/local-{self.LP}.json") or {}))   # the room's server counts its people at its first look
        self.assertEqual((p["machine"], p["people"], [x["id"] for x in p["items"]]), ("gpu-box", 2, ["r7@gpu-box"]), p); self.assertNotIn("unreachable", p)
        code = ("import sys, json; sys.path.insert(0, sys.argv[1]); import teamlib as L; P = L.people()\n"
                "print(json.dumps({'ada': P['ada']['machine'], 'worker': L.address('j4-lab'), 'lead': L.address('ada'), 'local': L.address('lucia'), 'nobody': L.address('zed'),\n"
                "                  'acting': [t['name'] for _, t, _ in L.teams(machines=False)], 'all': [t['name'] for _, t, _ in L.teams()], 'of': L.machine_of(sys.argv[2])}))\n"
                "L.save(sys.argv[2] + '/team.json', {'personas': []})\n")
        r = subprocess.run([sys.executable, "-c", code, M.BIN, d], env=M.env_of(self.here), capture_output=True, text=True)
        self.assertEqual(json.loads(r.stdout), {"ada": "gpu-box", "worker": "gpu-box/j4-lab", "lead": "gpu-box/ada", "local": "lucia", "nobody": "zed",
                                                "acting": ["Dev"], "all": ["Dev", "Lab"], "of": "gpu-box"}, r.stderr)
        self.assertNotEqual(r.returncode, 0); self.assertIn("read-only copy of a room that runs on gpu-box", r.stderr)   # no tool writes into the mirror
        self.assertTrue(M.get(f"{d}/team.json")["personas"])

    def test_05_the_rooms_server_restarts_with_a_new_token(self):
        r = urllib.request.urlopen(f"http://127.0.0.1:{self.LP}/api/stream?token={TOK_HERE}", timeout=30)   # a page open on the room
        self.assertIn(b"event: state", r.read1(65536))
        self.stop("there")
        t0 = time.time()
        try: r.read()                                                    # it ends (cleanly or cut): the page then asks again and is told why
        except (http.client.HTTPException, ConnectionError): pass
        r.close(); self.assertLess(time.time() - t0, 20, "a stream that was open when the room's server went away was left open on nothing")
        wait("the room's own server is said to be down", lambda: "office server does not answer" in str(call(self.LP, "/health")[1].get("why")))
        c, d = call(self.LP, "/api/state", token=TOK_HERE); self.assertEqual((c, d.get("unreachable")), (502, True), d); self.assertIn("office-restart", d["error"])
        self.start("there", TOK_NEW); self.reachable()
        c, s = call(self.LP, "/api/state", token=TOK_HERE); self.assertEqual(c, 200, s); self.assertTrue(s["agents"])
        self.assertNotIn(TOK_NEW, self.log())

    def test_06_a_dropped_tunnel_is_said_and_opened_again(self):
        self.reachable()
        tunnels = len(M.lines(f"{self.here}/ssh.log")); pid = int(open(f"{self.here}/ssh.pid").read())
        M.put(f"{self.here}/ssh.fail", "ssh: connect to host gpu-box port 22: Connection refused\n")
        os.kill(pid, signal.SIGKILL)
        h = wait("the drop is noticed", lambda: call(self.LP, "/health")[1].get("reachable") is False and "Connection refused" in call(self.LP, "/health")[1].get("why", "") and call(self.LP, "/health")[1])
        self.assertEqual((h["ok"], h["machine"]), (True, "gpu-box"), h)                             # this computer's server is up: it is the room that is away
        c, d = call(self.LP, "/api/state", token=TOK_HERE); self.assertEqual((c, d["unreachable"], d["machine"]), (502, True, "gpu-box"), d)
        self.assertIn("Lab runs on gpu-box and cannot be reached", d["error"]); self.assertIn("Connection refused", d["error"])
        c, d = call(self.LP, "/api/shape", {"shape": "person"}, token=TOK_HERE); self.assertEqual(c, 502, d)   # a write is refused, not lost in silence
        first = self.stream(); self.assertIn("event: unreachable", first); self.assertIn("Connection refused", first)
        self.assertEqual(call(self.LP, "/")[0], 200)                                                 # the page still opens
        c, a = wait("the floor list says why, and what waited there is no longer listed",
                    lambda: (lambda c, a: a["offices"][1].get("unreachable") and not any("@gpu-box" in x["id"] for x in a["items"]) and (c, a))(*call(self.LP, "/api/attention", token=TOK_HERE)))
        self.assertIn("Connection refused", a["offices"][1]["unreachable"]); self.assertEqual(a["offices"][1]["people"], 2)   # the head count, from the copy
        self.assertIn("Connection refused", M.get(f"{self.here}/.omniloy-team/push/local-{self.LP}.json")["unreachable"])
        self.assertEqual(call(self.LP, "/api/floors/questions", token=TOK_HERE), (200, {"where": "here"}))   # the building goes on
        wait("it keeps trying", lambda: len(M.lines(f"{self.here}/ssh.log")) >= tunnels + 2)
        # a stream opened while it is away ends by itself when the room is back, so the page connects again to the real one
        r = urllib.request.urlopen(f"http://127.0.0.1:{self.LP}/api/stream?token={TOK_HERE}", timeout=30)
        os.remove(f"{self.here}/ssh.fail"); self.reachable()
        t0 = time.time(); rest = r.read(); r.close(); self.assertLess(time.time() - t0, 20); self.assertIn(b"event: unreachable", rest)
        self.assertEqual(call(self.LP, "/api/state", token=TOK_HERE)[0], 200)
        self.assertIn("event: state", self.stream())
        self.assertNotEqual(int(open(f"{self.here}/ssh.pid").read()), pid)
        a = M.lines(f"{self.here}/ssh.log")[-1]                                                      # the tunnel as the contract says
        self.assertEqual(a[-1], "gpu-box"); self.assertIn("-N", a); self.assertIn("BatchMode=yes", a); self.assertIn("ExitOnForwardFailure=yes", a)
        self.assertRegex(a[a.index("-L") + 1], rf"^127\.0\.0\.1:\d+:127\.0\.0\.1:{self.RP}$")

    def test_07_a_machine_herdr_has_lost(self):
        self.reachable(); pid = int(open(f"{self.here}/ssh.pid").read())
        for state, want in (("unreachable", "Herdr says gpu-box is unreachable"), ("needs_login", "Herdr says gpu-box is needs login"), (None, "Herdr does not know a machine called gpu-box")):
            M.fakes(self.here, [{"name": "gpu-box", "state": state}] if state else [{"name": "other-box"}])
            if M.alive(pid): os.kill(pid, signal.SIGKILL)
            wait(want, lambda: want in call(self.LP, "/health")[1].get("why", ""))
        M.fakes(self.here, [{"name": "gpu-box"}]); self.reachable()

    def test_08_the_tunnel_ends_with_the_server(self):
        self.reachable(); pid = int(open(f"{self.here}/ssh.pid").read()); self.assertTrue(M.alive(pid))
        self.stop("here")                                                                            # SIGTERM, as office-restart ends a floor's server
        wait("the tunnel is gone", lambda: not M.alive(pid))
        # a server that was killed outright leaves its tunnel: the next one of that port ends it before opening its own
        self.start("here", TOK_HERE); self.reachable(); pid = int(open(f"{self.here}/ssh.pid").read())
        self.stop("here", signal.SIGKILL); self.assertTrue(M.alive(pid))
        self.start("here", TOK_HERE); self.reachable()
        wait("the stale tunnel was ended", lambda: not M.alive(pid))
        self.assertEqual(call(self.LP, "/api/state", token=TOK_HERE)[0], 200)


class BusinessRoom(Remote):
    """A business-kind room (biz-office) on another machine: the same hook in its server."""
    APP = "biz-office"
    def test_02_state_events_and_a_write_are_the_rooms(self):
        c, s = call(self.LP, "/api/state", token=TOK_HERE); self.assertEqual(c, 200, s)
        self.assertIn("ada", [a["herdrName"] for a in s["agents"]])
        self.assertIn("event: state", self.stream())
        self.assertEqual(call(self.LP, "/api/state", token=TOK_THERE)[0], 401)
    def test_03_the_buildings_routes_are_answered_here(self):
        c, d = call(self.LP, "/api/attention", token=TOK_HERE); self.assertEqual((c, d["here"]), (200, self.LP), d)
        self.assertEqual(d["offices"][1]["machine"], "gpu-box")
        self.assertEqual(call(self.LP, "/api/floors/questions", token=TOK_HERE), (200, {"where": "here"}))
    def test_05_the_rooms_server_restarts_with_a_new_token(self): pass
    def test_07_a_machine_herdr_has_lost(self): pass
    def test_08_the_tunnel_ends_with_the_server(self): pass


class SameFile(unittest.TestCase):
    def test_remote_mjs_is_one_file_in_both_apps(self):
        self.assertEqual(open(f"{ROOT}/offices/team-office/remote.mjs").read(), open(f"{ROOT}/offices/biz-office/remote.mjs").read())


if __name__ == "__main__": unittest.main(verbosity=1)
