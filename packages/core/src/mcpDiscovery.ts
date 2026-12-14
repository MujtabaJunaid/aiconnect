// How a client finds the MCP server a site publishes, before it connects, as the TensorPass app does on a page
// its browser opens. A site says where its server is in one of two ways, read in this order:
//
// 1. A `<link rel="mcp" href="...">` in the page, whose address is the server's Server Card. The page already
//    holds it, so it costs no request until the card is read.
// 2. The AI Catalog at `/.well-known/ai-catalog.json` of the page's origin, the domain wide discovery of MCP
//    Server Cards (SEP-2127, Final, https://modelcontextprotocol.io/seps/2127-mcp-server-cards). Its entries of
//    type `application/mcp-server-card+json` link a card with `url` or hold it in `data`.
//
// A card (https://github.com/modelcontextprotocol/experimental-ext-server-card) names the server and lists its
// remote endpoints. The first endpoint of type `streamable-http` the client can open without asking anyone for
// anything is used: a full address with no `{variable}` to fill and no header the card requires without giving
// its value. A header the card does give is part of the endpoint and is returned with it, since the server may
// refuse a request without it. An endpoint on https serves every page, and one on http serves a page that is
// itself on http, as a site in development is. A card's fields are the site's own word, read only to offer the
// server and to reach it: the tools and what they do come from the server itself once connected.

import type { McpFetch } from './mcpToolSource.ts';

export const MCP_LINK_REL = 'mcp';
export const AI_CATALOG_PATH = '/.well-known/ai-catalog.json';
export const SERVER_CARD_TYPE = 'application/mcp-server-card+json';
export const AI_CATALOG_TYPE = 'application/ai-catalog+json';

// The most characters a card or a catalog may hold. A larger document is not read.
const MAX_DOCUMENT_CHARACTERS = 256_000;

// The most cards one catalog has read, so a catalog with many entries costs a bounded number of requests.
const MAX_CATALOG_CARDS = 8;

// An MCP server a site publishes, as its card describes it.
export interface DiscoveredMcpServer {
  // The address of its Streamable HTTP endpoint.
  endpoint: string;
  // The headers the card sets on that endpoint, by name, which each request to it carries.
  headers?: Record<string, string>;
  // The card's `name`, such as `example.com/bookings`.
  name: string;
  title?: string;
  description: string;
  // The address the card was read from, when it had one of its own.
  cardUrl?: string;
  // How the page named it: its `<link rel="mcp">`, or its origin's AI Catalog.
  found: 'link' | 'catalog';
}

export interface McpDiscoveryOptions {
  // The origin of the page, such as `https://example.com`.
  origin: string;
  // The addresses of the page's `<link rel="mcp">` elements, resolved against the page.
  links?: readonly string[];
  // The fetch the documents are read with. The page's own fetch when none is given.
  fetch?: McpFetch;
  signal?: AbortSignal;
}

// An entry of an AI Catalog that describes an MCP server: its card at an address, or the card itself.
export type CatalogCardEntry = { url: string } | { data: unknown };

type ServerOfCard = Omit<DiscoveredMcpServer, 'found' | 'cardUrl'>;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

// A header name as HTTP defines a token (RFC 9110, section 5.6.2).
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

// A header value fetch accepts: no NUL, CR or LF, and only Latin-1 characters.
const HEADER_VALUE = /^[^\0\r\n\u0100-\uffff]*$/;

// Headers a card may not set: the browser drops them from fetch, and elsewhere they would let a card from another
// origin speak for the transport or the user.
const FORBIDDEN_HEADERS = new Set([
  'accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method',
  'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin',
  'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via',
]);

const isForbiddenHeader = (name: string): boolean => {
  const lower = name.toLowerCase();
  return FORBIDDEN_HEADERS.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-');
};

// The name and value a card sets for a header, ready to send, or null when there is none: a value with a
// `{variable}` still needs someone to fill it, and a name or value fetch would refuse, or a forbidden name, is
// never sent.
function presetHeader(header: Record<string, unknown>): [string, string] | null {
  if (!isText(header.name) || !isText(header.value) || header.value.includes('{')) {
    return null;
  }
  const name = header.name.trim();
  const value = header.value.trim();
  if (!HEADER_NAME.test(name) || !HEADER_VALUE.test(value) || isForbiddenHeader(name)) {
    return null;
  }
  return [name, value];
}

// The headers a card sets on a remote, by name, or null when one it requires has no value the client can send.
// Names match without regard to case, as in HTTP, and the first a card gives for a name is kept.
function presetHeaders(remote: Record<string, unknown>): Record<string, string> | null {
  const headers: Record<string, string> = Object.create(null) as Record<string, string>;
  const seen = new Set<string>();
  for (const header of Array.isArray(remote.headers) ? remote.headers : []) {
    if (!isRecord(header)) {
      continue;
    }
    const preset = presetHeader(header);
    if (!preset) {
      if (header.isRequired === true) {
        return null;
      }
      continue;
    }
    const [name, value] = preset;
    if (!seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      headers[name] = value;
    }
  }
  return headers;
}

