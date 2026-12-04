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
const { busyFrom, cliOf, findSession, conversation, harnessOf } = await import('./convo.mjs');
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
