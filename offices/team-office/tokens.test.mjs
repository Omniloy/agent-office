// tokens.mjs: each CLI's token counts and cost for one session, from small files and databases made here in the shapes
// each CLI writes (checked against real sessions of Claude Code, Codex, pi, Antigravity and opencode, and against
// Hermes's own CREATE TABLE), plus the price table and the Overview's rendering of what is not recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRICES, priceOf, costOf, sum, sessionTokens, startOfToday } from './tokens.mjs';

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-'));
const jl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const NOW = Date.now(), T0 = startOfToday(NOW) + 60_000, Y = T0 - 86_400_000; // a minute after midnight, and yesterday
const iso = (ms) => new Date(ms).toISOString();
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
const { DatabaseSync } = await import('node:sqlite');

test('prices: model ids as each CLI writes them, long-context tier, unknown models', () => {
  assert.equal(priceOf('claude-opus-5-5').input, 4);
  assert.equal(priceOf('claude-opus-5-5[1m]').id, 'claude-opus-5-5');
  assert.equal(priceOf('claude-opus-5').id, 'claude-opus-5', 'not opus-5-5');
  assert.equal(priceOf('claude-opus-5-6').id, 'claude-opus-5-6', 'its own row, not claude-opus-5');
  assert.equal(priceOf('claude-sonnet-5-6').id, 'claude-sonnet-5-6', 'its own row, not claude-sonnet-5');
  assert.equal(priceOf('gemini-4-neon-xhigh').id, 'gemini-4-neon', 'the agy level is not part of the model');
  assert.equal(priceOf('openrouter/moonshotai/kimi-k3.1-pro').id, 'moonshotai/kimi-k3.1-pro');
  assert.equal(priceOf('gpt-6.2-sol').output, 10);
  assert.equal(priceOf('some-new-model'), null);
  near(costOf('gpt-6.2-sol', { input: 100_000, output: 100_000, cacheRead: 100_000 }), 0.2 + 1 + 0.01, 'a 200K prompt: the short prices');
  near(costOf('gpt-6.2-sol', { input: 100_000, output: 0, cacheRead: 200_000 }), 0.1 * 4 + 0.2 * 0.2, 'a 300K prompt pays the long prices');
  near(costOf('claude-opus-5-5', { input: 1e6, cacheWrite: 1e6, cacheWrite1h: 1e6 }), 4 + 5 + 8, 'cache write 1.25x (5 min) and 2x (1 h)');
  assert.equal(costOf('gemini-4-neon', { input: 10, cacheWrite: 10 }), null, 'a part with no price: no made-up number');
  assert.equal(costOf('gemini-4-neon', { input: 1e6, cacheWrite: 0 }), 3, 'an unpriced part that was not used does not matter');
  for (const r of PRICES) for (const v of r.slice(1, 6)) assert.ok(v === null || (typeof v === 'number' && v >= 0), r[0]);
});

test('bin/team-usage prices Claude the same as tokens.mjs', () => {
  let py = '';
  try { py = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'team-usage'), 'utf8'); } catch { return; } // not merged in yet
  const m = /PRICES = \{([\s\S]*?)\}\n/.exec(py); assert.ok(m, 'team-usage has a PRICES table');
  let checked = 0;
  for (const [, id, inp, out, read] of m[1].matchAll(/"([^"]+)": \(([\d.]+), ([\d.]+), ([\d.]+|None)\)/g)) {
    const p = priceOf(id); if (!p || p.id !== id) continue;
    near(p.input, Number(inp), `${id} input`); near(p.output, Number(out), `${id} output`);
    near(p.cacheRead, read === 'None' ? Number(inp) * 0.1 : Number(read), `${id} cache read`);
    near(p.cacheWrite, Number(inp) * 1.25, `${id} cache write 5 min`); near(p.cacheWrite1h, Number(inp) * 2, `${id} cache write 1 h`);
    checked++;
  }
  assert.ok(checked >= 5, `checked ${checked} Claude models`);
});

