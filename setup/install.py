#!/usr/bin/env python3
"""Install or update the agent office on this Mac from this repo.

  python3 setup/install.py --config office.config.json            install / update
  python3 setup/install.py --config office.config.json --dry-run  say what would happen, change nothing
  python3 setup/install.py --check                                only check what is installed and working
  python3 setup/install.py --new-floor                            the new-floor wizard in the terminal: the questions,
                                                                  the builder's preview, built only on your yes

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
        # where the repo is, next to the tools (office-new-floor reads it: the wizard's questions, the floor templates),
        # so an installed tool finds the repo even without ~/.omniloy-office/install.json
        if not self.dry:
            os.makedirs(BIN, exist_ok=True)
            with open(f"{BIN}/.agent-office-repo", "w") as fh: fh.write(REPO + "\n")
        self.say(f"repo path recorded in {BIN}/.agent-office-repo")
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
    try: mark = open(f"{BIN}/.agent-office-repo").read().strip()
    except Exception: mark = ""
    opt(os.path.exists(f"{mark}/setup/new-floor-questions.json"), "repo path for office-new-floor", mark or f"{BIN}/.agent-office-repo missing: run setup/install.py again")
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

# ---------------------------------------------------------------- the new-floor wizard, in the terminal
# The same questions as the building view and Zeus (setup/new-floor-questions.json), the same suggestions (the
# builder's rules, and Claude Code's when it answers), the same preview (office-new-floor's plan), and the build only
# after the owner types yes. Starting it (server, phone door, people: paid sessions) is a second, separate yes.
def builder():
    import importlib.machinery, importlib.util
    l = importlib.machinery.SourceFileLoader("office_new_floor", f"{REPO}/bin/office-new-floor")
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m

def new_floor():
    B = builder(); info = B.wizard_info(REPO)
    if info is None: print("setup/new-floor-questions.json is missing from the repo"); return 1
    if not info["installed"]: print("The office is not installed on this computer yet: run setup/install.py --config ... first."); return 1
    Q = {q["id"]: q for q in info["questions"]}
    def ask(prompt, default=""):
        a = input(f"{prompt}{f' [{default}]' if default else ''}: ").strip()
        return a or default
    def yes(prompt, default):
        a = input(f"{prompt} [{'Y/n' if default else 'y/N'}]: ").strip().lower()
        return default if not a else a in ("y", "yes", "s", "si", "sí")
    def choose(q, default):
        for i, o in enumerate(q["options"], 1): print(f"  {i}. {o['label']}: {o.get('help', '')}" + ("   (suggested)" if o["value"] == default else ""))
        while True:
            a = ask("Number", str(next(i for i, o in enumerate(q["options"], 1) if o["value"] == default)))
            if a.isdigit() and 1 <= int(a) <= len(q["options"]): return q["options"][int(a) - 1]["value"]
            print("  one of the numbers above")
    def head(q): print(f"\n{q['ask']}\n  {q['help']}")
    S = {"mstack": True}; sug = {}
    def suggest(kind=None):
        nonlocal sug
        sug = B.suggest(S["purpose"], kind, S.get("vibe", ""))
        if yes_llm[0]:
            print("  Asking Claude Code for names, roles and how the floor works (a few seconds)...")
            s = B.suggest_llm(S["purpose"], REPO, kind, S.get("vibe", ""))
            if s["_source"] == "llm": sug = s; print("  Claude Code suggested the team below.")
            else: print(f"  Claude Code's suggestion was not used ({s.get('_why')}): the rule-based one instead."); yes_llm[0] = False
        S.update(kind=sug["kind"], layout=sug["layout"], color=sug["color"], focus=sug.get("focus", ""))
        S["people"] = [{"name": "" if re.fullmatch(r"Person \d+", p["name"]) else p["name"], "role": p["role"], "runtime": p["runtime"] if p["runtime"] in info["runtimes"] else info["runtimes"][0],
                        "mstackRole": p.get("mstackRole", ""), "suggested": p["role"]} for p in sug["people"]]
    yes_llm = [bool(B.claude_bin())]
    def people_step(q):
        head(q)
        while True:
            print("The team:")
            for i, p in enumerate(S["people"], 1): print(f"  {i}. {p['name'] or '(no name yet)'}: {p['role']} ({p['runtime']})")
            if S.get("focus"): print(f"How it works: {S['focus']}")
            a = input("Enter to keep it, or: e<N> edit, a add, r<N> remove: ").strip().lower()
            if not a:
                bad = [p for p in S["people"] if len(p["name"].split()) < 2 or not p["role"]]
                if not bad: return
                print("  every person needs a first name and surname, and a role (e<N> to edit)"); continue
            if a == "a" and len(S["people"]) < q.get("max", 8): S["people"].append({"name": "", "role": "", "runtime": info["runtimes"][0], "mstackRole": "", "suggested": ""}); a = f"e{len(S['people'])}"
            m = re.fullmatch(r"([er])(\d+)", a)
            if not m or not 1 <= int(m.group(2)) <= len(S["people"]): print("  e.g. e2 to edit the second person"); continue
            i = int(m.group(2)) - 1
            if m.group(1) == "r":
                if len(S["people"]) > 1: S["people"].pop(i)
                continue
            p = S["people"][i]; p["name"] = ask("  Name (first name and surname)", p["name"]); p["role"] = ask("  Role", p["role"])
            rt = ask(f"  Runtime ({', '.join(info['runtimes'])})", p["runtime"]); p["runtime"] = rt if rt in info["runtimes"] else p["runtime"]
    def step(qid):
        q = Q[qid]
        if qid == "purpose":
            head(q); was = S.get("purpose")
            S["purpose"] = ""
            while not S["purpose"]: S["purpose"] = " ".join(ask(">", was or "").split())
            if S["purpose"] == was: return
            if yes_llm[0]: yes_llm[0] = yes("Ask Claude Code to suggest names and roles", True)
            suggest()
        elif qid == "name": head(q); S["name"] = ask(">", S.get("name") or sug["name"])[:40]
        elif qid == "vibe": head(q); S["vibe"] = ask(">", S.get("vibe", ""))
        elif qid == "kind":
            head(q); k = choose(q, S["kind"])
            if k != S["kind"]: suggest(k)
        elif qid == "people": people_step(q)
        elif qid == "layout":
            head(q); print(f"  (the team has {len(S['people'])})"); S["layout"] = choose(q, B.layout_for(len(S["people"])) if S.get("layout") == sug.get("layout") else S["layout"])
        elif qid == "mstack":
            head(q)
            for l in q.get("links", []): print(f"  - {l['label']}: {l['url']}")
            print(f"  Our credit page: {q.get('credit')} in the repo ({REPO}/{q.get('credit')})")
            S["mstack"] = yes("Run it with mstack", S.get("mstack", True))
        elif qid == "cards":
            head(q); jira = False
            if info["jiraSite"]: jira = choose(q, "jira" if "jira" in S.get("cards", {}) else "localBoard") == "jira"
            else: print("  (Jira is not set up on this computer: a local board)")
            if jira:
                while True:
                    k = ask(f"  Jira project key on {info['jiraSite']}", (S.get("cards", {}).get("jira") or {}).get("project", "")).upper()
                    if re.fullmatch(r"[A-Z][A-Z0-9]{1,9}", k): S["cards"] = {"jira": {"site": info["jiraSite"], "project": k}}; break
                    print("  capitals and digits, like LAB")
            else:
                while True:
                    k = ask("  Board prefix (2 to 6 capitals)", (S.get("cards", {}).get("localBoard") or {}).get("prefix") or sug["cards"]["localBoard"]["prefix"]).upper()
                    if re.fullmatch(r"[A-Z][A-Z0-9]{1,5}", k): S["cards"] = {"localBoard": {"prefix": k}}; break
                    print("  2 to 6 capitals and digits, like LAB")
        elif qid == "color":
            head(q); print("  " + "  ".join(f"{i}. {c}" for i, c in enumerate(q["options"], 1)))
            while True:
                a = ask("  Number or #rrggbb", S["color"])
                c = q["options"][int(a) - 1] if a.isdigit() and 1 <= int(a) <= len(q["options"]) else a.lower()
                if re.fullmatch(r"#[0-9a-f]{6}", c): S["color"] = c; break
                print("  a number above or a colour like #7c3aed")
        elif qid == "props":   # props for the 3D room: Claude Code's design when it answers, the built-in library's otherwise
            head(q); seed = 0
            while True:
                key = (S["purpose"], S.get("vibe", ""), S["kind"], S["color"], seed)
                if S.get("props_for") != key or S.get("props") is None:
                    if yes_llm[0]: print("  Asking Claude Code to design them (up to two minutes)...")
                    r = (B.props_llm if yes_llm[0] else B.props_rules)(S["purpose"], S.get("vibe", ""), S["kind"], S["color"], seed)
                    if r.get("_why"): print(f"  Claude Code's props were not used ({r['_why']}): the built-in library's instead.")
                    S["props"] = {k: r[k] for k in ("version", "palette", "props")}; S["props_for"] = key
                    S["props_src"] = "Claude Code" if r["_source"] == "llm" else "the built-in library"
                print(f"  {len(S['props']['props'])} props, from {S['props_src']}:")
                for l in B.props_lines(S["props"]): print("    " + l)
                a = input("Enter to keep them, r for another set, n for no props: ").strip().lower()
                if a == "r": seed += 1; continue
                if a == "n": S["props"] = None; S["props_for"] = None; print("  No props: the room as every floor has it.")
                return
    def spec():
        fid = sug["id"] if S["name"] == sug["name"] else B.ascii_word(S["name"].split(" ")[0])[:16]
        out = {k: S[k] for k in ("name", "purpose", "vibe", "kind", "layout", "mstack", "cards", "color") if k in S}
        out["id"] = fid
        if S.get("focus"): out["focus"] = S["focus"]
        if S.get("props"): out["props"] = S["props"]
        out["people"] = []
        for p in S["people"]:
            h = B.ascii_word(p["name"].split(" ")[0])[:16]
            out["people"].append({"name": p["name"], "role": p["role"], "runtime": p["runtime"], "herdrName": h, "slug": f"{h}-{fid}"[:41],
                                  **({"mstackRole": p["mstackRole"]} if p["mstackRole"] and p["role"] == p["suggested"] else {})})
        return out
    print("New floor: a few questions, then the builder's preview. Nothing is built until you type yes.")
    try:
        for q in info["questions"]: step(q["id"])
        while True:
            sp = spec(); pl = B.plan(sp, REPO)
            print("\n" + B.show(pl).replace("Ready: run again with --apply to build it.", "Ready to build."))
            if pl["ok"] and input("\nType yes to build this floor (anything else to change or stop): ").strip().lower() == "yes": break
            a = input(f"Change which answer? ({', '.join(Q)}; Enter to stop, nothing is built): ").strip().lower()
            if a not in Q: print("Stopped. Nothing was built."); return 1
            step(a)
    except (EOFError, KeyboardInterrupt):
        print("\nStopped. Nothing was built."); return 1
    start = yes(f"Also start it now (its server, the phone door and {len(sp['people'])} people: paid agent sessions)", False)
    d = f"{HOME}/.omniloy-team/new-floor"; os.makedirs(d, exist_ok=True)
    f = f"{d}/spec-{sp['id']}-{STAMP}.json"; json.dump(sp, open(f, "w"), indent=2, ensure_ascii=False)
    r = subprocess.run([sys.executable, f"{REPO}/bin/office-new-floor", f, "--apply"] + (["--start"] if start else []))
    print(f"(the spec is kept in {f})")
    return r.returncode

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config"); ap.add_argument("--dry-run", action="store_true"); ap.add_argument("--check", action="store_true")
    ap.add_argument("--no-services", action="store_true", help="do not install the background services (for tests)")
    ap.add_argument("--new-floor", action="store_true", help="the new-floor wizard in the terminal (questions, preview, build on yes)")
    a = ap.parse_args()
    if a.check: sys.exit(check())
    if a.new_floor: sys.exit(new_floor())
    if not a.config: ap.error("--config is required (see setup/office.config.example.json)")
    cfg = json.load(open(a.config))
    o = cfg.get("owner") or {}
    if not o.get("name") or not re.fullmatch(r"[a-z][a-z0-9]{1,15}", o.get("id") or ""): sys.exit('config: owner must be {"name": "Ana", "id": "ana"} (id: lowercase letters and digits, 2 to 16)')
    if o["id"] in RESERVED: sys.exit(f'config: owner id "{o["id"]}" is the name of someone on the team; pick another (for example add a surname initial)')
    bad = [r for r in cfg.get("runtimes") or [] if r not in ("claude", "codex")]
    if bad or not cfg.get("runtimes"): sys.exit('config: runtimes must list what is installed: ["claude"], ["codex"] or ["claude", "codex"]')
    first = not os.path.exists(f"{APPS}/install.json")   # a first install ends with the offer of a new floor
    r = Run(cfg, a.dry_run)
    r.apps(); r.tools(); r.teams(); r.floors_file(); r.people(); r.skills(); r.herdr(); r.names()
    if not a.no_services: r.services()
    r.record()
    for w in r.warn: print("NOTE: " + w)
    print("\nNext: python3 setup/install.py --check   (then continue with setup/SETUP.md)")
    if first and not a.dry_run and sys.stdin.isatty():
        try: go = input("\nAdd a floor of your own now (the new-floor wizard; later: python3 setup/install.py --new-floor)? [y/N]: ").strip().lower() in ("y", "yes")
        except EOFError: go = False
        if go: new_floor()

if __name__ == "__main__": main()
