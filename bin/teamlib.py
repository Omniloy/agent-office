"""teamlib: what the team-* tools share. Not a command: the tools next to it import it.

  floors()            the floors of this building, from office-floors (~/.omniloy-team/floors.json, else its defaults)
  people()            everyone on those floors (and their temps), with their team, lead, floor and machine
  address(name)       how Herdr reaches someone's terminal from here: `<machine>/<name>` for a person or worker of a
                      room that runs on another machine (docs/machines.md), the bare name for everyone else
  machine_of(dir)     the machine a room's folder belongs to ('' = this computer)
  on_machine(m, argv) run a tool there (`hc exec --on m`), as the tools do when the room they act on is on a machine
  load(path, dflt)    a JSON store: dflt when the file does not exist yet; when it exists but cannot be read the
                      tool stops and writes nothing (a half-written or broken store is never replaced by an empty one)
  save(path, data)    atomic write (a reader sees the old file or the new one, never half of it)
  Locked(path)        one writer at a time (flock on <path>.lock)
  deliver(name, text) type a message into someone's terminal now, or keep it in the outbox until they can take it
  flush()             try the outbox again (the watchdog does this every few seconds)
  forget(name)        drop what the outbox holds for a terminal that is gone for good (a job's worker: team-starter)
  tool(name)          another tool of this folder as a module (team-start's launch plan, team-usage's prices)
  overdue()           queued messages that have waited KEEP_DAYS, each reported once (the watchdog tells the owner)
  processes(), descendants(), owner_of(), terminal_pids(), claude_session()
                      what runs under whose terminal, and Claude Code's own session record (team-activity, team-queue)
"""
import os, sys, json, fcntl, time, subprocess, datetime, re
sys.dont_write_bytecode = True
HOME = os.path.expanduser("~"); BIN = f"{HOME}/.local/bin"; HC = f"{BIN}/hc"
SHARED = f"{HOME}/.omniloy-team"; ADMIN = f"{HOME}/.omniloy-admin"; OUTBOX = f"{SHARED}/outbox"
# Only used when office-floors is missing; the real defaults live in office-floors (DEFAULTS).
DEFAULT_FLOORS = [{"name": "Dev", "port": 4317, "dir": ".omniloy-team"}, {"name": "Business", "port": 4318, "dir": ".omniloy-biz"}]
KEEP_DAYS = 2   # a message nobody could take for this long is reported to the owner once (it is never dropped)

def now(): return datetime.datetime.now().isoformat(timespec="seconds")
def short(p): return str(p).replace(HOME, "~")

class Unreadable(Exception): pass
def read(path, dflt):
    """dflt if the file does not exist; Unreadable if it exists but is not valid JSON."""
    try:
        with open(path, encoding="utf-8") as f: return json.load(f)
    except FileNotFoundError: return dflt
    except Exception as e: raise Unreadable(f"{short(path)} cannot be read ({type(e).__name__})")
def load(path, dflt):
    try: return read(path, dflt)
    except Unreadable as e: sys.exit(f"{e}; nothing was changed. Fix or restore it, then try again.")