test('Claude Code: one count per answer, 5 min and 1 h cache writes, helpers included, today apart', async () => {
  const dir = path.join(H, 'claude'), f = path.join(dir, 's1.jsonl'); fs.mkdirSync(path.join(dir, 's1', 'subagents', 'workflows', 'w1'), { recursive: true });
  const a = (id, t, u, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: iso(t), requestId: `r${id}`, message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'x' }], usage: u } });
  fs.writeFileSync(f, jl([
    { type: 'user', timestamp: iso(Y), message: { role: 'user', content: 'hi' } },
    a('m1', Y, { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000 }), // yesterday, no split: 5 min
    a('m2', T0, { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } }),
    a('m2', T0, { input_tokens: 5, output_tokens: 40, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } }), // same answer, next block: last wins
    a('m3', T0, { input_tokens: 0, output_tokens: 0 }, '<synthetic>'),
  ]));
  fs.writeFileSync(path.join(dir, 's1', 'subagents', 'agent-a1.jsonl'), jl([a('h1', T0, { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 'claude-haiku-5-5')]));
  fs.writeFileSync(path.join(dir, 's1', 'subagents', 'workflows', 'w1', 'agent-a2.jsonl'), jl([a('h2', T0, { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 'claude-haiku-5-5')]));
  const r = await sessionTokens('claude', f, NOW);
  assert.equal(r.total.calls, 4);
  assert.deepEqual([r.total.input, r.total.output, r.total.cacheRead, r.total.cacheWrite, r.total.reasoning], [215, 61, 1000, 1300, null]);
  near(r.total.cost, (10 * 4 + 1 * 20 + 1000 * 5) / 1e6 + (5 * 4 + 40 * 20 + 1000 * 0.2 + 100 * 5 + 200 * 8) / 1e6 + 2 * (100 * 0.1 + 10 * 0.5) / 1e6, 'list prices');
  assert.equal(r.today.calls, 3); assert.equal(r.today.output, 60);
  assert.equal(r.helpers.calls, 2);
  assert.equal(r.recorded.reasoning, false); assert.equal(r.recorded.cacheWrite, true); assert.equal(r.recorded.cost, false);
  assert.match(r.costFrom, /would cost at API prices/);
  fs.appendFileSync(f, jl([a('m4', T0, { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })]));
  assert.equal((await sessionTokens('claude', f, NOW)).total.calls, 5, 'what was added since is read');
});

test('Codex: steps between running totals; input includes the cached part; a plan means subscription', async () => {
  const f = path.join(H, 'rollout.jsonl');
  const tc = (t, input, cached, output, reasoning, plan) => ({ timestamp: iso(t), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output } }, rate_limits: plan ? { plan_type: plan } : {} } });
  fs.writeFileSync(f, jl([
    { timestamp: iso(Y), type: 'session_meta', payload: { id: 'x', cwd: H } },
    { timestamp: iso(Y), type: 'turn_context', payload: { model: 'gpt-6.1-sol', effort: 'high' } },
    tc(Y, 100_000, 50_000, 1000, 400),
    tc(Y, 100_000, 50_000, 1000, 400), // told twice
    { timestamp: iso(T0), type: 'turn_context', payload: { model: 'gpt-6.2-sol', effort: 'high' } },
    tc(T0, 400_000, 340_000, 3000, 1000, 'pro'), // this call: 300K prompt, 290K cached -> the long prices
  ]));
  const r = await sessionTokens('codex', f, NOW);
  assert.equal(r.total.calls, 2);
  assert.deepEqual([r.total.input, r.total.cacheRead, r.total.output, r.total.reasoning, r.total.cacheWrite], [60_000, 340_000, 3000, 1000, 0]);
  near(r.total.cost, (50_000 * 2 + 50_000 * 0.1 + 1000 * 10) / 1e6 + (10_000 * 4 + 290_000 * 0.2 + 2000 * 15) / 1e6, 'per call, each at its model and tier');
  assert.equal(r.today.calls, 1); assert.deepEqual(r.today.models, ['gpt-6.2-sol']);
  assert.match(r.costFrom, /ChatGPT \(pro plan\)/);
});

