#!/usr/bin/env python3
"""team-card pass with a fake HOME and a fake Herdr: the hand-over message reaches the new holder or waits for them.

  - they can take it now: typed in at once, nothing left in their outbox, and pass says they were told
  - their terminal is on a menu (hc send refuses; --force is never used): the card is theirs, the message waits in
    their outbox tied to that card, pass says they are busy and that it is queued, and the next flush types it in
  - they are not running: the same, pass says not running, and it is typed in once they are back
  - a queued hand-over whose card has since moved to someone else is dropped, not typed in late
Nothing live is touched: HOME and hc are fakes in a temporary folder. TEAM_BIN=<folder> runs the same checks on the
tools in another folder (team-card, teamlib.py and office-floors side by side)."""
import json, os, shutil, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = os.environ.get("TEAM_BIN") or f"{ROOT}/bin"

HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
st = json.load(open(f"{H}/terms.json"))   # {name: "idle" | "blocked"}; someone not listed is not running
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, "state": "live", "status": s} for n, s in st.items()]}))
elif a[:1] == ["send"]:
    to = [x for x in a[1:] if not x.startswith("--")][0]
    kind = "not_found" if to not in st else "blocked" if st[to] == "blocked" else ""
    if kind: print(json.dumps({"ok": False, "error": {"kind": kind}})); sys.exit(1)
    print(json.dumps({"ok": True}))
