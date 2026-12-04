// The room's clock: what everyone on this floor has cost today, this week and this month, and for how long they have
// been at it (hub.mjs /api/room/cost, public/js/clockcost.js). Built on tokens.mjs (the same readers and prices as the
// Overview's "Tokens and cost"), over every session of the floor in the window, not only the one running now:
//
//   claude    the floor's folders in each Claude Code config dir (~/.claude, ~/.claude-personal and the accounts in
//             team.json): <config>/projects/<floor dir>[-<subfolder>]/*.jsonl and their helpers (subagents/), plus
//             sessions elsewhere whose first line is a floor persona's agentSetting. Whose: the first "Herdr name is
//             `x`" of the file (a temp's kickoff, or the person's own context), else the persona of its agentSetting.
//   codex     ~/.codex/sessions/YYYY/MM/DD: the session whose first message names someone of the floor, else one
//             started in the floor's folder (by hand, or a `codex exec` an agent ran).
//   pi        ~/.pi/agent/sessions/--<floor dir>[-<subfolder>]--: named, else the floor's folder.
//   agy       ~/.gemini/antigravity-cli/brain/*: only a conversation that names someone of the floor (one folder for all).
//   opencode  opencode.db sessions in the floor's folder (and their helper sessions): named, else the floor's folder.
//   hermes    state.db sessions in the floor's folder: one total per session, counted on the day it started.
// A session that names nobody of the floor but sits in its folder is "Other sessions in this floor's folder".
// People: team.json personas, temps.json (current temps) and temps-log.jsonl (temps already released).
//
// Heavy: a month of transcripts can be gigabytes. Each file is read once and then only from where the last look stopped
// (in 4 MB pieces, giving the event loop a turn between pieces), on a background refresh started at most once a
// minute by a request (roomCost below); a request never waits for it.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { PARSE, costOf, helperFiles, opencodeCalls, hermesCalls, PRICES_AS_OF, startOfToday } from './tokens.mjs';

const HOME = os.homedir();
const KEYS = ['input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'reasoning'];
// CLIs whose cost here is what the tokens would cost at API list prices: on a subscription (Claude plan, ChatGPT plan,
// Google account) that is not what is paid.
export const API_EQUIV = new Set(['claude', 'codex', 'agy']);
export const ACTIVE_GAP_MS = 5 * 60_000; // two model calls at most this far apart: active in between

// ---------------------------------------------------------------- windows
export function windowsOf(now = Date.now()) {
  const today = startOfToday(now), d = new Date(today);
  const week = new Date(d); week.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
  const month = new Date(d.getFullYear(), d.getMonth(), 1);
  return { today, week: week.getTime(), month: month.getTime() };
}

// ---------------------------------------------------------------- who is on the floor
const readJson = async (f, fb) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return fb; } };
export async function floorPeople(teamDir) {
  const team = await readJson(path.join(teamDir, 'team.json'), {}), by = new Map();
  for (const p of team.personas || []) if (p && p.herdrName) by.set(p.herdrName, { herdrName: p.herdrName, name: p.name || p.herdrName, slug: p.slug || '', temp: false, color: p.color || '' });
  const temps = await readJson(path.join(teamDir, 'temps.json'), []);
  for (const t of Array.isArray(temps) ? temps : []) if (t && t.herdrName && !by.has(t.herdrName)) by.set(t.herdrName, { herdrName: t.herdrName, name: t.name || t.herdrName, slug: t.agentSlug || t.slug || '', temp: true, of: t.of || '', color: t.color || '', released: false });
  let log = ''; try { log = await fs.readFile(path.join(teamDir, 'temps-log.jsonl'), 'utf8'); } catch { /* none */ }
  for (const line of log.split('\n')) {
    let t; try { t = JSON.parse(line); } catch { continue; }
    if (t && t.herdrName && !by.has(t.herdrName)) by.set(t.herdrName, { herdrName: t.herdrName, name: t.name || t.herdrName, slug: t.agentSlug || t.slug || '', temp: true, of: t.of || '', color: t.color || '', released: true });
  }
  return { people: by, accounts: team.accounts || [] };
}

