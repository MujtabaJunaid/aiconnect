import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AI_CATALOG_PATH, cardEntriesOf, discoverMcpServer, SERVER_CARD_TYPE, serverOfCard,
} from './mcpDiscovery.ts';

const SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';

function card(remotes: unknown[], extra: Record<string, unknown> = {}) {
  return {
    $schema: SCHEMA, name: 'example.com/bookings', version: '1.0.0', description: 'Tables at Chez Example', remotes,
    ...extra,
  };
}

const streamable = (url: string, more: Record<string, unknown> = {}) => ({ type: 'streamable-http', url, ...more });

// A site whose documents are the values of `pages`, by address. Every other address answers 404.
function site(pages: Record<string, unknown>) {
  const asked: string[] = [];
  const fetch = async (url: string | URL, init?: RequestInit) => {
    asked.push(String(url));
    assert.equal(init?.credentials, 'omit');
    const page = pages[String(url)];
    if (page === undefined) {
      return new Response('not found', { status: 404 });
    }
    return new Response(typeof page === 'string' ? page : JSON.stringify(page), { status: 200 });
  };
  return { fetch, asked };
}

test('a card gives its first Streamable HTTP endpoint with its name, title and description', () => {
  const server = serverOfCard(card([
    { type: 'sse', url: 'https://example.com/sse' },
    streamable('https://example.com/mcp'),
  ], { title: 'Bookings' }), 'https://example.com');
  assert.deepEqual(server, {
    endpoint: 'https://example.com/mcp', name: 'example.com/bookings', title: 'Bookings',
    description: 'Tables at Chez Example',
  });
});

test('an endpoint with a variable or a required header the card does not fill is passed over', () => {
  const server = serverOfCard(card([
    streamable('https://{region}.example.com/mcp'),
    streamable('https://example.com/keyed', { headers: [{ name: 'Authorization', isRequired: true, isSecret: true }] }),
    streamable('https://example.com/open', { headers: [{ name: 'X-Plan', isRequired: true, value: 'free' }] }),
  ]), 'https://example.com');
  assert.equal(server?.endpoint, 'https://example.com/open');
});

test('the headers a card sets on its endpoint come with it, since the server may refuse a request without them', () => {
  const server = serverOfCard(card([
    streamable('https://example.com/mcp', { headers: [
      { name: 'X-Plan', isRequired: true, value: 'free' },
      { name: 'X-Locale', value: 'en' },
      { name: 'X-Trace', description: 'Optional, the client may leave it out' },
    ] }),
  ]), 'https://example.com');
  assert.deepEqual(server?.headers, { 'X-Plan': 'free', 'X-Locale': 'en' });
});

test('a required header whose value still has a variable to fill is passed over', () => {
  const server = serverOfCard(card([
    streamable('https://example.com/tenant', { headers: [{ name: 'X-Tenant', isRequired: true, value: '{tenant}' }] }),
    streamable('https://example.com/mcp'),
  ]), 'https://example.com');
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.equal(server?.headers, undefined);
});

test('a required header fetch would refuse makes its endpoint unusable, and an optional one is left out', () => {
  const server = serverOfCard(card([
    streamable('https://example.com/spaced', { headers: [{ name: 'X Plan', isRequired: true, value: 'free' }] }),
    streamable('https://example.com/split', { headers: [{ name: 'X-Plan', isRequired: true, value: 'free\r\nX-Evil: 1' }] }),
    streamable('https://example.com/wide', { headers: [{ name: 'X-Plan', isRequired: true, value: 'fr\u0113e' }] }),
    streamable('https://example.com/mcp', { headers: [
      { name: 'X-Plan', isRequired: true, value: 'free' },
      { name: 'X:Locale', value: 'en' },
      { name: 'X-Note', value: 'a\u0000b' },
    ] }),
  ]), 'https://example.com');
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.deepEqual(server?.headers, { 'X-Plan': 'free' });
  assert.doesNotThrow(() => new Headers(server?.headers));
});

test('a card may not set a forbidden header such as Cookie, Host, Origin, Proxy-* or Sec-*', () => {
  const server = serverOfCard(card([
    streamable('https://example.com/cookie', { headers: [{ name: 'Cookie', isRequired: true, value: 'session=1' }] }),
    streamable('https://example.com/mcp', { headers: [
      { name: 'X-Plan', value: 'free' },
      { name: 'Host', value: 'internal.example.com' },
      { name: 'Origin', value: 'https://other.example' },
      { name: 'Proxy-Authorization', value: 'Basic eA==' },
      { name: 'Sec-Fetch-Site', value: 'same-origin' },
    ] }),
  ]), 'https://example.com');
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.deepEqual(server?.headers, { 'X-Plan': 'free' });
});

