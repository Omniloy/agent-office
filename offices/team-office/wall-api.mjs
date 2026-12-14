// The wall board of a floor in jobs mode (docs/jobs.md, "The office"): the board the floor tracks, by status. One
// column per column of the real board, in the board's own order and under its names, each card in the column of its
// status. Nobody has a column: a jobs floor has one lead and workers that come and go, so "who holds it" says nothing.
// A classic floor keeps its board by person (server.mjs refreshJira, /api/cards): this file answers it with no columns.
//
//   GET /api/wall?project=&view=   { mode, board, choices, columns, at, stale, error }
//     board    { project, name, key, source: jira | local | jobs, view, views: [{id, label}], title }
//     choices  [{ project, name, key, source }]: the boards this floor can put on the wall
//     columns  [{ name, group, statuses, done, total, cards: [{ key, title, status, type, url, job, tone, mine }] }]
//              mine: what the person who signs in to Jira here is to the card: assignee | reviewer | ''. In every
//              column their cards come first, then the ones they review, then the rest in the board's order.
//              job: the label of the job a worker has on that card now; tone: working | waiting | approval
//     at       when the cards were last read (ms); stale: that read is the last good one, a newer one failed
//     error    '' or one plain line saying why the board could not be read
//
// Which board: the one asked for; else team.json `wall: { project, view }`; else the project most of the floor's open
// jobs have their card in; else the first project listed with a board; else the local board; else the floor's own jobs
// by state. The view is `product` unless asked otherwise (a project's `productBoard` / `devBoard` ids in team.json; a
// project with neither gets the boards Jira lists for it, under their own names).
//
// Where the columns come from:
//   jira   `team-jira board ID`: the board's columns as Jira configures them, each with the statuses mapped to it
//   local  `team-board board product|dev --json`: the local board's own columns
//   jobs   the states of a job (docs/jobs.md), for a floor that tracks no other board
// A board column that holds several statuses with cards in more than one is shown as one column per status (in the
// order of steps.mjs, then Jira's), with the board column's name over it (`group`): a board of "To Do / In Progress /
// Done" still shows what is in each status. A column of finished statuses shows the cards changed last and how many
// there are in all (`total`).
//
// How often Jira is asked: never by a poll alone. A board's columns are read once and kept 6 hours; its cards are kept
// 2 minutes, however many pages ask; a failed read is not tried again for a minute. When a read fails the last good
// board stays, marked `stale` with its time and the reason; with no good read yet there is the reason and no columns.
// The last good board is kept in memory: a restart of the office forgets it.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { STEPS } from './steps.mjs';

export const COLUMNS_TTL = 6 * 3600_000, CARDS_TTL = 120_000, LOCAL_TTL = 15_000, JOBS_TTL = 5_000, RETRY = 60_000, DONE_SHOWN = 12, OPEN_MAX = 300;
const RANK = new Map(STEPS.flatMap(([, , ss]) => ss).map((s, i) => [s, i])); // a status's place in the team's flow
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const low = (s) => String(s || '').trim().toLowerCase();

