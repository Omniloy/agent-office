"""What the tests of rooms on another machine share (docs/machines.md). Not a test itself.

The "other machine" is a second fake HOME on this computer. Nothing reaches a real machine, a real Herdr or a real ssh:
the tools and the office find `hc` and `ssh` under HOME (~/.local/bin), and HOME is the test's.

  HC    a fake Herdr for the building's side. It keeps a log of what it was asked ($HOME/hc.log) and answers:
          machine ls --json           $HOME/machines.json ({"machines": [...]})
          exec --on M [...] -- argv   runs argv with HOME=$HOME/machines/M (the machine's home), stdin passed with -i;
                                      refuses a machine that has no such folder, as an unreachable one would
          file read --on M PATH       prints that file of the machine's home
          ls / get / send / kill / run   terminals of $HOME/terms.json, as the other tests' fakes
  SSH   a fake ssh. `ssh -N ... -L 127.0.0.1:<local>:127.0.0.1:<remote> <target>` forwards the local port to the remote
        one on this computer (the "other machine" listens there). $HOME/ssh.fail makes it fail with that text, as a
        machine that refuses the connection; $HOME/ssh.pid is the running tunnel ($HOME/ssh.pids: every one it
        played); $HOME/ssh.log what it was asked.
"""
import json, os, socket, subprocess, sys, time, urllib.request, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = f"{ROOT}/bin"

HC = r'''#!/usr/bin/env python3
import json, os, subprocess, sys
H = os.environ["HOME"]; a = sys.argv[1:]; f = f"{H}/terms.json"
open(f"{H}/hc.log", "a").write(json.dumps(a) + "\n")
def home_of(m):
    d = f"{H}/machines/{m}"
    if not os.path.isdir(d): print(json.dumps({"ok": False, "error": {"kind": "unavailable", "message": f"{m} is not reachable"}}), file=sys.stderr); sys.exit(1)
    return d
if a[:2] == ["machine", "ls"]:
    try: print(open(f"{H}/machines.json").read())
    except OSError: print('{"machines": []}')
    sys.exit(0)
if a[:1] == ["exec"]:
    i = a.index("--"); opts, argv = a[1:i], a[i + 1:]
    d = home_of(opts[opts.index("--on") + 1])
    env = {**os.environ, "HOME": d, "PATH": f"{d}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + os.environ.get("FAKE_NODE_DIR", "")}
    for k in ("TEAM_DIR", "PORT", "OFFICE_TOKEN", "OMNILOY_TEAM_DIR"): env.pop(k, None)
    r = subprocess.run(argv, env=env, cwd=d, stdin=None if "-i" in opts else subprocess.DEVNULL)
    sys.exit(r.returncode)
if a[:2] == ["file", "read"]:
    rest = a[2:]; d = home_of(rest[rest.index("--on") + 1]); p = [x for i, x in enumerate(rest) if not x.startswith("--") and rest[i - 1] != "--on"][0]
    try: sys.stdout.write(open(p if os.path.isabs(p) else f"{d}/{p}").read())
    except OSError: print(json.dumps({"error": {"kind": "not_found"}}), file=sys.stderr); sys.exit(1)
    sys.exit(0)
st = json.load(open(f)) if os.path.exists(f) else {}
words = [x for x in a[1:] if not x.startswith("--")]
if a[:1] == ["ls"]: print(json.dumps({"terminals": [{"name": n, **v} for n, v in st.items()]}))
elif a[:1] == ["get"]: print(json.dumps(st.get(words[0]) or {"error": {"kind": "not_found"}}))
elif a[:1] == ["kill"]:
    if words[0] in st: st[words[0]]["state"] = "finished"
elif a[:1] == ["send"]: open(f"{H}/sent.log", "a").write(json.dumps({"to": words[0], "text": a[-1]}) + "\n"); print(json.dumps({"ok": True}))
elif a[:1] == ["run"]:
    i = a.index("--"); st[a[a.index("--name") + 1]] = {"state": "live", "address": "t-" + a[a.index("--name") + 1], "argv": a[i + 1:], "cwd": a[a.index("--cwd") + 1]}
if a[:1] in (["kill"], ["run"]): json.dump(st, open(f, "w"))
'''

SSH = r'''#!/usr/bin/env python3
import json, os, socket, sys, threading
H = os.environ["HOME"]; a = sys.argv[1:]
open(f"{H}/ssh.log", "a").write(json.dumps(a) + "\n")
if os.path.exists(f"{H}/ssh.fail"): sys.stderr.write(open(f"{H}/ssh.fail").read()); sys.exit(255)
if "-N" not in a or "-L" not in a: sys.stderr.write("fake ssh: only a tunnel (-N -L) is played\n"); sys.exit(2)
fw = a[a.index("-L") + 1].split(":"); local, remote = int(fw[1]), int(fw[3])   # 127.0.0.1:<local>:127.0.0.1:<remote>
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("127.0.0.1", local)); s.listen(64)
open(f"{H}/ssh.pid", "w").write(str(os.getpid()))
open(f"{H}/ssh.pids", "a").write(str(os.getpid()) + "\n")   # every tunnel played, for the test's clean-up
def pipe(x, y):
    try:
        while True:
            d = x.recv(65536)
            if not d: break
            y.sendall(d)
    except OSError: pass
    for z in (x, y):
        try: z.shutdown(socket.SHUT_RDWR)
        except OSError: pass
        z.close()
while True:
    c, _ = s.accept()
    try: u = socket.create_connection(("127.0.0.1", remote), timeout=5); u.settimeout(None)
    except OSError: c.close(); continue
    threading.Thread(target=pipe, args=(c, u), daemon=True).start(); threading.Thread(target=pipe, args=(u, c), daemon=True).start()
'''


