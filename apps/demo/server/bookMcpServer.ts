// The bookshop's catalog as an MCP server at /api/mcp, the way a real site serves its tools: the
// Web Components page reads them through its `mcp` attribute. Beside the search, it serves each book's cover as an
// image, which reaches a visitor's model that reads images. It answers statelessly over
// Streamable HTTP, one server and transport per request, and only to POST.
// The transport reads the body so malformed JSON gets a JSON-RPC parse error.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BOOK_TOOLS, SEARCH_BOOKS, searchBooks } from '../src/bookCatalog.ts';
import { BOOK_COVER, bookCover, COVER_TOOL } from './bookCover.ts';

function bookServer(): Server {
  const server = new Server({ name: 'bookshop', version: '0.1.0' }, { capabilities: { tools: {} } });
  // Each tool carries `readOnlyHint`, which tells an MCP client that it only reads the catalog, so the client may run
  // it without asking the visitor first.
  const tools = [...BOOK_TOOLS, COVER_TOOL];
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (params.name === BOOK_COVER) {
      return bookCover(params.arguments ?? {});
    }
    if (params.name !== SEARCH_BOOKS) {
      return { isError: true, content: [{ type: 'text', text: `Unknown tool ${params.name}` }] };
    }
    const found = searchBooks(params.arguments ?? {});
    if ('error' in found) {
      return { isError: true, content: [{ type: 'text', text: found.error }] };
    }
    return { content: [{ type: 'text', text: JSON.stringify(found.books) }] };
  });
  return server;
}

export async function handleMcp(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  const server = bookServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response);
}
