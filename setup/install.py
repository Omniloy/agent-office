#!/usr/bin/env python3
"""Install or update the agent office on this Mac from this repo.

  python3 setup/install.py --config office.config.json            install / update
  python3 setup/install.py --config office.config.json --dry-run  say what would happen, change nothing
  python3 setup/install.py --check                                only check what is installed and working

It copies the apps, tools, Herdr panels, skills and role instructions to their places, filling in the owner's
name, and mstack (mstack/) into every floor's folder as that floor's own project skills. It never overwrites a team folder that already exists (people, protocols, memory, requests): those are yours.
It does not install Herdr, Node, Claude Code, Codex or Tailscale, and it never starts agents: setup/SETUP.md
tells the installing agent how to do those with the user's go-ahead.
"""
import sys, os, json, re, shutil, subprocess, argparse, datetime, filecmp, glob

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser("~")
APPS = f"{HOME}/.omniloy-office"
BIN = f"{HOME}/.local/bin"
HERDR = f"{HOME}/.config/herdr-app"
LA = f"{HOME}/Library/LaunchAgents"
TEAMS = {"dev": f"{HOME}/.omniloy-team", "biz": f"{HOME}/.omniloy-biz", "admin": f"{HOME}/.omniloy-admin"}
# Optional floors: installed only when the config lists them in "floors" (see setup/SETUP.md, "Miscelaneous floor").
# Miscelaneous is the reference floor: the pattern a new floor starts from (teams/admin/HANDBOOK.md).
OPTIONAL = {"misc": f"{HOME}/.omniloy-misc"}
MSTACK = f"{REPO}/mstack"   # the shared skill set every floor runs (docs/mstack.md)
MX_SKILLS = 44              # mx- skills in mstack/skills; --check and the tests count them on every floor
RESERVED = {"lucia", "daniel", "marta", "kenji", "irene", "pablo", "elena", "zeus", "ines", "gonzalo", "lorena", "alvaro", "all", "team", "owner"}
REPO_ONLY = {"tests", "mstack-vendor"}   # bin/ entries that stay in the repo (dev tools and their tests)
STAMP = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
KNOWN_DIRS = {".omniloy-team", ".omniloy-biz", ".omniloy-admin", ".omniloy-misc"}   # team folders this repo knows about

def registry():
    """The floor registry tool (bin/office-floors) as a module: the one list of floors, ~/.omniloy-team/floors.json."""
    import importlib.machinery, importlib.util
    l = importlib.machinery.SourceFileLoader("office_floors", f"{REPO}/bin/office-floors")
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m

def which(cmd, extra=()):
    p = shutil.which(cmd)
    if p: return p
    for c in extra:
        for g in sorted(glob.glob(os.path.expanduser(c)), reverse=True):
            if os.path.exists(g): return g
    return ""
def node(): return which("node", ["/opt/homebrew/bin/node", "/usr/local/bin/node", "~/.nvm/versions/node/*/bin/node"])
def npm(): return which("npm", ["/opt/homebrew/bin/npm", "/usr/local/bin/npm", "~/.nvm/versions/node/*/bin/npm"])
def tailscale(): return which("tailscale", ["/Applications/Tailscale.app/Contents/MacOS/Tailscale"])
def herdr_app(): return which("herdr-app", ["~/Applications/Herdr.app/Contents/MacOS/Herdr", "/Applications/Herdr.app/Contents/MacOS/Herdr"])
def herdr_core(): return which("hc", ["~/.local/share/herdr-core/current/Contents/MacOS/herdr-core"]) or which("herdr-core")

