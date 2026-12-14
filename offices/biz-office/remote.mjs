// A room that runs on another machine (docs/machines.md). The same file sits in both office apps (edit it in
// team-office, copy it to biz-office).
//
// A floor of the registry (~/.omniloy-team/floors.json) with "machine": "<name>" has its folder, its people and its
// own office server on that machine. The server this computer runs for the room's port works in remote mode:
//   tunnel   it holds one ssh connection that brings the room's server to a private local port, and opens it again
//            when it drops (2 s, 4 s ... 60 s between tries). While it is down the room says why, and nothing else waits.
//   pass     every request that is the room's (state, the event stream, chat, the board, setup, files) goes to the
//            room's server as if asked on that machine. The building's own (For you and the floor list, the new-room
//            wizard, floors on and off, phone notifications, the theme) are answered here: here(p) says which.
//   token    the room's server checks its own office token. It is read from the page that server serves to its
//            owner, through the tunnel, kept in memory only, and put on each request in place of this page's.
//   mirror   what waits for the owner there is written to ~/.omniloy-team/push/local-<port>.json by hub.mjs (report()),
//            and the room's team.json and temps.json are copied to ~/.omniloy-<id>/ with a `.machine` mark, so every
//            tool that lists rooms and people sees the room. Nothing writes into a folder that has that mark but this.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';

const HOME = os.homedir(), SHARED = path.join(HOME, '.omniloy-team'), LOCAL_BIN = path.join(HOME, '.local', 'bin');
const bin = (n) => (existsSync(path.join(LOCAL_BIN, n)) ? path.join(LOCAL_BIN, n) : n);
export const MACHINE = /^[a-z0-9][a-z0-9._-]{0,62}$/; // a Herdr machine name, as office-floors checks it
const RETRY_MS = Number(process.env.OFFICE_REMOTE_RETRY_MS) || 2000, POLL_MS = Number(process.env.OFFICE_REMOTE_POLL_MS) || 5000;
// what a proxy in front of this server adds (Tailscale Serve): the room's server must read the request as local
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'via', 'tailscale-user-login', 'tailscale-user-name', 'tailscale-user-profile-pic', 'tailscale-headers-info', 'tailscale-app-capabilities'];
const HOP = ['connection', 'keep-alive', 'transfer-encoding', 'proxy-connection', 'upgrade'];
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// This port's entry in the registry when the room runs on another machine, else null.
export function remoteFloor(port) {
  let l = null; try { l = JSON.parse(readFileSync(path.join(SHARED, 'floors.json'), 'utf8')); } catch { /* no registry: every floor is here */ }
  const f = Array.isArray(l) ? l.find((x) => x && Number(x.port) === Number(port)) : null;
  if (!f || !f.machine) return null;
  if (!MACHINE.test(String(f.machine))) { console.error(`floors.json: machine ${JSON.stringify(f.machine)} of port ${port} is not a Herdr machine name; the room is served as one of this computer`); return null; }
  return { name: String(f.name || `Room ${port}`), dir: String(f.dir), machine: f.machine, port: Number(port), machinePort: Number(f.machinePort) || Number(port) };
}

// The paths the building answers itself, on whatever machine the room runs.
export const here = (p) => p === '/api/attention' || p === '/api/theme' || p.startsWith('/api/push/') || p.startsWith('/api/floors/');

