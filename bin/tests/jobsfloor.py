"""What the jobs-mode tests share: a jobs floor in a temporary HOME, a fake Herdr, a fake clock and fake transcripts.
Not a test itself. Nothing live is touched: the tools find `hc` under HOME (~/.local/bin/hc), and HOME is the test's.

  Jobs (a unittest.TestCase)   setUp builds ~/.omniloy-acme (team.json in jobs mode, RULES.md, jobs.db) and the fakes
    self.jobs(*a) / self.starter(*a) / self.worker(*a)   run a tool with the fake HOME and clock
    self.sql("...", *values)     rows as dicts, as a worker or the office would write and read the board
    self.add(label, **columns)   a job; self.job(id), self.runs(), self.questions(), self.notes(id)
    self.tick(seconds)           the clock moves (TEAM_JOBS_NOW)
    self.term(name, status, idle)  what Herdr reports for a terminal; self.gone(name): it is no longer there
    self.spend(run, usd)         the session's transcript says it has spent that much (at team-usage's list prices)
    self.runs_started() / self.typed(name) / self.calls(verb)   what the fake Herdr was asked to do
    self.requests() / self.ask(*a)   the requests For you shows (team-ask's store in the fake HOME), and team-ask itself
  Files in the fake HOME that change the fake Herdr: hc.down (it cannot be asked), hc.norun (nothing starts), hc.nokill
  (nothing ends), hc.status (the status a new terminal reports; "working" without it).
"""
import datetime, importlib.machinery, importlib.util, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = f"{ROOT}/bin"

HC = r'''#!/usr/bin/env python3
import json, os, sys
H = os.environ["HOME"]; a = sys.argv[1:]; f = f"{H}/terms.json"
st = json.load(open(f)) if os.path.exists(f) else {}
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
if os.path.exists(f"{H}/hc.down"): print("no server", file=sys.stderr); sys.exit(1)   # Herdr cannot be asked
words = [x for x in a[1:] if not x.startswith("--")]
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, **v} for n, v in st.items() if "--all" in a or v.get("state") == "live"]}))
elif a[:1] == ["get"]: print(json.dumps(st.get(words[0]) or {"error": {"kind": "not_found"}}))
elif a[:1] == ["kill"]:
    if words[0] in st and not os.path.exists(f"{H}/hc.nokill"): st[words[0]]["state"] = "finished"
elif a[:1] == ["rm"]:
    if st.get(words[0], {}).get("state") == "finished": st.pop(words[0])
elif a[:1] == ["send"]:
    t = st.get(words[0]); s = (t or {}).get("status"); s = s.get("state") if isinstance(s, dict) else s
    kind = "not_found" if not t or t.get("state") != "live" else "blocked" if s == "blocked" else ""
    if kind: print(json.dumps({"ok": False, "error": {"kind": kind}})); sys.exit(1)
    open(f"{H}/sent.log", "a").write(json.dumps({"to": words[0], "text": a[-1]}) + "\n"); print(json.dumps({"ok": True}))
elif a[:1] == ["run"]:
    if os.path.exists(f"{H}/hc.norun"): print("cannot start it", file=sys.stderr); sys.exit(1)
    i = a.index("--")
    st[a[a.index("--name") + 1]] = {"state": "live", "argv": a[i + 1:], "opts": a[1:i], "cwd": a[a.index("--cwd") + 1],
                                    "status": {"state": open(f"{H}/hc.status").read().strip() if os.path.exists(f"{H}/hc.status") else "working"},
                                    "status_ms": 0, "created_ms": 0}
if a[:1] in (["kill"], ["rm"], ["run"]): json.dump(st, open(f, "w"))
'''
RULES = "# House rules\n\nOnly __OWNER__ merges. THE-RULES-MARKER\n"
START = "2026-03-02T10:00:00"   # a Monday morning; the lead's restart time is long past


def put(path, text, mode=None):
    with open(path, "w", encoding="utf-8") as f: f.write(text if isinstance(text, str) else json.dumps(text))
    if mode: os.chmod(path, mode)
def get(path, dflt=None):
    try:
        with open(path, encoding="utf-8") as f: return json.load(f)
    except FileNotFoundError: return dflt
def lines(path):
    try:
        with open(path, encoding="utf-8") as f: return [json.loads(l) for l in f if l.strip()]
    except FileNotFoundError: return []