test('pi: every assistant message on every branch, with the cost pi recorded', async () => {
  const f = path.join(H, 'pi.jsonl');
  const m = (id, parentId, t, usage) => ({ type: 'message', id, parentId, timestamp: iso(t), message: { role: 'assistant', provider: 'openrouter', model: 'moonshotai/kimi-k3.1-pro', usage } });
  const u = (input, output, cacheRead, total) => ({ input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total } });
  fs.writeFileSync(f, jl([
    { type: 'session', version: 3, id: 's', timestamp: iso(T0), cwd: H },
    { type: 'model_change', id: 'mc', timestamp: iso(T0), provider: 'openrouter', modelId: 'moonshotai/kimi-k3.1-pro' },
    { type: 'message', id: 'u1', parentId: 'mc', timestamp: iso(T0), message: { role: 'user', content: 'hi' } },
    m('a1', 'u1', T0, u(9747, 399, 0, 0.005977191)),
    m('a2', 'u1', T0, u(1000, 100, 5000, 0.002)), // another branch from the same message: still paid for
  ]));
  const r = await sessionTokens('pi', f, NOW);
  assert.equal(r.total.calls, 2); assert.equal(r.total.input, 10_747); assert.equal(r.total.cacheWrite, 0);
  near(r.total.cost, 0.007977191, "pi's own numbers");
  near(r.total.estimatedCost, 0, 'nothing estimated');
  assert.equal(r.recorded.cost, true); assert.match(r.costFrom, /pi recorded/);
});

test('Antigravity: input, cache read and output per answer; no cache write recorded', async () => {
  const f = path.join(H, 'transcript_full.jsonl');
  fs.writeFileSync(f, jl([
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(T0), content: '<USER_REQUEST>hi</USER_REQUEST>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(T0), model: 'gemini-4-neon-high', input_tokens: 15297, cache_read_tokens: 0, output_tokens: 730 },
    { step_index: 2, source: 'SYSTEM', type: 'GENERIC', created_at: iso(T0) },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(T0), model: 'gemini-4-neon-xhigh', input_tokens: 5863, cache_read_tokens: 213502, output_tokens: 1598 },
  ]));
  const r = await sessionTokens('agy', f, NOW);
  assert.deepEqual([r.total.calls, r.total.input, r.total.cacheRead, r.total.output, r.total.cacheWrite], [2, 21160, 213502, 2328, null]);
  assert.equal(r.recorded.cacheWrite, false);
  near(r.total.cost, (21160 * 3 + 213502 * 0.15 + 2328 * 15) / 1e6, 'Gemini list prices, the level taken off the model');
});

