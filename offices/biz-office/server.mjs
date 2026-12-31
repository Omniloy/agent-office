// Business Office: the business team's copy of the 3D office (clients instead of Jira and
// traceability). A local, read-mostly bridge between Herdr (`hc`) and the 3D office page.
// It binds to 127.0.0.1 only and every /api call needs the per-run token that is
// embedded in the page, so no other site or machine can read screens or send text.
import http from 'node:http';
import { createTerm } from './term.mjs';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createHub, OFFICES, OWNER_ENV, withFloors, fromOwner, wrongLength, MESSAGE_BODY } from './hub.mjs';
import { remoteRoom } from './remote.mjs';
import { jobsRoute } from './jobs-api.mjs'; // the board of a floor in jobs mode: the same file as the team office's
import { menuInstance, parseMenu, terminalId, closingNow } from './menu.mjs';
import { menuOrStop, stopAction } from './stop.mjs';
import { catalogueCache, readFocus, validateFocus, saveFocus } from './skills.mjs'; // the floor's highlighted skills panel
import { readLimits, usageRunner } from './usage.mjs'; // the Usage panel
// Where a stopped person's runtimes are read (stop.mjs): this floor first, then the others.
const stopDirs = () => [...new Set([process.env.TEAM_DIR || path.join(os.homedir(), '.omniloy-biz'), ...OFFICES.map((o) => path.join(os.homedir(), o.dir))])];
const LIMITS_FILE = path.join(os.homedir(), '.omniloy-team', 'limits.json');

const HOME = os.homedir();
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TEAM_DIR = process.env.TEAM_DIR || path.join(HOME, '.omniloy-biz');
const PORT = Number(process.env.PORT || 4318);
// Requests and the Claude/Codex accounts are shared with the dev team's folder.
const SHARED_DIR = process.env.SHARED_DIR || path.join(HOME, '.omniloy-team');
const REQUESTS_FILE = process.env.REQUESTS_FILE || path.join(SHARED_DIR, 'requests.json');
const HOST = '127.0.0.1';
const TOKEN = process.env.OFFICE_TOKEN || crypto.randomBytes(18).toString('hex'); // OFFICE_TOKEN: a restart that keeps the pages already open working
const LOCAL_BIN = path.join(HOME, '.local', 'bin');
process.env.PATH = `${LOCAL_BIN}:${process.env.PATH || ''}`;
// A room that runs on another machine (docs/machines.md, remote.mjs): this process then holds the tunnel to the room's
// own server and passes it everything that is the room's. null for a room on this computer: nothing below changes.
const AWAY = remoteRoom({ port: PORT, app: 'biz-office' });
const bin = (n) => (existsSync(path.join(LOCAL_BIN, n)) ? path.join(LOCAL_BIN, n) : n);
const usageNow = usageRunner(bin('team-usage'), process.env); // bin/team-usage, in the background, at most every 10 min
const HC = bin('hc');
const expand = (p) => (p && p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);

function run(cmd, args, { timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024, cwd: HOME }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || '', stderr: (stderr || (err && err.message) || '').trim() });
    });
  });
}
// What the owner does on the board takes effect at once: one pass of the starter over this floor (`team-starter once`),
// not the wait for its next one. The starter runs one pass at a time on the machine, so this is safe beside
// `team-starter run`; a write that lands while a pass runs gets one more pass after it.
let poking = false, pokeAgain = false;
function pokeStarter() {
  if (poking) { pokeAgain = true; return; }
  poking = true;
  run(bin('team-starter'), ['once', '--floor', TEAM_DIR], { timeout: 180000 }).then((r) => {
    if (!r.ok) console.error(`team-starter once: ${r.stderr.slice(0, 300)}`);
    poking = false;
    if (pokeAgain) { pokeAgain = false; pokeStarter(); } else scheduleRefresh();
  });
}
const readJson = async (f) => JSON.parse(await fs.readFile(f, 'utf8'));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- team + personas
let teamCache = { mtime: 0, team: null };
const EMPTY_TEAM = { name: 'Business Team', lead: '', personas: [], projects: [], missing: true };
async function loadTeam() {
  const f = path.join(TEAM_DIR, 'team.json');
  let st;
  try { st = await fs.stat(f); } catch { return EMPTY_TEAM; } // the team is not set up yet
  // temps hired with `team-temp` sit in temps.json and join the office as extra people
  const tf = path.join(TEAM_DIR, 'temps.json');
  let tm = 0; try { tm = (await fs.stat(tf)).mtimeMs; } catch {}
  const stamp = `${st.mtimeMs}:${tm}`;
  if (stamp !== teamCache.mtime) {
    try {
      const team = await readJson(f);
      team.personas = team.personas || []; team.projects = team.projects || [];
      let temps = []; if (tm) { try { temps = await readJson(tf); } catch {} }
      team.personas = [...team.personas, ...(Array.isArray(temps) ? temps.filter((x) => x && x.herdrName && x.state !== 'released') : [])];
      if (!team.accounts) { try { team.accounts = (await readJson(path.join(SHARED_DIR, 'team.json'))).accounts || []; } catch { team.accounts = []; } }
      teamCache = { mtime: stamp, team };
    } catch { return teamCache.team || EMPTY_TEAM; } // half-written file: keep the last good one
  }
  return teamCache.team;
}
const descCache = new Map();
async function personaDescription(slug) {
  if (descCache.has(slug)) return descCache.get(slug);
  let d = '';
  try {
    const md = await fs.readFile(path.join(HOME, '.claude', 'agents', `${slug}.md`), 'utf8');
    const m = md.match(/^description:\s*(.+)$/m);
    if (m) d = m[1].trim();
  } catch {}
  descCache.set(slug, d);
  return d;
}

