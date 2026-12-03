// node steps.test.mjs — the wall's coarse step for every status the office meets, and the ✓ from linked Verifications.
import assert from 'node:assert/strict';
import { stepOf, verifyOf, STEPS } from './steps.mjs';

// MAR (jira-protocol, 30-nov-2026): Feature/Bug, Task, Verification, Implementation; and the local board's names
const want = {
  Later: 0, Next: 0, Discovery: 0, 'To Do': 0, 'Ready for development': 0, Reopened: 0, 'Test Design': 0,
  'In Progress': 1, 'En curso': 1, Blocked: 1,
  'In Review': 2,
  Dev: 3, Verification: 3, 'In execution': 3, Failed: 3,
  Stg: 4, Validation: 4, 'Ready for release': 4, Released: 4, Done: 4, Finalizada: 4, 'En cliente': 4, Passed: 4,
};
for (const [s, i] of Object.entries(want)) assert.equal(stepOf(s).i, i, s);
assert.equal(stepOf('Done').label, 'done'); assert.equal(stepOf('Stg').label, 'validation'); assert.equal(stepOf(' in progress ').label, 'development');
assert.deepEqual(stepOf('Rejected'), { i: -1, label: 'Rejected' }); // not a step: shown as it is
assert.deepEqual(stepOf('Waiting for customer'), { i: -1, label: 'Waiting for customer' });
assert.deepEqual(stepOf(''), { i: -1, label: '' });
assert.equal(new Set(STEPS.flatMap(([, , ss]) => ss)).size, STEPS.flatMap(([, , ss]) => ss).length, 'a status in two steps');

const url = (k) => `https://x/browse/${k}`;
const V = (key, status) => ({ key, type: 'Verification', status, link: 'Relates' });
assert.equal(verifyOf([], url), null);                                                   // missing
assert.equal(verifyOf([{ key: 'T-1', type: 'Task', status: 'Done' }], url), null);       // no Verification linked
assert.deepEqual(verifyOf([V('V-1', 'Passed')], url), { key: 'V-1', status: 'Passed', url: 'https://x/browse/V-1', state: 'passed', n: 1 });
assert.equal(verifyOf([V('V-1', 'Passed'), V('V-2', 'In execution')], url).state, 'open');   // all must pass
assert.equal(verifyOf([V('V-1', 'Passed'), V('V-2', 'In execution')], url).key, 'V-2');
assert.equal(verifyOf([V('V-1', 'Passed'), V('V-2', 'Failed')], url).state, 'failed');       // a failure wins
assert.equal(verifyOf([V('V-1', 'Passed'), V('V-3', 'Rejected'), V('V-4', 'Duplicated')], url).state, 'passed'); // not counted
assert.equal(verifyOf([V('V-3', 'Rejected')], url), null);
assert.equal(verifyOf([{ key: 'V-5', type: 'verification', status: 'passed' }], url).state, 'passed'); // case
console.log('steps.test.mjs: all good');
