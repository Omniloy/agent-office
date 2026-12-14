#!/usr/bin/env python3
"""team-draft and a Slack draft, with a fake HOME and a fake Herdr: there is no Slack sign-in on the computer, so the
owner's Send (`send <id> --by-owner`) hands the posting to one agent that can take a message right now (the author,
else the lead of the author's floor, else the business lead), with the exact text in a file; the draft stays open,
"being sent", until that agent runs `sent`; nobody free means refused, nothing changed and nothing queued.
Nothing live is touched."""
import datetime, json, os, shutil, stat, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# `hc send --json <name> -- <text>`: refused for the names in away.json ({name: error kind}), logged otherwise
HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]
if a[:1] != ["send"]: sys.exit(0)
name, text = a[a.index("--") - 1], a[a.index("--") + 1]
try: away = json.load(open(f"{H}/away.json"))
except Exception: away = {}
if name in away: print(json.dumps({"error": {"kind": away[name]}})); sys.exit(1)
open(f"{H}/sent.log", "a").write(json.dumps([name, text]) + "\n")
'''
BODY = "Hola equipo,\n\nla demo pasa al jueves a las 10:00.\n\n  - sala 2\n  - traed el portátil"


class Slack(unittest.TestCase):
    def setUp(self):
        self.H = tempfile.mkdtemp(prefix="draft-"); B = f"{self.H}/.local/bin"; os.makedirs(B)
        for n in ("team-draft", "teamlib.py", "office-floors"): os.symlink(f"{ROOT}/bin/{n}", f"{B}/{n}")
        open(f"{B}/hc", "w").write(HC); os.chmod(f"{B}/hc", 0o755)
        self.D = f"{self.H}/.omniloy-biz"; os.makedirs(self.D); os.makedirs(f"{self.H}/.omniloy-team"); os.makedirs(f"{self.H}/.omniloy-misc")
        P = lambda *names: [{"slug": n, "herdrName": n, "name": n.title(), "role": "x", "runtime": "claude", "color": "#fff"} for n in names]
        json.dump({"name": "Business", "lead": "irene", "tabPrefix": "biz-", "personas": P("irene", "pablo")}, open(f"{self.D}/team.json", "w"))
        json.dump({"name": "Misc", "lead": "ines", "tabPrefix": "misc-", "personas": P("ines", "gonzalo")}, open(f"{self.H}/.omniloy-misc/team.json", "w"))
        json.dump([{"port": 4318, "name": "Business", "dir": ".omniloy-biz"}, {"port": 4319, "name": "Misc", "dir": ".omniloy-misc"}], open(f"{self.H}/.omniloy-team/floors.json", "w"))
        self.env = {**os.environ, "HOME": self.H, "PATH": f"{B}:/usr/bin:/bin"}; self.env.pop("TEAM_DIR", None)
        self.out = f"{self.D}/drafts-out/1.txt"
    def tearDown(self): shutil.rmtree(self.H, ignore_errors=True)
    def run_(self, *a):
        return subprocess.run([sys.executable, f"{self.H}/.local/bin/team-draft", *a], capture_output=True, text=True, env=self.env)
    def ok(self, *a):
        r = self.run_(*a); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); return r.stdout
    def no(self, *a):
        r = self.run_(*a); self.assertNotEqual(r.returncode, 0, r.stdout); return r.stderr
    def add(self, who="pablo", channel="slack", **kw):
        f = f"{self.H}/b.txt"; open(f, "w").write(BODY)
        self.ok("add", "--from", who, "--channel", channel, "--to", kw.get("to", "#demo"), "--chat", "#demo", "--body-file", f, "--why", "the room changed")
    def draft(self, i=1): return next(x for x in json.load(open(f"{self.D}/drafts.json"))["drafts"] if x["id"] == i)
    def sent(self):
        try: return [json.loads(l) for l in open(f"{self.H}/sent.log")]
        except FileNotFoundError: return []
    def away(self, **names): json.dump(names, open(f"{self.H}/away.json", "w"))
    def age(self, minutes):   # the hand-over was made this long ago
        d = json.load(open(f"{self.D}/drafts.json"))
        d["drafts"][0]["sending"]["at"] = (datetime.datetime.now() - datetime.timedelta(minutes=minutes)).isoformat(timespec="seconds")
        json.dump(d, open(f"{self.D}/drafts.json", "w")); return d["drafts"][0]["sending"]["at"]

    def test_handed_to_the_author_with_the_exact_text(self):
        self.add()
        o = json.loads(self.ok("send", "1", "--by-owner"))
        self.assertEqual((o["sent"], o["handed"]), (False, "pablo"))
        x = self.draft()
        self.assertEqual(x["status"], "open"); self.assertEqual(x["sending"]["by"], "pablo"); self.assertEqual(x["sending"]["at"], o["at"])
        self.assertEqual(open(self.out).read(), BODY + "\n")
        self.assertEqual(stat.S_IMODE(os.stat(self.out).st_mode), 0o600)
        (name, text), = self.sent()
        self.assertEqual(name, "pablo")
        for part in ("pressed Send on Slack draft #1", "~/.omniloy-biz/drafts-out/1.txt", "#demo", "nothing added, nothing changed", "team-draft sent 1 --from pablo", 'team-draft unsend 1 --from pablo "why"'):
            self.assertIn(part, text)
        self.assertNotIn("la demo pasa", text)   # the text travels in the file, not in the message
        self.assertIn("[being sent in Slack by pablo since " + o["at"][11:16] + "]", self.ok("ls"))
        self.assertEqual(json.loads(self.ok("show", "1"))["sending"]["by"], "pablo")
        self.assertEqual(json.loads(self.ok("json"))["drafts"][0]["sending"], x["sending"])   # what the panel reads

    def test_the_owners_edit_is_what_goes_out(self):
        self.add(); f = f"{self.H}/e.txt"; open(f, "w").write("La demo pasa al viernes.")
        self.ok("edit", "1", "--body-file", f)
        self.assertTrue(self.draft()["synced"])   # no copy of a Slack draft lives elsewhere: nothing "still has the earlier text"
        self.assertEqual(self.sent(), [])        # and the author is not asked to update one
        self.ok("send", "1", "--by-owner")
        self.assertEqual(open(self.out).read(), "La demo pasa al viernes.\n")

    def test_the_lead_of_the_authors_floor_then_the_business_lead(self):
        self.add(who="gonzalo"); self.away(gonzalo="not_found")
        self.assertEqual(json.loads(self.ok("send", "1", "--by-owner"))["handed"], "ines")
        (name, text), = self.sent(); self.assertEqual(name, "ines"); self.assertIn("team-draft sent 1 --from ines", text)
        self.ok("unsend", "1", "--from", "ines", "no Slack tool here"); os.remove(f"{self.H}/sent.log")
        self.away(gonzalo="not_found", ines="blocked")
        self.assertEqual(json.loads(self.ok("send", "1", "--by-owner"))["handed"], "irene")
        self.assertEqual([n for n, _ in self.sent()], ["irene"]); self.assertEqual(self.draft()["sending"]["by"], "irene")

    def test_refused_when_nobody_can_take_it_and_nothing_changes(self):
        self.add(); self.away(pablo="not_found", irene="blocked")
        before = open(f"{self.D}/drafts.json").read()
        err = self.no("send", "1", "--by-owner")
        self.assertIn("nobody can send draft #1 in Slack right now", err)
        self.assertIn("pablo is not running", err); self.assertIn("irene is busy with a question in their terminal", err)
        self.assertIn("Nothing was sent or queued", err); self.assertLess(len(err.strip()), 240)   # the panel shows it whole
        self.assertEqual(open(f"{self.D}/drafts.json").read(), before)
        self.assertFalse(os.path.exists(self.out)); self.assertEqual(self.sent(), [])
        q = f"{self.H}/.omniloy-team/outbox"   # a send that fires hours later is worse than none
        self.assertEqual([f for f in (os.listdir(q) if os.path.isdir(q) else []) if f.endswith(".jsonl")], [])
        self.assertNotIn("being sent", self.ok("ls"))

    def test_refused_when_the_author_is_on_no_floor_and_there_is_no_lead(self):
        t = json.load(open(f"{self.D}/team.json")); t.pop("lead"); json.dump(t, open(f"{self.D}/team.json", "w"))
        self.add(who="someone-gone")
        self.assertIn("nobody on the floors can send draft #1", self.no("send", "1", "--by-owner"))
        self.assertNotIn("sending", self.draft()); self.assertEqual(self.sent(), [])

    def test_sent_clears_it_and_says_who_sent_it(self):
        self.add(); self.ok("send", "1", "--by-owner")
        self.ok("sent", "1", "--from", "pablo")
        x = self.draft()
        self.assertEqual((x["status"], x["sentFrom"]), ("sent", "slack, by pablo")); self.assertTrue(x["sentAt"])
        self.assertNotIn("sending", x); self.assertFalse(os.path.exists(self.out))
        self.assertEqual(len(self.sent()), 1)   # the author posted it: nobody else to tell
        self.assertIn("draft #1 is already sent", self.no("send", "1", "--by-owner"))

    def test_the_author_is_told_when_someone_else_posted_it(self):
        self.add(); self.away(pablo="blocked"); self.ok("send", "1", "--by-owner"); self.away()
        self.ok("sent", "1", "--from", "irene")
        self.assertEqual(self.draft()["sentFrom"], "slack, by irene")
        (a, _), (b, text) = self.sent()
        self.assertEqual((a, b), ("irene", "pablo")); self.assertIn("irene posted it", text)

    def test_a_second_send_is_refused_while_one_is_under_way(self):
        self.add(); at = json.loads(self.ok("send", "1", "--by-owner"))["at"]
        err = self.no("send", "1", "--by-owner")
        self.assertIn(f"draft #1 is already being sent in Slack by pablo since {at[11:16]}", err)
        self.assertEqual(len(self.sent()), 1); self.assertEqual(self.draft()["sending"]["at"], at)
        f = f"{self.H}/e.txt"; open(f, "w").write("other text")
        self.assertIn("its text can no longer change", self.no("edit", "1", "--body-file", f))   # what is being posted is what he saw
        self.assertEqual(self.draft()["body"], BODY)
        self.assertIn("it may already be there", self.no("discard", "1", "--by-owner"))
        self.assertEqual(self.draft()["status"], "open")

    def test_an_old_hand_over_can_be_handed_again_and_says_so(self):
        self.add(who="gonzalo"); self.away(gonzalo="not_found"); self.ok("send", "1", "--by-owner"); self.away()   # ines has it
        at = self.age(9); self.assertIn("already being sent in Slack by ines", self.no("send", "1", "--by-owner"))
        at = self.age(11)
        self.assertNotIn("being sent", self.ok("ls")); self.assertIsNone(json.loads(self.ok("json"))["drafts"][0]["sending"])
        o = json.loads(self.ok("send", "1", "--by-owner"))
        self.assertEqual(o["handed"], "ines")   # whoever had it first: only they know whether it already went out
        text = self.sent()[-1][1]
        self.assertIn(f"It was handed to ines at {at[11:16]} and never confirmed", text); self.assertIn("do not send it again", text)
        self.assertNotEqual(self.draft()["sending"]["at"], at)

    def test_unsend_gives_it_back_with_the_reason(self):
        self.add(); self.ok("send", "1", "--by-owner")
        self.assertIn("--from is required", self.no("unsend", "1", "no such chat"))
        self.assertIn("say why", self.no("unsend", "1", "--from", "pablo"))
        self.ok("unsend", "1", "--from", "pablo", "the chat #demo is not in Slack")
        x = self.draft()
        self.assertEqual(x["status"], "open"); self.assertNotIn("sending", x); self.assertFalse(os.path.exists(self.out))
        self.assertEqual((x["sendError"]["by"], x["sendError"]["text"]), ("pablo", "the chat #demo is not in Slack"))
        self.assertIn("[could not be sent in Slack: see show]", self.ok("ls"))
        self.assertEqual(json.loads(self.ok("json"))["drafts"][0]["sendError"]["text"], "the chat #demo is not in Slack")
        self.assertIn("was not handed to anyone", self.no("unsend", "1", "--from", "pablo", "again"))
        self.ok("send", "1", "--by-owner")   # he can press Send again
        self.assertNotIn("sendError", self.draft()); self.assertEqual(self.draft()["sending"]["by"], "pablo")

    def test_the_other_channels_are_as_before(self):
        self.add(channel="whatsapp")
        self.assertIn("open the app for this one", self.no("send", "1", "--by-owner"))
        self.assertIn("only __OWNER__ sends", self.no("send", "1"))
        self.ok("sent", "1"); x = self.draft()
        self.assertEqual(x["status"], "sent"); self.assertNotIn("sentFrom", x); self.assertEqual(self.sent(), [])
        self.add(); self.assertIn("only __OWNER__ sends", self.no("send", "2"))   # an agent never starts a send, Slack included
        self.ok("sent", "2"); self.assertNotIn("sentFrom", self.draft(2))          # he sent it himself in Slack: as before


if __name__ == "__main__": unittest.main()