// ---------------------------------------------------------------- transcripts
async function tail(file, maxBytes = 3_000_000) {
  const st = await fs.stat(file);
  const start = Math.max(0, st.size - maxBytes);
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(st.size - start);
    await fh.read(buf, 0, buf.length, start);
    let s = buf.toString('utf8');
    if (start > 0) s = s.slice(s.indexOf('\n') + 1);
    return s.split('\n');
  } finally {
    await fh.close();
  }
}

const base = (p) => (p ? path.basename(String(p)) : '');
function describeTool(name, input = {}) {
  const n = name || '';
  if (n === 'Read') return `Reading ${base(input.file_path)}`;
  if (n === 'Edit' || n === 'NotebookEdit') return `Editing ${base(input.file_path || input.notebook_path)}`;
  if (n === 'Write') return `Writing ${base(input.file_path)}`;
  if (n === 'Bash') return oneLine(input.description) || `Running ${clip(oneLine(input.command), 80)}`;
  if (n === 'Grep' || n === 'Glob') return `Searching for ${clip(oneLine(input.pattern), 50)}`;
  if (n === 'WebSearch') return `Searching the web: ${clip(oneLine(input.query), 60)}`;
  if (n === 'WebFetch') return `Reading ${clip(oneLine(input.url), 60)}`;
  if (n === 'Agent' || n === 'Task') return `Delegating: ${clip(oneLine(input.description), 60)}`;
  if (n === 'ToolSearch') return 'Looking for the right tool';
  if (n === 'Skill') return `Using the ${input.skill} skill`;
  if (/atlassian/i.test(n)) {
    const op = n.split('__').pop();
    const key = input.issueIdOrKey || input.issueKey || '';
    if (/searchJira/i.test(op)) return 'Searching Jira';
    if (/addComment/i.test(op)) return `Commenting on ${key}`;
    if (/getJiraIssue$/i.test(op)) return `Reading ${key}`;
    if (/createJiraIssue/i.test(op)) return `Creating a Jira card: ${clip(oneLine(input.summary), 50)}`;
    if (/transition/i.test(op)) return `Moving ${key}`;
    if (/editJiraIssue/i.test(op)) return `Updating ${key}`;
    return `Jira: ${op}`;
  }
  if (/claude-in-chrome|Claude_Browser/i.test(n)) return `Browser: ${n.split('__').pop().replace(/_/g, ' ')}`;
  if (n.startsWith('mcp__')) return n.split('__').slice(1).join(' · ').replace(/_/g, ' ');
  return n;
}