def tool(name):
    l = importlib.machinery.SourceFileLoader(name.replace("-", "_") + "_under_test", f"{BIN}/{name}")
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m


class Jobs(unittest.TestCase):
    KEY = "acme"
    def setUp(self):
        self.T = tempfile.mkdtemp(prefix="jobs-"); self.H = H = f"{self.T}/home"; self.D = f"{H}/.omniloy-{self.KEY}"
        os.makedirs(f"{H}/.local/bin"); os.makedirs(self.D); os.makedirs(f"{H}/.omniloy-team")
        put(f"{H}/.local/bin/hc", HC, 0o755)
        # two Claude accounts, each a wrapper that keeps its conversations in a folder of the test; and a CLI that is not Claude
        self.cc, self.cc2 = f"{self.T}/cc", f"{self.T}/cc-b"
        for exe, cfg in (("claude", self.cc), ("claude-b", self.cc2)):
            put(f"{self.T}/{exe}", f'#!/bin/sh\nCLAUDE_CONFIG_DIR="{cfg}" exec true\n', 0o755); os.makedirs(f"{cfg}/projects")
        put(f"{self.T}/codex", "#!/bin/sh\n", 0o755)
        self.team = {"name": "Acme", "lead": "lea", "tabPrefix": "acme-", "mode": "jobs", "shape": "person",
                     "jobs": {"ceiling": 12, "dailyBudgetUsd": 150, "leadRestartAt": "",
                              "defaults": {"time_limit_s": 7200, "runtime": "claude", "model": "", "effort": ""},
                              "check": {"time_limit_s": 3600, "runtime": "claude", "model": "", "effort": ""}},
                     "runtimes": {"claude": {"argv": [f"{self.T}/claude", "--agent", "{slug}"]},
                                  "claude-b": {"argv": [f"{self.T}/claude-b", "--agent", "{slug}"]},
                                  "codex": {"argv": [f"{self.T}/codex", "-C", "{teamDir}"], "promptFromFile": True},
                                  "typed": {"argv": [f"{self.T}/codex"], "promptFromFile": True, "firstMessage": "type"}},
                     "personas": [{"name": "Lea Lead", "herdrName": "lea", "slug": "lea-lead", "runtime": "claude"}]}
        self.save_team()
        put(f"{H}/.omniloy-team/floors.json", [{"name": "Acme", "port": 4390, "dir": f".omniloy-{self.KEY}"}])
        put(f"{self.D}/RULES.md", RULES)
        self.clock = datetime.datetime.fromisoformat(START)
        self.env = {**os.environ, "HOME": H, "PYTHONDONTWRITEBYTECODE": "1", "PATH": f"{H}/.local/bin:/usr/bin:/bin",
                    "TEAM_USER_PATH": ""}   # the owner's own shell is not asked for its PATH (teamlib.user_path)
        for k in ("TEAM_DIR", "CLAUDE_CONFIG_DIR", "HC_TERMINAL_ID", "AGENT_OFFICE_REPO"): self.env.pop(k, None)
        r = self.jobs("init", "--floor", self.D); self.assertEqual(r.returncode, 0, r.stderr)
    def tearDown(self): shutil.rmtree(self.T, ignore_errors=True)

    # ---- the tools
    def save_team(self): put(f"{self.D}/team.json", self.team)
    def run_(self, name, *a, ok=None, cwd=None, env=None):
        r = subprocess.run([sys.executable, f"{BIN}/{name}", *a], env={**self.env, "TEAM_JOBS_NOW": self.clock.isoformat(timespec="seconds"), **(env or {})},
                           capture_output=True, text=True, timeout=120, cwd=cwd or self.T)
        if ok is True: self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        if ok is False: self.assertNotEqual(r.returncode, 0, r.stdout)
        return r
    def jobs(self, *a, **k): return self.run_("team-jobs", *a, **k)
    def worker(self, *a, **k): return self.run_("team-worker", *a, **k)
    def starter(self, *a, **k): return self.run_("team-starter", *a, **k)
    def once(self, *a):
        """One pass of the starter; what it printed."""
        r = self.starter("once", *a, ok=True); self.assertNotIn("the pass failed", r.stdout, r.stdout); return r.stdout
    def tick(self, seconds): self.clock += datetime.timedelta(seconds=seconds)
    def at(self, back=0): return (self.clock - datetime.timedelta(seconds=back)).isoformat(timespec="seconds")

    # ---- the board
    def sql(self, q, *values):
        r = self.jobs("sql", "--floor", self.D, "--json", q, *[str(v) for v in values], ok=True)
        return json.loads(r.stdout)
    def add(self, label="fix login", **c):
        c = {"goal": "Users land on the dashboard after signing in", "why": "Today they land on a blank page and write to support",
             "done_when": "Signing in opens the dashboard\nThe blank page is gone", "created_at": self.at(), "created_by": "lea", **c, "label": label}
        cols = list(c); db = sqlite3.connect(f"{self.D}/jobs.db", timeout=30)
        i = db.execute(f"INSERT INTO jobs({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", [c[k] for k in cols]).lastrowid
        db.commit(); db.close(); return i
    def job(self, i): return self.sql("SELECT * FROM jobs WHERE id = :1", i)[0]
    def state(self, i): return self.job(i)["state"]
    def runs(self, job=None): return self.sql("SELECT * FROM runs WHERE :1 = '' OR job = :1 ORDER BY id", "" if job is None else job)
    def questions(self, job, open_only=False): return self.sql("SELECT * FROM questions WHERE job = :1" + (" AND answer IS NULL" if open_only else "") + " ORDER BY id", job)
    def notes(self, job): return [n["text"] for n in self.sql("SELECT text FROM notes WHERE job = :1 ORDER BY id", job)]
    def problems(self): return [p["text"] for p in self.sql("SELECT text FROM problems ORDER BY id")]
    def answer(self, qid, text, by="owner"):
        """What the office does when the owner answers."""
        self.sql("UPDATE questions SET answer = :1, answered_at = now(), answered_by = :2 WHERE id = :3", text, by, qid)
    def name(self, job): return f"j{job}-{self.KEY}"

    # ---- the fake Herdr
    def terms(self): return get(f"{self.H}/terms.json", {})
    def save_terms(self, t): put(f"{self.H}/terms.json", t)
    def term(self, name, status="idle", idle=0, **more):
        """Herdr's report for a terminal: its status, and for how long (against the test's clock)."""
        t = self.terms(); x = t.setdefault(name, {"state": "live", "argv": [], "created_ms": 0})
        x.update(state="live", status={"state": status} if status else None, status_ms=int((self.clock.timestamp() - idle) * 1000), **more); self.save_terms(t)
    def gone(self, name): t = self.terms(); t.pop(name, None); self.save_terms(t)
    def live(self, name): return self.terms().get(name, {}).get("state") == "live"
    def calls(self, verb=None):
        return [a for a in lines(f"{self.H}/hc.log") if verb is None or a[:1] == [verb]]
    def runs_started(self):
        """{terminal name: the command after `--`} of every `hc run`."""
        return {a[a.index("--name") + 1]: a[a.index("--") + 1:] for a in self.calls("run")}
    def typed(self, to=None):
        return [x["text"] for x in lines(f"{self.H}/sent.log") if to is None or x["to"] == to]
    def temps(self): return get(f"{self.D}/temps.json", [])
    # ---- the requests everyone's For you shows (team-ask's store)
    def requests(self): return (get(f"{self.H}/.omniloy-team/requests.json", {}) or {}).get("items", [])
    def ask(self, *a, **k): return self.run_("team-ask", *a, **k)

    # ---- transcripts
    def spend(self, run, usd, cfg=None, helper=0.0):
        """Write the run's Claude transcript so that it has spent `usd` (plus `helper` in a subagent's own file)."""
        U = tool("team-usage"); model = "claude-opus-5-5"; out_price = U.PRICES[model][1]
        d = f"{cfg or self.cc}/projects/" + re.sub(r"[^A-Za-z0-9]", "-", self.D); os.makedirs(d, exist_ok=True)
        def line(i, dollars): return json.dumps({"type": "assistant", "timestamp": self.at(), "message": {"id": f"msg_{i}", "model": model, "usage": {"output_tokens": int(round(dollars / out_price * 1e6))}}}) + "\n"
        put(f"{d}/{run['session']}.jsonl", '{"type":"user"}\n' + line(1, usd) + line(1, usd))   # the same answer twice: counted once
        if helper:
            os.makedirs(f"{d}/{run['session']}/subagents", exist_ok=True)
            put(f"{d}/{run['session']}/subagents/agent-a1.jsonl", line(2, helper))
