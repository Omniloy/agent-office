// Stopped with nothing to answer: Herdr says "error" or "blocked" and the room says they need you, but the screen ends
// on a warning, not a menu (a usage quota, a rate limit, an API error, on any CLI). The owner gets a menu-like card
// anyway (stopMenu): the warning as its context, and options that are actions, not keys: tell them to carry on, or move
// them now to another runtime of their floor (team-start --restart: a new conversation; their handover and memory carry
// the work), each labelled with that account's use from the Limits tab (limits.json) when it is known.
// It goes everywhere a terminal menu goes (chat card, For you, the phone) and is answered through the same
// /api/requests/answer; answerMenu (server.mjs) sees `actions` and runs stopAction instead of pressing a digit.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { maskSecrets } from './menu.mjs';
import { cliOf } from './convo.mjs';

export const STOP = /(quota|usage limit|rate.?limit|limit reached|limits? (?:will )?reset|resets? (?:in|at)\b|overloaded|Error ID|^(?:⚠|✗|error[:!]))/i;
export const RESUME_TEXT = 'Carry on where you stopped.';
const RT_NAME = { claude: 'Claude Code', 'claude-work': 'Claude Code (work)', 'claude-personal': 'Claude Code (personal)', codex: 'Codex', antigravity: 'Antigravity', opencode: 'opencode', pi: 'pi', hermes: 'Hermes' };
const readJson = async (f, dflt) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return dflt; } };

// The warning a stopped screen ends on: the last matching line among its last 12 (an "Error ID: …" line is only the
// footer of the real message above it). '' when there is none.
export function stopLine(screen) {
  const lines = String(screen || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^[─━╌-]{10,}/.test(l) && !l.startsWith('[hc] '));
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) if (STOP.test(lines[i]) && !/^Error ID/i.test(lines[i])) return lines[i];
  return '';
}

// Where they stand: the runtime they are on, the floor's other runtimes with a readable name and that account's use.
// dirs: the team folders to look in, their own floor first. limits: the Limits tab's limits.json.
export async function stopContext(name, dirs, limitsFile) {
  let current = '', runtimes = [], names = {};
  const keyOf = new Map(); // account id -> its config folder: the same Claude login may be "claude" on one floor and "claude-work" on another
  for (const dir of dirs.filter(Boolean)) {
    const team = await readJson(path.join(dir, 'team.json'), null); if (!team) continue;
    for (const a of team.accounts || []) { if (a && a.id) { const k = a.configDir || a.home || ''; if (k && !keyOf.has(a.id)) keyOf.set(a.id, k); } }
    if (runtimes.length) continue;
    const temps = await readJson(path.join(dir, 'temps.json'), []);
    const p = [...(team.personas || []), ...(Array.isArray(temps) ? temps : [])].find((x) => x && x.herdrName === name);
    if (!p) continue;
    current = p.runtime || ''; runtimes = Object.keys(team.runtimes || {});
    for (const a of team.accounts || []) if (a && a.id) names[a.id] = a.name;
  }
  const lim = await readJson(limitsFile, { accounts: [] }), acc = (lim && lim.accounts) || [];
  const usage = {};
  for (const rt of runtimes) {
    let a = acc.find((x) => x.id === rt);
    if (!a && keyOf.get(rt)) a = acc.find((x) => x.id !== rt && keyOf.get(x.id) === keyOf.get(rt));
    if (!a) continue;
    const row = (l) => (a.rows || []).find((r) => r.label === l);
    const wk = row('Weekly'), s5 = row('Session (5h)');
    usage[rt] = { weekly: wk && wk.pct != null ? Math.round(wk.pct) : null, windowFull: !!(s5 && s5.pct != null && s5.pct >= 100), unusable: ['logout', 'error'].includes(a.state) };
  }
  return { current, runtimes, names, usage };
}

const rtName = (rt, names) => RT_NAME[rt] || (names && names[rt]) || rt;
// The card: null when the screen does not end on a stop. `sig` is what makes it the same card while the same stop stays
// on screen (menuInstance uses it for the id): no digits (a "Resets in 4h1m28s" countdown), no usage numbers.
export function stopMenu(screen, ctx = {}) {
  const warn = stopLine(screen); if (!warn) return null;
  const { current = '', runtimes = [], names = {}, usage = {} } = ctx;
  const options = ['1. Tell them to carry on (after a reset, or if it was a passing error)'], actions = ['resume'];
  for (const rt of runtimes.filter((r) => r !== current && !(usage[r] || {}).unusable).slice(0, 8)) { // not signed in or broken: not offered
    const u = usage[rt] || {};
    options.push(`${options.length + 1}. Move them to ${rtName(rt, names)} now (a new conversation)${u.windowFull ? ' · its 5-hour window is used up' : ''}${u.weekly != null ? ` · ${u.weekly}% of its week used` : ''}`);
    actions.push(`runtime:${rt}`);
  }
  const title = `Stopped on ${current ? rtName(current, names) : 'their CLI'}`, detail = maskSecrets(warn.replace(/^[⚠✗]\s*/, '').slice(0, 300));
  const sig = crypto.createHash('sha1').update(JSON.stringify([title, detail.replace(/\d+/g, '#'), actions])).digest('hex').slice(0, 12);
  return { question: 'There is nothing to answer in their terminal. What should happen?', title, context: [detail], options, actions, stop: true, sig };
}

// A blocked screen's card: the menu on it, else a stop card.
export async function menuOrStop(parsed, screen, name, dirs, limitsFile) {
  if (parsed) return parsed;
  if (!stopLine(screen)) return null;
  return stopMenu(screen, await stopContext(name, dirs, limitsFile));
}

// What an answer does. resume: their message is typed in (--force: Herdr counts a stop as blocked, and nothing on screen
// would take the text as an answer), and agy's own "send now" key is pressed if it holds it; runtime:<id>: team-start
// moves them there now. Returns { ok, error?, runtime? }.
export async function stopAction(name, action, { home = os.homedir(), env = process.env } = {}) {
  const bin = (n) => path.join(home, '.local', 'bin', n);
  const run = (cmd, args, timeout) => new Promise((resolve) => execFile(cmd, args, { timeout, maxBuffer: 4e6, env }, (err, out, e) => resolve({ ok: !err, out: String(out || ''), err: String(e || (err && err.message) || '').trim() })));
  if (action === 'resume') {
    const r = await run(bin('hc'), ['send', '--json', '--force', name, '--', RESUME_TEXT], 120_000);
    if (!r.ok) return { ok: false, error: r.err.split('\n').pop() || 'could not reach them' };
    const g = await run(bin('hc'), ['get', '--json', name], 10_000);
    let t = null; try { t = JSON.parse(g.out.trim().split('\n').pop()); } catch { /* not running */ }
    if (t && cliOf(t) === 'agy') { await new Promise((r2) => setTimeout(r2, 1500)); await run(bin('hc'), ['keys', name, 'alt+m'], 10_000); }
    return { ok: true };
  }
  const m = /^runtime:([A-Za-z0-9][A-Za-z0-9._-]{0,59})$/.exec(String(action || ''));
  if (!m) return { ok: false, error: 'unknown action' };
  const r = await run(bin('team-start'), [name, '--runtime', m[1], '--restart'], 300_000);
  return r.ok ? { ok: true, runtime: m[1] } : { ok: false, error: (r.err || r.out).trim().split('\n').pop() || 'team-start failed' };
}
