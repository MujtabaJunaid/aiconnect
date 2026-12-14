// The notice's review blocks: a block pasted as it is counts for nothing, and one with the reviewer's text counts.

import assert from 'node:assert/strict';
import test from 'node:test';
import { DIRECTION_HEADING, sectionText, TECHNICAL_HEADING } from './peerReview.mjs';
import { NOTICE_MARKER, noticeText, reviewBlock } from './peerReviewNotice.mjs';

const inside = (block) => block.split('\n').slice(1, -1).join('\n');

test('a review block pasted without the reviewer\'s text counts for nothing, and with it the section counts', () => {
  const pasted = inside(reviewBlock(TECHNICAL_HEADING, 'Write your text below this line.'));
  assert.equal(sectionText(pasted, TECHNICAL_HEADING), '');
  assert.equal(sectionText(`${pasted}\nRan npm test at 4ff51b0: 1490 passed.`, TECHNICAL_HEADING),
    'Ran npm test at 4ff51b0: 1490 passed.');
});

test('the notice carries its marker, both review blocks and the link to the rule', () => {
  const text = noticeText({ ruleUrl: 'https://example.test/CONTRIBUTING.md#rule' });
  assert.ok(text.startsWith(NOTICE_MARKER));
  assert.ok(text.includes(`## ${TECHNICAL_HEADING}`));
  assert.ok(text.includes(`## ${DIRECTION_HEADING}`));
  assert.ok(text.endsWith('https://example.test/CONTRIBUTING.md#rule'));
});