class Run:
    def __init__(self, cfg, dry):
        self.cfg, self.dry, self.done, self.warn = cfg, dry, [], []
        o = cfg["owner"]
        self.tokens = {"__OWNER_ID__": o["id"], "__OWNER__": o["name"], "__LANGUAGE__": cfg.get("language") or "English"}
    def say(self, s): self.done.append(s); print(("would: " if self.dry else "ok: ") + s)
    def render(self, text, extra=None):
        for k, v in {**(extra or {}), **self.tokens}.items(): text = text.replace(k, v)
        return text
    def carry_section(self, src, dst, head, what="the section on commands for the owner's terminal"):
        """One section of a protocol that is otherwise kept follows the repo: how to hand the owner a command must match
        what the apps and tools do now, or every agent keeps describing commands in prose. The previous file is kept as a .bak."""
        if not (os.path.exists(src) and os.path.exists(dst)): return
        def cut(t):
            i = t.find("\n" + head)
            if i < 0: return None
            j = t.find("\n## ", i + 1); return (i + 1, len(t) if j < 0 else j + 1)
        new = self.render(open(src, encoding="utf-8").read()); old = open(dst, encoding="utf-8").read()
        a, b = cut(new), cut(old)
        if not a: return
        sec = new[a[0]:a[1]].rstrip("\n") + "\n"
        out = old[:b[0]] + sec + ("\n" if b[1] < len(old) else "") + old[b[1]:] if b else old.rstrip("\n") + "\n\n" + sec
        if out == old: return
        if not self.dry:
            shutil.copy2(dst, f"{dst}.bak-{STAMP}"); open(dst, "w", encoding="utf-8").write(out)
        self.say(f"{dst}: {what} was brought up to date (the file as it was: {os.path.basename(dst)}.bak-{STAMP})")
    def put(self, src, dst, mode=None, keep_existing=False, backup=False, tokens=None):
        """Copy one file, filling in the placeholders when it is text (tokens: a floor's own, see floor_tokens).
        Returns True when dst changed."""
        raw = open(src, "rb").read()
        try: data = self.render(raw.decode("utf-8"), tokens).encode("utf-8")
        except UnicodeDecodeError: data = raw
        if os.path.exists(dst):
            if open(dst, "rb").read() == data:
                want = mode if mode else os.stat(src).st_mode & 0o777
                if not self.dry and os.stat(dst).st_mode & 0o777 != want: os.chmod(dst, want)
                return False
            if keep_existing:
                if not self.dry: open(dst + ".new", "wb").write(data)
                self.warn.append(f"{dst} already exists and differs from the repo; yours was kept and the repo's version is next to it as {os.path.basename(dst)}.new")
                return False
            if backup and not self.dry: shutil.copy2(dst, f"{dst}.bak-{STAMP}")
        if not self.dry:
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            open(dst, "wb").write(data)
            # keep the executable bit of scripts the skills call by path (mode None means: as in the repo)
            os.chmod(dst, mode if mode else os.stat(src).st_mode & 0o777)
        return True
    def tree(self, src, dst, skip=(), **kw):  # kw: put()'s mode, keep_existing, backup, tokens
        n = 0
        for root, dirs, files in os.walk(src):
            dirs[:] = [d for d in dirs if d not in ("node_modules", ".git") and not (root == src and d in skip)]
            for f in files:
                if f in (".DS_Store",) or f.endswith(".log") or (root == src and f in skip): continue
                s = os.path.join(root, f); n += self.put(s, os.path.join(dst, os.path.relpath(s, src)), **kw)
        return n

    # ---- steps
    def apps(self):
        for name, src in (("team-office", "offices/team-office"), ("biz-office", "offices/biz-office"), ("artifacts", "services/artifacts")):
            n = self.tree(f"{REPO}/{src}", f"{APPS}/{name}")
            self.say(f"{name}: {n} file(s) written to {APPS}/{name}")
            if not os.path.isdir(f"{APPS}/{name}/node_modules"):
                if not npm(): self.warn.append(f"npm was not found: run `npm install --omit=dev` in {APPS}/{name} after installing Node"); continue
                if not self.dry:
                    r = subprocess.run([npm(), "install", "--omit=dev", "--no-audit", "--no-fund"], cwd=f"{APPS}/{name}", capture_output=True, text=True, env={**os.environ, "PATH": os.path.dirname(npm()) + ":" + os.environ.get("PATH", "")})
                    if r.returncode: self.warn.append(f"npm install failed in {APPS}/{name}: {r.stderr.strip()[-300:]}"); continue
                self.say(f"{name}: dependencies installed")
    def tools(self):
        n = self.tree(f"{REPO}/bin", BIN, skip=REPO_ONLY, mode=0o755, backup=True)
        self.say(f"tools: {n} file(s) written to {BIN}")
        for link, target in (("hc", herdr_core()), ("herdr-app", herdr_app())):
            dst = f"{BIN}/{link}"
            if target and not os.path.lexists(dst) and os.path.abspath(target) != dst:
                if not self.dry: os.symlink(target, dst)
                self.say(f"{link} linked to {target}")
        if BIN not in os.environ.get("PATH", "").split(":"): self.warn.append(f"{BIN} is not on PATH: add `export PATH=\"$HOME/.local/bin:$PATH\"` to ~/.zshrc (agents need the team-* tools)")
    def floors(self):
        """The fixed floors plus the optional ones this config asks for ("floors": ["misc"])."""
        return {**TEAMS, **{k: v for k, v in OPTIONAL.items() if k in (self.cfg.get("floors") or [])}}
    def teams(self):
        c = self.cfg; have = c.get("runtimes") or ["claude"]
        for kind, d in self.floors().items():
            src = f"{REPO}/teams/{kind}"
            if not self.dry: os.makedirs(f"{d}/memory", exist_ok=True)
            if not os.path.exists(f"{d}/team.json"):
                t = json.loads(self.render(open(f"{src}/team.json").read()))
                t["owner"] = c["owner"]
                if kind != "misc" and c.get("jira") and c["jira"].get("site"):
                    t["jira"] = {"keychainService": "herdr-jira", **c["jira"]}
                    t.pop("localBoard", None)   # Dev's cards live in Jira when it is set up; the local board is for no Jira
                if kind == "dev" and c.get("projects"): t["projects"] = c["projects"]
                if kind == "biz": t["gmailAccount"] = c.get("gmailAccount") or ""
                if kind == "biz" and c.get("mailRound"): t["mailRound"] = c["mailRound"]
                for p in t["personas"]:
                    want = (c.get("assign") or {}).get(p["herdrName"]) or ("claude" if "claude" in have else have[0])
                    p["runtime"] = want if want in have or (want == "claude-personal" and "claude" in have and want in t.get("runtimes", {})) else have[0]
                if kind == "misc" and any(p["runtime"] == "codex" for p in t["personas"]):
                    self.warn.append("Miscelaneous floor: its people are written for Claude Code (skills, subagents, Claude in Chrome); Codex is only their second-vendor seat")
                if not self.dry: json.dump(t, open(f"{d}/team.json", "w"), indent=2, ensure_ascii=False)
                self.say(f"{d}/team.json created ({', '.join(p['herdrName'] + ':' + p['runtime'] for p in t['personas'])})")
            else: self.say(f"{d}/team.json exists: kept as it is")
            for f in ("PROTOCOL.md", "HANDBOOK.md"):
                if os.path.exists(f"{src}/{f}") and self.put(f"{src}/{f}", f"{d}/{f}", keep_existing=True): self.say(f"{d}/{f} written")
            self.carry_section(f"{src}/PROTOCOL.md", f"{d}/PROTOCOL.md", "## Names outside the office", "the rule that nothing outside the office names the team")
            self.carry_section(f"{src}/PROTOCOL.md", f"{d}/PROTOCOL.md", "## Commands for ")
            for p in json.load(open(f"{src}/team.json"))["personas"]:
                m = f"{d}/memory/{p['slug']}.md"
                body = f"# {p['name']}: memory\n\n## Open now\n\n## How things work here\n" if kind == "misc" else f"# {p['name']}: memory\n\nNotes that must survive between sessions. Newest first.\n"
                if not os.path.exists(m) and not self.dry: open(m, "w").write(body)
            self.mstack(kind, d)
            if kind == "misc": self.misc(src, d)
        shared = TEAMS["dev"]
        for f, body in (("requests.json", {"next": 1, "items": []}),):
            if not os.path.exists(f"{shared}/{f}") and not self.dry: json.dump(body, open(f"{shared}/{f}", "w"))
        sig = f"{TEAMS['biz']}/signature.json"
        if not os.path.exists(sig):
            s = c.get("signature") or {}
            body = {"_about": "The owner's email signature as the business team writes it. In emails prepared from this app the links are joined by appSeparator; the signature the owner types uses ownSeparator, so app emails are recognisable at a glance.",
                    "name": s.get("name") or c["owner"].get("fullName") or c["owner"]["name"], "title": s.get("title") or "", "links": s.get("links") or [], "appSeparator": "  ", "ownSeparator": " | "}
            if not self.dry: json.dump(body, open(sig, "w"), indent=2, ensure_ascii=False)
            self.say(f"{sig} created (edit name, title and links)")
        ts = c.get("tailscale") or {}
        if ts.get("host") and ts.get("logins"):
            if not self.dry: json.dump({"host": ts["host"], "logins": ts["logins"]}, open(f"{shared}/remote.json", "w"), indent=2)
            self.say(f"{shared}/remote.json written: the phone door is open for {len(ts['logins'])} Tailscale login(s)")
    @staticmethod
    def floor_tokens(d):
        """The placeholders mstack's files carry for the floor they are installed on: its folder (as ~/... for prose and
        as $HOME/... for shell lines) and its id (the folder's suffix: team, biz, misc, admin; team-routine --team)."""
        rel = os.path.relpath(d, HOME)
        return {"__TEAM_DIR__": f"~/{rel}", "__TEAM_HOME__": f"$HOME/{rel}", "__TEAM_ID__": rel.split("-", 1)[-1]}
    def mstack(self, kind, d):
        """mstack on every floor: the shared skills and the two helpers as project skills of the team folder, so the
        floor's sessions (started there) see them and nothing else does; each path in them points at this floor.
        A floor whose team.json has a `verification` block (it writes code) also gets the folders the levers write to."""
        tok = self.floor_tokens(d)
        n = self.tree(f"{MSTACK}/skills", f"{d}/.claude/skills", backup=True, tokens=tok)
        n += self.tree(f"{MSTACK}/subagents", f"{d}/.claude/agents", backup=True, tokens=tok)
        self.say(f"{d}: mstack skills and helpers, {n} file(s) written to .claude/")
        self.work_dirs(d)
    def work_dirs(self, d):
        """The folders a floor works in (handovers, reports), and for a floor that writes code (a `verification` block in
        its team.json) the ones the levers write to. office-new-floor calls this for a floor built without mstack."""
        if self.dry: return
        try: code = bool(json.load(open(f"{d}/team.json")).get("verification"))
        except Exception: code = False
        for sub in ("handovers", "reports") + (("evidence", "verify", "work/lanes", "garden", "proposals") if code else ()): os.makedirs(f"{d}/{sub}", exist_ok=True)
        if not code: return
        if not os.path.exists(f"{d}/verify/registry.json"): json.dump({"repos": {}}, open(f"{d}/verify/registry.json", "w"))
        if not os.path.exists(f"{d}/garden/ledger.tsv"): open(f"{d}/garden/ledger.tsv", "w").write("ts\trepo\tpr\tsmell\tfile_line\tclass\tcard\n")
    def misc(self, src, d):
        """What only the Miscelaneous floor has besides mstack: its routines (inert until the team-routine launchd job is
        loaded with the owner's go) and the folders they write to."""
        if os.path.exists(f"{src}/routines.json") and self.put(f"{src}/routines.json", f"{d}/routines.json", keep_existing=True): self.say(f"{d}/routines.json written (not running: see setup/SETUP.md)")
        if self.dry: return
        for sub in ("routines", "history"): os.makedirs(f"{d}/{sub}", exist_ok=True)
    def floors_file(self):
        """The floor registry: written from this config when there is none, and each floor this config installs is added
        to it when missing. Floors already in it (made with office-new-floor, or by hand) are never changed or removed.
        A computer that already runs floors this repo does not know (team folders with no registry) is left alone: the
        registry is written by hand there first (office-floors init, then office-floors add), see teams/admin/HANDBOOK.md."""
        reg = registry(); have = reg.raw()
        if have is None:
            other = sorted(os.path.basename(os.path.dirname(t)) for t in glob.glob(f"{HOME}/.omniloy-*/team.json")
                           if os.path.basename(os.path.dirname(t)) not in KNOWN_DIRS)
            if other:
                self.warn.append(f"floor registry NOT written: this computer has team folders the repo does not know ({', '.join(other)}). "
                                 "Write ~/.omniloy-team/floors.json listing every floor first (`office-floors init`, then `office-floors add` for each), "
                                 "or the tools will list only the built-in floors")
                return
        want = [d for d in reg.DEFAULTS if d["id"] in ("team", "biz") or d["id"] in (self.cfg.get("floors") or [])]
        listed = {(int(x["port"]), x["dir"]) for x in (have or [])} | {x["dir"] for x in (have or [])}
        new = [{k: v for k, v in d.items() if k != "look"} for d in want if d["dir"] not in listed]
        if not new: self.say(f"floor registry {reg.path()}: every floor of this config is listed"); return
        if not self.dry: reg.save((have or []) + new)
        self.say(f"floor registry {reg.path()}: " + ", ".join(f"{d['name']} {d['port']}" for d in new) + (" added" if have else " (new file)"))
    def people(self):
        n = 0; linked = 0
        personal = f"{HOME}/.claude-personal/agents"
        for kind in self.floors():
            for f in glob.glob(f"{REPO}/teams/{kind}/agents/*.md"):
                dst = f"{HOME}/.claude/agents/{os.path.basename(f)}"; n += self.put(f, dst, backup=True)
                if kind in OPTIONAL and os.path.isdir(personal) and not os.path.lexists(f"{personal}/{os.path.basename(f)}"):
                    if not self.dry: os.symlink(dst, f"{personal}/{os.path.basename(f)}")
                    linked += 1
        self.say(f"role instructions: {n} file(s) written to ~/.claude/agents (Codex people are sent the same text)" + (f"; {linked} linked into {personal}" if linked else ""))
    def skills(self):
        have = self.cfg.get("runtimes") or ["claude"]
        dests = [f"{HOME}/.claude/skills"] + ([f"{HOME}/.codex/skills", f"{HOME}/.agents/skills"] if "codex" in have else [])
        for d in dests:
            n = self.tree(f"{REPO}/skills", d, backup=True)
            self.say(f"skills: {n} file(s) written to {d}")
    def herdr(self):
        if not os.path.isdir(HERDR): self.warn.append("Herdr has not been opened yet on this Mac (no ~/.config/herdr-app): open it once, then run the installer again to add the panels"); return
        n = self.tree(f"{REPO}/herdr/mods", f"{HERDR}/mods", backup=True) + self.tree(f"{REPO}/herdr/layouts", f"{HERDR}/layouts", backup=True)
        self.say(f"Herdr panels and layout: {n} file(s) written")
    def services(self):
        nd = node()
        if not nd: self.warn.append("node was not found: the artifacts server and the offices cannot start until Node is installed"); return
        path = f"{os.path.dirname(nd)}:{BIN}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"  # /usr/sbin: lsof (port checks after a reboot)
        def plist(label, args, cwd, log, keep):
            a = "".join(f"<string>{x}</string>" for x in args)
            return (f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n'
                    f'<key>Label</key><string>{label}</string>\n<key>ProgramArguments</key><array>{a}</array>\n<key>WorkingDirectory</key><string>{cwd}</string>\n'
                    f'<key>RunAtLoad</key><true/>{"<key>KeepAlive</key><true/>" if keep else ""}\n<key>StandardOutPath</key><string>{log}</string><key>StandardErrorPath</key><string>{log}</string>\n'
                    f'<key>EnvironmentVariables</key><dict><key>PATH</key><string>{path}</string></dict>\n</dict></plist>\n')
        jobs = [("com.omniloy.artifacts", [nd, f"{APPS}/artifacts/server.mjs"], f"{APPS}/artifacts", f"{TEAMS['dev']}/artifacts/.server.log", True),
                # after a reboot: floors, watchdog, and the people who were running, each back in their own conversation
                ("com.omniloy.office-up", ["/usr/bin/python3", f"{BIN}/office-up", "--wait", "600"], HOME, f"{TEAMS['dev']}/logs/office-up.log", False),
                # other buildings: one link per computer to the offices on Herdr's other machines (idle when there are none)
                ("com.omniloy.peer-link", [nd, f"{APPS}/team-office/peer-link.mjs"], f"{APPS}/team-office", f"{TEAMS['dev']}/logs/peer-link.log", True)]
        if self.cfg.get("mailRound"): jobs.append(("com.omniloy.mail-round", ["/usr/bin/python3", f"{BIN}/team-mail-round"], HOME, f"{TEAMS['biz']}/mail-round.log", False))
        if not self.dry and os.path.exists(f"{LA}/com.omniloy.offices.plist"):  # replaced by com.omniloy.office-up
            subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/com.omniloy.offices"], capture_output=True); os.remove(f"{LA}/com.omniloy.offices.plist")
        for label, args, cwd, log, keep in jobs:
            f = f"{LA}/{label}.plist"; body = plist(label, args, cwd, log, keep)
            if label == "com.omniloy.mail-round": body = body.replace("<key>RunAtLoad</key><true/>", "<key>RunAtLoad</key><true/><key>StartInterval</key><integer>600</integer>")
            if not self.dry:
                os.makedirs(LA, exist_ok=True); os.makedirs(os.path.dirname(log), exist_ok=True)
                open(f, "w").write(body)
                uid = os.getuid()
                subprocess.run(["launchctl", "bootout", f"gui/{uid}/{label}"], capture_output=True)
                r = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", f], capture_output=True, text=True)
                if r.returncode: self.warn.append(f"{label} could not be loaded: {r.stderr.strip()[:200]}")
            self.say(f"{label} installed (starts at login{', kept alive' if keep else ''})")
    def names(self):
        """Nothing that leaves the office names the team: the check runs before every outgoing write in Claude Code."""
        if "claude" not in (self.cfg.get("runtimes") or ["claude"]): self.warn.append("Codex has no check before each write: there the rule on team names rests on the protocol and on team-jira and team-draft"); return
        if self.dry: self.say("team-names install: the check on team names would be turned on in Claude Code"); return
        r = subprocess.run(["/usr/bin/python3", f"{BIN}/team-names", "install"], capture_output=True, text=True)
        if r.returncode: self.warn.append(f"the check on team names could not be turned on: {r.stderr.strip()[:200]}; run `team-names install` yourself")
        else: self.say("the check on team names is on: " + "; ".join(r.stdout.strip().splitlines()))
    def record(self):
        if self.dry: return
        os.makedirs(APPS, exist_ok=True)
        json.dump({**self.cfg, "repo": REPO, "installed": datetime.datetime.now().isoformat(timespec="seconds")}, open(f"{APPS}/install.json", "w"), indent=2, ensure_ascii=False)

