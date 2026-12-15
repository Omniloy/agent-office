#!/usr/bin/env python3
"""A terminal question that closes itself ("Claude Code will automatically block this request in 0:47"), in both apps.
The office runs on a free port with a fake HOME and a fake Herdr whose screen counts down for real.

  - it is one question while the time runs: one id, one alert, and the page is told when it closes
  - the answer presses the key once, also with the id the page got some seconds before
  - an id of another command presses nothing, and neither does an answer in its last moments
Nothing live is touched."""
import json, os, shutil, socket, subprocess, tempfile, time, unittest, urllib.error, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HC = r'''#!/usr/bin/env python3
import json, os, sys, time
a = sys.argv[1:]; H = os.environ["HOME"]
with open(H + "/prompt.json") as f: p = json.load(f)   # {"cmd", "ends", "since"} or {}
left = int(p.get("ends", 0) - time.time()); on = left > 0
t = {"name": "dan", "address": "t1", "pid": 1, "created_ms": 1, "state": "live", "agent": "claude", "turn": 3, "status_ms": p.get("since", 1), "status": {"app": "claude-code", "state": "blocked" if on else "idle"}}
if a[:1] == ["ls"]: print(json.dumps({"terminals": [t]}))
elif a[:1] == ["get"]: print(json.dumps(t if a[1] in ("dan", "t1") else {"state": "gone"}))
elif a[:1] == ["keys"]:
    with open(H + "/keys.log", "a") as f: f.write(json.dumps([p.get("cmd"), a[2:]]) + "\n")
    with open(H + "/prompt.json", "w") as f: f.write("{}")
elif a[:1] == ["read"] and on:
    r, d = "\u2500" * 100, "\u254c" * 100
    print("\n".join(["\u23fa Cleaning up.", "", r, " Bash command", " Run shell command", d, " " + p["cmd"], d, " Auto mode needs your confirmation for this command.", "",
        " \u26a0 Claude Code will automatically block this request in %d:%02d, to avoid holding up an unattended session" % divmod(left, 60), "", " Do you want to proceed?", " \u276f 1. Yes", "   2. No", "", " Esc to cancel"]))
else: print("")
'''


class Team(unittest.TestCase):
    app = "team-office"

    @classmethod
    def setUpClass(cls):
        cls.T = tempfile.mkdtemp(prefix="menu-"); H = cls.H = f"{cls.T}/home"; D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(D)
        for n, s in (("hc", HC), ("team-ask", "#!/bin/sh\nexit 0\n")):
            with open(f"{H}/.local/bin/{n}", "w") as f: f.write(s)
            os.chmod(f"{H}/.local/bin/{n}", 0o755)
        cls.prompt({})
        with open(f"{D}/team.json", "w") as f: json.dump({"name": "Dev Team", "lead": "dan", "runtimes": {}, "projects": [], "personas": [{"name": "Dan Dev", "herdrName": "dan", "slug": "dan", "role": "Development", "color": "#2563eb"}]}, f)
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); cls.port = s.getsockname()[1]
        with open(f"{D}/floors.json", "w") as f: json.dump([{"port": cls.port, "name": "Dev", "dir": ".omniloy-team", "color": "#2563eb"}], f)
        app = f"{cls.T}/app"; shutil.copytree(f"{ROOT}/offices/{cls.app}", app, ignore=shutil.ignore_patterns(".token", "*.test.mjs"))
        env = {**os.environ, "HOME": H, "PATH": f"{H}/.local/bin:" + os.environ["PATH"], "TEAM_DIR": D, "PORT": str(cls.port), "OFFICE_TOKEN": "t0k"}
        cls.out = open(f"{cls.T}/log", "w")
        cls.srv = subprocess.Popen(["node", "server.mjs"], cwd=app, env=env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try: urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/health", timeout=1); break
            except Exception: time.sleep(0.1)
        else: raise RuntimeError("the office server did not start")
        time.sleep(7)   # the hub's first look: it only announces what comes after it

    @classmethod
    def tearDownClass(cls): cls.srv.kill(); cls.srv.wait(); cls.out.close(); shutil.rmtree(cls.T, ignore_errors=True)

    @classmethod
    def prompt(cls, p):
        with open(f"{cls.H}/prompt.tmp", "w") as f: json.dump(p, f)
        os.replace(f"{cls.H}/prompt.tmp", f"{cls.H}/prompt.json")

    def call(self, path, body=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=None if body is None else json.dumps(body).encode(), headers={"x-office-token": "t0k", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.load(r)
        except urllib.error.HTTPError as e: return e.code, json.load(e)

    def item(self, old=None):
        for _ in range(80):
            x = next((x for x in self.call("/api/requests")[1]["items"] if x.get("menu")), None)
            if x and x["menuId"] != old: return x
            time.sleep(0.2)
        self.fail("the question is not in For you")

    def answer(self, x): return self.call("/api/requests/answer", {"id": "menu:dan", "text": "1. Yes", "menuId": x["menuId"], "terminalId": x["terminalId"], "question": x.get("question") or x["title"], "options": x["options"]})

    def keys(self):
        p = f"{self.H}/keys.log"
        if not os.path.exists(p): return []
        with open(p) as f: k = [json.loads(l) for l in f]
        os.unlink(p); return k

    def test_one_question_while_the_time_runs(self):
        self.prompt({"cmd": "rm -rf build", "ends": time.time() + 90, "since": 1000}); first = self.item(); ids, shown = set(), set()
        for _ in range(13):
            x = self.item(); ids.add(x["menuId"]); shown.add(json.dumps(x)); time.sleep(1)
        self.assertEqual(ids, {first["menuId"]}); self.assertEqual(len(shown), 1, "the card is not drawn again every second")
        self.assertIn("se cierra solo", json.dumps(first)); self.assertNotIn("will automatically block", json.dumps(first))
        sent = f"{self.H}/.omniloy-team/push/sent"
        self.assertEqual(len([f for f in os.listdir(sent) if f.startswith("menu_dan")]), 1, "one alert")
        code, d = self.answer(first); self.assertEqual(code, 200, d); self.assertEqual(self.keys(), [["rm -rf build", ["1"]]])

    def test_the_answer_never_lands_on_another_prompt(self):
        self.prompt({"cmd": "ls", "ends": time.time() + 90, "since": 2000}); old = self.item()
        self.prompt({"cmd": "rm -rf src", "ends": time.time() + 90, "since": 2000})   # even with the same start time
        code, d = self.answer(old); self.assertEqual(code, 409, d); self.assertEqual(self.keys(), [])
        new = self.item(old["menuId"]); self.prompt({"cmd": "rm -rf src", "ends": time.time() + 2.2, "since": 2000})   # its last moments
        code, d = self.answer(new); self.assertEqual(code, 409, d); self.assertEqual(self.keys(), [])
        self.prompt({})


class Business(Team):
    app = "biz-office"


if __name__ == "__main__":
    unittest.main()