test('opencode: assistant messages of the session and its helper sessions, opencode\'s cost', async () => {
  const f = path.join(H, 'opencode.db'), db = new DatabaseSync(f);
  db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);`);
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run('ses_main', null, H, T0);
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run('ses_kid', 'ses_main', H, T0);
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run('ses_other', null, H, T0);
  const msg = (id, sid, role, t, tokens, cost) => db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run(id, sid, t, JSON.stringify({ role, modelID: 'openai/gpt-5.5', providerID: 'openrouter', cost, tokens, time: { created: t } }));
  msg('msg_1', 'ses_main', 'user', Y);
  msg('msg_2', 'ses_main', 'assistant', Y, { total: 414188, input: 4744, output: 317, reasoning: 39, cache: { write: 0, read: 409088 } }, 0.238944);
  msg('msg_3', 'ses_main', 'assistant', T0, { input: 100, output: 10, reasoning: 0, cache: { write: 5, read: 0 } }, 0.001);
  msg('msg_4', 'ses_kid', 'assistant', T0, { input: 50, output: 5, reasoning: 1, cache: { write: 0, read: 0 } }, 0.0005);
  msg('msg_5', 'ses_other', 'assistant', T0, { input: 1e6, output: 0, reasoning: 0, cache: { write: 0, read: 0 } }, 9);
  db.close();
  const r = await sessionTokens('opencode', `${f}@ses_main`, NOW);
  assert.deepEqual([r.total.calls, r.total.input, r.total.output, r.total.reasoning, r.total.cacheRead, r.total.cacheWrite], [3, 4894, 332, 40, 409088, 5]);
  near(r.total.cost, 0.240444, "opencode's own cost"); assert.equal(r.helpers.calls, 1); assert.equal(r.today.calls, 2);
});

test('Hermes: the session row and its children; actual cost over estimated; no split by day', async () => {
  const f = path.join(H, 'state.db'), db = new DatabaseSync(f);
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, model TEXT, parent_session_id TEXT, started_at REAL NOT NULL, ended_at REAL,
    input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, cache_read_tokens INTEGER DEFAULT 0, cache_write_tokens INTEGER DEFAULT 0, reasoning_tokens INTEGER DEFAULT 0,
    cwd TEXT, billing_provider TEXT, billing_mode TEXT, estimated_cost_usd REAL, actual_cost_usd REAL, cost_status TEXT, cost_source TEXT, api_call_count INTEGER DEFAULT 0);`);
  const row = db.prepare('INSERT INTO sessions (id, source, model, parent_session_id, started_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, estimated_cost_usd, actual_cost_usd, cost_status, api_call_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  row.run('h1', 'cli', 'deepseek/deepseek-v4.1-flash', null, Y / 1000, 1000, 200, 5000, 0, 50, 0.01, 0.012, 'actual', 7);
  row.run('h2', 'cli', 'deepseek/deepseek-v4.1-flash', 'h1', T0 / 1000, 100, 20, 0, 0, 0, 0.001, null, 'estimated', 2);
  row.run('h3', 'cli', 'x', null, T0 / 1000, 1, 1, 0, 0, 0, null, null, 'unknown', 1);
  db.close();
  const r = await sessionTokens('hermes', `${f}@h1`, NOW);
  assert.deepEqual([r.total.calls, r.total.input, r.total.output, r.total.cacheRead, r.total.reasoning], [9, 1100, 220, 5000, 50]);
  near(r.total.cost, 0.013, 'actual for the parent, estimated for the child'); assert.equal(r.today, null, 'began yesterday: not split');
  assert.match(r.costFrom, /provider reported/);
  const u = await sessionTokens('hermes', `${f}@h3`, NOW);
  assert.equal(u.total.unpriced, 1, 'no price anywhere: unknown, not zero');
});

test('missing files and unknown CLIs give nothing, not zeros', async () => {
  assert.equal(await sessionTokens('claude', path.join(H, 'none.jsonl')), null);
  assert.equal(await sessionTokens('opencode', `${path.join(H, 'none.db')}@x`), null);
  assert.equal(await sessionTokens('gemini', path.join(H, 'pi.jsonl')), null);
  assert.equal(await sessionTokens('claude', ''), null);
  const t = sum([{ model: 'nobody-knows', input: 5, output: 1 }]); assert.equal(t.unpriced, 1); assert.equal(t.cost, 0);
});

test('Overview: not recorded, price unknown, today', async () => {
  globalThis.document = { hidden: true, querySelectorAll: () => [] };
  const { tokensHtml, fmtTok, fmtUsd } = await import('./public/js/tokens.js');
  assert.equal(fmtTok(193_903_744), '193.9M'); assert.equal(fmtTok(2_095_079), '2.10M'); assert.equal(fmtTok(730), '730'); assert.equal(fmtUsd(0.004), '<$0.01'); assert.equal(fmtUsd(44.947), '$44.95');
  const agy = await sessionTokens('agy', path.join(H, 'transcript_full.jsonl'), NOW);
  const h = tokensHtml({ live: true, cli: 'agy', usage: agy });
  assert.match(h, /Cache write<\/span><b><i[^>]*>not recorded/); assert.match(h, /Antigravity/); assert.match(h, /All of it today/); assert.match(h, /\$0\.\d\d/);
  const unk = tokensHtml({ live: true, cli: 'hermes', usage: await sessionTokens('hermes', `${path.join(H, 'state.db')}@h3`, NOW) });
  assert.match(unk, /price unknown/);
  assert.match(tokensHtml({ live: false }), /Not running/);
  assert.match(tokensHtml({ live: true, cli: 'gemini', usage: null }), /cannot read gemini/);
  assert.match(tokensHtml({ live: true, cli: 'hermes', usage: await sessionTokens('hermes', `${path.join(H, 'state.db')}@h1`, NOW) }), /Not split by day/);
});

test.after(() => fs.rmSync(H, { recursive: true, force: true }));
