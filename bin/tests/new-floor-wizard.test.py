#!/usr/bin/env python3
"""The new-floor wizard, in all three places, with a fake HOME and free ports (never the office's 4317-4322 or 4340):
  questions   setup/new-floor-questions.json is one valid definition the builder, the hub, the installer and Zeus's
              handbook agree on (order, kinds, layouts, mstack's credit links), and the page hardcodes none of it
  suggest     --suggest-llm with a fake `claude`: a good answer is used and passes the spec validation; no claude, a
              failure, a timeout, not JSON, a bad shape or a clashing name each give the rule-based suggestion
  builder     layout and focus are validated, and land in the registry entry, team.json and PROTOCOL.md
  hub         /api/floors/questions, suggest (rules at once; llm as a job that falls back), plan (preview + a confirm
              token only when it would build), create (refused without the token, with another spec's token, with a
              used one; with the right one, a job running the builder on that exact spec with --apply --start)
  installer   setup/install.py --new-floor with scripted answers: a "no" builds nothing; a "yes" builds the floor
Run: python3 bin/tests/new-floor-wizard.test.py"""
import glob, json, os, re, shutil, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error
import importlib.machinery, importlib.util, warnings
warnings.simplefilter("ignore", ResourceWarning)   # the builder, loaded as a module, opens files the short way
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOOL, INSTALL, APP = f"{ROOT}/bin/office-new-floor", f"{ROOT}/setup/install.py", f"{ROOT}/offices/team-office"
QFILE = f"{ROOT}/setup/new-floor-questions.json"
OFFICE_PORTS = set(range(4317, 4323)) | {4340}

def module(name, f):
    l = importlib.machinery.SourceFileLoader(name, f); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m
def wj(f, v):
    with open(f, "w", encoding="utf-8") as fh: json.dump(v, fh)
def wt(f, t):
    with open(f, "w", encoding="utf-8") as fh: fh.write(t)
def rj(f):
    with open(f, encoding="utf-8") as fh: return json.load(fh)
def rt(f):
    with open(f, encoding="utf-8") as fh: return fh.read()
def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if p not in OFFICE_PORTS and p <= 64535: return p   # the builder takes 1024 to 64535; the system hands out up to 65535

GOOD = {"name": "Whiteboard Lab", "protocolFocus": "Every experiment starts with a written hypothesis.\nDone means a report with numbers.",
        "people": [{"name": "Miriam Okafor", "role": "Research lead"}, {"name": "Theo Lindqvist", "role": "Research engineer"},
                   {"name": "Priya Raman", "role": "Evaluation"}, {"name": "Felix Moreau", "role": "Infrastructure"}]}