def check():
    """What is installed and whether it answers. Prints one line per item; exit code 1 when something needed is missing."""
    import urllib.request
    bad = 0
    def line(ok, name, detail=""):
        nonlocal bad; print(f"{'ok ' if ok else 'NO '} {name}{': ' + detail if detail else ''}"); bad += 0 if ok else 1
    def opt(ok, name, detail=""): print(f"{'ok ' if ok else '-- '} {name}{': ' + detail if detail else ''}")
    line(sys.platform == "darwin", "macOS", "" if sys.platform == "darwin" else "this system is built for macOS (launchd, Keychain)")
    line(bool(node()), "node", node() or "install Node 20 or newer")
    line(bool(herdr_app()), "Herdr app", herdr_app() or "curl -fsSL https://releases.herdr.dev/app/install.sh | sh")
    line(bool(herdr_core()), "herdr-core (hc)", herdr_core() or "installed by Herdr on first start")
    cl, cx = which("claude"), which("codex")
    line(bool(cl or cx), "an agent CLI", ", ".join(x for x in (cl and "claude", cx and "codex") if x) or "install Claude Code or Codex")
    for name in ("team-office", "biz-office", "artifacts"): line(os.path.exists(f"{APPS}/{name}/server.mjs") and os.path.isdir(f"{APPS}/{name}/node_modules"), f"app {name}")
    line(os.path.exists(f"{APPS}/team-office/floor-off.mjs"), "stand-in for floors turned off (office-floor)")
    for t in ("team-ask", "team-card", "team-person", "team-peer", "omniloy-team", "office-restart", "office-up", "office-floor", "team-artifact", "team-memory", "team-names",
              "team-board", "team-evidence", "team-verify", "team-lanes", "smells", "office-floors", "office-new-floor"): line(os.access(f"{BIN}/{t}", os.X_OK), f"tool {t}")
    for kind, d in TEAMS.items(): line(os.path.exists(f"{d}/team.json"), f"team folder {d}")
    reg = registry(); FLOORS = reg.load()
    r = subprocess.run([sys.executable, f"{REPO}/bin/office-floors", "check"], capture_output=True, text=True)
    line(r.returncode == 0, "floor registry", r.stdout.strip().replace("\n", "; ")[:300])
    for f in FLOORS: line(f["present"], f"{f['name']} ({f['port']}): team folder ~/{f['dir']}")
    for d in sorted({*TEAMS.values(), *(f["teamDir"] for f in FLOORS)}):   # mstack on every floor that is installed
        if not os.path.exists(f"{d}/team.json"): continue
        try: mx = json.load(open(f"{d}/team.json")).get("mstack", True)
        except Exception: mx = True
        if mx is False: opt(False, f"{d}: mstack is off for this floor (team.json \"mstack\": false)"); continue
        n = len(glob.glob(f"{d}/.claude/skills/mx-*/SKILL.md"))
        line(n == MX_SKILLS, f"{d}: the {MX_SKILLS} mstack skills", "" if n == MX_SKILLS else f"{n} found; rerun setup/install.py")
        line(os.path.exists(f"{d}/.claude/agents/mx-worker.md"), f"{d}: mstack helpers (mx-worker, mx-comment-sicko)")
        for s in ("mx-statechart/scripts/statechart", "mx-show-me-your-work/scripts/log.sh", "mx-mode/scripts/watch-pr/watch-pr", "mx-mode/scripts/worktree-audit.sh"):
            f = f"{d}/.claude/skills/{s}"
            if os.path.exists(f) and not os.access(f, os.X_OK): line(False, f"executable {f}", f"chmod +x {f} (or rerun setup/install.py)")
    for kind, d in OPTIONAL.items():
        if os.path.exists(f"{d}/team.json"):
            line(os.access(f"{BIN}/team-routine", os.X_OK), "tool team-routine")
            opt(os.path.exists(f"{LA}/com.omniloy.team-routine.plist"), "Miscelaneous routines scheduled (only after the owner's go)")
            opt(os.access(f"{BIN}/bombadil", os.X_OK), "Bombadil (V3 evidence)", "setup/verify-tools.sh")
            opt(bool(glob.glob(f"{HOME}/.local/share/tla/tla2tools-*.jar")), "TLA+ tools (V4 evidence)", "setup/verify-tools.sh")
    line(os.path.isdir(f"{HERDR}/mods/team-requests"), "Herdr panels")
    try: on = subprocess.run(["/usr/bin/python3", f"{BIN}/team-names", "status"], capture_output=True, text=True).stdout
    except Exception: on = ""
    line(bool(on.strip()) and "OFF" not in on, "check on team names (nothing outside the office names the team)", "" if on.strip() and "OFF" not in on else "team-names install")
    def up(port, path="/health"):
        try: return urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=4).status == 200
        except Exception: return False
    try: off = json.load(open(f"{TEAMS['dev']}/floors-off.json"))  # floors turned off on purpose (office-floor off) are not a fault
    except Exception: off = {}
    for f in FLOORS:   # every floor in the registry (office-floors ls)
        port, name = str(f["port"]), f["name"]
        if port in off: opt(False, f"{name} floor is turned off on purpose", f"office-floor on {port}")
        else: line(up(int(port)), f"{name} floor answers on {port}", "" if up(int(port)) else f"office-restart {port}")
        line(os.path.exists(f"{f['appDir']}/server.mjs"), f"{name}: app {f['appDir']}")
        if f["id"] != "team": line(os.access(f"{BIN}/{f['launcher']}", os.X_OK), f"{name}: launcher {f['launcher']}")
    line(up(4340, "/"), "artifacts server answers on 4340")
    opt(up(4330, "/health") or up(4330, "/"), "voice transcriber on 4330 (optional)")
    opt(bool(tailscale()), "Tailscale (optional, for the phone)", tailscale())
    opt(os.path.exists(f"{LA}/com.omniloy.mail-round.plist"), "email rounds scheduled (optional)")
    opt(os.path.exists(f"{LA}/com.omniloy.peer-link.plist"), "link to other buildings installed (optional, see setup/SETUP.md step 11)")
    opt(up(5317), "Dev floor's guest listener answers on 5317 (what another building reaches)")
    opt(os.path.exists(f"{TEAMS['dev']}/remote.json"), "phone door remote.json (optional)")
    try:
        t = json.load(open(f"{TEAMS['dev']}/team.json")); j = t.get("jira") or {}
        opt(bool(j.get("site")), "Jira configured (optional)", j.get("site", ""))
        if j.get("site"):
            r = subprocess.run(["security", "find-generic-password", "-s", j.get("keychainService", "herdr-jira"), "-a", j.get("email", "")], capture_output=True)
            line(r.returncode == 0, "Jira token in the Keychain", "" if r.returncode == 0 else "see setup/SETUP.md, step Jira")
    except Exception: pass
    return 1 if bad else 0

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config"); ap.add_argument("--dry-run", action="store_true"); ap.add_argument("--check", action="store_true")
    ap.add_argument("--no-services", action="store_true", help="do not install the background services (for tests)")
    a = ap.parse_args()
    if a.check: sys.exit(check())
    if not a.config: ap.error("--config is required (see setup/office.config.example.json)")
    cfg = json.load(open(a.config))
    o = cfg.get("owner") or {}
    if not o.get("name") or not re.fullmatch(r"[a-z][a-z0-9]{1,15}", o.get("id") or ""): sys.exit('config: owner must be {"name": "Ana", "id": "ana"} (id: lowercase letters and digits, 2 to 16)')
    if o["id"] in RESERVED: sys.exit(f'config: owner id "{o["id"]}" is the name of someone on the team; pick another (for example add a surname initial)')
    bad = [r for r in cfg.get("runtimes") or [] if r not in ("claude", "codex")]
    if bad or not cfg.get("runtimes"): sys.exit('config: runtimes must list what is installed: ["claude"], ["codex"] or ["claude", "codex"]')
    r = Run(cfg, a.dry_run)
    r.apps(); r.tools(); r.teams(); r.floors_file(); r.people(); r.skills(); r.herdr(); r.names()
    if not a.no_services: r.services()
    r.record()
    for w in r.warn: print("NOTE: " + w)
    print("\nNext: python3 setup/install.py --check   (then continue with setup/SETUP.md)")

if __name__ == "__main__": main()
