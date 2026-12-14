// The GitHub REST calls of the peer review workflows that only they use: the open pull requests, their reviews and
// the label. The client and the maintainer check live in gitHub.mjs.

import { isMaintainer } from './gitHub.mjs';

// The numbers of every open pull request.
export async function openPullNumbers(client) {
  const pulls = await client.all('/pulls?state=open');
  return pulls.map((pull) => pull.number);
}

export async function openPullsAt(client, headSha) {
  const pulls = await client.all('/pulls?state=open');
  return pulls.filter((pull) => pull.head.sha === headSha).map((pull) => pull.number);
}

// The reviews in the shape peerApproval reads, each reviewer's maintainer status looked up once.
export async function reviewsOf(client, number) {
  const reviews = await client.all(`/pulls/${number}/reviews`);
  const maintainers = new Map();
  for (const review of reviews) {
    const login = review.user?.login;
    if (login && !maintainers.has(login)) {
      maintainers.set(login, await isMaintainer(client, { login, association: review.author_association }));
    }
  }
  return reviews
    .filter((review) => review.user?.login)
    .map((review) => ({
      login: review.user.login,
      maintainer: maintainers.get(review.user.login),
      state: review.state,
      commitId: review.commit_id,
      body: review.body ?? '',
    }));
}

export async function ensureLabel(client, { name, color, description }) {
  try {
    await client.call('GET', `/labels/${encodeURIComponent(name)}`);
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
    await client.call('POST', '/labels', { name, color, description });
  }
}

export async function setLabel(client, { number, labels, name, wanted }) {
  const present = labels.some((label) => label.name === name);
  if (wanted && !present) {
    await client.call('POST', `/issues/${number}/labels`, { labels: [name] });
  }
  if (!wanted && present) {
    await client.call('DELETE', `/issues/${number}/labels/${encodeURIComponent(name)}`);
  }
}

// The commit status of the rule on the pull request's head commit, under the name the checks show.
export async function setPeerReviewStatus(client, { sha, status, targetUrl }) {
  await client.call('POST', `/statuses/${sha}`, { ...status, context: 'Peer review', target_url: targetUrl });
}
