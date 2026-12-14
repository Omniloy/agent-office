// People or computers: how the room draws the floor's agents. `shape` in the floor's team.json is `person` (the animated
// people, as always) or `computer` (a still computer on each desk whose screen shows the state); a persona, or a worker's
// temps.json entry, may carry its own `shape`, which wins over the floor's. Not to be confused with a persona's `look`
// (skin, hair, hair style, glasses; the chat's Setup tab, /api/chat/look): the look is how the person is drawn and
// stays saved while they are shown as a computer. The floor's choice is made in the Theme menu (main.js), one agent's
// own in their chat's Setup (chat.js).
//   GET  /api/shape                 {shape, people: [{herdrName, name, shape}]}   shape '' = follows the floor
//   POST /api/shape {shape}         the floor's
//   POST /api/shape {name, shape}   one person's own; '' or null takes it away (they follow the floor again)
// server.mjs calls shapeRoute() after the office token has been checked: the owner's pages only. The file is changed
// under the lock team-person and team-start take (<team>/.team.lock), the old one kept in <team>/history/ and the
// change noted in <team>/people-log.jsonl, as a look is (hub.mjs). The room follows at its next refresh: no restart.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const SHAPES = ['person', 'computer'];
export const shapeOf = (v) => (SHAPES.includes(v) ? v : '');
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 64_000) => new Promise((resolve, reject) => {
  let s = ''; req.on('data', (c) => { s += c; if (s.length > max) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { reject(new Error('bad json')); } });
  req.on('error', reject);
});
const SHAPE_SET = [
  'import fcntl, json, os, sys, datetime',
  'b = json.load(sys.stdin); d = b["dir"]; f = os.path.join(d, "team.json"); who = b.get("who"); shape = b.get("shape")',
  'with open(os.path.join(d, ".team.lock"), "w") as lk:',
  '    fcntl.flock(lk, fcntl.LOCK_EX)',
  '    raw = open(f).read(); t = json.loads(raw)',
  '    if who:',
  '        p = next((x for x in t.get("personas", []) if x.get("herdrName") == who), None)',
  '        if p is None: print(json.dumps({"error": "they are not on this team"})); sys.exit(0)',
  '        if shape: p["shape"] = shape',
  '        else: p.pop("shape", None)',
  '    else: t["shape"] = shape',
  '    now = datetime.datetime.now(); os.makedirs(os.path.join(d, "history"), exist_ok=True)',
  '    open(os.path.join(d, "history", now.strftime("%Y%m%d-%H%M%S") + "-team.json"), "w").write(raw)',
  '    tmp = f + ".tmp" + str(os.getpid()); open(tmp, "w").write(json.dumps(t, indent=2, ensure_ascii=False) + "\\n"); os.replace(tmp, f)',
  '    open(os.path.join(d, "people-log.jsonl"), "a").write(json.dumps({"at": now.isoformat(timespec="seconds"), "what": "shape", "who": who or "", "shape": shape or ""}, ensure_ascii=False) + "\\n")',
  '    print(json.dumps({"ok": True}))',
].join('\n');
const save = (teamDir, who, shape) => new Promise((resolve) => {
  const c = execFile('python3', ['-c', SHAPE_SET], { timeout: 15_000 }, (err, out) => { try { resolve(JSON.parse(out)); } catch { resolve({ error: `team.json was not changed${err ? `: ${String(err.message).split('\n')[0].slice(0, 160)}` : ''}` }); } });
  c.stdin.on('error', () => {}); c.stdin.end(JSON.stringify({ dir: teamDir, who, shape }));
});
const read = async (teamDir) => {
  const t = JSON.parse(await fs.readFile(path.join(teamDir, 'team.json'), 'utf8'));
  return { shape: shapeOf(t.shape) || 'person', people: (t.personas || []).filter((p) => p && p.herdrName).map((p) => ({ herdrName: p.herdrName, name: p.name || p.herdrName, shape: shapeOf(p.shape) })) };
};

// changed(): the caller's "the floor's file changed, build the room's state again".
export async function shapeRoute(req, res, p, { teamDir, changed }) {
  if (p !== '/api/shape') return false;
  if (req.method === 'GET') { try { json(res, 200, await read(teamDir)); } catch { json(res, 500, { error: "This floor's team.json cannot be read." }); } return true; }
  if (req.method !== 'POST') { json(res, 405, { error: 'get or post' }); return true; }
  if (!String(req.headers['content-type'] || '').includes('application/json')) { json(res, 415, { error: 'json only' }); return true; }
  let b; try { b = await readBody(req); } catch { json(res, 400, { error: 'the body is not JSON, or too large' }); return true; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) { json(res, 400, { error: 'a JSON object is expected' }); return true; }
  const one = 'name' in b, shape = b.shape == null ? '' : b.shape;
  if (one && (typeof b.name !== 'string' || !b.name)) { json(res, 400, { error: 'name is their Herdr name.' }); return true; }
  if (typeof shape !== 'string' || (shape ? !shapeOf(shape) : !one)) { json(res, 400, { error: `shape is ${SHAPES.join(' or ')}${one ? ', or empty to follow the floor' : ''}.` }); return true; }
  let now; try { now = await read(teamDir); } catch { json(res, 500, { error: "This floor's team.json cannot be read." }); return true; }
  if (one && !now.people.some((x) => x.herdrName === b.name)) { json(res, 404, { error: `${b.name} is not on this floor's team (a worker follows the floor's shape).` }); return true; }
  const r = await save(teamDir, one ? b.name : '', shape);
  if (!r.ok) { json(res, 500, { error: r.error || 'team.json was not changed' }); return true; }
  if (changed) changed();
  json(res, 200, { ok: true, ...(await read(teamDir)) });
  return true;
}
