// What a person's session has used: tokens in, tokens out, cache read and cache write, and what that costs, for every
// CLI the office runs (hub.mjs /api/chat/tokens, the Overview tab). Read from the files each CLI keeps (the same ones
// convo.mjs reads the conversation from); nothing is sent anywhere. A number a CLI does not record is null ("not
// recorded" on the page), never a guess.
//
//   claude    each answer's message.usage in the session file (and its helpers' files under <session>/subagents):
//             input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens (5 min / 1 h split).
//             The same answer is written once per content block: counted once, by message id.
//   codex     event_msg token_count: total_token_usage grows through the session (input_tokens includes the cached
//             part; output_tokens includes reasoning). Each step between two counts is one call.
//   pi        each assistant message's usage: input, output, cacheRead, cacheWrite and cost (pi's own price list,
//             ~/.pi/agent/models.json or its built-in one), every branch of the file (all of it was paid for).
//   agy       each PLANNER_RESPONSE: input_tokens, cache_read_tokens, output_tokens. No cache write.
//   opencode  each assistant message's data: tokens.input, output, reasoning, cache.read, cache.write and cost (what
//             opencode worked out), its helper sessions (parent_id) included.
//   hermes    the session row: input/output/cache_read/cache_write/reasoning_tokens and actual_cost_usd (what the
//             provider reported) or estimated_cost_usd; totals only, so no split by day.
// Cost: what the CLI recorded when it records one, else the PRICES below times the tokens.
import fs from 'node:fs/promises';
import path from 'node:path';

// ---------------------------------------------------------------- prices: ESTIMATES, $ per million tokens, as of PRICES_AS_OF
// [model id or prefix, input, output, cache read, cache write, cache write 1 h, note]. null: price unknown.
//   Claude      the claude-api model table (cached 2026-11-03): input/output, and cache read where listed; cache write
//               = input x 1.25 (5 min) or x 2 (1 h), cache read = input x 0.1 where not listed (documented caching
//               multipliers). bin/team-usage keeps the same numbers (tokens.test.mjs checks they agree).
//   OpenAI      OpenRouter's public model list (openrouter.ai/api/v1/models, 2026-12-04), which passes OpenAI's list
//               price through; at 272K prompt tokens or more a call costs the `long` prices.
//   Gemini      OpenRouter's list, 2026-12-04 (google/gemini-4-neon, standard tier).
//   OpenRouter  moonshotai/kimi-k3.1-pro and deepseek/deepseek-v4.1-flash: OpenRouter's list, 2026-12-04 (no cache write
//               price listed). pi records its own cost for these; this is used only where it did not.
export const PRICES_AS_OF = '2026-12-04';
export const PRICES = [
  ['claude-fable-5-2', 8, 40, 0.20, 10, 16, 'Claude list price'],
  ['claude-opus-5-6', 4, 20, 0.20, 5, 8, 'Claude list price'],
  ['claude-opus-5-5', 4, 20, 0.20, 5, 8, 'Claude list price'],
  ['claude-opus-5', 5, 25, 0.50, 6.25, 10, 'Claude list price'],
  ['claude-opus-4-8', 5, 25, 0.50, 6.25, 10, 'Claude list price'],
  ['claude-sonnet-5-6', 2, 10, 0.10, 2.5, 4, 'Claude list price'],
  ['claude-sonnet-5-5', 2, 10, 0.10, 2.5, 4, 'Claude list price'],
  ['claude-sonnet-5', 2, 10, 0.20, 2.5, 4, 'Claude list price'],
  ['claude-haiku-5-5', 0.10, 0.50, 0.01, 0.125, 0.20, 'Claude list price'],
  ['gpt-6.2-sol', 2, 10, 0.10, 2.5, null, 'OpenAI list price', { over: 272_000, input: 4, output: 15, cacheRead: 0.20, cacheWrite: 5 }],
  ['gpt-6.1-sol', 2, 10, 0.10, 2.5, null, 'OpenAI list price', { over: 272_000, input: 4, output: 15, cacheRead: 0.20, cacheWrite: 5 }],
  ['gpt-6-sol', 2, 10, 0.20, 2.5, null, 'OpenAI list price', { over: 272_000, input: 4, output: 15, cacheRead: 0.40, cacheWrite: 5 }],
  ['gemini-4-neon', 3, 15, 0.15, null, null, 'Gemini API list price'],
  ['moonshotai/kimi-k3.1-pro', 0.253, 8.8, 0.18, null, null, 'OpenRouter list price'],
  ['deepseek/deepseek-v4.1-flash', 0.0503, 0.48, 0.018, null, null, 'OpenRouter list price'],
];
const AGY_LEVEL = /-(minimal|low|medium|high|xhigh|max)$/;
// The price row of a model id as a CLI writes it: claude-opus-5-5[1m], gemini-4-neon-xhigh, openrouter/moonshotai/…
export function priceOf(model) {
  const m = String(model || '').toLowerCase().replace(/\[[^\]]*\]$/, '').trim(); if (!m) return null;
  const tries = [m, m.replace(AGY_LEVEL, ''), m.split('/').slice(1).join('/'), m.split('/').pop()].filter(Boolean);
  for (const t of tries) {
    const row = PRICES.filter((r) => t === r[0] || t.startsWith(`${r[0]}-`) || t.startsWith(`${r[0]}@`)).sort((a, b) => b[0].length - a[0].length)[0];
    if (row) return { id: row[0], input: row[1], output: row[2], cacheRead: row[3], cacheWrite: row[4], cacheWrite1h: row[5], note: row[6], long: row[7] || null };
  }
  return null;
}
// One call's cost at list price, or null when a part of it that was used has no price.
export function costOf(model, u) {
  const p = priceOf(model); if (!p) return null;
  const n = (k) => Number(u[k]) || 0, prompt = n('input') + n('cacheRead') + n('cacheWrite') + n('cacheWrite1h');
  const r = p.long && prompt >= p.long.over ? { ...p, ...p.long } : p;
  const parts = [[n('input'), r.input], [n('output') + n('reasoningExtra'), r.output], [n('cacheRead'), r.cacheRead], [n('cacheWrite'), r.cacheWrite], [n('cacheWrite1h'), r.cacheWrite1h ?? (r.cacheWrite != null ? r.cacheWrite : null)]];
  let usd = 0;
  for (const [tok, price] of parts) { if (!tok) continue; if (price == null) return null; usd += tok * price; }
  return usd / 1e6;
}

