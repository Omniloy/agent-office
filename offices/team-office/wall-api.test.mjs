// The wall board of a jobs floor (wall-api.mjs): the tracked board by status, and how seldom the board tool is asked.
// A made-up board tool and a made-up clock: nothing is run and no network is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { assemble, createWall, CARDS_TTL, COLUMNS_TTL, RETRY, DONE_SHOWN } from './wall-api.mjs';

const BOARD = { id: 7, name: 'Shop product board', type: 'kanban', columns: [
  { name: 'Backlog', statuses: [] },
  { name: 'To Do', statuses: [{ name: 'Ready for development', category: 'new' }, { name: 'Later', category: 'new' }, { name: 'Next', category: 'new' }] },
  { name: 'In Progress', statuses: [{ name: 'Stg', category: 'indeterminate' }, { name: 'In Progress', category: 'indeterminate' }, { name: 'Dev', category: 'indeterminate' }] },
  { name: 'Prod', statuses: [{ name: 'Released', category: 'done' }, { name: 'Rejected', category: 'done' }] },
] };
const OPEN = [['SHOP-1', 'Later'], ['SHOP-2', 'Stg'], ['SHOP-3', 'Dev'], ['SHOP-4', 'Later'], ['SHOP-5', 'Next'], ['SHOP-6', 'Odd status']];
const line = ([k, st]) => `${k}\t${st}\tFeature\t\tThe card ${k}`;
const TEAM = { mode: 'jobs', jira: { site: 'https://jira.example' }, projects: [{ id: 'shop', name: 'Shop', jiraProject: 'SHOP', productBoard: 7, devBoard: 8 }] };

function setup({ team = TEAM } = {}) {
  const calls = [], t = { now: 1_000_000, down: '' };
  const run = async (tool, args) => {
    calls.push(args.join(' '));
    if (t.down) return { ok: false, stdout: '', stderr: t.down };
    if (args[0] === 'board' && args.length === 2) return { ok: true, stdout: JSON.stringify(BOARD), stderr: '' };
    if (args[2] === 'cards' && args[3].startsWith('statusCategory != Done')) return { ok: true, stdout: `total\t${OPEN.length}\n${OPEN.map(line).join('\n')}\n`, stderr: '' };
    if (args[2] === 'cards') return { ok: true, stdout: `total\t40\n${Array.from({ length: Number(args[4]) }, (_, i) => line([`SHOP-${200 - i}`, 'Released'])).join('\n')}\n`, stderr: '' };
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };
  const wall = createWall({ teamDir: mkdtempSync(path.join(os.tmpdir(), 'wall-')), jiraTool: 'team-jira', boardTool: 'team-board', run, urlOf: (tm, k) => `${tm.jira.site}/browse/${k}`, now: () => t.now });
  return { wall, calls, t, team };
}
const names = (d) => d.columns.map((c) => c.name);

test('a Jira board: its columns in its order, one per status where a column holds several, each card under its status', async () => {
  const { wall, team } = setup(), d = await wall.read(team);
  assert.equal(d.mode, 'jobs'); assert.equal(d.error, ''); assert.equal(d.stale, false);
  assert.deepEqual(names(d), ['Later', 'Next', 'Dev', 'Stg', 'Prod']); // no Backlog (nothing mapped), no status without cards in a split column
  assert.deepEqual(d.columns.map((c) => c.group), ['To Do', 'To Do', 'In Progress', 'In Progress', '']);
  assert.deepEqual(d.columns[0].cards.map((c) => c.key), ['SHOP-1', 'SHOP-4']);
  assert.deepEqual(d.columns[3].cards.map((c) => c.key), ['SHOP-2']);
  assert.equal(d.columns[0].cards[0].url, 'https://jira.example/browse/SHOP-1');
  assert.ok(!d.columns.some((c) => c.cards.some((k) => k.key === 'SHOP-6'))); // a status the board maps to no column is not on the board
  const prod = d.columns[4]; assert.equal(prod.done, true); assert.equal(prod.total, 40); assert.equal(prod.cards.length, DONE_SHOWN); assert.equal(prod.cards[0].key, 'SHOP-200');
  assert.deepEqual(d.board, { project: 'shop', name: 'Shop', key: 'SHOP', source: 'jira', view: 'product', views: [{ id: 'product', label: 'Product' }, { id: 'dev', label: 'Dev' }], title: 'Shop product board' });
});

