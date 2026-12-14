// The step both peer review workflows run. It posts the notice of the rule once on a pull request a contributor
// opens, then sets or removes the label peer-approved and sets the commit status Peer review on each pull request the
// event names. It reads the pull request and its reviews through the API and never reads the pull request's code.
// Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, DEFAULT_BRANCH, and one of: NUMBER with the
// pull_request_target ACTION; ALL_OPEN set to true with ACTION opened, which a maintainer's manual run uses to post
// the notice on every pull request opened before the rule; or HEAD_SHA, the head commit of the pull request whose
// review ended the run.

import { PEER_APPROVED_LABEL, peerApproval, peerReviewStatus } from './peerReview.mjs';
import { commentWith, gitHubClient, isMaintainer } from './gitHub.mjs';
import { NOTICE_MARKER, noticeText } from './peerReviewNotice.mjs';
import {
  ensureLabel, openPullNumbers, openPullsAt, reviewsOf, setLabel, setPeerReviewStatus,
} from './peerReviewGitHub.mjs';

const NOTICE_ACTIONS = new Set(['opened', 'reopened']);
const LABEL = {
  name: PEER_APPROVED_LABEL,
  color: '1D76DB',
  description: 'Two peers approved the latest commit: one technical review and one direction review',
};

function ruleUrl(env) {
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/blob/${env.DEFAULT_BRANCH}/CONTRIBUTING.md`
    + '#how-a-pull-request-gets-considered';
}

// The page where a reviewer clicks Review changes, which the Peer review check's Details link opens.
function filesUrl(env, number) {
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/pull/${number}/files`;
}

// Posts the notice once, and brings a notice posted by an earlier version of this script up to date in place.
async function postNotice(client, { pull, env }) {
  const body = noticeText({ ruleUrl: ruleUrl(env) });
  const existing = await commentWith(client, pull.number, NOTICE_MARKER);
  if (existing?.body === body) {
    console.log(`#${pull.number} already carries the notice.`);
    return;
  }
  if (existing) {
    await client.call('PATCH', `/issues/comments/${existing.id}`, { body });
    console.log(`#${pull.number}: notice updated.`);
    return;
  }
  await client.call('POST', `/issues/${pull.number}/comments`, { body });
  console.log(`#${pull.number}: notice posted.`);
}

// The label and the Peer review status of the head commit, from the reviews of that commit.
async function updateLabel(client, { pull, maintainerPull, env }) {
  const reviews = await reviewsOf(client, pull.number);
  const result = peerApproval({ author: pull.user.login, headSha: pull.head.sha, reviews });
  console.log(`#${pull.number} at ${pull.head.sha}: ${JSON.stringify(result)}`);
  const status = peerReviewStatus(result, { maintainerPull });
  await setPeerReviewStatus(client, { sha: pull.head.sha, status, targetUrl: filesUrl(env, pull.number) });
  if (result.approved) {
    await ensureLabel(client, LABEL);
  }
  await setLabel(client, { number: pull.number, labels: pull.labels, name: LABEL.name, wanted: result.approved });
}

async function handle(client, { number, env }) {
  const pull = await client.call('GET', `/pulls/${number}`);
  if (pull.state !== 'open') {
    return;
  }
  const author = { login: pull.user.login, association: pull.author_association };
  const maintainerPull = await isMaintainer(client, author);
  if (NOTICE_ACTIONS.has(env.ACTION) && !maintainerPull) {
    await postNotice(client, { pull, env });
  }
  await updateLabel(client, { pull, maintainerPull, env });
}

const env = process.env;
const client = gitHubClient({ token: env.GITHUB_TOKEN, repository: env.GITHUB_REPOSITORY });
async function pullsToHandle() {
  if (env.NUMBER) {
    return [Number(env.NUMBER)];
  }
  return env.ALL_OPEN === 'true' ? openPullNumbers(client) : openPullsAt(client, env.HEAD_SHA);
}

const numbers = await pullsToHandle();
for (const number of numbers) {
  await handle(client, { number, env });
}
