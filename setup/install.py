#!/usr/bin/env python3
"""Install or update the agent office on this computer (macOS or Linux) from this repo.

  python3 setup/install.py --config office.config.json            install / update
  python3 setup/install.py --config office.config.json --dry-run  say what would happen, change nothing
  python3 setup/install.py --check                                only check what is installed and working
  ... --force              also replace live files that were edited by hand since the last install (see below)
  ... --protocol-sections  apply the protocol sections that follow the repo without asking (you approved them)
  ... --keep PATH          leave this live file as it is even with --force (repeatable; e.g. a role file with a live-only rule)
  ... --only-services      install or update only the background services (LaunchAgents): a separate step, run
                           only with the owner's yes. A normal run never touches them.
  ... --login-resume       with --only-services: also com.omniloy.office-up (replaces com.omniloy.offices), which at
                           login restarts the people who were running: paid sessions, so only with the owner's yes
  ... --skills-home DIR    write each skill once to DIR/<name> (a skills repo you keep) and link it into the runtimes'
                           skills folders, instead of copying it into each; a name already taken there is left alone
  ... --no-services        accepted for older instructions; a normal run already leaves the services alone
  python3 setup/install.py --new-floor                            the new-floor wizard in the terminal: the questions,
                                                                  the builder's preview, built only on your yes

It copies the apps, tools, Herdr panels, skills and role instructions to their places, filling in the owner's
name, and mstack (mstack/) into every floor's folder as that floor's own project skills. It never overwrites a team folder that already exists (people, protocols, memory, requests): those are yours.
It does not install Herdr, Node, Claude Code, Codex or Tailscale, and it never starts agents: setup/SETUP.md
tells the installing agent how to do those with the user's go-ahead.

Safe updates:
- It looks before it writes: every destination is checked first, and when a live file was edited by hand (below)
  the run stops before changing anything at all, so an update never leaves half a new install behind.
- Every file it replaces is copied first to ~/.omniloy-office/backups/<date>/ (same path under the home folder).
  That includes the generated ones: remote.json and the LaunchAgents.
- It never writes through a symbolic link: a destination inside a linked folder (a skill linked to another repo) or
  that is itself a link is left alone and listed.
- It remembers what it wrote (~/.omniloy-office/installed.json). A live file that differs both from the repo and
  from what the last install wrote was edited by hand: it is NOT replaced, the run ends with a list and a diff for
  each, and only --force replaces them (after the backup). On the first update with this check every file that
  differs counts as edited: read the diffs, bring wanted edits into the repo, then use --force.
- npm dependencies are installed again when an app's package.json or package-lock.json changed.
- A LaunchAgent is reloaded only when its file changed. office-up (RunAtLoad: it can restart agents, which are paid
  sessions) is written but never started by the installer: it runs at the next login.
- The Business floor (biz-office, ~/.omniloy-biz) is installed with the lighter mstack: the principles and cited sources.
- A connected machine ("machine": "connected" in the config: a server that is a machine in the owner's Herdr and has
  its own office) gets only the Dev floor (~/.omniloy-team): no Business or Admin floor, no optional floors, no mail
  round. This is not what a room on another machine needs (docs/machines.md): for that the owner's computer runs
  `office-machine prepare <machine>`, which puts the tools and the office app there without this installer.
  An existing ~/.omniloy-team there keeps its own team (whoever its team.json lists): role and memory files are
  written only for the people a floor's team.json lists.
- The protocol sections that follow the repo are shown as a diff and applied only with a yes (or --protocol-sections).
- What an earlier version installed for the link to "other buildings" (a feature that is gone) is removed: its
  background service is stopped and deleted, its program files and its tool are deleted, and so is what it kept in
  ~/.omniloy-team (peers.json held keys, so those files are deleted without a backup copy). The output lists them.
"""
import sys, os, json, re, shutil, subprocess, argparse, datetime, filecmp, glob, hashlib, difflib, shlex, stat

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
def connected(cfg):
    """A connected machine ("machine": "connected"): a server that is a machine in the owner's Herdr with its own office. It
    only ever gets the Dev floor (~/.omniloy-team): no Business or Admin floor, no optional floors, no mail round."""
    return (cfg or {}).get("machine") == "connected"
def fixed(cfg):
    """The fixed floors this config installs: all three, or only Dev on a connected machine."""
    return {"dev": TEAMS["dev"]} if connected(cfg) else dict(TEAMS)
def members(kind, d):
    """The slugs of the people on a floor: its team.json when it exists (an existing team keeps its own people), else
    the repo's. Role and memory files are written only for them."""
    for f in (f"{d}/team.json", f"{REPO}/teams/{kind}/team.json"):
        try: return {p["slug"] for p in json.load(open(f))["personas"]}
        except Exception: continue
    return set()
MSTACK = f"{REPO}/mstack"   # the shared skill set every floor runs (docs/mstack.md)
MX_SKILLS = 44              # mx- skills in mstack/skills; --check and the tests count them on every floor
REPO_ONLY = {"tests", "mstack-vendor"}   # bin/ entries that stay in the repo (dev tools and their tests)
SU = f"{HOME}/.config/systemd/user"
LINUX = sys.platform.startswith("linux")
BIZ = f"{HOME}/.omniloy-biz"
RESERVED = {"lucia", "daniel", "marta", "kenji", "irene", "pablo", "elena", "zeus", "ines", "gonzalo", "lorena", "alvaro", "all", "team", "owner"}
STAMP = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
BACKUPS = f"{APPS}/backups/{STAMP}"
MANIFEST = f"{APPS}/installed.json"
sys.dont_write_bytecode = True; sys.path.insert(0, f"{REPO}/bin")
import teamlib   # the floors list, as the tools read it
def sha(b): return hashlib.sha256(b).hexdigest()
# The protocol sections that follow the repo (applied only with the owner's yes, see carry_sections)
SECTIONS = [("## Names outside the office", "the rule that nothing outside the office names the team"),
            ("## Commands for ", "the section on commands for the owner's terminal")]
# A new memory file: the two sections the protocol and team-memory ask for, never a dated log
MEMORY = ("# {name}: memory\n\n## Open now\n(one line per thing in progress: its state and who you are waiting on; remove it when it closes)\n\n"
          "## How things work here\n(reusable lessons only, at most about 25 short bullets; edit lines in place instead of appending)\n")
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

def fresh(dst, data, mode):
    """A new temporary file next to dst, created exclusively (never an existing file or link), holding data."""
    import tempfile
    fd, tmp = tempfile.mkstemp(prefix=f".{os.path.basename(dst)}.", suffix=".installing", dir=os.path.dirname(dst))
    try:
        with os.fdopen(fd, "wb") as f: f.write(data)
        os.chmod(tmp, mode); return tmp
    except BaseException:
        try: os.remove(tmp)
        except OSError: pass
        raise
