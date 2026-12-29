// convo.mjs: each CLI's conversation found for the right terminal and read as one list (user, assistant, tool), from
// small session files and databases made here in the shapes each CLI writes (checked against real runs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'convo-'));
process.env.CODEX_HOME = path.join(H, 'codex'); process.env.PI_CODING_AGENT_DIR = path.join(H, 'pi');
process.env.HERMES_HOME = path.join(H, 'hermes'); process.env.AGY_HOME = path.join(H, 'agy'); process.env.XDG_DATA_HOME = path.join(H, 'share');
const { busyFrom, cliOf, findSession, conversation, harnessOf, helpersOf } = await import('./convo.mjs');
const { DatabaseSync } = await import('node:sqlite');
const T0 = Date.now(), cwd = path.join(H, 'team'); fs.mkdirSync(cwd);
const term = { cwd, created_ms: T0 - 5000 };
const jl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const iso = (ms) => new Date(ms).toISOString();

test('which CLI a terminal runs', () => {
  assert.equal(cliOf({ status: { app: 'codex' } }), 'codex');
  assert.equal(cliOf({ argv: ['env', 'TEAM_DIR=/x', 'opencode', '--prompt', 'hi'] }), 'opencode');
  assert.equal(cliOf({ argv: 'pi hello' }), 'pi');
  assert.equal(cliOf({ argv: ['hermes', '--yolo'] }), 'hermes');
  assert.equal(cliOf({ argv: ['claude-personal', '--agent', 'x'] }), 'claude');
});

test('Codex: the session that names them, read as user, assistant and commands', async () => {
  const d = new Date(), dir = path.join(H, 'codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const meta = (id, first) => [
    { timestamp: iso(T0), type: 'session_meta', payload: { id, cwd, originator: 'codex-tui', timestamp: iso(T0) } },
    { timestamp: iso(T0), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for x' }] } },
    { timestamp: iso(T0 + 1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: first }] } },
  ];
  fs.writeFileSync(path.join(dir, 'rollout-a.jsonl'), jl(meta('a', 'Your Herdr name is `bob`. Work.')));
  fs.writeFileSync(path.join(dir, 'rollout-b.jsonl'), jl([...meta('b', 'Your Herdr name is `ana`.\n\nStart your shift'),
    { timestamp: iso(T0 + 2), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Reading the rules.' }] } },
    { timestamp: iso(T0 + 3), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'text(await tools.exec_command({cmd:"cargo test -q",max_output_tokens:1}));' } },
    { timestamp: iso(T0 + 4), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'ls'] }) } },
    { timestamp: iso(T0 + 5), type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/main.rs\n@@' } },
    { timestamp: iso(T0 + 5), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'text(await tools.exec_command({cmd:`cd x\nmake`}));' } },
    { timestamp: iso(T0 + 5), type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'const cmds=[\n["tables","ls -la"],\n["watch","tail -f log"]];' } },
    { timestamp: iso(T0 + 6), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<hc from="t1 lucia">ship it</hc>' }] } },
  ]));
  fs.writeFileSync(path.join(dir, 'rollout-c.jsonl'), jl([{ timestamp: iso(T0), type: 'session_meta', payload: { id: 'c', cwd, originator: 'codex_exec' } }]));
  const f = await findSession('codex', term, 'ana');
  assert.equal(path.basename(f), 'rollout-b.jsonl', 'the one naming ana, not bob, and never a codex exec reviewer');
  const items = await conversation('codex', f);
  assert.deepEqual(items.map((x) => [x.role, x.text]), [
    ['user', 'Your Herdr name is `ana`.\n\nStart your shift'], ['assistant', 'Reading the rules.'],
    ['tool', 'Running cargo test -q'], ['tool', 'Running bash -lc ls'], ['tool', 'Editing main.rs'], ['tool', 'Running cd x (+1 more lines)'], ['tool', 'Running 2 commands: tables, watch'], ['user', '<hc from="t1 lucia">ship it</hc>'],
  ]);
  fs.appendFileSync(f, jl([{ timestamp: iso(T0 + 7), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] } }]));
  assert.equal((await conversation('codex', f)).at(-1).text, 'Done.', 'what was added since is read');
});

