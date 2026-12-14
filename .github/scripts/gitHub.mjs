// The GitHub REST calls the repository's workflow scripts share: the client, whether a person holds the repository,
// and whether an issue or a pull request already carries a comment with a marker. Every call goes through the token
// the workflow gives.

// GitHub's author_association values of the people who hold the repository: its owner, a member of the organization
// that owns it, and a collaborator invited to it.
const MAINTAINER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export function isMaintainerAssociation(association) {
  return MAINTAINER_ASSOCIATIONS.has(association);
}

const API = process.env.GITHUB_API_URL ?? 'https://api.github.com';
const PAGE_SIZE = 100;

export function gitHubClient({ token, repository }) {
  async function call(method, path, body) {
    const response = await fetch(`${API}/repos/${repository}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const error = new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  async function all(path) {
    const items = [];
    for (let page = 1; ; page += 1) {
      const separator = path.includes('?') ? '&' : '?';
      const batch = await call('GET', `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`);
      items.push(...batch);
      if (batch.length < PAGE_SIZE) {
        return items;
      }
    }
  }

  return { call, all };
}

// A maintainer by author_association, or by write, maintain or admin access read from the collaborator permission,
// since author_association says CONTRIBUTOR for an organization member whose membership is private.
export async function isMaintainer(client, { login, association }) {
  if (isMaintainerAssociation(association)) {
    return true;
  }
  const { permission } = await client.call('GET', `/collaborators/${encodeURIComponent(login)}/permission`);
  return ['admin', 'maintain', 'write'].includes(permission);
}

// The first comment of an issue or a pull request that holds the marker, or undefined.
export async function commentWith(client, number, marker) {
  const comments = await client.all(`/issues/${number}/comments`);
  return comments.find((comment) => (comment.body ?? '').includes(marker));
}

export async function hasCommentWith(client, number, marker) {
  return (await commentWith(client, number, marker)) !== undefined;
}