// What Herdr says about the machine: { target, state } or a reason it cannot be reached.
function machineInfo(machine) {
  return new Promise((resolve) => execFile(bin('hc'), ['machine', 'ls', '--json'], { timeout: 15_000, maxBuffer: 4e6 }, (err, out) => {
    let list = null; try { list = JSON.parse(String(out)).machines; } catch { /* Herdr is closed */ }
    if (!Array.isArray(list)) return resolve({ why: 'Herdr does not answer on this computer (is the Herdr app open?)' });
    const m = list.find((x) => x && x.name === machine);
    if (!m) return resolve({ why: `Herdr does not know a machine called ${machine} (hc machine ls)` });
    if (m.state && m.state !== 'connected') return resolve({ why: `Herdr says ${machine} is ${String(m.state).replace(/_/g, ' ')} (hc machine ls)` });
    resolve({ target: String(m.target || m.name) });
  }));
}
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const accepts = (port) => new Promise((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); resolve(true); }); c.on('error', () => resolve(false)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The ssh that holds the tunnel. `-N`: no command there, only the forward; BatchMode: never a password question
// (nobody is there to answer); ExitOnForwardFailure and ServerAlive: a tunnel that does not work ends, and is opened again.
export const tunnelArgs = (local, remote, target) => ['-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=20', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=10',
  '-L', `127.0.0.1:${local}:127.0.0.1:${remote}`, target];

export function remoteRoom({ port, app = 'team-office' }) {
  const floor = remoteFloor(port);
  if (!floor) return null;
  const { machine, machinePort: rport, name } = floor, mirror = path.join(HOME, floor.dir);
  const S = { up: false, why: `connecting to ${machine}`, local: 0, proc: null, token: '', fails: 0, last: { items: [], people: null, working: null }, stopped: false };
  const waiting = new Set(); // event streams opened while the room cannot be reached: each is told why, and ended when it is back
  const passing = new Set(); // event streams being passed from the room: ended when it stops answering, so the page asks again and is told why
  const say = (t) => console.error(`${new Date().toISOString().slice(0, 19)} remote: ${name} on ${machine}: ${t}`);
  const whyText = () => `${name} runs on ${machine} and cannot be reached: ${S.why}`;
  const sse = () => `retry: 3000\nevent: unreachable\ndata: ${JSON.stringify({ error: whyText(), machine })}\n\n`;
  function down(why) {
    why = clip(why, 240);
    if (S.up || S.why !== why) { say(`cannot be reached: ${why}`); for (const res of waiting) res.write(sse()); }
    for (const res of passing) res.destroy(); passing.clear();
    S.up = false; S.why = why; S.last = { items: [], people: null, working: null };
  }
  function up() {
    if (S.up) return;
    S.up = true; S.why = ''; S.fails = 0; say(`reachable (its server on ${rport}, through 127.0.0.1:${S.local})`);
    for (const res of waiting) res.end(); // the page's stream connects again, and this time it is the room's
    waiting.clear();
  }

  // ---- one request to the room's server, as its own machine would make it
  const headersFor = (h = {}) => {
    const out = { ...h, host: `127.0.0.1:${rport}`, 'x-office-token': S.token };
    for (const k of [...PROXY_HEADERS, ...HOP]) delete out[k];
    return out;
  };
  const ask = (p, { token = true, timeout = 8000 } = {}) => new Promise((resolve, reject) => {
    const q = http.get({ host: '127.0.0.1', port: S.local, path: p, timeout, headers: token ? headersFor() : { host: `127.0.0.1:${rport}` } }, (r) => {
      let s = ''; r.setEncoding('utf8'); r.on('data', (c) => { s += c; if (s.length > 8e6) q.destroy(new Error('too large')); }); r.on('end', () => resolve({ status: r.statusCode, text: s }));
    });
    q.on('timeout', () => q.destroy(new Error('no answer'))); q.on('error', reject);
  });
  // The room's office token: in the page its server gives its owner (the way office-restart reads a floor's). Memory only.
  async function readToken() {
    const r = await ask('/', { token: false });
    const m = /__TOKEN__ = '([0-9a-f]{16,128})'/.exec(r.text);
    if (!m) throw new Error(`what answers on ${machine}:${rport} is not this room's office server`);
    S.token = m[1];
  }
  async function askJson(p) {
    let r = await ask(p);
    if (r.status === 401) { await readToken(); r = await ask(p); } // its server was restarted with a new token
    if (r.status !== 200) throw new Error(`the room's server answered ${r.status} to ${p}`);
    return JSON.parse(r.text);
  }

  // ---- the mirror: the room's team.json and temps.json, and the mark that says whose they are
  let mirrorRefused = false, mirrorNote = '';
  async function writeIfChanged(f, text) {
    if ((await fs.readFile(f, 'utf8').catch(() => null)) === text) return;
    const tmp = `${f}.${process.pid}.tmp`; await fs.writeFile(tmp, text, { mode: 0o600 }); await fs.rename(tmp, f);
  }
  async function writeMirror(m) {
    if (!m || !m.team || !Array.isArray(m.team.personas)) return;
    const mark = path.join(mirror, '.machine');
    if (!existsSync(mark) && existsSync(path.join(mirror, 'team.json'))) { // a room of this computer's is in that folder: never written over
      if (!mirrorRefused) { mirrorRefused = true; say(`${mirror} holds a team.json without a .machine mark (a room of this computer): the copy of the room is NOT written there`); }
      return;
    }
    await fs.mkdir(mirror, { recursive: true, mode: 0o700 });
    await writeIfChanged(mark, `${machine}\n`);
    await writeIfChanged(path.join(mirror, 'team.json'), `${JSON.stringify(m.team, null, 2)}\n`);
    await writeIfChanged(path.join(mirror, 'temps.json'), `${JSON.stringify(Array.isArray(m.temps) ? m.temps : [], null, 1)}\n`);
  }
  // What waits for the owner in the room, as an item of this building: its own id (the same number may be a request of
  // this computer's), this computer's port, and no terminal menu to press (hc here does not answer a menu over there;
  // the room's own page does, and that is where a tap takes the owner).
  const toHere = ({ menu: _menu, ...x }) => ({ ...x, id: `${x.id}@${machine}`, push: `${x.push || x.id}@${machine}`, port: floor.port, machine });
  async function poll() {
    const a = await askJson('/api/attention');
    const o = (a.offices || []).find((x) => Number(x.port) === rport) || {};
    S.last = { items: (a.items || []).filter((x) => Number(x.port) === rport).map(toHere), people: o.people ?? null, working: o.working ?? null };
    // the copy for the tools: a failure here (an older office app over there has no /api/mirror) is said once and does
    // not make the room unreachable
    try { await writeMirror(await askJson('/api/mirror')); mirrorNote = ''; } catch (e) {
      const note = clip(e.message, 160); if (note !== mirrorNote) { mirrorNote = note; say(`the copy of team.json was not written (${note}); office-machine status ${machine} says whether the office app there is this one`); }
    }
  }

  // ---- the tunnel
  const pidFile = path.join(SHARED, 'logs', `office-${floor.port}.tunnel.pid`);
  const argsOf = (pid) => new Promise((resolve) => execFile('/bin/ps', ['-o', 'args=', '-p', String(pid)], { timeout: 5000 }, (err, out) => resolve(err ? '' : String(out))));
  async function endStale() { // a tunnel left by a server of this port that was killed before it could end it
    const pid = Number(await fs.readFile(pidFile, 'utf8').catch(() => 0));
    if (pid > 1 && /-L 127\.0\.0\.1:\d+:127\.0\.0\.1:\d+/.test(await argsOf(pid))) { try { process.kill(pid); } catch { /* gone */ } }
    await fs.unlink(pidFile).catch(() => {});
  }
  async function open() {
    const m = await machineInfo(machine);
    if (!m.target) return down(m.why);
    S.local = await freePort();
    const proc = spawn(bin('ssh'), tunnelArgs(S.local, rport, m.target), { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; proc.stderr.on('data', (c) => { err = (err + c).slice(-600); });
    let ended = false; const exited = new Promise((resolve) => { proc.on('exit', (code) => { ended = true; resolve(code); }); proc.on('error', (e) => { ended = true; err += e.message; resolve(-1); }); });
    S.proc = proc;
    await fs.mkdir(path.dirname(pidFile), { recursive: true }).catch(() => {}); await fs.writeFile(pidFile, String(proc.pid || '')).catch(() => {});
    const lastLine = () => clip(err.trim().split('\n').pop() || '', 160);
    for (let i = 0; i < 100 && !ended && !(await accepts(S.local)); i++) await sleep(150);
    if (ended || !(await accepts(S.local))) { if (!ended) proc.kill(); S.proc = null; return down(`the ssh connection to ${machine} did not open${lastLine() ? ` (${lastLine()})` : ''}`); }
    exited.then((code) => { if (S.proc === proc) { S.proc = null; down(`the ssh connection to ${machine} ended${lastLine() ? ` (${lastLine()})` : ` (exit ${code})`}`); } });
  }
  async function round() {
    if (!S.proc) await open().catch((e) => down(`the tunnel could not be opened (${clip(e.message, 160)})`));
    if (!S.proc) return false;
    try { if (!S.token) await readToken(); await poll(); up(); return true; } catch (e) {
      // the tunnel stands and nothing answers behind it: the room's own server is not running there
      const refused = /ECONNRESET|ECONNREFUSED|socket hang up|no answer|EPIPE/.test(String(e.code || '') + e.message);
      if (S.proc) down(refused ? `its office server does not answer on ${machine} (office-restart ${floor.port} starts it)` : clip(e.message, 200));
      return false;
    }
  }
  (async () => {
    await endStale();
    while (!S.stopped) {
      const ok = await round();
      if (!ok) S.fails++;
      await sleep(ok ? POLL_MS : Math.min(60_000, RETRY_MS * 2 ** Math.min(5, S.fails - 1)));
    }
  })();
  const stop = () => { S.stopped = true; if (S.proc) S.proc.kill(); S.proc = null; fs.unlink(pidFile).catch(() => {}); };
  process.on('exit', () => { if (S.proc) S.proc.kill(); });
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { if (S.proc) S.proc.kill(); process.exit(0); }); // office-restart ends this server with SIGTERM: the tunnel ends with it
  setInterval(() => { for (const res of waiting) res.write(': ping\n\n'); }, 20_000).unref();

  // ---- passing a request on
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  function pass(req, res, url, again = false) {
    if (!S.up) {
      if (url.pathname === '/api/stream') { // the page keeps this open: it is told why, and comes back by itself when the room does
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(sse());
        waiting.add(res); req.on('close', () => waiting.delete(res)); return;
      }
      req.resume(); return json(res, 502, { error: whyText(), unreachable: true, machine });
    }
    const u = new URL(req.url, 'http://x'); if (u.searchParams.has('token')) u.searchParams.set('token', S.token); // the event stream carries it in its address
    const bodyless = req.method === 'GET' || req.method === 'HEAD';
    const out = http.request({ host: '127.0.0.1', port: S.local, method: req.method, path: u.pathname + u.search, headers: headersFor(req.headers) }, (r) => {
      if (r.statusCode === 401) { // the room's server was restarted with a new token: read it again
        r.resume(); S.token = '';
        return readToken().then(() => (bodyless && !again ? pass(req, res, url, true) : json(res, 503, { error: `${name}'s server on ${machine} was restarted: try again`, retry: true })),
          () => json(res, 502, { error: whyText() || `${name} on ${machine} does not answer`, unreachable: true, machine }));
      }
      const headers = { ...r.headers }; for (const k of HOP) delete headers[k];
      res.writeHead(r.statusCode || 502, headers); r.pipe(res);
      res.on('close', () => { passing.delete(res); r.destroy(); });
      r.on('close', () => { if (!res.writableEnded) res.destroy(); }); // the room's server went away mid-answer (pipe ends `res` only on a clean end): a kept stream must not stay open on nothing
      if (u.pathname === '/api/stream') passing.add(res);
    });
    out.on('error', () => { if (res.headersSent) return res.destroy(); json(res, 502, { error: `${name} runs on ${machine} and did not answer`, unreachable: true, machine }); });
    res.on('close', () => { if (!res.writableEnded) out.destroy(); }); // the page went away (a closed event stream): so does the request over there
    if (bodyless) out.end(); else req.pipe(out);
  }
  return {
    machine, floor, here, pass, stop,
    // what hub.mjs writes to push/local-<port>.json for this room, in place of this computer's terminals
    report: () => ({ ...S.last, machine, ...(S.up ? {} : { unreachable: S.why }) }),
    health: () => ({ machine, reachable: S.up, ...(S.up ? {} : { why: S.why }) }),
    app,
  };
}