// ---------------------------------------------------------------- one list of calls per session
// A call: { ts, model, input, output, cacheRead, cacheWrite, cacheWrite1h, reasoning, reasoningExtra, cost }
// (null: not recorded; cost undefined: the CLI keeps none, so it is estimated).
const KEYS = ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'];
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
export function startOfToday(now = Date.now()) { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
// Totals of a list of calls: tokens (null when no call recorded that number), cost (recorded where the CLI kept it,
// estimated elsewhere) and the calls no price covers.
export function sum(calls) {
  const t = { calls: 0, input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null, cost: 0, recordedCost: 0, estimatedCost: 0, unpriced: 0, models: [] };
  for (const c of calls) {
    t.calls++;
    for (const k of KEYS) { const v = k === 'cacheWrite' ? (c.cacheWrite == null && c.cacheWrite1h == null ? null : (c.cacheWrite || 0) + (c.cacheWrite1h || 0)) : c[k]; if (v != null) t[k] = (t[k] || 0) + v; }
    if (c.model && !t.models.includes(c.model)) t.models.push(c.model);
    if (c.cost != null) { t.cost += c.cost; t.recordedCost += c.cost; continue; }
    const est = costOf(c.model, c);
    if (est == null) { if (KEYS.some((k) => c[k])) t.unpriced++; } else { t.cost += est; t.estimatedCost += est; }
  }
  return t;
}

// ---------------------------------------------------------------- the readers
const ts = (v) => (typeof v === 'number' ? (v > 1e11 ? v : v * 1000) : Date.parse(v) || 0);
export const PARSE = {
  // Claude Code: per answer (message id) the last line written wins; '<synthetic>' answers are the CLI's own notes.
  claude(line, st) {
    if (!line.includes('"usage"')) return;
    let o; try { o = JSON.parse(line); } catch { return; }
    const m = o.message; if (o.type !== 'assistant' || !m || !m.usage || m.model === '<synthetic>') return;
    const u = m.usage, cc = u.cache_creation || {}, w5 = num(cc.ephemeral_5m_input_tokens), w1 = num(cc.ephemeral_1h_input_tokens);
    const split = w5 != null || w1 != null;
    st.calls.set(m.id || o.requestId || `${st.seq++}`, { ts: ts(o.timestamp), model: m.model, input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens),
      cacheWrite: split ? (w5 || 0) : num(u.cache_creation_input_tokens), cacheWrite1h: split ? (w1 || 0) : null, reasoning: null });
  },
  // Codex: the step between two running totals is a call; a total that went down started again (a new count).
  codex(line, st) {
    if (line.includes('"turn_context"')) { try { const o = JSON.parse(line); if (o.type === 'turn_context' && o.payload && o.payload.model) st.model = o.payload.model; } catch { /* half line */ } return; }
    if (!line.includes('"token_count"')) return;
    let o; try { o = JSON.parse(line); } catch { return; }
    const p = o.payload || {}, tot = p.info && p.info.total_token_usage; if (p.type !== 'token_count' || !tot) return;
    if (p.rate_limits && p.rate_limits.plan_type) st.plan = p.rate_limits.plan_type;
    const prev = st.last || {}, cur = { in: num(tot.input_tokens) || 0, cached: num(tot.cached_input_tokens) || 0, write: num(tot.cache_write_input_tokens), out: num(tot.output_tokens) || 0, reason: num(tot.reasoning_output_tokens) };
    const back = cur.in < (prev.in || 0) || cur.out < (prev.out || 0), base = back ? {} : prev;
    const d = (k) => (cur[k] == null ? null : cur[k] - (base[k] || 0));
    st.last = cur;
    if (!d('in') && !d('out')) return; // the same count told twice
    const cacheRead = d('cached') || 0, cacheWrite = cur.write == null ? null : d('write') || 0;
    st.calls.set(`${st.seq++}`, { ts: ts(o.timestamp), model: st.model, input: Math.max(0, d('in') - cacheRead - (cacheWrite || 0)), output: d('out'), cacheRead, cacheWrite, cacheWrite1h: null, reasoning: d('reason') });
  },
  pi(line, st) {
    if (line.includes('"model_change"')) { try { const o = JSON.parse(line); if (o.type === 'model_change') st.model = o.modelId; } catch { /* half line */ } return; }
    if (!line.includes('"usage"')) return;
    let o; try { o = JSON.parse(line); } catch { return; }
    const m = o.message; if (o.type !== 'message' || !m || m.role !== 'assistant' || !m.usage) return;
    const u = m.usage, c = u.cost && num(u.cost.total);
    st.calls.set(o.id || `${st.seq++}`, { ts: ts(o.timestamp || m.timestamp), model: m.model || st.model, input: num(u.input), output: num(u.output), cacheRead: num(u.cacheRead), cacheWrite: num(u.cacheWrite), cacheWrite1h: null, reasoning: null, cost: c == null ? undefined : c });
  },
  agy(line, st) {
    if (!line.includes('"PLANNER_RESPONSE"')) return;
    let o; try { o = JSON.parse(line); } catch { return; }
    if (o.type !== 'PLANNER_RESPONSE' || (o.input_tokens == null && o.output_tokens == null)) return;
    st.calls.set(`${o.step_index ?? st.seq++}`, { ts: ts(o.created_at), model: o.model, input: num(o.input_tokens), output: num(o.output_tokens), cacheRead: num(o.cache_read_tokens), cacheWrite: num(o.cache_write_tokens), cacheWrite1h: null, reasoning: num(o.thinking_tokens) });
  },
};

