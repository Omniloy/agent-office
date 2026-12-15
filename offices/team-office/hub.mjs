// What waits for __OWNER__ across every office, and the notifications that reach his phone.
// The same file sits in both office apps (edit it in team-office, copy it to the other two).
//
//   attention   open questions and messages addressed to him (the shared team-ask store), drafts waiting for his
//               check, and people stuck on a question in their terminal. Each office writes its stuck people to
//               ~/.omniloy-team/push/local-<port>.json so the other offices can show them too.
//   push        standard Web Push, no library: the phone subscribes from the installed home-screen app, the
//               subscription is kept in ~/.omniloy-team/push/subs.json, and a new item is sent once (whichever
//               office sees it first claims it). The text is encrypted for the phone; Apple/Google only relay it.
import fs from 'node:fs/promises';
import { readFileSync, existsSync, openSync, closeSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createVisits } from './visits.mjs';
import { menuInstance, parseMenu } from './menu.mjs';
import { menuOrStop } from './stop.mjs';
import { draftsRoute } from './drafts-api.mjs';
import { busyFrom, cliOf, conversation, findSession, harnessOf, helpersOf, herdrKnows } from './convo.mjs';
import { sessionTokens, COST_FROM } from './tokens.mjs';
import { roomCostRunner, API_EQUIV } from './roomcost.mjs';
const CHAT_TAG = '[__OWNER__ · chat] '; // what the office puts before a message typed in a person's chat tab
// What the owner writes from the office reaches the person tagged, so the chat can tell the owner's words from
// everything else typed into that terminal. A /skill or $skill stays first (the CLI reads it as plain text otherwise),
// and a spoken message already says whose it is.
export const fromOwner = (typed) => (/^[/$][A-Za-z]/.test(typed) || typed.startsWith('(spoken by ') ? typed : `${CHAT_TAG}${typed}`);

// How long a message may be. A terminal takes far more; the other end is the command line that carries it, where Linux
// stops at 128 KB for one text (a room on another machine). wrongLength says what is wrong with a text, or '' when it can go.
export const MESSAGE_MAX = 100_000, MESSAGE_BODY = 1_000_000; // characters; and the request around them, with its escapes
export const wrongLength = (text, what = 'message', max = MESSAGE_MAX) => {
  if (!text) return `the ${what} is empty`;
  const bytes = Buffer.byteLength(text);
  return text.length > max ? `the ${what} is too long: ${text.length.toLocaleString('en')} characters, and ${max.toLocaleString('en')} is the most. Send it in parts`
    : bytes > 125_000 ? `the ${what} is too long: ${Math.ceil(bytes / 1000)} KB, and 125 KB is the most. Send it in parts` : '';
};