// One board as columns for the wall, from its pieces: `cols` [{name, statuses: [{name, category}]}] in the board's
// order, `open` the cards not finished, `done` Map(column index -> {total, cards}) for the finished ones.
const MINE = { assignee: 0, reviewer: 1 };
// The reader's own cards first, then the ones they review, then the rest; inside each, the order the board gave.
export const mineFirst = (cards) => cards.map((c, i) => [c, i]).sort((a, b) => (MINE[a[0].mine] ?? 2) - (MINE[b[0].mine] ?? 2) || a[1] - b[1]).map((x) => x[0]);
export function assemble(cols, open, done = new Map()) {
  const out = [];
  cols.forEach((col, i) => {
    const sts = col.statuses || [];
    if (!sts.length) return; // nothing is mapped to it (a kanban board's Backlog): it is not on the board
    const openSt = sts.filter((s) => s.category !== 'done'), doneSt = sts.filter((s) => s.category === 'done');
    if (openSt.length) {
      const by = new Map(openSt.map((s) => [low(s.name), []]));
      for (const c of open) { const l = by.get(low(c.status)); if (l) l.push(c); }
      const order = openSt.map((s, at) => ({ s, at })).sort((a, b) => (RANK.has(low(a.s.name)) ? RANK.get(low(a.s.name)) : 1000 + a.at) - (RANK.has(low(b.s.name)) ? RANK.get(low(b.s.name)) : 1000 + b.at)).map((x) => x.s);
      const used = order.filter((s) => by.get(low(s.name)).length);
      if (openSt.length === 1 || !used.length || (used.length === 1 && low(used[0].name) === low(col.name))) out.push({ name: col.name, group: '', statuses: openSt.map((s) => s.name), done: false, total: used.reduce((n, s) => n + by.get(low(s.name)).length, 0), cards: mineFirst(used.flatMap((s) => by.get(low(s.name)))) });
      else for (const s of used) out.push({ name: s.name, group: col.name, statuses: [s.name], done: false, total: by.get(low(s.name)).length, cards: mineFirst(by.get(low(s.name))) });
    }
    if (doneSt.length) {
      const d = done.get(i) || { total: 0, cards: [] };
      const name = openSt.length ? doneSt.slice(0, 2).map((s) => s.name).join(' / ') + (doneSt.length > 2 ? '…' : '') : col.name;
      out.push({ name, group: openSt.length ? col.name : '', statuses: doneSt.map((s) => s.name), done: true, total: Math.max(d.total || 0, d.cards.length), cards: mineFirst(d.cards) });
    }
  });
  return out;
}

// `team-jira board ID cards` and `team-jira search` print a card per line: key, status, type, labels, summary.
// Asked with `--mine`, a column comes before the summary: assignee | reviewer | '' (what the signed-in person is to it).
function cardLines(stdout, withMine = false) {
  let total = null; const cards = [];
  for (const line of String(stdout || '').split('\n')) {
    const [key, status, type, , ...rest] = line.split('\t');
    if (key === 'total' && /^\d+$/.test(status || '')) { total = Number(status); continue; }
    if (!KEY.test(key || '')) continue;
    const mine = withMine && rest.length > 1 ? rest.shift() : '';
    cards.push({ key, status: status || '', type: type || '', title: rest.join(' '), mine: mine === 'assignee' || mine === 'reviewer' ? mine : '' });
  }
  return { total: total == null ? cards.length : total, cards };
}
const columnsOf = (d) => (Array.isArray(d && d.columns) ? d.columns : []).map((c) => ({ name: oneLine(c && c.name), statuses: (Array.isArray(c && c.statuses) ? c.statuses : []).map((s) => ({ name: oneLine(s && s.name), category: low(s && s.category) })).filter((s) => s.name) })).filter((c) => c.name);

// node:sqlite came with Node 22.5: loaded when the jobs are first asked for (jobs-api.mjs does the same).
let sqlite = null;
const DatabaseSync = async () => (sqlite = sqlite || (await import('node:sqlite')).DatabaseSync);
const JOB_STATES = [['draft', 'Draft'], ['ready', 'Ready'], ['running', 'Running'], ['waiting', 'Waiting'], ['checking', 'Checking'], ['approval', 'Your approval']];

