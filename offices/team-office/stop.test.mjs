// stop.mjs: a person stopped with nothing to answer (a quota, a rate limit, an API error) gets a menu-like card whose
// options are actions: carry on (a message typed in), or move to another runtime of the floor (team-start --restart).
// hc and team-start are stubs in a temp HOME that log how they were called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseMenu, menuInstance } from './menu.mjs';
import { stopLine, stopMenu, stopContext, menuOrStop, stopAction, RESUME_TEXT } from './stop.mjs';

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-'));
const floor = path.join(H, '.floor-a'), other = path.join(H, '.floor-b'), limits = path.join(H, 'limits.json');
fs.mkdirSync(floor); fs.mkdirSync(other);
const RUNTIMES = { 'claude-work': {}, 'claude-personal': {}, codex: {}, antigravity: {} };
fs.writeFileSync(path.join(floor, 'team.json'), JSON.stringify({ runtimes: RUNTIMES,
  accounts: [{ id: 'claude-work', name: 'Claude (work)', kind: 'claude', configDir: '~/.claude' }, { id: 'codex', name: 'Codex', kind: 'codex' }],
  personas: [{ herdrName: 'ana', runtime: 'antigravity' }, { herdrName: 'bo', runtime: 'codex' }] }));
fs.writeFileSync(path.join(floor, 'temps.json'), JSON.stringify([{ herdrName: 'ana-2', runtime: 'claude-work', temp: true }]));
// another floor calls the same Claude login "claude"
fs.writeFileSync(path.join(other, 'team.json'), JSON.stringify({ runtimes: { claude: {}, codex: {} },
  accounts: [{ id: 'claude', name: 'Claude', kind: 'claude', configDir: '~/.claude' }], personas: [{ herdrName: 'cy', runtime: 'codex' }] }));
fs.writeFileSync(limits, JSON.stringify({ asOf: Date.now(), accounts: [
  { id: 'claude-work', rows: [{ label: 'Session (5h)', pct: 100 }, { label: 'Weekly', pct: 83.4 }] },
  { id: 'claude-personal', rows: [{ label: 'Session (5h)', pct: null }, { label: 'Weekly', pct: 100 }] },
  { id: 'codex', rows: [{ label: 'Session (5h)', pct: null }, { label: 'Weekly', pct: 30 }] },
  { id: 'antigravity', rows: [{ label: 'Session (5h)', pct: 100 }, { label: 'Weekly', pct: 25.9 }] }] }));

const quota = (left) => `
  ● Reading the card and the plan.
  ⎿  Read 120 lines

⚠ Individual quota reached for Gemini 3 Pro. Resets in ${left}.
Error ID: 7f3c2a91-4b1e
────────────────────────────────────────────
>
`;
const dirs = [floor, other];

test('a quota screen gives a stop card: the warning, carry on, and every other runtime of the floor with its use', async () => {
  assert.equal(stopLine(quota('4h1m28s')), '⚠ Individual quota reached for Gemini 3 Pro. Resets in 4h1m28s.');
  const m = await menuOrStop(parseMenu(quota('4h1m28s')), quota('4h1m28s'), 'ana', dirs, limits);
  assert.ok(m && m.stop, 'a stop card');
  assert.equal(m.title, 'Stopped on Antigravity');
  assert.deepEqual(m.context, ['Individual quota reached for Gemini 3 Pro. Resets in 4h1m28s.']);
  assert.deepEqual(m.actions, ['resume', 'runtime:claude-work', 'runtime:claude-personal', 'runtime:codex']);
  assert.deepEqual(m.options, [
    '1. Tell them to carry on (after a reset, or if it was a passing error)',
    '2. Move them to Claude Code (work) now (a new conversation) · its 5-hour window is used up · 83% of its week used',
    '3. Move them to Claude Code (personal) now (a new conversation) · 100% of its week used',
    '4. Move them to Codex now (a new conversation) · 30% of its week used',
  ]);
  assert.match(m.question, /nothing to answer/);
});

test('the same stop keeps one id while its countdown runs and the use changes', async () => {
  const t = { pid: 1, created_ms: 2, address: 't9', turn: 3, status_ms: 4 };
  const a = menuInstance(t, stopMenu(quota('4h1m28s'), await stopContext('ana', dirs, limits)));
  const b = menuInstance(t, stopMenu(quota('3h59m2s'), { ...(await stopContext('ana', dirs, limits)), usage: {} }));
  assert.equal(a.id, b.id);
  const c = menuInstance(t, stopMenu('⚠ Rate limit reached. Try again later.', await stopContext('ana', dirs, limits)));
  assert.notEqual(a.id, c.id, 'another stop is another card');
});