def mirror_of(path):
    """The machine whose room this file is a copy of, '' for any other file: a room that runs on another machine has
    a folder here with a `.machine` mark and a read-only copy of its team.json and temps.json (docs/machines.md)."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(path)), ".machine"), encoding="utf-8") as f: return f.read().strip()
    except OSError: return ""
def save(path, data, indent=1):
    m = mirror_of(path)   # no tool writes into a mirror: the room's own files are on its machine
    if m: sys.exit(f"{short(path)} is a read-only copy of a room that runs on {m}: change it there (the same tool, on {m}); nothing was written")
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(data, f, indent=indent, ensure_ascii=False)
    os.replace(tmp, path)
class Locked:
    """with Locked(path): ...  (a .lock file next to it; the same lock the tool used before for that store)"""
    def __init__(self, path, wait=True): self.path, self.wait = path, wait
    def __enter__(self):
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        self.f = open(self.path + ".lock", "w")
        try: fcntl.flock(self.f, fcntl.LOCK_EX | (0 if self.wait else fcntl.LOCK_NB))
        except BlockingIOError: self.f.close(); raise
        return self
    def __exit__(self, *_):
        try: fcntl.flock(self.f, fcntl.LOCK_UN)
        finally: self.f.close()

def _registry():
    """office-floors (next to this file): the one list of floors, with the built-in defaults."""
    import importlib.machinery, importlib.util
    f = os.path.join(os.path.dirname(os.path.realpath(__file__)), "office-floors")
    l = importlib.machinery.SourceFileLoader("office_floors", f); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m); return m
_TOOLS = {}
def tool(name):
    """A tool that lives next to this file (team-start, team-usage, team-jobs...), loaded once as a module: its functions
    are the one source for what it knows. Only for tools that do nothing when they are imported."""
    if name not in _TOOLS:
        import importlib.machinery, importlib.util
        f = os.path.join(os.path.dirname(os.path.realpath(__file__)), name)
        l = importlib.machinery.SourceFileLoader(name.replace("-", "_"), f); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m)
        _TOOLS[name] = m
    return _TOOLS[name]
def with_choice(argv, p, rtk, rt, d=None):
    """argv with the model and level saved for this person on runtime rtk (team-start's with_choice: harness[rtk], else a
    temp's older "model" on Claude), replacing the runtime's own --model. A launcher that builds a command line itself
    uses this, so nobody starts on the runtime's default when they chose another model."""
    import importlib.machinery, importlib.util
    f = os.path.join(os.path.dirname(os.path.realpath(__file__)), "team-start")
    l = importlib.machinery.SourceFileLoader("team_start", f); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(l.name, l)); l.exec_module(m)
    return m.with_choice(argv, p, rtk, rt, d)
def floors():
    """[{name, port, dir, path, machine, ...}] of this building: the office-floors registry (~/.omniloy-team/floors.json,
    else its built-in floors). machine: '' for a room on this computer, else the machine it runs on (path is then the
    read-only copy kept here). Falls back to DEFAULT_FLOORS only when office-floors itself is missing."""
    try: lst = [{**f, "path": f["teamDir"], "machine": f.get("machine") or ""} for f in _registry().load()]
    except Exception as e:
        print(f"office-floors could not be read ({type(e).__name__}); using the default floors", file=sys.stderr); lst = None
    if lst is not None: return lst
    return [{**f, "port": int(f["port"]), "path": f"{HOME}/{f['dir']}", "machine": ""} for f in DEFAULT_FLOORS]
def team_dirs(admin=False):
    """The folder of every floor's team (and the admin's, when asked), in floor order."""
    return [f["path"] for f in floors()] + ([ADMIN] if admin else [])
def teams(admin=False, machines=True):
    """[(folder, team.json, floor or None)] for the floors whose team.json exists. machines=False leaves out the rooms
    that run on another machine: for a tool that acts on a floor's people or files itself (the watchdog, the starter,
    office-up), since those are not on this computer."""
    fl = {f["path"]: f for f in floors()}; out = []
    for d in team_dirs(admin):
        if not machines and (fl.get(d) or {}).get("machine"): continue
        t = read_quiet(f"{d}/team.json")
        if t and isinstance(t.get("personas"), list): out.append((d, t, fl.get(d)))
    return out
def read_quiet(path, dflt=None):
    try: return read(path, dflt)
    except Unreadable as e: print(f"{e}; skipped", file=sys.stderr); return dflt
def temps_of(d):
    x = read_quiet(f"{d}/temps.json", [])
    return x if isinstance(x, list) else []
def people(admin=False, temps=True):
    """{herdrName: persona + {team, lead, dir, port, tabPrefix, machine}} for everyone on the floors."""
    out = {}
    for d, t, f in teams(admin):
        for p in list(t["personas"]) + (temps_of(d) if temps else []):
            n = p.get("herdrName")
            if n and n not in out:
                out[n] = {**p, "team": t.get("name", ""), "lead": t.get("lead", ""), "dir": d, "port": f["port"] if f else None,
                          "tabPrefix": t.get("tabPrefix", "team-"), "machine": (f or {}).get("machine") or ""}
    return out