// A remote the client opens as it is: Streamable HTTP, a full address on a scheme the page may reach, with
// nothing to fill in, and the headers the card sets on it.
function usableEndpoint(remote: unknown, pageScheme: string): Pick<ServerOfCard, 'endpoint' | 'headers'> | null {
  if (!isRecord(remote) || remote.type !== 'streamable-http' || !isText(remote.url) || remote.url.includes('{')) {
    return null;
  }
  const headers = presetHeaders(remote);
  const url = URL.parse(remote.url);
  const schemes = pageScheme === 'http:' ? ['https:', 'http:'] : ['https:'];
  if (!headers || !url || !schemes.includes(url.protocol)) {
    return null;
  }
  return Object.keys(headers).length > 0 ? { endpoint: url.href, headers: { ...headers } } : { endpoint: url.href };
}

/**
 * The server a Server Card describes, with the first endpoint a page on `pageOrigin` can open, or null when the
 * document is no card or names no such endpoint.
 */
export function serverOfCard(card: unknown, pageOrigin: string): ServerOfCard | null {
  if (!isRecord(card) || !isText(card.name) || !isText(card.description) || !Array.isArray(card.remotes)) {
    return null;
  }
  const pageScheme = URL.parse(pageOrigin)?.protocol ?? 'https:';
  const remote = card.remotes.map((each) => usableEndpoint(each, pageScheme)).find(Boolean);
  if (!remote) {
    return null;
  }
  const title = isText(card.title) ? card.title.trim() : undefined;
  return { ...remote, name: card.name.trim(), description: card.description.trim(), ...(title ? { title } : {}) };
}

/** The entries of an AI Catalog that describe an MCP server, in the catalog's order. */
export function cardEntriesOf(catalog: unknown): CatalogCardEntry[] {
  if (!isRecord(catalog) || !Array.isArray(catalog.entries)) {
    return [];
  }
  return catalog.entries.flatMap((entry): CatalogCardEntry[] => {
    if (!isRecord(entry) || entry.type !== SERVER_CARD_TYPE) {
      return [];
    }
    if (isText(entry.url)) {
      return [{ url: entry.url }];
    }
    return 'data' in entry ? [{ data: entry.data }] : [];
  });
}

// The JSON document at `url`, or null when it cannot be read: a failed request, a status other than 200, a
// document too large or not JSON. A stopped discovery rejects.
async function readDocument(url: string, accept: string, { fetch, signal }: McpDiscoveryOptions): Promise<unknown> {
  const send = fetch ?? globalThis.fetch.bind(globalThis);
  let text: string;
  try {
    const response = await send(url, { headers: { Accept: accept }, signal, credentials: 'omit' });
    if (response.status !== 200) {
      return null;
    }
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return null;
  }
  if (text.length > MAX_DOCUMENT_CHARACTERS) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

// The server of the card at `url`, an address the page or its catalog gave, resolved against `base`.
async function serverAt(
  url: string, base: string, found: DiscoveredMcpServer['found'], options: McpDiscoveryOptions,
): Promise<DiscoveredMcpServer | null> {
  const address = URL.parse(url, base);
  if (!address || !['https:', 'http:'].includes(address.protocol)) {
    return null;
  }
  const server = serverOfCard(await readDocument(address.href, SERVER_CARD_TYPE, options), options.origin);
  return server ? { ...server, cardUrl: address.href, found } : null;
}

async function fromCatalog(options: McpDiscoveryOptions): Promise<DiscoveredMcpServer | null> {
  const catalogUrl = new URL(AI_CATALOG_PATH, options.origin).href;
  const catalog = await readDocument(catalogUrl, `${AI_CATALOG_TYPE}, application/json`, options);
  for (const entry of cardEntriesOf(catalog).slice(0, MAX_CATALOG_CARDS)) {
    const server = 'url' in entry
      ? await serverAt(entry.url, catalogUrl, 'catalog', options)
      : serverOfCard(entry.data, options.origin);
    if (server) {
      return { found: 'catalog', ...server };
    }
  }
  return null;
}

/**
 * The MCP server the page at `origin` publishes: the first usable card its `<link rel="mcp">` elements name,
 * else the first one its origin's AI Catalog lists. Null when the page publishes none.
 */
export async function discoverMcpServer(options: McpDiscoveryOptions): Promise<DiscoveredMcpServer | null> {
  for (const link of options.links ?? []) {
    const server = await serverAt(link, options.origin, 'link', options);
    if (server) {
      return server;
    }
  }
  return fromCatalog(options);
}
