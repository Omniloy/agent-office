// A building on a machine of the owner's (team-peer own): the switch, and its For you in this building's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const H = fs.mkdtempSync(path.join(os.tmpdir(), 'own-building-'));
process.env.HOME = H;
const w = (f, d) => { fs.mkdirSync(path.dirname(path.join(H, f)), { recursive: true }); fs.writeFileSync(path.join(H, f), JSON.stringify(d)); };
w('.omniloy-team/floors.json', [{ id: 'dev', name: 'Dev', port: 4317, dir: '.omniloy-team' }]);
w('.omniloy-team/team.json', { personas: [{ herdrName: 'dev1', name: 'Dev One', color: '#123456' }] });
w('.omniloy-team/requests.json', { items: [] });
w('.omniloy-team/peers.json', { me: { id: 'home1', name: 'Home', owner: 'O' }, peers: { abcd1234: { id: 'abcd1234', name: 'Server Building', status: 'on', key: 'k' } } });
const peer = (...a) => execFileSync('python3', [path.join(ROOT, 'bin/team-peer'), ...a], { env: { ...process.env, HOME: H }, encoding: 'utf8' });
const { createHub } = await import('./hub.mjs');
after(() => setTimeout(() => process.exit(0), 50)); // the hub keeps timers running

test('team-peer own: off unless switched on, and only on|off', () => {
  assert.match(peer('own', 'Server'), /guest/);
  assert.match(peer('own', 'Server', 'on'), /yours/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(H, '.omniloy-team/peers.json'), 'utf8')).peers.abcd1234.own, true);
  assert.throws(() => peer('own', 'Server', 'yes'));
  assert.match(peer('own', 'Server', 'off'), /guest/);
});

test("an own building's For you is in this one's, opening through its door; a stale feed is not", async () => {
  const items = [{ id: 'abcd1234:r5', port: 7101, kind: 'request', who: 'Lead', from: 'lead', color: '#22d3ee', title: 'Approve the plan', office: 'Server Building · Infra', created: '2026-12-09T10:00:00' }];
  w('.omniloy-team/push/peer-abcd1234.json', { ts: Date.now(), building: 'Server Building', items });
  w('.omniloy-team/push/peer-old.json', { ts: Date.now() - 5 * 60_000, building: 'Old', items: [{ ...items[0], id: 'old:r1' }] });
  const hub = createHub({ port: 4317, stuck: () => [], agents: async () => [], theme: () => ({}), teamDir: path.join(H, '.omniloy-team') });
  const got = (await hub.attention()).filter((x) => x.id.includes(':'));
  assert.deepEqual(got.map((x) => [x.id, x.port, x.office]), [['abcd1234:r5', 7101, 'Server Building · Infra']]);
});
