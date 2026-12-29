// The conversation of a person whose terminal runs something other than Claude Code (Claude Code is read in hub.mjs,
// with its helpers). Each reader finds the session a terminal is running and turns it into one list:
//   { role: 'user' | 'assistant' | 'tool', text, ts, tool? }   in the order it happened
// hub.mjs turns 'user' into you / a teammate, 'assistant' into their words and 'tool' into a quiet step.
// A CLI with no reader here (or whose session cannot be found) falls back to its terminal screen.
//
// Which CLI a terminal runs: Herdr's status.app ("codex", "claude"...), else the command it was started with.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const HOME = os.homedir();
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function cliOf(t) {
  const app = String((t && t.status && t.status.app) || '').toLowerCase();
  const argv = Array.isArray(t && t.argv) ? t.argv : String((t && t.argv) || '').split(/\s+/);
  const cmd = argv.filter((x) => x && !String(x).includes('=')).map((x) => path.basename(String(x))).find((x) => !['env', 'node', 'bun', 'python', 'python3', 'uv', 'npx'].includes(x)) || '';
  for (const k of Object.keys(READERS)) if (app === k || app.startsWith(`${k}-`) || cmd === k || cmd.startsWith(`${k}-`)) return k;
  if (/claude/.test(app) || /^claude/.test(cmd)) return 'claude';
  return app || cmd || '';
}

