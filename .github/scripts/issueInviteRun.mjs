// The step of issue-invite.yml: it reads the open issues and posts the invitation of issueInvite.mjs on each one that
// is due. It reads issues, their timelines and their comments through the API, and writes that one comment and the
// label wallet on an issue whose form names AI Wallet.
// Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, DEFAULT_BRANCH.

import { gitHubClient, hasCommentWith, isMaintainer } from './gitHub.mjs';
import { ensureLabel } from './peerReviewGitHub.mjs';
import {
  INVITE_AFTER_MS, INVITE_MARKER, invitationText, invitable, inviteDue, isPullRequestReference, WALLET_LABEL,
  walletPart,
} from './issueInvite.mjs';

const WALLET = { name: WALLET_LABEL, color: '5319E7', description: 'About AI Wallet, whose code is not public' };

async function hasPullRequest(client, number) {
  const events = await client.all(`/issues/${number}/timeline`);
  return events.some(isPullRequestReference);
}

// Labels an issue whose form names AI Wallet as its part, so a maintainer sees it in the wallet's list.
async function labelWallet(client, issue) {
  const labels = issue.labels.map((label) => label.name);
  if (!walletPart(issue.body) || labels.includes(WALLET_LABEL)) {
    return;
  }
  await ensureLabel(client, WALLET);
  await client.call('POST', `/issues/${issue.number}/labels`, { labels: [WALLET_LABEL] });
  console.log(`#${issue.number}: labelled ${WALLET_LABEL}.`);
}

async function visit(client, { issue, now, text }) {
  await labelWallet(client, issue);
  if (!invitable({ labels: issue.labels.map((label) => label.name), body: issue.body })) {
    return;
  }
  const author = { login: issue.user.login, association: issue.author_association };
  const due = inviteDue({
    createdAt: issue.created_at,
    now,
    maintainer: await isMaintainer(client, author),
    hasPullRequest: await hasPullRequest(client, issue.number),
    invited: await hasCommentWith(client, issue.number, INVITE_MARKER),
  });
  if (due) {
    await client.call('POST', `/issues/${issue.number}/comments`, { body: text });
    console.log(`#${issue.number}: invitation posted.`);
  }
}

const env = process.env;
const client = gitHubClient({ token: env.GITHUB_TOKEN, repository: env.GITHUB_REPOSITORY });
const now = Date.now();
const contributing = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/blob/${env.DEFAULT_BRANCH}/CONTRIBUTING.md`;
const text = invitationText(contributing);
// The issues list also returns pull requests, which carry pull_request; an issue younger than the delay is skipped
// before any further call.
const issues = (await client.all('/issues?state=open'))
  .filter((issue) => !issue.pull_request && now - Date.parse(issue.created_at) >= INVITE_AFTER_MS);
for (const issue of issues) {
  await visit(client, { issue, now, text });
}