test('pi: the branch in use, from the last entry back', async () => {
  const dir = path.join(H, 'pi', 'sessions', `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`); fs.mkdirSync(dir, { recursive: true });
  const m = (id, parentId, message) => ({ type: 'message', id, parentId, timestamp: iso(T0), message });
  fs.writeFileSync(path.join(dir, `${iso(T0).replace(/[:.]/g, '-')}_x.jsonl`), jl([
    { type: 'session', version: 3, id: 's', timestamp: iso(T0), cwd },
    m('u1', null, { role: 'user', content: [{ type: 'text', text: 'Your Herdr name is `ana`. go' }] }),
    m('a1', 'u1', { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: 'echo hi' } }], stopReason: 'toolUse' }),
    m('r1', 'a1', { role: 'toolResult', toolCallId: 'c', content: [{ type: 'text', text: 'hi' }] }),
    m('a2', 'r1', { role: 'assistant', content: [{ type: 'text', text: 'old branch' }] }),
    m('a3', 'r1', { role: 'assistant', content: [{ type: 'text', text: 'All done' }], stopReason: 'stop' }),
  ]));
  const f = await findSession('pi', term, 'ana'); assert.ok(f);
  assert.deepEqual((await conversation('pi', f)).map((x) => x.text), ['Your Herdr name is `ana`. go', 'Running echo hi', 'All done']);
});

