// The peer review rule: which approvals count toward the label peer-approved and which the rule ignores.

import assert from 'node:assert/strict';
import test from 'node:test';
import { isMaintainerAssociation } from './gitHub.mjs';
import { peerApproval, peerReviewStatus, sectionText } from './peerReview.mjs';

const AUTHOR = 'author';
const HEAD = 'head-sha';
const OLD = 'old-sha';
const TECHNICAL = '## Technical review\n\nRan npm test and the demo on the panel module, no regression.';
const DIRECTION = '## Direction review\n\nFollows rule 3: the fix sits where the value is produced.';

function approval(login, body, overrides = {}) {
  return { login, maintainer: false, state: 'APPROVED', commitId: HEAD, body, ...overrides };
}

function verdict(reviews) {
  return peerApproval({ author: AUTHOR, headSha: HEAD, reviews });
}

test('a technical review and a direction review by two peers on the head commit pass', () => {
  const result = verdict([approval('ana', TECHNICAL), approval('ben', DIRECTION)]);
  assert.deepEqual(result, {
    approved: true, approvers: ['ana', 'ben'], hasTechnical: true, hasDirection: true,
    technical: 'ana', direction: 'ben',
  });
});

test("the author's own approval is ignored", () => {
  const result = verdict([approval(AUTHOR, TECHNICAL), approval('ben', DIRECTION)]);
  assert.equal(result.approved, false);
  assert.deepEqual(result.approvers, ['ben']);
});

test("a maintainer's approval is ignored", () => {
  const result = verdict([approval('ana', TECHNICAL, { maintainer: true }), approval('ben', DIRECTION)]);
  assert.equal(result.approved, false);
  assert.deepEqual(result.approvers, ['ben']);
});

test('an approval of an older commit is ignored', () => {
  const result = verdict([approval('ana', TECHNICAL, { commitId: OLD }), approval('ben', DIRECTION)]);
  assert.equal(result.approved, false);
  assert.deepEqual(result.approvers, ['ben']);
});

test('two technical reviews do not pass', () => {
  const result = verdict([approval('ana', TECHNICAL), approval('ben', TECHNICAL)]);
  assert.equal(result.approved, false);
});

test('one reviewer whose approval holds both sections counts once', () => {
  const both = `${TECHNICAL}\n\n${DIRECTION}`;
  assert.equal(verdict([approval('ana', both)]).approved, false);
  const result = verdict([approval('ana', both), approval('ben', TECHNICAL)]);
  assert.deepEqual(result, {
    approved: true, approvers: ['ana', 'ben'], hasTechnical: true, hasDirection: true,
    technical: 'ben', direction: 'ana',
  });
});

test('a later request for changes or a dismissal withdraws the approval', () => {
  const changes = approval('ana', '', { state: 'CHANGES_REQUESTED' });
  assert.equal(verdict([approval('ana', TECHNICAL), changes, approval('ben', DIRECTION)]).approved, false);
  const dismissed = approval('ana', TECHNICAL, { state: 'DISMISSED' });
  assert.equal(verdict([dismissed, approval('ben', DIRECTION)]).approved, false);
  const comment = approval('ana', 'Looks fine.', { state: 'COMMENTED' });
  assert.equal(verdict([approval('ana', TECHNICAL), comment, approval('ben', DIRECTION)]).approved, true);
});

test('a heading left with only the template guidance counts as empty', () => {
  const body = '## Technical review\n\n<!-- What you ran and what you checked. -->\n\n## Direction review\n\nRule 1.';
  assert.equal(sectionText(body, 'Technical review'), '');
  assert.equal(sectionText(body, 'Direction review'), 'Rule 1.');
});

test('the owner, members and collaborators are maintainers', () => {
  assert.deepEqual(
    ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE'].map(isMaintainerAssociation),
    [true, true, true, false, false],
  );
});

test('the Peer review status says how many peer approvals the latest commit has and what is missing', () => {
  assert.deepEqual(peerReviewStatus(verdict([]), { maintainerPull: false }), {
    state: 'pending',
    description: '0 of 2 peer approvals on the latest commit. Missing: a technical review and a direction review.',
  });
  assert.deepEqual(peerReviewStatus(verdict([approval('ana', TECHNICAL)]), { maintainerPull: false }), {
    state: 'pending',
    description: '1 of 2 peer approvals on the latest commit. Missing: a direction review.',
  });
  const both = approval('ana', `${TECHNICAL}\n\n${DIRECTION}`);
  assert.equal(peerReviewStatus(verdict([both]), { maintainerPull: false }).description,
    '1 of 2 peer approvals on the latest commit. Missing: a second person for the other review.');
  const done = peerReviewStatus(verdict([approval('ana', TECHNICAL), approval('ben', DIRECTION)]), {
    maintainerPull: false,
  });
  assert.equal(done.state, 'success');
  assert.match(done.description, /^2 of 2 peer approvals: technical by ana, direction by ben\./);
  assert.equal(peerReviewStatus(verdict([]), { maintainerPull: true }).state, 'success');
});