test('a temp and another floor: their own runtime is left out; the same Claude login read under another id', async () => {
  const t = await stopMenu('API Error: 529 overloaded', await stopContext('ana-2', dirs, limits));
  assert.equal(t.title, 'Stopped on Claude Code (work)');
  assert.ok(!t.actions.includes('runtime:claude-work'));
  const o = stopMenu('You have hit your usage limit.', await stopContext('cy', [other, floor], limits));
  assert.deepEqual(o.actions, ['resume', 'runtime:claude']);
  assert.match(o.options[1], /Claude Code now .*5-hour window is used up · 83% of its week used/);
});

test('a normal screen gives no stop card; a real menu stays the menu', async () => {
  const idle = '● Done: the PR is open.\n\n────────────────────────\n>\n';
  assert.equal(stopLine(idle), '');
  assert.equal(stopMenu(idle, await stopContext('ana', dirs, limits)), null);
  assert.equal(await menuOrStop(parseMenu(idle), idle, 'ana', dirs, limits), null);
  const menu = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n';
  const m = await menuOrStop(parseMenu(menu), menu, 'ana', dirs, limits);
  assert.ok(m && !m.stop && m.options[0] === '1. Yes');
});

// a temp HOME with hc and team-start that log their arguments
function home({ agy = false, failStart = false } = {}) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-home-')), bin = path.join(h, '.local', 'bin'), log = path.join(h, 'calls.log');
  fs.mkdirSync(bin, { recursive: true });
  const sh = (body) => `#!/bin/sh\nprintf '%s\\n' "$(basename "$0") $*" >> "${log}"\n${body}\n`;
  fs.writeFileSync(path.join(bin, 'hc'), sh(`[ "$1" = get ] && echo '{"state":"live","argv":["${agy ? 'agy' : 'codex'}"],"status":{"state":"working"}}'\nexit 0`), { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'team-start'), sh(failStart ? 'echo "unknown runtime" >&2; exit 2' : 'echo restarted; exit 0'), { mode: 0o755 });
  return { h, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
}

test('answering "carry on" types the message to them (forced: nothing on screen takes it as an answer)', async () => {
  const { h, calls } = home();
  assert.deepEqual(await stopAction('ana', 'resume', { home: h }), { ok: true });
  assert.deepEqual(calls(), [`hc send --json --force ana -- ${RESUME_TEXT}`, 'hc get --json ana']);
  const g = home({ agy: true });
  assert.deepEqual(await stopAction('ana', 'resume', { home: g.h }), { ok: true });
  assert.equal(g.calls().at(-1), 'hc keys ana alt+m', 'Antigravity: its own send-now key');
});

test('answering a runtime runs team-start <name> --runtime X --restart', async () => {
  const { h, calls } = home();
  assert.deepEqual(await stopAction('ana', 'runtime:codex', { home: h }), { ok: true, runtime: 'codex' });
  assert.deepEqual(calls(), ['team-start ana --runtime codex --restart']);
  const f = home({ failStart: true });
  assert.deepEqual(await stopAction('ana', 'runtime:pi', { home: f.h }), { ok: false, error: 'unknown runtime' });
  const n = home();
  assert.equal((await stopAction('ana', 'runtime:--evil;rm', { home: n.h })).ok, false);
  assert.equal((await stopAction('ana', 'shutdown', { home: n.h })).ok, false);
  assert.deepEqual(n.calls(), [], 'nothing runs for an unknown action');
});

test('a runtime whose account is signed out or broken is not offered', async () => {
  const lim = path.join(H, 'limits-out.json');
  fs.writeFileSync(lim, JSON.stringify({ asOf: Date.now(), accounts: [
    { id: 'claude-work', state: 'ok', rows: [{ label: 'Weekly', pct: 50 }] },
    { id: 'claude-personal', state: 'logout', rows: [] },
    { id: 'codex', state: 'error', rows: [] }] }));
  const m = await menuOrStop(parseMenu(quota('1h')), quota('1h'), 'ana', dirs, lim);
  assert.deepEqual(m.actions, ['resume', 'runtime:claude-work']);
});

