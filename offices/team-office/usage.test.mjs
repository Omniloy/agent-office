// node usage.test.mjs — quota pace and the limits.json reader of the Usage panel.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pace, readLimits } from './usage.mjs';

const H = 3600e3, D = 24 * H, now = Date.UTC(2026, 11, 3, 12);
// 5 h session, 2 h gone (resets in 3 h): 20 % → 50 % at reset (on pace); 60 % → 150 % (runs out at 100 / 30 per h = 3.33 h from start)
assert.deepEqual(pace({ label: 'Session (5h)', pct: 20, reset: now + 3 * H }, now), { state: 'on pace', atReset: 50 });
const r = pace({ label: 'Session (5h)', pct: 60, reset: now + 3 * H }, now);
assert.equal(r.state, 'runs out'); assert.equal(Math.round((r.runsOutAt - now) / 60000), 80); // 40 % left at 30 %/h = 80 min
assert.equal(pace({ label: 'Weekly', pct: 100, reset: now + D }, now).state, 'at cap');
assert.deepEqual(pace({ label: 'Weekly', pct: 50, reset: now - 1 }, now), { state: 'reset due' });
assert.equal(pace({ label: 'Weekly', pct: 10, reset: now + 7 * D }, now), null);      // the window has just started
assert.equal(pace({ label: 'Weekly · Opus', pct: 10, reset: now + D }, now), null);   // unknown window length
assert.equal(pace({ label: 'Weekly', pct: null, reset: now + D }, now), null);
assert.equal(pace({ label: 'Weekly', pct: 70, reset: now + D }, now).state, 'on pace'); // 6 days gone: 70 → 81.7

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-test-'));
try {
  assert.deepEqual(await readLimits(path.join(tmp, 'none.json'), now), { missing: true });
  const f = path.join(tmp, 'limits.json');
  await fs.writeFile(f, JSON.stringify({ asOf: now - 30 * 60000, accounts: [{ id: 'claude', name: 'Claude', kind: 'claude', state: 'ok', plan: 'max', rows: [{ label: 'Session (5h)', pct: 20, reset: now + 3 * H }] }] }));
  const l = await readLimits(f, now);
  assert.equal(l.ageMin, 30); assert.equal(l.accounts[0].rows[0].pace.state, 'on pace');
  assert.equal(l.accounts[0].note, '');
  // Antigravity on Google Cloud ADC: no rows, a note (the Limits tab's snapshot) comes through to the panel
  await fs.writeFile(f, JSON.stringify({ asOf: now, accounts: [{ id: 'antigravity', name: 'Antigravity', kind: 'antigravity', state: 'ok', plan: 'Google Cloud ADC', note: 'Billed per token to GCP project p-1; no plan quota to show.', rows: [] }] }));
  const g = (await readLimits(f, now)).accounts[0];
  assert.equal(g.note, 'Billed per token to GCP project p-1; no plan quota to show.'); assert.deepEqual(g.rows, []);
  await fs.writeFile(f, '{broken'); assert.deepEqual(await readLimits(f, now), { missing: true });
} finally { await fs.rm(tmp, { recursive: true, force: true }); }
console.log('usage.test.mjs: all good');
