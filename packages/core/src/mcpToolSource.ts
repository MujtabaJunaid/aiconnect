// The site's tools, read from its own MCP server. The same server is the connector users add in
// Claude or ChatGPT, so one tool catalog serves the in page AI mode and the provider apps. The client
// asks the server which protocol revision it serves: a server of the 2026-07-28 revision, such as a
// Mastra `MCPServer`, answers in it, and a server of the 2025 revisions gets the 2025 handshake.
// A request from the page carries the site's cookies, and a site whose login is a token the page sends
// itself, such as `Authorization: Bearer`, passes `fetch`, which adds it to each request. A site whose
// visitor signs in or out without a new page calls `authorizationChanged`, so a tool list the server
// let the client keep is read again for the new login. A server that ended the session the client holds, as a
// restarted server does, gets a new one: the request it refused is sent once more in that session, and
// the old connection is closed once its requests settle, so its event stream does not stay open.

import { Client, SdkHttpError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { toolResultContent, toolResultText } from './mcpToolResult.ts';
import { toolError } from './toolError.ts';
import type {
  ToolAnnotations, ToolCallOptions, ToolDefinition, ToolListOptions, ToolResultPart, ToolSource,
} from './types.ts';

// The fetch the client sends its requests with, called with the server's address and the request.
export type McpFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export interface McpToolSourceOptions {
  fetch?: McpFetch;
}

// The status a server of the Streamable HTTP transport answers a request with when it no longer holds its session.
const SESSION_NOT_FOUND = 404;

// A connection to the server, with whether the server gave it a session and the count of its requests
// still running. Once the server ended its session, the connection is closed when that count reaches zero.
interface Connection {
  client: Client;
  hasSession: boolean;
  running: number;
  ended: boolean;
}

// Whether the server refused the request for its session: the connection held one, and the answer was 404.
// The session is read from the connection, since a client already closed by a request made at the same
// time no longer holds its transport.
function sessionEnded(connection: Connection, error: unknown): boolean {
  return error instanceof SdkHttpError && error.status === SESSION_NOT_FOUND && connection.hasSession;
}

// Closing ends the connection's event stream, which a browser on HTTP/1.1 counts among its 6 connections
// to one site. A failure to close a connection the server already forgot leaves nothing for the page to do.
function closeIfDone(connection: Connection): void {
  if (connection.ended && connection.running === 0) {
    connection.client.close().catch(() => {});
  }
}

// Marks the connection whose session the server ended. Requests made at once each see the 404, and the
// first one marks it, so the connection is closed once.
function endConnection(connection: Connection): void {
  if (connection.ended) {
    return;
  }
  connection.ended = true;
  closeIfDone(connection);
}

// The hints the server gave the tool, or nothing when it gave none.
function hintsOf(given: ToolAnnotations = {}): ToolAnnotations | undefined {
  const validKeys = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;
  const keys = validKeys.filter((key) => given[key] !== undefined);
  return keys.length > 0 ? Object.fromEntries(keys.map((key) => [key, given[key]])) : undefined;
}

export class McpToolSource implements ToolSource {
  private readonly url: URL | string;
  private readonly clientName: string;
  private readonly fetch: McpFetch | undefined;
  private connection: Promise<Connection> | null = null;
  // The count of the visitor's sign ins and sign outs the site reported, and the one the last list was read in.
  private authorization = 0;
  private listedFor = 0;

  constructor(url: string | URL, clientName = 'aiconnect', options: McpToolSourceOptions = {}) {
    // A server render has no page address. A relative `url` is kept as given there and fails at the first request,
    // so a component that makes its source as it renders does not fail the render.
    const page = globalThis.location?.href;
    this.url = page || URL.canParse(url) ? new URL(url, page) : url;
    this.clientName = clientName;
    this.fetch = options.fetch;
  }

  // The connection is kept once made. A failed attempt is forgotten, so the next call asks the server again.
  private connected(): Promise<Connection> {
    this.connection ??= this.connect().catch((error: unknown) => {
      this.connection = null;
      throw error;
    });
    return this.connection;
  }

  private async connect(): Promise<Connection> {
    const client = new Client({ name: this.clientName, version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(new StreamableHTTPClientTransport(new URL(this.url), { fetch: this.fetch }));
    return { client, hasSession: Boolean(client.transport?.sessionId), running: 0, ended: false };
  }

  // Runs a request on the connection. A request the server refused for its session drops that connection, as the
  // transport asks a client to start a new session then, and runs once more on a new one. Requests made at once
  // that get the same 404 share that new connection. A request whose answer a restart cut gets no 404: it fails
  // at the client's timeout of 60 seconds, and the dropped connection is closed once it has.
  private async request<T>(send: (client: Client) => Promise<T>): Promise<T> {
    const current = this.connected();
    const connection = await current;
    try {
      return await this.runOn(connection, send);
    } catch (error) {
      if (!sessionEnded(connection, error)) {
        throw error;
      }
      if (this.connection === current) {
        this.connection = null;
      }
      endConnection(connection);
      return this.runOn(await this.connected(), send);
    }
  }

  private async runOn<T>(connection: Connection, send: (client: Client) => Promise<T>): Promise<T> {
    connection.running += 1;
    try {
      return await send(connection.client);
    } finally {
      connection.running -= 1;
      closeIfDone(connection);
    }
  }

  // Says the visitor signed in or out on the site, so the next reading of the catalog asks the server again. A
  // server of the 2026-07-28 revision may give its list a cache lifetime, and the client then answers from its cache
  // without a request. The site's cookie, or the token its own `fetch` adds, is out of the client's sight, so the
  // client would keep the list of the previous login until that lifetime ends. The MCP specification forbids a
  // private entry to serve another authorization, and only the site knows when its login changed.
  authorizationChanged(): void {
    this.authorization += 1;
  }

  // The catalog is read at each question, on the kept connection. The server lists the tools of the caller's level.
  // A server that sets no cache lifetime is asked each time. One that sets a lifetime is answered from the client's
  // cache while it lasts and the login stays the same; the first reading after `authorizationChanged` asks it again
  // and stores the new list. A reading that fails leaves that refresh to the next one. A stopped answer aborts the
  // request for the list. The connection is shared by every call, so its handshake runs on.
  async listTools({ signal }: ToolListOptions = {}): Promise<ToolDefinition[]> {
    const authorization = this.authorization;
    const cacheMode = authorization === this.listedFor ? 'use' : 'refresh';
    const { tools } = await this.request((client) => client.listTools(undefined, { signal, cacheMode }));
    this.listedFor = authorization;
    return tools.map((tool) => {
      // MCP 2025-06-18 gave tools a title of their own. Servers of earlier revisions have it among the annotations,
      // so that revision has a client read `annotations.title` before it falls back to the name.
      const title = tool.title ?? tool.annotations?.title;
      const annotations = hintsOf(tool.annotations);
      return {
        name: tool.name,
        description: tool.description ?? '',
        inputSchema: tool.inputSchema,
        ...(title !== undefined && { title }),
        ...(annotations && { annotations }),
      };
    });
  }

  // A stopped answer aborts the call's request, which rejects at once in place of the client's timeout. Every block
  // of the result reaches the model (see mcpToolResult.ts): its images as images when `images` says the model reads
  // them, and as text otherwise. A result marked as an error stays a tool error, in text.
  async callTool(
    name: string, args: Record<string, unknown>, { signal, images = false }: ToolCallOptions = {},
  ): Promise<string | ToolResultPart[]> {
    const result = await this.request((client) => client.callTool({ name, arguments: args }, { signal }));
    return result.isError ? toolError(toolResultText(result)) : toolResultContent(result, images);
  }
}