test('Antigravity: the conversation whose first message names them; the level comes out of the model id', async () => {
  const at = (id, rows) => { const d = path.join(H, 'agy', 'brain', id, '.system_generated', 'logs'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'transcript_full.jsonl'), jl(rows)); return path.join(d, 'transcript_full.jsonl'); };
  const u = (text) => ({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(T0), content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>` });
  at('other', [u('Your Herdr name is `bea`. go')]);
  const mine = at('mine', [u('Your Herdr name is `ana`. go'),
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(T0), model: 'gemini-4-neon-xhigh', thinking: 'hm', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls -la' } }, { name: 'read_file', args: { Path: '/a/b/AGENTS.md' } }] },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: iso(T0), content: 'tool output' },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(T0), model: 'gemini-4-neon-xhigh', content: 'Done' }]);
  assert.equal(cliOf({ argv: ['env', 'TEAM_DIR=x', '/h/.local/bin/agy', '--dangerously-skip-permissions'] }), 'agy');
  assert.equal(await findSession('agy', term, 'ana'), mine);
  assert.equal(await findSession('agy', term, 'cai'), '', 'one shared folder: never somebody else\'s');
  assert.deepEqual((await conversation('agy', mine)).map((x) => x.text), ['Your Herdr name is `ana`. go', 'Running ls -la', 'Reading AGENTS.md', 'Done']);
  assert.deepEqual(await harnessOf('agy', mine), { model: 'gemini-4-neon', effort: 'xhigh', provider: '' });
});

test('Hermes: its state.db, only the active messages', async () => {
  fs.mkdirSync(path.join(H, 'hermes')); const db = new DatabaseSync(path.join(H, 'hermes', 'state.db'));
  db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, cwd TEXT, started_at REAL); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, timestamp REAL, active INTEGER DEFAULT 1)");
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run('h1', 'cli', fs.realpathSync(cwd), T0 / 1000);
  const add = db.prepare('INSERT INTO messages (session_id, role, content, tool_calls, timestamp, active) VALUES (?, ?, ?, ?, ?, ?)');
  add.run('h1', 'user', 'Your Herdr name is `ana`. go', null, T0 / 1000, 1);
  add.run('h1', 'assistant', null, JSON.stringify([{ function: { name: 'terminal', arguments: '{"command": "echo hi"}' } }]), T0 / 1000, 1);
  add.run('h1', 'tool', '{"output":"hi"}', null, T0 / 1000, 1);
  add.run('h1', 'assistant', 'rewound', null, T0 / 1000, 0);
  add.run('h1', 'assistant', 'All done', null, T0 / 1000, 1);
  db.close();
  const f = await findSession('hermes', term, 'ana'); assert.match(f, /@h1$/);
  assert.deepEqual((await conversation('hermes', f)).map((x) => [x.role, x.text]), [['user', 'Your Herdr name is `ana`. go'], ['tool', 'Running echo hi'], ['assistant', 'All done']]);
});

test('opencode: its opencode.db, parts in order', async () => {
  fs.mkdirSync(path.join(H, 'share', 'opencode'), { recursive: true }); const db = new DatabaseSync(path.join(H, 'share', 'opencode', 'opencode.db'));
  db.exec('CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, parent_id TEXT, time_updated INTEGER); CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT); CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.prepare('INSERT INTO session VALUES (?, ?, NULL, ?)').run('ses_1', fs.realpathSync(cwd), T0);
  const msg = db.prepare('INSERT INTO message VALUES (?, ?, ?)'), part = db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)');
  msg.run('msg_1', 'ses_1', '{"role":"user"}'); part.run('prt_1', 'msg_1', 'ses_1', T0, JSON.stringify({ type: 'text', text: 'Your Herdr name is `ana`. go' }));
  msg.run('msg_2', 'ses_1', '{"role":"assistant"}'); part.run('prt_2', 'msg_2', 'ses_1', T0, '{"type":"step-start"}');
  part.run('prt_3', 'msg_2', 'ses_1', T0, JSON.stringify({ type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'echo hi' } } }));
  msg.run('msg_3', 'ses_1', '{"role":"assistant"}'); part.run('prt_4', 'msg_3', 'ses_1', T0, JSON.stringify({ type: 'text', text: 'All done' }));
  db.close();
  const f = await findSession('opencode', term, 'ana'); assert.match(f, /@ses_1$/);
  assert.deepEqual((await conversation('opencode', f)).map((x) => [x.role, x.text]), [['user', 'Your Herdr name is `ana`. go'], ['tool', 'Running echo hi'], ['assistant', 'All done']]);
});

test('in a turn or not, for a CLI Herdr does not know', () => {
  const now = 10 * 3600_000;
  assert.equal(busyFrom([{ role: 'user', ts: now - 60_000 }, { role: 'assistant', ts: now }], now), false, 'answered: idle');
  assert.equal(busyFrom([{ role: 'assistant', ts: 0 }, { role: 'tool', ts: 0 }], now), true, 'a command is running, however long');
  assert.equal(busyFrom([{ role: 'user', ts: now - 60_000 }], now), true, 'just asked: on it');
  assert.equal(busyFrom([{ role: 'user', ts: now - 3600_000 }], now), false, 'asked an hour ago with no answer: it stopped');
  assert.equal(busyFrom([], now), false);
});

test('the model and reasoning level each session last used', async () => {
  const f = path.join(H, 'claude.jsonl');
  fs.writeFileSync(f, jl([
    { type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [] } },
    { type: 'api-request', querySource: 'repl_main_thread', params: { model: 'claude-opus-5-5', output_config: { effort: 'high' } } },
    { type: 'api-request', querySource: 'compact', params: { model: 'claude-haiku-5-5' } },
  ]));
  assert.deepEqual(await harnessOf('claude', f), { model: 'claude-opus-5-5', effort: 'high', provider: '' });
  fs.appendFileSync(f, jl([{ type: 'api-request', querySource: 'repl_main_thread:x', params: { model: 'claude-fable-5-2', output_config: { effort: 'max' } } }]));
  assert.equal((await harnessOf('claude', f)).model, 'claude-fable-5-2', 'a /model since then shows');
  const pad = { type: 'user', message: { content: 'y'.repeat(1_000_000) } }; // far more added than one tail: read the tail again, not everything since
  fs.appendFileSync(f, jl([pad, pad, pad, pad, pad, pad, { type: 'api-request', querySource: 'repl_main_thread', params: { model: 'claude-sonnet-5-6', output_config: { effort: 'low' } } }]));
  assert.deepEqual(await harnessOf('claude', f), { model: 'claude-sonnet-5-6', effort: 'low', provider: '' }, 'after a large growth');
  const x = path.join(H, 'codex.jsonl'), big = { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'x'.repeat(1_000_000) }] } };
  fs.writeFileSync(x, jl([{ type: 'turn_context', payload: { model: 'gpt-6.2-sol', collaboration_mode: { settings: { reasoning_effort: 'max' } } } }, big, big, big, big, big]));
  assert.deepEqual(await harnessOf('codex', x), { model: 'gpt-6.2-sol', effort: 'max', provider: '' }, 'named only at the turn start, megabytes back');
  const p = path.join(H, 'pi.jsonl');
  fs.writeFileSync(p, jl([{ type: 'model_change', provider: 'openai', modelId: 'gpt-x' }, { type: 'thinking_level_change', thinkingLevel: 'high' }]));
  assert.deepEqual(await harnessOf('pi', p), { model: 'gpt-x', effort: 'high', provider: 'openai' });
  const oc = await findSession('opencode', term, 'ana');
  const db = new DatabaseSync(splitDb(oc)); db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('msg_9', 'ses_1', JSON.stringify({ role: 'assistant', modelID: 'kimi-k3', providerID: 'openrouter', variant: 'high' })); db.close();
  assert.deepEqual(await harnessOf('opencode', oc), { model: 'kimi-k3', provider: 'openrouter', effort: 'high' });
  const hdb = new DatabaseSync(path.join(H, 'hermes', 'state.db')); hdb.exec('ALTER TABLE sessions ADD COLUMN model TEXT; ALTER TABLE sessions ADD COLUMN model_config TEXT');
  hdb.prepare('UPDATE sessions SET model = ?, model_config = ? WHERE id = ?').run('hermes-5', '{"reasoning_effort":"low"}', 'h1'); hdb.close();
  assert.deepEqual(await harnessOf('hermes', await findSession('hermes', term, 'ana')), { model: 'hermes-5', effort: 'low' });
});
const splitDb = (x) => x.slice(0, x.lastIndexOf('@'));

test.after(() => fs.rmSync(H, { recursive: true, force: true }));

test('Antigravity: a conversation that later quotes someone else\'s start message is still not theirs', async () => {
  const d = path.join(H, 'agy', 'brain', 'quoter', '.system_generated', 'logs'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'transcript_full.jsonl'), jl([
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: iso(T0), content: '<USER_REQUEST>\nYour Herdr name is `lead`. go\n</USER_REQUEST>' },
    { step_index: 1, source: 'MODEL', type: 'GENERIC', created_at: iso(T0), content: 'their handover says: Your Herdr name is `dan`. carry on' }]));
  assert.equal(await findSession('agy', term, 'dan'), '');
  assert.match(await findSession('agy', term, 'lead'), /quoter/);
});

// Helpers: the sub-agents a session started, from each CLI's own record (convo.mjs helpersOf)
const AG = path.join(H, 'agy-helpers'), PID = '11111111-1111-1111-1111-111111111111';
const agyConv = (id, rows) => { const d = path.join(AG, 'brain', id, '.system_generated', 'logs'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'transcript_full.jsonl'), jl(rows)); return path.join(d, 'transcript_full.jsonl'); };
const fromParent = (pid, brief) => ({ step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', created_at: iso(T0 - 60_000), content: `<SYSTEM_MESSAGE>\n[Message] timestamp=x sender=${pid} priority=MESSAGE_PRIORITY_HIGH content=${brief}\n</SYSTEM_MESSAGE>` });
const parentFile = agyConv(PID, [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: iso(T0), content: '<USER_REQUEST>\nYour Herdr name is `ines`.\n</USER_REQUEST>' }]);
const C1 = '22222222-2222-2222-2222-222222222222', C2 = '33333333-3333-3333-3333-333333333333', C3 = '44444444-4444-4444-4444-444444444444';
agyConv(C1, [fromParent(PID, 'Investigate (since Dec 3) repo A\nthen write it up'), { step_index: 1, type: 'PLANNER_RESPONSE', created_at: iso(T0), tool_calls: [{ name: 'run_command', args: { CommandLine: 'gh api x' } }] }]);
agyConv(C2, [fromParent(PID, 'Check repo B'), { step_index: 1, type: 'PLANNER_RESPONSE', created_at: iso(T0), content: 'Summary: B is fine' }]);
agyConv(C3, [fromParent('99999999-9999-9999-9999-999999999999', 'not ours')]);
const age = (f, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(f, t, t); };

test('Antigravity helpers: children whose first message is from the parent; done when their turn ended', async () => {
  age(path.join(AG, 'brain', C2, '.system_generated', 'logs', 'transcript_full.jsonl'), 60_000);
  const w = await helpersOf('agy', parentFile);
  assert.deepEqual(w.map((x) => [x.label, x.done]), [['Investigate repo A', false], ['Check repo B', true]], 'the "(since …)" aside is dropped from the label');
  assert.equal(w[0].type, 'subagent'); assert.match(w[0].brief, /then write it up/);
  assert.deepEqual((await conversation('agy', w[0].file)).map((x) => x.text), ['Running gh api x']);
});

test('Antigravity helpers: its own index, when there, says whose they are and whether they run', async () => {
  const db = new DatabaseSync(path.join(AG, 'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, parent_conversation_id TEXT, status TEXT, not_fully_idle NUMERIC, killed NUMERIC)');
  const ins = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)');
  ins.run(C1, PID, 'CASCADE_RUN_STATUS_IDLE', 0, 0); ins.run(C2, PID, 'CASCADE_RUN_STATUS_RUNNING', 1, 0); db.close();
  assert.deepEqual((await helpersOf('agy', parentFile)).map((x) => [x.label, x.done]), [['Investigate repo A', true], ['Check repo B', false]]);
  fs.rmSync(path.join(AG, 'conversation_summaries.db'));
});

test('Codex helpers: rollouts that name the parent thread; done on task_complete; nickname and path as the label', async () => {
  const d = new Date(), dir = path.join(H, 'codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const roll = (n, payload, rest = []) => { const f = path.join(dir, n); fs.writeFileSync(f, jl([{ timestamp: iso(T0 - 60_000), type: 'session_meta', payload: { timestamp: iso(T0 - 60_000), ...payload } }, ...rest])); return f; };
  const parent = roll('rollout-p.jsonl', { id: 'thread-p', cwd, originator: 'codex-tui' });
  roll('rollout-a.jsonl', { id: 'thread-a', parent_thread_id: 'thread-p', agent_nickname: 'Turing', agent_path: '/root/red_test', agent_role: 'worker' },
    [{ timestamp: iso(T0), type: 'event_msg', payload: { type: 'task_started' } }]);
  roll('rollout-b.jsonl', { id: 'thread-b', source: { subagent: { thread_spawn: { parent_thread_id: 'thread-p', agent_nickname: 'Popper', agent_path: '/root/safety' } } } },
    [{ timestamp: iso(T0), type: 'event_msg', payload: { type: 'task_started' } }, { timestamp: iso(T0), type: 'event_msg', payload: { type: 'task_complete' } }]);
  roll('rollout-c.jsonl', { id: 'thread-c', parent_thread_id: 'thread-other' });
  const w = await helpersOf('codex', parent);
  assert.deepEqual(w.map((x) => [x.label, x.type, x.done]).sort(), [['Popper · safety', '', true], ['Turing · red_test', 'worker', false]]);
});

test('opencode helpers: sessions with the parent_id; done when the last answer did not stop for a tool', async () => {
  const f = path.join(H, 'oc-helpers.db'), db = new DatabaseSync(f);
  db.exec('CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, time_created INTEGER, time_updated INTEGER); CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT)');
  const s = db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?)'), m = db.prepare('INSERT INTO message VALUES (?, ?, ?)');
  s.run('ses_a', 'ses_p', 'Find the config (@explore subagent)', T0 - 60_000, T0 - 60_000); m.run('m1', 'ses_a', JSON.stringify({ role: 'assistant', time: { completed: 1 }, finish: 'stop' }));
  s.run('ses_b', 'ses_p', 'Map the UI (@explore subagent)', T0 - 60_000, T0 - 60_000); m.run('m2', 'ses_b', JSON.stringify({ role: 'assistant', time: { completed: 1 }, finish: 'tool-calls' }));
  s.run('ses_c', 'ses_x', 'Elsewhere', T0, T0); db.close();
  assert.deepEqual((await helpersOf('opencode', `${f}@ses_p`)).map((x) => [x.label, x.type, x.done, x.file.endsWith('@' + (x.done ? 'ses_a' : 'ses_b'))]),
    [['Find the config', 'explore', true, true], ['Map the UI', 'explore', false, true]]);
});

test('helpers: none for a CLI without sub-agents or without a session', async () => {
  assert.deepEqual(await helpersOf('pi', '/nope'), []); assert.deepEqual(await helpersOf('agy', ''), []);
});

test('Codex: a temp quoting the person it copies, a sub-agent with the parent\'s history, a session seen in its first second', async () => {
  const d = new Date(), dir = path.join(H, 'codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const t2 = { cwd: path.join(H, 'team2'), created_ms: T0 - 5000 }; fs.mkdirSync(t2.cwd, { recursive: true });
  const meta = (id, extra = {}) => ({ timestamp: iso(T0), type: 'session_meta', payload: { id, timestamp: iso(T0), cwd: t2.cwd, originator: 'codex-tui', ...extra } });
  const said = (text) => ({ timestamp: iso(T0), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
  const put = (n, rows) => { const f = path.join(dir, n); fs.writeFileSync(f, jl(rows)); return f; };
  const temp = put('rollout-temp.jsonl', [meta('t-temp'), said('Your Herdr name is `dev7`.\n\nYou are Dev. Your Herdr name is `dev`.')]);
  const lead = put('rollout-lead.jsonl', [meta('t-lead'), said('Your Herdr name is `lead`. go')]);
  put('rollout-lead-sub.jsonl', [meta('t-sub', { parent_thread_id: 't-lead', source: { subagent: { thread_spawn: { parent_thread_id: 't-lead' } } } }), said('Your Herdr name is `lead`. go')]);
  const fresh = put('rollout-dev.jsonl', [{ ...meta('t-dev'), payload: { ...meta('t-dev').payload, timestamp: iso(T0 - 600_000) } }]); // started before the terminal: the fallback cannot pick it
  assert.equal(await findSession('codex', t2, 'dev'), '', 'the temp quotes them, but it is not theirs; their own has no first message yet');
  fs.appendFileSync(fresh, jl([said('Your Herdr name is `dev`. go')]));
  assert.equal(await findSession('codex', t2, 'dev'), fresh, 'read again once it grew');
  assert.equal(await findSession('codex', t2, 'dev7'), temp);
  assert.equal(await findSession('codex', t2, 'lead'), lead, 'never the sub-agent that copied their history');
});

