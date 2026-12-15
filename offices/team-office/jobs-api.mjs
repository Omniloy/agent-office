// The board of a floor in jobs mode (docs/jobs.md): <floor>/jobs.db, one SQLite file that `team-jobs init` creates and
// the starter, the lead and the workers write with plain SQL. The office reads it for the Board tab (public/js/board.js)
// and writes only what the owner does there: an answer, a question closed without one, a new job, a cancel, a problem
// marked as seen. Every other change on the board is the starter's and the workers'.
//   GET  /api/jobs                {mode, board}: board is null on a floor that is not in jobs mode, or has no jobs.db yet
//   POST /api/jobs/answer         {question, answer}      once: a second answer is refused
//   POST /api/jobs/close          {question}              the question is closed without an answer (its answer is the
//                                                         empty text): nobody is told, and the starter parks its job
//                                                         as a draft instead of starting a worker
//   POST /api/jobs/add            {label, goal, why, done_when, repo, risky}   a `ready` job created by the owner
//   POST /api/jobs/cancel         {job}                   an open job becomes `cancelled` (the starter stops its worker)
//   POST /api/jobs/problem-seen   {problem}
// server.mjs calls jobsRoute() after the office token has been checked (the owner's own pages). The file is never
// created here, and neither is its schema: without it the floor has no board yet.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 64_000) => new Promise((resolve, reject) => {
  let s = ''; req.setEncoding('utf8'); req.on('data', (c) => { s += c; if (s.length > max) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { reject(new Error('bad json')); } });
  req.on('error', reject);
});
// The board's times: local time, YYYY-MM-DDTHH:MM:SS (docs/jobs.md), the same `team-jobs now` prints.
export const boardNow = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
const ENDED = ['done', 'failed', 'cancelled'], OPEN = ['draft', 'ready', 'running', 'waiting', 'checking', 'approval'];
const list = (a) => a.map((x) => `'${x}'`).join(', ');
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// node:sqlite came with Node 22.5: loaded when the board is first asked for, so an older Node still runs the office.
let sqlite = null;
const DatabaseSync = async () => (sqlite = sqlite || (await import('node:sqlite')).DatabaseSync);
// Opens the floor's board, or says why there is none. A writer elsewhere (the starter, a worker) is waited for up to 3 s.
async function open(teamDir) {
  const file = path.join(teamDir, 'jobs.db');
  if (!existsSync(file) || !statSync(file).size) return { why: 'This floor has no board yet (no jobs.db): `team-jobs init` creates it.' };
  let Db; try { Db = await DatabaseSync(); } catch { return { why: 'This Node has no SQLite (node:sqlite): the board needs Node 22.13 or newer.' }; }
  let db = null;
  try {
    db = new Db(file, { timeout: 3000 });
    db.exec('PRAGMA busy_timeout = 3000');
    const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    if (!['jobs', 'questions', 'finished', 'problems', 'runs'].every((t) => have.has(t))) { db.close(); return { why: 'jobs.db is there but it is not a board (its tables are missing): `team-jobs init` creates them.' }; }
    return { db };
  } catch (e) { try { if (db) db.close(); } catch { /* never opened */ } return { why: `The board could not be opened: ${String(e.message).slice(0, 160)}` }; }
}