def put(path, text, mode=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f: f.write(text if isinstance(text, str) else json.dumps(text))
    if mode: os.chmod(path, mode)
def get(path, dflt=None):
    try:
        with open(path, encoding="utf-8") as f: return json.load(f)
    except (OSError, ValueError): return dflt
def lines(path):
    try:
        with open(path, encoding="utf-8") as f: return [json.loads(l) for l in f if l.strip()]
    except OSError: return []
def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if 1024 <= p <= 64000: return p
def fakes(home, machines=None):
    """The fake hc and ssh in a HOME, and the machines its Herdr knows: [{"name", "state"}] (target = name)."""
    put(f"{home}/.local/bin/hc", HC, 0o755); put(f"{home}/.local/bin/ssh", SSH, 0o755)
    put(f"{home}/machines.json", {"machines": [{"name": m["name"], "target": m.get("target", m["name"]), "host": "192.0.2.10", "state": m.get("state", "connected"), "version": "0.1.20"} for m in machines or []]})
def env_of(home, **more):
    e = {**os.environ, "HOME": home, "PYTHONDONTWRITEBYTECODE": "1", "PATH": f"{home}/.local/bin:" + os.environ["PATH"], "FAKE_NODE_DIR": os.path.dirname(subprocess.run(["/usr/bin/which", "node"], capture_output=True, text=True).stdout.strip()), **more}
    for k in ("TEAM_DIR", "PORT", "OFFICE_TOKEN", "OMNILOY_TEAM_DIR", "CLAUDE_CONFIG_DIR", "HC_TERMINAL_ID", "AGENT_OFFICE_REPO", "OFFICE_RESTART_DETACHED"):
        if k not in more: e.pop(k, None)
    return e
def call(port, path, body=None, token=None, method=None, timeout=10, headers=None):
    """(status, JSON or text) of one request to an office server of this test."""
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method or ("POST" if body is not None else "GET"),
                                 headers={**({"x-office-token": token} if token else {}), **({"content-type": "application/json"} if body is not None else {}), **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r: raw, code = r.read().decode(), r.status
    except urllib.error.HTTPError as e: raw, code = e.read().decode(), e.code
    try: return code, json.loads(raw)
    except ValueError: return code, raw
def wait(what, cond, seconds=20, every=0.1):
    """Until cond() gives something true; the test fails with `what` and the last value when it never does."""
    end = time.time() + seconds; last = None
    while time.time() < end:
        try: last = cond()
        except Exception as e: last = e
        if last and not isinstance(last, Exception): return last
        time.sleep(every)
    raise AssertionError(f"{what}: never happened in {seconds} s (last: {last!r})")
def alive(pid):
    try: os.kill(int(pid), 0); return True
    except (OSError, ValueError): return False

# ---------------------------------------------------------------- a building in a fake HOME
STUB = '#!/bin/sh\n# stands in for a tool on the "other machine": notes how it was called\necho "$(basename "$0") $*" >> "$HOME/calls.log"\n[ -f "$HOME/say" ] && cat "$HOME/say"\nexit "$(cat "$HOME/rc" 2>/dev/null || echo 0)"\n'
def install(home, apps=("team-office",)):
    """This repo's tools and office app as an install has them: ~/.local/bin, ~/.omniloy-office/<app>, the note of
    where the repo is, and an install.json (the builder reads the owner's name there)."""
    import shutil
    os.makedirs(f"{home}/.local/bin", exist_ok=True)
    for n in os.listdir(BIN):
        if os.path.isfile(f"{BIN}/{n}"): shutil.copy2(f"{BIN}/{n}", f"{home}/.local/bin/{n}")
    for app in apps: shutil.copytree(f"{ROOT}/offices/{app}", f"{home}/.omniloy-office/{app}", ignore=shutil.ignore_patterns(".token*", "*.test.mjs", "node_modules", "fixtures"))
    put(f"{home}/.local/bin/.agent-office-repo", ROOT + "\n")
    put(f"{home}/.omniloy-office/install.json", {"owner": {"name": "Boss", "id": "boss"}, "language": "English", "runtimes": ["claude"], "repo": ROOT, "floors": ["misc"]})
def stubs(machine_home, *names):
    for n in names: put(f"{machine_home}/.local/bin/{n}", STUB, 0o755)
def run(home, tool, *args, stdin=None, timeout=300, **env):
    """One of the building's installed tools, as its owner would run it: (exit code, stdout, stderr)."""
    r = subprocess.run([sys.executable, f"{home}/.local/bin/{tool}", *args], capture_output=True, text=True, input=stdin, timeout=timeout, env=env_of(home, **env), cwd=home)
    return r.returncode, r.stdout, r.stderr
def execs(home, machine=None):
    """What the fake Herdr was asked to run on another machine: [(machine, argv after the sh wrapper)]."""
    out = []
    for a in lines(f"{home}/hc.log"):
        if a[:1] != ["exec"]: continue
        i = a.index("--"); m = a[a.index("--on") + 1]; argv = a[i + 1:]
        assert argv[:2] == ["/bin/sh", "-c"], argv   # the wrapper that finds the machine's own ~/.local/bin
        if machine in (None, m): out.append((m, argv[3:]))
    return out
def listener(port):
    r = subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP@127.0.0.1:{port}", "-sTCP:LISTEN", "-t"], capture_output=True, text=True)
    return r.stdout.split("\n")[0].strip()
def stop_port(port):
    """End what this test started on one of its own free ports."""
    pid = listener(port)
    if pid:
        try: os.kill(int(pid), 15)
        except OSError: pass