export function createWall({ teamDir, jiraTool, boardTool, run, urlOf = () => '', now = Date.now }) {
  const env = { ...process.env, TEAM_DIR: teamDir };
  const why = (r, fallback) => clip(oneLine(r && r.stderr) || fallback, 200);
  const boards = new Map();   // board id (a Jira board's, `local:product`, `jobs`) -> { cols, colsAt, snap, error, failedAt, flying }
  const found = new Map();    // project key -> { at, views, error }: the boards Jira lists for a project with no ids in team.json
  const slot = (id) => { if (!boards.has(id)) boards.set(id, {}); return boards.get(id); };
  const view = (b) => (b.snap ? { ...b.snap, stale: !!b.error, error: b.error || '' } : { name: '', columns: [], at: 0, stale: false, error: b.error || 'The board has not been read yet.' });
  // One read at a time per board, and none while the last one is fresh (or failed less than a minute ago).
  function kept(id, ttl, load) {
    const b = slot(id);
    if (b.flying) return b.flying;
    if ((b.snap && now() - b.snap.at < ttl && !b.error) || (b.failedAt && now() - b.failedAt < RETRY)) return Promise.resolve(view(b));
    b.flying = (async () => {
      try { b.snap = { ...(await load(b)), at: now() }; b.error = ''; b.failedAt = 0; } catch (e) { b.error = clip(oneLine(e && e.message) || 'The board could not be read.', 240); b.failedAt = now(); }
      return view(b);
    })().finally(() => { b.flying = null; });
    return b.flying;
  }

  // ---- a Jira board: its columns (kept 6 h), its open cards in the board's order, and the last finished ones per column
  const jiraBoard = (id) => kept(String(id), CARDS_TTL, async (b) => {
    if (!b.cols || now() - b.colsAt >= COLUMNS_TTL) {
      const r = await run(jiraTool, ['board', String(id)], { timeout: 25000, env });
      let d = null; if (r.ok) { try { d = JSON.parse(r.stdout); } catch { /* not the tool's answer */ } }
      const cols = d ? columnsOf(d) : [];
      if (cols.some((c) => c.statuses.length)) {
        const me = /^[\w:-]{1,128}$/.test(String(d.me || '')) ? String(d.me) : '', review = (Array.isArray(d.review) ? d.review : []).filter((f) => /^customfield_\d+$/.test(String(f))).slice(0, 8);
        b.cols = { name: oneLine(d.name), columns: cols, mine: me ? ['--mine', me, ...(review.length ? ['--review', review.join(',')] : [])] : [] }; b.colsAt = now();
      }
      else if (!b.cols) throw new Error(r.ok ? 'Jira gave no columns for this board.' : `Jira could not be read: ${why(r, 'team-jira board failed')}`);
      else b.colsAt = now() - COLUMNS_TTL + 10 * RETRY; // the columns it had still serve: asked again in ten minutes
    }
    const cols = b.cols.columns, mine = b.cols.mine || [];
    const ro = await run(jiraTool, ['board', String(id), 'cards', 'statusCategory != Done ORDER BY Rank ASC', String(OPEN_MAX), ...mine], { timeout: 40000, env });
    if (!ro.ok) throw new Error(`Jira could not be read: ${why(ro, 'team-jira board cards failed')}`);
    const open = cardLines(ro.stdout, mine.length > 0), done = new Map();
    await Promise.all(cols.map(async (col, i) => {
      const names = col.statuses.filter((s) => s.category === 'done').map((s) => `"${s.name.replace(/["\\]/g, '')}"`);
      if (!names.length) return;
      const rd = await run(jiraTool, ['board', String(id), 'cards', `status in (${names.join(', ')}) ORDER BY statusCategoryChangedDate DESC`, String(DONE_SHOWN), ...mine], { timeout: 25000, env });
      if (!rd.ok) throw new Error(`Jira could not be read: ${why(rd, 'team-jira board cards failed')}`);
      done.set(i, cardLines(rd.stdout, mine.length > 0));
    }));
    return { name: b.cols.name, columns: assemble(cols, open.cards, done), clipped: Math.max(0, open.total - open.cards.length) };
  });
  // The boards of a project whose team.json entry names none.
  async function discover(key) {
    const f = found.get(key);
    if (f && now() - f.at < (f.error ? RETRY : COLUMNS_TTL)) return f;
    const r = await run(jiraTool, ['board', key], { timeout: 25000, env });
    let list = null; if (r.ok) { try { list = JSON.parse(r.stdout).boards; } catch { /* not the tool's answer */ } }
    const views = (Array.isArray(list) ? list : []).filter((x) => x && x.id != null).map((x) => ({ id: `b${x.id}`, label: oneLine(x.name) || `Board ${x.id}`, board: x.id }));
    const next = { at: now(), views: views.length ? views : null, error: views.length ? '' : r.ok ? `Jira lists no board for project ${key}.` : `Jira could not be read: ${why(r, 'team-jira board failed')}` };
    if (!views.length && f && f.views) next.views = f.views; // the list it had still serves
    found.set(key, next); return next;
  }

  // ---- the local board: one run of the tool gives everything (no network)
  const localBoard = (v) => kept(`local:${v}`, LOCAL_TTL, async () => {
    const r = await run(boardTool, ['board', v, '--json', '--done', String(DONE_SHOWN)], { timeout: 8000, env });
    if (!r.ok) throw new Error(`The local board could not be read: ${why(r, 'team-board board failed')}`);
    let d; try { d = JSON.parse(r.stdout); } catch { throw new Error('The local board could not be read: team-board gave no JSON (an older team-board has no `board --json`).'); }
    const card = (c) => ({ key: String(c.key || ''), status: String(c.status || ''), type: String(c.type || ''), title: String(c.summary || '') });
    const done = new Map((Array.isArray(d.done) ? d.done : []).map((x) => [x.column, { total: Number(x.total) || 0, cards: (x.cards || []).map(card) }]));
    return { name: [oneLine(d.board), oneLine(d.name)].filter(Boolean).join(' · '), columns: assemble(columnsOf(d), (Array.isArray(d.open) ? d.open : []).map(card), done), clipped: 0 };
  });

  // ---- the floor's own jobs (jobs.db), read only: the wall of a floor that tracks no other board, and the mark on a
  // card a worker is on now. Never created here; without it there are no jobs.
  let jobsAt = 0, jobsRows = { open: [], done: [], doneTotal: 0, why: '' };
  async function jobs() {
    if (now() - jobsAt < JOBS_TTL) return jobsRows;
    jobsAt = now();
    const file = path.join(teamDir, 'jobs.db'); let db = null;
    try {
      if (!existsSync(file) || !statSync(file).size) { jobsRows = { open: [], done: [], doneTotal: 0, why: 'This floor has no board yet (no jobs.db): `team-jobs init` creates it.' }; return jobsRows; }
      const Db = await DatabaseSync(); db = new Db(file, { timeout: 3000 });
      const cols = 'id, label, goal, kind, state, card';
      const open = db.prepare(`SELECT ${cols} FROM jobs WHERE state IN ('draft', 'ready', 'running', 'waiting', 'checking', 'approval') ORDER BY id LIMIT 400`).all();
      const done = db.prepare(`SELECT ${cols} FROM jobs WHERE state = 'done' ORDER BY ended_at DESC, id DESC LIMIT ${DONE_SHOWN}`).all();
      const doneTotal = db.prepare("SELECT count(*) AS n FROM jobs WHERE state = 'done'").get().n;
      jobsRows = { open, done, doneTotal, why: '' };
    } catch (e) { jobsRows = { open: [], done: [], doneTotal: 0, why: `The jobs could not be read: ${clip(oneLine(e && e.message), 160)}` }; }
    finally { try { if (db) db.close(); } catch { /* never opened */ } }
    return jobsRows;
  }
  const jobsBoard = () => kept('jobs', JOBS_TTL, async () => {
    const j = await jobs(); if (j.why) throw new Error(j.why);
    const card = (x) => ({ key: `#${x.id}`, id: x.id, status: x.state, type: x.kind === 'check' ? 'check' : '', title: x.label, ref: x.card || '' });
    const columns = JOB_STATES.map(([state, name]) => ({ name, group: '', statuses: [state], done: false, cards: j.open.filter((x) => x.state === state).map(card) })).filter((c) => c.cards.length || c.statuses[0] !== 'draft')
      .map((c) => ({ ...c, total: c.cards.length }));
    columns.push({ name: 'Done', group: '', statuses: ['done'], done: true, total: j.doneTotal, cards: j.done.map(card) });
    return { name: 'Jobs', columns, clipped: 0 };
  });

  // ---- which boards a floor can show, and which one now
  function choices(team) {
    const out = [], seen = new Set();
    for (const p of (team.jira && team.jira.site && team.projects) || []) {
      const key = p && p.jiraProject; if (!key || seen.has(key)) continue; seen.add(key);
      const views = [p.productBoard && { id: 'product', label: 'Product', board: p.productBoard }, p.devBoard && { id: 'dev', label: 'Dev', board: p.devBoard }].filter(Boolean);
      out.push({ project: String(p.id || key), name: p.name || key, key, source: 'jira', views: views.length ? views : null });
    }
    if (team.localBoard) out.push({ project: 'local-board', name: team.localBoard.name || 'Local board', key: team.localBoard.prefix || '', source: 'local', views: [{ id: 'product', label: 'Product' }, { id: 'dev', label: 'Dev' }] });
    out.push({ project: 'jobs', name: 'Jobs', key: '', source: 'jobs', views: [{ id: 'jobs', label: 'Jobs' }] });
    return out;
  }
  function pick(team, list, want, open) {
    const by = (id) => (id ? list.find((c) => c.project === id || (c.key && c.key === id)) : null);
    const asked = by(want.project) || by(team.wall && team.wall.project);
    if (asked) return asked;
    const n = new Map(); for (const j of open) { const k = String(j.card || '').split('-')[0]; if (k) n.set(k, (n.get(k) || 0) + 1); }
    const busiest = list.filter((c) => c.source !== 'jobs' && n.get(c.key)).sort((a, b) => n.get(b.key) - n.get(a.key))[0];
    return busiest || list.find((c) => c.source === 'jira' && c.views) || list.find((c) => c.source === 'local') || list.find((c) => c.source === 'jira') || list[list.length - 1];
  }

  async function read(team, want = {}) {
    if (!team || team.mode !== 'jobs') return { mode: '', columns: null };
    const j = await jobs(), list = choices(team), c = pick(team, list, want, j.open);
    let views = c.views, error = '';
    if (!views) { const d = await discover(c.key); views = d.views; error = d.error; }
    const v = views && (views.find((x) => x.id === want.view) || (want.project ? null : views.find((x) => x.id === (team.wall && team.wall.view))) || views[0]);
    const board = { project: c.project, name: c.name, key: c.key, source: c.source, view: v ? v.id : '', views: (views || []).map(({ id, label }) => ({ id, label })), title: c.name };
    const head = { mode: 'jobs', board, choices: list.map(({ project, name, key, source }) => ({ project, name, key, source })) };
    if (!v) return { ...head, columns: [], at: 0, stale: false, error: error || 'This project has no board to show.' };
    const snap = c.source === 'jira' ? await jiraBoard(v.board) : c.source === 'local' ? await localBoard(v.id) : await jobsBoard();
    // a card a worker is on now carries the job's label; a job waiting for the owner shows it
    const on = new Map(j.open.filter((x) => x.card).map((x) => [x.card, x]));
    const TONE = { running: 'working', checking: 'working', waiting: 'waiting', approval: 'approval' };
    const columns = snap.columns.map((col) => ({ ...col, cards: col.cards.map((k) => {
      if (c.source === 'jobs') return { ...k, url: '', tone: TONE[k.status] || '' }; // a job is its own card: its label is the title
      const job = on.get(k.key);
      return { ...k, url: c.source === 'jira' ? urlOf(team, k.key) : '', ...(job ? { job: job.label, tone: TONE[job.state] || '' } : {}) };
    }) }));
    if (snap.name) board.title = snap.name;
    return { ...head, columns, at: snap.at, stale: snap.stale, error: snap.error, clipped: snap.clipped || 0 };
  }
  return { read, choices };
}
