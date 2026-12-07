// For you lists the drafts in the owner's name from every floor, each opening on its author's floor.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const H = fs.mkdtempSync(path.join(os.tmpdir(), 'drafts-foryou-'));
process.env.HOME = H;
const w = (f, d) => { fs.mkdirSync(path.dirname(path.join(H, f)), { recursive: true }); fs.writeFileSync(path.join(H, f), JSON.stringify(d)); };
w('.omniloy-team/floors.json', [{ id: 'dev', name: 'Dev', port: 4317, dir: '.omniloy-team' }, { id: 'biz', name: 'Business', port: 4318, dir: '.omniloy-biz' }]);
w('.omniloy-team/team.json', { personas: [{ herdrName: 'dev1', name: 'Dev One', color: '#123456' }] });
w('.omniloy-biz/team.json', { personas: [{ herdrName: 'biz1', name: 'Biz One', color: '#654321' }] });
w('.omniloy-team/requests.json', { items: [] });
w('.omniloy-biz/drafts.json', { drafts: [
  { id: 7, status: 'open', from: 'dev1', subject: 'Release notes for the client', created: '2026-12-07T10:00:00' },
  { id: 8, status: 'open', from: 'biz1', channel: 'calendar', title: 'Call with a partner', created: '2026-12-07T11:00:00' },
  { id: 9, status: 'sent', from: 'biz1', subject: 'Already sent', created: '2026-12-07T09:00:00' },
] });
const { createHub } = await import('./hub.mjs');

test('open drafts from any floor are in For you, on their author\'s floor; sent ones are not', async () => {
  const hub = createHub({ port: 4317, stuck: () => [], agents: async () => [], theme: () => ({}), teamDir: path.join(H, '.omniloy-team') });
  const items = (await hub.attention()).filter((x) => x.kind === 'draft');
  assert.deepEqual(items.map((x) => [x.id, x.port, x.title]), [['d8', 4318, 'Call with a partner'], ['d7', 4317, 'Release notes for the client']]);
  assert.equal(items.find((x) => x.id === 'd8').color, '#654321', "the author's colour");
  assert.equal(items.find((x) => x.id === 'd7').office, 'Dev');
});
after(() => setTimeout(() => process.exit(0), 50)); // the hub keeps timers (push, scans) running
