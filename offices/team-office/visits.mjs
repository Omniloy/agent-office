// People travelling between floors. When someone here writes to a person on another floor (hc send, team-card pass),
// they teleport there: this floor shows them away, that floor shows them beside the person (public/js/travel.js draws
// both from GET /api/visits). Every floor's server writes the one list, ~/.omniloy-team/visits.json.
// The same file runs in both office apps.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const HOME = os.homedir(), SHARED = path.join(HOME, '.omniloy-team');
const readJson = async (f, dflt) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return dflt; } };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
// every floor's server adds to visits.json: one at a time, under an flock on visits.json.lock
const VISIT_PY = `import fcntl, json, os, sys, time
f = sys.argv[1]; add = json.load(sys.stdin)
with open(f + ".lock", "w") as l:
    fcntl.flock(l, fcntl.LOCK_EX); now = int(time.time() * 1000)
    try: items = json.load(open(f))
    except Exception: items = []
    items = [x for x in items if x.get("until", 0) > now - 60000] + add
    tmp = f + ".tmp-" + str(os.getpid())
    with open(tmp, "w") as o: json.dump(items, o, indent=1)
    os.replace(tmp, f)`;

export function createVisits({ port, agents, OFFICES }) {
  const mine = OFFICES.find((o) => o.port === port) || OFFICES[0];
  async function visits() {
    const now = Date.now(), all = (await readJson(path.join(SHARED, 'visits.json'), [])).filter((v) => v.floor === port && v.until > now);
    return { out: all.filter((v) => v.kind === 'out'), in: all.filter((v) => v.kind === 'in') };
  }
  async function route(req, res, p) {
    if (p === '/api/visits') { json(res, 200, await visits()); return true; }
    return false;
  }

  let roster = { at: 0, by: new Map() };
  async function whoIsWhere() {
    if (Date.now() - roster.at < 60_000) return roster.by;
    const by = new Map();
    for (const o of OFFICES) {
      const t = await readJson(path.join(HOME, o.dir, 'team.json'), null), tm = await readJson(path.join(HOME, o.dir, 'temps.json'), []);
      for (const x of [...((t && t.personas) || []), ...(Array.isArray(tm) ? tm : [])]) by.set(x.herdrName, { floor: o, name: x.name || x.herdrName, color: x.color || '#888' });
    }
    roster = { at: Date.now(), by }; return by;
  }
  const told = new Set();
  const SEND = /\bhc\s+send\s+(?:--[\w-]+(?:\s+\d+)?\s+)*["']?([a-z][\w-]*)["']?\s+["']?(.*)$/, PASS = /\bteam-card\s+pass\s+\S+\s+([a-z][\w-]*)\b(.*)$/;
  async function crossFloor() {
    let list = []; try { list = agents() || []; } catch { return; }
    const now = Date.now(), add = [];
    for (const a of list) for (const it of (a.activity || []).slice(-12)) {
      const ts = Number(it.ts) || 0, key = `${a.herdrName}:${ts}`;
      if (it.kind !== 'tool' || now - ts > 20_000 || told.has(key)) continue;
      const m = SEND.exec(String(it.text || '')) || PASS.exec(String(it.text || '')); if (!m) continue;
      told.add(key);
      const by = await whoIsWhere(), to = by.get(m[1]);
      if (!to || to.floor.port === port || m[1] === a.herdrName) continue; // same room: they walk, as always
      const first = (n) => String(n).split(' ')[0], text = String(m[2] || '').replace(/["'\\]+/g, '').trim().slice(0, 140);
      add.push({ kind: 'out', floor: port, who: a.herdrName, label: `On the ${to.floor.name} floor · with ${first(to.name)}`, text, until: now + 13000 },
        { kind: 'in', floor: to.floor.port, name: first(a.name), color: a.color || '#888', from: `${mine.name} floor`, to: m[1], text, until: now + 12000 });
    }
    if (told.size > 500) told.clear();
    if (!add.length) return;
    const items = add.map((v) => ({ id: Math.random().toString(16).slice(2, 12), ts: now, ...v }));
    await new Promise((resolve) => { const c = execFile('python3', ['-c', VISIT_PY, path.join(SHARED, 'visits.json')], { timeout: 10_000 }, () => resolve()); c.stdin.end(JSON.stringify(items)); });
  }
  setInterval(() => crossFloor().catch(() => {}), 3000).unref();
  return { route };
}
