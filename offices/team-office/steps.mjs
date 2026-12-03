// Team office: the step and the ✓ verified shown on each wall card (server.mjs refreshJira; steps.test.mjs).
// The wall shows where each card is as one of five coarse steps, from its Jira (or local board) status. The ONE place
// to change the mapping: [step, label, statuses] (lower case; MAR names since 30-nov-2026 from the jira-protocol skill,
// and the local board's). A status not listed here is shown as it is.
export const STEPS = [
  [0, 'plan', ['later', 'next', 'discovery', 'backlog', 'to do', 'ready for development', 'reopened', 'test design', 'validation plan', 'approved plan']],
  [1, 'development', ['in progress', 'en curso', 'blocked', 'issues']],
  [2, 'PR', ['in review', 'code review', 'ready for review']],
  [3, 'verification', ['dev', 'verification', 'in execution', 'failed']],
  [4, 'validation', ['stg', 'validation', 'ready for release']],
  [4, 'done', ['released', 'done', 'finalizada', 'en cliente', 'passed', 'validated']],
];
const STEP_OF = new Map(STEPS.flatMap(([i, label, ss]) => ss.map((x) => [x, { i, label }])));
export function stepOf(status) { const s = String(status || '').trim(); return STEP_OF.get(s.toLowerCase()) || { i: -1, label: s }; }
// ✓ verified: from the linked Verification card(s) (Dev protocol: a Feature is verified when its Verifications are
// Passed; Rejected/Duplicated do not count). Read from the same search (--links), never an extra call. Not a guarantee:
// an agent moves Jira.
export function verifyOf(links, urlOf) {
  const v = (links || []).filter((l) => /^verification$/i.test(l.type) && !/^(rejected|duplicated)$/i.test(l.status));
  if (!v.length) return null;
  const failed = v.find((l) => /^failed$/i.test(l.status)), open = v.find((l) => !/^passed$/i.test(l.status));
  const pick = failed || open || v[0];
  return { key: pick.key, status: pick.status, url: urlOf(pick.key), state: failed ? 'failed' : open ? 'open' : 'passed', n: v.length };
}