# ---------------------------------------------------------------- rooms on another machine (docs/machines.md)
MACHINE = re.compile(r"[a-z0-9][a-z0-9._-]{0,62}")   # a Herdr machine name; the same check as office-floors
def machine_of(d):
    """The machine the room in folder `d` runs on, '' for this computer: the registry's `machine`, else the folder's
    `.machine` mark (the copy outlives a floor taken out of the registry)."""
    real = os.path.realpath(os.path.expanduser(d))
    for f in floors():
        if os.path.realpath(f["path"]) == real: return f.get("machine") or ""
    return mirror_of(os.path.join(real, "team.json"))
def address(name, P=None):
    """How Herdr reaches <name>'s terminal from this computer: `<machine>/<name>` when they are a person or a worker of
    a room on another machine (a bare name is not found from here), else the name as it is. P: people(), when the
    caller already has it."""
    p = (P if P is not None else people(admin=True)).get(name) or {}
    return f"{p['machine']}/{name}" if p.get("machine") else name
# What runs there is the tool of that machine's ~/.local/bin, given its arguments as they are (no shell reads them).
_THERE = 'PATH="$HOME/.local/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"; export PATH; exec "$0" "$@"'
def machine_argv(machine, argv, timeout=600, stdin=False):
    """The `hc exec` command line that runs argv (a tool and its arguments) on a machine."""
    if not MACHINE.fullmatch(str(machine or "")): raise ValueError(f"{machine!r} is not a Herdr machine name")
    return [HC, "exec", "--on", machine, "--timeout", str(max(1, min(600, int(timeout)))), *(["-i"] if stdin else []), "--", "/bin/sh", "-c", _THERE, *argv]
def on_machine(machine, argv, timeout=600, capture=False, data=None):
    """Run a tool on another machine and wait for it. capture=False: what it writes is shown as it comes and the exit
    code is returned; capture=True: (exit code, stdout, stderr). data: bytes for its stdin. hc ends it after `timeout`
    seconds (600 at most)."""
    try:
        r = subprocess.run(machine_argv(machine, argv, timeout, data is not None), input=data, capture_output=capture, timeout=timeout + 60)
    except subprocess.TimeoutExpired:
        if capture: return 124, "", f"{machine} did not answer in {timeout} s"
        print(f"{machine} did not answer in {timeout} s", file=sys.stderr); return 124
    except (OSError, ValueError) as e:
        if capture: return 127, "", f"could not ask {machine}: {e}"
        print(f"could not ask {machine}: {e}", file=sys.stderr); return 127
    if capture: return r.returncode, (r.stdout or b"").decode("utf-8", "replace"), (r.stderr or b"").decode("utf-8", "replace")
    return r.returncode
def machines():
    """{name: {name, target, state, ...}} of the machines Herdr knows (`hc machine ls --json`); {} when it cannot say."""
    try: return {m["name"]: m for m in json.loads(subprocess.run([HC, "machine", "ls", "--json"], capture_output=True, text=True, timeout=20).stdout).get("machines", []) if m.get("name")}
    except Exception: return {}

# ---------------------------------------------------------------- conversations
def cfgdir(cmd):
    """Where this runtime keeps its conversations: CLAUDE_CONFIG_DIR, also when set by a wrapper script."""
    p = cmd if os.path.isabs(cmd) else (subprocess.run(["/usr/bin/which", cmd], capture_output=True, text=True).stdout.strip() or cmd)
    try:
        m = re.search(r'CLAUDE_CONFIG_DIR="?([^"\n]+)"?', open(p, errors="ignore").read(4000))
        if m: return os.path.expandvars(m.group(1).replace("$HOME", HOME))
    except Exception: pass
    return os.environ.get("CLAUDE_CONFIG_DIR") or f"{HOME}/.claude"
