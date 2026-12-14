// The peer review rule of CONTRIBUTING.md as a pure function: a pull request from outside the maintainers is taken
// into consideration once two people other than its author and other than the maintainers approved its head commit,
// one with a technical review and the other with a direction review. The workflows read GitHub and write the label;
// this file decides only from the data they give it.

export const PEER_APPROVED_LABEL = 'peer-approved';
export const TECHNICAL_HEADING = 'Technical review';
export const DIRECTION_HEADING = 'Direction review';

// The states that change a reviewer's verdict. A review of state COMMENTED leaves an earlier approval in place, as
// GitHub itself counts it.
const VERDICT_STATES = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

// The text under a "## <heading>" line of a review body, up to the next heading of level one or two. HTML comments
// are dropped first, so the template's guidance left in place counts as empty.
export function sectionText(body, heading) {
  const lines = (body ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const title = new RegExp(`^##\\s+${heading}\\s*$`, 'i');
  const start = lines.findIndex((line) => title.test(line.trim()));
  if (start < 0) {
    return '';
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line.trim()));
  return rest.slice(0, end < 0 ? rest.length : end).join('\n').trim();
}

// Each peer's latest verdict, in the order GitHub lists the reviews, which is the order they were submitted.
function latestPeerVerdicts({ author, reviews }) {
  const verdicts = new Map();
  for (const review of reviews) {
    if (review.login === author || review.maintainer || !VERDICT_STATES.has(review.state)) {
      continue;
    }
    verdicts.set(review.login, review);
  }
  return [...verdicts.values()];
}

// The pair of two distinct reviewers, one technical and one direction, or null. A reviewer whose approval holds both
// sections may fill either role, never both.
function pairOf({ technical, direction }) {
  for (const tech of technical) {
    const other = direction.find((review) => review.login !== tech.login);
    if (other) {
      return { technical: tech.login, direction: other.login };
    }
  }
  return null;
}

// reviews: [{ login, maintainer, state, commitId, body }] in the order GitHub lists them. `maintainer` is true for a
// reviewer who holds the repository, as the workflow found from author_association and the collaborator permission.
export function peerApproval({ author, headSha, reviews }) {
  const approvals = latestPeerVerdicts({ author, reviews })
    .filter((review) => review.state === 'APPROVED' && review.commitId === headSha);
  const technical = approvals.filter((review) => sectionText(review.body, TECHNICAL_HEADING) !== '');
  const direction = approvals.filter((review) => sectionText(review.body, DIRECTION_HEADING) !== '');
  const pair = pairOf({ technical, direction });
  return {
    approved: pair !== null,
    approvers: approvals.map((review) => review.login),
    hasTechnical: technical.length > 0,
    hasDirection: direction.length > 0,
    technical: pair?.technical ?? null,
    direction: pair?.direction ?? null,
  };
}

// GitHub cuts a commit status description at 140 characters.
const STATUS_DESCRIPTION_LIMIT = 140;

// The commit status the pull request's checks show under the name Peer review: success once the rule holds or for a
// maintainer's pull request, pending with what is missing otherwise.
export function peerReviewStatus(result, { maintainerPull }) {
  if (maintainerPull) {
    return { state: 'success', description: 'A maintainer\'s pull request needs no peer review.' };
  }
  if (result.approved) {
    const done = `2 of 2 peer approvals: technical by ${result.technical}, direction by ${result.direction}.`;
    const description = `${done} A maintainer reviews it next.`;
    return { state: 'success', description: description.slice(0, STATUS_DESCRIPTION_LIMIT) };
  }
  const count = Math.min(result.approvers.length, 1);
  const missing = [];
  if (!result.hasTechnical) {
    missing.push('a technical review');
  }
  if (!result.hasDirection) {
    missing.push('a direction review');
  }
  const need = missing.length > 0 ? missing.join(' and ') : 'a second person for the other review';
  const description = `${count} of 2 peer approvals on the latest commit. Missing: ${need}.`;
  return { state: 'pending', description: description.slice(0, STATUS_DESCRIPTION_LIMIT) };
}
