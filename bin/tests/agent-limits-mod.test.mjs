// Herdr's Limits tab (herdr/mods/agent-limits/main.js) outside Herdr: the host modules (gpui-kit, gpui-base, herdr) are
// stubbed, so the Antigravity account, its parse of `agy usage --json`, the office snapshot and the card's text are
// checked with no Herdr, no agy and no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = await fs.readFile(path.join(here, '../../herdr/mods/agent-limits/main.js'), 'utf8');

// Elements: any styling call returns the element; child/children/when collect the text the card would show.
const texts = [];
function el() {
  const p = new Proxy({}, {
    get: (_t, k) => k === 'child' ? (c) => { if (typeof c === 'string') texts.push(c); return p; }
      : k === 'children' ? () => p
        : k === 'when' ? (cond, fn) => (cond ? fn(p) : p)
          : () => p,
  });
  return p;
}
globalThis.__limitsHost = { exec: async () => ({ code: 0, stdout: '', stderr: '' }), files: {}, home: '/home/__OWNER__' };
const stubbed = src
  .replace(/^import \{[^}]*\} from "gpui-kit";$/m, 'class View {} const div = () => globalThis.__limitsEl();')
  .replace(/^import \{[^}]*\} from "gpui-base";$/m, 'const v_flex = () => globalThis.__limitsEl(); const h_flex = v_flex;')
  .replace(/^import \{[^}]*\} from "herdr";$/m, `const H = globalThis.__limitsHost;
const exec = (...a) => H.exec(...a); const home = () => H.home; const theme = () => ({});
const readTextFile = async (f) => { if (f in H.files) return H.files[f]; throw new Error('ENOENT ' + f); };`);
assert.notEqual(stubbed, src);
globalThis.__limitsEl = el;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-limits-'));
const file = path.join(tmp, 'main.mjs');
await fs.writeFile(file, stubbed);
const mod = await import(pathToFileURL(file).href);
await fs.rm(tmp, { recursive: true, force: true });
const H = globalThis.__limitsHost;

test('Antigravity goes right after Codex when the team has an antigravity runtime, once', () => {
  const accs = [{ id: 'claude-work', kind: 'claude' }, { id: 'codex', kind: 'codex' }, { id: 'pi', kind: 'pi' }];
  const team = { runtimes: { antigravity: { env: { AGY_ADC_AUTH: 'true' } } } };
  const out = mod.withAntigravity(accs, team);
  assert.deepEqual(out.map((a) => a.id), ['claude-work', 'codex', 'antigravity', 'pi']);
  assert.deepEqual(out[2].env, { AGY_ADC_AUTH: 'true' });
  assert.deepEqual(mod.withAntigravity(out, team).map((a) => a.id), ['claude-work', 'codex', 'antigravity', 'pi']);
  assert.equal(mod.withAntigravity(accs, {}).length, 3); // no antigravity runtime: nothing added
  assert.deepEqual(mod.withAntigravity([{ id: 'claude', kind: 'claude' }], team).map((a) => a.id), ['claude', 'antigravity']);
});

test('agy usage --json: buckets with a remaining fraction become used % rows with their reset', () => {
  const reset = '2026-12-05T04:00:00Z';
  const rows = mod.parseAgyUsage({ quotaSummary: { groups: [
    { displayName: 'Gemini Pro', buckets: [
      { bucketId: 'pro-5h', refreshWindowLabel: '5 hours', remainingFraction: 0.25, resetTime: reset },
      { bucketId: 'pro-week', displayName: 'Weekly', resetTime: { seconds: 1796900000 } }, // fraction dropped at 0: used up
    ] },
    { displayName: 'Flash', buckets: [{ remainingFraction: 1 }] },
  ] } });
  assert.deepEqual(rows, [
    { label: 'pro-5h (5 hours)', pct: 75, reset: Date.parse(reset) },
    { label: 'Gemini Pro · Weekly', pct: 100, reset: 1796900000 * 1000 },
    { label: 'Flash', pct: 0, reset: null },
  ]);
  assert.deepEqual(mod.parseAgyUsage({}), []);
});