// A growing file is read from where the last look stopped.
const fileState = new Map(); // `${kind}:${file}` -> { pos, calls, seq, model, plan, last }
async function readCalls(kind, file) {
  const st0 = await fs.stat(file).catch(() => null); if (!st0) return null;
  const key = `${kind}:${file}`;
  let st = fileState.get(key);
  if (!st || st0.size < st.pos) st = { pos: 0, calls: new Map(), seq: 0 };
  if (st0.size > st.pos) {
    const fh = await fs.open(file, 'r');
    try {
      for (let pos = st.pos; pos < st0.size;) { // in pieces: a session file can be hundreds of MB
        const buf = Buffer.alloc(Math.min(16_000_000, st0.size - pos)); const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        let end = buf.lastIndexOf(10, bytesRead - 1) + 1;
        if (!end) { if (bytesRead < 16_000_000) break; end = bytesRead; } // a line longer than a piece: skipped
        const text = buf.toString('utf8', 0, end);
        for (let a = 0, b; (b = text.indexOf('\n', a)) >= 0; a = b + 1) PARSE[kind](text.slice(a, b), st);
        pos += end; st.pos = pos;
      }
    } finally { await fh.close(); }
  }
  fileState.delete(key); fileState.set(key, st); if (fileState.size > 200) fileState.delete(fileState.keys().next().value);
  return st;
}
export async function helperFiles(main) { // Claude Code's sub-agents and workflow agents of this session
  const root = path.join(main.replace(/\.jsonl$/, ''), 'subagents'), out = [];
  for (const n of await fs.readdir(root).catch(() => [])) if (/^agent-.*\.jsonl$/.test(n)) out.push(path.join(root, n));
  for (const d of await fs.readdir(path.join(root, 'workflows')).catch(() => [])) for (const n of await fs.readdir(path.join(root, 'workflows', d)).catch(() => [])) if (/^agent-.*\.jsonl$/.test(n)) out.push(path.join(root, 'workflows', d, n));
  return out;
}