// Is this session the one started for `name`? team-start writes "Your Herdr name is `name`" into the first message of
// any CLI that is not Claude Code, and an AGENTS.md written by hand usually says "You are name".
// Only the first "Herdr name is" counts: a temp's start message names the temp, then quotes the person it copies.
const namesThem = (text, name) => { const m = /Herdr name is `([^`]+)`/.exec(text); return m ? m[1] === name : new RegExp(`You are \\**${name}\\**[\\s.,:]`).test(text); };

// ---------------------------------------------------------------- Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
const codexHead = new Map(); // file -> { cwd, tui, named: Set of names checked }
async function headOf(file, bytes = 400_000) {
  const fh = await fs.open(file, 'r');
  try { const buf = Buffer.alloc(bytes); const { bytesRead } = await fh.read(buf, 0, bytes, 0); return buf.toString('utf8', 0, bytesRead); } finally { await fh.close(); }
}
// The commands in a Codex tool call. Its exec tool takes a small JavaScript program: tools.exec_command({cmd: "…"}),
// with the command in "…", '…' or `…`, or a list of named commands (const cmds = [["tables", "ls …"], …]).
export function codexCommands(src) {
  const out = [];
  for (const m of src.matchAll(/\bcmd"?\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`)/g)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? '';
    let c = raw; if (m[1] != null) { try { c = JSON.parse(`"${raw}"`); } catch { /* as written */ } }
    out.push(c);
  }
  if (out.length) return out;
  const named = !/\b(const|let|var)\s+\w+\s*=\s*\[\s*\[/.test(src) ? [] : [...src.matchAll(/\[\s*"([^"\n]{1,60})"\s*,\s*["'`]/g)].map((m) => m[1]);
  if (named.length) return [named.length > 1 ? `${named.length} commands: ${named.join(', ')}` : named[0]];
  return out;
}
const codex = {
  async find(t, name) {
    const root = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'sessions');
    const since = (t.created_ms || 0) - 120_000, cands = [];
    for (let back = 0; back < 4; back++) {
      const d = new Date(Date.now() - back * 86400000);
      const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
      for (const n of await fs.readdir(dir).catch(() => [])) {
        if (!n.endsWith('.jsonl')) continue;
        const f = path.join(dir, n), st = await fs.stat(f).catch(() => null);
        if (!st || st.mtimeMs < since) continue;
        let h = codexHead.get(f);
        // read again while the file is still shorter than a head: one seen in its first second has no first message yet
        if (!h || (h.size < 400_000 && st.size > h.size)) {
          const head = await headOf(f).catch(() => ''), first = head.slice(0, head.indexOf('\n') + 1 || head.length);
          let meta = {}; try { meta = JSON.parse(first).payload || {}; } catch { /* not a session */ }
          const sub = !!(meta.parent_thread_id || (meta.source && typeof meta.source === 'object' && meta.source.subagent) || meta.thread_source === 'subagent');
          h = { cwd: meta.cwd || '', tui: !/exec/i.test(`${meta.originator || ''} ${typeof meta.source === 'string' ? meta.source : ''}`), sub, head, size: st.size, born: Date.parse(meta.timestamp) || st.birthtimeMs };
          codexHead.delete(f); codexHead.set(f, h); if (codexHead.size > 400) codexHead.delete(codexHead.keys().next().value);
        }
        // a sub-agent's rollout starts with a copy of its parent's history (their name included): never the person's own
        if (h.tui && !h.sub) cands.push({ f, m: st.mtimeMs, h });
      }
    }
    cands.sort((a, b) => b.m - a.m);
    // the one that names them, else the newest started in their terminal's folder after the terminal was
    // the one that names them, else the newest started in their terminal's folder after the terminal was that names
    // nobody (an AGENTS.md session): one started for someone else is never theirs
    return (cands.find((c) => namesThem(c.h.head, name)) || cands.find((c) => c.h.cwd === t.cwd && c.h.born >= since && !/Herdr name is `/.test(c.h.head)) || {}).f || '';
  },
  parse(text) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line.includes('"response_item"')) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const p = o.payload || {}, ts = Date.parse(o.timestamp) || 0;
      if (p.type === 'message' && Array.isArray(p.content)) {
        const said = p.content.filter((b) => b.type === 'output_text' || b.type === 'input_text').map((b) => b.text || '').join('\n').trim();
        if (!said) continue;
        if (p.role === 'assistant') out.push({ role: 'assistant', text: said, ts });
        else if (p.role === 'user' && !said.startsWith('# AGENTS.md instructions') && !/^<(environment_context|user_instructions|turn_aborted)/.test(said)) out.push({ role: 'user', text: said, ts });
      } else if (p.type === 'custom_tool_call' || p.type === 'function_call' || p.type === 'local_shell_call') {
        const src = String(p.input || p.arguments || JSON.stringify((p.action && p.action.command) || ''));
        const cmds = codexCommands(src);
        if (!cmds.length) {
          let args = {}; try { args = JSON.parse(p.arguments || '{}'); } catch { /* not JSON */ }
          const c = Array.isArray(args.command) ? args.command.join(' ') : args.command || (p.action && [].concat(p.action.command || []).join(' '));
          if (c) cmds.push(c);
        }
        if (/apply_patch/.test(p.name || '') || /\*\*\* (Update|Add) File: /.test(src)) {
          const files = [...src.matchAll(/\*\*\* (?:Update|Add|Delete) File: (\S+)/g)].map((m) => path.basename(m[1]));
          out.push({ role: 'tool', tool: 'edit', text: `Editing ${files.join(', ') || 'files'}`, ts }); continue;
        }
        if (!cmds.length) { out.push({ role: 'tool', tool: p.name || 'tool', text: p.name || 'Using a tool', ts }); continue; }
        for (const c of cmds) { const lines = String(c).trim().split('\n').filter((l) => l.trim()); out.push({ role: 'tool', tool: 'shell', text: `Running ${clip(oneLine(lines[0] || c), 90)}${lines.length > 1 ? ` (+${lines.length - 1} more lines)` : ''}`, ts }); }
      }
    }
    return out;
  },
};


// ---------------------------------------------------------------- pi: ~/.pi/agent/sessions/--<cwd>--/<start>_<id>.jsonl
// One entry per line, each with id and parentId: the conversation is the branch from the last entry back to the first
// (/tree can go back and continue from an earlier point in the same file). The file appears with the first answer.
const TOOL_WORD = { read: 'Reading', edit: 'Editing', write: 'Writing', grep: 'Searching', find: 'Searching', ls: 'Listing' };
const pi = {
  async find(t, name) {
    const base = process.env.PI_CODING_AGENT_SESSION_DIR || path.join(process.env.PI_CODING_AGENT_DIR || path.join(HOME, '.pi', 'agent'), 'sessions');
    const dir = path.join(base, `--${String(t.cwd || '').replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`), since = (t.created_ms || 0) - 120_000, cands = [];
    for (const n of await fs.readdir(dir).catch(() => [])) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n), st = await fs.stat(f).catch(() => null);
      if (st && st.mtimeMs >= since) cands.push({ f, m: st.mtimeMs, head: await headOf(f, 60_000).catch(() => '') });
    }
    cands.sort((a, b) => b.m - a.m);
    return (cands.find((c) => namesThem(c.head, name)) || cands[0] || {}).f || '';
  },
  async read(file) {
    const st = await fs.stat(file).catch(() => null); if (!st) return null;
    const hit = piCache.get(file); if (hit && hit.size === st.size) return hit.items;
    const byId = new Map(); let last = null;
    for (const line of (await fs.readFile(file, 'utf8')).split('\n')) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.id) { byId.set(o.id, o); last = o; }
    }
    const chain = []; for (let e = last, n = 0; e && n < 100000; e = byId.get(e.parentId), n++) chain.push(e);
    const out = [];
    for (const e of chain.reverse()) {
      const m = e.message; if (e.type !== 'message' || !m) continue;
      const ts = Date.parse(e.timestamp) || m.timestamp || 0, parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
      if (m.role === 'user') { const said = parts.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); if (said) out.push({ role: 'user', text: said, ts }); }
      else if (m.role === 'assistant') {
        for (const b of parts) {
          if (b.type === 'text' && b.text.trim()) out.push({ role: 'assistant', text: b.text.trim(), ts });
          else if (b.type === 'toolCall') {
            const a = b.arguments || {}, what = a.command || a.path || a.file_path || a.pattern || '';
            out.push({ role: 'tool', tool: b.name, text: b.name === 'bash' ? `Running ${clip(oneLine(what), 90)}` : `${TOOL_WORD[b.name] || b.name} ${clip(oneLine(what && path.basename(String(what)) === what ? what : String(what)), 60)}`.trim(), ts });
          }
        }
      } else if (m.role === 'bashExecution') out.push({ role: 'tool', tool: 'bash', text: `Running ${clip(oneLine(m.command), 90)}`, ts });
    }
    piCache.set(file, { size: st.size, items: out }); if (piCache.size > 40) piCache.delete(piCache.keys().next().value);
    return out;
  },
};
const piCache = new Map();

// ---------------------------------------------------------------- Antigravity (agy): ~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl
// One growing file per conversation, every step a line: USER_INPUT (the message inside <USER_REQUEST>), PLANNER_RESPONSE
// (model, thinking, content, tool_calls) and the tools' own steps. Conversations of every folder share one directory,
// so only a conversation whose first message names the person is theirs.
const AGY_LEVEL = /^(.+)-(minimal|low|medium|high|xhigh|max)$/;
const agyCall = (c) => {
  const a = (c && c.args) || {}, n = String((c && c.name) || 'tool');
  const what = a.CommandLine || a.Command || a.command || a.AbsolutePath || a.Path || a.TargetFile || a.File || a.Query || a.Url || Object.values(a).find((v) => typeof v === 'string') || '';
  if (/command|shell|terminal/i.test(n)) return { role: 'tool', tool: 'bash', text: `Running ${clip(oneLine(what), 90)}` };
  const word = /read|view/i.test(n) ? 'Reading' : /write|edit|replace|create/i.test(n) ? 'Editing' : /search|grep|find/i.test(n) ? 'Searching' : /list/i.test(n) ? 'Listing' : n.replace(/_/g, ' ');
  return { role: 'tool', tool: n, text: `${word} ${clip(oneLine(/^\//.test(what) ? path.basename(what) : what), 60)}`.trim() };
};
const firstAgyInput = (head) => {
  for (const line of head.split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'USER_INPUT') return String(o.content || '');
  }
  return '';
};
const agy = {
  async find(t, name) {
    const brain = path.join(process.env.AGY_HOME || path.join(HOME, '.gemini', 'antigravity-cli'), 'brain'), since = (t.created_ms || 0) - 120_000, cands = [];
    for (const id of await fs.readdir(brain).catch(() => [])) {
      const f = path.join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl'), st = await fs.stat(f).catch(() => null);
      if (st && st.mtimeMs >= since) cands.push({ f, m: st.mtimeMs });
    }
    cands.sort((a, b) => b.m - a.m);
    // only the first message counts: a conversation that later quotes someone else's start message is not theirs
    for (const c of cands.slice(0, 40)) if (namesThem(firstAgyInput(await headOf(c.f, 200_000).catch(() => '')), name)) return c.f;
    return '';
  },
  parse(text) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const ts = Date.parse(o.created_at) || 0;
      if (o.type === 'USER_INPUT' && /^USER/.test(o.source || '')) {
        const m = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(o.content || ''), said = String(m ? m[1] : o.content || '').trim();
        if (said) out.push({ role: 'user', text: said, ts });
      } else if (o.type === 'PLANNER_RESPONSE') {
        if (o.content && String(o.content).trim()) out.push({ role: 'assistant', text: String(o.content).trim(), ts });
        for (const c of Array.isArray(o.tool_calls) ? o.tool_calls : []) out.push({ ...agyCall(c), ts });
      }
    }
    return out;
  },
};

// ---------------------------------------------------------------- SQLite stores (Hermes, opencode)
// Both keep every conversation in one database in WAL mode: while it runs only the -wal file changes. Opened read-only
// with Node's own SQLite (node:sqlite), and read again only when the database or its -wal changed.
let sqlite = null;
async function openDb(file) {
  if (sqlite === null) sqlite = await import('node:sqlite').catch(() => false);
  if (!sqlite) return null;
  try { return new sqlite.DatabaseSync(file, { readOnly: true }); } catch { return null; }
}
async function stamp(file) {
  const a = await fs.stat(file).catch(() => null), b = await fs.stat(`${file}-wal`).catch(() => null);
  return a ? `${a.mtimeMs}:${a.size}:${b ? `${b.mtimeMs}:${b.size}` : ''}` : '';
}
const dbCache = new Map(); // `${file}#${id}` -> { key, items }
async function fromDb(file, id, read) {
  const key = await stamp(file); if (!key) return null;
  const hit = dbCache.get(`${file}#${id}`); if (hit && hit.key === key) return hit.items;
  const db = await openDb(file); if (!db) return null;
  let items; try { items = read(db); } catch { items = null; } finally { try { db.close(); } catch { /* closed */ } }
  if (items) { dbCache.set(`${file}#${id}`, { key, items }); if (dbCache.size > 40) dbCache.delete(dbCache.keys().next().value); }
  return items;
}
const real = async (p) => fs.realpath(p).catch(() => p);
const firstUser = (db, sql, id) => { try { return String((db.prepare(sql).get(id) || {}).t || ''); } catch { return ''; } };
// A session is "id@database": the database plus the session in it.
const splitId = (x) => { const i = x.lastIndexOf('@'); return [x.slice(0, i), x.slice(i + 1)]; };

// Hermes (Nous Research): ~/.hermes/state.db, tables sessions (id, cwd, started_at s) and messages (role, content,
// tool_calls JSON, active). Rewind and compaction set active = 0.
const hermes = {
  async find(t, name) {
    const file = path.join(process.env.HERMES_HOME || path.join(HOME, '.hermes'), 'state.db');
    const db = await openDb(file); if (!db) return '';
    try {
      const cwd = await real(t.cwd || ''), since = ((t.created_ms || 0) - 120_000) / 1000;
      const rows = db.prepare("SELECT id FROM sessions WHERE cwd IN (?, ?) AND COALESCE(started_at, 0) >= ? ORDER BY started_at DESC LIMIT 20").all(cwd, t.cwd || '', since);
      const named = rows.find((r) => namesThem(firstUser(db, "SELECT content AS t FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1", r.id), name));
      const pick = named || rows[0];
      return pick ? `${file}@${pick.id}` : '';
    } catch { return ''; } finally { db.close(); }
  },
  async read(x) {
    const [file, id] = splitId(x);
    return fromDb(file, id, (db) => {
      const out = [];
      for (const r of db.prepare('SELECT role, content, tool_calls, timestamp FROM messages WHERE session_id = ? AND COALESCE(active, 1) = 1 ORDER BY id').all(id)) {
        const ts = Math.round((r.timestamp || 0) * 1000), said = String(r.content || '').trim();
        if (r.role === 'user' && said) out.push({ role: 'user', text: said, ts });
        else if (r.role === 'assistant') {
          if (said) out.push({ role: 'assistant', text: said, ts });
          let calls = []; try { calls = JSON.parse(r.tool_calls || '[]') || []; } catch { /* not JSON */ }
          for (const c of calls) {
            const f = c.function || {}; let a = {}; try { a = JSON.parse(f.arguments || '{}'); } catch { /* not JSON */ }
            const what = a.command || a.path || a.file_path || a.query || a.url || '';
            out.push({ role: 'tool', tool: f.name || 'tool', text: f.name === 'terminal' ? `Running ${clip(oneLine(what), 90)}` : `${f.name || 'tool'}${what ? `: ${clip(oneLine(what), 70)}` : ''}`, ts });
          }
        }
      }
      return out;
    });
  },
};

// opencode (sst): ~/.local/share/opencode/opencode.db, tables session (id, directory, time_updated ms), message
// (data JSON: role) and part (data JSON: text, or a tool with state.input). A part is updated in place as it runs.
const opencode = {
  async find(t, name) {
    const file = path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share'), 'opencode', 'opencode.db');
    const db = await openDb(file); if (!db) return '';
    try {
      const cwd = await real(t.cwd || ''), since = (t.created_ms || 0) - 120_000;
      const rows = db.prepare('SELECT id FROM session WHERE directory IN (?, ?) AND parent_id IS NULL AND time_updated >= ? ORDER BY time_updated DESC LIMIT 20').all(cwd, t.cwd || '', since);
      const named = rows.find((r) => namesThem(firstUser(db, "SELECT json_extract(p.data, '$.text') AS t FROM part p JOIN message m ON m.id = p.message_id WHERE p.session_id = ? AND json_extract(m.data, '$.role') = 'user' ORDER BY p.id LIMIT 1", r.id), name));
      const pick = named || rows[0];
      return pick ? `${file}@${pick.id}` : '';
    } catch { return ''; } finally { db.close(); }
  },
  async read(x) {
    const [file, id] = splitId(x);
    return fromDb(file, id, (db) => {
      const out = [];
      const rows = db.prepare('SELECT m.data AS md, p.data AS pd, p.time_created AS ts FROM part p JOIN message m ON m.id = p.message_id WHERE p.session_id = ? ORDER BY m.id, p.id').all(id);
      for (const r of rows) {
        let m = {}, p = {}; try { m = JSON.parse(r.md); p = JSON.parse(r.pd); } catch { continue; }
        const ts = r.ts || 0;
        if (p.type === 'text' && !p.synthetic && String(p.text || '').trim()) out.push({ role: m.role === 'user' ? 'user' : 'assistant', text: String(p.text).trim().replace(/^"([\s\S]*)"$/, '$1'), ts });
        else if (p.type === 'tool') {
          const a = (p.state && p.state.input) || {}, what = a.command || a.filePath || a.path || a.pattern || a.url || a.description || '';
          out.push({ role: 'tool', tool: p.tool || 'tool', text: p.tool === 'bash' ? `Running ${clip(oneLine(what), 90)}` : `${p.tool}${what ? `: ${clip(oneLine(what), 70)}` : ''}`, ts });
        }
      }
      return out;
    });
  },
};

// Herdr knows Claude Code's and Codex's turns, not other CLIs': for those (no status.app), whether they are in a turn
// is read from the conversation. A command last means one is running; a message to them with no answer yet means they
// are on it, unless it is old (the CLI failed or stopped and nothing came back).
export function busyFrom(items, now = Date.now()) {
  const last = items && items[items.length - 1];
  if (!last || last.role === 'assistant') return false;
  return last.role === 'tool' || now - (last.ts || 0) < 15 * 60_000;
}
export const herdrKnows = (t) => !!(t && t.status && t.status.app);

export const READERS = { codex, pi, hermes, opencode, agy };

// The whole conversation, cached per file and grown from where the last read stopped (a session only grows).
const cache = new Map(); // file -> { pos, items }
export async function conversation(kind, file) {
  const r = READERS[kind]; if (!r || !file) return null;
  if (r.read) return r.read(file); // a CLI that keeps its session in something other than one growing file
  const st = await fs.stat(file).catch(() => null); if (!st) return null;
  let hit = cache.get(file); if (!hit || st.size < hit.pos) hit = { pos: 0, items: [] };
  if (st.size > hit.pos) {
    const fh = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(st.size - hit.pos); await fh.read(buf, 0, buf.length, hit.pos);
      const end = buf.lastIndexOf(10) + 1; // whole lines only
      hit = { pos: hit.pos + end, items: hit.items.concat(r.parse(buf.toString('utf8', 0, end))).slice(-3000) };
    } finally { await fh.close(); }
  }
  cache.delete(file); cache.set(file, hit); if (cache.size > 60) cache.delete(cache.keys().next().value);
  return hit.items;
}
// ---------------------------------------------------------------- the model and reasoning level a session runs on
// What the CLI itself last used, so a change made inside it (/model, /effort) shows too:
//   Claude Code: each request it sent (api-request: params.model, params.output_config.effort)
//   Codex: each turn's turn_context (model, effort)        pi: model_change, thinking_level_change, assistant .model
//   opencode: its last answer (modelID, variant)           Hermes: the session's model and model_config
//   Antigravity: each answer's model, whose last part is the level (gemini-4-neon-xhigh)
// A growing file is read from where the last look stopped; the first look reads its end, and before it if that did not say.
const SEEN = {
  claude: (o, h) => {
    if (o.type === 'api-request' && o.params && (!o.querySource || /main_thread/.test(o.querySource))) { if (o.params.model) h.model = o.params.model; h.effort = (o.params.output_config && o.params.output_config.effort) || h.effort || ''; }
    else if (o.type === 'assistant' && o.message && o.message.model && o.message.model !== '<synthetic>' && !h.fromReq) h.model = o.message.model;
    if (o.type === 'api-request') h.fromReq = true;
  },
  codex: (o, h) => { if (o.type === 'turn_context' && o.payload) { const p = o.payload; if (p.model) h.model = p.model; h.effort = p.effort || (p.collaboration_mode && p.collaboration_mode.settings && p.collaboration_mode.settings.reasoning_effort) || h.effort || ''; } },
  pi: (o, h) => {
    if (o.type === 'model_change') { h.model = o.modelId; h.provider = o.provider; }
    else if (o.type === 'thinking_level_change') h.effort = o.thinkingLevel;
    else if (o.type === 'message' && o.message && o.message.role === 'assistant' && o.message.model) { h.model = o.message.model; h.provider = o.message.provider; }
  },
  agy: (o, h) => { // the level is part of agy's model id: gemini-4-neon-xhigh
    if (o.type !== 'PLANNER_RESPONSE' || !o.model) return;
    const m = AGY_LEVEL.exec(o.model); h.model = m ? m[1] : o.model; h.effort = m ? m[2] : '';
  },
};
const MARK = { claude: /"(api-request|assistant)"/, codex: /"turn_context"/, pi: /"(model_change|thinking_level_change|assistant)"/, agy: /"PLANNER_RESPONSE"/ };
const harnessCache = new Map(); // file -> { pos, h }
async function readRange(file, from, to) {
  const fh = await fs.open(file, 'r');
  try { const buf = Buffer.alloc(Math.max(0, to - from)); await fh.read(buf, 0, buf.length, from); return buf; } finally { await fh.close(); }
}
function scan(kind, buf, h, skipFirst) {
  const text = buf.toString('utf8'), end = text.lastIndexOf('\n') + 1;
  let a = skipFirst ? text.indexOf('\n') + 1 : 0;
  for (let b; a < end && (b = text.indexOf('\n', a)) >= 0; a = b + 1) {
    const line = text.slice(a, b); if (!MARK[kind].test(line)) continue;
    try { SEEN[kind](JSON.parse(line), h); } catch { /* half-written */ }
  }
  return Buffer.byteLength(text.slice(0, end));
}
export async function harnessOf(kind, file) {
  if (!file) return null;
  try {
    if (kind === 'hermes' || kind === 'opencode') {
      const [db, id] = splitId(file);
      return await fromDb(db, `h:${id}`, (d) => {
        if (kind === 'hermes') {
          const r = d.prepare('SELECT model, model_config FROM sessions WHERE id = ?').get(id) || {};
          let c = {}; try { c = JSON.parse(r.model_config || '{}') || {}; } catch { /* none */ }
          const eff = c.reasoning_effort || (c.reasoning_config && (c.reasoning_config.effort || (c.reasoning_config.enabled === false ? 'none' : ''))) || '';
          return { model: String(r.model || ''), effort: String(eff || '') };
        }
        const r = d.prepare("SELECT data FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'assistant' ORDER BY id DESC LIMIT 1").get(id);
        let m = {}; try { m = JSON.parse((r && r.data) || '{}'); } catch { /* none */ }
        return { model: String(m.modelID || ''), provider: String(m.providerID || ''), effort: String(m.variant || '') };
      });
    }
    if (!SEEN[kind]) return null;
    const st = await fs.stat(file).catch(() => null); if (!st) return null;
    let hit = harnessCache.get(file);
    if (!hit || st.size < hit.pos || st.size - hit.pos > 4_000_000) { // much added since: read the tail again (one read over 2 GB aborts node)
      const h = {}, from = Math.max(0, st.size - 4_000_000);
      const pos = from + scan(kind, await readRange(file, from, st.size), h, from > 0);
      if (from && !(h.model && h.effort)) { // named only at a turn's start (Codex) or once (pi): what came before, up to 64 MB
        const early = {}; scan(kind, await readRange(file, Math.max(0, from - 64_000_000), from), early, from > 64_000_000);
        for (const k of ['model', 'effort', 'provider']) if (!h[k] && early[k]) h[k] = early[k];
      }
      hit = { pos, h };
    } else if (st.size > hit.pos) hit.pos += scan(kind, await readRange(file, hit.pos, st.size), hit.h, false);
    harnessCache.delete(file); harnessCache.set(file, hit); if (harnessCache.size > 80) harnessCache.delete(harnessCache.keys().next().value);
    const { model = '', effort = '', provider = '' } = hit.h;
    return { model, effort, provider };
  } catch { return null; }
}

export async function findSession(kind, t, name) {
  const r = READERS[kind]; if (!r) return '';
  try { return (await r.find(t, name)) || ''; } catch { return ''; }
}

// ---------------------------------------------------------------- helpers: the sub-agents a session started
// Claude Code's are read in hub.mjs (workersOf). For the others, each CLI's own record of a child session:
//   Antigravity  a conversation whose first step is a message from the parent conversation (sender=<parent id>);
//                done when its turn ends (a last answer with no tool call)
//   Codex        a rollout whose session_meta names the parent (parent_thread_id); done on task_complete. Its file
//                starts with a copy of the parent's history: the chat shows only what came after `started`
//   opencode     a session with parent_id; done when its last answer finished with something other than a tool call
//   Hermes       a session with parent_session_id (when the database has that column); done when it has ended_at
//   pi           has no sub-agents of its own
// One shape for all: { id, kind: 'agent', label, type, done, started, ended, file, brief }, like hub.mjs's workersOf;
// finished more than 10 minutes ago or silent for 6 hours: left out. `file` is what conversation(kind, file) reads.
const HOUR6 = 6 * 3600e3, idleDone = (idle) => idle > 45 * 60e3;
const keep = (w, now) => !(w.done && now - (w.ended || 0) > 10 * 60e3);
const tailOf = async (file, bytes = 64_000) => { const st = await fs.stat(file); return (await readRange(file, Math.max(0, st.size - bytes), st.size)).toString('utf8'); };
const childHead = new Map(); // child file -> { parent, label, brief, born, role }
async function headOnce(f, make) {
  let h = childHead.get(f);
  if (!h) { h = await make().catch(() => null) || { parent: '' }; childHead.set(f, h); if (childHead.size > 2000) childHead.delete(childHead.keys().next().value); }
  return h;
}
const HELPERS = {
  async agy(file, now) {
    // agy's own index (conversation_summaries.db: parent_conversation_id, run status) when it is there; else the
    // conversations whose first step is a message from the parent, done when their turn ended
    const home = path.resolve(file, '..', '..', '..', '..', '..'), brain = path.join(home, 'brain'), pid = path.basename(path.resolve(file, '..', '..', '..')), out = [];
    let index = null; const db = await openDb(path.join(home, 'conversation_summaries.db'));
    if (db) { try { index = new Map(db.prepare('SELECT conversation_id AS id, status, not_fully_idle AS busy, killed FROM conversation_summaries WHERE parent_conversation_id = ?').all(pid).map((r) => [r.id, r])); } catch { index = null; } finally { db.close(); } }
    for (const id of index ? [...index.keys()] : await fs.readdir(brain).catch(() => [])) {
      if (id === pid) continue;
      const f = path.join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl'), st = await fs.stat(f).catch(() => null);
      if (!st || now - st.mtimeMs > HOUR6) continue;
      const h = await headOnce(f, async () => {
        const head = await headOf(f, 64_000), first = head.slice(0, head.indexOf('\n') + 1 || head.length);
        const o = JSON.parse(first), c = String(o.content || ''), m = /sender=([0-9a-f-]{36})[^\n]*?content=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/.exec(c);
        if (!m) return { parent: '', born: Date.parse(o.created_at) || st.birthtimeMs };
        const brief = m[2].trim(), lead = oneLine(brief.split('\n')[0].replace(/\s*\([^)]*\)/g, ''));
        return { parent: m[1], brief, label: clip(lead, 90), born: Date.parse(o.created_at) || st.birthtimeMs };
      });
      const row = index && index.get(id);
      if (!row && h.parent !== pid) continue;
      let done = !!(row && row.killed) || idleDone(now - st.mtimeMs);
      if (!done && row) done = !/RUNNING/.test(row.status || '') && !Number(row.busy);
      else if (!done && now - st.mtimeMs > 6000) {
        const lines = (await tailOf(f).catch(() => '')).split('\n').filter(Boolean);
        let last = null; for (let i = lines.length - 1; i >= 0 && !last; i--) { try { last = JSON.parse(lines[i]); } catch { /* cut */ } }
        done = !!last && last.type === 'PLANNER_RESPONSE' && !(Array.isArray(last.tool_calls) && last.tool_calls.length);
      }
      out.push({ id: id.replace(/-/g, '').slice(0, 24), kind: 'agent', label: h.label || 'helper', type: 'subagent', done, started: h.born, ended: done ? st.mtimeMs : 0, file: f, brief: h.brief });
    }
    return out;
  },
  async codex(file, now) {
    const meta = (f) => headOnce(f, async () => {
      const head = await headOf(f, 400_000), p = JSON.parse(head.slice(0, head.indexOf('\n'))).payload || {};
      const sp = (p.source && p.source.subagent && p.source.subagent.thread_spawn) || {};
      const nick = p.agent_nickname || sp.agent_nickname || '', where = path.basename(String(p.agent_path || sp.agent_path || ''));
      return { self: p.id || '', parent: p.parent_thread_id || sp.parent_thread_id || '', label: [nick, where].filter(Boolean).join(' · ') || 'helper', role: p.agent_role || sp.agent_role || '', born: Date.parse(p.timestamp) || 0 };
    });
    const me = await meta(file); if (!me.self) return [];
    const root = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'sessions'), out = [];
    for (let back = 0; back < 3; back++) {
      const d = new Date(now - back * 86400000);
      const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
      for (const n of await fs.readdir(dir).catch(() => [])) {
        if (!n.endsWith('.jsonl')) continue;
        const f = path.join(dir, n); if (f === file) continue;
        const st = await fs.stat(f).catch(() => null); if (!st || now - st.mtimeMs > HOUR6) continue;
        const h = await meta(f); if (h.parent !== me.self) continue;
        let done = idleDone(now - st.mtimeMs);
        if (!done) { const t = await tailOf(f).catch(() => ''); done = t.lastIndexOf('"type":"task_complete"') > t.lastIndexOf('"type":"task_started"'); }
        out.push({ id: h.self.replace(/-/g, '').slice(0, 24), kind: 'agent', label: h.label, type: h.role, done, started: h.born || st.birthtimeMs, ended: done ? st.mtimeMs : 0, file: f });
      }
    }
    return out;
  },
  async opencode(x, now) {
    const [file, id] = splitId(x); const db = await openDb(file); if (!db) return [];
    try {
      return db.prepare('SELECT id, title, time_created AS c, time_updated AS u FROM session WHERE parent_id = ? AND time_updated >= ?').all(id, now - HOUR6).map((r) => {
        let done = idleDone(now - r.u);
        if (!done && now - r.u > 6000) {
          const m = db.prepare("SELECT data FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'assistant' ORDER BY id DESC LIMIT 1").get(r.id);
          let d = {}; try { d = JSON.parse((m && m.data) || '{}'); } catch { /* none */ }
          done = !!(d.time && d.time.completed) && d.finish !== 'tool-calls';
        }
        return { id: String(r.id).replace(/[^A-Za-z0-9]/g, '').slice(-24), kind: 'agent', label: clip(oneLine(String(r.title || 'helper').replace(/\s*\(@\w+ subagent\)$/, '')), 90), type: (/\(@(\w+) subagent\)/.exec(r.title || '') || [])[1] || '', done, started: r.c, ended: done ? r.u : 0, file: `${file}@${r.id}` };
      });
    } catch { return []; } finally { db.close(); }
  },
  async hermes(x, now) {
    const [file, id] = splitId(x); const db = await openDb(file); if (!db) return [];
    try {
      const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
      if (!cols.includes('parent_session_id')) return [];
      const ended = cols.includes('ended_at') ? 'ended_at' : 'NULL', title = cols.includes('title') ? 'title' : 'NULL';
      return db.prepare(`SELECT id, ${title} AS title, started_at AS s, ${ended} AS e, (SELECT MAX(timestamp) FROM messages WHERE session_id = sessions.id) AS u FROM sessions WHERE parent_session_id = ?`).all(id).map((r) => {
        const u = Math.round((r.u || r.e || r.s || 0) * 1000); if (now - u > HOUR6) return null;
        const done = !!r.e || idleDone(now - u);
        const label = r.title || firstUser(db, "SELECT content AS t FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1", r.id) || 'helper';
        return { id: String(r.id).replace(/[^A-Za-z0-9]/g, '').slice(-24), kind: 'agent', label: clip(oneLine(label), 90), type: '', done, started: Math.round((r.s || 0) * 1000), ended: done ? u : 0, file: `${file}@${r.id}` };
      }).filter(Boolean);
    } catch { return []; } finally { db.close(); }
  },
};
export async function helpersOf(kind, file, now = Date.now()) {
  const f = HELPERS[kind]; if (!f || !file) return [];
  try { return (await f(file, now)).filter((w) => keep(w, now)).sort((a, b) => a.started - b.started).slice(-30); } catch { return []; }
}
