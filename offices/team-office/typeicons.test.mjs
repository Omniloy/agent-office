// The icon of a ticket's type (public/js/typeicons.js, what the wall draws before each card's key).
// Run: node --test typeicons.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ICONS, typeKind, drawTypeIcon } from './public/js/typeicons.js';

test('each kind of ticket gets its own icon, whatever the case or the language of its name', () => {
  const want = { Epic: 'epic', Bug: 'bug', Task: 'task', 'Sub-task': 'subtask', Subtarea: 'subtask', Verification: 'verification', Validation: 'validation',
    Feature: 'story', Story: 'story', 'New Feature': 'feature', Improvement: 'improvement', Regression: 'change', Implementation: 'page', TAREA: 'task', ' bugs ': 'bug' };
  for (const [name, kind] of Object.entries(want)) assert.equal(typeKind(name), kind, name);
  assert.equal(typeKind('Something of ours'), 'other'); // a type nobody listed still gets a mark
  assert.equal(typeKind(''), ''); assert.equal(typeKind(undefined), ''); // no type: no icon
  const four = ['epic', 'task', 'bug', 'verification'].map((k) => ICONS[k].join(' '));
  assert.equal(new Set(four).size, 4); // the four the owner tells apart are four different drawings
  for (const kind of new Set(Object.values(want))) assert.ok(ICONS[kind], kind);
});

test('the icon is drawn where asked, at the size asked, and nothing is drawn for a card with no type', () => {
  const calls = []; globalThis.Path2D = class { constructor(d) { this.d = d; } };
  const g = { save() { calls.push('save'); }, restore() { calls.push('restore'); }, translate(x, y) { calls.push(['at', x, y]); }, scale(a) { calls.push(['scale', a]); }, stroke(p) { calls.push(['stroke', p.d, this.strokeStyle]); } };
  assert.equal(drawTypeIcon(g, 'Bug', 30, 40, 24), 24);
  assert.deepEqual(calls[1], ['at', 30, 40]); assert.deepEqual(calls[2], ['scale', 1.5]);
  assert.deepEqual(calls[3], ['stroke', ICONS.bug[1], ICONS.bug[0]]); assert.equal(calls.at(-1), 'restore');
  calls.length = 0; assert.equal(drawTypeIcon(g, '', 0, 0), 0); assert.deepEqual(calls, []);
});