// Whose a session is, from the start of its file: whichever comes first of "Herdr name is `x`" (team-start and
// team-temp write it) and "You are x" (a temp started by hand: "You are gonzalo6, a copy of…", or an AGENTS.md), for
// an x on the floor. The person's own context ("Herdr name is `gonzalo`") comes later in a temp's file.
export function namedIn(head, people) {
  let best = null;
  for (const re of [/Herdr name is `([^`\s]+)`/g, /You are \**([A-Za-z0-9_-]+)\**[\s.,:]/g]) {
    for (const m of head.matchAll(re)) if (people.has(m[1])) { if (!best || m.index < best.index) best = m; break; }
  }
  return best ? best[1] : '';
}
// A folder name made from a path the way a CLI makes it ('/' and '.' -> '-' for Claude Code): the floor's own, or a
// folder under it, but not another floor whose folder starts with the same letters.
export const underFloor = (name, own, others = []) => (name === own || name.startsWith(`${own}-`)) && !others.some((o) => o.length > own.length && (name === o || name.startsWith(`${o}-`)));
const underDir = (cwd, dir) => !!cwd && (cwd === dir || cwd.startsWith(`${dir}/`));

// ---------------------------------------------------------------- reading files, a piece at a time
const fileState = new Map(); // `${kind}:${file}` -> { pos, size, calls: Map id -> [ts, cost|null, unpriced, recorded], seq, model, plan, last }
const heads = new Map(); // file -> the first bytes (they do not change)
const tick = () => new Promise((r) => setImmediate(r));
async function headOf(file, bytes) {
  const hit = heads.get(file); if (hit !== undefined && hit.length >= Math.min(bytes, hit.n)) return hit.text;
  let text = '', n = 0;
  try { const fh = await fs.open(file, 'r'); try { const buf = Buffer.alloc(bytes); ({ bytesRead: n } = await fh.read(buf, 0, bytes, 0)); text = buf.toString('utf8', 0, n); } finally { await fh.close(); } } catch { /* gone */ }
  heads.set(file, { text, length: bytes, n: n < bytes ? n : Infinity });
  return text;
}
const compact = (c) => { // what the room keeps of one call: when, what it cost (null: no price), whether the CLI recorded the cost
  const rec = c.cost != null, cost = rec ? c.cost : costOf(c.model, c);
  return [c.ts || 0, cost, cost == null && KEYS.some((k) => c[k]) ? 1 : 0, rec ? 1 : 0];
};
async function callsOf(kind, file, st0) {
  const key = `${kind}:${file}`;
  let st = fileState.get(key);
  if (!st || st0.size < st.pos) {
    const map = new Map();
    st = { pos: 0, seq: 0, map, calls: { set: (k, c) => map.set(k, compact(c)) } };
  }
  if (st0.size > st.pos) {
    const fh = await fs.open(file, 'r'), PIECE = 4_000_000;
    try {
      for (let pos = st.pos; pos < st0.size;) {
        const buf = Buffer.alloc(Math.min(PIECE, st0.size - pos)); const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        let end = buf.lastIndexOf(10, bytesRead - 1) + 1;
        if (!end) { if (bytesRead < PIECE) break; end = bytesRead; } // a line longer than a piece: skipped
        const text = buf.toString('utf8', 0, end);
        for (let a = 0, b; (b = text.indexOf('\n', a)) >= 0; a = b + 1) PARSE[kind](text.slice(a, b), st);
        pos += end; st.pos = pos;
        await tick();
      }
    } finally { await fh.close(); }
  }
  fileState.set(key, st);
  return [...st.map.values()];
}
const statOf = (f) => fs.stat(f).catch(() => null);
const ls = (d) => fs.readdir(d).catch(() => []);
const expand = (p) => String(p || '').replace(/^~(?=\/|$)/, HOME);

// ---------------------------------------------------------------- the sessions of the floor, per CLI
// Each finder gives [{ cli, who (herdrName or '' for the floor's folder), file, calls: [[ts, cost, unpriced, recorded]], perSession? }]
async function claudeSessions({ teamDir, people, since, roots, otherFloors }) {
  const own = teamDir.replace(/[^A-Za-z0-9]/g, '-'), others = otherFloors.map((d) => d.replace(/[^A-Za-z0-9]/g, '-'));
  const slugs = new Map(); for (const p of people.values()) if (!p.temp && p.slug) slugs.set(p.slug, p.herdrName);
  const tempSlug = new Map(); for (const p of people.values()) tempSlug.set(p.herdrName, p.slug);
  const out = [];
  for (const root of roots) {
    const proj = path.join(root, 'projects');
    for (const d of await ls(proj)) {
      const inFloor = underFloor(d, own, others);
      for (const n of await ls(path.join(proj, d))) {
        if (!n.endsWith('.jsonl')) continue;
        const f = path.join(proj, d, n), st = await statOf(f); if (!st || st.mtimeMs < since) continue;
        const head = await headOf(f, inFloor ? 262_144 : 4096);
        const setting = (/"agentSetting":"([^"]+)"/.exec(head.slice(0, 4096)) || [])[1] || '';
        if (!inFloor && !slugs.has(setting)) continue; // someone else's session, somewhere else
        const named = inFloor ? namedIn(head, people) : '';
        let who = '';
        if (named && (!setting || tempSlug.get(named) === setting)) who = named; // a temp shares its persona's agentSetting
        else if (slugs.has(setting)) who = slugs.get(setting);
        const calls = await callsOf('claude', f, st);
        for (const h of await helperFiles(f)) { const hs = await statOf(h); if (hs && hs.mtimeMs >= since) calls.push(...(await callsOf('claude', h, hs))); }
        out.push({ cli: 'claude', who, file: f, calls });
      }
    }
  }
  return out;
}
async function codexSessions({ teamDir, people, since, now, codexHome }) {
  const root = path.join(codexHome, 'sessions'), out = [];
  for (let t = since - 31 * 86_400_000; t <= now + 86_400_000; t += 86_400_000) { // by the day it started: a long session began before the window
    const d = new Date(t), dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    for (const n of await ls(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n), st = await statOf(f); if (!st || st.mtimeMs < since) continue;
      const head = await headOf(f, 400_000);
      let cwd = ''; try { cwd = (JSON.parse(head.slice(0, head.indexOf('\n'))).payload || {}).cwd || ''; } catch { /* not a session */ }
      const who = namedIn(head, people);
      if (!who && !underDir(cwd, teamDir)) continue;
      out.push({ cli: 'codex', who, file: f, calls: await callsOf('codex', f, st) });
    }
  }
  return out;
}
async function piSessions({ teamDir, people, since, piDir }) {
  const own = `--${teamDir.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}`, out = [];
  for (const d of await ls(piDir)) {
    if (!(d === `${own}--` || (d.startsWith(`${own}-`) && d.endsWith('--')))) continue;
    for (const n of await ls(path.join(piDir, d))) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(piDir, d, n), st = await statOf(f); if (!st || st.mtimeMs < since) continue;
      out.push({ cli: 'pi', who: namedIn(await headOf(f, 60_000), people), file: f, calls: await callsOf('pi', f, st) });
    }
  }
  return out;
}
async function agySessions({ people, since, agyHome }) {
  const brain = path.join(agyHome, 'brain'), out = [];
  for (const id of await ls(brain)) {
    const f = path.join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl'), st = await statOf(f);
    if (!st || st.mtimeMs < since) continue;
    const who = namedIn(await headOf(f, 200_000), people); if (!who) continue; // one folder for every conversation: only a named one is the floor's
    out.push({ cli: 'agy', who, file: f, calls: await callsOf('agy', f, st) });
  }
  return out;
}
let sqlite = null;
async function rowsOf(file, sql, args) {
  if (sqlite === null) sqlite = await import('node:sqlite').catch(() => false);
  if (!sqlite || !(await statOf(file))) return [];
  let db; try { db = new sqlite.DatabaseSync(file, { readOnly: true }); } catch { return []; }
  try { return db.prepare(sql).all(...args); } catch { return []; } finally { try { db.close(); } catch { /* closed */ } }
}
const fromDbCall = (c) => compact(c);
async function opencodeSessions({ teamDir, people, since, opencodeDb }) {
  const rows = await rowsOf(opencodeDb, `SELECT s.id AS id, (SELECT json_extract(p.data, '$.text') FROM part p JOIN message m ON m.id = p.message_id WHERE p.session_id = s.id AND json_extract(m.data, '$.role') = 'user' ORDER BY p.id LIMIT 1) AS first
    FROM session s WHERE (s.directory = ? OR s.directory LIKE ?) AND s.parent_id IS NULL AND s.time_updated >= ?`, [teamDir, `${teamDir}/%`, since]);
  const out = [];
  for (const r of rows) {
    const c = await opencodeCalls(opencodeDb, r.id); if (!c) continue;
    out.push({ cli: 'opencode', who: namedIn(String(r.first || ''), people), file: `${opencodeDb}@${r.id}`, calls: c.main.concat(c.helpers).map(fromDbCall) });
  }
  return out;
}
async function hermesSessions({ teamDir, people, since, hermesDb }) {
  const rows = await rowsOf(hermesDb, `SELECT s.id AS id, (SELECT content FROM messages WHERE session_id = s.id AND role = 'user' ORDER BY id LIMIT 1) AS first
    FROM sessions s WHERE (s.cwd = ? OR s.cwd LIKE ?) AND s.parent_session_id IS NULL AND (s.ended_at IS NULL OR s.ended_at >= ?)`, [teamDir, `${teamDir}/%`, since / 1000]);
  const out = [];
  for (const r of rows) {
    const c = await hermesCalls(hermesDb, r.id); if (!c) continue;
    out.push({ cli: 'hermes', who: namedIn(String(r.first || ''), people), file: `${hermesDb}@${r.id}`, calls: c.main.concat(c.helpers).map(fromDbCall), perSession: true });
  }
  return out;
}

// ---------------------------------------------------------------- adding it up
const bucket = () => ({ cost: 0, calls: 0, unpriced: 0, recorded: 0, apiEquiv: 0 });
function add(b, call, cli) {
  const [, cost, unpriced, rec] = call;
  b.calls++; b.unpriced += unpriced;
  if (cost != null) { b.cost += cost; if (rec) b.recorded += cost; if (API_EQUIV.has(cli) && !rec) b.apiEquiv += cost; }
}
const round = (b) => ({ ...b, cost: Math.round(b.cost * 1e4) / 1e4, recorded: Math.round(b.recorded * 1e4) / 1e4, apiEquiv: Math.round(b.apiEquiv * 1e4) / 1e4 });
// Minutes with model calls no more than ACTIVE_GAP_MS apart (helpers included: their calls overlap the person's own).
export function activeMs(times) {
  const t = [...times].sort((a, b) => a - b); let ms = 0;
  for (let i = 1; i < t.length; i++) { const g = t[i] - t[i - 1]; if (g <= ACTIVE_GAP_MS) ms += g; }
  return ms;
}

// One full count. opts: { teamDir, now, otherFloors: [dir...], home } (home and the CLI folders can be moved for tests).
export async function scanRoom(opts) {
  const now = opts.now || Date.now(), home = opts.home || HOME, teamDir = opts.teamDir, win = windowsOf(now), since = Math.min(win.week, win.month);
  const { people, accounts } = await floorPeople(teamDir);
  const roots = [...new Set([path.join(home, '.claude'), path.join(home, '.claude-personal'), ...(process.env.CLAUDE_CONFIG_DIR && !opts.home ? [process.env.CLAUDE_CONFIG_DIR] : []),
    ...accounts.filter((a) => a && a.kind === 'claude' && a.configDir).map((a) => expand(a.configDir).replace(HOME, home))])];
  const codexAcc = accounts.find((a) => a && a.kind === 'codex' && a.home), hermesAcc = accounts.find((a) => a && a.kind === 'hermes' && a.home);
  const env = opts.home ? {} : process.env;
  const ctx = { teamDir, people, since, now, roots, otherFloors: opts.otherFloors || [],
    codexHome: env.CODEX_HOME || (codexAcc ? expand(codexAcc.home).replace(HOME, home) : path.join(home, '.codex')),
    piDir: env.PI_CODING_AGENT_SESSION_DIR || path.join(env.PI_CODING_AGENT_DIR || path.join(home, '.pi', 'agent'), 'sessions'),
    agyHome: env.AGY_HOME || path.join(home, '.gemini', 'antigravity-cli'),
    opencodeDb: path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode', 'opencode.db'),
    hermesDb: path.join(env.HERMES_HOME || (hermesAcc ? expand(hermesAcc.home).replace(HOME, home) : path.join(home, '.hermes')), 'state.db') };
  const sessions = [];
  for (const f of [claudeSessions, codexSessions, piSessions, agySessions, opencodeSessions, hermesSessions]) {
    try { sessions.push(...(await f(ctx))); } catch (e) { sessions.push({ cli: f.name.replace('Sessions', ''), error: String(e.message || e) }); }
  }
  const rows = new Map(), row = (who) => {
    if (!rows.has(who)) rows.set(who, { herdrName: who, today: bucket(), week: bucket(), month: bucket(), clis: new Set(), sessions: 0, activeTimes: [], perSessionOnly: false });
    return rows.get(who);
  };
  for (const p of people.values()) row(p.herdrName);
  const room = { today: bucket(), week: bucket(), month: bucket() }, clis = new Set(), errors = [];
  for (const s of sessions) {
    if (s.error) { errors.push(`${s.cli}: ${s.error}`); continue; }
    const r = row(s.who); let used = false;
    for (const c of s.calls) {
      const t = c[0];
      if (t < since || t > now + 60_000) continue;
      used = true;
      for (const w of ['today', 'week', 'month']) if (t >= win[w]) { add(r[w], c, s.cli); add(room[w], c, s.cli); }
      if (t >= win.today && !s.perSession) r.activeTimes.push(t);
    }
    if (used) { r.sessions++; r.clis.add(s.cli); clis.add(s.cli); if (s.perSession) r.perSessionOnly = true; }
  }
  const out = [];
  for (const r of rows.values()) {
    const p = people.get(r.herdrName);
    if (!p && !r.sessions) continue;
    out.push({ herdrName: r.herdrName, name: p ? p.name : '', temp: !!(p && p.temp), released: !!(p && p.released), of: (p && p.of) || '',
      today: round(r.today), week: round(r.week), month: round(r.month), clis: [...r.clis], sessions: r.sessions,
      activeTodayMs: r.activeTimes.length ? activeMs(r.activeTimes) : null, hermesTotals: r.perSessionOnly });
  }
  return { asOf: now, windows: win, room: { today: round(room.today), week: round(room.week), month: round(room.month) }, people: out, clis: [...clis],
    files: sessions.filter((s) => !s.error).length, errors, pricesAsOf: PRICES_AS_OF };
}

// The background runner: the last count at once, a new one started when it is older than `ttl` (one at a time).
export function roomCostRunner(opts, ttl = 60_000) {
  let last = null, at = 0, running = null, error = '';
  const run = () => scanRoom({ ...opts, now: Date.now() }).then((d) => { last = d; at = Date.now(); error = ''; }, (e) => { error = String((e && e.message) || e).slice(0, 200); at = Date.now(); });
  return () => {
    if (!running && Date.now() - at > ttl) running = run().finally(() => { running = null; });
    return { data: last, at: at || null, computing: !!running, error };
  };
}
