#!/usr/bin/env python3
"""A person's chat in the team office: whose each message is, and the parts of the chat the page asks for later.
The office server runs on a free port with a fake HOME, a fake Herdr and a made-up Claude Code session log.

  - the owner's own messages (typed in the office, spoken, an answer to a request) are `you` with `mine`, without the tag
  - a teammate's message (hc send) is `peer` with their name; a card hand-over or a request sent by a tool is the
    teammate's too, and says what it came through
  - what a program sent is `auto` with the program's name: the office's own tools, and what the floor lists in
    senders.json; anything else that came with no name on it is `other`
  - every message says where it is in the log (`at`); the first answer says where it starts (`start`) and where the
    owner's messages are in the whole log (`mine`), also the ones not loaded
  - /api/chat/earlier gives what came before (page by page, back to the start, nothing twice, nothing missing), what
    follows one of the owner's messages (`at`), and `gone` for a log that is no longer the one in use
  - a log that ends in one very long line (a picture) still opens with the last things said
  - a long message reaches the terminal whole, from the chat and from the message box of both apps; one that cannot go
    says why (empty, or how long it is and the most it can be), and nothing is typed
Nothing live is touched."""
import json, os, re, shutil, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.parse
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
APP = f"{ROOT}/offices/team-office"
TAG = re.search(r"const CHAT_TAG = '(.*?)';", open(f"{APP}/hub.mjs", encoding="utf-8").read()).group(1)   # the owner's name is a placeholder here
OWNER = re.search(r"\[(.*?) · chat\]", TAG).group(1)
HC = r'''#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]; pid = int(open(os.environ["HOME"] + "/pid").read())
t = {"name": "dan", "address": "t1", "state": "live", "pid": pid, "agent": "claude", "status": {"state": "idle"}}
if a[:1] == ["ls"]: print(json.dumps({"terminals": [t]}))
elif a[:1] == ["send"]:
    with open(os.environ["HOME"] + "/sent.json", "w") as f: json.dump(a[a.index("--") + 1], f)
    print("{}")
elif a[:1] == ["get"]: print(json.dumps(t if a[1] in ("dan", "t1") else {"state": "gone"}))
else: print("")
'''
SID = "11111111-2222-3333-4444-555555555555"