// What the Board tab shows. Limits: the job's own columns, else the floor's (`team.json` jobs.defaults, or jobs.check
// for a check); null when neither says. Today's spend: what the runs started today have spent.
export function readBoard(db, team, now = boardNow()) {
  const J = (team && team.jobs) || {}, today = now.slice(0, 10), all = (sql, ...a) => db.prepare(sql).all(...a);
  const limits = (j) => { const d = (j.kind === 'check' ? J.check : J.defaults) || {}; return { time_limit_s: num(j.time_limit_s) ?? num(d.time_limit_s) }; }; // time is the only limit; what a job spends is shown, never capped
  const labelOf = (id) => (id == null ? '' : (db.prepare('SELECT label FROM jobs WHERE id = ?').get(id) || {}).label || '');
  const questions = all(`SELECT q.id, q.job, q.at, q.by, q.kind, q.text, q.options, j.label, j.pr, j.state FROM questions q LEFT JOIN jobs j ON j.id = q.job
    WHERE q.answer IS NULL AND (j.id IS NULL OR j.state NOT IN (${list(ENDED)})) ORDER BY q.at, q.id LIMIT 200`)
    .map((q) => ({ id: q.id, job: q.job, label: q.label || '', kind: q.kind, text: q.text, options: String(q.options || '').split('|').map((o) => o.trim()).filter(Boolean), at: q.at, by: q.by, pr: q.pr || '' }));
  const running = all("SELECT * FROM jobs WHERE state = 'running' ORDER BY started_at, id LIMIT 200")
    .map((j) => ({ id: j.id, label: j.label, kind: j.kind, goal: j.goal, worker: j.worker, started_at: j.started_at, spent_s: j.spent_s, spent_usd: j.spent_usd, ...limits(j), pr: j.pr, attempts: j.attempts, rounds: j.rounds, of: j.kind === 'check' ? labelOf(j.parent) : '' }));
  const row = (j) => ({ id: j.id, label: j.label, kind: j.kind, goal: j.goal, risky: !!j.risky, repo: j.repo, created_at: j.created_at, created_by: j.created_by, rounds: j.rounds, of: j.kind === 'check' ? labelOf(j.parent) : '' });
  const ready = all("SELECT * FROM jobs WHERE state = 'ready' ORDER BY created_at, id LIMIT 200").map(row);
  const drafts = all("SELECT * FROM jobs WHERE state = 'draft' ORDER BY created_at, id LIMIT 200").map(row);
  // why a job waits: `you` (a question of its own is open: it is under "Waiting for you"), `jobs` (the jobs it was split
  // into have not all ended), `check` (its work is being checked), `closing` (the owner approved it: the starter closes
  // it), `soon` (nothing left to wait for: the starter moves it). `jobs` is also a job that waits for another job of
  // the board to end (a row of `needs` not yet met: an older board has no such table).
  const hasNeeds = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'needs'").get();
  const needed = (id) => (hasNeeds ? all(`SELECT o.label FROM needs n JOIN jobs o ON o.id = n.needs WHERE n.job = ? AND n.met_at IS NULL AND o.id != n.job AND o.state NOT IN (${list(ENDED)}) ORDER BY o.id`, id).map((o) => o.label) : []);
  const waiting = all("SELECT * FROM jobs WHERE state IN ('waiting', 'checking', 'approval') ORDER BY created_at, id LIMIT 200").map((j) => {
    const asked = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE job = ? AND answer IS NULL').get(j.id).n;
    const kids = all(`SELECT label FROM jobs WHERE parent = ? AND kind != 'check' AND state NOT IN (${list(ENDED)}) ORDER BY id`, j.id).map((c) => c.label), waitsFor = needed(j.id);
    const on = [...kids, ...waitsFor.filter((l) => !kids.includes(l))];
    // approved a moment ago, and the starter has not closed it yet: `closing`, so the owner sees their answer was taken
    const last = !asked && j.state === 'approval' ? db.prepare('SELECT answer FROM questions WHERE job = ? AND answer IS NOT NULL ORDER BY answered_at DESC, id DESC LIMIT 1').get(j.id) : null;
    const approved = !!last && String(last.answer).trim().toLowerCase() === 'approve';
    return { id: j.id, label: j.label, kind: j.kind, goal: j.goal, state: j.state, why: asked ? 'you' : waitsFor.length ? 'jobs' : j.state === 'checking' ? 'check' : on.length ? 'jobs' : approved ? 'closing' : 'soon', on, pr: j.pr };
  });
  const finished = all(`SELECT j.id, j.label, j.state, j.result, j.pr, j.ended_at, f.verdict, f.summary, f.pr AS fpr FROM jobs j
    LEFT JOIN finished f ON f.id = (SELECT MAX(id) FROM finished WHERE job = j.id)
    WHERE j.kind != 'check' AND j.state IN (${list(ENDED)}) AND substr(j.ended_at, 1, 10) = ? ORDER BY j.ended_at DESC, j.id DESC LIMIT 200`, today)
    .map((j) => ({ id: j.id, label: j.label, state: j.state, verdict: j.verdict || '', summary: j.summary || j.result || '', pr: j.fpr || j.pr || '', ended_at: j.ended_at }));
  const problems = all('SELECT p.id, p.job, p.at, p.by, p.text, j.label FROM problems p LEFT JOIN jobs j ON j.id = p.job WHERE p.seen_at IS NULL ORDER BY p.at DESC, p.id DESC LIMIT 200')
    .map((p) => ({ id: p.id, job: p.job, label: p.label || '', at: p.at, by: p.by, text: p.text }));
  const spent = db.prepare('SELECT COALESCE(SUM(spent_usd), 0) AS usd FROM runs WHERE substr(started_at, 1, 10) = ?').get(today).usd;
  return { at: now, questions, running, ready, drafts, waiting, finished, problems, spend: { today_usd: Math.round(spent * 100) / 100, dailyBudgetUsd: num(J.dailyBudgetUsd) }, ceiling: num(J.ceiling) };
}

