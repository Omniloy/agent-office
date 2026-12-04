// roomcost.mjs: the wall clock's numbers. A fake home with a floor (people, a current temp, a released temp), Claude
// Code sessions on two config dirs, Codex, Antigravity and opencode sessions, and calls today, earlier this week,
// earlier this month and before the month; then what lands where.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanRoom, windowsOf, namedIn, underFloor, activeMs, floorPeople } from './roomcost.mjs';
import { costOf } from './tokens.mjs';

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'roomcost-'));
const NOW = new Date(2026, 11, 9, 15, 0).getTime(); // Wednesday 9 Dec 2026, 15:00 local
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const iso = (ms) => new Date(ms).toISOString();
const jl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); fs.utimesSync(f, NOW / 1000, NOW / 1000); };
const TEAM = path.join(H, '.omniloy-misc'), FOLDER = TEAM.replace(/[^A-Za-z0-9]/g, '-');
const U = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const ONE = costOf('claude-opus-5-5', { input: 1000, output: 100 }); // one call's price
let n = 0;
const ans = (t, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: iso(t), message: { id: `m${n++}`, model, role: 'assistant', content: [], usage: U } });
const claude = (setting, intro, calls) => jl([...(setting ? [{ type: 'agent-setting', agentSetting: setting }] : []), { type: 'user', timestamp: iso(calls[0]), message: { role: 'user', content: intro } }, ...calls.map((t) => ans(t))]);

write(path.join(TEAM, 'team.json'), JSON.stringify({ personas: [{ slug: 'gonzalo-dev', herdrName: 'gonzalo', name: 'Gonzalo P' }, { slug: 'ines-product', herdrName: 'ines', name: 'Ines C' }],
  accounts: [{ id: 'personal', kind: 'claude', configDir: '~/.claude-personal' }] }));
write(path.join(TEAM, 'temps.json'), JSON.stringify([{ herdrName: 'gonzalo6', agentSlug: 'gonzalo-dev', name: 'Gonzalo 6 (temp)', temp: true, of: 'gonzalo' }]));
write(path.join(TEAM, 'temps-log.jsonl'), jl([{ herdrName: 'gonzalo2', agentSlug: 'gonzalo-dev', name: 'Gonzalo 2 (temp)', of: 'gonzalo', releasedAt: '2026-12-08T10:00:00' }]));
// another floor whose folder starts like this one's: never counted here
write(path.join(H, '.omniloy-misc-lab', 'team.json'), '{}');

const P1 = path.join(H, '.claude', 'projects', FOLDER), P2 = path.join(H, '.claude-personal', 'projects', FOLDER);
// gonzalo: today 10:00, 10:03, 10:20 (active 3 min), Monday, the 3rd (month only), 30 Nov (out of every window)
write(path.join(P1, 'g1.jsonl'), claude('gonzalo-dev', 'Your Herdr name is `gonzalo`. Start your shift.', [at(9, 10), at(9, 10, 3), at(9, 10, 20), at(7, 9), at(3, 9), new Date(2026, 10, 30, 12).getTime()]));
// his helper, today at 10:01
write(path.join(P1, 'g1', 'subagents', 'agent-a1.jsonl'), jl([ans(at(9, 10, 1))]));
// a temp started by hand: "You are gonzalo6, a copy…" comes before the persona's own context naming gonzalo
write(path.join(P2, 't6.jsonl'), claude('gonzalo-dev', 'You are gonzalo6, a copy of Gonzalo. Later: Herdr name is `gonzalo`.', [at(9, 11), at(9, 11, 2)]));
// a released temp's session (team-temp kickoff), on Tuesday
write(path.join(P2, 't2.jsonl'), claude('gonzalo-dev', 'You are a TEMP. Your Herdr name is `gonzalo2` (use it).', [at(8, 14)]));
// ines in a subfolder of the floor, on the personal account
write(path.join(H, '.claude-personal', 'projects', `${FOLDER}-work-repo`, 'i1.jsonl'), claude('ines-product', 'hello', [at(9, 8)]));
// ines started somewhere else: found by her agentSetting
write(path.join(H, '.claude', 'projects', '-elsewhere', 'i2.jsonl'), claude('ines-product', 'hi', [at(9, 9)]));
// someone else's session somewhere else, and one in the other floor's folder: not this floor's
write(path.join(H, '.claude', 'projects', '-elsewhere', 'x.jsonl'), claude('', 'Your Herdr name is `gonzalo`', [at(9, 9)]));
write(path.join(H, '.claude', 'projects', `${FOLDER}-lab`, 'y.jsonl'), claude('lab-person', 'hi', [at(9, 9)]));
// by hand in the floor's folder, naming nobody: "other"
write(path.join(P1, 'h.jsonl'), claude('', 'look at this', [at(9, 12)]));
// Codex: gonzalo6 named on its first message; an unnamed exec in the floor's folder ("other"); one elsewhere (ignored)
const cx = (cwd, first, tot) => jl([{ type: 'session_meta', timestamp: iso(at(8, 9)), payload: { cwd, originator: 'codex_cli_rs' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: first }] } },
  { type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }, { type: 'event_msg', timestamp: iso(at(9, 13)), payload: { type: 'token_count', info: { total_token_usage: tot } } }]);