test('many polls ask the board tool once: the columns are kept six hours, the cards two minutes', async () => {
  const { wall, calls, t, team } = setup();
  await Promise.all(Array.from({ length: 5 }, () => wall.read(team))); // five pages at once
  for (let i = 0; i < 20; i++) { t.now += 5000; await wall.read(team); } // and 100 seconds of polls
  assert.deepEqual(calls.map((c) => c.split(' ').slice(0, 3).join(' ')).sort(), ['board 7', 'board 7 cards', 'board 7 cards']); // the columns, the open cards, the last finished ones
  t.now += CARDS_TTL; await wall.read(team);
  assert.equal(calls.filter((c) => c === 'board 7').length, 1); // the columns are not asked for again
  assert.equal(calls.length, 5);
  t.now += COLUMNS_TTL; await wall.read(team);
  assert.equal(calls.filter((c) => c === 'board 7').length, 2);
});

test('the board cannot be read: the last good one stays with its time and the reason, and is not asked again for a minute', async () => {
  const { wall, calls, t, team } = setup(), good = await wall.read(team);
  t.down = 'HTTP 503: Jira is down'; t.now += CARDS_TTL + 1;
  const d = await wall.read(team);
  assert.equal(d.stale, true); assert.match(d.error, /Jira could not be read: HTTP 503: Jira is down/);
  assert.equal(d.at, good.at); assert.deepEqual(names(d), names(good)); assert.equal(d.columns[0].cards.length, 2);
  const n = calls.length; t.now += RETRY - 1000; await wall.read(team); await wall.read(team);
  assert.equal(calls.length, n);
  t.down = ''; t.now += 2000;
  const back = await wall.read(team);
  assert.equal(back.stale, false); assert.equal(back.error, ''); assert.ok(back.at > good.at);
});

test('never read and it fails: one plain line saying why, no columns, and the other boards still offered', async () => {
  const { wall, t, team } = setup(); t.down = 'HTTP 401: token expired';
  const d = await wall.read(team);
  assert.deepEqual(d.columns, []); assert.equal(d.stale, false); assert.equal(d.at, 0);
  assert.match(d.error, /Jira could not be read: HTTP 401: token expired/);
  assert.deepEqual(d.choices.map((c) => c.project), ['shop', 'jobs']);
});

test('a classic floor has no wall by status', async () => {
  const { wall, calls } = setup();
  assert.deepEqual(await wall.read({ ...TEAM, mode: undefined }), { mode: '', columns: null });
  assert.equal(calls.length, 0);
});

test('which board: the one asked for, else team.json wall, else the first project with a board; a floor with none shows its jobs', async () => {
  const two = { ...TEAM, projects: [{ id: 'old', name: 'Old', jiraProject: 'OLD', productBoard: 3 }, ...TEAM.projects] };
  let s = setup({ team: two }); assert.equal((await s.wall.read(two)).board.project, 'old');
  s = setup(); assert.equal((await s.wall.read({ ...two, wall: { project: 'shop', view: 'dev' } })).board.view, 'dev');
  s = setup(); const asked = await s.wall.read(two, { project: 'SHOP', view: 'dev' }); assert.equal(asked.board.project, 'shop'); assert.ok(s.calls.includes('board 8'));
  s = setup(); const none = await s.wall.read({ mode: 'jobs', projects: [] });
  assert.equal(none.board.source, 'jobs'); assert.deepEqual(none.columns, []); assert.match(none.error, /no board yet \(no jobs\.db\)/); assert.equal(s.calls.length, 0);
});