test('Antigravity on Google Cloud ADC: no made-up percentages, the GCP project it is billed to', async () => {
  const calls = [];
  H.exec = async (cmd, args) => { calls.push([cmd, ...args]); return { code: 1, stdout: '', stderr: 'Error: no quota summary is available for this account\n' }; };
  H.files = { '/home/__OWNER__/.config/gcloud/application_default_credentials.json': JSON.stringify({ quota_project_id: 'proj-123', refresh_token: 'x' }) };
  const d = await mod.loadAntigravity({ id: 'antigravity', kind: 'antigravity', env: { AGY_ADC_AUTH: 'true' } });
  assert.deepEqual(calls[0], ['env', 'AGY_ADC_AUTH=true', '/home/__OWNER__/.local/bin/agy', '--log-file', '/dev/null', 'usage', '--json']);
  assert.equal(d.state, 'ok'); assert.deepEqual(d.rows, []); assert.equal(d.plan, 'Google Cloud ADC');
  assert.equal(d.info, 'Billed per token to GCP project proj-123; no plan quota to show.');
  assert.ok(!JSON.stringify(d).includes('refresh_token') && !JSON.stringify(d).includes('"x"'));
  const snap = mod.snapshot([{ id: 'antigravity', name: 'Antigravity', kind: 'antigravity' }], { antigravity: d }, 5);
  assert.deepEqual(snap.accounts[0], { id: 'antigravity', name: 'Antigravity', kind: 'antigravity', state: 'ok', plan: 'Google Cloud ADC', asOf: d.asOf, stale: false,
    note: 'Billed per token to GCP project proj-123; no plan quota to show.', rows: [] });
});

test('Antigravity signed in with quota, signed out, other errors', async () => {
  H.exec = async () => ({ code: 0, stdout: JSON.stringify({ buckets: [{ displayName: 'Session', remainingFraction: 0.6, resetTime: '2026-12-05T00:00:00Z' }] }), stderr: '' });
  const ok = await mod.loadAntigravity({ id: 'antigravity', kind: 'antigravity', env: {} });
  assert.equal(ok.state, 'ok'); assert.deepEqual(ok.rows.map((r) => [r.label, r.pct]), [['Session', 40]]);
  H.exec = async () => ({ code: 1, stdout: '', stderr: 'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.' });
  assert.equal((await mod.loadAntigravity({ id: 'antigravity', kind: 'antigravity' })).state, 'logout');
  H.exec = async () => ({ code: 2, stdout: '', stderr: 'Error: boom' });
  assert.deepEqual(await mod.loadAntigravity({ id: 'antigravity', kind: 'antigravity' }), { state: 'error', note: 'agy usage: boom' });
});

test('the card no longer shows the "This week:" breakdown line; an info line shows instead of rows', () => {
  assert.ok(!src.includes('This week'));
  const view = new mod.default();
  view.data = {
    claude: { state: 'ok', plan: 'max', asOf: Date.now(), rows: [{ label: 'Weekly', pct: 50, reset: null }], breakdown: 'Opus 30%' },
    antigravity: { state: 'ok', plan: 'Google Cloud ADC', asOf: Date.now(), rows: [], info: 'Billed per token to GCP project p; no plan quota to show.' },
  };
  const t = {};
  texts.length = 0; view.card(t, { id: 'claude', name: 'Claude' }, Date.now());
  assert.ok(texts.includes('Weekly') && !texts.some((s) => s.includes('This week') || s.includes('Opus 30%')));
  texts.length = 0; view.card(t, { id: 'antigravity', name: 'Antigravity' }, Date.now());
  assert.ok(texts.includes('Antigravity') && texts.includes('Billed per token to GCP project p; no plan quota to show.'));
});