const text = (v, max) => (typeof v === 'string' && v.trim().length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) ? v.trim() : null);
// A new job as the owner wrote it, or what is wrong with it. The label is what the job and its worker are called:
// three words or less.
export function cleanJob(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'a JSON object is expected' };
  const label = typeof b.label === 'string' ? b.label.replace(/\s+/g, ' ').trim() : '', goal = text(b.goal, 4000);
  if (!label) return { error: 'A job needs a label: what it, and its worker, is called.' };
  if (label.split(' ').length > 3 || label.length > 60 || /[<>"`\\\u0000-\u001f\u007f]/.test(label)) return { error: 'A label is three words or less (60 characters at most, without < > or quotes).' };
  if (!goal) return { error: 'A job needs a goal: what is wanted (4000 characters at most).' };
  const why = b.why == null ? '' : text(b.why, 4000), done_when = b.done_when == null ? '' : text(b.done_when, 4000);
  if (why === null || done_when === null) return { error: 'why and done_when are text (4000 characters at most).' };
  const repo = b.repo == null ? '' : typeof b.repo === 'string' ? b.repo.trim() : null;
  if (repo === null || (repo && !/^[A-Za-z0-9][\w.-]{0,99}\/[\w.-]{1,100}$/.test(repo))) return { error: 'repo is OWNER/NAME, or empty when the job touches no repo.' };
  if (b.risky != null && typeof b.risky !== 'boolean') return { error: 'risky is true or false.' };
  return { job: { label, goal, why, done_when, repo, risky: b.risky ? 1 : 0 } };
}
const idOf = (v) => (Number.isInteger(v) && v > 0 ? v : typeof v === 'string' && /^[1-9]\d{0,14}$/.test(v) ? Number(v) : 0);

// One write of the owner's. Returns [status, body].
function write(db, cmd, b, owner) {
  const now = boardNow();
  if (cmd === 'answer') {
    const id = idOf(b.question), answer = text(b.answer, 4000);
    if (!id) return [400, { error: 'question is the number of the question.' }];
    if (!answer) return [400, { error: typeof b.answer === 'string' && b.answer.trim().length > 4000 ? 'The answer is too long: 4,000 characters is the most.' : 'The answer is empty, or is not plain text.' }];
    const r = db.prepare('UPDATE questions SET answer = ?, answered_at = ?, answered_by = ? WHERE id = ? AND answer IS NULL').run(answer, now, owner, id);
    if (r.changes) return [200, { ok: true, question: id, answer, answered_at: now }];
    const q = db.prepare('SELECT answer, answered_at, answered_by FROM questions WHERE id = ?').get(id);
    if (!q) return [404, { error: `There is no question ${id} on this board.` }];
    return [409, { error: `Question ${id} is already ${q.answer === '' ? 'closed' : 'answered'}${q.answered_by ? ` by ${q.answered_by}` : ''}${q.answered_at ? ` (${String(q.answered_at).slice(11, 16)})` : ''}.`, closed: true }];
  }
  if (cmd === 'close') { // closed without an answer: the empty text, which no answer can be (an answer is never empty)
    const id = idOf(b.question);
    if (!id) return [400, { error: 'question is the number of the question.' }];
    const r = db.prepare("UPDATE questions SET answer = '', answered_at = ?, answered_by = ? WHERE id = ? AND answer IS NULL").run(now, owner, id);
    if (r.changes) return [200, { ok: true, question: id, closed: true }];
    const q = db.prepare('SELECT answer, answered_at, answered_by FROM questions WHERE id = ?').get(id);
    if (!q) return [404, { error: `There is no question ${id} on this board.` }];
    return [409, { error: `Question ${id} is already ${q.answer === '' ? 'closed' : 'answered'}${q.answered_by ? ` by ${q.answered_by}` : ''}${q.answered_at ? ` (${String(q.answered_at).slice(11, 16)})` : ''}.`, closed: true }];
  }
  if (cmd === 'add') {
    const c = cleanJob(b); if (c.error) return [400, { error: c.error }];
    const j = c.job, r = db.prepare("INSERT INTO jobs (label, goal, why, done_when, repo, risky, state, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, ?)").run(j.label, j.goal, j.why, j.done_when, j.repo, j.risky, now, owner);
    return [200, { ok: true, job: Number(r.lastInsertRowid), label: j.label }];
  }
  if (cmd === 'cancel') {
    const id = idOf(b.job); if (!id) return [400, { error: 'job is the number of the job.' }];
    const r = db.prepare(`UPDATE jobs SET state = 'cancelled' WHERE id = ? AND state IN (${list(OPEN)})`).run(id);
    if (r.changes) return [200, { ok: true, job: id }];
    const j = db.prepare('SELECT state FROM jobs WHERE id = ?').get(id);
    return j ? [409, { error: `Job ${id} has already ended (${j.state}).`, closed: true }] : [404, { error: `There is no job ${id} on this board.` }];
  }
  const id = idOf(b.problem); if (!id) return [400, { error: 'problem is the number of the problem.' }];
  const r = db.prepare('UPDATE problems SET seen_at = ? WHERE id = ? AND seen_at IS NULL').run(now, id);
  if (r.changes) return [200, { ok: true, problem: id }];
  return db.prepare('SELECT 1 FROM problems WHERE id = ?').get(id) ? [200, { ok: true, problem: id, already: true }] : [404, { error: `There is no problem ${id} on this board.` }];
}

const WRITES = new Set(['answer', 'close', 'add', 'cancel', 'problem-seen']);
// team: the floor's team.json (mode, jobs, lead); owner: who the office writes as (answered_by, created_by).
// poke: called after a write the starter has to act on (an answer, a closed question, a new job, a cancel), so it
// takes effect at once.
export async function jobsRoute(req, res, p, { teamDir, team, owner, poke }) {
  const mode = team && team.mode === 'jobs' ? 'jobs' : '';
  if (p === '/api/jobs') {
    if (req.method !== 'GET') { json(res, 405, { error: 'get' }); return true; }
    if (!mode) { json(res, 200, { mode, board: null }); return true; } // not a jobs floor: no board, and the page shows no Board tab
    const o = await open(teamDir);
    if (!o.db) { json(res, 200, { mode, board: null, why: o.why }); return true; }
    try { json(res, 200, { mode, lead: team.lead || '', board: readBoard(o.db, team) }); } catch (e) { json(res, 200, { mode, board: null, why: `The board could not be read: ${String(e.message).slice(0, 160)}` }); } finally { o.db.close(); }
    return true;
  }
  const cmd = p.slice('/api/jobs/'.length);
  if (!WRITES.has(cmd)) { json(res, 404, { error: 'not found' }); return true; }
  if (req.method !== 'POST') { json(res, 405, { error: 'post' }); return true; }
  if (!String(req.headers['content-type'] || '').includes('application/json')) { json(res, 415, { error: 'json only' }); return true; }
  let b; try { b = await readBody(req); } catch { json(res, 400, { error: 'the body is not JSON, or too large' }); return true; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) { json(res, 400, { error: 'a JSON object is expected' }); return true; }
  if (!mode) { json(res, 409, { error: 'This floor is not in jobs mode: it has no board.' }); return true; }
  const o = await open(teamDir);
  if (!o.db) { json(res, 409, { error: o.why }); return true; }
  try { const [code, body] = write(o.db, cmd, b, owner); json(res, code, body); if (code === 200 && cmd !== 'problem-seen' && poke) poke(); } catch (e) { json(res, 500, { error: `The board could not be written: ${String(e.message).slice(0, 160)}` }); } finally { o.db.close(); }
  return true;
}