// Finds `hc send <name> "<text>"` nudges inside a shell command.
function findNudges(cmd, names) {
  const out = [];
  const re = /\bhc\s+send\s+(?:--[\w-]+(?:\s+\d+)?\s+)*["']?([a-zA-Z][\w-]*)["']?\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g;
  let m;
  while ((m = re.exec(cmd))) {
    const to = m[1].toLowerCase();
    if (!names.has(to)) continue;
    out.push({ to, text: (m[2] ?? m[3] ?? m[4] ?? '').replace(/\\(["\\$`])/g, '$1') });
  }
  return out;
}
function findJiraComment(cmd) {
  const m = /\bteam-jira\s+comment\s+([A-Z][A-Z0-9]+-\d+)/.exec(cmd);
  return m ? m[1] : null;
}
const NOISE = /^\s*(<system-reminder|<command-|<local-command|<environment_context|<task-notification|Caveat:|\[Request interrupted)/;
const cleanInbox = (t) => String(t).replace(/<\/?hc[^>]*>/g, '').trim();

function parseClaude(lines, names) {
  const items = [];
  for (const line of lines) {
    if (line.length > 400_000 || !(line.includes('"type":"assistant"') || line.includes('"type":"user"'))) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.isSidechain || d.isMeta) continue;
    const ts = Date.parse(d.timestamp) || 0;
    const content = d.message && d.message.content;
    if (d.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (b.type === 'text' && b.text.trim()) items.push({ ts, kind: 'say', text: b.text.trim() });
        else if (b.type === 'tool_use') {
          const it = { ts, kind: 'tool', tool: b.name, text: describeTool(b.name, b.input) };
          const cmd = b.name === 'Bash' ? String((b.input && b.input.command) || '') : '';
          if (cmd) { it.nudges = findNudges(cmd, names); it.jiraKey = findJiraComment(cmd); }
          if (/addCommentToJiraIssue/.test(b.name)) it.jiraKey = b.input && (b.input.issueIdOrKey || b.input.issueKey);
          items.push(it);
        }
      }
    } else if (d.type === 'user') {
      const texts = typeof content === 'string' ? [content]
        : Array.isArray(content) ? content.filter((b) => b.type === 'text').map((b) => b.text) : [];
      for (const t of texts) if (t && !NOISE.test(t) && cleanInbox(t)) items.push({ ts, kind: 'inbox', text: cleanInbox(t) });
    }
  }
  return items;
}

function parseCodex(lines, names) {
  const items = [];
  for (const line of lines) {
    if (line.length > 400_000 || !line.includes('"response_item"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const p = d.payload || {};
    const ts = Date.parse(d.timestamp) || 0;
    if (p.type === 'message' && Array.isArray(p.content)) {
      for (const b of p.content) {
        const t = (b.text || '').trim();
        if (!t) continue;
        if (p.role === 'assistant' && b.type === 'output_text') items.push({ ts, kind: 'say', text: t });
        else if (p.role === 'user' && b.type === 'input_text' && !NOISE.test(t) && !t.startsWith('<')) items.push({ ts, kind: 'inbox', text: cleanInbox(t) });
      }
    } else if (p.type === 'custom_tool_call' || p.type === 'function_call' || p.type === 'local_shell_call') {
      const src = String(p.input || p.arguments || '');
      const cmds = [...src.matchAll(/cmd"?:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => {
        try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
      });
      if (!cmds.length) { items.push({ ts, kind: 'tool', tool: p.name || 'tool', text: p.name || 'Using a tool' }); continue; }
      for (const cmd of cmds) {
        items.push({ ts, kind: 'tool', tool: 'shell', text: `Running ${clip(oneLine(cmd), 80)}`, nudges: findNudges(cmd, names), jiraKey: findJiraComment(cmd) });
      }
    }
  }
  return items;
}

const transcriptCache = new Map(); // file -> {key, items}
async function parsedTranscript(file, kind, names) {
  const st = await fs.stat(file);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = transcriptCache.get(file);
  if (hit && hit.key === key) return hit.items;
  const lines = await tail(file);
  const items = kind === 'codex' ? parseCodex(lines, names) : parseClaude(lines, names);
  transcriptCache.set(file, { key, items });
  return items;
}

async function claudeTranscript(account, term) {
  const dir = expand(account.configDir || '~/.claude');
  const pid = (term.foreground && term.foreground.pid) || term.pid;
  let sess = null;
  try { sess = await readJson(path.join(dir, 'sessions', `${pid}.json`)); } catch {}
  if (!sess) return null;
  const file = path.join(dir, 'projects', String(sess.cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${sess.sessionId}.jsonl`);
  return existsSync(file) ? file : null;
}

const codexMeta = new Map(); // file -> cwd
async function codexTranscript(account, term) {
  const rootDir = path.join(expand(account.home || '~/.codex'), 'sessions');
  let best = null;
  for (let back = 0; back < 3; back++) {
    const d = new Date(Date.now() - back * 86400000);
    const dir = path.join(rootDir, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    let names = [];
    try { names = await fs.readdir(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n);
      const st = await fs.stat(f);
      if (st.mtimeMs < (term.created_ms || 0) - 60_000) continue;
      if (!codexMeta.has(f)) {
        let cwd = '';
        try {
          const fh = await fs.open(f, 'r');
          const buf = Buffer.alloc(4096);
          const { bytesRead } = await fh.read(buf, 0, 4096, 0);
          await fh.close();
          const m = /"cwd"\s*:\s*"([^"]*)"/.exec(buf.toString('utf8', 0, bytesRead));
          if (m) cwd = m[1];
        } catch {}
        codexMeta.set(f, cwd);
      }
      if (codexMeta.get(f) === term.cwd && (!best || st.mtimeMs > best.m)) best = { f, m: st.mtimeMs };
    }
  }
  return best && best.f;
}

// ---------------------------------------------------------------- memory, jira, trace
function parseMemory(raw) {
  const section = (title) => {
    const m = new RegExp(`^##\\s*${title}\\s*$([\\s\\S]*?)(?=^##\\s)`, 'mi').exec(raw + '\n## ');
    if (m) return m[1].split('\n').map((l) => l.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);
    const inline = new RegExp(`${title}:\\*{0,2}\\s*(.+?)(?=\\s+Waiting on:|$)`, 'mi').exec(raw);
    return inline ? [inline[1].replace(/\*\*/g, '').trim()] : [];
  };
  return { plate: section('On my plate'), waiting: section('Waiting on') };
}
async function loadMemory(slug) {
  const f = path.join(TEAM_DIR, 'memory', `${slug}.md`);
  try {
    const [raw, st] = await Promise.all([fs.readFile(f, 'utf8'), fs.stat(f)]);
    return { raw, updatedMs: st.mtimeMs, ...parseMemory(raw) };
  } catch { return null; }
}

// Clients: ~/.omniloy-biz/clients.json, kept by the clients agent.
const STATES = ['lead', 'pilot', 'onboarding', 'active', 'at-risk', 'paused', 'churned'];
let clientsCache = { key: '', data: { updated: '', clients: [], missing: true } };
async function loadClients() {
  const f = path.join(TEAM_DIR, 'clients.json');
  let st;
  try { st = await fs.stat(f); } catch { return { updated: '', clients: [], missing: true }; }
  const key = `${st.size}:${st.mtimeMs}`;
  if (key === clientsCache.key) return clientsCache.data;
  try {
    const d = await readJson(f);
    const list = (Array.isArray(d.clients) ? d.clients : []).map((c, i) => {
      const lc = c.lastContact || {};
      const at = Date.parse(lc.date) || 0;
      return {
        id: String(c.id || c.name || i), name: String(c.name || c.id || 'Unnamed'), state: STATES.includes(c.state) ? c.state : 'lead',
        products: Array.isArray(c.products) ? c.products.map(String) : [],
        integrations: (Array.isArray(c.integrations) ? c.integrations : []).map((x) => ({ name: String(x.name || ''), status: String(x.status || 'planned'), note: String(x.note || '') })),
        owner: String(c.owner || ''), nextStep: String(c.nextStep || ''), waitingOn: String(c.waitingOn || ''),
        health: ['green', 'amber', 'red'].includes(c.health) ? c.health : 'amber',
        people: (Array.isArray(c.people) ? c.people : []).map((p) => ({ name: String(p.name || ''), role: String(p.role || ''), org: String(p.org || ''), note: String(p.note || ''),
          channels: (Array.isArray(p.channels) ? p.channels : []).map((x) => String(x).toLowerCase()) })).filter((p) => p.name),
        lastContact: at ? { ms: at, channel: String(lc.channel || ''), who: String(lc.who || ''), direction: lc.direction === 'in' ? 'in' : 'out', summary: String(lc.summary || '') } : null,
      };
    });
    clientsCache = { key, data: { updated: String(d.updated || ''), fileMs: st.mtimeMs, clients: list } };
  } catch (e) { clientsCache = { key, data: { ...clientsCache.data, error: `clients.json could not be read: ${e.message}` } }; }
  return clientsCache.data;
}

// ---------------------------------------------------------------- state
let hcFails = 0;
let state = { ts: 0, agents: [], feed: [], clients: { clients: [] }, hcOk: true };
let stateJson = '';
const clients = new Set();
// A page that stops reading (a phone asleep, a stalled Tailscale link) keeps its connection open, and everything sent to it
// waits in memory: hours of state updates grew the heap to 4 GB and the floor crashed. Past 4 MB queued it is cut off; the
// page reconnects by itself (EventSource) when it wakes up and gets the current state.
function send(res, msg) {
  if (res.writableLength > 4_000_000 || res.destroyed) { clients.delete(res); res.destroy(); return; }
  res.write(msg);
}
const lastStatus = new Map();
const statusEvents = [];
const youEvents = [];

function mapStatus(t) {
  if (!t || t.state !== 'live') return 'offline';
  const s = t.status && t.status.state;
  if (s === 'working') return 'working';
  if (s === 'blocked' || s === 'error') return 'blocked';
  return 'idle';
}
function screenLines(text) {
  const lines = String(text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.filter((l, i, a) => l || a[i - 1]).slice(-18).map((l) => l.slice(0, 110));
}

const WORKER_COLOR = { work: '#64748b', check: '#0d9488' }; // workers wear one plain colour each kind: the lead and the standing agents keep their own
async function buildAgent(p, team, names) {
  const hn = p.herdrName;
  const g = await run(HC, ['get', hn, '--json']);
  let term = null;
  if (g.ok) { try { term = JSON.parse(g.stdout); } catch {} }
  const status = mapStatus(term);
  const account = (team.accounts || []).find((a) => a.id === p.runtime) || {};
  // A worker of a jobs floor (docs/jobs.md): a temps.json entry with `worker`, started for one job. It copies nobody
  // (no `of`): its name is the job's label and its role says what it is. The lead and the other standing agents of
  // the floor (team.json `personas`) keep their names, colours and looks.
  const worker = !!(p.temp && p.worker), kind = p.kind === 'check' ? 'check' : 'work';
  const agent = {
    slug: p.slug, name: worker ? String(p.name || `Job ${p.job}`) : p.name, role: worker ? (kind === 'check' ? 'check' : 'worker') : p.role, herdrName: hn, label: p.label,
    color: (p.temp && ((team.personas || []).find((x) => x.slug === p.agentSlug) || {}).color) || p.color || (worker ? WORKER_COLOR[kind] : undefined), // a temp wears the colour of the person it copies, as it wears their look; a worker copies nobody
    look: p.look || (p.temp && !worker && ((team.personas || []).find((x) => x.slug === p.agentSlug) || {}).look) || null, // set in the chat's Setup tab; a temp looks like the person it copies
    lead: !worker && !!team.lead && hn === team.lead,
    runtime: p.runtime, runtimeName: account.name || p.runtime, runtimeKind: account.kind || '',
    description: worker ? `${kind === 'check' ? 'Checks the work of a job' : 'A worker'}, started for job ${p.job}${p.task ? `: ${p.task}` : ''}. It ends when the job does.`
      : p.temp ? `Temp copy of ${p.of}, hired by ${p.hiredBy}${p.ticket ? ` for ${p.ticket}` : ''}: ${p.task}${p.state === 'done' ? ' (says it is finished, waiting to be released)' : ''}` : await personaDescription(p.slug),
    temp: !!p.temp, of: worker ? '' : p.of || '',
    ...(worker ? { worker: true, job: p.job, kind } : {}),
    status, online: status !== 'offline',
    statusSince: term ? term.status_ms : 0,
    statusMsg: (term && term.status && term.status.msg) || '',
    address: term ? term.address : '', where: (term && term.labels && term.labels.where) || '',
    turn: term ? term.turn : 0, startedMs: term ? term.created_ms : 0,
    screen: [], activity: [], nowDoing: '', lastSaid: '', nudges: [], menu: null,
    memory: await loadMemory(p.slug),
    lastActivityMs: 0, lastActivity: '',
  };
  if (agent.memory) agent.lastActivityMs = agent.memory.updatedMs; // offline: the last time they wrote their notes
  if (!agent.online) return agent;

  const [scr, file] = await Promise.all([
    run(HC, ['read', hn, '--lines', '40']),
    (account.kind === 'codex' ? codexTranscript(account, term) : claudeTranscript(account, term)).catch(() => null),
  ]);
  if (scr.ok) {
    agent.screen = screenLines(scr.stdout);
    const parsed = status === 'blocked' ? await menuOrStop(parseMenu(scr.stdout), scr.stdout, hn, stopDirs(), LIMITS_FILE) : null; // a menu, or a stop with nothing to answer
    agent.menu = parsed ? menuInstance(term, parsed) : null;
  }
  let items = [];
  if (file) { try { items = await parsedTranscript(file, account.kind, names); } catch {} }
  // An id must not depend on where the item sits in the part of the file that was read: that part slides as the
  // file grows, and the page would take a message it has already shown for a new one and play it again.
  { const nth = new Map(); for (const it of items) { const n = nth.get(it.ts) || 0; nth.set(it.ts, n + 1); it.id = `${p.slug}:${it.ts}:${n}`; } }
  agent.activity = items.slice(-60).map(({ id, ts, kind, tool, text }) => ({ id, ts, kind, tool, text: clip(text, kind === 'tool' ? 160 : 1200) }));
  const lastSay = [...items].reverse().find((i) => i.kind === 'say');
  const lastAct = [...items].reverse().find((i) => i.kind !== 'inbox');
  agent.lastSaid = lastSay ? clip(lastSay.text, 600) : '';
  if (lastAct && lastAct.ts) { agent.lastActivityMs = Math.max(agent.lastActivityMs, lastAct.ts); agent.lastActivity = clip(oneLine(lastAct.text), 120); }
  else if (term && term.created_ms) agent.lastActivityMs = Math.max(agent.lastActivityMs, term.created_ms);
  agent.nowDoing = status === 'working'
    ? (agent.statusMsg || (lastAct ? clip(oneLine(lastAct.text), 120) : 'Thinking'))
    : status === 'blocked' ? (agent.statusMsg || 'Needs your answer in the terminal') : '';
  for (const it of items) {
    for (const n of it.nudges || []) agent.nudges.push({ id: `msg:${it.id}:${n.to}`, ts: it.ts, type: 'msg', from: hn, to: n.to, text: clip(n.text, 500) });
  }
  return agent;
}

let refreshing = false, dirty = false;
async function refresh() {
  if (refreshing) { dirty = true; return; }
  refreshing = true;
  try {
    const team = await loadTeam();
    const names = new Set(team.personas.map((p) => p.herdrName));
    const probe = await run(HC, ['ls', '--json']);
    hcFails = probe.ok ? 0 : hcFails + 1; // one slow answer (Herdr busy for a moment) is not "not answering": two in a row (5 s) is
    const agents = await Promise.all(team.personas.map((p) => buildAgent(p, team, names)));
    if (team.mode === 'jobs') agents.sort((a, b) => (b.lead ? 1 : 0) - (a.lead ? 1 : 0)); // a jobs floor: the lead has the first desk, the other standing agents keep their order, the workers come after
    const now = Date.now();
    for (const a of agents) {
      const prev = lastStatus.get(a.slug);
      if (prev && prev !== a.status) statusEvents.push({ id: `st:${a.slug}:${now}`, ts: now, type: 'status', from: a.herdrName, status: a.status, prev });
      lastStatus.set(a.slug, a.status);
    }
    if (statusEvents.length > 120) statusEvents.splice(0, statusEvents.length - 120);
    const feed = [...statusEvents, ...youEvents, ...agents.flatMap((a) => a.nudges)].sort((x, y) => x.ts - y.ts).slice(-150);
    agents.forEach((a) => delete a.nudges);
    const next = {
      agents, feed, clients: await loadClients(), hcOk: hcFails < 2,
      team: { name: team.name || 'Business Team', mode: team.mode === 'jobs' ? 'jobs' : '', lead: team.lead || '', setUp: !team.missing },
      jira: { site: team.jira && team.jira.site }, projects: [],
    };
    const json = JSON.stringify(next);
    if (json !== stateJson) {
      stateJson = json;
      state = { ts: now, ...next };
      const msg = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
      for (const res of clients) send(res, msg);
    }
  } catch (e) {
    console.error('refresh failed:', e.message);
  } finally {
    refreshing = false;
    if (dirty) { dirty = false; scheduleRefresh(); }
  }
}
let timer = null;
function scheduleRefresh() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; refresh(); }, 150);
}

// Herdr pushes a line whenever a terminal changes; use it to refresh right away.
let eventsProc = null;
function followEvents() {
  eventsProc = spawn(HC, ['events', '--json'], { stdio: ['ignore', 'pipe', 'ignore'] });
  eventsProc.stdout.on('data', scheduleRefresh);
  eventsProc.on('error', () => {});
  eventsProc.on('exit', () => { eventsProc = null; setTimeout(followEvents, 3000).unref(); });
}
process.on('exit', () => eventsProc && eventsProc.kill());
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

// ---------------------------------------------------------------- http
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

async function serveFile(res, rootDir, rel, cache) {
  const file = path.normalize(path.join(rootDir, rel));
  if (!file.startsWith(rootDir + path.sep)) return json(res, 403, { error: 'forbidden' });
  try {
    const st = await fs.stat(file);
    if (!st.isFile()) throw new Error('not a file');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': cache });
    createReadStream(file).pipe(res);
  } catch { json(res, 404, { error: 'not found' }); }
}
// A body over `max` is an answer once it has arrived, not a closed connection; far past it the connection is cut.
function readBody(req, max = 64_000) {
  return new Promise((resolve, reject) => {
    let s = '', n = 0, big = false;
    req.setEncoding('utf8'); // a letter such as ñ may arrive split between two chunks
    req.on('data', (c) => { n += c.length; if (big) { if (n > 8 * Math.max(max, 125_000)) req.destroy(); return; } s += c; if (s.length > max) { big = true; s = ''; } });
    req.on('end', () => { if (big) return reject(Object.assign(new Error(max > 64_000 ? 'the message is too long' : 'the body is too large'), { status: 400 })); try { resolve(JSON.parse(s || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
// Every skill the agents can load (name and description only), read again at most every 5 minutes or on 'refresh' (also the floor's own and the enabled plugins').
const skillCatalogue = catalogueCache({ skillsDir: path.join(HOME, '.claude', 'skills'), floorSkillsDir: path.join(TEAM_DIR, '.claude', 'skills'), codexDirs: [path.join(HOME, '.codex', 'skills'), path.join(HOME, '.agents', 'skills')],
  pluginsFile: path.join(HOME, '.claude', 'plugins', 'installed_plugins.json'), settingsFile: path.join(HOME, '.claude', 'settings.json') });

// Pending requests for __OWNER__ (written by `team-ask`); the office shows them and can answer.
const TEAM_ASK = bin('team-ask');
const TEAM_DRAFT = bin('team-draft');
// Drafts sent or deleted in Gmail itself drop off the list on their own.
setInterval(() => { run(TEAM_DRAFT, ['sync'], { timeout: 60000 }).catch(() => {}); }, 60000).unref();
const shortName = (n, p) => { if (p && p.worker) return String(n); const m = /^(\S+) (\d+) \(temp\)/.exec(String(n)); return m ? `${m[1]} ${m[2]}` : String(n).split(' ')[0]; }; // a temp keeps its number: "Nora 3"; a worker of a jobs floor is called by its job's label, whole
async function loadRequests() {
  let items = [];
  try { items = JSON.parse(await fs.readFile(REQUESTS_FILE, 'utf8')).items || []; } catch { /* none yet */ }
  const team = await loadTeam();
  const mine = new Set(team.personas.map((p) => p.herdrName));
  const lead = team.personas.find((p) => p.herdrName === team.lead);
  const open = items.filter((x) => x.status === 'open' && mine.has(x.from)); // only this team's people
  const menus = state.agents.filter((a) => a.status === 'blocked' && a.menu).map((a) => ({
    id: `menu:${a.herdrName}`, kind: 'request', from: a.herdrName, name: shortName(a.name || a.herdrName, a), role: a.role || '', color: a.color || '#888',
    title: a.menu.question, body: [a.statusMsg && a.statusMsg !== a.menu.question ? a.statusMsg : '', a.menu.expires].filter(Boolean).join('\n'), /* what it asks for, e.g. "approve Bash: git push" */ options: a.menu.options, menuId: a.menu.id, terminalId: a.menu.terminalId, notifyId: `menu:${a.herdrName}:${a.menu.id}`, created: new Date(a.statusSince || Date.now()).toISOString(), menu: true,
  }));
  return {
    site: team.jira && team.jira.site,
    lead: lead ? lead.name.split(' ')[0] : '',
    withLead: lead ? open.filter((x) => x.to === lead.herdrName).length : 0,
    items: open.filter((x) => (x.to || '__OWNER_ID__') === '__OWNER_ID__').map((x) => {
      const p = team.personas.find((q) => q.herdrName === x.from) || {};
      return { id: x.id, kind: x.kind, from: x.from, name: shortName(p.name || x.from, p), role: p.role || '', color: p.color || '#888', via: x.via || '',
        title: x.title, body: x.body, ticket: x.ticket, options: x.options || [], created: x.created };
    }).concat(menus),
  };
}
let requestsSig = '';
setInterval(async () => { // a new or answered request changes the picture in the Herdr tab too
  try { const sig = JSON.stringify(await loadRequests()); if (sig !== requestsSig) { requestsSig = sig; } } catch { /* ignore */ }
}, 3000).unref();
const personaByName = async (name) => (await loadTeam()).personas.find((p) => p.herdrName === name);

const freeMenu = (label) => /type something|tell Claude|chat about this/i.test(label);
async function liveMenu(name) {
  if (!(await personaByName(name))) return { ok: false, menu: null };
  const g = await run(HC, ['get', name, '--json']);
  let t = null; try { t = JSON.parse(g.stdout); } catch {}
  if (!g.ok || !t) return { ok: false, menu: null };
  if (!t.status || !['blocked', 'error'].includes(t.status.state)) return { ok: true, menu: null }; // not waiting on anything
  const r = await run(HC, ['read', name, '--lines', '40']);
  const parsed = r.ok ? await menuOrStop(parseMenu(r.stdout), r.stdout, name, stopDirs(), LIMITS_FILE) : null;
  return r.ok ? { ok: true, menu: parsed ? menuInstance(t, parsed) : null, terminalId: terminalId(t) } : { ok: false, menu: null };
}
const menuAnswers = new Map();
async function answerMenu(body) {
  const id = String(body.id || ''), name = id.slice('menu:'.length), question = String(body.question || ''), options = Array.isArray(body.options) ? body.options.map(String) : [];
  if (menuAnswers.has(name)) return { code: 409, body: { error: 'Another answer is already in progress; open Live screen.' } };
  const lock = Symbol(name); menuAnswers.set(name, lock);
  try {
    const live = await liveMenu(name), menu = live.menu;
    if (!live.ok || !menu || menu.question !== question || (!menu.actions && JSON.stringify(menu.options) !== JSON.stringify(options)) || menu.id !== String(body.menuId || '') || live.terminalId !== String(body.terminalId || '')) return { code: 409, body: { error: 'The question changed; open Live screen.' } };
    if (closingNow(menu)) return { code: 409, body: { error: 'That question is closing by itself right now: nothing was pressed. If it is asked again, answer the new one.', stale: true } };
    const label = String(body.text || '').trim(), m = /^(?:([1-9])\.\s)/.exec(label), digit = m && m[1];
    if (menu.actions) { // a stop with nothing to answer (stop.mjs): an action, picked by number, no key pressed
      const action = digit && menu.actions[Number(digit) - 1];
      if (!action) return { code: 400, body: { error: 'That option is no longer on screen.' } };
      const r = await stopAction(name, action, { env: OWNER_ENV });
      if (!r.ok) return { code: 502, body: { error: clip(oneLine(r.error), 240) || 'That did not work; open Live screen.' } };
      scheduleRefresh();
      return { code: 200, body: { ok: true, gone: true, sent: action === 'resume', action } };
    }
    if (!digit || !menu.options.includes(label)) return { code: 400, body: { error: 'That option is no longer on screen.' } };
    const n = Number(digit), keys = menu.nav ? [...Array(Math.abs(n - menu.nav)).fill(n > menu.nav ? 'down' : 'up'), 'enter'] : [digit]; // no numbers: walk the cursor there and confirm
    const key = await run(HC, ['keys', name, ...keys], { timeout: 30000 });
    if (!key.ok) return { code: 502, body: { error: clip(oneLine(key.stderr || key.stdout), 240) || 'Could not press that option.' } };
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const after = await liveMenu(name);
    if (!after.ok) return { code: 502, body: { error: 'Could not read the screen; open Live screen.' } };
    if (after.menu) return { code: 409, body: { error: 'The menu is still open; open Live screen.' } };
    const message = String(body.message || '').trim();
    if (message && freeMenu(label)) {
      const sent = await run(HC, ['send', '--json', name, '--', message], { timeout: 120000 });
      if (!sent.ok) return { code: 502, body: { error: clip(oneLine(sent.stderr || sent.stdout), 240) || 'The follow-up text was not sent.' } };
    }
    scheduleRefresh();
    return { code: 200, body: { ok: true, gone: true, sent: !!message && freeMenu(label) } };
  } finally {
    if (menuAnswers.get(name) === lock) menuAnswers.delete(name);
  }
}

async function deliver(name, text) {
  const started = Date.now();
  const p = run(HC, ['send', '--json', name, '--', fromOwner(text)], { timeout: 120_000 }); // tagged as the owner's, like what is typed in a person's chat: the chat tells it from what teammates and checks send
  const first = await Promise.race([p, new Promise((r) => setTimeout(() => r(null), 12_000))]);
  if (first && !first.ok) return { name, ok: false, error: clip(oneLine(first.stderr) || 'hc send failed', 240) };
  youEvents.push({ id: `you:${name}:${started}`, ts: started, type: 'you', from: '__OWNER_ID__', to: name, text: clip(text, 500) });
  if (youEvents.length > 80) youEvents.shift();
  scheduleRefresh();
  return { name, ok: true, queued: !first };
}

// The phone: the server still listens on this machine only. `tailscale serve` forwards
// https://<this mac's Tailscale name>:<PORT> to it and says which Tailscale account is asking; only the name and
// the accounts listed in ~/.omniloy-team/remote.json get in. Delete that file (and restart) to close the door.
let REMOTE = null;
try { REMOTE = JSON.parse(await fs.readFile(path.join(os.homedir(), '.omniloy-team', 'remote.json'), 'utf8')); } catch { /* no phone access */ }
function remoteOk(req, host) {
  if (!REMOTE || !REMOTE.host || !Array.isArray(REMOTE.logins)) return false;
  if (host.split(':')[0].toLowerCase() !== String(REMOTE.host).toLowerCase()) return false;
  const who = String(req.headers['tailscale-user-login'] || '').toLowerCase();
  return !!who && REMOTE.logins.some((l) => String(l).toLowerCase() === who);
}

// What waits for __OWNER__ in every office, and the phone notifications (hub.mjs).
const hub = createHub({ port: PORT, teamDir: TEAM_DIR, stuck: () => state.agents.filter((x) => x.status === 'blocked'), agents: () => state.agents, report: AWAY && AWAY.report });

const term = createTerm({ teamDir: TEAM_DIR, owner: '__OWNER__' }); // the room's terminal (term.mjs): the owner's page only

// Tailscale Serve (the phone door) connects from this computer too and passes the client's Host header on, so a
// request is "from this computer" only with a local Host AND none of the headers a proxy adds; anything proxied must
// pass the remote.json login check.
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'via', 'tailscale-user-login', 'tailscale-user-name', 'tailscale-user-profile-pic', 'tailscale-headers-info', 'tailscale-app-capabilities'];
const proxied = (req) => PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const host = String(req.headers.host || '');
  const local = (host === `${HOST}:${PORT}` || host === `localhost:${PORT}`) && !proxied(req);
  if (!local && !remoteOk(req, host)) return json(res, 403, { error: 'bad host' });
  const p = url.pathname;
  try {
    if (p === '/' || p === '/index.html') {
      const html = withFloors(await fs.readFile(path.join(ROOT, 'public', 'index.html'), 'utf8')).replace('%%OFFICE_TOKEN%%', TOKEN);
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
      return res.end(html);
    }
    if (p === '/health') return json(res, 200, { ok: true, app: 'biz-office', ...(AWAY ? AWAY.health() : {}) });
    if (p.startsWith('/vendor/three/')) {
      const rel = p.slice('/vendor/three/'.length);
      if (!/^(build|examples\/jsm)\//.test(rel)) return json(res, 403, { error: 'forbidden' });
      return serveFile(res, path.join(ROOT, 'node_modules', 'three'), rel, 'max-age=86400');
    }
    if (!p.startsWith('/api/')) return serveFile(res, path.join(ROOT, 'public'), p.slice(1), 'no-store');

    const token = req.headers['x-office-token'] || url.searchParams.get('token');
    if (token !== TOKEN) return json(res, 401, { error: 'bad token' });
    if (AWAY && !AWAY.here(p)) return AWAY.pass(req, res, url); // the room's own: its server, on its machine, answers
    if (await hub.route(req, res, p)) return;
    if (await term.route(req, res, p, url)) return;
    if (p === '/api/skills' || p === '/api/skills/focus') { // the floor's highlighted skills: the owner's page only
      const team = await loadTeam().catch(() => null), people = team ? team.personas.length : 0;
      if (req.method === 'GET' && p === '/api/skills') {
        const catalogue = await skillCatalogue(url.searchParams.has('refresh')), f = await readFocus(TEAM_DIR);
        return json(res, 200, { catalogue, focus: f.skills, updatedAt: f.updatedAt, people, floor: team ? team.name || '' : '' });
      }
      if (req.method !== 'POST' || p !== '/api/skills/focus') return json(res, 405, { error: 'method not allowed' });
      if (!String(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'json only' });
      let body;
      try { body = await readBody(req); } catch { return json(res, 400, { error: 'the body is not JSON, or too large' }); }
      const v = validateFocus(body, await skillCatalogue(true));
      if (v.error) return json(res, 400, { error: v.error });
      let saved;
      try { saved = await saveFocus(TEAM_DIR, v.skills); } catch (e) { return json(res, 409, { error: clip(oneLine(e.message), 240) }); }
      let told = null;
      if (body.notify === true && team) { // only when the owner ticks "Avisar al equipo ahora": the same outbox as a queued chat message
        const text = v.skills.length
          ? `Nota del owner: han cambiado las skills destacadas de esta planta (${v.skills.map((x) => x.id).join(', ')}). Están en PROTOCOL.md, sección «Skills destacadas en esta planta»: úsalas siempre que la tarea encaje. Las demás skills siguen disponibles como siempre.`
          : 'Nota del owner: esta planta ya no tiene skills destacadas (sección quitada de PROTOCOL.md).';
        const rs = await Promise.all(team.personas.map((x) => run(bin('team-deliver'), [x.herdrName, text, '--source', 'office'], { timeout: 30_000 })));
        told = { ok: rs.filter((r) => r.ok).length, failed: rs.filter((r) => !r.ok).length };
      }
      return json(res, 200, { ok: true, focus: saved.focus.skills, updatedAt: saved.focus.updatedAt, people, protocolChanged: saved.protocolChanged, told });
    }
    if (req.method === 'GET' && p === '/api/usage') { // the Usage panel: numbers only (usage.mjs); this floor has no Jira cards, so nothing to count as verified
      const u = usageNow();
      return json(res, 200, { usage: u.data, usageAt: u.at, computing: u.computing, error: u.error, limits: await readLimits(LIMITS_FILE),
        verified: { open: 0, passed: 0, failed: 0 }, floor: path.basename(TEAM_DIR).replace(/^\.omniloy-/, '') });
    }

    if (p === '/api/state') return json(res, 200, state);
    // The board of a jobs floor (jobs-api.mjs, docs/jobs.md): /api/jobs with no name, and the owner's writes under it.
    // (/api/jobs?name= is the team office's list of one person's commands; this office has none, so it stays not found.)
    if ((p === '/api/jobs' && !url.searchParams.has('name')) || p.startsWith('/api/jobs/')) {
      let team = {}; try { team = await loadTeam(); } catch { /* an unreadable team.json: no board */ }
      await jobsRoute(req, res, p, { teamDir: TEAM_DIR, team, owner: '__OWNER_ID__', poke: pokeStarter });
      if (req.method === 'POST') scheduleRefresh();
      return;
    }
    if (p === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (p === '/api/screen') {
      const persona = await personaByName(url.searchParams.get('name'));
      if (!persona) return json(res, 404, { error: 'unknown teammate' });
      const lines = Math.min(400, Math.max(0, Number(url.searchParams.get('lines')) || 120));
      const r = await run(HC, ['read', persona.herdrName, '--lines', String(lines)]);
      return json(res, r.ok ? 200 : 502, r.ok ? { text: r.stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') } : { error: r.stderr });
    }
    if (req.method === 'POST' && (p === '/api/send' || p === '/api/interrupt')) {
      if (!String(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'json only' });
      const body = await readBody(req, MESSAGE_BODY);
      const team = await loadTeam();
      const all = team.personas.map((x) => x.herdrName);
      const targets = [...new Set(Array.isArray(body.to) ? body.to : [body.to])].flatMap((t) => (t === 'all' ? all : [t]));
      if (!targets.length || targets.some((t) => !all.includes(t))) return json(res, 400, { error: 'unknown teammate' });
      if (p === '/api/interrupt') {
        const r = await run(HC, ['interrupt', targets[0], '--json'], { timeout: 20000 });
        scheduleRefresh();
        return json(res, r.ok ? 200 : 502, r.ok ? { ok: true } : { error: clip(oneLine(r.stderr), 240) });
      }
      const text = String(body.text || '').trim();
      const wrong = wrongLength(text); if (wrong) return json(res, 400, { error: wrong });
      const online = new Set(state.agents.filter((a) => a.online).map((a) => a.herdrName));
      const results = await Promise.all(targets.map((t) => (online.has(t) ? deliver(t, text) : { name: t, ok: false, error: 'not running in Herdr' })));
      return json(res, 200, { results });
    }
    if (p === '/api/requests') return json(res, 200, await loadRequests());
    // /cancel closes a request (or a message) without an answer: `team-ask cancel` tells nobody.
    if (req.method === 'POST' && (p === '/api/requests/answer' || p === '/api/requests/read' || p === '/api/requests/cancel')) {
      if (!String(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'json only' });
      const body = await readBody(req);
      if (p.endsWith('/answer') && String(body.id || '').startsWith('menu:')) {
        const answer = await answerMenu(body);
        return json(res, answer.code, answer.body);
      }
      const id = String(Number(body.id) || ''), text = String(body.text || '').trim(), closing = p.endsWith('/cancel');
      if (closing && String(body.id || '').startsWith('menu:')) return json(res, 400, { error: 'A question in a terminal cannot be closed from here: answer it, or open its Live screen.' });
      if (!id) return json(res, 400, { error: 'id is required' });
      const wrong = p.endsWith('/answer') ? wrongLength(text, 'answer', 20_000) : ''; if (wrong) return json(res, 400, { error: wrong });
      if (!(await loadRequests()).items.some((x) => String(x.id) === id)) {
        let was = null; try { was = (JSON.parse(await fs.readFile(REQUESTS_FILE, 'utf8')).items || []).find((x) => String(x.id) === id); } catch { /* no store */ }
        if (closing && was && was.status !== 'open') return json(res, 409, { error: `#${id} is already ${was.status}.`, closed: true, status: was.status });
        return json(res, 404, { error: 'that request is not open for this team' });
      }
      const r = await run(TEAM_ASK, p.endsWith('/answer') ? ['answer', id, text] : closing ? ['cancel', id] : ['read', id], { timeout: 30000 });
      scheduleRefresh();
      return json(res, r.ok ? 200 : 502, r.ok ? { ok: true, result: oneLine(r.stdout) } : { error: clip(oneLine(r.stderr || r.stdout), 240) });
    }
    // Drafts (/api/drafts*) are served by hub.mjs → drafts-api.mjs, the same on every floor.
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, e.status || 500, { error: e.message });
  }
});

if (!AWAY) { await refresh(); setInterval(refresh, 2500).unref(); } // a room on another machine: its state is its own server's
setInterval(() => { for (const res of clients) send(res, ': ping\n\n'); }, 20000).unref();
// A second copy must not touch anything (above all the token file the Herdr tab reads).
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`Port ${PORT} is already serving the office; this copy is exiting.`); process.exit(0); }
  throw e;
});
server.listen(PORT, HOST, async () => {
  await fs.writeFile(path.join(ROOT, '.token'), TOKEN, { mode: 0o600 });
  if (!AWAY) followEvents();
  console.log(`Business Office → http://${HOST}:${PORT} (team folder ${TEAM_DIR})`);
});
