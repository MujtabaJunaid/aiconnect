// The invitation to fix an issue, as pure functions: an issue a contributor opened that no pull request has taken on
// three hours after it was opened gets one comment that invites a pull request and states the peer review rule. On
// tensorpass/aiconnect from 8 to 14 December 2026, a contributor's issue got its first pull request after a median
// of 6 minutes, 68% within 6 hours and 80% within 3 days, so an issue still alone after three hours is one the
// first wave left.
// Two kinds of issue get no invitation: a feature request, which waits for a maintainer's decision before anyone
// builds it, and an issue about AI Wallet, whose code is not public. An issue is about AI Wallet when it carries the
// label wallet, or when its bug report form names AI Wallet as its part; the run then adds the label.

export const INVITE_MARKER = '<!-- issue-invite -->';
export const INVITE_AFTER_MS = 3 * 60 * 60 * 1000;
export const WALLET_LABEL = 'wallet';
// The option of the bug report form's Part (.github/ISSUE_TEMPLATE/bug_report.yml) for AI Wallet.
export const WALLET_PART = 'AI Wallet (the extension or the TensorPass app)';
const PROPOSAL_LABEL = 'enhancement';

// The answer of the form's Part, as GitHub writes a form's answers into the issue body under "### <label>".
export function partOf(body) {
  const lines = (body ?? '').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === '### Part');
  if (start < 0) {
    return '';
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('### '));
  return rest.slice(0, end < 0 ? rest.length : end).join('\n').trim();
}

export function walletPart(body) {
  return partOf(body) === WALLET_PART;
}

// Whether the issue is of a kind no contributor's pull request can take on now.
export function invitable({ labels, body }) {
  const names = new Set(labels);
  return !names.has(PROPOSAL_LABEL) && !names.has(WALLET_LABEL) && !walletPart(body);
}

// Whether the issue gets the invitation now.
export function inviteDue({ createdAt, now, maintainer, hasPullRequest, invited }) {
  const age = now - Date.parse(createdAt);
  return age >= INVITE_AFTER_MS && !maintainer && !hasPullRequest && !invited;
}

// Whether a timeline event of the issue is a pull request that names it.
export function isPullRequestReference(event) {
  return event.event === 'cross-referenced' && Boolean(event.source?.issue?.pull_request);
}

export function invitationText(contributingUrl) {
  return [
    INVITE_MARKER,
    'Thanks for this issue. No pull request has taken it on yet, so feel free to open one.',
    '',
    'A good pull request fixes the cause where it starts, stays within this issue and follows the direction of the'
      + ' project. It is taken into consideration once two people other than you have approved its latest commit,'
      + ' one with a technical review and one with a direction review, and a maintainer then reviews it and decides.',
    '',
    `CONTRIBUTING.md gives the rule and the direction: ${contributingUrl}#how-a-pull-request-gets-considered`,
  ].join('\n');
}