def last_session(cmd, cwd, slug, before=None):
    """(mtime, session id) of the newest Claude conversation of persona `slug` started in `cwd`, or (0, None)."""
    import glob
    before = before or time.time() + 60
    d = f"{cfgdir(cmd)}/projects/" + re.sub(r"[^A-Za-z0-9]", "-", cwd)
    best = (0, None)
    for f in glob.glob(f"{d}/*.jsonl"):
        m = os.path.getmtime(f)
        if m >= before or m <= best[0]: continue
        try:
            with open(f, errors="ignore") as h: head = "".join(h.readline() for _ in range(8))
        except Exception: continue
        if f'"agentSetting":"{slug}"' in head or f'"agentSetting":"{slug}-' in head: best = (m, os.path.basename(f)[:-6])
    return best
def session_file(cmd, cwd, sid):
    return f"{cfgdir(cmd)}/projects/" + re.sub(r"[^A-Za-z0-9]", "-", cwd) + f"/{sid}.jsonl"

# ---------------------------------------------------------------- processes (team-activity, team-queue)
# Infrastructure every session runs beside its work: never counted as "running something".
INFRA = re.compile(r"(^|/)(caffeinate|chrome-native-host|claude|codex|opencode|pi|hermes|agy)( |$)|mcp|modelcontextprotocol|npm exec|npx |uv tool|uvx |playwright-mcp|statusline|"
                   r"shell-snapshots/snapshot|/bin/(ba|z)?sh -c source|codex app-server|app-server-daemon|opencode-ai/bin/|hermes-agent/bin/python")
def processes():
    """{pid: (ppid, seconds running, %cpu, command)} for every process, from one `ps`."""
    out = {}
    try: lines = subprocess.run(["ps", "-axo", "pid=,ppid=,etime=,pcpu=,command="], capture_output=True, text=True, timeout=20).stdout.splitlines()
    except Exception: return out
    for l in lines:
        p = l.split(None, 4)
        if len(p) < 5: continue
        try: out[int(p[0])] = (int(p[1]), _etime(p[2]), float(p[3]), p[4].strip())
        except ValueError: pass
    return out
def _etime(s):
    d, _, hms = s.rpartition("-"); parts = [int(x) for x in hms.split(":")]
    while len(parts) < 3: parts.insert(0, 0)
    return (int(d) if d else 0) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2]
def descendants(pid, procs):
    kids = {}
    for k, v in procs.items(): kids.setdefault(v[0], []).append(k)
    out, st = [], [pid]
    while st:
        for k in kids.get(st.pop(), []): out.append(k); st.append(k)
    return out
def owner_of(pid, roots, procs, depth=40):
    """The person (herdrName) whose terminal process `pid` runs under: roots is {terminal pid: name}."""
    for _ in range(depth):
        if pid in roots: return roots[pid]
        if pid not in procs or procs[pid][0] in (0, 1): return None
        pid = procs[pid][0]
    return None
def terminal_pids(names=None):
    """{pid: herdrName} of the live terminals of this computer (hc get per name; all named live terminals when names is
    None). A terminal on another machine is left out: its processes are not in this computer's process list."""
    if names is None:
        try: names = [t["name"] for t in json.loads(subprocess.run([HC, "ls", "--json"], capture_output=True, text=True, timeout=20).stdout)["terminals"]
                      if t.get("name") and t.get("state") == "live" and "/" not in str(t.get("address") or "")]
        except Exception: names = []
    out = {}; P = people(admin=True)
    for n in names:
        if address(n, P) != n: continue   # someone of a room on another machine
        try:
            g = json.loads(subprocess.run([HC, "get", n, "--json"], capture_output=True, text=True, timeout=20).stdout)
            if g.get("state") == "live" and g.get("pid"): out[int(g["pid"])] = n
        except Exception: pass
    return out
def claude_session(pid, cmd=None):
    """Claude Code's own record of the session running as `pid` (<config dir>/sessions/<pid>.json): sessionId, cwd, and
    status: busy (in a turn), shell (turn over, background shells still running), idle. None if there is none."""
    import glob
    dirs = [cfgdir(cmd)] if cmd else []
    dirs += [d for d in glob.glob(f"{HOME}/.claude*") if os.path.isdir(d) and d not in dirs]
    for d in dirs:
        try: return {**json.load(open(f"{d}/sessions/{pid}.json")), "configDir": d}
        except Exception: continue
    return None

