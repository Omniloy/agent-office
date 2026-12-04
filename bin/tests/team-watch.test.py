#!/usr/bin/env python3
"""team-watch with a fake HOME and a fake Herdr: who is caught, who is told, and when.

  - the conversation moved in the last activeWithin seconds: working, whatever Herdr says
  - a background subagent still running (no completion notice, its transcript recent): working
  - a card taken in the last graceAfter seconds is not counted
  - the first nudge goes to the person, the second to their lead, then nothing (maxPings per card a day), also
    across a busy spell in between (the ledger is per person and card, not per stall)
  - a job running under them (Claude says "shell"), Claude saying busy, or a job waiting in a team-queue: working
  - __OWNER__ gets a note only after the lead was told and ownerAfter passed with no sign of work
  - lead check-in: the lead is told once per idle spell (who, how long, the cards, the last line, the three asks),
    again only after a new spell and at most maxPings a day; never for someone waiting, never when off, never for
    the lead themself, not outside watch hours (and then still due in the morning); on by default
Nothing live is touched: HOME, hc and team-ask are fakes in a temporary folder."""
import json, os, subprocess, sys, tempfile, time, unittest, datetime, shutil, re
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WATCH = f"{ROOT}/bin/team-watch"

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
ASK = '#!/bin/sh\necho "$@" >> "$HOME/ask.log"\n'