'''
FLUSH = "import sys; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]); import teamlib; teamlib.flush()"   # what the watchdog does every few seconds


class Pass(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="cardpass-"); self.H = H = f"{self.T}/home"; self.D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(self.D)
        with open(f"{H}/.local/bin/hc", "w") as f: f.write(HC)
        os.chmod(f"{H}/.local/bin/hc", 0o755)
        team = {"name": "Dev Team", "lead": "lea", "tabPrefix": "team-", "runtimes": {}, "personas": [
            {"name": "Lea Lead", "herdrName": "lea", "slug": "lea-lead"},
            {"name": "Dan Dev", "herdrName": "dan", "slug": "dan-dev"},
            {"name": "Vera QA", "herdrName": "vera", "slug": "vera-qa"}]}
        with open(f"{self.D}/team.json", "w") as f: json.dump(team, f)
        self.env = {**os.environ, "HOME": H, "PYTHONDONTWRITEBYTECODE": "1"}
        self.terms({"lea": "idle", "dan": "idle", "vera": "idle"})
        r = self.card("take", "DEV-1", "--as", "dan", "Fix the login page"); self.assertEqual(r.returncode, 0, r.stderr)
    def tearDown(self): shutil.rmtree(self.T, ignore_errors=True)

    def terms(self, st):
        with open(f"{self.H}/terms.json", "w") as f: json.dump(st, f)
    def card(self, *a): return subprocess.run([sys.executable, f"{BIN}/team-card", *a], env=self.env, capture_output=True, text=True, timeout=60)
    def flush(self):
        r = subprocess.run([sys.executable, "-c", FLUSH, BIN], env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
    def calls(self):
        try:
            with open(f"{self.H}/hc.log") as f: return [json.loads(l) for l in f]
        except FileNotFoundError: return []
    def typed(self, to):
        """What hc send was asked to type into <to>'s terminal (refused or not)."""
        return [a[-1] for a in self.calls() if a[:1] == ["send"] and [x for x in a[1:] if not x.startswith("--")][0] == to]
    def queue(self, to):
        try:
            with open(f"{self.D}/outbox/{to}.jsonl") as f: return [json.loads(l) for l in f if l.strip()]
        except FileNotFoundError: return []
    def holder(self, key):
        with open(f"{self.D}/cards.json") as f: return json.load(f)[key]["owner"]
    def forget_calls(self):
        try: os.remove(f"{self.H}/hc.log")
        except FileNotFoundError: pass

    def test_delivered_now(self):
        r = self.card("pass", "DEV-1", "vera", "--from", "dan", "please review the fix")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.holder("DEV-1"), "vera")
        t = self.typed("vera"); self.assertEqual(len(t), 1, t)
        self.assertIn("DEV-1 is yours now, from dan: please review the fix", t[0])
        self.assertEqual(self.queue("vera"), [])
        self.assertIn("DEV-1 passed to vera", r.stdout); self.assertIn("vera was told", r.stdout)
        self.assertNotIn("queued", r.stdout); self.assertNotIn("not running", r.stdout)

    def test_on_a_menu_the_message_waits_and_is_typed_in_later(self):
        self.terms({"lea": "idle", "dan": "idle", "vera": "blocked"})
        r = self.card("pass", "DEV-1", "vera", "--from", "dan", "please review the fix")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.holder("DEV-1"), "vera")
        q = self.queue("vera"); self.assertEqual(len(q), 1, q)          # not lost: it is in vera's outbox
        self.assertIn("DEV-1 is yours now, from dan: please review the fix", q[0]["text"])
        self.assertEqual(q[0].get("ifCard"), {"key": "DEV-1", "owner": "vera"})   # only typed in while the card is hers
        self.assertIn("DEV-1 passed to vera", r.stdout); self.assertIn("queued", r.stdout)
        self.assertIn("busy with a question", r.stdout)
        self.assertNotIn("not running", r.stdout); self.assertNotIn("was told", r.stdout)
        self.assertFalse([a for a in self.calls() if "--force" in a], "a send was forced onto a menu")
        self.flush()                                                     # still on the menu: it keeps waiting
        self.assertEqual(len(self.queue("vera")), 1)
        self.terms({"lea": "idle", "dan": "idle", "vera": "idle"}); self.forget_calls()
        self.flush()                                                     # the menu is answered: typed in, once
        t = self.typed("vera"); self.assertEqual(len(t), 1, t)
        self.assertIn("DEV-1 is yours now, from dan: please review the fix", t[0])
        self.assertEqual(self.queue("vera"), [])
        self.flush(); self.assertEqual(len(self.typed("vera")), 1)

    def test_not_running_the_message_waits_until_they_are_back(self):
        self.terms({"lea": "idle", "dan": "idle"})
        r = self.card("pass", "DEV-1", "vera", "--from", "dan", "please review the fix")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.holder("DEV-1"), "vera")
        q = self.queue("vera"); self.assertEqual(len(q), 1, q)
        self.assertIn("please review the fix", q[0]["text"])
        self.assertIn("DEV-1 passed to vera", r.stdout); self.assertIn("vera is not running", r.stdout)
        self.assertIn("queued", r.stdout); self.assertNotIn("was told", r.stdout)
        self.forget_calls(); self.flush()                                # still away: nothing is typed anywhere
        self.assertEqual(self.typed("vera"), []); self.assertEqual(len(self.queue("vera")), 1)
        self.terms({"lea": "idle", "dan": "idle", "vera": "idle"})
        self.flush()
        t = self.typed("vera"); self.assertEqual(len(t), 1, t)
        self.assertIn("DEV-1 is yours now, from dan: please review the fix", t[0])
        self.assertEqual(self.queue("vera"), [])

    def test_a_queued_hand_over_is_dropped_once_the_card_has_moved_on(self):
        self.terms({"lea": "idle", "dan": "idle", "vera": "blocked"})
        self.card("pass", "DEV-1", "vera", "--from", "dan", "please review the fix")
        q = self.queue("vera"); self.assertEqual(len(q), 1, q)
        r = self.card("pass", "DEV-1", "lea", "--from", "vera", "over to you")   # vera hands it on from another shell
        self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual(self.holder("DEV-1"), "lea")
        q[0]["ts"] -= 120                                                # the first hand-over was two minutes ago
        with open(f"{self.D}/outbox/vera.jsonl", "w") as f: f.write(json.dumps(q[0]) + "\n")
        self.terms({"lea": "idle", "dan": "idle", "vera": "idle"}); self.forget_calls()
        self.flush()
        self.assertEqual(self.typed("vera"), [])                         # "DEV-1 is yours now" would no longer be true
        self.assertEqual(self.queue("vera"), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