class Run:
    def __init__(self, cfg, dry, force=False, sections=False, keep=(), quiet=False, resume=False, skills_home=None):
        self.cfg, self.dry, self.done, self.warn = cfg, dry, [], []
        self.skills_home = os.path.abspath(os.path.expanduser(skills_home)) if skills_home else None   # --skills-home
        self.resume = resume   # --login-resume: com.omniloy.office-up replaces com.omniloy.offices (it resumes people at login)
        self.force, self.sections, self.quiet = force, sections, quiet
        self.keep = {os.path.abspath(os.path.expanduser(k)) for k in keep}
        self.drift, self.wrote, self.changed, self.backed, self.linked, self.kept = [], {}, set(), 0, [], []
        try: self.manifest = json.load(open(MANIFEST)).get("files", {})
        except Exception: self.manifest = {}
        o = cfg["owner"]
        self.tokens = {"__OWNER_ID__": o["id"], "__OWNER__": o["name"], "__LANGUAGE__": cfg.get("language") or "English"}
    def say(self, s):
        self.done.append(s)
        if not self.quiet: print(("would: " if self.dry else "ok: ") + s)
    def render(self, text, extra=None):
        for k, v in {**(extra or {}), **self.tokens}.items(): text = text.replace(k, v)
        return text
    def carry_sections(self, src, dst, heads):
        """Some sections of a protocol that is otherwise kept follow the repo (how to hand the owner a command, the rule
        on names outside the office): they must match what the apps and tools do now. They change the agents' rules,
        so the change is shown as a diff and applied only with a yes (asked here when someone is at the keyboard, or
        --protocol-sections). Without it nothing changes and the proposal is left next to the file as .proposed."""
        if not (os.path.exists(src) and os.path.exists(dst)): return
        def cut(t, head):
            i = t.find("\n" + head)
            if i < 0: return None
            # a section ends at the next heading, or where the floor's skills block starts (written by the office's
            # skills panel, skills.mjs): that block is the owner's, never part of a section that follows the repo
            ends = [k for k in (t.find("\n## ", i + 1), t.find("\n<!-- skills:begin", i + 1)) if k >= 0]
            j = min(ends) if ends else -1; return (i + 1, len(t) if j < 0 else j + 1)
        new = self.render(open(src, encoding="utf-8").read()); old = out = open(dst, encoding="utf-8").read(); whats = []
        for head, what in heads:
            a, b = cut(new, head), cut(out, head)
            if not a: continue
            sec = new[a[0]:a[1]].rstrip("\n") + "\n"
            nxt = out[:b[0]] + sec + ("\n" if b[1] < len(out) else "") + out[b[1]:] if b else out.rstrip("\n") + "\n\n" + sec
            if nxt != out: whats.append(what); out = nxt
        if out == old: return
        what = " and ".join(whats)
        if self.dry:   # looking first: the .proposed it would leave must not replace one edited by hand
            self.side_write(f"{dst}.proposed", out.encode("utf-8"))
            self.say(f"{dst}: {what} differs from the repo; it would be shown as a diff and applied only with a yes"); return
        diff = "".join(difflib.unified_diff(old.splitlines(True), out.splitlines(True), f"{dst} (now)", f"{dst} (proposed)", n=2))
        ok = self.sections
        if not ok and sys.stdin.isatty():
            print(f"\n{dst}: {what} differs from the repo. The change:\n{diff}")
            ok = input("Apply it? [y/N] ").strip().lower() in ("y", "yes", "s", "si", "sí")
        if self.link_in(dst):
            if (dst, self.link_in(dst)) not in self.linked: self.linked.append((dst, self.link_in(dst)))
            return
        if not ok:
            if not self.side_write(f"{dst}.proposed", out.encode("utf-8")): return
            self.warn.append(f"{dst}: {what} differs from the repo and was NOT changed. The proposal is {os.path.basename(dst)}.proposed: "
                             f"show the user `diff {dst} {dst}.proposed`, and with their yes copy it over (or rerun with --protocol-sections)")
            return
        if not self.side_write(dst, out.encode("utf-8"), check=False): return
        self.say(f"{dst}: {what} brought up to date with your yes (the file as it was is in {BACKUPS})")
    def side_write(self, dst, data, check=True):
        """Write a file next to the user's own (a .proposed or .new proposal, or a protocol change approved with a
        yes): never through a symbolic link, the file it replaces backed up first, written atomically. A proposal
        that was edited since the install wrote it counts as edited by hand, like any installed file: the run stops
        before writing anything unless --force (check=False: the user's own file, changed only with their yes).
        Returns False when it was left alone."""
        ln = self.link_in(dst)
        if ln:
            if (dst, ln) not in self.linked: self.linked.append((dst, ln))
            return False
        if os.path.exists(dst):
            cur = open(dst, "rb").read()
            if cur == data:
                if check: self.wrote[dst] = sha(data)
                return True
            if os.path.abspath(dst) in self.keep: self.kept.append(dst); return False
            if check and sha(cur) != self.manifest.get(dst) and not self.force:
                self.drift.append((dst, cur, data)); return False
            if self.dry: return True
            self.backup(dst)
        if self.dry: return True
        mode = os.stat(dst).st_mode & 0o777 if os.path.exists(dst) else 0o644
        os.replace(fresh(dst, data, mode), dst)
        if check: self.wrote[dst] = sha(data)
        return True
    def backup(self, dst):
        """A copy of a file about to be replaced, under ~/.omniloy-office/backups/<date>/ (never next to it: a .bak in an
        app's public/ folder would be served, and one in ~/.local/bin is on the PATH)."""
        if self.dry or not os.path.exists(dst): return
        rel = os.path.relpath(dst, HOME) if dst.startswith(HOME + "/") else dst.lstrip("/")
        os.makedirs(os.path.dirname(f"{BACKUPS}/{rel}"), exist_ok=True); shutil.copy2(dst, f"{BACKUPS}/{rel}"); self.backed += 1
    def put(self, src, dst, mode=None, keep_existing=False, tokens=None, **_):
        """Copy one file, filling in the placeholders when it is text (tokens: a floor's own, see floor_tokens).
        Returns True when dst changed."""
        raw = open(src, "rb").read()
        try: data = self.render(raw.decode("utf-8"), tokens).encode("utf-8")
        except UnicodeDecodeError: data = raw
        return self.put_data(data, dst, mode, keep_existing, src=src)
    def link_in(self, dst):
        """The first symbolic link on the way from the home folder to dst (dst included), or ''."""
        p = os.path.abspath(dst)
        rel = os.path.relpath(p, HOME) if p.startswith(HOME + "/") else None
        if rel is None: return p if os.path.islink(p) else ""
        cur = HOME
        for part in rel.split(os.sep):
            cur = os.path.join(cur, part)
            if os.path.islink(cur): return cur
        return ""
    def put_data(self, data, dst, mode=None, keep_existing=False, src=None):
        """Write bytes to dst. A live file that was edited since the last install (it matches neither the repo nor what
        was installed) is left alone and reported, unless --force; one named with --keep, or reached through a
        symbolic link, is never written. Returns True when dst changed."""
        ln = self.link_in(dst)
        if ln:   # e.g. ~/.claude/skills/<name> linked to another repo: writing would change that repo's file
            if (dst, ln) not in self.linked: self.linked.append((dst, ln))
            return False
        if os.path.exists(dst):
            cur = open(dst, "rb").read()
            if cur == data:
                self.wrote[dst] = sha(data)
                want = mode if mode else (os.stat(src).st_mode & 0o777 if src and os.path.exists(src) else None)   # scripts the skills call by path keep their executable bit
                if want and not self.dry and (os.stat(dst).st_mode & 0o777) != want: os.chmod(dst, want)
                return False
            if keep_existing:
                self.side_write(dst + ".new", data)
                self.warn.append(f"{dst} already exists and differs from the repo; yours was kept and the repo's version is next to it as {os.path.basename(dst)}.new")
                return False
            if os.path.abspath(dst) in self.keep:
                self.kept.append(dst); return False
            if sha(cur) != self.manifest.get(dst) and not self.force:
                self.drift.append((dst, cur, data)); return False
            self.backup(dst)
        if not self.dry:
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            os.replace(fresh(dst, data, mode or (os.stat(src).st_mode & 0o777 if src and os.path.exists(src) else (os.stat(dst).st_mode & 0o777 if os.path.exists(dst) else 0o644))), dst)
        self.wrote[dst] = sha(data); self.changed.add(dst)
        return True
    def report_drift(self):
        """The live files that were edited by hand: listed, with a diff each, and left as they are."""
        if not self.drift: return 0
        out = f"{BACKUPS}/drift"
        print(f"\n{len(self.drift)} live file(s) were edited since the last install and differ from the repo. They were NOT replaced:")
        for dst, cur, data in self.drift:
            rel = os.path.relpath(dst, HOME) if dst.startswith(HOME + "/") else dst.lstrip("/")
            try:
                d = "".join(difflib.unified_diff(cur.decode().splitlines(True), data.decode().splitlines(True), f"{dst} (live)", f"{dst} (repo)", n=2))
                adds = sum(1 for l in d.splitlines() if l.startswith("+") and not l.startswith("+++")); dels = sum(1 for l in d.splitlines() if l.startswith("-") and not l.startswith("---"))
            except UnicodeDecodeError: d, adds, dels = "(binary)\n", 0, 0
            if not self.dry:
                os.makedirs(os.path.dirname(f"{out}/{rel}"), exist_ok=True); open(f"{out}/{rel}.diff", "w").write(d)
            print(f"  {dst}  (repo: +{adds} -{dels} lines)")
        print(("Diffs (live -> repo) are in " + out if not self.dry else "Run without --dry-run to get a diff of each") +
              ". Bring the live edits you want to keep into the repo, then run again; or rerun with --force to replace them (each is backed up first).")
        return 1
    def report_links(self):
        for dst, ln in self.linked:
            print(f"NOTE: {dst} was not written: {ln} is a link to {os.path.realpath(ln)} (the installer never writes through a link; update it there yourself if you want the repo's version)")
        for dst in self.kept: print(f"NOTE: {dst} was kept as it is (--keep)")
    def tree(self, src, dst, skip=(), **kw):  # kw: put()'s mode, keep_existing, tokens
        n = 0
        for root, dirs, files in os.walk(src):
            dirs[:] = [d for d in dirs if d not in ("node_modules", ".git", "__pycache__") and not (root == src and d in skip)]
            for f in files:
                if f in (".DS_Store",) or f.endswith((".log", ".pyc")) or ".bak" in f or f.startswith(".token") or (root == src and f in skip): continue   # .token*: a floor's page token, never copied
                s = os.path.join(root, f); n += self.put(s, os.path.join(dst, os.path.relpath(s, src)), **kw)
        return n

    # ---- steps
    def retired(self):
        """What an earlier version installed and this one no longer has: the link to "other buildings". Its background
        service is stopped and its file deleted (a copy goes to the backups); its program files, its tool and what it
        kept in ~/.omniloy-team are deleted. The data files get no backup copy: peers.json held keys."""
        svc = f"{SU}/omniloy-peer-link.service" if LINUX else f"{LA}/com.omniloy.peer-link.plist"
        gone = []
        if os.path.lexists(svc):
            if not self.dry:
                self.backup(svc)
                try:
                    if LINUX: subprocess.run(["systemctl", "--user", "disable", "--now", "omniloy-peer-link.service"], capture_output=True)
                    else: subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/com.omniloy.peer-link"], capture_output=True)
                except FileNotFoundError: pass
                os.remove(svc)
            gone.append(svc)
        old = [f"{BIN}/team-peer"] + [f"{APPS}/{app}/{f}" for app in ("team-office", "biz-office") for f in ("peer-link.mjs", "peers.mjs", "public/js/peers.js", "public/js/back.js", "public/js/guest.js")]
        old += [f"{TEAMS['dev']}/{f}" for f in ("peers.json", "peers-seen.json", "peer-slots.json", "peer-outbox.json", "building.json")] + sorted(glob.glob(f"{TEAMS['dev']}/push/peer-*.json"))
        for f in old:
            if not (os.path.isfile(f) or os.path.islink(f)): continue
            if not self.dry: os.remove(f)
            gone.append(f); self.manifest.pop(f, None)
        if gone: self.say(f'the old link to "other buildings" is gone from this version: {len(gone)} leftover file(s) removed (its service stopped; no copy kept of its data, which held keys): ' + ", ".join(x.replace(HOME, "~") for x in gone))
    def apps(self):
        for name, src in (("team-office", "offices/team-office"), ("biz-office", "offices/biz-office"), ("artifacts", "services/artifacts")):
            if name == "biz-office" and connected(self.cfg): continue   # no Business floor on a connected machine
            n = self.tree(f"{REPO}/{src}", f"{APPS}/{name}")
            self.say(f"{name}: {n} file(s) written to {APPS}/{name}")
            deps = {f"{APPS}/{name}/package.json", f"{APPS}/{name}/package-lock.json"} & self.changed   # B38: new or changed dependencies
            if not os.path.isdir(f"{APPS}/{name}/node_modules") or deps:
                if not npm(): self.warn.append(f"npm was not found: run `npm install --omit=dev` in {APPS}/{name} after installing Node"); continue
                if not self.dry and not self.quiet:
                    r = subprocess.run([npm(), "install", "--omit=dev", "--no-audit", "--no-fund"], cwd=f"{APPS}/{name}", capture_output=True, text=True, env={**os.environ, "PATH": os.path.dirname(npm()) + ":" + os.environ.get("PATH", "")})
                    if r.returncode: self.warn.append(f"npm install failed in {APPS}/{name}: {r.stderr.strip()[-300:]}"); continue
                self.say(f"{name}: dependencies installed")
    def tools(self):
        n = self.tree(f"{REPO}/bin", BIN, skip=REPO_ONLY, mode=0o755)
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
        if BIN not in os.environ.get("PATH", "").split(":"): self.warn.append(f"{BIN} is not on PATH: add `export PATH=\"$HOME/.local/bin:$PATH\"` to your shell startup file (~/.zshrc or ~/.bashrc) (agents need the team-* tools)")
    def floors(self):
        """The fixed floors plus the optional ones this config asks for ("floors": ["misc"]); only Dev on a connected machine."""
        if connected(self.cfg): return fixed(self.cfg)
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
            self.carry_sections(f"{src}/PROTOCOL.md", f"{d}/PROTOCOL.md", SECTIONS)
            mine = members(kind, d)
            for p in json.load(open(f"{src}/team.json"))["personas"]:
                if p["slug"] not in mine: continue   # not on this floor's team (an existing team keeps its own people)
                m = f"{d}/memory/{p['slug']}.md"
                if not os.path.exists(m) and not self.dry: open(m, "w").write(MEMORY.format(name=p["name"]))
            self.mstack(kind, d)
            if kind == "misc": self.misc(src, d)
        for f in teamlib.floors():   # the other floors' protocols (made with office-new-floor, or by hand) get the same sections, with the same yes
            if f["path"] not in self.floors().values() and os.path.exists(f"{f['path']}/PROTOCOL.md"): self.carry_sections(f"{REPO}/teams/dev/PROTOCOL.md", f"{f['path']}/PROTOCOL.md", SECTIONS)
        shared = TEAMS["dev"]
        for f, body in (("requests.json", {"next": 1, "items": []}),):
            if not os.path.exists(f"{shared}/{f}") and not self.dry: json.dump(body, open(f"{shared}/{f}", "w"))
        sig = f"{BIZ}/signature.json"   # the Business floor's mail tools read it
        if os.path.isdir(BIZ) and not os.path.exists(sig):
            s = c.get("signature") or {}
            body = {"_about": "The owner's email signature as the business team writes it. In emails prepared from this app the links are joined by appSeparator; the signature the owner types uses ownSeparator, so app emails are recognisable at a glance.",
                    "name": s.get("name") or c["owner"].get("fullName") or c["owner"]["name"], "title": s.get("title") or "", "links": s.get("links") or [], "appSeparator": "  ", "ownSeparator": " | "}
            if not self.dry: json.dump(body, open(sig, "w"), indent=2, ensure_ascii=False)
            self.say(f"{sig} created (edit name, title and links)")
        ts = c.get("tailscale") or {}
        if ts.get("host") and ts.get("logins"):
            body = (json.dumps({"host": ts["host"], "logins": ts["logins"]}, indent=2)).encode()
            if self.put_data(body, f"{shared}/remote.json", 0o600): self.say(f"{shared}/remote.json written: the phone door is open for {len(ts['logins'])} Tailscale login(s)")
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
        self.agents_link(d)
        self.work_dirs(d)
    def agents_link(self, d):
        """The same skills for every CLI, not only Claude Code: Antigravity, Codex and pi read .agents/skills (opencode
        reads both), so <team>/.agents/skills is a link to .claude/skills: one copy, an update reaches them all. A real
        .agents/skills folder someone made is left alone."""
        if self.dry or os.path.lexists(f"{d}/.agents/skills"): return
        os.makedirs(f"{d}/.agents", exist_ok=True)
        os.symlink("../.claude/skills", f"{d}/.agents/skills")
        self.say(f"{d}/.agents/skills -> .claude/skills (the floor's skills for Antigravity, Codex, pi, opencode)")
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
        want = [d for d in reg.DEFAULTS if d["id"] == "team" or (not connected(self.cfg) and (d["id"] == "biz" or d["id"] in (self.cfg.get("floors") or [])))]
        listed = {(int(x["port"]), x["dir"]) for x in (have or [])} | {x["dir"] for x in (have or [])}
        new = [{k: v for k, v in d.items() if k != "look"} for d in want if d["dir"] not in listed]
        if not new: self.say(f"floor registry {reg.path()}: every floor of this config is listed"); return
        if not self.dry: reg.save((have or []) + new)
        self.say(f"floor registry {reg.path()}: " + ", ".join(f"{d['name']} {d['port']}" for d in new) + (" added" if have else " (new file)"))
    def people(self):
        n = 0; linked = 0
        personal = f"{HOME}/.claude-personal/agents"
        for kind, d in self.floors().items():
            mine = members(kind, d)
            for f in glob.glob(f"{REPO}/teams/{kind}/agents/*.md"):
                if os.path.basename(f)[:-3] not in mine: continue   # only the people this floor's team.json lists
                dst = f"{HOME}/.claude/agents/{os.path.basename(f)}"; n += self.put(f, dst)
                if kind in OPTIONAL and os.path.isdir(personal) and not os.path.lexists(f"{personal}/{os.path.basename(f)}"):
                    if not self.dry: os.symlink(dst, f"{personal}/{os.path.basename(f)}")
                    linked += 1
        self.say(f"role instructions: {n} file(s) written to ~/.claude/agents (Codex people are sent the same text)" + (f"; {linked} linked into {personal}" if linked else ""))
    def skills(self):
        have = self.cfg.get("runtimes") or ["claude"]
        if self.skills_home: return self.linked_skills(have)
        dests = [f"{HOME}/.claude/skills"] + ([f"{HOME}/.codex/skills", f"{HOME}/.agents/skills"] if "codex" in have else [])
        for d in dests:
            n = self.tree(f"{REPO}/skills", d)
            self.say(f"skills: {n} file(s) written to {d}")
    def linked_skills(self, have):
        """--skills-home DIR: each skill is written once, to DIR/<name> (e.g. a skills repo the owner keeps), and the
        runtimes' skills folders get a link to it. A skill whose name is already taken there by something else (another
        link, a folder of the owner's) is left alone entirely: neither written nor linked."""
        home = self.skills_home
        dests = [f"{HOME}/.claude/skills"] + [d for d in (f"{HOME}/.agents/skills", f"{HOME}/.codex/skills") if "codex" in have and os.path.isdir(d)]
        n, made = 0, 0
        for name in sorted(os.listdir(f"{REPO}/skills")):
            src = f"{REPO}/skills/{name}"
            if not os.path.isdir(src): continue
            taken = [f"{d}/{name}" for d in dests if os.path.lexists(f"{d}/{name}") and os.path.realpath(f"{d}/{name}") != os.path.realpath(f"{home}/{name}")]
            if taken: self.say(f"skills: {name} left alone ({taken[0]} is not a link to {home}/{name})"); continue
            n += self.tree(src, f"{home}/{name}")
            for d in dests:
                if os.path.lexists(f"{d}/{name}"): continue
                made += 1
                if not self.dry: os.makedirs(d, exist_ok=True); os.symlink(f"{home}/{name}", f"{d}/{name}")
        self.say(f"skills: {n} file(s) written to {home}" + (f", {made} new link(s) in {', '.join(dests)}" if made else f", linked from {', '.join(dests)}"))
    def herdr(self):
        if not os.path.isdir(HERDR): self.warn.append("Herdr has not been opened yet on this computer (no ~/.config/herdr-app): open it once, then run the installer again to add the panels"); return
        n = self.tree(f"{REPO}/herdr/mods", f"{HERDR}/mods") + self.tree(f"{REPO}/herdr/layouts", f"{HERDR}/layouts")
        self.say(f"Herdr panels and layout: {n} file(s) written")
    def services(self):
        nd = node()
        if not nd: self.warn.append("node was not found: the artifacts server and the offices cannot start until Node is installed"); return
        path = f"{os.path.dirname(nd)}:{BIN}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"  # /usr/sbin: office-restart uses lsof
        def plist(label, args, cwd, log, keep):
            a = "".join(f"<string>{x}</string>" for x in args)
            return (f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n'
                    f'<key>Label</key><string>{label}</string>\n<key>ProgramArguments</key><array>{a}</array>\n<key>WorkingDirectory</key><string>{cwd}</string>\n'
                    f'<key>RunAtLoad</key><true/>{"<key>KeepAlive</key><true/>" if keep else ""}\n<key>StandardOutPath</key><string>{log}</string><key>StandardErrorPath</key><string>{log}</string>\n'
                    f'<key>EnvironmentVariables</key><dict><key>PATH</key><string>{path}</string></dict>\n</dict></plist>\n')
        jobs = [("com.omniloy.artifacts", [nd, f"{APPS}/artifacts/server.mjs"], f"{APPS}/artifacts", f"{TEAMS['dev']}/artifacts/.server.log", True),
                # after a reboot: floors, watchdog, and the people who were running, each back in their own conversation
                ("com.omniloy.office-up", ["/usr/bin/python3", f"{BIN}/office-up", "--wait", "600"], HOME, f"{TEAMS['dev']}/logs/office-up.log", False),
                # the watchdog (team-watch run): nudges, the outbox of messages held for busy people, the memory check.
                # Started at login and again by launchd if it dies; a second copy (office-up, office-restart, an old
                # "watchdog" terminal) only stands by on its lock, so it never runs twice.
                ("com.omniloy.watchdog", ["/usr/bin/python3", f"{BIN}/team-watch", "run"], TEAMS["dev"], f"{TEAMS['dev']}/logs/watchdog.log", True)]
        # the Business floor's email rounds (every 10 minutes it checks whether a round is due), when the config asks for them
        if self.cfg.get("mailRound") and not LINUX and not connected(self.cfg): jobs.append(("com.omniloy.mail-round", ["/usr/bin/python3", f"{BIN}/team-mail-round"], HOME, f"{BIZ}/mail-round.log", False))
        if not self.resume:   # office-up restarts paid sessions at login: only with --login-resume (the owner's own yes)
            jobs = [j for j in jobs if j[0] != "com.omniloy.office-up"]
            if os.path.exists(f"{LA}/com.omniloy.office-up.plist"):
                self.warn.append(f"{LA}/com.omniloy.office-up.plist is installed from before: at login it restarts the people who were running "
                                 f"(paid sessions). Left as it is; to stop it: launchctl bootout gui/{os.getuid()}/com.omniloy.office-up and delete the file")
            self.say("com.omniloy.office-up not set up (it resumes people at login: --login-resume, with the owner's yes); "
                     + ("com.omniloy.offices still starts the floors at login" if os.path.exists(f"{LA}/com.omniloy.offices.plist") else "nothing starts the floors at login"))
        if LINUX: return self.systemd(jobs, path)
        old = f"{LA}/com.omniloy.offices.plist"   # replaced by com.omniloy.office-up: backed up, then unloaded
        if self.resume and os.path.exists(old):
            if not self.dry:
                self.backup(old)
                subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/com.omniloy.offices"], capture_output=True); os.remove(old)
            self.say(f"com.omniloy.offices removed (replaced by com.omniloy.office-up; the file is in {BACKUPS})")
        uid = os.getuid()
        def loaded(label): return subprocess.run(["launchctl", "print", f"gui/{uid}/{label}"], capture_output=True).returncode == 0
        for label, args, cwd, log, keep in jobs:
            f = f"{LA}/{label}.plist"
            if not self.dry: os.makedirs(LA, exist_ok=True); os.makedirs(os.path.dirname(log), exist_ok=True)
            body = plist(label, args, cwd, log, keep)
            if label == "com.omniloy.mail-round": body = body.replace("<key>RunAtLoad</key><true/>", "<key>RunAtLoad</key><true/><key>StartInterval</key><integer>600</integer>")
            changed = self.put_data(body.encode(), f, 0o644)
            if f in [d for d, _, _ in self.drift] or (not changed and not os.path.exists(f)): continue   # left as it is (reported)
            if label == "com.omniloy.office-up":   # RunAtLoad and it may restart agents: never started from here
                self.say(f"{label} {'written' if changed else 'unchanged'}: it runs at the next login (start it now only with the owner's yes: launchctl bootstrap gui/{uid} {f})")
                continue
            if not changed and loaded(label): self.say(f"{label} unchanged and running"); continue
            if not self.dry:
                subprocess.run(["launchctl", "bootout", f"gui/{uid}/{label}"], capture_output=True)
                r = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", f], capture_output=True, text=True)
                if r.returncode: self.warn.append(f"{label} could not be loaded: {r.stderr.strip()[:200]}")
            self.say(f"{label} {'installed' if changed else 'loaded'} (starts at login{', kept alive' if keep else ''})")
    def systemd(self, jobs, path):
        for label, args, cwd, log, keep in jobs:
            unit = "omniloy-" + label.rsplit(".", 1)[1]; f = f"{SU}/{unit}.service"; up = unit == "omniloy-office-up"
            run = "Restart=always\n" if keep else "Type=oneshot\n" + ("RemainAfterExit=yes\n" if up else "")
            body = (f"[Unit]\nDescription={unit}\n\n[Service]\n{run}ExecStart={' '.join(shlex.quote(x) for x in args)}\nWorkingDirectory={cwd}\nEnvironment=PATH={path}\n"
                    f"StandardOutput=append:{log}\nStandardError=append:{log}\n" + ("\n[Install]\nWantedBy=default.target\n" if keep or up else ""))
            if not self.dry: os.makedirs(SU, exist_ok=True); os.makedirs(os.path.dirname(log), exist_ok=True)
            changed = self.put_data(body.encode(), f, 0o644)
            if f in [d for d, _, _ in self.drift] or (not changed and not os.path.exists(f)): continue   # left as it is (reported)
            def sc(*a):
                try: return subprocess.run(["systemctl", "--user", *a], capture_output=True, text=True)
                except FileNotFoundError: return subprocess.CompletedProcess([], 127, "", "systemctl was not found on this computer")
            if up:   # it may restart agents: enabled so it runs at the next login, never started from here
                self.say(f"{unit} {'written' if changed else 'unchanged'}: it runs at the next login (start it now only with the owner's yes: systemctl --user start {unit}.service)")
                if not self.dry and changed:
                    d = sc("daemon-reload"); d.returncode and self.warn.append(f"systemd could not reload its units: {d.stderr.strip()[:200]}")
                    r = sc("enable", f"{unit}.service")
                    if r.returncode: self.warn.append(f"{unit} could not be enabled: {r.stderr.strip()[:200]}")
                continue
            if not changed and not self.dry and sc("is-active", f"{unit}.service").returncode == 0: self.say(f"{unit} unchanged and running"); continue
            if not self.dry:
                d = sc("daemon-reload"); d.returncode and self.warn.append(f"systemd could not reload its units: {d.stderr.strip()[:200]}")
                r = sc("enable", "--now", f"{unit}.service")
                if r.returncode: self.warn.append(f"{unit} could not be loaded: {r.stderr.strip()[:200]}")
            self.say(f"{unit} {'installed' if changed else 'loaded'} (starts at login{', kept alive' if keep else ''})")
    def names(self):
        """Nothing that leaves the office names the team: the check runs before every outgoing write in Claude Code."""
        if "claude" not in (self.cfg.get("runtimes") or ["claude"]): self.warn.append("Codex has no check before each write: there the rule on team names rests on the protocol and on team-jira and team-draft"); return
        if self.dry: self.say("team-names install: the check on team names would be turned on in Claude Code"); return
        r = subprocess.run(["/usr/bin/python3", f"{BIN}/team-names", "install"], capture_output=True, text=True)
        if r.returncode: self.warn.append(f"the check on team names could not be turned on: {r.stderr.strip()[:200]}; run `team-names install` yourself")
        else: self.say("the check on team names is on: " + "; ".join(r.stdout.strip().splitlines()))
    def featured(self):
        """Each persona starts (and resumes, and comes back from a compaction) with the floor's featured skills."""
        if "claude" not in (self.cfg.get("runtimes") or ["claude"]): return
        if self.dry: self.say("team-skills install: sessions would start with the floor's featured skills"); return
        r = subprocess.run(["/usr/bin/python3", f"{BIN}/team-skills", "install"], capture_output=True, text=True)
        if r.returncode: self.warn.append(f"the featured-skills note could not be turned on: {r.stderr.strip()[:200]}; run `team-skills install` yourself")
        else: self.say("the featured-skills note is on: " + "; ".join(r.stdout.strip().splitlines()))
    def record(self):
        if self.dry: return
        os.makedirs(APPS, exist_ok=True)
        json.dump({**self.cfg, "repo": REPO, "installed": datetime.datetime.now().isoformat(timespec="seconds")}, open(f"{APPS}/install.json", "w"), indent=2, ensure_ascii=False)
        # what this install wrote (or found already equal): the next one replaces only files still like this
        files = {**self.manifest, **self.wrote}
        tmp = f"{MANIFEST}.tmp"; json.dump({"updated": STAMP, "repo": REPO, "files": files}, open(tmp, "w"), indent=1); os.replace(tmp, MANIFEST)
        if self.backed: self.say(f"{self.backed} replaced file(s) backed up in {BACKUPS}")