class Watch(unittest.TestCase):
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="watch-"); self.H = f"{self.T}/home"; H = self.H
        os.makedirs(f"{H}/.local/bin"); os.makedirs(f"{H}/.omniloy-team")
        for name, body in (("hc", HC), ("team-ask", ASK)):
            open(f"{H}/.local/bin/{name}", "w").write(body); os.chmod(f"{H}/.local/bin/{name}", 0o755)
        # a "claude" wrapper that keeps its conversations in a folder of the test
        self.cc = f"{self.T}/cc"; open(f"{self.T}/claude", "w").write(f'#!/bin/sh\nCLAUDE_CONFIG_DIR="{self.cc}" exec true\n')
        team = {"name": "Dev Team", "lead": "lea", "tabPrefix": "team-",
                "runtimes": {"claude": {"argv": [f"{self.T}/claude", "--agent", "{slug}"]}},
                "personas": [{"name": "Lea Lead", "herdrName": "lea", "slug": "lea-lead", "runtime": "claude"},
                             {"name": "Dan Dev", "herdrName": "dan", "slug": "dan-dev", "runtime": "claude"}]}
        json.dump(team, open(f"{H}/.omniloy-team/team.json", "w"))
        self.cfg({})
        self.card("DEV-1", "dan", age=3600)
        old = (time.time() - 900) * 1000
        self.terms({"lea": {"status": "idle", "turn": 3, "status_ms": old}, "dan": {"status": "idle", "turn": 5, "status_ms": old}})
        # Dan's conversation, last written an hour ago
        self.proj = f"{self.cc}/projects/" + re.sub(r"[^A-Za-z0-9]", "-", f"{H}/.omniloy-team")
        os.makedirs(self.proj); self.sid = "11111111-2222-3333-4444-555555555555"; self.tr = f"{self.proj}/{self.sid}.jsonl"
        open(self.tr, "w").write('{"type":"user","agentSetting":"dan-dev"}\n'); self.age(self.tr, 3600)

        self.session("dan", "idle")

    def tearDown(self):
        import signal
        for p in self.procs.values():
            try: os.killpg(p.pid, signal.SIGKILL)
            except Exception: p.kill()
            p.wait()
        shutil.rmtree(self.T, ignore_errors=True)
    def proc(self, name, cmd=("sleep", "600")):
        """The process Herdr reports for `name` (a real one: team-activity looks at what runs under it)."""
        if name in self.procs: self.procs[name].kill()
        self.procs[name] = subprocess.Popen(list(cmd), env={**os.environ, "HOME": self.H}, start_new_session=True); return self.procs[name].pid
    def session(self, name, status):
        """Claude Code's record of the session in that terminal: <config>/sessions/<pid>.json."""
        os.makedirs(f"{self.cc}/sessions", exist_ok=True)
        json.dump({"pid": self.pids[name], "sessionId": self.sid if name == "dan" else "0" * 36, "cwd": f"{self.H}/.omniloy-team", "status": status},
                  open(f"{self.cc}/sessions/{self.pids[name]}.json", "w"))

    def cfg(self, extra):
        json.dump({"repeatAfter": 0, "hours": None, "quiet": False, "leadCheckIn": False, **extra}, open(f"{self.H}/.omniloy-team/watch-config.json", "w"))
    def terms(self, t):
        if not hasattr(self, "procs"): self.procs, self.pids = {}, {}
        for n, v in t.items():
            if n not in self.pids: self.pids[n] = self.proc(n)
            v["pid"] = self.pids[n]
        json.dump(t, open(f"{self.H}/terms.json", "w"))
    def run_under(self, name, shell):
        """`name`'s terminal now runs `shell` (its jobs are what runs under it)."""
        self.pids[name] = self.proc(name, ("/bin/sh", "-c", shell + "; :"))
        t = json.load(open(f"{self.H}/terms.json")); t[name]["pid"] = self.pids[name]; json.dump(t, open(f"{self.H}/terms.json", "w"))
        self.session(name, "shell"); time.sleep(0.4)
    def card(self, key, owner, age):
        since = (datetime.datetime.now() - datetime.timedelta(seconds=age)).isoformat(timespec="seconds")
        json.dump({key: {"owner": owner, "team": "Dev Team", "since": since, "title": "t", "waiting": None}}, open(f"{self.H}/.omniloy-team/cards.json", "w"))
    def age(self, f, secs): t = time.time() - secs; os.utime(f, (t, t))
    def once(self):
        r = subprocess.run([sys.executable, WATCH, "once"], capture_output=True, text=True, env={**os.environ, "HOME": self.H}, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout
    def sends(self):
        try: lines = open(f"{self.H}/hc.log").read().splitlines()
        except FileNotFoundError: return []
        out = []
        for l in lines:
            a = json.loads(l)
            if a[:1] == ["send"]: out.append(next(x for x in a[1:] if not x.startswith("-")))
        return out
    def state(self): return json.load(open(f"{self.H}/.omniloy-team/watch.json"))
    def msgs(self, to):
        """The texts typed into `to`'s terminal."""
        try: lines = open(f"{self.H}/hc.log").read().splitlines()
        except FileNotFoundError: return []
        out = []
        for l in lines:
            a = json.loads(l)
            if a[:1] == ["send"] and next(x for x in a[1:] if not x.startswith("-")) == to: out.append(a[-1])
        return out
    def checkins(self): return [m for m in self.msgs("lea") if m.startswith("Watchdog check-in:")]
    def mark(self, key, waiting):
        c = json.load(open(f"{self.H}/.omniloy-team/cards.json")); c[key]["waiting"] = waiting
        json.dump(c, open(f"{self.H}/.omniloy-team/cards.json", "w"))

    def test_lead_checkin_once_per_idle_spell(self):
        self.cfg({"leadCheckIn": True, "leadCheckInAfter": 600, "repeatAfter": 86400})
        os.makedirs(f"{self.H}/.omniloy-team/memory")
        open(self.tr, "a").write(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": "Plan done.\nWaiting for the CI run on DEV-1."}]}}) + "\n")
        self.age(self.tr, 3600)
        self.once()
        self.assertEqual(self.sends(), ["dan", "lea"], "the person's own nudge, and the lead's check-in")
        ci = self.checkins(); self.assertEqual(len(ci), 1, self.msgs("lea")); m = ci[0]
        for want in ("Dan (dan) has been idle for 15 min", 'DEV-1 "t"', 'The last thing they wrote: "Waiting for the CI run on DEV-1."',
                     "really blocked, or only waiting or already done", "give them the next thing to work on", "or tell them to stop",
                     "team-card pass KEY dan --from lea", "team-card wait KEY --as dan", "team-ask request --from dan", "team-card mine dan",
                     "~/.omniloy-team/memory/dan-dev.md", "How things work here", "hc send dan"):
            self.assertIn(want, m.replace(self.H, "~"))
        self.assertNotIn('.".', m)
        ev = [e for e in self.state()["events"] if e.get("kind") == "checkin"]
        self.assertEqual(len(ev), 1); self.assertEqual((ev[0]["agent"], ev[0]["to"], ev[0]["cards"]), ("dan", "lea", ["DEV-1"]))
        self.assertIn("asked to check in", ev[0]["text"])
        self.once(); self.once()
        self.assertEqual(len(self.checkins()), 1, "once per idle spell")
        open(self.tr, "a").write('{"type":"assistant"}\n'); self.once()   # works again
        self.assertEqual(self.state()["agents"]["dan"]["status"], "working")
        self.age(self.tr, 900); self.once()   # a new idle spell, 15 min long
        self.assertEqual(len(self.checkins()), 2, "a new spell, a new check-in")
        open(self.tr, "a").write('{"type":"assistant"}\n'); self.once(); self.age(self.tr, 900); self.once()
        self.assertEqual(len(self.checkins()), 2, "at most maxPings (2) check-ins a day")

    def test_lead_checkin_waits_for_leadCheckInAfter(self):
        self.cfg({"leadCheckIn": True, "leadCheckInAfter": 1800})
        self.once(); self.assertEqual(self.checkins(), [], "15 min idle, the check-in is at 30")
        st = self.state(); st["agents"]["dan"]["idleSince"] = time.time() - 2000; json.dump(st, open(f"{self.H}/.omniloy-team/watch.json", "w"))
        self.terms({"lea": {"status": "idle", "turn": 3, "status_ms": (time.time() - 900) * 1000}, "dan": {"status": "idle", "turn": 5, "status_ms": (time.time() - 2000) * 1000}})
        self.once(); self.assertEqual(len(self.checkins()), 1)
        self.assertIn("idle for 33 min", self.checkins()[0])

    def test_no_checkin_for_someone_waiting(self):
        self.cfg({"leadCheckIn": True})
        for w in ({"on": "the client", "kind": "wait"}, {"on": "PR links", "kind": "approval"}):
            self.mark("DEV-1", w); self.once()
        self.assertEqual((self.msgs("dan"), self.checkins()), ([], []), "a card marked waiting or approval: no nudge, no check-in (the lead hears only the whole-floor-parked note)")
        self.mark("DEV-1", None)
        json.dump({"items": [{"id": 1, "status": "open", "kind": "request", "from": "dan", "to": "__OWNER_ID__", "text": "q"}]}, open(f"{self.H}/.omniloy-team/requests.json", "w"))
        self.once(); self.assertEqual((self.msgs("dan"), self.checkins()), ([], []), "an open request to the owner: waiting on him")

    def test_no_checkin_when_off(self):
        self.cfg({"leadCheckIn": False})
        self.once(); self.once()
        self.assertEqual(self.sends(), ["dan", "lea"]); self.assertEqual(self.checkins(), [], "only the usual nudges")
        self.assertFalse([e for e in self.state()["events"] if e.get("kind") == "checkin"])

    def test_on_by_default(self):
        json.dump({"repeatAfter": 86400, "hours": None, "quiet": False}, open(f"{self.H}/.omniloy-team/watch-config.json", "w"))
        self.once(); self.assertEqual(len(self.checkins()), 1)

    def test_no_checkin_about_the_lead(self):
        self.cfg({"leadCheckIn": True})
        self.card("DEV-1", "lea", age=3600)
        self.once(); self.once()
        self.assertEqual(self.sends(), ["lea", "lea"], "the lead is nudged herself")
        self.assertEqual(self.checkins(), [], "no check-in about the lead")

    def test_no_checkin_outside_watch_hours_then_in_the_morning(self):
        h = datetime.datetime.now().hour
        self.cfg({"leadCheckIn": True, "hours": [(h + 1) % 24, (h + 2) % 24]})
        self.once(); self.assertEqual(self.sends(), [], "night: nobody is messaged")
        self.cfg({"leadCheckIn": True, "repeatAfter": 86400}); self.once()
        self.assertEqual(len(self.checkins()), 1, "still due once the hours allow it")

    def test_person_first_then_lead_then_nothing(self):
        self.once(); self.assertEqual(self.sends(), ["dan"], "the first nudge goes to the person")
        self.once(); self.assertEqual(self.sends(), ["dan", "lea"], "the second goes to the lead")
        self.once(); self.assertEqual(self.sends(), ["dan", "lea"], "maxPings (2) for that card today: no third")

    def test_ledger_survives_a_busy_spell(self):
        self.once(); self.once()
        self.assertEqual(len(self.sends()), 2)
        open(self.tr, "a").write('{"type":"assistant"}\n')   # a turn of work: the conversation moves
        self.once(); self.assertEqual(self.state()["agents"]["dan"]["status"], "working")
        self.age(self.tr, 3600); self.once()
        self.assertEqual(len(self.sends()), 2, "the count is per person and card for a day, not per stop")

    def test_conversation_moving_is_working(self):
        open(self.tr, "a").write('{"type":"assistant"}\n')   # written just now
        out = self.once()
        self.assertEqual(self.sends(), [], out)
        a = self.state()["agents"]["dan"]
        self.assertEqual(a["status"], "working"); self.assertIn("conversation", a["busy"])

    def test_background_subagent_is_working(self):
        sub = f"{self.proj}/{self.sid}/subagents"; os.makedirs(sub)
        json.dump({"agentType": "mx-worker", "requestShape": "background"}, open(f"{sub}/agent-abc123.meta.json", "w"))
        open(f"{sub}/agent-abc123.jsonl", "w").write("{}\n"); self.age(f"{sub}/agent-abc123.jsonl", 600)   # wrote 10 min ago: a long tool call
        self.once(); self.assertEqual(self.sends(), [])
        self.assertIn("helper", self.state()["agents"]["dan"]["busy"])
        # it finished: the completion notice is in the conversation (written long ago here); idle counts from its last write
        open(self.tr, "a").write('{"type":"user","content":"<task-notification><task-id>abc123</task-id><status>completed</status>"}\n'); self.age(self.tr, 3600)
        self.once(); self.assertEqual(self.sends(), ["dan"])

    def test_old_or_foreground_subagent_does_not_count(self):
        sub = f"{self.proj}/{self.sid}/subagents"; os.makedirs(sub)
        json.dump({"requestShape": "background"}, open(f"{sub}/agent-old.meta.json", "w"))
        open(f"{sub}/agent-old.jsonl", "w").write("{}\n"); self.age(f"{sub}/agent-old.jsonl", 7200)   # silent for 2 h: died with a restart
        json.dump({"requestShape": "foreground"}, open(f"{sub}/agent-fg.meta.json", "w"))
        open(f"{sub}/agent-fg.jsonl", "w").write("{}\n")
        self.once(); self.assertEqual(self.sends(), ["dan"])

    def test_fresh_card_has_grace(self):
        self.card("DEV-1", "dan", age=60)   # passed to Dan a minute ago
        self.once(); self.assertEqual(self.sends(), [])
        self.card("DEV-1", "dan", age=400)   # past graceAfter (5 min)
        self.once(); self.assertEqual(self.sends(), ["dan"])

    def test_owner_only_after_lead_and_ownerAfter(self):
        self.cfg({"ownerAfter": 3600})
        self.once(); self.once(); self.once()
        self.assertFalse(os.path.exists(f"{self.H}/ask.log"), "15 min idle: the owner is not told yet")
        self.terms({"lea": {"status": "idle", "turn": 3, "status_ms": (time.time() - 900) * 1000},
                    "dan": {"status": "idle", "turn": 5, "status_ms": (time.time() - 4000) * 1000}})
        st = self.state(); st["agents"]["dan"]["idleSince"] = time.time() - 4000; json.dump(st, open(f"{self.H}/.omniloy-team/watch.json", "w"))
        self.once(); self.once()
        notes = open(f"{self.H}/ask.log").read().splitlines()
        self.assertEqual(len(notes), 1, "one note, once"); self.assertIn("Dan has done nothing", notes[0])

    def test_claude_busy_is_working(self):
        self.session("dan", "busy")
        self.once(); self.assertEqual(self.sends(), [])
        self.assertEqual(self.state()["agents"]["dan"]["work"], "thinking")

    def test_a_job_running_under_them_is_working(self):
        self.run_under("dan", "sleep 30")   # a timer, a build: their turn is over, their job is not
        self.once(); self.assertEqual(self.sends(), [])
        self.assertEqual(self.state()["agents"]["dan"]["work"], "running")

    def test_waiting_in_a_queue_is_working(self):
        Q = [sys.executable, f"{ROOT}/bin/team-queue"]; env = {**os.environ, "HOME": self.H}
        subprocess.run(Q + ["create", "gpu", "--title", "GPU", "--why", "one GPU"], env=env, check=True, capture_output=True)
        holder = subprocess.Popen(Q + ["run", "gpu", "--", "sleep", "30"], env=env, start_new_session=True); self.procs["holder"] = holder; time.sleep(1)
        self.run_under("dan", f"{sys.executable} {ROOT}/bin/team-queue run gpu --label dan-job -- true"); time.sleep(1)
        self.once(); self.assertEqual(self.sends(), [])
        a = self.state()["agents"]["dan"]
        self.assertEqual(a["work"], "queued"); self.assertIn("In line for GPU", a["busy"])

    def test_in_line_wins_over_other_jobs(self):
        Q = [sys.executable, f"{ROOT}/bin/team-queue"]; env = {**os.environ, "HOME": self.H}
        subprocess.run(Q + ["create", "gpu", "--title", "GPU", "--why", "one GPU"], env=env, check=True, capture_output=True)
        holder = subprocess.Popen(Q + ["run", "gpu", "--", "sleep", "30"], env=env, start_new_session=True); self.procs["holder"] = holder; time.sleep(1)
        self.run_under("dan", f"sleep 30 & {sys.executable} {ROOT}/bin/team-queue run gpu --label dan-job -- true"); time.sleep(1)
        self.once(); a = self.state()["agents"]["dan"]
        self.assertEqual(a["work"], "queued", "they stand in the line, which is what the queue really is"); self.assertIn("other job", a["busy"])

    def test_working_status_wins(self):
        self.terms({"lea": {"status": "idle", "turn": 3}, "dan": {"status": "working", "turn": 6}})
        self.once(); self.assertEqual(self.sends(), [])


class Defaults(unittest.TestCase):
    def test_office_popup_defaults_match_the_watchdog(self):
        import ast
        src = open(WATCH).read()
        DEF = ast.literal_eval(re.search(r"^DEF = (\{.*?\})$", src, re.S | re.M).group(1).replace("6 * 3600", "21600"))
        js = open(f"{ROOT}/offices/team-office/server.mjs").read()
        block = re.search(r"const WATCH_FIELDS = \{(.*?)\n\};", js, re.S).group(1)
        office = {k: int(v) for k, v in re.findall(r"(\w+): \{ def: (\d+),", block)}
        self.assertTrue(office)
        for k, v in office.items(): self.assertEqual(DEF.get(k), v, k)


if __name__ == "__main__":
    unittest.main()