# ---------------------------------------------------------------- delivery
# `hc send` without --force refuses a program that is blocked on a menu (typing would answer the menu), and fails when
# the person is not running. Either way the message is kept in ~/.omniloy-team/outbox/<name>.jsonl and typed in, in
# order, as soon as the person can take it (each new message and the watchdog try again). Never --force.
def _q(name): return f"{OUTBOX}/{re.sub(r'[^A-Za-z0-9._-]', '_', name)}.jsonl"
def _read_q(path):
    """The queue's records. A line that cannot be read is kept as {"_raw": line}: never sent, never dropped."""
    out = []
    try:
        for l in open(path, encoding="utf-8", errors="surrogateescape"):
            if not l.strip(): continue
            try:
                x = json.loads(l)
                out.append(x if isinstance(x, dict) and isinstance(x.get("text"), str) else {"_raw": l.rstrip("\n")})
            except Exception: out.append({"_raw": l.rstrip("\n")})
    except FileNotFoundError: pass
    return out
def _good(items): return [x for x in items if "_raw" not in x]
def _write_q(path, items):
    if not items:
        try: os.remove(path)
        except FileNotFoundError: pass
        return
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8", errors="surrogateescape") as f:
        for x in items: f.write((x["_raw"] if "_raw" in x else json.dumps(x, ensure_ascii=False)) + "\n")
        f.flush(); os.fsync(f.fileno())
    os.chmod(tmp, 0o600); os.replace(tmp, path)
WHY = {"blocked": "busy with a question in their terminal", "not_found": "not running", "finished": "not running",
       "unavailable": "not reachable right now"}