def check():
    """What is installed and whether it answers. Prints one line per item; exit code 1 when something needed is missing."""
    import urllib.request
    bad = 0
    try: cfg = json.load(open(f"{APPS}/install.json"))   # what the last install was asked for ("machine": "connected")
    except Exception: cfg = {}
    teams = fixed(cfg)
    def line(ok, name, detail=""):
        nonlocal bad; print(f"{'ok ' if ok else 'NO '} {name}{': ' + detail if detail else ''}"); bad += 0 if ok else 1
    def opt(ok, name, detail=""): print(f"{'ok ' if ok else '-- '} {name}{': ' + detail if detail else ''}")
    line(sys.platform in ("darwin", "linux"), "macOS or Linux", "" if sys.platform in ("darwin", "linux") else "this system is built for macOS (launchd, Keychain) or Linux (systemd, token file)")
    line(bool(node()), "node", node() or "install Node 20 or newer")
    line(bool(herdr_app()), "Herdr app", herdr_app() or "curl -fsSL https://releases.herdr.dev/app/install.sh | sh")
    line(bool(herdr_core()), "herdr-core (hc)", herdr_core() or "installed by Herdr on first start")
    line(bool(shutil.which("lsof")), "lsof (office-restart finds the ports' owners)", "" if shutil.which("lsof") else "sudo pacman -S lsof" if LINUX else "built into macOS")
    cl, cx = which("claude"), which("codex")
    line(bool(cl or cx), "an agent CLI", ", ".join(x for x in (cl and "claude", cx and "codex") if x) or "install Claude Code or Codex")
    for name in ("team-office", "artifacts") + (() if connected(cfg) else ("biz-office",)): line(os.path.exists(f"{APPS}/{name}/server.mjs") and os.path.isdir(f"{APPS}/{name}/node_modules"), f"app {name}")
    line(os.path.exists(f"{APPS}/team-office/floor-off.mjs"), "stand-in for floors turned off (office-floor)")
    for t in ("team-ask", "team-card", "team-person", "team-deliver", "team-watch", "omniloy-team", "office-restart", "office-up", "office-floor", "team-artifact", "team-memory", "team-names", "team-skills", "team-worktree", "team-usage", "team-context", "team-state", "team-handover", "team-knowledge", "team-recall",
              "team-board", "team-evidence", "team-verify", "team-lanes", "smells", "office-floors", "office-new-floor", "team-activity", "team-queue",
              "team-jobs", "team-starter", "team-worker", "team-jobs-import", "office-machine"): line(os.access(f"{BIN}/{t}", os.X_OK), f"tool {t}")
    line(os.path.exists(f"{BIN}/teamlib.py"), "tool library teamlib.py (the team-* tools import it)")
    try: mark = open(f"{BIN}/.agent-office-repo").read().strip()
    except Exception: mark = ""
    opt(os.path.exists(f"{mark}/setup/new-floor-questions.json"), "repo path for office-new-floor", mark or f"{BIN}/.agent-office-repo missing: run setup/install.py again")
    for kind, d in teams.items(): line(os.path.exists(f"{d}/team.json"), f"team folder {d}")
    if connected(cfg): opt(True, "connected machine: only the Dev floor is installed here (no Business or Admin floor, no mail round)")
    reg = registry(); FLOORS = reg.load()
    r = subprocess.run([sys.executable, f"{REPO}/bin/office-floors", "check"], capture_output=True, text=True)
    line(r.returncode == 0, "floor registry", r.stdout.strip().replace("\n", "; ")[:300])
    for f in FLOORS: line(f["present"], f"{f['name']} ({f['port']}): team folder ~/{f['dir']}")
    for d in sorted({*teams.values(), *(f["teamDir"] for f in FLOORS)}):   # mstack on every floor that is installed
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
    try: on = subprocess.run(["/usr/bin/python3", f"{BIN}/team-skills", "status"], capture_output=True, text=True).stdout
    except Exception: on = ""
    opt(bool(on.strip()) and "OFF" not in on, "featured skills at session start (the Skills panel's choice)", "" if on.strip() and "OFF" not in on else "team-skills install")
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
    # the watchdog: its lock (team-watch alive) says whether `team-watch run` is running; watch.json whether it checked lately
    try: w = subprocess.run(["/usr/bin/python3", f"{BIN}/team-watch", "alive"], capture_output=True, text=True, timeout=20)
    except Exception: w = None
    try: ago = __import__("time").time() - json.load(open(f"{TEAMS['dev']}/watch.json")).get("checkedAt", 0) / 1000
    except Exception: ago = 1e9
    alive = bool(w and w.returncode == 0)
    line(alive and ago < 300, "watchdog runs (team-watch: nudges, held messages, memory check)",
         "" if alive and ago < 300 else (f"{w.stdout.strip()}, but its last check was {int(ago // 60)} min ago (log: ~/.omniloy-team/logs/watchdog.log)" if alive else "team-watch start")
         + ("" if os.path.exists(f"{SU}/omniloy-watchdog.service" if LINUX else f"{LA}/com.omniloy.watchdog.plist") else "; its login job is not installed: run the installer with --only-services"))
    opt(up(4330, "/health") or up(4330, "/"), "voice transcriber on 4330 (optional)")
    opt(bool(tailscale()), "Tailscale (optional, for the phone)", tailscale())
    if not LINUX and not connected(cfg): opt(os.path.exists(f"{LA}/com.omniloy.mail-round.plist"), "email rounds scheduled (optional)")
    try: away = sorted({f["machine"] for f in FLOORS if f.get("machine")})
    except Exception: away = []
    if away: opt(True, f"rooms on other machines: {', '.join(away)} (office-machine status says whether each is reachable and prepared)")
    opt(os.path.exists(f"{TEAMS['dev']}/remote.json"), "phone door remote.json (optional)")
    try:
        t = json.load(open(f"{TEAMS['dev']}/team.json")); j = t.get("jira") or {}
        opt(bool(j.get("site")), "Jira configured (optional)", j.get("site", ""))
        if j.get("site"):
            if LINUX:
                tf = f"{TEAMS['dev']}/jira-token"; ok = os.path.isfile(tf) and stat.S_IMODE(os.stat(tf).st_mode) == 0o600
                line(ok, "Jira token file (mode 0600)", "" if ok else f"install -m 600 /dev/null {tf}, then put the token in it")
            else:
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
    S = {"mstack": True, "mode": (Q.get("mode") or {}).get("default", B.DEFAULT_MODE), "shape": (Q.get("shape") or {}).get("default", B.DEFAULT_SHAPE)}; sug = {}
    STAND = (Q.get("people") or {}).get("standing") or {}   # "Agents that stay" on a jobs floor: 1, the lead alone, unless raised
    def standing(): return S.get("standing", 1) if S["mode"] == "jobs" else 1
    def suggest(kind=None):
        nonlocal sug
        sug = B.suggest(S["purpose"], kind, S.get("vibe", ""), S["mode"], S["shape"], REPO, standing=standing())
        if yes_llm[0]:
            print("  Asking Claude Code for names, roles and how the floor works (a few seconds)...")
            s = B.suggest_llm(S["purpose"], REPO, kind, S.get("vibe", ""), S["mode"], S["shape"], standing=standing())
            if s["_source"] == "llm": sug = s; print("  Claude Code suggested the team below.")
            else: print(f"  Claude Code's suggestion was not used ({s.get('_why')}): the rule-based one instead."); yes_llm[0] = False
        S.update(kind=sug["kind"], layout=sug["layout"], color=sug["color"], focus=sug.get("focus", ""))
        S["people"] = [{"name": "" if re.fullmatch(r"Person \d+", p["name"]) else p["name"], "role": p["role"], "runtime": p["runtime"] if p["runtime"] in info["runtimes"] else info["runtimes"][0],
                        "mstackRole": p.get("mstackRole", ""), "suggested": p["role"]} for p in sug["people"]]
        made.update(p["name"] for p in S["people"])
    made = set()   # the names a suggestion gave: one of these follows the shape when it changes, a typed one never does
    yes_llm = [bool(B.claude_bin())]
    def named(p):   # a first name and surname; a computer-like name (Vanta-3) is one word
        return len(p["name"].split()) >= 2 or B.machine_name(p["name"])
    def stay(n):
        """More agents that stay on a jobs floor than the lead, or fewer: the builder's rule-based suggestion for that
        many (no Claude Code run), put next to what is there. A name or a role that was typed stays; a role that is
        still the suggested one follows the new suggestion (the lead alone is "Lead", the lead of three a coordinator)."""
        got = B.suggest(S["purpose"], S["kind"], S.get("vibe", ""), S["mode"], S["shape"], REPO, standing=n)["people"]
        first = lambda name: name.split()[0].lower() if name.split() else ""
        had = {first(p["name"]) for p in S["people"][:n]} - {""}; out = []
        for i, g in enumerate(got[:n]):
            g = {"name": g["name"], "role": g["role"], "runtime": g["runtime"] if g["runtime"] in info["runtimes"] else info["runtimes"][0], "mstackRole": g.get("mstackRole", ""), "suggested": g["role"]}
            if i >= len(S["people"]): out.append({**g, "name": "" if first(g["name"]) in had else g["name"]}); continue   # that first name is taken here: type another
            p = S["people"][i]
            if not p["role"] or p["role"] == p["suggested"]: p = {**p, "role": g["role"], "suggested": g["role"], "mstackRole": g["mstackRole"]}
            out.append({**p, "name": p["name"] or g["name"]})
        S["people"] = out; S["standing"] = n; made.update(g["name"] for g in got)
    def people_step(q):
        head(q); jobs = S["mode"] == "jobs"; lo, hi = STAND.get("min", 1), STAND.get("max", B.MAX_STANDING)
        if jobs and STAND: print(f"  {STAND.get('label', 'Agents that stay')}: {STAND.get('help', '')}")
        while True:
            n = len(S["people"])
            print("The team:" if not jobs else "The lead (the floor's one standing agent; workers come and go with the jobs, and anyone you add stays on purpose):" if n == 1 else
                  f"The {n} agents that stay (the lead first; each one beyond the lead is a paid session that is always there, and workers still come and go with the jobs):")
            for i, p in enumerate(S["people"], 1): print(f"  {i}. {p['name'] or '(no name yet)'}: {p['role']} ({p['runtime']})")
            if S.get("focus"): print(f"How it works: {S['focus']}")
            a = input("Enter to keep it, or: e<N> edit, a add, r<N> remove" + (f", s<N> agents that stay ({lo} to {hi}; now {n})" if jobs and STAND else "") + ": ").strip().lower()
            m = re.fullmatch(r"s\s*(\d+)", a) if jobs and STAND else None
            if m:
                if lo <= int(m.group(1)) <= hi: stay(int(m.group(1)))
                else: print(f"  {lo} to {hi} agents can stay (1 is the lead alone); to list more, add them one by one with a")
                continue
            if not a:
                bad = [p for p in S["people"] if not named(p) or not p["role"]]
                if not bad: return
                print("  every person needs a first name and surname (a computer: a name like Vanta-3), and a role (e<N> to edit)"); continue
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
        elif qid == "mode":   # jobs (one lead and a board) or the classic team of roles: the people follow from it
            head(q); m = choose(q, S["mode"])
            if m != S["mode"]: S["mode"] = m; suggest(S["kind"])
        elif qid == "shape":   # people or computers: a computer-shaped lead gets a computer-like name, never a person's
            head(q); S["shape"] = choose(q, S["shape"]); lead = S["people"][0]
            if (S["shape"] == "computer") != B.machine_name(lead["name"]) and lead["name"] in ("", sug["people"][0]["name"], S.get("made")):
                S["made"] = lead["name"] = B.lead_name(S["shape"], B.taken_names(REPO), sug["id"])[0] if S["shape"] == "computer" or S["mode"] == "jobs" else ""
                if lead["name"]: print(f"  The lead is called {lead['name']} (change it at the next question).")
            if S["mode"] == "jobs" and len(S["people"]) > 1:   # the other agents that stay: a suggested name follows the shape too
                got = B.suggest(S["purpose"], S["kind"], S.get("vibe", ""), S["mode"], S["shape"], REPO, standing=len(S["people"]))["people"]
                for p, g in zip(S["people"][1:], got[1:]):
                    if p["name"] in made and (S["shape"] == "computer") != B.machine_name(p["name"]): p["name"] = g["name"]; made.add(g["name"])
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
        elif qid == "machine":   # this computer, or a machine Herdr is connected to (docs/machines.md)
            ms = [m["name"] for m in info.get("machines") or [] if m.get("state") == "connected"]
            if not ms: S.pop("machine", None); return   # nothing to ask: Herdr is connected to no other machine
            head(q); here = q.get("here") or {}
            S["machine"] = choose({"options": [{"value": "", "label": here.get("label", "This computer"), "help": here.get("help", "")}] + [{"value": m, "label": m, "help": "a machine Herdr is connected to"} for m in ms]}, S.get("machine", ""))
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
        out = {k: S[k] for k in ("name", "purpose", "vibe", "kind", "mode", "shape", "layout", "mstack", "cards", "color") if k in S}
        out["id"] = fid
        if S.get("focus"): out["focus"] = S["focus"]
        if S.get("props"): out["props"] = S["props"]
        if S.get("machine"): out["machine"] = S["machine"]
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
            sp = spec(); pl = B.machine_plan(sp, sp["machine"], REPO) if sp.get("machine") else B.plan(sp, REPO)
            print("\n" + B.show(pl).replace("Ready: run again with --apply to build it.", "Ready to build."))
            if pl["ok"] and input("\nType yes to build this floor (anything else to change or stop): ").strip().lower() == "yes": break
            a = input(f"Change which answer? ({', '.join(Q)}; Enter to stop, nothing is built): ").strip().lower()
            if a not in Q: print("Stopped. Nothing was built."); return 1
            step(a)
    except (EOFError, KeyboardInterrupt):
        print("\nStopped. Nothing was built."); return 1
    who = "the lead: a paid agent session" if sp.get("mode") == "jobs" and len(sp["people"]) == 1 else f"{len(sp['people'])} people: paid agent sessions"
    start = yes(f"Also start it now (its server, the phone door and {who})", False)
    d = f"{HOME}/.omniloy-team/new-floor"; os.makedirs(d, exist_ok=True)
    f = f"{d}/spec-{sp['id']}-{STAMP}.json"; json.dump(sp, open(f, "w"), indent=2, ensure_ascii=False)
    r = subprocess.run([sys.executable, f"{REPO}/bin/office-new-floor", f, "--apply"] + (["--start"] if start else []))
    print(f"(the spec is kept in {f})")
    return r.returncode

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config"); ap.add_argument("--dry-run", action="store_true"); ap.add_argument("--check", action="store_true")
    ap.add_argument("--no-services", action="store_true", help="kept for older instructions: a normal run never touches the background services")
    ap.add_argument("--only-services", action="store_true", help="install or update only the background services (LaunchAgents), with the owner's yes")
    ap.add_argument("--login-resume", action="store_true", help="with --only-services: also com.omniloy.office-up, which at login restarts the people who were running (paid sessions), in place of com.omniloy.offices")
    ap.add_argument("--force", action="store_true", help="also replace live files edited since the last install (backed up first)")
    ap.add_argument("--keep", action="append", default=[], metavar="PATH", help="never replace this live file, even with --force (repeatable)")
    ap.add_argument("--protocol-sections", action="store_true", help="apply the protocol sections that follow the repo without asking")
    ap.add_argument("--skills-home", metavar="DIR", help="write skills once to DIR/<name> and link them into the runtimes' skills folders")
    ap.add_argument("--new-floor", action="store_true", help="the new-floor wizard in the terminal (questions, preview, build on yes)")
    a = ap.parse_args()
    if a.check: sys.exit(check())
    if a.new_floor: sys.exit(new_floor())
    if not a.config: ap.error("--config is required (see setup/office.config.example.json)")
    if a.no_services and a.only_services: ap.error("--no-services and --only-services exclude each other")
    cfg = json.load(open(a.config))
    o = cfg.get("owner") or {}
    if not o.get("name") or not re.fullmatch(r"[a-z][a-z0-9]{1,15}", o.get("id") or ""): sys.exit('config: owner must be {"name": "Ana", "id": "ana"} (id: lowercase letters and digits, 2 to 16)')
    if o["id"] in RESERVED: sys.exit(f'config: owner id "{o["id"]}" is the name of someone on the team; pick another (for example add a surname initial)')
    bad = [r for r in cfg.get("runtimes") or [] if r not in ("claude", "codex")]
    if bad or not cfg.get("runtimes"): sys.exit('config: runtimes must list what is installed: ["claude"], ["codex"] or ["claude", "codex"]')
    if cfg.get("machine") not in (None, "", "main", "connected"): sys.exit('config: machine is "main" (the default: every fixed floor) or "connected" (only the Dev floor)')
    if connected(cfg) and (cfg.get("floors") or cfg.get("mailRound")): sys.exit('config: a connected machine ("machine": "connected") gets only the Dev floor: leave out "floors" and "mailRound"')
    first = not os.path.exists(f"{APPS}/install.json")   # a first install ends with the offer of a new floor
    def steps(r):
        r.retired()   # what an earlier version left behind and nothing uses any more
        if a.only_services: r.services()   # the background services only ever change in their own step, with the owner's yes
        else: r.apps(); r.tools(); r.teams(); r.floors_file(); r.people(); r.skills(); r.herdr(); r.names(); r.featured()
    # 1. look: every destination is compared first, nothing is written
    if a.login_resume and not a.only_services: ap.error("--login-resume goes with --only-services")
    look = Run(cfg, True, force=a.force, sections=a.protocol_sections, keep=a.keep, quiet=True, resume=a.login_resume, skills_home=a.skills_home)
    steps(look)
    if look.drift and not a.force:
        look.dry = a.dry_run; look.report_drift(); look.report_links()
        print("\nNothing was changed: the install stops before writing anything while live files differ like this.")
        sys.exit(1)
    # 2. do it (or say it, with --dry-run)
    r = Run(cfg, a.dry_run, force=a.force, sections=a.protocol_sections, keep=a.keep, resume=a.login_resume, skills_home=a.skills_home)
    steps(r)
    r.record()
    for w in r.warn: print("NOTE: " + w)
    r.report_links()
    drift = r.report_drift()
    if not a.only_services:
        print("\nThe background services (" + ("systemd user units on Linux" if LINUX else "LaunchAgents on macOS") + ": floors at login, watchdog, artifacts, phone link) were not touched."
              "\nThey are a separate step, only with the owner's yes: the same command with --only-services.")
    guide = "setup/SETUP-linux.md" if LINUX else "setup/SETUP.md"
    print(f"\nNext: python3 setup/install.py --check   (then continue with {guide})")
    if first and not a.dry_run and sys.stdin.isatty():
        try: go = input("\nAdd a floor of your own now (the new-floor wizard; later: python3 setup/install.py --new-floor)? [y/N]: ").strip().lower() in ("y", "yes")
        except EOFError: go = False
        if go: new_floor()
    sys.exit(drift)

if __name__ == "__main__": main()
