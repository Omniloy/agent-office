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

test('agy signed in to a Google plan: the first model group gives the main 5-hour and weekly rows, others are sub rows', () => {
  const rows = mod.parseAgyUsage({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.986, reset_time: '2026-12-12T20:24:11Z' },
      { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', reset_time: '2026-12-06T01:24:11Z' }, // fraction dropped at 0: used up
    ] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
    ] },
  ] } } });
  assert.deepEqual(rows, [
    { label: 'Session (5h)', pct: 100, reset: Date.parse('2026-12-06T01:24:11Z') },
    { label: 'Weekly', pct: 1.4, reset: Date.parse('2026-12-12T20:24:11Z') },
    { label: 'Weekly · Claude and GPT models', pct: 0, reset: null, sub: true }, // an epoch reset is no reset
  ]);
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

// ---------- opencode, pi, Hermes: per-token CLIs, never read as Claude accounts ----------
const orKey = { data: { usage: 19.97, usage_daily: 0.86, usage_weekly: 0.86, usage_monthly: 0.86, limit: null, limit_remaining: null } };
const orCredits = { data: { total_credits: 2540, total_usage: 2076 } };
function fakeFetch(keys) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const key = opts.headers.Authorization.replace('Bearer ', '');
    calls.push([url.replace('https://openrouter.ai/api/v1/', ''), key]);
    const ok = keys.includes(key);
    return { ok, status: ok ? 200 : 401, json: async () => (ok ? (url.endsWith('/key') ? orKey : orCredits) : { error: { message: 'User not found.' } }) };
  };
  return calls;
}

test('pi on OpenRouter: the key pi resolves with its own "!command", spend and credits left, no quota bar, one read per 10 minutes', async () => {
  H.home = '/home/__OWNER__';
  H.files = { '/home/__OWNER__/.pi/agent/auth.json': JSON.stringify({ openrouter: { type: 'api_key', key: '!sed -n s/^K=//p .env' } }), '/home/__OWNER__/.pi/agent/settings.json': '{}' };
  H.exec = async (cmd, args) => (cmd === 'sh' && args[1] === 'sed -n s/^K=//p .env' ? { code: 0, stdout: 'sk-or-pi\n', stderr: '' } : { code: 1, stdout: '', stderr: '' });
  const calls = fakeFetch(['sk-or-pi']);
  const d = await mod.loadPi({ id: 'pi', kind: 'pi' });
  assert.equal(d.state, 'ok'); assert.equal(d.plan, 'OpenRouter · per token'); assert.deepEqual(d.rows, []);
  assert.equal(d.info, 'Billed per token through OpenRouter; no plan quota.');
  assert.deepEqual(d.spend, { used: '$0.86 this week', limit: '$464.00 credits left', pct: null, status: 'key: $0.86 today · $0.86 this month · $19.97 all time · no key cap' });
  assert.ok(!JSON.stringify(d).includes('sk-or-pi'));
  await mod.loadPi({ id: 'pi', kind: 'pi' });
  assert.equal(calls.length, 2); // key + credits once; the second load is served from the cache
  const snap = mod.snapshot([{ id: 'pi', name: 'pi', kind: 'pi' }], { pi: d }).accounts[0];
  assert.equal(snap.note, 'Billed per token through OpenRouter; no plan quota.'); assert.ok(!JSON.stringify(snap).includes('$'));
});

test('opencode: provider from its auth and config; a dead OpenRouter key says so', async () => {
  H.files = { '/home/__OWNER__/.local/share/opencode/auth.json': JSON.stringify({ openrouter: { type: 'api', key: 'sk-or-dead' } }),
    '/home/__OWNER__/.config/opencode/opencode.json': JSON.stringify({ model: 'openrouter/qwen/qwen3-coder' }) };
  fakeFetch([]);
  const d = await mod.loadOpencode({ id: 'opencode', kind: 'opencode' });
  assert.deepEqual([d.state, d.plan, d.note], ['error', 'OpenRouter · per token', 'OpenRouter key rejected (401: User not found.)']);
  assert.equal(d.info, 'Billed per token through OpenRouter (qwen/qwen3-coder); no plan quota.');
  H.files = { '/home/__OWNER__/.local/share/opencode/auth.json': JSON.stringify({ anthropic: { type: 'oauth' } }) };
  const a = await mod.loadOpencode({ id: 'opencode', kind: 'opencode' });
  assert.deepEqual([a.state, a.plan, a.rows], ['ok', 'anthropic · per token', []]);
  H.files = {};
  assert.equal((await mod.loadOpencode({ id: 'opencode', kind: 'opencode' })).note, 'Not set up on this Mac (no provider: opencode auth login).');
});

test('Hermes: not set up without config.yaml; otherwise its provider and model', async () => {
  H.files = {};
  assert.deepEqual(await mod.loadHermes({ id: 'hermes', kind: 'hermes', home: '~/.hermes' }), { state: 'logout', note: 'Not set up on this Mac (no ~/.hermes/config.yaml: run hermes setup).' });
  H.files = { '/home/__OWNER__/.hermes/config.yaml': 'model:\n  default: "hermes-4-405b"\n  provider: nous\n' };
  const d = await mod.loadHermes({ id: 'hermes', kind: 'hermes', home: '~/.hermes' });
  assert.deepEqual([d.state, d.plan, d.info], ['ok', 'nous · per token', 'Billed per token through Nous Portal (hermes-4-405b); no plan quota.']);
});

test('no account is read as Claude unless it is one; a busy usage API (429) keeps the last numbers', async () => {
  assert.deepEqual(await mod.loadAccount({ id: 'x', kind: 'gemini' }), { state: 'error', note: 'No limits reader for gemini.' });
  const prev = { state: 'ok', rows: [{ label: 'Weekly', pct: 80 }], asOf: 1 };
  assert.deepEqual(mod.keepOnBusy(prev, { state: 'busy', note: 'Usage API busy (429)' }), { ...prev, busy: 'Usage API busy (429)' });
  assert.deepEqual(mod.keepOnBusy(undefined, { state: 'busy', note: 'Usage API busy (429)' }), { state: 'error', note: 'Usage API busy (429)' });
  const fresh = { state: 'ok', rows: [] };
  assert.equal(mod.keepOnBusy(prev, fresh), fresh);
  assert.ok(!src.includes('this.data[a.id] = a.kind === "codex"'));
});

test('a model group used up for the week reaches the office; a bucket that does not apply is not "0% used"', () => {
  const live = { command: { data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.4987950026988983, reset_time: '2026-12-12T22:05:12Z' },
      { id: 'gemini-5h', window: '5h', remaining_fraction: 1, reset_time: '2026-12-06T14:12:16Z' }] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-12T23:07:50Z' },
      { id: '3p-5h', window: '5h', disabled: true, remaining_fraction: 1 }] }] } } };
  const rows = mod.parseAgyUsage(live);
  assert.deepEqual(rows.map((r) => [r.label, r.pct, !!r.sub]), [
    ['Session (5h)', 0, false], ['Weekly', 50.1, false], ['Weekly · Claude and GPT models', 100, true]]);
  const snap = mod.snapshot([{ id: 'antigravity', name: 'Antigravity', kind: 'agy' }], { antigravity: { state: 'ok', rows } });
  assert.deepEqual(snap.accounts[0].rows.map((r) => [r.label, r.pct, !!r.sub]), rows.map((r) => [r.label, r.pct, !!r.sub]), 'per-model rows are written for the office too');
});