class Chat(unittest.TestCase):
    app = APP

    @classmethod
    def setUpClass(cls):
        cls.T = tempfile.mkdtemp(prefix="chat-"); H = cls.H = f"{cls.T}/home"; D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(D)
        with open(f"{H}/.local/bin/hc", "w") as f: f.write(HC)
        os.chmod(f"{H}/.local/bin/hc", 0o755)
        cls.sleeper = subprocess.Popen(["sleep", "600"])   # the "terminal": Claude Code's session record is found by its pid
        with open(f"{H}/pid", "w") as f: f.write(str(cls.sleeper.pid))
        team = {"name": "Dev Team", "lead": "lea", "runtimes": {}, "projects": [], "personas": [
            {"name": "Lea Lead", "herdrName": "lea", "slug": "lea", "role": "Product", "color": "#e11d48"},
            {"name": "Dan Dev", "herdrName": "dan", "slug": "dan", "role": "Development", "color": "#2563eb"},
            {"name": "Vera QA", "herdrName": "vera", "slug": "vera", "role": "Verification", "color": "#16a34a"}]}
        with open(f"{D}/team.json", "w") as f: json.dump(team, f)
        with open(f"{D}/senders.json", "w") as f: json.dump([{"starts": "Nightly sync", "name": "Nightly sync"}, {"bad": 1}], f)
        os.makedirs(f"{H}/.claude/sessions"); cwd = D
        with open(f"{H}/.claude/sessions/{cls.sleeper.pid}.json", "w") as f: json.dump({"pid": cls.sleeper.pid, "sessionId": SID, "cwd": cwd}, f)
        proj = f"{H}/.claude/projects/" + re.sub(r"[^A-Za-z0-9]", "-", cwd); os.makedirs(proj); cls.log = f"{proj}/{SID}.jsonl"
        cls.write_log()
        cls.port = (lambda s: (s.bind(("127.0.0.1", 0)), s.getsockname()[1], s.close())[1])(socket.socket())
        app = f"{cls.T}/app"; shutil.copytree(cls.app, app, ignore=shutil.ignore_patterns(".token", "*.test.mjs"))
        env = {**os.environ, "HOME": H, "PATH": f"{H}/.local/bin:" + os.environ["PATH"], "TEAM_DIR": D, "PORT": str(cls.port), "OFFICE_TOKEN": "t0k"}
        cls.out = open(f"{cls.T}/log", "w")
        cls.srv = subprocess.Popen(["node", "server.mjs"], cwd=app, env=env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try: urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/health", timeout=1); break
            except Exception: time.sleep(0.1)
        else: raise RuntimeError("the office server did not start: " + open(f"{cls.T}/log").read()[-600:])

    @classmethod
    def tearDownClass(cls):
        for p in (cls.srv, cls.sleeper):
            p.kill(); p.wait()
        cls.out.close(); shutil.rmtree(cls.T, ignore_errors=True)

    @classmethod
    def write_log(cls):
        """300 turns; every 50th is the owner's, with one of each other kind of sender after it. Then a line of 900 KB."""
        cls.mine, cls.said, n = [], 0, 0
        special = ['<hc from="t7 vera">The recheck is green.</hc>', "DEV-7 is yours now, from vera: the fix is ready to merge",
                   'vera left you request #12: "Which build?". Read it with: team-ask show 12.', "Watchdog: you have been stopped for 5 min holding DEV-7.",
                   "Watchdog stuck-work check, 1 new on Dev Team:\n- Verified, still open: DEV-7", "Nightly sync: 3 rows changed", "Typed straight into the terminal, no name on it"]
        with open(cls.log, "wb") as f:
            def line(o):
                at = f.tell(); f.write((json.dumps(o) + "\n").encode()); return at
            def user(text): cls.said += 1; return line({"type": "user", "timestamp": "2026-01-01T10:00:00Z", "message": {"role": "user", "content": text}})
            def them(text): cls.said += 1; return line({"type": "assistant", "timestamp": "2026-01-01T10:00:01Z", "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}})
            for i in range(300):
                if i % 50 == 0:
                    kind = (i // 50) % 3
                    cls.mine.append(user(f"{TAG}owner message {i}" if kind == 0 else f"(spoken by {OWNER}, transcribed) owner message {i}" if kind == 1 else f'{OWNER} answered request #{i} ("a question"): owner message {i}'))
                    for s in special: user(s)
                else: user(f"note {i} from nobody in particular")
                them(f"answer {i}")
            cls.before_picture = f.tell()
            line({"type": "user", "timestamp": "2026-01-01T11:00:00Z", "message": {"role": "user", "content": [{"type": "tool_result", "content": "x" * 900_000}]}})
            cls.size = f.tell()

    def get(self, path, **q):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}?" + urllib.parse.urlencode({"name": "dan", **q}), headers={"x-office-token": "t0k"})
        return json.load(urllib.request.urlopen(req, timeout=30))

    def test_first_answer(self):
        r = self.get("/api/chat")
        m = r["messages"]
        self.assertTrue(r["reset"]); self.assertEqual(r["pos"], self.size)
        self.assertGreaterEqual(len(m), 60, "a log ending in one very long line still opens with the last things said")
        self.assertTrue(all("at" in x for x in m)); self.assertEqual([x["at"] for x in m], sorted(x["at"] for x in m))
        self.assertEqual(r["start"], m[0]["at"]); self.assertGreater(r["start"], 0)
        self.assertEqual(r["mine"], self.mine, "where the owner's messages are, in the whole log")
        self.assertFalse(any("doing" in x for x in m))
        again = self.get("/api/chat", pos=r["pos"], file=r["file"])
        self.assertEqual(again["messages"], []); self.assertNotIn("start", again); self.assertNotIn("mine", again)

    def test_whose_each_message_is(self):
        r = self.get("/api/chat"); f = r["file"]
        got = self.get("/api/chat/earlier", file=f, at=self.mine[0], before=r["start"])["messages"][:8]
        you, peer, card, ask, dog, stuck, own, other = got
        self.assertEqual((you["role"], you.get("mine"), you["text"]), ("you", True, "owner message 0"))
        self.assertEqual((peer["role"], peer["from"], peer["text"], peer.get("via")), ("peer", "Vera", "The recheck is green.", None))
        self.assertEqual((card["role"], card["from"], card["via"]), ("peer", "Vera", "card hand-over"))
        self.assertEqual((ask["role"], ask["from"], ask["via"]), ("peer", "Vera", "request"))
        self.assertEqual((dog["role"], dog["from"]), ("auto", "Watchdog")); self.assertEqual((stuck["role"], stuck["from"]), ("auto", "Watchdog"))
        self.assertEqual((own["role"], own["from"]), ("auto", "Nightly sync"), "the floor's own senders.json")
        self.assertEqual(other["role"], "other"); self.assertNotIn("from", other)
        for at, i in zip(self.mine[1:3], (50, 100)):   # spoken, and an answer to a request
            x = self.get("/api/chat/earlier", file=f, at=at, before=r["start"])["messages"][0]
            self.assertEqual((x["role"], x.get("mine")), ("you", True)); self.assertIn(f"owner message {i}", x["text"])

    def test_earlier_pages_reach_the_start_with_nothing_twice_or_missing(self):
        r = self.get("/api/chat"); f = r["file"]; seen = list(r["messages"]); before = r["start"]; pages = 0
        while True:
            p = self.get("/api/chat/earlier", file=f, before=before); pages += 1
            self.assertTrue(all(x["at"] < before for x in p["messages"])); self.assertEqual(p["start"], p["messages"][0]["at"] if p["messages"] else before)
            seen = p["messages"] + seen; before = p["start"]
            if not p["more"]: break
            self.assertLess(pages, 40)
        self.assertGreater(pages, 2); self.assertEqual(before, 0)
        self.assertEqual(len(seen), self.said, "every message of the log, once")
        self.assertEqual([x["at"] for x in seen], sorted(x["at"] for x in seen))
        self.assertEqual(sorted({x["at"] for x in seen if x["role"] == "you"}), self.mine)

    def test_after_one_of_the_owners_messages(self):
        r = self.get("/api/chat"); f = r["file"]
        a = self.get("/api/chat/earlier", file=f, at=self.mine[2], before=r["start"])
        self.assertEqual(a["start"], self.mine[2]); self.assertEqual(a["messages"][0]["at"], self.mine[2]); self.assertEqual(len(a["messages"]), 80)
        self.assertFalse(a["joined"]); self.assertGreater(a["end"], a["messages"][-1]["at"])
        gap = self.get("/api/chat/earlier", file=f, before=r["start"], after=a["end"])   # what is between that part and what the page shows
        self.assertTrue(all(a["end"] <= x["at"] < r["start"] for x in gap["messages"]))
        last = self.get("/api/chat/earlier", file=f, at=self.mine[-1], before=r["start"])
        self.assertTrue(last["joined"] or last["end"] <= r["start"])

    def test_a_log_no_longer_in_use(self):
        self.assertEqual(self.get("/api/chat/earlier", file="another-session.jsonl", before=5000), {"gone": True})

    def post(self, path, body):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(body, ensure_ascii=False).encode(), headers={"x-office-token": "t0k", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.load(r)
        except urllib.error.HTTPError as e: return e.code, json.load(e)

    def sent(self):
        p = f"{self.H}/sent.json"
        if not os.path.exists(p): return None
        with open(p) as f: t = json.load(f)
        os.unlink(p); return t

    def test_a_long_message_arrives_whole(self):
        """From a person's chat and from the message box. Both used to stop at 6,000 characters, and the chat's reader at 20,000."""
        text = "".join(f'ñ line {i}, "quoted" and $HOME\n' for i in range(3000))[:95_000].strip() + " END"
        for path, body in (("/api/chat/send?name=dan", {"name": "dan", "text": text}), ("/api/send", {"to": ["dan"], "text": text})):
            for _ in range(100):
                code, d = self.post(path, body)
                if path != "/api/send" or d["results"][0]["ok"]: break
                time.sleep(0.1)   # the floor has not seen yet that dan is running
            self.assertEqual(code, 200, d); self.assertNotIn('"ok": false', json.dumps(d)); self.assertEqual(self.sent(), f"{TAG}{text}", path)

    def test_a_message_that_cannot_go_says_why(self):
        for path, body in (("/api/chat/send?name=dan", {"name": "dan"}), ("/api/send", {"to": ["dan"]})):
            for text, why in (("  ", "the message is empty"), ("x" * 100_001, "the message is too long: 100,001 characters, and 100,000 is the most. Send it in parts"),
                              ("\U0001f600" * 40_000, "the message is too long: 160 KB, and 125 KB is the most. Send it in parts"), ("x" * 1_500_000, "the message is too long")):
                code, d = self.post(path, {**body, "text": text}); self.assertEqual(code, 400, d); self.assertTrue(d["error"].startswith(why), (path, d))
        self.assertIsNone(self.sent(), "nothing was typed into the terminal")

    def test_no_token(self):
        with self.assertRaises(urllib.error.HTTPError) as e: urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/chat/earlier?name=dan", timeout=10)
        self.assertEqual(e.exception.code, 401)


class BusinessApp(Chat):
    """The Business floor runs its own copy of the server: the same messages go through it."""
    app = f"{ROOT}/offices/biz-office"


if __name__ == "__main__":
    unittest.main()