// SQLite (opencode, Hermes): opened read-only, as convo.mjs does.
let sqlite = null;
async function withDb(file, fn) {
  if (sqlite === null) sqlite = await import('node:sqlite').catch(() => false);
  if (!sqlite || !(await fs.stat(file).catch(() => null))) return null;
  let db; try { db = new sqlite.DatabaseSync(file, { readOnly: true }); } catch { return null; }
  try { return fn(db); } catch { return null; } finally { try { db.close(); } catch { /* closed */ } }
}
const splitId = (x) => { const i = x.lastIndexOf('@'); return [x.slice(0, i), x.slice(i + 1)]; };
export const opencodeCalls = (dbFile, id) => withDb(dbFile, (db) => {
  const rows = db.prepare(`WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT session.id FROM session JOIN s ON session.parent_id = s.id)
    SELECT m.session_id AS sid, m.data AS data FROM message m WHERE m.session_id IN (SELECT id FROM s) AND json_extract(m.data, '$.role') = 'assistant' ORDER BY m.id`).all(id);
  const main = [], helpers = [];
  for (const r of rows) {
    let d; try { d = JSON.parse(r.data); } catch { continue; }
    const t = d.tokens; if (!t) continue;
    const reasoning = num(t.reasoning);
    (r.sid === id ? main : helpers).push({ ts: num(d.time && d.time.created) || 0, model: d.modelID, input: num(t.input), output: num(t.output), cacheRead: num(t.cache && t.cache.read), cacheWrite: num(t.cache && t.cache.write), cacheWrite1h: null,
      reasoning, reasoningExtra: reasoning, cost: num(d.cost) == null ? undefined : num(d.cost) }); // opencode counts reasoning apart from output, billed as output
  }
  return { main, helpers };
});
export const hermesCalls = (dbFile, id) => withDb(dbFile, (db) => {
  const rows = db.prepare(`WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT sessions.id FROM sessions JOIN s ON sessions.parent_session_id = s.id)
    SELECT * FROM sessions WHERE id IN (SELECT id FROM s)`).all(id);
  const main = [], helpers = [];
  for (const r of rows) {
    const cost = r.cost_status === 'actual' ? num(r.actual_cost_usd) : r.cost_status === 'estimated' || r.cost_status === 'included' ? num(r.estimated_cost_usd) : null;
    (r.id === id ? main : helpers).push({ ts: Math.round((r.started_at || 0) * 1000), end: Math.round(((r.ended_at || 0) || Date.now() / 1000) * 1000), model: r.model, input: num(r.input_tokens), output: num(r.output_tokens), cacheRead: num(r.cache_read_tokens), cacheWrite: num(r.cache_write_tokens), cacheWrite1h: null,
      reasoning: num(r.reasoning_tokens), cost: cost == null ? undefined : cost, costStatus: r.cost_status || '', billing: r.billing_mode || '', calls: num(r.api_call_count) });
  }
  return { main, helpers };
});