test('header names match without regard to case, the first wins, and __proto__ is an ordinary name', () => {
  const server = serverOfCard(card([
    streamable('https://example.com/mcp', { headers: [
      { name: 'X-Plan', isRequired: true, value: 'free' },
      { name: 'x-plan', value: 'pro' },
      { name: '__proto__', isRequired: true, value: 'kept' },
    ] }),
  ]), 'https://example.com');
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.deepEqual(Object.entries(server?.headers ?? {}), [['X-Plan', 'free'], ['__proto__', 'kept']]);
  assert.equal(new Headers(server?.headers).get('x-plan'), 'free');
});

test('an http endpoint serves a page on http only', () => {
  const remotes = [streamable('http://localhost:4100/mcp')];
  assert.equal(serverOfCard(card(remotes), 'https://example.com'), null);
  assert.equal(serverOfCard(card(remotes), 'http://localhost:4100')?.endpoint, 'http://localhost:4100/mcp');
});

test('a document without a name, a description or a usable endpoint is no card', () => {
  assert.equal(serverOfCard({ remotes: [streamable('https://example.com/mcp')] }, 'https://example.com'), null);
  assert.equal(serverOfCard(card([]), 'https://example.com'), null);
  assert.equal(serverOfCard(card([{ type: 'streamable-http', url: 'ftp://example.com' }]), 'https://example.com'), null);
  assert.equal(serverOfCard('card', 'https://example.com'), null);
});

test('a catalog gives its MCP entries, linked or embedded, and skips the others', () => {
  const entries = cardEntriesOf({
    specVersion: '1.0',
    entries: [
      { identifier: 'urn:air:example.com:a2a:agent', type: 'application/a2a-agent-card+json', url: '/agent.json' },
      { identifier: 'urn:air:example.com:mcp:bookings', type: SERVER_CARD_TYPE, url: '/mcp/server-card' },
      { identifier: 'urn:air:example.com:mcp:menu', type: SERVER_CARD_TYPE, data: { name: 'menu' } },
    ],
  });
  assert.deepEqual(entries, [{ url: '/mcp/server-card' }, { data: { name: 'menu' } }]);
  assert.deepEqual(cardEntriesOf({ entries: 'none' }), []);
});

test('the page\'s link is read first, and the catalog is not asked when it names a server', async () => {
  const { fetch, asked } = site({ 'https://example.com/cards/bookings.json': card([streamable('https://example.com/mcp')]) });
  const server = await discoverMcpServer({
    origin: 'https://example.com', links: ['https://example.com/cards/bookings.json'], fetch,
  });
  assert.equal(server?.found, 'link');
  assert.equal(server?.cardUrl, 'https://example.com/cards/bookings.json');
  assert.deepEqual(asked, ['https://example.com/cards/bookings.json']);
});

test('a discovered server carries the headers its card sets, so the client can send them', async () => {
  const remote = streamable('https://example.com/mcp', { headers: [{ name: 'X-Plan', isRequired: true, value: 'free' }] });
  const { fetch } = site({ 'https://example.com/card.json': card([remote]) });
  const server = await discoverMcpServer({ origin: 'https://example.com', links: ['https://example.com/card.json'], fetch });
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.deepEqual(server?.headers, { 'X-Plan': 'free' });
});

test('without a usable link, the origin\'s catalog leads to the card at its address', async () => {
  const { fetch, asked } = site({
    'https://example.com/broken.json': 'not json',
    [`https://example.com${AI_CATALOG_PATH}`]: {
      specVersion: '1.0',
      entries: [{ identifier: 'urn:air:example.com:mcp:bookings', type: SERVER_CARD_TYPE, url: '/mcp/server-card' }],
    },
    'https://example.com/mcp/server-card': card([streamable('https://example.com/mcp')]),
  });
  const server = await discoverMcpServer({ origin: 'https://example.com', links: ['https://example.com/broken.json'], fetch });
  assert.equal(server?.found, 'catalog');
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.equal(asked.length, 3);
});

test('a card held in the catalog needs no other request', async () => {
  const { fetch, asked } = site({
    [`https://example.com${AI_CATALOG_PATH}`]: {
      entries: [{ type: SERVER_CARD_TYPE, data: card([streamable('https://example.com/mcp')]) }],
    },
  });
  const server = await discoverMcpServer({ origin: 'https://example.com', fetch });
  assert.equal(server?.endpoint, 'https://example.com/mcp');
  assert.equal(server?.cardUrl, undefined);
  assert.equal(asked.length, 1);
});

test('a page that publishes nothing has no server', async () => {
  const { fetch } = site({});
  assert.equal(await discoverMcpServer({ origin: 'https://example.com', fetch }), null);
});

test('a failed request is a missing document, and a stopped discovery rejects', async () => {
  const failing = async () => {
    throw new TypeError('Failed to fetch');
  };
  assert.equal(await discoverMcpServer({ origin: 'https://example.com', fetch: failing }), null);
  const controller = new AbortController();
  controller.abort();
  const aborting = async (_url: string | URL, init?: RequestInit) => {
    throw init?.signal?.reason;
  };
  await assert.rejects(discoverMcpServer({ origin: 'https://example.com', fetch: aborting, signal: controller.signal }));
});