const APP = path.dirname(fileURLToPath(import.meta.url)); // this office app's folder
const HOME = os.homedir(), SHARED = path.join(HOME, '.omniloy-team'), PUSH = path.join(SHARED, 'push');
// The office's tools are the installed ones (~/.local/bin). OFFICE_TOOLS names a folder to look in first: an office run from
// a working copy of the repo (a trial of a change, a test) then uses that copy's tools, and the installed one for the rest.
const tool = (n) => { const d = process.env.OFFICE_TOOLS; return d && existsSync(path.join(d, n)) ? path.join(d, n) : path.join(HOME, '.local', 'bin', n); };
const DRAFTS = path.join(HOME, '.omniloy-biz', 'drafts.json'); // team-draft's list (bin/team-draft)
// The floors of this computer: the floor registry ~/.omniloy-team/floors.json (`office-floors`, which also documents
// the format: [{ "name", "port", "dir", "app", "kind", "color", "look", "optional", ... }]). Without it, the built-in
// floors below, an optional one (Miscelaneous) only where its team folder exists, so no menu leads to a dead port.
// Keep DEFAULT_OFFICES and normalize() in step with bin/office-floors (bin/tests/floor-registry.test.sh compares them).
const DEFAULT_OFFICES = [
  { id: 'team', name: 'Dev', port: 4317, dir: '.omniloy-team', app: 'team-office', kind: 'engineering', color: '#5b6ee1', look: { floor: '#ead7b4', wall: '#f3efe6', line: '#5b6ee1' } },
  { id: 'biz', name: 'Business', port: 4318, dir: '.omniloy-biz', app: 'biz-office', kind: 'business', color: '#fb923c', look: { floor: '#3f8f88', wall: '#e9f1ee', line: '#fb923c' } },
  { id: 'misc', name: 'Miscelaneous', port: 4322, dir: '.omniloy-misc', app: 'team-office', kind: 'engineering', color: '#0d9488', look: { floor: '#d8e6dc', wall: '#f0f5f1', line: '#0d9488' }, optional: true },
];
const HEX = /^#[0-9a-fA-F]{6}$/;
const mix = (c, t) => '#' + [1, 3, 5].map((i) => { const x = parseInt(c.slice(i, i + 2), 16); return Math.round(x + (255 - x) * t).toString(16).padStart(2, '0'); }).join('');
const lookOf = (c) => ({ floor: mix(c, 0.78), wall: mix(c, 0.92), line: c.toLowerCase() });
function normalize(e) { // one registry entry with every field filled in (a built-in floor gives its own values first)
  const port = Number(e.port), dir = String(e.dir);
  const base = DEFAULT_OFFICES.find((d) => d.port === port && d.dir === dir) || DEFAULT_OFFICES.find((d) => d.dir === dir) || {};
  const o = { ...base, ...Object.fromEntries(Object.entries(e).filter(([, v]) => v != null && v !== '')), port, dir };
  o.id = o.id || (dir.includes('-') ? dir.split('-').slice(1).join('-') : dir.replace(/^\./, ''));
  if (!['team-office', 'biz-office'].includes(o.app)) o.app = o.kind === 'business' ? 'biz-office' : 'team-office';
  if (!['engineering', 'business', 'research', 'custom'].includes(o.kind)) o.kind = o.app === 'biz-office' ? 'business' : 'engineering';
  o.color = (HEX.test(o.color || '') ? o.color : (o.look && o.look.line) || '#5b6ee1').toLowerCase();
  if (!o.look || !['floor', 'wall', 'line'].every((k) => HEX.test(o.look[k] || ''))) o.look = lookOf(o.color);
  o.optional = !!o.optional; o.purpose = o.purpose || ''; o.vibe = o.vibe || '';
  return o;
}
const present = (o) => existsSync(path.join(HOME, o.dir, 'team.json'));
export const OFFICES = (() => {
  let l = null; try { l = JSON.parse(readFileSync(path.join(SHARED, 'floors.json'), 'utf8')); } catch { /* no registry */ }
  if (Array.isArray(l) && l.length && l.every((x) => x && x.port && x.dir)) return l.map(normalize).filter((o) => !o.optional || present(o));
  const have = DEFAULT_OFFICES.map(normalize).filter(present); return have.length ? have : [normalize(DEFAULT_OFFICES[0])];
})();
// What the page needs to draw the building and list the floors (index.html: window.__FLOOR_LIST__). Desks: the
// floor's people, read when the page is served so a new person shows without a restart.
const num = (h) => parseInt(String(h).slice(1), 16);
export function floorList() {
  return OFFICES.map((o) => {
    let n = 4; try { n = (JSON.parse(readFileSync(path.join(HOME, o.dir, 'team.json'), 'utf8')).personas || []).length || 4; } catch { /* not readable: the usual four */ }
    // the rest of the look goes through as it is (dark: the night room floors.js draws; props, ...), colours as numbers
    const rest = Object.fromEntries(Object.entries(o.look).filter(([k, v]) => !['floor', 'wall', 'line'].includes(k) && ['string', 'number', 'boolean'].includes(typeof v)));
    if ('dark' in rest) { if (rest.dark) rest.dark = true; else delete rest.dark; }
    return { ...rest, name: o.name, port: String(o.port), kind: o.kind, floor: num(o.look.floor), wall: num(o.look.wall), line: num(o.look.line), desks: Math.max(1, Math.min(8, n)), ...(o.machine ? { machine: String(o.machine) } : {}) }; // machine: the room runs on another one (docs/machines.md)
  });
}
// Fill in the page's floor placeholders (server.mjs of both apps).
export const withFloors = (html) => html.replace('%%OFFICE_FLOORS%%', JSON.stringify(OFFICES.map((o) => String(o.port)))).replace('%%OFFICE_FLOOR_LIST%%', JSON.stringify(floorList()));
const readFileSafe = (f) => { try { return Date.now() - JSON.parse(readFileSync(f, 'utf8')).ts < 30_000; } catch { return false; } }; // another floor is alive: it wrote its report lately
const readJson = async (f, dflt) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return dflt; } };
const writeJson = async (f, v) => { await fs.mkdir(path.dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.${process.pid}.tmp`; await fs.writeFile(t, JSON.stringify(v), { mode: 0o600 }); await fs.rename(t, f); };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const b64u = (b) => Buffer.from(b).toString('base64url');
const hash = (text) => { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
// One writer at a time for a file every floor rewrites (push/subs.json): a lock file made with O_EXCL that holds who
// took it, taken over when it is older than 10 s (its writer died). It never writes without the lock: after 30 s of
// waiting it gives up with an error, and it removes the lock only while the lock is still its own.
async function withLock(file, fn) {
  const lock = `${file}.lock-js`, me = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`;
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  for (const t0 = Date.now(); ;) {
    try { await fs.writeFile(lock, me, { flag: 'wx', mode: 0o600 }); break; } catch {
      const st = await fs.stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 10_000) { await fs.unlink(lock).catch(() => {}); continue; }
      if (Date.now() - t0 > 30_000) throw new Error(`${path.basename(file)} is busy (another floor holds its lock); try again`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try { return await fn(); } finally { if ((await fs.readFile(lock, 'utf8').catch(() => '')) === me) await fs.unlink(lock).catch(() => {}); }
}

// ---------------------------------------------------------------- who works where
const shortName = (n, p) => { if (p && p.worker) return String(n); const m = /^(\S+) (\d+) \(temp\)/.exec(String(n)); return m ? `${m[1]} ${m[2]}` : String(n).split(' ')[0]; }; // a temp keeps its number: "Nora 3"; a worker of a jobs floor (p.worker) is called by its job's label, whole
let people = { at: 0, by: {} };
// What a floor's own scripts send (a check that runs on a timer, a sync): a floor says how to tell them in
// <floor>/senders.json, a list of { "starts": "the words such a message opens with", "name": "the name the chat shows" }.
// Read with the people, so a new entry shows within 30 s and needs no restart.
let floorSenders = [];
async function whoIsWho() {
  if (Date.now() - people.at < 30_000) return people.by;
  const by = {};
  for (const o of OFFICES) {
    const team = await readJson(path.join(HOME, o.dir, 'team.json'), null), temps = await readJson(path.join(HOME, o.dir, 'temps.json'), []);
    for (const p of [...((team && team.personas) || []), ...(Array.isArray(temps) ? temps : [])]) if (p && p.herdrName && !by[p.herdrName]) by[p.herdrName] = { port: o.port, name: shortName(p.name || p.herdrName, p), color: p.color || '#888' };
  }
  const own = [];
  for (const o of OFFICES) for (const x of await readJson(path.join(HOME, o.dir, 'senders.json'), [])) if (x && typeof x.starts === 'string' && x.starts.trim() && typeof x.name === 'string' && x.name.trim()) own.push({ starts: x.starts, name: x.name.trim().slice(0, 40) });
  floorSenders = own.sort((a, b) => b.starts.length - a.starts.length); // the longest opening wins
  people = { at: Date.now(), by };
  return by;
}

// The answer to a spoken message. Claude Code keeps a log of each session: find the message there and return the
// text written after it. Anything else (Codex) falls back to what is on the terminal screen.
const replyAt = new Map(); // `${name}:${message}` -> { file, pos } once the message has been found in a log
const hcOut = (args) => new Promise((resolve) => execFile(tool('hc'), args, { timeout: 15_000, maxBuffer: 8e6 }, (err, out) => resolve(err ? '' : String(out))));
async function readFrom(file, pos) {
  const fh = await fs.open(file, 'r');
  try { const { size } = await fh.stat(), buf = Buffer.alloc(Math.max(0, size - pos)); await fh.read(buf, 0, buf.length, pos); return buf; } finally { await fh.close(); }
}
async function voiceReply(name, since, key) {
  const t = await termOf(name);
  const working = !!(t.status && t.status.state === 'working'), id = `${name}:${key}`;
  let at = replyAt.get(id);
  if (!at && key && t.cwd) {
    const needle = JSON.stringify(key).slice(1, -1), slug = t.cwd.replace(/[^A-Za-z0-9]/g, '-');
    for (const root of ['.claude', '.claude-personal']) {
      const dir = path.join(HOME, root, 'projects', slug);
      for (const f of (await fs.readdir(dir).catch(() => [])).filter((x) => x.endsWith('.jsonl'))) {
        const file = path.join(dir, f), st = await fs.stat(file).catch(() => null);
        if (!st || st.mtimeMs < since) continue;
        const from = Math.max(0, st.size - 3_000_000), buf = await readFrom(file, from).catch(() => Buffer.alloc(0));
        for (let a = 0, b; (b = buf.indexOf(10, a)) >= 0; a = b + 1) {
          const line = buf.toString('utf8', a, b);
          if (!line.includes(needle)) continue;
          let o; try { o = JSON.parse(line); } catch { continue; }
          if ((o.type === 'user' || o.type === 'attachment') && Date.parse(o.timestamp) >= since) at = { file, pos: from + b + 1 };
        }
      }
    }
    if (at) { replyAt.set(id, at); if (replyAt.size > 60) replyAt.delete(replyAt.keys().next().value); }
  }
  if (at) {
    const parts = []; let ended = false, steps = 0;
    for (const line of (await readFrom(at.file, at.pos).catch(() => Buffer.alloc(0))).toString('utf8').split('\n')) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.isSidechain) continue;
      const c = o.message && o.message.content;
      if (o.type === 'user' && typeof c === 'string') break; // the next message: this answer is over
      if (o.type !== 'assistant' || !Array.isArray(c)) continue;
      for (const b of c) { if (b.type === 'text' && b.text.trim()) parts.push(b.text.trim()); else if (b.type === 'tool_use') steps++; }
      ended = o.message.stop_reason === 'end_turn';
    }
    return { found: true, working: working || !ended, done: ended && !!parts.length, text: parts.join('\n\n'), tail: parts.length ? parts[parts.length - 1].length : 0, steps };
  }
  // no log with the message: read the screen from the message down to the input box
  const lines = (await hcOut(['read', name, '--lines', '200'])).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const head = key.slice(0, 18); let i = -1;
  if (head) lines.forEach((l, n) => { if (l.includes(head)) i = n; });
  if (i < 0) return { found: false, working, done: false, text: '', steps: 0 };
  while (i < lines.length && lines[i]) i++; // past the rest of the message
  let z = lines.length; for (let n = i; n < lines.length; n++) if (/^[─━]{20,}/.test(lines[n])) { z = n; break; }
  const text = lines.slice(i, z).join('\n').trim();
  return { found: true, working, done: !working && !!text, text, steps: 0, screen: true };
}

// A chat with one person: their Claude Code session log read as a conversation (what was said to them, what they
// wrote back). The page asks again with the position it got, and receives only what is new.
async function sessionLog(t) {
  for (const pid of [t.foreground && t.foreground.pid, t.pid].filter(Boolean)) for (const root of ['.claude', '.claude-personal']) {
    const s = await readJson(path.join(HOME, root, 'sessions', `${pid}.json`), null);
    if (!s || !s.sessionId || !s.cwd) continue;
    const file = path.join(HOME, root, 'projects', s.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${s.sessionId}.jsonl`);
    if (await fs.stat(file).catch(() => null)) return file;
  }
  return '';
}
// The helpers someone has running: the sub-agents and workflow agents of their Claude Code session. Each one keeps
// its own log next to the session's (subagents/agent-<id>.jsonl, subagents/workflows/<run>/agent-<id>.jsonl).
const logAt = new Map(); // herdrName -> { file, at }
// Someone's helpers, whatever they run: Claude Code's sub-agents and workflow agents (workersOf), else the CLI's own
// (convo.mjs helpersOf). The CLI's session is looked up again at most every 20 s.
const cliAt = new Map(); // name -> { kind, file, at }
async function helpersFor(name) {
  const main = await logOf(name); if (main) return workersOf(main);
  let hit = cliAt.get(name);
  if (!hit || Date.now() - hit.at > 20_000) {
    const t = await termOf(name), kind = t.state === 'live' ? cliOf(t) : '';
    hit = { kind, file: kind && kind !== 'claude' ? await findSession(kind, t, name) : '', at: Date.now() }; cliAt.set(name, hit);
  }
  return hit.file ? helpersOf(hit.kind, hit.file) : [];
}
async function logOf(name) {
  const hit = logAt.get(name);
  if (hit && Date.now() - hit.at < 20_000) return hit.file;
  const t = await termOf(name);
  const file = t.state === 'live' ? await sessionLog(t) : '';
  logAt.set(name, { file, at: Date.now() });
  return file;
}
// What was written to someone, as the chat shows it. Three kinds, so the owner's own words never look like the rest:
//   you    the owner: typed in the office (it arrives with CHAT_TAG), spoken, an answer to one of their requests,
//          a skill started from the chat, "Carry on" pressed on a stop
//   peer   a teammate (a message sent with hc arrives as <hc from="tNN name">…</hc>)
//   other  typed into their terminal with no name on it: a teammate whose CLI does not sign what it sends, an
//          automatic check, or someone at the terminal itself
//   auto   sent by a program, not a person: the watchdog, the office starting them again, the drafts panel, a floor's
//          own checks (senderOf)
// Reminders, commands and notifications the CLI adds are left out (null).
// Who sent a message that came with no name on it, told by how it opens. The office's own tools write theirs in fixed
// words: a hand-over (team-card) and a request (team-ask) carry the teammate's name, so they show as that teammate's;
// the rest show under the tool's name. A floor adds its own scripts in senders.json (above). Nothing here changes what
// the person receives.
const TOOLS = [
  [/^Watchdog(?:: | check-in: | stuck-work check\b)/, 'Watchdog'],
  [/^(?:You were started again \(team-start\)|Start your shift: |The Mac restarted \(or your terminal stopped\)|You are a TEMP: |__OWNER__ shut this floor down|__OWNER__ restarted you on |Moved to the \w+ Claude account)/, 'Office'],
  [/^(?:FYI: )?__OWNER__ (?:sent|marked|edited|asks about) draft #\d+|^__OWNER__ created the event /, 'Drafts'],
  [/^This session is being continued from a previous conversation/, 'Conversation summary'],
];
const MATES = [ // [how it opens (the name is the first group), what it came through]
  [/^[A-Z][A-Z0-9]*-\d+ is yours now, from ([^\s:]+):/, 'card hand-over'],
  [/^(\S+?) left you request #\d+/, 'request'],
  [/^(?:FYI, )?(\S+) answered request #\d+/, 'request answered'],
];
function senderOf(text, who) {
  for (const [re, via] of MATES) {
    const m = re.exec(text); if (!m) continue;
    const mate = who[m[1]] || Object.values(who).find((x) => x.name === m[1] || x.name.split(' ')[0] === m[1]); // a Herdr name, or the first name a tool writes
    return { role: 'peer', from: mate ? mate.name : m[1], color: mate ? mate.color : '#9aa4bd', via };
  }
  const own = floorSenders.find((x) => text.startsWith(x.starts)); if (own) return { role: 'auto', from: own.name };
  const tool = TOOLS.find(([re]) => re.test(text)); return tool ? { role: 'auto', from: tool[1] } : null;
}
const OWNER_SAID = /^(?:FYI, )?__OWNER__ answered request #\d+|^Carry on where you stopped\.$|^\$[a-z][\w:-]*(?:\s|$)/i; // (a /skill never shows: Claude Code logs it as a command)
function userMessage(raw, ts, who, name) {
  let text = String(raw || '').trim(); if (!text) return null;
  let from = '';
  const paste = /^<pasted_content id="[^"]*">\s*([\s\S]*?)\s*<\/pasted_content[^>]*>$/.exec(text); if (paste) text = paste[1]; // a long message arrives wrapped as a paste: without this it was skipped and its bubble stayed last forever
  const m = /^<hc from="([^"]*)">([\s\S]*?)(<\/hc>)?\s*$/.exec(text);
  if (m) { from = m[1].split(' ').pop(); text = m[2].trim(); } else if (text.startsWith('<')) return null; // reminders, commands, notifications
  if (from) { const mate = who[from]; return { role: 'peer', from: mate ? mate.name : from, color: mate ? mate.color : '#9aa4bd', text: clipLong(text), ts }; }
  const SPOKEN = '(spoken by __OWNER__, transcribed)', spoken = text.startsWith(SPOKEN); if (spoken) text = text.slice(SPOKEN.length).trim(); // the prefix's length depends on the owner's name
  const TAG = CHAT_TAG.trim(), typed = !spoken && text.startsWith(TAG); if (typed) text = text.slice(TAG.length).trim();
  if (!text) return null;
  if (spoken || typed || OWNER_SAID.test(text)) return { role: 'you', mine: true, text: clipLong(text), ts, spoken };
  return { ...(senderOf(text, who) || { role: 'other' }), text: clipLong(text), ts };
}
// Herdr keeps a finished terminal (--keep) under its name: when a new one was started with the same name, the live one
// is the person.
async function termOf(name) {
  let t = {}; try { t = JSON.parse(await hcOut(['get', name, '--json'])); } catch { /* not running */ }
  if (t.state === 'live') return t;
  try { const x = (JSON.parse(await hcOut(['ls', '--json'])).terminals || []).find((y) => y.name === name && y.state === 'live'); if (x) return JSON.parse(await hcOut(['get', x.address, '--json'])); } catch { /* no Herdr */ }
  return t;
}
// Someone running another CLI (Codex...): its own session file, read by convo.mjs. pos counts messages.
// side: one of their helpers (convo.mjs helpersOf), whose own log is shown instead; its first message is its brief.
async function cliLog(t, name, pos, known, kind, live, working, blocked, menu, side = null, workers = [], found = null) {
  const file = side ? side.file : found ?? await findSession(kind, t, name);
  let items = file ? await conversation(kind, file) : null;
  if (!items) return null;
  if (side) { // a Codex helper's file starts with a copy of its parent's history: only what it did itself
    items = items.filter((x) => !x.ts || x.ts >= side.started - 2000);
    if (side.brief && !items.some((x) => x.role === 'user')) items = [{ role: 'user', text: side.brief, ts: side.started }, ...items];
    working = !side.done; blocked = false;
  } else if (live && !working && !herdrKnows(t)) working = busyFrom(items); // Herdr does not know this CLI's turns
  const id = `${kind}:${side ? side.id : path.basename(file)}`, first = id !== known || !pos || pos > items.length;
  const who = await whoIsWho(), out = [], base = first ? Math.max(0, items.length - 120) : pos;
  let now, briefed = !side;
  items.slice(base).forEach((x, i) => { // at: the item's number, what the page gives back to ask for what came before
    const at = base + i;
    if (x.role === 'user' && !briefed) { briefed = true; out.push({ role: 'peer', from: 'Brief', color: '#9aa4bd', text: clipLong(x.text), ts: x.ts, at }); }
    else if (x.role === 'user') { const m = userMessage(x.text, x.ts, who, name); if (m) out.push({ ...m, at }); }
    else if (x.role === 'assistant') { out.push({ role: 'them', text: clipLong(x.text), ts: x.ts, at }); now = ''; }
    else { out.push({ role: 'step', text: x.tool || 'tool', ts: x.ts, at }); now = x.text; }
  });
  const cut = first ? Math.max(0, out.length - 60) : 0;
  const past = first && !side ? { start: cut ? out[cut].at : base, mine: items.flatMap((x, i) => (x.role === 'user' && (userMessage(x.text, x.ts, who, name) || {}).role === 'you' ? [i] : [])) } : {};
  return { file: id, pos: items.length, reset: first, messages: out.slice(cut), ...past, live, working, blocked, workers, ...(now !== undefined ? { now } : {}), menu, cli: kind, harness: { cli: kind, ...((await harnessOf(kind, file)) || {}) } };
}
const endedAt = new Map(); // log -> { key, done }
async function endedLog(file, st) { // no "finished" mark: it is over when its last word is a closed answer
  const key = `${st.size}:${st.mtimeMs}`, hit = endedAt.get(file);
  if (hit && hit.key === key) return hit.done;
  const lines = (await readFrom(file, Math.max(0, st.size - 200_000)).catch(() => Buffer.alloc(0))).toString('utf8').split('\n');
  let done = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]) continue;
    let o; try { o = JSON.parse(lines[i]); } catch { continue; }
    if (o.type !== 'assistant' && o.type !== 'user') continue;
    const c = o.message && o.message.content, said = typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? c[0].text : '';
    // a closed answer, or stopped: a cancelled workflow or Esc leaves "[Request interrupted by user]" as the last word
    done = (o.type === 'assistant' && !!o.message && o.message.stop_reason === 'end_turn') || (o.type === 'user' && /^\[Request interrupted/.test(said)); break;
  }
  endedAt.set(file, { key, done }); if (endedAt.size > 400) endedAt.delete(endedAt.keys().next().value);
  return done;
}
async function workersOf(file) {
  if (!file) return [];
  const root = path.join(file.replace(/\.jsonl$/, ''), 'subagents'), dirs = [[root, '']];
  for (const d of await fs.readdir(path.join(root, 'workflows')).catch(() => [])) dirs.push([path.join(root, 'workflows', d), d]);
  const out = [], now = Date.now();
  for (const [dir, flow] of dirs) {
   const over = new Set(); // a workflow writes each helper's result in its journal: that is when that helper is done
   if (flow) for (const l of (await fs.readFile(path.join(dir, 'journal.jsonl'), 'utf8').catch(() => '')).split('\n')) { if (!l || l.includes('"type":"started"')) continue; try { const o = JSON.parse(l); if (o.agentId && o.type !== 'started') over.add(o.agentId); } catch { /* half-written line */ } }
   for (const n of await fs.readdir(dir).catch(() => [])) {
    const m = /^agent-([A-Za-z0-9]+)\.jsonl$/.exec(n); if (!m) continue;
    const f = path.join(dir, n), st = await fs.stat(f).catch(() => null);
    if (!st || now - st.mtimeMs > 6 * 3600e3) continue;
    const meta = (await readJson(path.join(dir, `agent-${m[1]}.meta.json`), {})) || {}, idle = now - st.mtimeMs;
    const done = meta.finished === true || over.has(m[1]) || idle > 45 * 60e3 || (idle > 6000 && await endedLog(f, st));
    if (done && idle > 10 * 60e3) continue; // finished a while ago: no longer news
    out.push({ id: m[1], kind: flow ? 'workflow' : 'agent', label: String(meta.description || meta.agentType || 'helper').slice(0, 90), type: String(meta.workflowPhase || meta.agentType || ''), done, started: st.birthtimeMs || st.ctimeMs, ended: done ? st.mtimeMs : 0, file: f });
   }
  }
  return out.sort((a, b) => a.started - b.started).slice(-30);
}
const publicWorkers = (list) => list.map(({ file: _file, brief: _brief, ...w }) => w);
const doingOf = (x) => { // what a tool call is about, in a few words
  const i = x.input || {}, hint = i.description || (i.file_path && path.basename(String(i.file_path))) || i.pattern || i.query || i.url || i.skill || '';
  return `${String(x.name || '').replace(/^mcp__/, '').replace(/__/g, ' · ')}${hint ? `: ${String(hint).replace(/\s+/g, ' ').slice(0, 90)}` : ''}`;
};
// One line of a Claude Code session log as the chat shows it (nothing for what the chat leaves out). `at` is where the
// line starts in the file: the page gives it back to ask for what came before or after. A step also says what it was
// about (`doing`), which stays here.
function lineItems(o, at, side, who, name) {
  if (!o || (!side && o.isSidechain) || o.isMeta || o.isCompactSummary) return [];
  let c = o.message && o.message.content; const ts = Date.parse(o.timestamp) || 0, out = [];
  const queued = o.type === 'attachment' && o.attachment && o.attachment.type === 'queued_command' ? o.attachment.prompt : null; // a message written while they were busy joins the turn as an attachment, not as a message
  if (queued != null) c = queued;
  if (o.type === 'user' || queued != null) {
    const text = typeof c === 'string' ? c : Array.isArray(c) && !c.some((x) => x.type === 'tool_result') ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
    const msg = userMessage(text, ts, who, name);
    if (msg) out.push(side ? { role: 'peer', from: 'Brief', color: '#9aa4bd', text: msg.text, ts, at } : { ...msg, at }); // a helper's first message is what it was asked to do
  } else if (o.type === 'assistant' && Array.isArray(c)) {
    for (const x of c) { if (x.type === 'text' && x.text.trim()) out.push({ role: 'them', text: clipLong(x.text.trim()), ts, at }); else if (x.type === 'tool_use') out.push({ role: 'step', text: String(x.name || ''), ts, at, doing: doingOf(x) }); }
  }
  return out;
}
const sendable = ({ doing: _doing, ...m }) => m;
async function readRange(file, a, b) {
  const fh = await fs.open(file, 'r');
  try { const buf = Buffer.alloc(Math.max(0, b - a)), { bytesRead } = await fh.read(buf, 0, buf.length, a); return buf.subarray(0, bytesRead); } finally { await fh.close(); }
}
// The whole lines of a piece of a session log that starts `base` bytes into the file. Unless the piece starts on a
// line (`whole`), what comes before its first line break is the end of a line that started earlier. `first`: where
// the lines read start; `end`: where the first line not read whole starts.
function rangeItems(buf, base, side, who, name, whole) {
  const out = []; let a = whole ? 0 : buf.indexOf(10) + 1; const first = base + a;
  for (let b; (b = buf.indexOf(10, a)) >= 0; a = b + 1) { let o = null; try { o = JSON.parse(buf.toString('utf8', a, b)); } catch { continue; } for (const it of lineItems(o, base + a, side, who, name)) out.push(it); }
  return { out, first, end: base + a };
}
// Where the owner's own messages are in a session log (the start of each one's line), so the page can take the owner
// to them even when that part of the chat is not loaded. Lines are found by the marks such a message carries, then
// read as the chat reads them; the log is scanned once, and after that only what was added to it.
const MINE_KEYS = [CHAT_TAG.trim(), CHAT_TAG.trim().replace('·', '\\u00b7'), '(spoken by ', ' answered request #', 'Carry on where you stopped.'].map((k) => Buffer.from(k));
const mineAt = new Map(); // log -> { upto, list, run }
async function mineIndex(file, size, who, name) {
  let hit = mineAt.get(file);
  if (!hit || hit.upto > size) { hit = { upto: 0, list: [], run: Promise.resolve() }; mineAt.set(file, hit); if (mineAt.size > 80) mineAt.delete(mineAt.keys().next().value); }
  const PIECE = 8_000_000;
  hit.run = hit.run.then(async () => { // one scan at a time: two pages asking at once must not count a message twice
    while (hit.upto < size) {
      const from = hit.upto, buf = await readRange(file, from, Math.min(size, from + PIECE)), end = buf.lastIndexOf(10) + 1;
      if (!end) { if (buf.length < PIECE) break; hit.upto += buf.length; continue; } // one line longer than a piece (a picture): not a message
      const seen = new Set();
      for (const key of MINE_KEYS) for (let i = buf.indexOf(key); i >= 0 && i < end;) {
        const a = buf.lastIndexOf(10, i) + 1, b = buf.indexOf(10, i);
        if (!seen.has(a)) { seen.add(a); let o = null; try { o = JSON.parse(buf.toString('utf8', a, b)); } catch { /* the end of a longer line */ }
          if (o && (o.type === 'user' || o.type === 'attachment')) for (const it of lineItems(o, from + a, null, who, name)) if (it.role === 'you') hit.list.push(it.at); }
        i = buf.indexOf(key, b);
      }
      hit.upto = from + end;
    }
    hit.list.sort((x, y) => x - y); // each mark is looked for in turn
  }).catch(() => { /* the log went away */ });
  await hit.run;
  return hit.list.filter((at) => at < size);
}
// What came before `before` in a log, back to `after`: the last `want` things said, read backwards a piece at a time.
// `start`: where what is returned begins (ask again with it as `before`); `more`: there is still something earlier.
async function olderItems(file, after, before, want, who, name) {
  let lo = before, items = [], read = 0, step = 1_500_000;
  while (lo > after && items.length < want && read < 24_000_000) {
    const from = Math.max(after, lo - step), r = rangeItems(await readRange(file, from, lo), from, null, who, name, from === after);
    if (from > after && r.first >= lo) { step *= 4; continue; } // one line longer than the piece: take a bigger piece
    items = r.out.concat(items); read += lo - from; lo = from === after ? after : r.first;
  }
  let cut = Math.max(0, items.length - want); while (cut > 0 && items[cut - 1].at === items[cut].at) cut--; // never half of a line
  const start = cut ? items[cut].at : lo;
  return { messages: items.slice(cut).map(sendable), start, more: start > after };
}
// What follows from `at` (one of the owner's messages) up to `before`: the first `want` things. `end`: where the next
// thing not returned starts; `joined`: it reaches `before`, nothing is left out in between.
async function laterItems(file, at, before, want, who, name) {
  let hi = at, items = [], step = 1_500_000;
  while (hi < before && items.length <= want) {
    const to = Math.min(before, hi + step), r = rangeItems(await readRange(file, hi, to), hi, null, who, name, true);
    if (r.end <= hi) { if (to >= before) break; step *= 4; continue; } // one line longer than the piece
    items = items.concat(r.out); hi = r.end;
  }
  let end = hi, n = Math.min(want, items.length); while (n > 0 && n < items.length && items[n].at === items[n - 1].at) n++;
  if (n < items.length) { end = items[n].at; items = items.slice(0, n); }
  return { messages: items.map(sendable), start: at, end, joined: end >= before };
}
// The page asks for a part of the chat it does not have: what came before what it shows (`before`, back to `after`),
// or what follows one of the owner's messages it knows only by its place (`at`). Places are the ones chatLog gave:
// bytes into a Claude Code log, item numbers in another CLI's session.
async function chatEarlier(name, known, q) {
  const n = (v) => (v == null || v === '' || !(Number(v) >= 0) ? null : Math.floor(Number(v)));
  const at = n(q.at), after = n(q.after) || 0, t = await termOf(name), live = t.state === 'live', who = await whoIsWho();
  const main = live ? await sessionLog(t) : '';
  if (main) {
    if (path.basename(main) !== known) return { gone: true };
    const size = (await fs.stat(main)).size, before = Math.min(n(q.before) ?? size, size);
    if (at != null) return at < before ? laterItems(main, at, before, 80, who, name) : { messages: [], start: at, end: at, joined: true };
    return olderItems(main, Math.min(after, before), before, 120, who, name);
  }
  const kind = live ? cliOf(t) : '', found = kind && kind !== 'claude' ? await findSession(kind, t, name) : '';
  const all = found && `${kind}:${path.basename(found)}` === known ? await conversation(kind, found).catch(() => null) : null;
  if (!all) return { gone: true };
  const before = Math.min(n(q.before) ?? all.length, all.length), lo = at != null ? Math.min(at, before) : Math.max(Math.min(after, before), before - 300), out = [];
  all.slice(lo, before).forEach((x, i) => {
    const m = x.role === 'user' ? userMessage(x.text, x.ts, who, name) : x.role === 'assistant' ? { role: 'them', text: clipLong(x.text), ts: x.ts } : { role: 'step', text: x.tool || 'tool', ts: x.ts };
    if (m) out.push({ ...m, at: lo + i });
  });
  if (at != null) { const part = out.slice(0, 80), end = out.length > 80 ? out[80].at : before; return { messages: part, start: at, end, joined: end >= before }; }
  const cut = Math.max(0, out.length - 120), start = cut ? out[cut].at : lo;
  return { messages: out.slice(cut), start, more: start > after };
}
async function chatLog(name, pos, known, worker) {
  const t = await termOf(name);
  const live = t.state === 'live', working = !!(t.status && t.status.state === 'working'), blocked = !!(t.status && ['blocked', 'error'].includes(t.status.state));
  const main = live ? await sessionLog(t) : '';
  // not Claude Code: the CLI's own session (convo.mjs) and the helpers it started, when convo.mjs knows the CLI
  const kind = live && !main ? cliOf(t) : '', found = kind && kind !== 'claude' ? await findSession(kind, t, name) : '';
  const helpers = main ? await workersOf(main) : await helpersOf(kind, found), side = worker ? helpers.find((x) => x.id === worker) : null, workers = publicWorkers(helpers);
  if (worker && !side) return { file: '', pos: 0, messages: [], live, working: false, blocked: false, workers, gone: true }; // that helper is no longer listed
  const file = main ? (side ? side.file : main) : '';
  // the screen: the whole chat when it is not Claude Code, and where the menu they are stopped on is read
  const screen = live && !side && (blocked || !file) ? (await hcOut(['read', name, '--lines', file ? '40' : '80'])).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[ \t]+$/gm, '').trim() : '';
  // a menu, or a stop with nothing to answer (a quota, a rate limit, an API error: stop.mjs), on any CLI
  const parsed = blocked && !side ? await menuOrStop(parseMenu(screen), screen, name, [process.env.TEAM_DIR, ...OFFICES.map((o) => path.join(HOME, o.dir)), path.join(HOME, '.omniloy-admin')], path.join(SHARED, 'limits.json')) : null;
  const menu = parsed ? menuInstance(t, parsed) : null;
  if (!file) { // not Claude Code: its own session file when convo.mjs knows the CLI, else the screen is all there is
    const other = found ? await cliLog(t, name, pos, known, kind, live, working, blocked, side ? null : menu, side, workers, found).catch(() => null) : null;
    if (other) return other;
    return { file: '', pos: 0, messages: [], live, working, blocked, screen, workers, menu, cli: kind };
  }
  const id = path.basename(file), first = id !== known || !pos;
  const size = (await fs.stat(file)).size, from = first ? Math.max(0, size - 700_000) : Math.min(pos, size);
  const buf = await readFrom(file, from).catch(() => Buffer.alloc(0)), end = buf.lastIndexOf(10) + 1; // whole lines only
  const whole = !(first && from), who = await whoIsWho(), read = rangeItems(buf.subarray(0, end), from, side, who, name, whole), out = read.out;
  let now; // the tool they are using at this moment, when this read saw one
  for (const it of out) { if (it.role === 'them') now = ''; else if (it.role === 'step') now = it.doing; }
  let top = read.first; // where what is shown starts in the log
  if (first && !side && out.length < 60 && top > 0) { // the end of the log is a few very long lines (a picture they opened): go further back for the last things said
    const more = await olderItems(file, 0, top, 60 - out.length, who, name).catch(() => null);
    if (more) { out.unshift(...more.messages); top = more.start; }
  }
  if (first && out.length && !side) { // the menus __OWNER__ answered from the office (team-ask menu-log) show where they happened: "✓ 1. Yes · git push…"
    const since = out[0].ts || 0, reqs = await readJson(path.join(SHARED, 'requests.json'), { items: [] });
    for (const x of reqs.items || []) {
      if (!x.menu || x.from !== name || x.status !== 'answered') continue;
      const ts = Date.parse(x.answeredAt) || 0; if (ts < since) continue;
      const i = out.findIndex((m) => (m.ts || 0) > ts), by = out[i < 0 ? out.length - 1 : i];
      out.splice(i < 0 ? out.length : i, 0, { role: 'menu', text: `✓ ${x.answer} · ${x.title}`, ts, at: by.at }); // its place in the log: that of what it sits next to
    }
  }
  let cut = first ? Math.max(0, out.length - 60) : 0; while (cut > 0 && out[cut - 1].at === out[cut].at) cut--; // never half of a line: the page asks for what came before by where a line starts
  // the first answer also says where what it shows starts in the log, and where the owner's own messages are in all of it
  const past = first && !side ? { start: cut ? out[cut].at : top, mine: await mineIndex(file, from + end, who, name).catch(() => []) } : {};
  const harness = side ? null : { cli: 'claude', ...((await harnessOf('claude', main)) || {}) }; // the model and level it runs on, for the header
  return { file: id, pos: from + end, reset: first, messages: out.slice(cut).map(sendable), ...past, live, working: side ? !side.done : working, blocked: side ? false : blocked, workers, ...(now !== undefined ? { now } : {}), menu, ...(harness ? { harness } : {}) };
}
// Tokens and cost of the session someone is on now (tokens.mjs): Claude Code's file from its pid, any other CLI's from
// convo.mjs. Kept 15 s: the Overview asks again every 30 s while it is open.
const tokensAt = new Map(); // herdrName -> { at, out }
export async function tokensOf(name) {
  const hit = tokensAt.get(name); if (hit && Date.now() - hit.at < 15_000) return hit.out;
  const t = await termOf(name), live = t.state === 'live';
  let out = { live, usage: null };
  if (live) {
    const main = await sessionLog(t), kind = main ? 'claude' : cliOf(t), file = main || (kind && kind !== 'claude' ? await findSession(kind, t, name) : '');
    out = { live, cli: kind, usage: file ? await sessionTokens(kind, file).catch(() => null) : null };
  }
  tokensAt.set(name, { at: Date.now(), out }); if (tokensAt.size > 200) tokensAt.delete(tokensAt.keys().next().value);
  return out;
}
const clipLong = (s) => (s.length > 12000 ? `${s.slice(0, 12000)}\n…` : s);

// Their name, colour and look in their team.json, changed under the same lock team-person and team-start take
// (<team>/.team.lock), the old file kept in <team>/history/ and the change noted in <team>/people-log.jsonl.
const PERSONA_SET = [
  'import fcntl, json, os, sys, datetime',
  'b = json.load(sys.stdin); d = b["dir"]; f = os.path.join(d, "team.json"); s = b["set"]',
  'with open(os.path.join(d, ".team.lock"), "w") as lk:',
  '    fcntl.flock(lk, fcntl.LOCK_EX)',
  '    raw = open(f).read(); t = json.loads(raw)',
  '    p = next((x for x in t.get("personas", []) if x.get("herdrName") == b["who"]), None)',
  '    if p is None: print(json.dumps({"error": "they are not on this team"})); sys.exit(0)',
  '    if "name" in s:',
  '        p["name"] = s["name"]',
  '        if p.get("tabName"): p["tabName"] = p["name"].split(" ")[0] + " · " + p.get("role", "")',
  '    if "color" in s:',
  '        if "colorDefault" not in p and s["color"] != p.get("color"): p["colorDefault"] = p.get("color", "")',
  '        p["color"] = s["color"]',
  '        if p.get("colorDefault") == p["color"]: p.pop("colorDefault", None)',
  '    if "look" in s:',
  '        if s["look"]: p["look"] = s["look"]',
  '        else:',
  '            p.pop("look", None)',
  '            if "colorDefault" in p and "color" not in s:',
  '                if p["colorDefault"]: p["color"] = p["colorDefault"]',
  '                else: p.pop("color", None)',
  '                p.pop("colorDefault", None)',
  '    now = datetime.datetime.now(); os.makedirs(os.path.join(d, "history"), exist_ok=True)',
  '    open(os.path.join(d, "history", now.strftime("%Y%m%d-%H%M%S") + "-team.json"), "w").write(raw)',
  '    tmp = f + ".tmp" + str(os.getpid()); open(tmp, "w").write(json.dumps(t, indent=2, ensure_ascii=False) + "\\n"); os.replace(tmp, f)',
  '    open(os.path.join(d, "people-log.jsonl"), "a").write(json.dumps({"at": now.isoformat(timespec="seconds"), "what": "look", "who": b["who"], "fields": sorted(s)}, ensure_ascii=False) + "\\n")',
  '    print(json.dumps({"ok": True, "person": {"name": p.get("name", ""), "color": p.get("color", ""), "look": p.get("look"), "colorDefault": p.get("colorDefault")}}))',
].join('\n');

// hc tags what a program in a Herdr terminal types with that terminal's id; the office speaks for the owner, never as one
export const OWNER_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['HC_TERMINAL_ID', 'HC_SCOPE', 'HC_TERMINAL_SOCKET'].includes(k)));
// Antigravity holds a message that arrives mid-turn until the turn ends (it can be many minutes); the owner's message
// is meant to be read now, so the office presses agy's own "send now" key (alt+m) after typing it. Teammates' hc sends
// are not touched: they wait for the turn, as before.
const agyNow = (name) => execFile(tool('hc'), ['get', '--json', name], { timeout: 10_000, env: OWNER_ENV }, (err, out) => {
  let t = null; try { t = JSON.parse(String(out).trim().split('\n').pop()); } catch { /* not running */ }
  if (err || !t || cliOf(t) !== 'agy' || !(t.status && t.status.state === 'working')) return;
  setTimeout(() => execFile(tool('hc'), ['keys', name, 'alt+m'], { timeout: 10_000, env: OWNER_ENV }, () => {}), 1500);
});
export function createHub({ port, stuck, agents, teamDir, report }) { // report: a room on another machine (remote.mjs) says what waits there, in place of this computer's terminals
  // Antigravity keeps every message that arrives mid-turn (a teammate's hc send, a watchdog note) until the turn ends,
  // which can be many minutes. Every 10 s this floor's own Antigravity terminals (cwd = the team folder, so two floors
  // never press for the same one) are read, and when a message is waiting agy's own "send now" key (alt+m) is pressed.
  {
    const HCB = tool('hc'), dir = path.resolve(teamDir || process.env.TEAM_DIR || '');
    const hcOut = (args) => new Promise((resolve) => execFile(HCB, args, { timeout: 10_000, maxBuffer: 4e6, env: OWNER_ENV }, (err, out) => resolve(err ? '' : String(out))));
    setInterval(async () => {
      let ls = null; try { ls = JSON.parse(await hcOut(['ls', '--json'])); } catch { return; }
      for (const t of (ls && ls.terminals) || []) {
        if (t.agent !== 'antigravity' || t.state !== 'live' || t.status !== 'working' || !t.cwd || path.resolve(t.cwd) !== dir) continue;
        const screen = (await hcOut(['read', t.address])).split('\n').slice(-15).join('\n');
        if (/alt\+m to send immediately/.test(screen)) await hcOut(['keys', t.address, 'alt+m']);
      }
    }, 10_000).unref();
  }
  const officeOf = (p) => OFFICES.find((o) => o.port === p) || OFFICES[0];

  // ---------------------------------------------------------------- attention
  const since = new Map(); // herdrName -> when they got stuck (so the same wait keeps one id)
  async function writeLocal() {
    if (report) return writeJson(path.join(PUSH, `local-${port}.json`), { ts: Date.now(), ...report() }); // items, people, working, machine, and unreachable with the reason
    let list = []; try { list = (stuck ? stuck() : []) || []; } catch { list = []; }
    let all = []; try { all = (agents ? agents() : []) || []; } catch { all = []; }
    for (const k of [...since.keys()]) if (!list.some((a) => a.herdrName === k)) since.delete(k);
    for (const a of list) if (!since.has(a.herdrName)) since.set(a.herdrName, Date.now());
    const items = list.flatMap((a) => {
      // Herdr's own "since" (status_ms) keeps the same id across restarts of this server: a restart is not a new wait
      const t = Number(a.statusSince) || since.get(a.herdrName);
      // a terminal menu: its readable title ("¿Ejecutar `git push …`?") goes to the phone; the rest lets the Dev floor list and answer it
      // push: what makes a phone notification new. The menu id also changes with Herdr's status time while the same
      // question stays on screen; the question, its context and options in this terminal and turn do not.
      if (a.menu) return [{ id: `menu:${a.herdrName}:${a.menu.id}`, push: `menu:${a.herdrName}:${hash([a.menu.terminalId, a.turn || '', a.menu.question, ...(a.menu.sig ? [a.menu.sig] : [...(a.menu.context || []), ...(a.menu.options || [])])].join('\n'))}`, port, kind: 'request', who: shortName(a.name || a.herdrName, a), name: a.name || a.herdrName, role: a.role || '', from: a.herdrName, color: a.color || '#f87171', title: clip(a.menu.title || a.menu.question, 140), created: new Date(a.statusSince || t).toISOString(),
        menu: { id: a.menu.id, terminalId: a.menu.terminalId, question: a.menu.question, title: a.menu.title || a.menu.question, context: a.menu.context || [], options: a.menu.options, said: a.menu.said || '', ...(a.menu.expires ? { expires: a.menu.expires } : {}), ...(a.menu.stop ? { stop: true, sig: a.menu.sig, actions: a.menu.actions } : {}) } }];
      if (Date.now() - t <= 15_000) return []; // a short stop is not a wait
      return [{ id: `b${port}-${a.herdrName}-${t}`, port, kind: 'stuck', who: shortName(a.name || a.herdrName, a), from: a.herdrName, color: a.color || '#f87171', title: clip(a.nowDoing || a.statusMsg || 'Needs your answer in the terminal', 140), created: new Date(t).toISOString() }];
    });
    await writeJson(path.join(PUSH, `local-${port}.json`), { ts: Date.now(), items, people: all.length, working: all.filter((a) => a.status === 'working').length }); // the head count is what the building view shows
  }
  async function attention() {
    const who = await whoIsWho(), items = [];
    const reqs = await readJson(path.join(SHARED, 'requests.json'), { items: [] });
    for (const x of reqs.items || []) {
      if (x.status !== 'open' || (x.to || '__OWNER_ID__') !== '__OWNER_ID__') continue;
      const p = who[x.from] || { port: OFFICES[0].port, name: x.from, color: '#888' }; // someone on no floor: the ground floor
      items.push({ id: `r${x.id}`, port: p.port, kind: x.kind === 'request' ? 'request' : 'note', who: p.name, from: x.from, color: p.color, title: clip(x.title || x.body, 140), created: x.created });
    }
    // drafts in the owner's name waiting for a check (team-draft, one list for the whole building): anyone on any
    // floor can write one, and it opens on the author's floor (every floor serves the drafts view)
    const drafts = await readJson(DRAFTS, { drafts: [] });
    for (const x of (Array.isArray(drafts) ? drafts : drafts.drafts) || []) {
      if (x.status !== 'open') continue;
      const p = who[x.from] || { port: OFFICES[0].port, name: x.from, color: '#2dd4bf' };
      items.push({ id: `d${x.id}`, port: p.port, kind: 'draft', who: p.name, from: x.from, color: p.color, title: clip(x.subject || x.title || x.client || x.to || 'A draft', 140), created: x.created });
    }
    for (const o of OFFICES) {
      const d = await readJson(path.join(PUSH, `local-${o.port}.json`), null);
      if (d && Date.now() - d.ts < 30_000) items.push(...(d.items || []));
    }
    items.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    return items.map((x) => ({ ...x, office: officeOf(x.port).name }));
  }

  // ---------------------------------------------------------------- web push (RFC 8291 + VAPID)
  let vapid = null;
  async function keys() {
    if (vapid) return vapid;
    const f = path.join(PUSH, 'vapid.json');
    let v = await readJson(f, null);
    if (!v || !v.jwk) {
      const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      v = { jwk: privateKey.export({ format: 'jwk' }), subject: 'mailto:office-push@example.org' };
      try { await fs.mkdir(PUSH, { recursive: true, mode: 0o700 }); await fs.writeFile(f, JSON.stringify(v), { mode: 0o600, flag: 'wx' }); } catch { v = (await readJson(f, null)) || v; } // another office wrote it first
    }
    vapid = { key: crypto.createPrivateKey({ key: v.jwk, format: 'jwk' }), pub: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(v.jwk.x, 'base64url'), Buffer.from(v.jwk.y, 'base64url')])), subject: v.subject || 'mailto:office-push@example.org' };
    return vapid;
  }
  function encrypt(sub, text) {
    const ua = Buffer.from(sub.keys.p256dh, 'base64url'), auth = Buffer.from(sub.keys.auth, 'base64url');
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const as = ecdh.getPublicKey(), shared = ecdh.computeSecret(ua), salt = crypto.randomBytes(16);
    const hkdf = (ikm, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, n));
    const ikm = hkdf(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
    const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
    const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
    const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = as.length;
    return Buffer.concat([head, as, body]);
  }
  async function sendOne(sub, payload) {
    const v = await keys(), aud = new URL(sub.endpoint).origin;
    const unsigned = `${b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: v.subject }))}`;
    const jwt = `${unsigned}.${b64u(crypto.sign('sha256', Buffer.from(unsigned), { key: v.key, dsaEncoding: 'ieee-p1363' }))}`;
    const r = await fetch(sub.endpoint, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `vapid t=${jwt}, k=${v.pub}`, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' },
      body: encrypt(sub, JSON.stringify(payload)),
    });
    return r.status;
  }
  const SUBS = path.join(PUSH, 'subs.json');
  async function sendAll(payload, only) {
    const subs = await readJson(SUBS, []), out = [], gone = new Set();
    for (const s of subs) {
      if (only && s.endpoint !== only) continue;
      let status = 0; try { status = await sendOne(s, payload); } catch { status = 0; }
      out.push(status);
      if (status === 404 || status === 410) gone.add(s.endpoint); // the phone dropped this subscription
    }
    if (gone.size) await withLock(SUBS, async () => writeJson(SUBS, (await readJson(SUBS, [])).filter((s) => !gone.has(s.endpoint))));
    return out;
  }
  // A send that reached no phone because of the network or the push service (no answer, 429, 5xx) is tried again.
  const transient = (out) => out.length > 0 && !out.some((x) => x >= 200 && x < 300) && out.some((x) => x === 0 || x === 429 || x >= 500);
  const LABEL = { request: 'needs your answer', note: 'left you a message', draft: 'has a draft for you to check', stuck: 'is waiting for you' };
  let known = null;
  const tries = new Map(); // push key -> failed attempts (3 at most)
  // A claim file says who sends an item: "pending <ms>" while the send is under way, "sent" (or empty, older claims)
  // once it is over. A pending claim older than 2 minutes was left by an office that stopped mid-send: it is sent again.
  const claimOf = (k) => path.join(PUSH, 'sent', k.replace(/[^\w.-]/g, '_'));
  const claimState = async (claim) => {
    const t = await fs.readFile(claim, 'utf8').catch(() => null); if (t == null) return 'none';
    const m = /^pending (\d+)/.exec(t); return !m ? 'sent' : Date.now() - Number(m[1]) > 120_000 ? 'stale' : 'pending';
  };
  async function watch() {
    try {
      await writeLocal();
      const items = await attention(), keyOf = (x) => x.push || x.id;
      if (!known) { // only what arrives from now on, plus what an office left half-sent: a pending claim (it may be
        // this office's own, from just before a restart) is watched until it is sent or goes stale, then sent from here
        known = new Set();
        for (const x of items) if (!['stale', 'pending'].includes(await claimState(claimOf(keyOf(x))))) known.add(keyOf(x));
        return;
      }
      for (const x of items) {
        const k = keyOf(x);
        if (known.has(k)) continue;
        known.add(k);
        if (x.kind === 'stuck' && x.port !== port) continue; // the office they sit in announces it
        const claim = claimOf(k), mark = `pending ${Date.now()} ${port}`;
        await fs.mkdir(path.join(PUSH, 'sent'), { recursive: true, mode: 0o700 }).catch(() => {});
        try { await fs.writeFile(claim, mark, { flag: 'wx' }); } catch (e) {
          if (e.code !== 'EEXIST') { known.delete(k); continue; } // could not write the claim (disk full?): try again next round
          const st = await claimState(claim);
          if (st === 'pending') { known.delete(k); continue; } // another office is sending it: look again next round
          if (st !== 'stale') continue; // already sent
          if (!(await fs.writeFile(claim, mark).then(() => true, () => false))) { known.delete(k); continue; } // that office stopped mid-send: this one sends it
        }
        const out = await sendAll({ title: `${x.who} ${LABEL[x.kind] || 'needs you'}`, body: `${x.office} · ${x.title}`, port: x.port, hash: x.kind === 'stuck' ? `p=${x.from}` : x.kind === 'draft' ? `draft=${x.id.slice(1)}` : 'foryou', tag: x.id });
        if (transient(out) && (tries.get(k) || 0) < 2) { // let go of the claim: this office or another tries again next round
          tries.set(k, (tries.get(k) || 0) + 1); known.delete(k); await fs.unlink(claim).catch(() => {});
        } else { tries.delete(k); await fs.writeFile(claim, 'sent').catch(() => {}); }
      }
      if (known.size > 4000) known = new Set(items.map(keyOf));
      if (tries.size > 200) tries.clear();
    } catch { /* try again next round */ }
  }
  setInterval(watch, 5000).unref(); watch();
  setInterval(async () => { // forget old claims
    try { const d = path.join(PUSH, 'sent'); for (const f of await fs.readdir(d)) { const st = await fs.stat(path.join(d, f)); if (Date.now() - st.mtimeMs > 7 * 864e5) await fs.unlink(path.join(d, f)); } } catch { /* nothing to clean */ }
  }, 6 * 3600e3).unref();

  // ---------------------------------------------------------------- routes (the caller has already checked the office token)
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  // over the limit: a 400 once the body has arrived (the caller's catch answers e.status); past 1 MB the connection is cut
  const readBody = (req, max = 16_000) => new Promise((resolve, reject) => { let s = '', n = 0, big = false; req.setEncoding('utf8'); req.on('data', (c) => { n += c.length; if (big) { if (n > 1e6) req.destroy(); return; } s += c; if (s.length > max) { big = true; s = ''; } }); req.on('end', () => { if (big) return reject(Object.assign(new Error('the body is too large'), { status: 400 })); try { resolve(JSON.parse(s || '{}')); } catch { reject(Object.assign(new Error('the body is not JSON'), { status: 400 })); } }); req.on('error', reject); });
  const visits = createVisits({ port, agents, OFFICES }); // people teleporting between floors (visits.mjs)

  // ---------------------------------------------------------------- the new-floor wizard (public/js/newfloor.js)
  // `office-new-floor` does the work; these routes carry the spec to it and back. The questions are the repo's
  // setup/new-floor-questions.json, the same ones Zeus and the installer ask.
  //   GET  questions   the questions, this computer's runtimes and Jira site, and the machines Herdr knows (a room may
  //                    run on one: the spec's "machine", which the builder takes care of; docs/machines.md)
  //   POST suggest     {purpose, vibe, kind, mode, shape, standing, llm}: the rule-based suggestion at once, or with llm a job (Claude Code)
  //   POST plan        {spec}: the builder's preview (text and JSON); when it would build, a confirm token for that
  //                    exact spec (its hash), good for 30 minutes and once
  //   POST create      {spec, confirm}: refused unless confirm came from plan for this very spec; then a job running
  //                    `office-new-floor SPEC --apply --start` (the owner's yes on the preview is the go for that)
  //   POST props       {purpose, vibe, kind, color, seed, llm}: props for the room (office-new-floor --props), at once,
  //                    or with llm a job (Claude Code designs them; the library when that does not work). The chosen
  //                    props go into the spec, so the preview's confirm token covers them too
  //   GET  job?id=     a job's state, its output so far, and when it is a suggestion or props, the answer
  // Same auth as every route here: the office token, checked by the caller (the owner's own pages). Jobs live
  // on disk (~/.omniloy-team/new-floor/jobs/<id>/: spec.json, out, rc) and run detached: the
  // build restarts every floor, this one too, and the page keeps asking for the job on whichever floor answers.
  const NEW_FLOOR = new Set(['questions', 'suggest', 'props', 'plan', 'create', 'job']);
  const NF = path.join(SHARED, 'new-floor', 'jobs'), nfSecret = crypto.randomBytes(32), nfUsed = new Set();
  const builder = () => tool('office-new-floor');
  const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` // the same spec always gives the same text, whatever the key order
    : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
  const specOf = (s) => (s && typeof s === 'object' && !Array.isArray(s) ? JSON.parse(canon(Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith('_'))))) : null); // "_about", "_source": notes, not the spec
  const hashOf = (s) => crypto.createHash('sha256').update(canon(s)).digest('hex');
  const sign = (h, exp) => crypto.createHmac('sha256', nfSecret).update(`${h}.${exp}`).digest('hex');
  const confirmOf = (h) => { const exp = Date.now() + 30 * 60e3; return `${exp}.${sign(h, exp)}`; };
  const confirmed = (h, c) => {
    const m = /^(\d{13})\.([0-9a-f]{64})$/.exec(String(c || '')); if (!m || Number(m[1]) < Date.now() || nfUsed.has(c)) return false;
    return crypto.timingSafeEqual(Buffer.from(sign(h, m[1]), 'hex'), Buffer.from(m[2], 'hex'));
  };
  const runBuilder = (args, input, timeout = 60_000) => new Promise((resolve) => {
    const c = execFile(builder(), args, { timeout, maxBuffer: 8e6 }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || '') || (err ? String(err.message) : '') }));
    c.stdin.on('error', () => {}); c.stdin.end(input == null ? '' : input);
  });
  const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };
  async function startJob(kind, args, spec) {
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`, dir = path.join(NF, id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    if (spec) await fs.writeFile(path.join(dir, 'spec.json'), JSON.stringify(spec, null, 2), { mode: 0o600 });
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ kind, started: Date.now(), port }));
    const fd = openSync(path.join(dir, 'out'), 'a');
    // sh writes the builder's exit code when it ends, so the answer outlives this server
    const ch = spawn('/bin/sh', ['-c', '"$@"; echo $? > "$0/rc.tmp"; mv "$0/rc.tmp" "$0/rc"', dir, builder(), ...args.map((x) => (x === '@spec' ? path.join(dir, 'spec.json') : x))],
      { detached: true, stdio: ['ignore', fd, fd], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !['PORT', 'TEAM_DIR', 'OFFICE_TOKEN'].includes(k))) });
    ch.on('error', () => {}); ch.unref(); closeSync(fd);
    for (const d of await fs.readdir(NF).catch(() => [])) { // jobs older than a day are forgotten
      const st = await fs.stat(path.join(NF, d)).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 864e5) await fs.rm(path.join(NF, d), { recursive: true, force: true }).catch(() => {});
    }
    return id;
  }
  async function newFloor(req, res, cmd) {
    const get = cmd === 'questions' || cmd === 'job';
    if (get ? req.method !== 'GET' : req.method !== 'POST') { json(res, 405, { error: get ? 'get' : 'post' }); return true; }
    if (cmd === 'questions') {
      const r = await runBuilder(['--questions'], null, 20_000), d = parsed(r.out);
      json(res, d ? 200 : 502, d || { error: `office-new-floor did not answer (${clip(r.err, 160) || 'is it installed? setup/install.py'})` });
      return true;
    }
    if (cmd === 'job') {
      const id = String(new URL(req.url, 'http://x').searchParams.get('id') || '');
      if (!/^[a-z0-9]{6,12}-[0-9a-f]{8}$/.test(id)) { json(res, 400, { error: 'which job?' }); return true; }
      const dir = path.join(NF, id), meta = await readJson(path.join(dir, 'meta.json'), null);
      if (!meta) { json(res, 404, { error: 'no such job (jobs are kept for a day)' }); return true; }
      const out = await fs.readFile(path.join(dir, 'out'), 'utf8').catch(() => ''), rc = await fs.readFile(path.join(dir, 'rc'), 'utf8').catch(() => null);
      const state = rc != null ? 'done' : Date.now() - meta.started > 2 * 3600e3 ? 'lost' : 'running';
      const result = state === 'done' && (meta.kind === 'suggest' || meta.kind === 'props') ? parsed(out) : null;
      json(res, 200, { id, kind: meta.kind, state, rc: rc == null ? null : Number(rc), out: out.length > 20000 ? `…${out.slice(-20000)}` : out, result });
      return true;
    }
    const b = await readBody(req, 100_000).catch(() => null);
    if (!b) { json(res, 400, { error: 'a JSON body is needed' }); return true; }
    if (cmd === 'suggest') {
      const purpose = String(b.purpose || '').replace(/\s+/g, ' ').trim(), vibe = String(b.vibe || '').replace(/\s+/g, ' ').trim().slice(0, 600);
      if (purpose.length < 3 || purpose.length > 600) { json(res, 400, { error: 'Say what the floor is for (3 to 600 characters).' }); return true; }
      const args = [b.llm ? '--suggest-llm' : '--suggest', purpose, ...(vibe ? ['--vibe', vibe] : []), ...(['engineering', 'business', 'research', 'custom'].includes(b.kind) ? ['--kind', b.kind] : []),
        ...(['jobs', 'classic'].includes(b.mode) ? ['--mode', b.mode] : []), ...(['person', 'computer'].includes(b.shape) ? ['--shape', b.shape] : []),
        ...(Number.isInteger(b.standing) && b.standing >= 1 && b.standing <= 99 ? ['--standing', String(b.standing)] : [])]; // a jobs floor has one lead, or as many agents that stay as asked for (the builder says no past its cap); a computer lead has a computer's name
      if (b.llm) { json(res, 200, { job: await startJob('suggest', args) }); return true; }
      const r = await runBuilder(args, null, 20_000), d = parsed(r.out);
      json(res, d ? 200 : 502, d ? { spec: d } : { error: `no suggestion: ${clip(r.err, 160)}` });
      return true;
    }
    if (cmd === 'props') {
      const purpose = String(b.purpose || '').replace(/\s+/g, ' ').trim(), vibe = String(b.vibe || '').replace(/\s+/g, ' ').trim().slice(0, 600);
      if (purpose.length < 3 || purpose.length > 600) { json(res, 400, { error: 'Say what the floor is for (3 to 600 characters).' }); return true; }
      const seed = Number.isInteger(b.seed) && b.seed >= 0 && b.seed < 1e9 ? b.seed : 0;
      const args = [b.llm ? '--props-llm' : '--props', purpose, ...(vibe ? ['--vibe', vibe] : []), '--seed', String(seed),
        ...(['engineering', 'business', 'research', 'custom'].includes(b.kind) ? ['--kind', b.kind] : []), ...(/^#[0-9a-fA-F]{6}$/.test(b.color || '') ? ['--color', b.color] : [])];
      if (b.llm) { json(res, 200, { job: await startJob('props', args) }); return true; }
      const r = await runBuilder(args, null, 20_000), d = parsed(r.out);
      json(res, d ? 200 : 502, d ? { props: d } : { error: `no props: ${clip(r.err, 160)}` });
      return true;
    }
    const spec = specOf(b.spec);
    if (!spec) { json(res, 400, { error: 'spec must be a JSON object' }); return true; }
    const h = hashOf(spec);
    if (cmd === 'plan') {
      const r = await runBuilder(['-', '--json'], JSON.stringify(spec)), d = parsed(r.out);
      if (!d) { json(res, 502, { error: `office-new-floor did not answer: ${clip(r.err || r.out, 200)}` }); return true; }
      json(res, 200, { ok: !!d.ok, preview: d.preview || '', plan: d, hash: h, confirm: d.ok ? confirmOf(h) : null });
      return true;
    }
    // create: only the spec the owner saw in the preview, confirmed with the token that preview gave
    if (!confirmed(h, b.confirm)) { json(res, 403, { error: 'Preview this exact floor first, then create it: the confirmation does not match this spec, was used already or expired.' }); return true; }
    nfUsed.add(String(b.confirm));
    json(res, 200, { job: await startJob('create', ['@spec', '--apply', '--start'], spec), hash: h });
    return true;
  }

  // ---------------------------------------------------------------- this floor's props (public/js/props.js draws them)
  // <team folder>/look/props.json, written by office-new-floor (--apply with props, or --set-props). The page cleans the
  // recipe again before it draws it; no file is no props, and the room looks as it always did.
  const TEAM = teamDir || process.env.TEAM_DIR || (() => { const o = OFFICES.find((x) => Number(x.port) === Number(port)); return o ? path.join(HOME, o.dir) : null; })();
  async function lookProps(req, res) {
    if (req.method !== 'GET') { json(res, 405, { error: 'get' }); return true; }
    const f = TEAM && path.join(TEAM, 'look', 'props.json'), st = f && await fs.stat(f).catch(() => null);
    json(res, 200, { props: st && st.size < 400_000 ? await readJson(f, null) : null });
    return true;
  }
  // The wall clock zoomed in (public/js/clockcost.js): everyone on this floor with how long they have been at it and what
  // they cost (their session now, today, this week, this month) and the room's totals (roomcost.mjs). The month's
  // count runs in the background (at most once a minute); this answers at once with the last one.
  const roomScan = TEAM ? roomCostRunner({ teamDir: TEAM, otherFloors: OFFICES.map((o) => path.join(HOME, o.dir)).filter((d) => d !== TEAM) }) : null;
  const sessionNow = (name) => Promise.race([tokensOf(name).catch(() => null), new Promise((r) => setTimeout(() => r(undefined), 1500))]); // not ready: the next ask has it
  async function roomCost() {
    const scan = roomScan ? roomScan() : { data: null, computing: false, error: 'no team folder' };
    let all = []; try { all = (agents ? agents() : []) || []; } catch { all = []; }
    const rows = new Map((scan.data ? scan.data.people : []).map((r) => [r.herdrName, r]));
    const people = await Promise.all(all.filter((a) => a.herdrName).map(async (a) => {
      const r = rows.get(a.herdrName) || null; rows.delete(a.herdrName);
      const t = a.status !== 'offline' ? await sessionNow(a.herdrName) : null, u = t && t.usage;
      return { herdrName: a.herdrName, slug: a.slug, name: a.name, role: a.role || '', color: a.color || '', temp: !!a.temp, of: a.of || '', status: a.status || '', online: a.status !== 'offline',
        shiftSince: a.status !== 'offline' && a.startedMs ? a.startedMs : null, cli: (t && t.cli) || a.cli || '',
        session: t === undefined ? { pending: true } : u ? { since: u.since, cost: u.total.cost, calls: u.total.calls, unpriced: u.total.unpriced, today: u.today ? u.today.cost : null, cli: u.cli, costFrom: u.costFrom } : null,
        today: r && r.today, week: r && r.week, month: r && r.month, activeTodayMs: r ? r.activeTodayMs : null, clis: r ? r.clis : [], hermesTotals: !!(r && r.hermesTotals) };
    }));
    for (const r of rows.values()) people.push({ ...r, gone: true, online: false }); // released temps, and sessions in the floor's folder that name nobody ('')
    return { computing: scan.computing, error: scan.error, asOf: scan.data ? scan.data.asOf : null, windows: scan.data ? scan.data.windows : null, room: scan.data ? scan.data.room : null,
      clis: scan.data ? scan.data.clis : [], files: scan.data ? scan.data.files : 0, pricesAsOf: scan.data ? scan.data.pricesAsOf : null, apiEquiv: [...API_EQUIV], costFrom: COST_FROM, people };
  }
  async function route(req, res, p) {
    if (p === '/api/look/props') return lookProps(req, res);
    if (p === '/api/mirror') { // this room's team.json and temps.json as they are: what the building's computer copies when the room runs on another machine (remote.mjs)
      json(res, 200, { team: TEAM ? await readJson(path.join(TEAM, 'team.json'), null) : null, temps: TEAM ? await readJson(path.join(TEAM, 'temps.json'), []) : [] });
      return true;
    }
    if (p === '/api/room/cost') { json(res, 200, await roomCost()); return true; }
    if (p.startsWith('/api/drafts')) return draftsRoute(req, res, p); // every floor opens and edits drafts (drafts-api.mjs)
    if (p === '/api/visits') return visits.route(req, res, p);
    if (p === '/api/attention') {
      const items = await attention();
      const offices = [], off = await readJson(path.join(SHARED, 'floors-off.json'), {});
      for (const o of OFFICES) { // how many people each floor has and how many are working, as each office last reported it
        const d = await readJson(path.join(PUSH, `local-${o.port}.json`), null), fresh = d && Date.now() - d.ts < 30_000 && d.people != null;
        let people = fresh ? d.people : null;
        if (people == null) { const t = await readJson(path.join(HOME, o.dir, 'team.json'), null), tm = await readJson(path.join(HOME, o.dir, 'temps.json'), []); people = t ? (t.personas || []).length + (Array.isArray(tm) ? tm.length : 0) : 0; }
        offices.push({ name: o.name, port: o.port, count: items.filter((x) => x.port === o.port).length, people, working: fresh ? d.working : null, off: !!off[o.port], since: off[o.port] ? off[o.port].at : null,
          ...(o.machine ? { machine: String(o.machine), unreachable: d && Date.now() - d.ts < 30_000 ? d.unreachable || '' : '' } : {}) }); // a room on another machine: which, and why it cannot be reached when it cannot
      }
      json(res, 200, { here: port, items, offices });
      return true;
    }
    if (p === '/api/floors/power') { // turn a whole floor off (its people and its server stop, conversations kept) or on again: `office-floor` does the work
      const b = await readBody(req).catch(() => ({}));
      const fl = OFFICES.find((o) => String(o.port) === String(b.port));
      if (req.method !== 'POST' || !fl || typeof b.on !== 'boolean') { json(res, 400, { error: 'port and on are needed' }); return true; }
      if (!b.on && !OFFICES.some((o) => o.port !== fl.port && readFileSafe(path.join(PUSH, `local-${o.port}.json`)))) { json(res, 409, { error: 'This is the last floor running: turn another one on first.' }); return true; }
      const logs = path.join(SHARED, 'logs'); mkdirSync(logs, { recursive: true });
      const fd = openSync(path.join(logs, 'office-floor.log'), 'a');
      // detached: turning off the floor that serves this page stops this server, and the command must outlive it
      const ch = spawn(tool('office-floor'), [b.on ? 'on' : 'off', String(fl.port)], { detached: true, stdio: ['ignore', fd, fd], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !['PORT', 'TEAM_DIR', 'OFFICE_TOKEN'].includes(k))) }); // not this floor's settings
      ch.unref();
      json(res, 200, { ok: true, port: fl.port, on: b.on });
      return true;
    }
    if (p.startsWith('/api/floors/') && NEW_FLOOR.has(p.slice('/api/floors/'.length))) return newFloor(req, res, p.slice('/api/floors/'.length));
    if (p === '/api/people' || p.startsWith('/api/people/')) { // who is on every team and what they are told: `team-person` does the work
      const cmd = p === '/api/people' ? 'json' : p.slice('/api/people/'.length);
      if (!['json', 'save', 'add', 'start', 'protocol', 'ask-remove'].includes(cmd) || (cmd !== 'json' && req.method !== 'POST')) { json(res, 404, { error: 'not found' }); return true; }
      const body = cmd === 'json' ? '' : JSON.stringify(await readBody(req, 400_000));
      const out = await new Promise((resolve) => {
        const c = execFile(tool('team-person'), [cmd], { timeout: 120_000, maxBuffer: 8e6 }, (err, stdout) => resolve(stdout || JSON.stringify({ error: err ? String(err.message).slice(0, 200) : 'no answer' })));
        c.stdin.end(body);
      });
      let d; try { d = JSON.parse(out); } catch { d = { error: 'bad answer from team-person' }; }
      json(res, d.error ? 400 : 200, d);
      return true;
    }
    if (p === '/api/upload' || p === '/api/upload/file') { // pictures attached to a message: kept on this computer so the agent can open them by path
      const root = path.join(SHARED, 'uploads'), TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
      if (p === '/api/upload/file') {
        const rel = String(new URL(req.url, 'http://x').searchParams.get('p') || ''), m = /^\d{4}-\d\d-\d\d\/[a-z0-9-]+\.(jpg|png|webp|gif)$/.exec(rel);
        const buf = m ? await fs.readFile(path.join(root, rel)).catch(() => null) : null;
        if (!buf) { json(res, 404, { error: 'not found' }); return true; }
        res.writeHead(200, { 'content-type': TYPES[m[1]], 'cache-control': 'private, max-age=86400' }); res.end(buf);
        return true;
      }
      if (req.method !== 'POST') { json(res, 405, { error: 'post' }); return true; }
      const ext = Object.keys(TYPES).find((k) => TYPES[k] === String(req.headers['content-type'] || '').split(';')[0].trim());
      if (!ext) { json(res, 415, { error: 'Only JPEG, PNG, WebP or GIF images.' }); return true; }
      const buf = await new Promise((resolve) => { const parts = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > 12e6) { resolve(null); req.destroy(); } else parts.push(c); }); req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', () => resolve(null)); });
      if (!buf || !buf.length) { json(res, 413, { error: 'The image is too large (12 MB at most).' }); return true; }
      const now = new Date(), day = now.toLocaleDateString('sv'), name = `${now.toLocaleTimeString('sv').replace(/:/g, '')}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
      await fs.mkdir(path.join(root, day), { recursive: true });
      await fs.writeFile(path.join(root, day, name), buf);
      for (const d of await fs.readdir(root).catch(() => [])) { // two weeks is long enough for a picture sent in a message
        if (/^\d{4}-\d\d-\d\d$/.test(d) && now - new Date(d) > 15 * 864e5) await fs.rm(path.join(root, d), { recursive: true, force: true }).catch(() => {});
      }
      json(res, 200, { path: path.join(root, day, name), rel: `${day}/${name}` });
      return true;
    }
    if (p === '/api/artifacts' || p === '/api/artifacts/delete') { // pages people published with `team-artifact` (served by ~/.omniloy-office/artifacts on port 4340)
      const root = path.join(HOME, '.omniloy-team', 'artifacts'), ok = (x) => /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(String(x || ''));
      if (p === '/api/artifacts') {
        const items = [];
        for (const owner of await fs.readdir(root).catch(() => [])) {
          if (!ok(owner)) continue;
          for (const slug of await fs.readdir(path.join(root, owner)).catch(() => [])) {
            const m = ok(slug) ? await readJson(path.join(root, owner, slug, 'meta.json'), null) : null;
            if (m) items.push({ owner, slug, title: m.title || slug, kind: m.kind || 'html', updated: m.updated || m.created || '' });
          }
        }
        items.sort((x, y) => (x.updated < y.updated ? 1 : -1));
        json(res, 200, { port: 4340, items, host: ((await readJson(path.join(HOME, '.omniloy-team', 'remote.json'), null)) || {}).host || '' }); // host: the computer's Tailscale name, for links that work on the owner's other devices
      } else if (req.method !== 'POST') json(res, 405, { error: 'post' });
      else {
        const b = await readBody(req).catch(() => ({}));
        if (!ok(b.owner) || !ok(b.slug)) { json(res, 400, { error: 'which one?' }); return true; }
        const done = await new Promise((resolve) => execFile(tool('team-artifact'), ['rm', `${b.owner}/${b.slug}`], { timeout: 20_000 }, (err) => resolve(!err)));
        json(res, done ? 200 : 404, done ? { ok: true } : { error: 'not found' });
      }
      return true;
    }
    if (p === '/api/workers') { // the helpers each person on this floor has running: the room draws them as tiny copies of the person
      const byName = {};
      await Promise.all(((agents ? agents() : []) || []).filter((a) => a.herdrName && a.status !== 'offline').map(async (a) => { const list = publicWorkers(await helpersFor(a.herdrName)); if (list.length) byName[a.herdrName] = list; }));
      json(res, 200, { byName }); return true;
    }
    if (p === '/api/chat' || p.startsWith('/api/chat/')) { // a chat with one person: someone on this floor (?name=), or the superadmin above the building (no name), the same from every floor
      const q = new URL(req.url, 'http://x').searchParams;
      let body = {};
      if (req.method === 'POST') {
        const most = p === '/api/chat/send' ? MESSAGE_BODY : 20_000, parts = []; let n = 0;
        for await (const c of req) { n += c.length; if (n <= most) parts.push(c); else if (n > 8e6) break; } // read to its end, so the page gets the answer and not a cut connection
        if (n > most) { json(res, 400, { error: p === '/api/chat/send' ? 'the message is too long: 100,000 characters is the most. Send it in parts' : 'the body is too large' }); return true; }
        try { body = JSON.parse(Buffer.concat(parts).toString('utf8')) || {}; } catch { /* not json */ }
      }
      const name = String(q.get('name') || body.name || '');
      let me = null, admin = false;
      if (name) me = (agents ? agents() : []).find((x) => x.herdrName === name) || null;
      if (!me) { // the superadmin (no name, or his own name: a request or menu of his opened from For you), else someone of another floor
        const team = await readJson(path.join(HOME, '.omniloy-admin', 'team.json'), { personas: [] }), lead = (team.personas || []).find((x) => x.herdrName === team.lead) || (team.personas || [])[0];
        if (lead && (!name || lead.herdrName === name)) { me = lead; admin = true; }
        else if (name) { const o = (await whoIsWho())[name]; if (o) me = { herdrName: name, name: o.name, color: o.color, role: '' }; }
      }
      if (!me) { json(res, 404, { error: name ? 'nobody with that name in this building' : 'there is no superadmin' }); return true; }
      const nm0 = String(me.name || me.herdrName); // a temp keeps its number: "Nora 3 (temp)" (or another floor's "Nora 3") -> "Nora 3"
      const person = { herdrName: me.herdrName, name: me.worker ? nm0 : /^\S+ \d+(?: \(temp\)|$)/.test(nm0) ? nm0.replace(/ \(temp\).*$/, '') : nm0.split(' ')[0], role: me.role || '', color: me.color || '#fbbf24', admin };
      const hcTry = (args) => new Promise((resolve) => execFile(tool('hc'), args, { timeout: 60_000, env: OWNER_ENV }, (err, _o, stderr) => resolve({ ok: !err, err: String(stderr || (err && err.message) || '').trim() })));
      const hcDo = async (args) => (await hcTry(args)).ok;
      if (p === '/api/chat') {
        json(res, 200, { ...(await chatLog(me.herdrName, Number(q.get('pos')) || 0, q.get('file') || '', String(q.get('worker') || '').replace(/[^A-Za-z0-9]/g, ''))), person });
      } else if (p === '/api/chat/earlier') { // a part of the chat the page does not have yet: what came before, or what follows one of the owner's own messages
        json(res, 200, await chatEarlier(me.herdrName, q.get('file') || '', { at: q.get('at'), before: q.get('before'), after: q.get('after') }).catch(() => ({ gone: true })));
      } else if (p === '/api/chat/harness') { // their runtime, model and reasoning level: what team-start has for them (GET), or a change (POST: saved, and they start again on it)
        const ts = (args, ms) => new Promise((resolve) => execFile(tool('team-start'), [me.herdrName, ...args], { timeout: ms, maxBuffer: 2e6, env: admin || !TEAM ? process.env : { ...process.env, TEAM_DIR: TEAM } }, (err, out, e) => resolve({ ok: !err, out: String(out || '').trim(), err: String(e || (err && err.message) || '').trim() })));
        if (req.method !== 'POST') { const r = await ts(['--info'], 20_000); let info = null; try { info = JSON.parse(r.out); } catch { /* not json */ } json(res, info ? 200 : 502, info || { error: clip(r.err, 300) || 'team-start did not answer' }); return true; }
        const ok = (v) => typeof v === 'string' && /^[A-Za-z0-9._:/@+-]{0,100}$/.test(v);
        if (!ok(body.runtime) || !body.runtime || (body.model !== undefined && !ok(body.model)) || (body.effort !== undefined && !ok(body.effort))) { json(res, 400, { error: 'runtime, model or level not valid' }); return true; }
        const t = await termOf(me.herdrName), args = ['--runtime', body.runtime];
        if (body.model !== undefined) args.push('--model', body.model);
        if (body.effort !== undefined) args.push('--effort', body.effort);
        if (body.restart === false) args.push('--save-only'); else if (t.state === 'live') args.push('--restart');
        const r = await ts(args, 180_000);
        json(res, r.ok ? 200 : 502, r.ok ? { ok: true, said: clip(r.out, 400) } : { error: clip(r.err || r.out, 400) || 'team-start failed' });
      } else if (p === '/api/chat/look') { // their name and how they look in the room: `name`, `color` (shirt, chair, desk) and `look` (skin, hair, style, glasses) of their entry in team.json
        const dir = admin ? path.join(HOME, '.omniloy-admin') : TEAM, tf = dir && path.join(dir, 'team.json');
        const pr = tf && ((await readJson(tf, {})).personas || []).find((x) => x && x.herdrName === me.herdrName);
        const tp = !admin && dir && !pr ? [].concat(await readJson(path.join(dir, 'temps.json'), [])).find((x) => x && x.herdrName === me.herdrName) : null;
        if (tp && tp.worker) { // a worker of a jobs floor (docs/jobs.md): it copies nobody, its name is its job's label and it is drawn as the floor's shape says
          if (req.method !== 'POST') json(res, 200, { worker: true, name: tp.name || '', kind: tp.kind === 'check' ? 'check' : 'work' });
          else json(res, 400, { error: `${person.name} is a worker for one job: its name is the job's label, and it has no look of its own.` });
          return true;
        }
        if (tp) { // a temp: it looks like the person it copies (`of`) and keeps its hired name, so nothing is saved here
          const op = ((await readJson(tf, {})).personas || []).find((x) => x && x.herdrName === tp.of), ofName = op ? shortName(op.name || op.herdrName) : '';
          if (req.method !== 'POST') json(res, 200, { temp: true, name: tp.name || '', of: op ? tp.of : '', ofName });
          else json(res, 400, { error: `${person.name} is a temp: they look like ${ofName || 'the person they copy'}; change it there.` });
          return true;
        }
        if (!pr) { json(res, 404, { error: `${person.name} has no entry of their own in this floor's team.json` }); return true; }
        if (req.method !== 'POST') { json(res, 200, { name: pr.name || '', color: pr.color || '', look: pr.look || null, colorDefault: pr.colorDefault || null }); return true; }
        const s = body.set && typeof body.set === 'object' && !Array.isArray(body.set) ? body.set : {}, set = {}, HEXC = /^#[0-9a-f]{6}$/i;
        let bad = !Object.keys(s).length || Object.keys(s).some((k) => !['name', 'color', 'look'].includes(k)) ? 'Send set with name, color or look, and nothing else.' : '';
        if ('name' in s) { const n = typeof s.name === 'string' ? s.name.replace(/\s+/g, ' ').trim() : ''; if (!n || n.length > 60 || /[<>"`\\\u0000-\u001f\u007f]/.test(n)) bad = 'A name is 1 to 60 characters, without < > or quotes.'; else set.name = n; }
        if ('color' in s) { if (typeof s.color === 'string' && HEXC.test(s.color)) set.color = s.color.toLowerCase(); else bad = 'A colour is #rrggbb.'; }
        if ('look' in s) {
          const l = s.look;
          if (l === null) set.look = null;
          else if (l && typeof l === 'object' && !Array.isArray(l) && Object.keys(l).every((k) => ['skin', 'hair', 'style', 'glasses'].includes(k)) && HEXC.test(l.skin || '') && HEXC.test(l.hair || '') && ['short', 'long', 'bun', 'fringe'].includes(l.style) && typeof l.glasses === 'boolean') set.look = { skin: l.skin.toLowerCase(), hair: l.hair.toLowerCase(), style: l.style, glasses: l.glasses };
          else bad = 'A look is { skin, hair: #rrggbb, style: short, long, bun or fringe, glasses: true or false }.';
        }
        if (bad) { json(res, 400, { error: `Not saved. ${bad}` }); return true; }
        const out = await new Promise((resolve) => { const c = execFile('python3', ['-c', PERSONA_SET], { timeout: 20_000 }, (err, o, e) => resolve(String(o || '').trim() || JSON.stringify({ error: clip(e || (err && err.message), 200) || 'no answer' }))); c.stdin.end(JSON.stringify({ dir, who: me.herdrName, set })); });
        let d; try { d = JSON.parse(out); } catch { d = { error: 'could not save it' }; }
        json(res, d.ok ? 200 : 502, d);
      } else if (p === '/api/chat/skills' || p === '/api/chat/skills/open') { // the skills their harness loads (team-skills): GET the list (or ?summary=<skill>), POST {skill, active} to switch one, POST .../open {skill} to show its folder on this computer
        const sk = (args, ms = 30_000) => new Promise((resolve) => execFile(tool('team-skills'), [me.herdrName, ...args], { timeout: ms, maxBuffer: 8e6 }, (err, out, e) => resolve({ ok: !err, out: String(out || ''), err: String(e || (err && err.message) || '').trim() })));
        const SKILL = /^[A-Za-z0-9._:-]{1,100}$/;
        const listOf = async () => { const r = await sk(['--json']); let d = null; try { d = JSON.parse(r.out); } catch { /* not json */ } return d && Array.isArray(d.skills) ? d : { error: clip(r.err || r.out, 300) || 'team-skills did not answer' }; };
        if (req.method !== 'POST') {
          const one = q.get('summary');
          if (one === null) { const d = await listOf(); json(res, d.skills ? 200 : 502, d); return true; }
          if (!SKILL.test(one)) { json(res, 400, { error: 'which skill?' }); return true; }
          const r = await sk(['--summary', one]);
          json(res, r.ok ? 200 : 502, r.ok ? { skill: one, text: r.out.slice(0, 200_000) } : { error: clip(r.err || r.out, 300) || 'no summary' }); return true;
        }
        const skill = typeof body.skill === 'string' ? body.skill : '';
        if (!SKILL.test(skill)) { json(res, 400, { error: 'which skill?' }); return true; }
        if (p === '/api/chat/skills/open') { // only a path from their own list, never one sent by the page
          const d = await listOf(), it = (d.skills || []).find((x) => x && x.name === skill);
          if (!it || typeof it.path !== 'string' || !path.isAbsolute(it.path)) { json(res, 400, { error: 'that skill is not in their list' }); return true; }
          const st = await fs.stat(it.path).catch(() => null);
          if (!st) { json(res, 404, { error: 'that folder is not there any more' }); return true; }
          const dir = st.isDirectory() ? it.path : path.dirname(it.path);
          const ok = await new Promise((resolve) => execFile('open', [dir], { timeout: 15_000 }, (err) => resolve(!err)));
          json(res, ok ? 200 : 502, ok ? { ok: true, path: dir } : { error: 'could not open it' }); return true;
        }
        if (typeof body.active !== 'boolean') { json(res, 400, { error: 'active is true or false' }); return true; }
        const r = await sk([body.active ? '--on' : '--off', skill], 60_000);
        json(res, r.ok ? 200 : 502, r.ok ? { ok: true, said: clip(r.out.trim(), 400) } : { error: clip(r.err || r.out, 400) || 'team-skills failed' });
      } else if (p === '/api/chat/tokens') { // the Overview's tokens and cost: the session they are on now, whatever CLI it runs on (tokens.mjs)
        json(res, 200, { person, ...(await tokensOf(me.herdrName)) });
      } else if (p === '/api/chat/status') {
        const t = await termOf(me.herdrName);
        json(res, 200, { person, live: t.state === 'live', working: !!(t.status && t.status.state === 'working') });
      } else if (req.method !== 'POST') json(res, 405, { error: 'post' });
      else if (p === '/api/chat/send') {
        const typed = String(body.text || '').trim();
        // Tagged so the person knows it is __OWNER__ in the chat tab (agents' `hc send` carries no sender), on both paths below
        const text = /^[/$][A-Za-z]/.test(typed) ? typed : `${CHAT_TAG}${typed}`; // a /skill or $skill must stay first, or the CLI reads it as plain text
        const wrong = wrongLength(typed); if (wrong) json(res, 400, { error: wrong });
        else {
          const r = await hcTry(['send', '--json', me.herdrName, '--', text]);
          if (r.ok) { agyNow(me.herdrName); json(res, 200, { ok: true }); }
          else { // "not running" only when that is true: waiting on a menu is the usual reason
            const t = await termOf(me.herdrName);
            const stopped = !!(t.status && ['blocked', 'error'].includes(t.status.state));
            if (t.state === 'live' && t.status && t.status.state === 'blocked') { // on a menu: kept in the outbox and typed in once it is answered, like a request answer
              const q = await new Promise((resolve) => execFile(tool('team-deliver'), [me.herdrName, text, '--source', 'chat'], { timeout: 30_000 }, (err, out) => resolve(err ? '' : String(out).trim())));
              if (/^(queued|delivered)/.test(q)) { json(res, 200, { ok: true, queued: q.startsWith('queued'), note: q.startsWith('queued') ? `${person.name} is answering a question in the terminal: the message is kept and typed in as soon as it is answered` : '' }); return true; }
            }
            const why = t.state !== 'live' ? `${person.name} is not running in Herdr`
              : stopped ? `${person.name} is waiting on a question in the terminal: answer it first (the card above, For you or Live screen), then send again`
              : `${person.name} did not take the message: ${clip(r.err, 160) || 'Herdr refused it'}`;
            json(res, 502, { error: why, blocked: stopped });
          }
        }
      } else if (p === '/api/chat/stop') { const ok = await hcDo(['interrupt', me.herdrName, '--json']); json(res, ok ? 200 : 502, ok ? { ok: true } : { error: 'could not stop' }); }
      else json(res, 404, { error: 'not found' });
      return true;
    }
    if (p === '/api/voice' || p.startsWith('/api/voice/')) { // speaking to the lead: the transcription runs on this machine (voice/office-stt.py)
      const cfgFile = path.join(SHARED, 'voice', 'stt.json'), cfg = await readJson(cfgFile, null);
      const o = officeOf(port), team = await readJson(path.join(HOME, o.dir, 'team.json'), { personas: [] });
      const lp = team.personas.find((x) => x.herdrName === team.lead) || team.personas[0] || null; // the lead, else the first person on the floor
      const lead = lp ? { herdrName: lp.herdrName, name: String(lp.name).split(' ')[0] } : null;
      if (p === '/api/voice') {
        let ready = false, info = {};
        if (cfg && cfg.url) { try { const r = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(2500) }); info = await r.json(); ready = !!info.ok; } catch { /* not running */ } }
        json(res, 200, { configured: !!(cfg && cfg.url), ready, engine: info.engine || (cfg && cfg.engine) || '', model: info.model || (cfg && cfg.model) || '', keywords: (cfg && cfg.keywords) || [], lead });
        return true;
      }
      if (p === '/api/voice/reply') { // what the lead has answered to what was just spoken
        const q = new URL(req.url, 'http://x').searchParams, name = q.get('name') || '';
        if (!lead || name !== lead.herdrName) { json(res, 404, { error: 'unknown teammate' }); return true; }
        json(res, 200, await voiceReply(name, Date.now() - (Number(q.get('age')) || 0) - 5000, String(q.get('q') || '').slice(0, 80)));
        return true;
      }
      if (req.method !== 'POST') { json(res, 405, { error: 'post' }); return true; }
      if (p === '/api/voice/transcribe') {
        if (!cfg || !cfg.url) { json(res, 409, { error: 'no transcription service on this computer' }); return true; }
        const chunks = []; let n = 0;
        for await (const c of req) { n += c.length; if (n > 12_000_000) { json(res, 413, { error: 'that recording is too long' }); return true; } chunks.push(c); }
        try {
          const q = new URLSearchParams({ context: (cfg.keywords || []).join(', '), language: cfg.language || '' });
          const r = await fetch(`${cfg.url}/transcribe?${q}`, { method: 'POST', body: Buffer.concat(chunks), headers: { 'content-type': 'audio/wav' }, signal: AbortSignal.timeout(180_000) });
          json(res, r.ok ? 200 : 502, await r.json());
        } catch { json(res, 502, { error: 'the transcription service did not answer' }); }
        return true;
      }
      const b = await readBody(req, 60_000);
      if (p === '/api/voice/keywords') {
        if (!cfg) { json(res, 409, { error: 'no transcription service on this computer' }); return true; }
        const words = [...new Set((Array.isArray(b.keywords) ? b.keywords : []).map((w) => String(w).replace(/\s+/g, ' ').trim()).filter((w) => w && w.length <= 60))].slice(0, 200);
        await writeJson(cfgFile, { ...cfg, keywords: words });
        json(res, 200, { ok: true, keywords: words });
        return true;
      }
      if (p === '/api/voice/setup') { // nobody has set it up here: the lead of this floor gets the instructions
        if (!lead) { json(res, 409, { error: 'nobody on this floor to ask' }); return true; }
        const doc = path.join(APP, 'voice', 'SETUP.md');
        const msg = `__OWNER__ wants to talk to the office by voice from his phone, and this computer has no working transcription service${cfg ? ' (it is configured but not answering)' : ' yet'}. Please set it up following ${doc}: it says which engine fits this machine (macOS, Linux or Windows; strong or weak), how to install it, keep it running and test it. The server script is in the same folder. Ask __OWNER__ with team-ask only for what only he can do (accepting a model's conditions, logging in for a token). Tell him when the Speak button works.`;
        const ok = await new Promise((resolve) => execFile(tool('hc'), ['send', '--json', lead.herdrName, '--', msg], { timeout: 60_000 }, (err) => resolve(!err)));
        json(res, ok ? 200 : 502, ok ? { ok: true, lead } : { error: `the message did not reach ${lead.name}` });
        return true;
      }
      json(res, 404, { error: 'not found' });
      return true;
    }
    if (!p.startsWith('/api/push/')) return false;
    if (p === '/api/push/key') { json(res, 200, { key: (await keys()).pub }); return true; }
    if (req.method !== 'POST') { json(res, 405, { error: 'post' }); return true; }
    const b = await readBody(req);
    if (p === '/api/push/subscribe') {
      const s = b.sub || {};
      if (!/^https:\/\//.test(String(s.endpoint || '')) || !s.keys || !s.keys.p256dh || !s.keys.auth) { json(res, 400, { error: 'bad subscription' }); return true; }
      await withLock(SUBS, async () => { // every floor rewrites this file: one at a time, or a phone added on one floor is lost
        const subs = (await readJson(SUBS, [])).filter((x) => x.endpoint !== s.endpoint);
        subs.push({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, port, added: new Date().toISOString() });
        await writeJson(SUBS, subs.slice(-20));
      });
      const sent = await sendAll({ title: 'Notifications are on', body: 'You will hear from every office here.', port, hash: '', tag: 'hello' }, s.endpoint);
      json(res, 200, { ok: true, status: sent[0] || 0 });
      return true;
    }
    if (p === '/api/push/unsubscribe') { await withLock(SUBS, async () => writeJson(SUBS, (await readJson(SUBS, [])).filter((x) => x.endpoint !== b.endpoint))); json(res, 200, { ok: true }); return true; }
    if (p === '/api/push/test') { json(res, 200, { status: await sendAll({ title: 'Test from the office', body: 'This is how a notification looks.', port, hash: '', tag: 'test' }, b.endpoint || null) }); return true; }
    json(res, 404, { error: 'not found' });
    return true;
  }
  return { attention, route, encrypt };
}
