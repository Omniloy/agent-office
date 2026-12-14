#!/usr/bin/env python3
"""The stuck-work check of team-watch, with a fake HOME and a fake Herdr: what counts as stuck and who is told.

  - verified, still open: a VERIFIED verdict older than stuckAfter (and newer than a day) on a card still held as active
  - free hands: someone stopped with nothing active while a same-role teammate's cards queue; not someone busy,
    asked something, or working
  - circular waits are told as the loop; a wait on a teammate who is stopped with nothing active and no card for it
    is a stalled wait, a mention without a waiting cue is not, a teammate holding a card for it is a chain
  - approval cards, waits that name the owner and waits on hold are never counted
  - nobody holds: only on a floor with a local board, only moving statuses, never an Epic
  - one digest to the lead, each item once a day, stuckMax a day, repeatAfter apart; off per floor (stuckOff), for a
    paused floor, outside watch hours (still listed) and with --dry (printed, not sent); nobody told when the lead
    is not running
Nothing live is touched: HOME, hc and team-ask are fakes in a temporary folder."""
import json, os, re, subprocess, sys, tempfile, time, unittest, datetime, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WATCH = f"{ROOT}/bin/team-watch"
OWNER = re.search(r'^OWNER = "(.*?)"', open(WATCH).read(), re.M).group(1)   # the owner's id: a placeholder here, a name once installed
HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
st = json.load(open(f"{H}/terms.json"))
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, "state": "live", **v} for n, v in st.items()]}))
elif a[:1] == ["get"]: print(json.dumps({"status_ms": st.get(a[1], {}).get("status_ms", 0), "state": "live" if a[1] in st else "gone", **st.get(a[1], {})}))
elif a[:1] == ["read"]: print("screen")
elif a[:1] == ["send"]: print(json.dumps({"ok": True}))
'''
def ago(s): return (datetime.datetime.now() - datetime.timedelta(seconds=s)).isoformat(timespec="seconds")
class Stuck(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="stuck-"); self.H = H = f"{self.T}/home"; self.D = f"{H}/.omniloy-team"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(self.D)
        for name, body in (("hc", HC), ("team-ask", '#!/bin/sh\necho "$@" >> "$HOME/ask.log"\n')):
            open(f"{H}/.local/bin/{name}", "w").write(body); os.chmod(f"{H}/.local/bin/{name}", 0o755)
        self.team = {"name": "Dev Team", "lead": "lea", "tabPrefix": "team-", "runtimes": {"x": {"argv": ["true"]}},
                     "personas": [{"name": "Léa Lead", "herdrName": "lea", "slug": "lea", "runtime": "x", "role": "Product"},
                                  {"name": "Dan Dev", "herdrName": "dan", "slug": "dan", "runtime": "x", "role": "Development"},
                                  {"name": "Vera QA", "herdrName": "vera", "slug": "vera", "runtime": "x", "role": "Verification"},
                                  {"name": "Vic QA", "herdrName": "vic", "slug": "vic", "runtime": "x", "role": "Verification"}]}
        self.save_team(); self.cfg({}); self.cards({})
        old = (time.time() - 3600) * 1000
        self.terms({n: {"status": "idle", "turn": 1, "status_ms": old} for n in ("lea", "dan", "vera", "vic")})
    def tearDown(self): shutil.rmtree(self.T, ignore_errors=True)
    def save_team(self): json.dump(self.team, open(f"{self.D}/team.json", "w"))
    def cfg(self, extra): json.dump({"repeatAfter": 0, "hours": None, "quiet": False, "leadCheckIn": False, "maxPings": 0, **extra}, open(f"{self.D}/watch-config.json", "w"))
    def terms(self, t): json.dump(t, open(f"{self.H}/terms.json", "w"))
    def cards(self, c):
        """{key: (owner, wait text or None[, seconds waiting[, kind]])}"""
        out = {}
        for k, v in c.items():
            owner, on = v[0], v[1]; secs = v[2] if len(v) > 2 else 7200
            w = None if on is None else {"on": on, "since": ago(secs), "req": None, **({"kind": v[3]} if len(v) > 3 else {})}
            out[k] = {"owner": owner, "team": "Dev Team", "since": ago(7200), "title": "t", "waiting": w}
        json.dump(out, open(f"{self.D}/cards.json", "w"))
    def verdict(self, key, verdict="VERIFIED", secs=3600):
        os.makedirs(f"{self.D}/evidence/{key}", exist_ok=True)
        json.dump({"key": key, "verdict": verdict, "verdictAt": ago(secs)}, open(f"{self.D}/evidence/{key}/manifest.json", "w"))
    def once(self, *a):
        r = subprocess.run([sys.executable, WATCH, "once", *a], capture_output=True, text=True, env={**os.environ, "HOME": self.H}, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr); return r.stdout
    def msgs(self, to="lea"):
        try: lines = open(f"{self.H}/hc.log").read().splitlines()
        except FileNotFoundError: return []
        out = []
        for l in lines:
            a = json.loads(l)
            if a[:1] == ["send"] and next(x for x in a[1:] if not x.startswith("-")) == to: out.append(a[-1])
        return [m for m in out if "stuck-work check" in m]
    def found(self):
        self.once(); return (json.load(open(f"{self.D}/watch.json")).get("stuckWork") or {}).get("Dev Team", [])

    def test_nothing_on_a_clean_floor(self):
        self.cards({"DEV-1": ("dan", "Customer reply about the contract")})
        self.assertEqual(self.found(), []); self.assertEqual(self.msgs(), [])
    def test_verified_still_open(self):
        self.cards({"DEV-1": ("dan", None), "DEV-2": ("dan", "the release train on Friday"), "DEV-3": ("vera", None), "DEV-4": ("vic", None), "DEV-5": ("vic", None)})
        self.verdict("DEV-1"); self.verdict("DEV-2"); self.verdict("DEV-3", "NOT_VERIFIED"); self.verdict("DEV-4", secs=300); self.verdict("DEV-5", secs=3 * 86400)
        f = [x for x in self.found() if x.startswith("Verified")]
        self.assertEqual(len(f), 1, f); self.assertIn("DEV-1 (Dan)", f[0]); self.assertIn("team-card done DEV-1 --as dan", f[0])
    def test_free_hands(self):
        self.cards({"DEV-1": ("vera", None), "DEV-2": ("vera", None), "DEV-3": ("vera", "a slot in the test workspace"), "DEV-4": ("dan", None), "DEV-5": ("dan", None)})
        f = [x for x in self.found() if x.startswith("Free hands")]
        self.assertEqual(len(f), 1, f); self.assertIn("Vic (vic)", f[0]); self.assertIn("DEV-3 (Vera)", f[0]); self.assertNotIn("DEV-4", f[0])
        self.assertEqual(sum("DEV-1" in f[0] for _ in [0]) + sum("DEV-2" in f[0] for _ in [0]), 1)   # only the second active card queues
    def test_free_hands_not_for_someone_busy_or_asked_or_a_finished_temp(self):
        self.cards({"DEV-1": ("vera", None), "DEV-2": ("vera", None), "DEV-9": ("vic", None)})
        self.assertFalse([x for x in self.found() if x.startswith("Free hands")])           # vic has an active card (the nudge covers that)
        self.cards({"DEV-1": ("vera", None), "DEV-2": ("vera", None)})
        json.dump({"items": [{"id": "7", "kind": "request", "status": "open", "from": "dan", "to": "vic", "title": "x"}]}, open(f"{self.D}/requests.json", "w"))
        self.assertFalse([x for x in self.found() if x.startswith("Free hands")])           # a request waits for vic
        os.remove(f"{self.D}/requests.json")
        t = json.load(open(f"{self.H}/terms.json")); t["vic"]["status"] = "working"; self.terms(t)
        self.assertFalse([x for x in self.found() if x.startswith("Free hands")])           # vic is working
    def test_circular_wait(self):
        self.cards({"DEV-1": ("dan", "waiting for DEV-2 verdict"), "DEV-2": ("vera", "blocked on DEV-1 fix from dan"), "DEV-3": ("vic", "waiting for DEV-1")})
        f = [x for x in self.found() if x.startswith("Circular")]
        self.assertEqual(len(f), 1, f); self.assertIn("DEV-1 (Dan) -> DEV-2 (Vera) -> DEV-1 (Dan)", f[0])
        self.assertFalse([x for x in self.found() if x.startswith("Stalled")])               # cards in a loop are told as the loop
    def test_stalled_wait_on_a_teammate(self):
        self.cards({"DEV-1": ("dan", "Merged; waiting on main CI and Vera's recheck"), "DEV-2": ("dan", "the plan, with Vic's corrections, is with the client"),
                    "DEV-3": ("vic", "pending Léa moving it to Passed"), "DEV-4": ("vera", "paused until Dan is back"), "DEV-5": ("vic", "waiting for dan", 60)})
        f = [x for x in self.found() if x.startswith("Stalled")]
        self.assertEqual(len(f), 2, f)
        self.assertTrue(any("DEV-1 (Dan) waits on Vera (vera)" in x and "team-card pass DEV-1 vera --from dan" in x for x in f), f)
        self.assertTrue(any("DEV-3 (Vic) waits on you" in x for x in f), f)                 # the lead, by first name with an accent
    def test_wait_on_a_teammate_who_holds_a_card_for_it_is_a_chain(self):
        self.cards({"DEV-1": ("dan", "waiting on Vera, DEV-7"), "DEV-7": ("vera", "a customer answer")})
        self.assertFalse([x for x in self.found() if x.startswith("Stalled")])
    def test_approval_and_owner_waits_never(self):
        self.cards({"DEV-1": ("dan", f"waiting for vera and {OWNER}'s OK"), "DEV-2": ("dan", "waiting on vera", 7200, "approval"), "DEV-3": ("dan", "On hold, waiting for vera")})
        self.assertEqual(self.found(), [])
    def test_nobody_holds_local_board(self):
        os.makedirs(f"{self.D}/board")
        b = {"prefix": "DEV", "next": 9, "cards": {"DEV-1": {"type": "Task", "status": "In Progress", "summary": "one", "statusChanged": ago(7200)},
             "DEV-2": {"type": "Bug", "status": "Verification", "summary": "two", "statusChanged": ago(7200)}, "DEV-3": {"type": "Task", "status": "Discovery", "summary": "three", "statusChanged": ago(7200)},
             "DEV-4": {"type": "Epic", "status": "In Progress", "summary": "four", "statusChanged": ago(7200)}, "DEV-5": {"type": "Task", "status": "In Progress", "summary": "five", "statusChanged": ago(60)}}}
        json.dump(b, open(f"{self.D}/board/board.json", "w")); self.cards({"DEV-1": ("dan", "a customer answer")})
        self.assertFalse([x for x in self.found() if x.startswith("Nobody")])               # no localBoard in team.json: the board is not this floor's
        self.team["localBoard"] = {"prefix": "DEV"}; self.save_team()
        f = [x for x in self.found() if x.startswith("Nobody")]
        self.assertEqual(len(f), 1, f); self.assertIn("DEV-2 (Bug, Verification", f[0])
    def test_digest_once_a_day_per_item_and_capped(self):
        self.cards({"DEV-1": ("dan", None)}); self.verdict("DEV-1")
        self.once(); m = self.msgs(); self.assertEqual(len(m), 1, m); self.assertIn("1 new on Dev Team", m[0]); self.assertIn("- Verified, still open: DEV-1", m[0])
        self.once(); self.once(); self.assertEqual(len(self.msgs()), 1)                     # the same item is not told again
        self.cards({"DEV-1": ("dan", None), "DEV-2": ("dan", None)}); self.verdict("DEV-2")
        self.once(); m = self.msgs(); self.assertEqual(len(m), 2); self.assertIn("1 new", m[1]); self.assertIn("DEV-2", m[1]); self.assertIn("1 more still open", m[1])
        ev = [e for e in json.load(open(f"{self.D}/watch.json"))["events"] if e.get("kind") == "stuck"]
        self.assertEqual(len(ev), 2); self.assertEqual(ev[-1]["to"], "lea"); self.assertEqual(ev[-1]["cards"], [])
    def test_cap_per_day_and_time_between(self):
        self.cfg({"stuckMax": 2}); c = {}
        for i in range(1, 5):
            c[f"DEV-{i}"] = ("dan", None); self.cards(c); self.verdict(f"DEV-{i}"); self.once()
        self.assertEqual(len(self.msgs()), 2)                                                # stuckMax a day
        shutil.rmtree(f"{self.D}/evidence"); os.remove(f"{self.D}/watch.json"); os.remove(f"{self.H}/hc.log"); self.cfg({"repeatAfter": 1800}); c = {}
        for i in range(1, 4):
            c[f"DEV-{i}"] = ("dan", None); self.cards(c); self.verdict(f"DEV-{i}"); self.once()
        self.assertEqual(len(self.msgs()), 1)                                                # not closer together than repeatAfter
    def test_off_for_a_floor_paused_dry_and_hours(self):
        self.cards({"DEV-1": ("dan", None)}); self.verdict("DEV-1")
        self.cfg({"stuckOff": ["Dev Team"]}); self.assertEqual(self.found(), []); self.assertEqual(self.msgs(), [])
        self.cfg({"paused": ["Dev Team"]}); self.assertEqual(self.found(), []); self.assertEqual(self.msgs(), [])
        h = datetime.datetime.now().hour; self.cfg({"hours": [(h + 2) % 24, (h + 3) % 24]})
        self.assertEqual(len(self.found()), 1); self.assertEqual(self.msgs(), [])            # seen at night, told in the morning
        self.cfg({}); out = self.once("--dry"); self.assertIn("Verified, still open: DEV-1", out); self.assertEqual(self.msgs(), [])
        self.once(); self.assertEqual(len(self.msgs()), 1)
    def test_lead_not_running_nobody_is_told(self):
        self.cards({"DEV-1": ("dan", None)}); self.verdict("DEV-1")
        t = json.load(open(f"{self.H}/terms.json")); t.pop("lea"); self.terms(t)
        self.assertEqual(len(self.found()), 1); self.assertEqual(self.msgs(), [])
unittest.main()