test('a column with one status keeps the board column\'s name; statuses inside one column follow the flow', () => {
  const cols = [{ name: 'Doing', statuses: [{ name: 'In Progress', category: 'indeterminate' }] }, { name: 'Mixed', statuses: [{ name: 'Stg', category: 'indeterminate' }, { name: 'Zeta', category: 'new' }, { name: 'Later', category: 'new' }, { name: 'Passed', category: 'done' }] }];
  const open = [{ key: 'A-1', status: 'in progress' }, { key: 'A-2', status: 'Stg' }, { key: 'A-3', status: 'Zeta' }, { key: 'A-4', status: 'Later' }];
  const out = assemble(cols, open, new Map([[1, { total: 9, cards: [{ key: 'A-9', status: 'Passed' }] }]]));
  assert.deepEqual(out.map((c) => [c.name, c.group, c.total]), [['Doing', '', 1], ['Later', 'Mixed', 1], ['Stg', 'Mixed', 1], ['Zeta', 'Mixed', 1], ['Passed', 'Mixed', 9]]);
  assert.deepEqual(assemble([{ name: 'To Do', statuses: [{ name: 'A', category: 'new' }, { name: 'B', category: 'new' }] }], []).map((c) => [c.name, c.total]), [['To Do', 0]]); // nothing in it: the column itself, empty
});

test('the reader\'s own cards come first in every column, then the ones they review, then the rest in the board\'s order', async () => {
  const calls = [], roles = { 'SHOP-4': 'assignee', 'SHOP-9': 'reviewer', 'SHOP-8': 'assignee', 'SHOP-198': 'reviewer' };
  const open = [['SHOP-1', 'Later'], ['SHOP-9', 'Later'], ['SHOP-7', 'Later'], ['SHOP-4', 'Later'], ['SHOP-8', 'Later'], ['SHOP-5', 'Next']];
  const mine = ([k, st]) => `${k}\t${st}\tFeature\tapi\t${roles[k] || ''}\tThe card ${k}`;
  const run = async (tool, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'board' && args.length === 2) return { ok: true, stdout: JSON.stringify({ ...BOARD, me: '712020:ab-12', review: ['customfield_20001', 'bad field'] }), stderr: '' };
    if (args[2] === 'cards' && args[3].startsWith('statusCategory != Done')) return { ok: true, stdout: `total\t${open.length}\n${open.map(mine).join('\n')}\n`, stderr: '' };
    if (args[2] === 'cards') return { ok: true, stdout: `total\t40\n${Array.from({ length: Number(args[4]) }, (_, i) => mine([`SHOP-${200 - i}`, 'Released'])).join('\n')}\n`, stderr: '' };
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };
  const wall = createWall({ teamDir: mkdtempSync(path.join(os.tmpdir(), 'wall-')), jiraTool: 'team-jira', boardTool: 'team-board', run, urlOf: () => '', now: () => 1_000_000 });
  const d = await wall.read(TEAM);
  assert.ok(calls.some((c) => c.startsWith('board 7 cards statusCategory != Done') && c.endsWith('--mine 712020:ab-12 --review customfield_20001')), calls.join(' | ')); // asked as the reader, only with a field id that is one
  const later = d.columns.find((c) => c.name === 'Later');
  assert.deepEqual(later.cards.map((c) => [c.key, c.mine]), [['SHOP-4', 'assignee'], ['SHOP-8', 'assignee'], ['SHOP-9', 'reviewer'], ['SHOP-1', ''], ['SHOP-7', '']]);
  assert.equal(later.cards[0].title, 'The card SHOP-4'); // the mark is not read as part of the title
  const prod = d.columns.find((c) => c.done); assert.equal(prod.cards[0].key, 'SHOP-198'); assert.equal(prod.cards[1].key, 'SHOP-200');
});

test('a Jira tool that does not say who reads still gives the board, in the board\'s order and with no marks', async () => {
  const s = setup(); const d = await s.wall.read(TEAM);
  assert.ok(!s.calls.some((c) => c.includes('--mine')));
  assert.deepEqual(d.columns[0].cards.map((c) => [c.key, c.mine]), [['SHOP-1', ''], ['SHOP-4', '']]);
});