# a fake `claude`: what it does is read from $HOME/claude-mode (good, fenced, garbage, fail, slow, clash, shape)
FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys, time
mode = open(os.path.expanduser("~/claude-mode")).read().strip()
open(os.path.expanduser("~/claude-args"), "w").write(json.dumps(sys.argv[1:]))
good = json.loads(os.environ["FAKE_GOOD"])
if mode == "good": print(json.dumps({"type": "result", "result": "", "structured_output": good}))
elif mode == "fenced": print(json.dumps({"type": "result", "result": "Here it is:\n```json\n" + json.dumps(good) + "\n```"}))
elif mode == "garbage": print("I would suggest a nice team!")
elif mode == "fail": print("not logged in", file=sys.stderr); sys.exit(1)
elif mode == "slow": time.sleep(5); print(json.dumps({"structured_output": good}))
elif mode == "clash": g = dict(good); g["people"] = [{"name": "Lucia Romero", "role": "Research lead"}] + good["people"][1:]; print(json.dumps({"structured_output": g}))
elif mode == "shape": print(json.dumps({"structured_output": {"name": "X", "people": [{"name": "R2D2", "role": "Lead"}], "protocolFocus": ""}}))
'''

class Base(unittest.TestCase):
    def setUp(self):
        self.H = H = tempfile.mkdtemp(prefix="nfwizard-test-"); self.addCleanup(shutil.rmtree, H, True)
        for d in (".omniloy-office", ".omniloy-team", ".omniloy-biz", ".local/bin", "fakebin"): os.makedirs(f"{H}/{d}")
        wj(f"{H}/.omniloy-office/install.json", {"owner": {"name": "Owner", "id": "owner"}, "language": "English", "runtimes": ["claude", "codex"], "repo": ROOT})
        wj(f"{H}/.omniloy-team/team.json", {"personas": [{"herdrName": "lucia", "slug": "lucia-product", "name": "Lucía Romero"}], "lead": "lucia",
                   "jira": {"site": "https://example.atlassian.net", "email": "someone@example.com"}, "localBoard": {"prefix": "DEV"}})
        wj(f"{H}/.omniloy-biz/team.json", {"personas": [{"herdrName": "irene"}]})
        wt(f"{H}/fakebin/claude", FAKE_CLAUDE); os.chmod(f"{H}/fakebin/claude", 0o755)
        self.mode("good")
        self.env = {**os.environ, "HOME": H, "OFFICE_CLAUDE": f"{H}/fakebin/claude", "OFFICE_SUGGEST_TIMEOUT": "2", "FAKE_GOOD": json.dumps(GOOD),
                    "PYTHONPYCACHEPREFIX": os.environ.get("PYTHONPYCACHEPREFIX") or f"{tempfile.gettempdir()}/nfwizard-pyc"}
    def mode(self, m): wt(f"{self.H}/claude-mode", m)
    def tool(self, *a, stdin=None, env=None):
        r = subprocess.run([sys.executable, TOOL, *a], capture_output=True, text=True, input=stdin, env={**self.env, **(env or {})})
        return r.returncode, r.stdout, r.stderr

class Questions(unittest.TestCase):
    ORDER = ["purpose", "name", "vibe", "kind", "mode", "shape", "people", "layout", "mstack", "cards", "color", "props", "machine"]
    def setUp(self): self.Q = rj(QFILE); self.B = module("nf_q", TOOL)
    def test_shape_and_order(self):
        qs = self.Q["questions"]; self.assertEqual([q["id"] for q in qs], self.ORDER)
        for q in qs:
            for k in ("id", "field", "type", "ask", "help"): self.assertTrue(isinstance(q.get(k), str) and q[k], (q["id"], k))
            self.assertIn(q["type"], ("text", "longtext", "choice", "people", "bool", "cards", "color", "props", "machine"), q["id"])
            self.assertEqual(q["field"], q["id"]); self.assertIsInstance(q.get("required"), bool, q["id"])
            if q["type"] in ("choice", "cards"):
                for o in q["options"]: self.assertTrue(o.get("value") and o.get("label"), (q["id"], o))
        by = {q["id"]: q for q in qs}
        self.assertEqual([o["value"] for o in by["kind"]["options"]], list(self.B.KINDS))
        self.assertEqual([o["value"] for o in by["layout"]["options"]], self.B.layouts(ROOT))
        for o in by["layout"]["options"]: self.assertTrue(1 <= o["min"] <= o["max"] <= 8, o)
        for n in range(1, 9): self.assertIn(self.B.layout_for(n), self.B.layouts(ROOT))
        self.assertEqual([o["value"] for o in by["cards"]["options"]], ["localBoard", "jira"]); self.assertIn("same Jira site as the Dev floor", by["cards"]["help"])
        for c in by["color"]["options"]: self.assertRegex(c, r"^#[0-9a-f]{6}$")
        self.assertEqual((by["people"]["min"], by["people"]["max"]), (1, 8)); self.assertIn("runtime", by["people"]["help"])
    def test_mstack_credit_as_docs_mstack_gives_it(self):
        m = {q["id"]: q for q in self.Q["questions"]}["mstack"]; doc = rt(f"{ROOT}/docs/mstack.md")
        self.assertIs(m["default"], True); self.assertEqual(m["credit"], "docs/mstack.md"); self.assertTrue(os.path.exists(f"{ROOT}/{m['credit']}"))
        for w in ("our version of pstack by Lauren Tan (@poteto)", "default"): self.assertIn(w, m["help"])
        urls = [l["url"] for l in m["links"]]
        for u in urls: self.assertIn(u, doc)   # every link is one docs/mstack.md gives
        for u in ("youtube.com/watch?v=O_zcc6Xl12g", "x.com/poteto/article/2094457600259842065", "x.com/poteto/status/2069824386283319343",
                  "x.com/poteto/status/2090546476464451907", "github.com/cursor/plugins/tree/main/pstack"): self.assertTrue(any(u in x for x in urls), u)
    def test_every_place_uses_the_one_definition(self):
        hb = rt(f"{ROOT}/teams/admin/HANDBOOK.md")
        sec = hb[hb.index("**New floor wizard.**"):]; sec = sec[:sec.index("\n\n**", 10)] if "\n\n**" in sec[10:] else sec
        self.assertIn("setup/new-floor-questions.json", sec)
        pos = [sec.index(f"`{i}`") for i in self.ORDER]; self.assertEqual(pos, sorted(pos), "the handbook lists the questions in the file's order")
        for w in ("--plan", "--apply", "yes", "pstack by Lauren Tan", "docs/mstack.md", "--suggest-llm"): self.assertIn(w, sec)
        js = rt(f"{APP}/public/js/newfloor.js")
        self.assertIn("/api/floors/questions", js)
        for q in self.Q["questions"]: self.assertNotIn(q["ask"], js, "the page reads the questions, it does not copy them")
        self.assertIn("wizard_info(REPO)", rt(INSTALL))
        for f in ("public/js/newfloor.js", "public/js/floors.js", "public/js/props.js", "hub.mjs"):   # shared files: identical in both apps
            self.assertEqual(rt(f"{APP}/{f}"), rt(f"{ROOT}/offices/biz-office/{f}"), f)
        for a in ("team-office", "biz-office"): self.assertIn('src="/js/newfloor.js"', rt(f"{ROOT}/offices/{a}/public/index.html"))

    def test_agents_that_stay_is_one_field_every_place_reads(self):
        st = {q["id"]: q for q in self.Q["questions"]}["people"]["standing"]   # on the people question: not a question of its own
        self.assertEqual(len(self.Q["questions"]), 13); self.assertEqual((st["label"], st["default"], st["min"], st["max"]), ("Agents that stay", 1, 1, self.B.MAX_STANDING))
        self.assertIn("Agents that stay", {q["id"]: q for q in self.Q["questions"]}["people"]["help"])
        js = rt(f"{APP}/public/js/newfloor.js")   # the page: the field's own label and help, a control that asks the hub, the number never in the spec
        for w in ("q.standing", "st.label", "st.help", 'name="standing"', "standing: n", "standing: standN()", "spec.mode === 'jobs'", "agents stay:"): self.assertIn(w, js, w)
        self.assertNotIn(st["label"], js.split("document.head.append(css)")[1], "the page reads the label, it does not copy it"); self.assertNotIn("spec.standing", js)
        inst = rt(INSTALL)   # the terminal wizard: the same field, and the builder's own suggestion for that many
        for w in ('.get("standing")', "standing=standing()", "standing=n", "s<N> agents that stay"): self.assertIn(w, inst, w)
        hub = rt(f"{APP}/hub.mjs"); self.assertIn("'--standing', String(b.standing)", hub)
        hb = rt(f"{ROOT}/teams/admin/HANDBOOK.md"); sec = hb[hb.index("**New floor wizard.**"):]; self.assertIn("--standing N", sec[:sec.index("\n\n**", 10)])

class Suggest(Base):
    def test_questions_carry_runtimes_jira_and_credit(self):
        rc, out, err = self.tool("--questions"); self.assertEqual(rc, 0, err); d = json.loads(out)
        self.assertEqual(d["runtimes"], ["claude", "codex"]); self.assertEqual(d["jiraSite"], "https://example.atlassian.net"); self.assertTrue(d["installed"])
        self.assertIn("Lauren Tan", d["creditText"]); self.assertEqual(len(d["questions"]), 13); self.assertEqual(d["machines"], [])   # no Herdr here: the machine question has only this computer
    def llm(self, purpose="Run speech model experiments and report measured results", *extra):   # the classic team (a jobs floor's one lead: new-floor-jobs.test.py)
        rc, out, err = self.tool("--suggest-llm", purpose, "--vibe", "a quiet lab", "--mode", "classic", *extra); self.assertEqual(rc, 0, err); return json.loads(out)
    def test_a_good_answer_is_used_and_plans(self):
        for m in ("good", "fenced"):
            self.mode(m); s = self.llm()
            self.assertEqual(s["_source"], "llm", s.get("_why")); self.assertEqual(s["name"], "Whiteboard Lab")
            self.assertEqual([p["herdrName"] for p in s["people"]], ["miriam", "theo", "priya", "felix"])
            self.assertEqual(s["people"][2]["mstackRole"], "verification"); self.assertEqual(s["kind"], "research"); self.assertEqual(s["vibe"], "a quiet lab")
            self.assertNotIn("\n", s["focus"]); self.assertTrue(s["focus"].startswith("Every experiment")); self.assertEqual(s["layout"], "pods")
            spec = {k: v for k, v in s.items() if not k.startswith("_")}
            rc, out, err = self.tool("-", "--json", stdin=json.dumps(spec)); p = json.loads(out)
            self.assertTrue(p["ok"], p["errors"]); self.assertIn("focus:   Every experiment", p["preview"])
        args = json.loads(rt(f"{self.H}/claude-args"))
        self.assertEqual(args[0], "-p"); self.assertIn("--json-schema", args); self.assertEqual(args[args.index("--tools") + 1], "")
        self.assertIn("lucia", args[1])   # the names already taken are named in the prompt
    def test_every_failure_falls_back_to_the_rules(self):
        for m, why in (("garbage", "not a JSON object"), ("fail", "failed (exit 1)"), ("slow", "did not answer within 2 s"),
                       ("clash", "failed the spec validation"), ("shape", "not a first and last name")):
            self.mode(m); s = self.llm()
            self.assertEqual(s["_source"], "rules", m); self.assertIn(why, s["_why"], m); self.assertEqual(s["people"][0]["name"], "Person 1", m)
        rc, out, err = self.tool("--suggest-llm", "Plan things", env={"OFFICE_CLAUDE": ""}); s = json.loads(out)
        self.assertEqual((s["_source"], s["_why"]), ("rules", "Claude Code (claude) is not installed here"))
        rc, out, err = self.tool("--suggest-llm", "Plan things", env={"OFFICE_CLAUDE": f"{self.H}/nothing-here"}); self.assertIn("could not be started", json.loads(out)["_why"])
    def test_kind_and_layout_from_the_rules(self):
        rc, out, err = self.tool("--suggest", "Follow up customers", "--kind", "research", "--mode", "classic"); s = json.loads(out)
        self.assertEqual((s["kind"], s["layout"], s["_source"]), ("research", "pods", "rules"))

class LayoutFocus(Base):
    def spec(self, **kw):
        s = {"name": "Research Lab", "id": "lab", "purpose": "Experiments", "vibe": "calm", "kind": "research", "mstack": False, "color": "#7c3aed",
             "cards": {"localBoard": {"prefix": "LAB"}}, "port": free_port(), "layout": "ring", "focus": "Measure  first.\nReport second.",
             "people": [{"name": "Alma Reyes", "role": "Research lead", "slug": "alma-lab", "runtime": "claude"}, {"name": "Nico Varela", "role": "Engineer", "slug": "nico-lab", "runtime": "claude"}]}
        s.update(kw); return s
    def test_bad_layout_and_focus_are_refused(self):
        rc, out, err = self.tool("-", "--json", stdin=json.dumps(self.spec(layout="castle", focus="x" * 1300))); p = json.loads(out)
        self.assertFalse(p["ok"]); self.assertTrue(any(e.startswith("layout: 'castle'") for e in p["errors"]), p["errors"]); self.assertTrue(any(e.startswith("focus:") for e in p["errors"]))
    def test_layout_defaults_from_the_team_size(self):
        s = self.spec(); s.pop("layout"); rc, out, err = self.tool("-", "--json", stdin=json.dumps(s)); self.assertEqual(json.loads(out)["floor"]["layout"], "studio")
    def test_apply_stores_layout_and_focus(self):
        f = f"{self.H}/spec.json"; wj(f, self.spec())
        rc, out, err = self.tool(f, "--apply"); self.assertEqual(rc, 0, out + err)
        reg = rj(f"{self.H}/.omniloy-team/floors.json"); self.assertEqual(reg[-1]["layout"], "ring")
        t = rj(f"{self.H}/.omniloy-lab/team.json"); self.assertEqual((t["layout"], t["focus"]), ("ring", "Measure first. Report second."))
        self.assertIn("**How this floor works:** Measure first. Report second.", rt(f"{self.H}/.omniloy-lab/PROTOCOL.md"))

HARNESS = r'''import http from 'node:http';
const [app, port] = process.argv.slice(2);
const { createHub } = await import(`${app}/hub.mjs`);
const hub = createHub({ port: Number(port), stuck: () => [], agents: () => [] });
http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  try { if (!(await hub.route(req, res, p))) { res.writeHead(404); res.end('{"error":"none"}'); } } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message) })); }
}).listen(Number(port), '127.0.0.1', () => console.log('ready'));
'''

class Hub(Base):
    def setUp(self):
        super().setUp()
        os.symlink(TOOL, f"{self.H}/.local/bin/office-new-floor")   # the builder, found as the installed one is
        wt(f"{self.H}/harness.mjs", HARNESS)
        self.port = free_port()
        self.srv = subprocess.Popen(["node", f"{self.H}/harness.mjs", APP, str(self.port)], env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(lambda: (self.srv.kill(), self.srv.wait(), self.srv.stdout.close()))
        self.assertEqual(self.srv.stdout.readline().strip(), "ready")
    def call(self, path, body=None, method=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=None if body is None else json.dumps(body).encode(),
                                     method=method or ("POST" if body is not None else "GET"), headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r: return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            with e: return e.code, json.loads(e.read() or b"{}")
    def job(self, jid, limit=60):
        for _ in range(limit * 5):
            c, j = self.call(f"/api/floors/job?id={jid}")
            if j.get("state") != "running": return j
            time.sleep(0.2)
        self.fail("the job did not end")
    def spec(self):
        c, d = self.call("/api/floors/suggest", {"purpose": "Run model benchmarks and experiments"}); self.assertEqual(c, 200, d)
        s = d["spec"]; self.assertEqual(s["_source"], "rules"); self.assertEqual((s["mode"], len(s["people"])), ("jobs", 1))   # the suggestion: a jobs floor, one lead
        s["mode"] = "classic"   # here: a classic team of four, as the owner would type it
        s["people"] = [{"name": n, "role": r, "herdrName": h, "slug": f"{h}-{s['id']}", "runtime": "claude"} for n, h, r in (
            ("Alma Reyes", "alma", "Research lead"), ("Nico Varela", "nico", "Research engineer"), ("Vera Lindqvist", "vera", "Evaluation"), ("Yuki Tanabe", "yuki", "Infrastructure"))]
        s["lead"] = "alma"; s["port"] = free_port(); return s
    def test_questions_and_suggestions(self):
        c, q = self.call("/api/floors/questions"); self.assertEqual(c, 200, q); self.assertEqual(q["questions"][0]["id"], "purpose")
        self.assertEqual(self.call("/api/floors/questions", {})[0], 405)
        self.assertEqual(self.call("/api/floors/suggest", {"purpose": "x"})[0], 400)
        self.mode("fail")   # Claude Code not available: the job answers with the rules
        c, d = self.call("/api/floors/suggest", {"purpose": "Run model benchmarks", "vibe": "calm", "llm": True}); self.assertEqual(c, 200, d)
        j = self.job(d["job"]); self.assertEqual((j["state"], j["rc"], j["kind"]), ("done", 0, "suggest"), j)
        self.assertEqual(j["result"]["_source"], "rules"); self.assertIn("failed", j["result"]["_why"])
        self.mode("good")
        c, d = self.call("/api/floors/suggest", {"purpose": "Run model benchmarks", "llm": True}); j = self.job(d["job"])
        self.assertEqual(j["result"]["_source"], "llm"); self.assertEqual(j["result"]["people"][0]["name"], "Miriam Okafor")
        self.assertEqual(self.call("/api/floors/job?id=nope")[0], 400); self.assertEqual(self.call("/api/floors/job?id=abcdef-0000aaaa")[0], 404)
    def test_agents_that_stay_go_through_the_hub(self):
        ask = {"purpose": "Answer client email and prepare proposals with partners"}
        c, q = self.call("/api/floors/questions"); st = {x["id"]: x for x in q["questions"]}["people"]["standing"]   # what the page draws the control from
        self.assertEqual((st["label"], st["default"], st["min"], st["max"]), ("Agents that stay", 1, 1, 6)); self.assertIn("paid session", st["help"])
        c, d = self.call("/api/floors/suggest", ask); one = d["spec"]; self.assertEqual((c, one["standing"], [p["role"] for p in one["people"]]), (200, 1, ["Lead"]))
        c, d = self.call("/api/floors/suggest", {**ask, "standing": 3}); self.assertEqual(c, 200, d); s = d["spec"]
        self.assertEqual((s["standing"], [p["role"] for p in s["people"]], s["lead"]), (3, ["Coordinator", "Clients", "Partners and proposals"], s["people"][0]["herdrName"]))
        self.assertEqual((s["people"][0]["name"], len({p["name"] for p in s["people"]})), (one["people"][0]["name"], 3))
        c, d = self.call("/api/floors/suggest", {**ask, "standing": 3, "shape": "computer"}); self.assertEqual([bool(re.search(r"-\d$", p["name"])) for p in d["spec"]["people"]], [True] * 3)
        c, classic = self.call("/api/floors/suggest", {**ask, "mode": "classic"}); c, d = self.call("/api/floors/suggest", {**ask, "mode": "classic", "standing": 5})
        self.assertEqual(d["spec"], classic["spec"], "a classic floor: the number means nothing")
        c, d = self.call("/api/floors/suggest", {**ask, "standing": 7}); self.assertEqual(c, 502, d); self.assertIn("--standing is a whole number from 1 to 6", d["error"])   # refused, not cut down
        for odd in ("3", 2.5, None, -1):   # not a whole number from the page: as if it was not sent
            c, d = self.call("/api/floors/suggest", {**ask, "standing": odd}); self.assertEqual((c, len(d["spec"]["people"])), (200, 1), odd)
        self.mode("fail")   # Claude Code's suggestion as a job, for three: here it fails and the rules answer, for three
        c, d = self.call("/api/floors/suggest", {**ask, "standing": 3, "llm": True}); j = self.job(d["job"])
        self.assertEqual((j["result"]["_source"], [p["role"] for p in j["result"]["people"]]), ("rules", ["Coordinator", "Clients", "Partners and proposals"]))
        self.mode("good"); good = json.loads(self.env["FAKE_GOOD"])   # and when it answers: its names for the three, in the kind's roles' order
        c, d = self.call("/api/floors/suggest", {**ask, "standing": 3, "llm": True}); j = self.job(d["job"])
        self.assertEqual((j["result"]["_source"], [p["name"] for p in j["result"]["people"]]), ("llm", [p["name"] for p in good["people"][:3]]), j["result"].get("_why"))
        s = {**{k: v for k, v in s.items() if not k.startswith("_")}, "port": free_port()}   # the three, as the page sends them: the preview names what they cost
        c, d = self.call("/api/floors/plan", {"spec": s}); self.assertEqual(c, 200, d); self.assertTrue(d["ok"], d["preview"])
        for w in ("with 2 more standing agent(s) listed on purpose", "each is a paid session that never ends", "Workers are not listed"): self.assertIn(w, d["preview"])
    def test_plan_and_create_need_the_matching_confirm_token(self):
        s = self.spec()
        c, p = self.call("/api/floors/plan", {"spec": s}); self.assertEqual(c, 200, p)
        self.assertTrue(p["ok"], p["plan"]["errors"]); self.assertIn("New floor:", p["preview"]); self.assertRegex(p["confirm"], r"^\d{13}\.[0-9a-f]{64}$")
        self.assertEqual(self.call("/api/floors/plan", method="GET")[0], 405)
        # a refused spec: a preview with REFUSED lines and no token
        bad = dict(s, cards={"localBoard": {"prefix": "DEV"}}); c, pb = self.call("/api/floors/plan", {"spec": bad})
        self.assertFalse(pb["ok"]); self.assertIsNone(pb["confirm"]); self.assertIn("REFUSED", pb["preview"])
        # create without a token, with a made-up one, with the token of another spec: refused, nothing written
        for body in ({"spec": s}, {"spec": s, "confirm": "1" * 13 + "." + "0" * 64}, {"spec": dict(s, color="#000000"), "confirm": p["confirm"]},
                     {"spec": bad, "confirm": p["confirm"]}):
            c, d = self.call("/api/floors/create", body); self.assertEqual(c, 403, (body, d)); self.assertIn("Preview this exact floor first", d["error"])
        self.assertFalse(os.path.exists(f"{self.H}/.omniloy-team/new-floor/jobs"))
        # the right token (keys in another order, notes like _source dropped): a job runs the builder on that very spec
        os.remove(f"{self.H}/.local/bin/office-new-floor")   # a stand-in that records what it is given, so nothing is built here
        wt(f"{self.H}/.local/bin/office-new-floor", '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/builder-args"; cp "$1" "$HOME/builder-spec"; echo built; exit 0\n')
        os.chmod(f"{self.H}/.local/bin/office-new-floor", 0o755)
        again = dict(reversed(list(s.items())), _source="rules", _about="notes")
        c, d = self.call("/api/floors/create", {"spec": again, "confirm": p["confirm"]}); self.assertEqual(c, 200, d)
        j = self.job(d["job"]); self.assertEqual((j["state"], j["rc"], j["kind"]), ("done", 0, "create"), j); self.assertIn("built", j["out"])
        self.assertEqual(rt(f"{self.H}/builder-args").split("\n")[1:3], ["--apply", "--start"])
        self.assertEqual(rj(f"{self.H}/builder-spec"), {k: v for k, v in s.items() if not k.startswith("_")})
        c, d = self.call("/api/floors/create", {"spec": s, "confirm": p["confirm"]}); self.assertEqual(c, 403, "a token works once")

class Installer(Base):
    def run_wizard(self, answers):
        r = subprocess.run([sys.executable, INSTALL, "--new-floor"], input="\n".join(answers) + "\n", capture_output=True, text=True, env={**self.env, "OFFICE_CLAUDE": ""}, timeout=300)
        return r.returncode, r.stdout + r.stderr
    BASE = ["Run model benchmarks and experiments", "", "a calm lab", "",                 # purpose, name and kind as suggested, vibe
            "2", "",                                                                       # mode (2: the classic team; jobs is suggested), shape as suggested (people)
            "e1", "Alma Reyes", "", "", "e2", "Nico Varela", "", "codex", "e3", "Vera Lindqvist", "", "", "e4", "Yuki Tanabe", "", "", "",   # the team
            "", "", "1", "LAB", "2", ""]                                                   # layout, mstack, cards (1: local board), prefix, colour (2), props
    def answers(self, *end): return self.BASE + list(end)
    def test_no_builds_nothing_and_yes_builds_it(self):
        rc, out = self.run_wizard(self.answers("no", ""))
        self.assertEqual(rc, 1, out); self.assertIn("Stopped. Nothing was built.", out); self.assertFalse(glob.glob(f"{self.H}/.omniloy-model*"))
        for w in ("What is the floor for?", "Run it with mstack?", "pstack by Lauren Tan", "https://github.com/cursor/plugins/tree/main/pstack", "docs/mstack.md",
                  "same Jira site as the Dev floor", "New floor: Model Benchmarks", "Vera Lindqvist", "prefix LAB", "layout:  pods", "Ready to build."): self.assertIn(w, out)
        rc, out = self.run_wizard(self.answers("yes", "n"))
        self.assertEqual(rc, 0, out[-3000:])
        t = rj(f"{self.H}/.omniloy-model/team.json")
        self.assertEqual([(p["herdrName"], p["runtime"]) for p in t["personas"]], [("alma", "claude"), ("nico", "codex"), ("vera", "claude"), ("yuki", "claude")])
        self.assertEqual((t["kind"], t["layout"], t["vibe"], t["localBoard"]["prefix"], t["mstack"]), ("research", "pods", "a calm lab", "LAB", True))
        self.assertEqual(rj(f"{self.H}/.omniloy-team/floors.json")[-1]["color"], "#7c3aed")
        self.assertIn("props, from the built-in library:", out)   # the props step: the library's set (no claude here), kept
        self.assertEqual(rj(f"{self.H}/.omniloy-team/floors.json")[-1]["look"]["props"], "look/props.json")
        self.assertGreaterEqual(len(rj(f"{self.H}/.omniloy-model/look/props.json")["props"]), 4)
        self.assertTrue(glob.glob(f"{self.H}/.omniloy-team/new-floor/spec-model-*.json")); self.assertNotIn("run: office-restart", out)   # not started: the second yes was no
    def test_a_refused_preview_can_be_fixed(self):
        a = self.answers(); a[a.index("LAB")] = "DEV"   # the Dev floor's prefix: REFUSED
        rc, out = self.run_wizard(a + ["cards", "", "LAB", "no", ""])
        self.assertIn("REFUSED: cards.localBoard.prefix: DEV is already the board of ~/.omniloy-team", out); self.assertIn("prefix LAB", out); self.assertEqual(rc, 1, out)
    def test_not_installed(self):
        os.remove(f"{self.H}/.omniloy-office/install.json"); rc, out = self.run_wizard(["x"]); self.assertEqual(rc, 1); self.assertIn("not installed", out)

if __name__ == "__main__": unittest.main()