const CXD = path.join(H, '.codex', 'sessions', '2026', '12', '08');
write(path.join(CXD, 'rollout-a.jsonl'), cx('/somewhere', 'Your Herdr name is `gonzalo6`.', { input_tokens: 1_000_000, cached_input_tokens: 0, output_tokens: 0 }));
write(path.join(CXD, 'rollout-b.jsonl'), cx(TEAM, 'run the checks', { input_tokens: 1_000_000, cached_input_tokens: 0, output_tokens: 0 }));
write(path.join(CXD, 'rollout-c.jsonl'), cx('/somewhere', 'not ours', { input_tokens: 1_000_000, cached_input_tokens: 0, output_tokens: 0 }));
// Antigravity: one named conversation, one not (every folder shares the directory: not counted)
const agy = (first) => jl([{ type: 'USER_INPUT', source: 'USER', content: `<USER_REQUEST>${first}</USER_REQUEST>`, created_at: iso(at(9, 14)) }, { type: 'PLANNER_RESPONSE', step_index: 1, model: 'gemini-4-neon-high', input_tokens: 1_000_000, output_tokens: 0, cache_read_tokens: 0, created_at: iso(at(9, 14)) }]);
write(path.join(H, '.gemini', 'antigravity-cli', 'brain', 'c1', '.system_generated', 'logs', 'transcript_full.jsonl'), agy('Your Herdr name is `gonzalo6`.'));
write(path.join(H, '.gemini', 'antigravity-cli', 'brain', 'c2', '.system_generated', 'logs', 'transcript_full.jsonl'), agy('something else'));
// a model with no known price, today, for ines
write(path.join(P1, 'i3.jsonl'), jl([{ type: 'agent-setting', agentSetting: 'ines-product' }, { type: 'assistant', timestamp: iso(at(9, 7)), message: { id: 'z1', model: 'some-new-model', usage: U } }]));
// opencode: a session in the floor's folder naming ines, with opencode's own cost
{
  const { DatabaseSync } = await import('node:sqlite');
  const f = path.join(H, '.local', 'share', 'opencode', 'opencode.db'); fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new DatabaseSync(f);
  db.exec('CREATE TABLE session (id TEXT, directory TEXT, parent_id TEXT, time_updated INTEGER); CREATE TABLE message (id TEXT, session_id TEXT, data TEXT); CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);');
  db.prepare('INSERT INTO session VALUES (?, ?, NULL, ?)').run('s1', TEAM, at(9, 6));
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('m1', 's1', JSON.stringify({ role: 'user' }));
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p1', 'm1', 's1', JSON.stringify({ type: 'text', text: 'Your Herdr name is `ines`.' }), at(9, 6));
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('m2', 's1', JSON.stringify({ role: 'assistant', modelID: 'x', time: { created: at(9, 6) }, tokens: { input: 10, output: 1, cache: { read: 0, write: 0 } }, cost: 0.5 }));
  db.close();
}

test('windows: today, the week from Monday, the month from the 1st', () => {
  const w = windowsOf(NOW);
  assert.equal(w.today, at(9, 0)); assert.equal(w.week, at(7, 0)); assert.equal(w.month, at(1, 0));
  const sun = windowsOf(new Date(2026, 11, 6, 12).getTime()); assert.equal(sun.week, new Date(2026, 10, 30).getTime(), 'a Sunday belongs to the week that began on Monday');
});

test('names and folders', () => {
  const people = new Map([['gonzalo', {}], ['gonzalo6', {}]]);
  assert.equal(namedIn('You are gonzalo6, a copy… Herdr name is `gonzalo`', people), 'gonzalo6', 'whichever comes first');
  assert.equal(namedIn('Herdr name is `stranger` then Herdr name is `gonzalo`', people), 'gonzalo', 'only people of the floor');
  assert.equal(namedIn('nothing here', people), '');
  assert.ok(underFloor('-h--omniloy-misc', '-h--omniloy-misc') && underFloor('-h--omniloy-misc-work', '-h--omniloy-misc'));
  assert.ok(!underFloor('-h--omniloy-misc-lab-x', '-h--omniloy-misc', ['-h--omniloy-misc-lab']), 'another floor that starts the same');
  assert.ok(!underFloor('-h--omniloy-miscx', '-h--omniloy-misc'));
  assert.equal(activeMs([at(9, 10), at(9, 10, 3), at(9, 10, 20)]), 3 * 60_000, 'a gap over 5 min is not active');
});

test('people: personas, current temps and released temps', async () => {
  const { people } = await floorPeople(TEAM);
  assert.deepEqual([...people.keys()], ['gonzalo', 'ines', 'gonzalo6', 'gonzalo2']);
  assert.equal(people.get('gonzalo2').released, true); assert.equal(people.get('gonzalo6').released, false);
});