def send_now(name, text, timeout=150):
    """One `hc send`. Returns (True, '') or (False, reason)."""
    try: r = subprocess.run([HC, "send", "--json", address(name), "--", text], capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired: return False, "not reachable right now"
    except Exception as e: return False, f"hc failed ({type(e).__name__})"
    if r.returncode == 0: return True, ""
    kind = ""
    for s in (r.stdout, r.stderr):
        try: kind = json.loads(s.strip().splitlines()[-1]).get("error", {}).get("kind", ""); break
        except Exception: pass
    why = WHY.get(kind) or (r.stderr or r.stdout).strip()[:120] or f"hc exit {r.returncode}"
    try:   # what failed and why (never the text): outbox/send.log
        os.makedirs(OUTBOX, exist_ok=True)
        with open(f"{OUTBOX}/send.log", "a") as f: f.write(json.dumps({"at": now(), "to": name, "rc": r.returncode, "kind": kind or why[:80]}) + "\n")
    except Exception: pass
    return False, why
def _drain(name, items, path=None):
    """Send queued items in order until they cannot go. Several waiting ones go as one paste (each `hc send` waits a few
    seconds of quiet, and one message reads better than six). Unreadable records stay where they are. With `path`, the
    queue file is rewritten after every send, so a crash can repeat at most one message, never lose one.
    Returns (left, why)."""
    bad = [x for x in items if "_raw" in x]; keep, wait, why = [], [], ""
    for x in _good(items):   # a conditional message whose condition is false: dropped once 60 s old (its change did not
        h = _holds(x)        # happen); younger, it waits (that change may be saving right now), and so do those after it
        if wait or (not h and time.time() - x.get("ts", 0) < 60): wait.append(x)
        elif h: keep.append(x)
    while keep:
        n, size = 0, 0
        while n < len(keep) and n < 6 and (n == 0 or size + len(keep[n]["text"]) < 8000): size += len(keep[n]["text"]); n += 1
        group = keep[:n]
        text = group[0]["text"] if n == 1 else f"{n} messages that waited while you were busy:\n\n" + "\n\n".join(f"{i + 1}. ({x.get('at', '')[11:16]}) {x['text']}" for i, x in enumerate(group))
        ok, why = send_now(name, text)
        if not ok: break
        keep = keep[n:]
        if path: _write_q(path, keep + wait + bad)
    return keep + wait + bad, why
def _holds(x):
    """A record with "ifCard": {key, owner} is sent only while that card is held by that person (team-card pass: the
    message says the card is theirs; if the pass was not saved, the message is dropped instead of misleading)."""
    c = x.get("ifCard")
    if not c: return True
    cards = read_quiet(f"{SHARED}/cards.json", None)
    if cards is None: return True   # cannot tell now: send (the text says to check team-card mine)
    return (cards.get(c.get("key")) or {}).get("owner") == c.get("owner")
def enqueue(name, text, source="", if_card=None):
    """Write `text` to <name>'s outbox without sending it (raises if it cannot be written). Returns the record, for
    send_queued. Used by whoever must have the message safe on disk before changing anything else. if_card=(key,
    owner): only sent while that card is held by that owner."""
    os.makedirs(OUTBOX, mode=0o700, exist_ok=True)
    q = _q(name); me = {"ts": time.time(), "at": now(), "to": name, "text": text, "source": source, **({"ifCard": {"key": if_card[0], "owner": if_card[1]}} if if_card else {})}
    with Locked(q): _write_q(q, _read_q(q) + [me])
    return me
def dequeue(name, me):
    """Take back a record enqueue() wrote that has not been sent (the change it announced did not happen).
    Returns True if it was still there."""
    q = _q(name)
    with Locked(q):
        items = _read_q(q); keep = [x for x in items if not (x.get("ts") == me["ts"] and x.get("text") == me["text"])]
        if len(keep) == len(items): return False
        _write_q(q, keep)
    return True
def forget(name):
    """Drop everything the outbox holds for <name>. Only for a terminal that will never take it: a job's worker whose
    terminal was closed (its name is used again by the job's next worker, who must not get the old one's messages).
    Returns how many messages were dropped."""
    q = _q(name)
    if not os.path.exists(q): return 0
    with Locked(q):
        n = len(_read_q(q)); _write_q(q, [])
    return n
def send_queued(name, me=None):
    """Send what <name>'s outbox holds, in order. Returns 'delivered' or 'queued: <why>' for record `me` (or the queue)."""
    q = _q(name)
    with Locked(q):
        items = _read_q(q); left, why = _drain(name, items, q); _write_q(q, left)
    still = [x for x in left if "_raw" not in x] if me is None else [x for x in left if x.get("ts") == me["ts"] and x.get("text") == me["text"]]
    return f"queued: {why}" if still else "delivered"
def deliver(name, text, source=""):
    """Type `text` into <name>'s terminal, or queue it. Returns 'delivered' or 'queued: <why>'.
    On disk before the first `hc send`: a crash mid-send leaves it queued, not lost."""
    return send_queued(name, enqueue(name, text, source))
def said(result, name):
    """A short sentence for a tool's output."""
    if result == "delivered": return f"{name} was told"
    why = result.split(": ", 1)[-1]
    return f"{name} is {why}: the message is queued and will be typed in as soon as they can take it"
def pending():
    """{name: number of queued messages}"""
    out = {}
    try: files = os.listdir(OUTBOX)
    except FileNotFoundError: return out
    for f in files:
        if f.endswith(".jsonl") and f != "dropped.jsonl":
            n = len(_good(_read_q(f"{OUTBOX}/{f}")))
            if n: out[f[:-6]] = n
    return out
def unreadable():
    """{name: number of queue lines that could not be read}: kept on disk for a person to look at, never sent."""
    out = {}
    try: files = os.listdir(OUTBOX)
    except FileNotFoundError: return out
    for f in files:
        if f.endswith(".jsonl") and f != "dropped.jsonl":
            n = sum(1 for x in _read_q(f"{OUTBOX}/{f}") if "_raw" in x)
            if n: out[f[:-6]] = n
    return out
def overdue():
    """{name: (count, oldest 'at')} of queued messages older than KEEP_DAYS not reported yet; marks them reported.
    They stay queued: an answer is delivered late rather than lost."""
    out = {}; cut = time.time() - KEEP_DAYS * 86400
    for name in pending():
        q = _q(name)
        try:
            with Locked(q, wait=False):
                items = _read_q(q); old = [x for x in _good(items) if x.get("ts", 0) < cut and not x.get("reported")]
                if not old: continue
                for x in old: x["reported"] = now()
                _write_q(q, items); out[name] = (len(old), old[0].get("at", ""))
        except BlockingIOError: continue
    return out
def flush(terms=None):
    """Try every queued message. Skips people who are blocked or not running (one `hc ls` for all), and any
    queue another process is sending right now. Returns {name: 'delivered n' | why}."""
    want = pending(); done = {}
    if not want: return done
    if terms is None:
        try: terms = {t.get("name"): t for t in json.loads(subprocess.run([HC, "ls", "--json"], capture_output=True, text=True, timeout=20).stdout)["terminals"] if t.get("name")}
        except Exception: return {n: "hc ls failed" for n in want}
    for name in want:
        t = terms.get(name)
        if not t or t.get("state") != "live" or t.get("status") == "blocked": continue
        q = _q(name)
        try:
            with Locked(q, wait=False):
                items = _read_q(q); left, why = _drain(name, items, q); _write_q(q, left)
                done[name] = f"delivered {len(items) - len(left)}" + (f", {len(left)} left ({why or 'unreadable'})" if left else "")
        except BlockingIOError: continue
    return done


# ---- context settings: what a floor's team.json "context" block and a person's own "context" change at launch.
# Nothing set = the launch is exactly as before.
#   floor  "context": {"claudeaiConnectors": false}       -> ENABLE_CLAUDEAI_MCP_SERVERS=false in the person's environment
#                                                            (the process env: settings.json env is not read for this)
#   person "context": {"autoCompactWindow": 200000}       -> claude --settings '{"autoCompactWindow":200000}' (flag
#                                                            settings, for that person only; Claude runtimes only)
# The floor's project settings (hidden skills, bashOutputMaxChars) are written by `team-context apply`, not here.
def user_path():
    """PATH for a session Herdr starts, so it finds what the owner finds in his own terminal: the current PATH with,
    after it, the folders only his login, interactive shell has (a version manager such as nvm, pyenv or asdf adds its
    folder there and nowhere else, so `yarn` or `pnpm` installed under it is missing in a worker). '' when there is
    nothing to add. The shell is asked once and the answer kept for six hours (~/.omniloy-team/userpath.json).
    TEAM_USER_PATH stands in for the shell's PATH ('' adds nothing)."""
    have = [d for d in os.environ.get("PATH", "").split(":") if d]
    if "TEAM_USER_PATH" in os.environ: theirs = os.environ["TEAM_USER_PATH"].split(":")
    else:
        f = f"{SHARED}/userpath.json"; c = read_quiet(f, None)
        if not (isinstance(c, dict) and isinstance(c.get("dirs"), list) and time.time() - float(c.get("at") or 0) < 6 * 3600):
            mark = "__TEAM_PATH__"; dirs = []
            try:
                r = subprocess.run([os.environ.get("SHELL") or "/bin/zsh", "-ilc", f'printf "%s%s%s" {mark} "$PATH" {mark}'], capture_output=True, text=True, timeout=20,
                                   stdin=subprocess.DEVNULL, start_new_session=True)
                m = re.search(mark + "(.*?)" + mark, r.stdout, re.S); dirs = m.group(1).split(":") if m else []
            except Exception: pass
            c = {"at": time.time(), "dirs": dirs}
            try: os.makedirs(SHARED, exist_ok=True); save(f, c)
            except Exception: pass
        theirs = c["dirs"]
    more = [d for i, d in enumerate(theirs) if d and d not in have and d not in theirs[:i] and re.fullmatch(r"/[A-Za-z0-9._/@+~-]*", d) and os.path.isdir(d)]
    return ":".join(have + more) if more else ""
def context_env_argv(team, persona, argv):
    env, argv = [], list(argv)
    fc, pc = (team or {}).get("context") or {}, (persona or {}).get("context") or {}
    if fc.get("claudeaiConnectors") is False: env.append("ENABLE_CLAUDEAI_MCP_SERVERS=false")
    w = pc.get("autoCompactWindow")
    if w and argv and os.path.basename(argv[0]).startswith("claude"):
        argv[1:1] = ["--settings", json.dumps({"autoCompactWindow": int(w)})]
    return env, argv

