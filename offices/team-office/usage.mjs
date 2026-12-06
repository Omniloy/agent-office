// Team office: the Usage panel's data (server.mjs /api/usage; usage.test.mjs).
//   cost and counters  bin/team-usage --json (numbers only), run in the background at most every 10 minutes
//   quota              ~/.omniloy-team/limits.json, written by Herdr's Limits tab (herdr/mods/agent-limits) after each of
//                      its own fetches: no new login and no new network call here; the age of those numbers is shown
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';

const WINDOW_MS = { 'Session (5h)': 5 * 3600e3, Weekly: 7 * 86400e3 };
// Where a quota row is heading: used % against the share of its window already gone. "on pace" when the use so far,
// kept up, ends the window at or under 100 %; else the time it would reach 100 %.
export function pace(row, now = Date.now()) {
  const win = WINDOW_MS[row && row.label], pct = row && row.pct, reset = row && row.reset;
  if (!win || pct == null || !reset) return null;
  if (pct >= 100) return { state: 'at cap', resetsIn: Math.max(0, reset - now) };
  const left = reset - now, gone = win - left;
  if (left <= 0) return { state: 'reset due' };
  if (gone <= 0) return null;
  const rate = pct / gone, atReset = pct + rate * left; // % per ms so far
  if (atReset <= 100) return { state: 'on pace', atReset: Math.round(atReset) };
  return { state: 'runs out', runsOutAt: now + (100 - pct) / rate, resetsIn: left };
}

export async function readLimits(file, now = Date.now()) {
  let d; try { d = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return { missing: true }; }
  return {
    asOf: d.asOf || null, ageMin: d.asOf ? Math.round((now - d.asOf) / 60000) : null,
    accounts: (d.accounts || []).map((a) => ({ id: a.id, name: a.name, kind: a.kind, state: a.state, plan: a.plan, stale: !!a.stale, note: a.note || '',
      rows: (a.rows || []).map((r) => ({ label: r.label, pct: r.pct, reset: r.reset, pace: pace(r, now), ...(r.sub ? { sub: true } : {}) })) })),
  };
}

// team-usage takes seconds (it reads the week's transcripts): one run at a time, its last answer kept for 10 minutes
export function usageRunner(bin, env, ttl = 10 * 60e3) {
  let last = null, at = 0, running = null, error = '';
  const run = () => new Promise((resolve) => execFile(bin, ['--json'], { timeout: 180_000, maxBuffer: 8e6, env }, (err, out, stderr) => {
    if (err) error = String(stderr || err.message).trim().slice(0, 200);
    else { try { last = JSON.parse(out); at = Date.now(); error = ''; } catch { error = 'team-usage gave no JSON'; } }
    resolve();
  }));
  return () => {
    if (!running && Date.now() - at > ttl) running = run().finally(() => { running = null; });
    return { data: last, at: at || null, computing: !!running, error };
  };
}