test('every session of the floor, by person and window, on every Claude account and CLI', async () => {
  const r = await scanRoom({ teamDir: TEAM, now: NOW, home: H, otherFloors: [path.join(H, '.omniloy-misc-lab')] });
  assert.deepEqual(r.errors, []);
  const by = Object.fromEntries(r.people.map((p) => [p.herdrName, p]));
  // gonzalo: today 3 calls + helper, Monday, the 3rd; 30 Nov left out
  assert.equal(by.gonzalo.today.calls, 4); assert.equal(by.gonzalo.week.calls, 5); assert.equal(by.gonzalo.month.calls, 6);
  near(by.gonzalo.month.cost, 6 * ONE, 'gonzalo month');
  assert.equal(by.gonzalo.activeTodayMs, 3 * 60_000, '10:00 to 10:03 with the helper at 10:01; 10:20 stands alone');
  // gonzalo6: Claude today (2 calls), Codex on its first message, Antigravity named
  assert.deepEqual(by.gonzalo6.clis.sort(), ['agy', 'claude', 'codex']);
  near(by.gonzalo6.today.cost, 2 * ONE + 4 + 3, 'Claude + 1M gpt-6.2-sol input (a 1M prompt pays the long price, $4) + 1M gemini-4-neon input ($3)');
  near(by.gonzalo6.today.apiEquiv, by.gonzalo6.today.cost, 'all API-price equivalent');
  // the released temp: this week, not today
  assert.equal(by.gonzalo2.today.calls, 0); assert.equal(by.gonzalo2.week.calls, 1); assert.equal(by.gonzalo2.released, true);
  // ines: subfolder (personal account), elsewhere by agentSetting, an unpriced call, opencode's own cost
  assert.equal(by.ines.today.calls, 4); assert.equal(by.ines.today.unpriced, 1);
  near(by.ines.today.cost, 2 * ONE + 0.5, 'two priced Claude calls + opencode recorded $0.50');
  near(by.ines.today.recorded, 0.5, 'opencode recorded');
  // the floor's folder, naming nobody: the hand-run Claude session and the codex exec
  assert.equal(by[''].today.calls, 2); near(by[''].today.cost, ONE + 4, 'other');
  // the room: everything above, nothing from elsewhere, the other floor or the unnamed Antigravity conversation
  near(r.room.today.cost, by.gonzalo.today.cost + by.gonzalo6.today.cost + by.ines.today.cost + by[''].today.cost, 'room today');
  near(r.room.month.cost, by.gonzalo.month.cost + by.gonzalo6.month.cost + by.gonzalo2.month.cost + by.ines.month.cost + by[''].month.cost, 'room month');
  assert.equal(r.room.today.unpriced, 1);
});

test('a second count reads only what was added', async () => {
  const f = path.join(P1, 'g1.jsonl');
  fs.appendFileSync(f, jl([ans(at(9, 14, 30))])); fs.utimesSync(f, NOW / 1000, NOW / 1000);
  const r = await scanRoom({ teamDir: TEAM, now: NOW, home: H });
  const g = r.people.find((p) => p.herdrName === 'gonzalo');
  assert.equal(g.today.calls, 5); near(g.month.cost, 7 * ONE, 'one more call');
});

test('the panel: API-price equivalent said, missing numbers never invented', async () => {
  const { clockHtml, money } = await import('./public/js/clockcost.js');
  assert.match(money({ cost: 0, calls: 3, unpriced: 3 }), /price unknown/);
  assert.match(money({ cost: 0, calls: 0, unpriced: 0 }), /—/);
  assert.match(money({ cost: 1.5, calls: 3, unpriced: 1 }), /\$1\.50[\s\S]*\+1 unpriced/);
  const b = { cost: 2, calls: 2, unpriced: 0 }, w = windowsOf(NOW);
  const html = clockHtml({ windows: w, room: { today: b, week: b, month: b }, clis: ['claude', 'opencode'], apiEquiv: ['claude', 'codex', 'agy'], pricesAsOf: '2026-12-04', asOf: NOW, files: 3,
    people: [{ herdrName: 'a', name: 'A', online: true, status: 'working', shiftSince: NOW - 3_600_000, session: null, today: b, week: b, month: b, activeTodayMs: 60_000, clis: ['claude'] },
      { herdrName: 'b', name: 'B', online: true, session: { pending: true }, today: b, week: b, month: b, activeTodayMs: null, clis: [] },
      { herdrName: '', gone: true, today: b, week: b, month: b, clis: ['codex'] }] }, NOW);
  assert.match(html, /API-price equivalent\.<\/b> Claude Code, Codex/);
  assert.match(html, /opencode: the cost the CLI recorded/);
  assert.match(html, /not recorded/, 'a live person whose log was not found');
  assert.match(html, /counting…/);
  assert.match(html, /1 h/); assert.match(html, /Other sessions in this floor&#39;s folder/);
  assert.equal(clockHtml(null), '<div class="cc-msg">Counting…</div>');
});