// What the cost line says about where the money figure comes from.
export const COST_FROM = {
  claude: 'Estimated at API list prices. Claude Code on a Claude plan pays a flat fee: this is what it would cost at API prices, not a bill.',
  codex: 'Estimated at API list prices.',
  agy: 'Estimated at Gemini API list prices. Antigravity signed in with a Google account is not billed per token: this is what it would cost at API prices.',
  pi: 'As pi recorded it (its own price list per model).',
  opencode: 'As opencode recorded it.',
  hermes: 'As Hermes recorded it.',
};

// The session's totals and today's part of them. `file` is what convo.mjs (findSession) or hub.mjs (Claude Code) found.
export async function sessionTokens(kind, file, now = Date.now()) {
  if (!file) return null;
  const today0 = startOfToday(now);
  let main = [], helpers = [], extra = {};
  if (kind === 'claude' || kind === 'codex' || kind === 'pi' || kind === 'agy') {
    const st = await readCalls(kind, file); if (!st) return null;
    main = [...st.calls.values()];
    if (kind === 'claude') for (const f of await helperFiles(file)) { const h = await readCalls('claude', f); if (h) helpers.push(...h.calls.values()); }
    if (kind === 'codex' && st.plan) extra.plan = st.plan;
  } else if (kind === 'opencode' || kind === 'hermes') {
    const [db, id] = splitId(file);
    const r = await (kind === 'opencode' ? opencodeCalls(db, id) : hermesCalls(db, id)); if (!r) return null;
    ({ main, helpers } = r);
  } else return null;
  const all = main.concat(helpers), total = sum(all);
  // today: calls made since midnight. Hermes keeps totals per session only: today is the whole session when it began today.
  const todayCalls = kind === 'hermes' ? (all.every((c) => c.ts >= today0) ? all : null) : all.filter((c) => c.ts >= today0);
  if (kind === 'hermes') total.calls = all.reduce((n, c) => n + (c.calls || 0), 0) || null;
  const rec = (k) => all.some((c) => c[k] != null);
  let costFrom = COST_FROM[kind];
  if (kind === 'codex') costFrom = extra.plan ? `Estimated at API list prices. Codex signed in with ChatGPT (${extra.plan} plan) is not billed per token: this is what it would cost at API prices.` : 'Estimated at API list prices (Codex with an API key is billed at these).';
  if (kind === 'hermes') { const s = all.map((c) => c.costStatus).filter(Boolean); costFrom = s.includes('actual') ? 'As the provider reported it to Hermes.' : s.includes('included') ? 'Included in a subscription: Hermes estimated what it would cost.' : s.includes('estimated') ? 'As Hermes estimated it from its price list.' : 'Hermes has no price for this model.'; }
  const someRecorded = all.some((c) => c.cost != null), someEstimated = all.some((c) => c.cost == null && costOf(c.model, c) != null);
  if (someRecorded && someEstimated) costFrom += ' Calls it kept no cost for are estimated at API list prices.';
  return {
    cli: kind, models: total.models, total, today: todayCalls ? sum(todayCalls) : null,
    helpers: helpers.length ? sum(helpers) : null,
    recorded: { input: rec('input'), output: rec('output'), cacheRead: rec('cacheRead'), cacheWrite: rec('cacheWrite') || rec('cacheWrite1h'), reasoning: rec('reasoning'), cost: someRecorded },
    costFrom, pricesAsOf: PRICES_AS_OF, since: all.length ? Math.min(...all.map((c) => c.ts).filter(Boolean)) || null : null,
  };
}
