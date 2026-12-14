// A site's tool that runs for minutes (mcpToolSource.ts): a server that sends progress keeps its call open past the
// client's 60 seconds, with no total limit, and a call that hears nothing for 60 seconds is cancelled on the server
// and reads to the model as interrupted with an unknown outcome. The client's clock is Node's mocked setTimeout, so
// minutes pass at once while the requests travel over real HTTP to servers of both revisions, and to the stateless
// server the aiconnect-mcp-tools skill describes.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mock, test } from 'node:test';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { McpServer as ModernMcpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { McpToolSource } from './mcpToolSource.ts';
import { runConversation } from './toolLoop.ts';
import type { ChatRequest, ChatResponse, ProviderSession } from './types.ts';

const SECOND = 1_000;

// The words of #508 for a call whose answer never came.
const INTERRUPTED = 'Tool error: This action was interrupted. Its outcome is unknown; check before doing it again.';

type ProgressToken = string | number;

// What a running call of the tool `report` offers the test: the progress token the client sent, a way to send
// progress with that token, the signal the server aborts when the client cancels, and the call's end.
interface RunningReport {
  token: ProgressToken;
  progress: (step: number) => Promise<void>;
  signal: AbortSignal;
  finish: (text: string) => void;
}

// The tool `report` that runs until the test finishes it, counting its runs.
interface ReportServer {
  http: Server;
  running: Promise<RunningReport>;
  runs: () => number;
}

interface ReportContext {
  token: ProgressToken | undefined;
  notify: (token: ProgressToken, step: number) => Promise<void>;
  signal: AbortSignal;
}

// The tool fails a call that asked for no progress, so a test sees a missing token.
function reportTool() {
  const running = Promise.withResolvers<RunningReport>();
  let runs = 0;
  const run = async ({ token, notify, signal }: ReportContext) => {
    runs += 1;
    if (token === undefined) {
      throw new Error('The call asked for no progress');
    }
    const finished = Promise.withResolvers<string>();
    running.resolve({ token, progress: (step) => notify(token, step), signal, finish: finished.resolve });
    return { content: [{ type: 'text' as const, text: await finished.promise }] };
  };
  return { run, running: running.promise, runs: () => runs };
}

function progressParams(token: ProgressToken, step: number) {
  return { progressToken: token, progress: step, total: 9, message: `Step ${step} of 9` };
}

// A server of the 2026-07-28 revision, as Mastra's `MCPServer` serves its tools.
function modernReportServer(): ReportServer {
  const tool = reportTool();
  const handler = createMcpHandler(() => {
    const server = new ModernMcpServer({ name: 'reports', version: '1.0.0' });
    server.registerTool('report', { description: 'Build the yearly report' }, (ctx) => {
      const token = ctx.mcpReq._meta?.progressToken;
      const notify = (sent: ProgressToken, step: number) => ctx.mcpReq.notify({
        method: 'notifications/progress', params: progressParams(sent, step),
      });
      return tool.run({ token, notify, signal: ctx.mcpReq.signal });
    });
    return server;
  });
  return { http: createServer(toNodeHandler(handler)), running: tool.running, runs: tool.runs };
}

// A server of the 2025 revisions with a session per client, so the client's cancel reaches the running call. It runs
// on the SDK's web standard transport, whose stream waits on no timer, and offers no event stream of its own: its GET
// answers 405, as the transport lets a server do.
function legacyReportServer(): ReportServer {
  const tool = reportTool();
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const answer = async (request: Request): Promise<Response> => {
    if (request.method === 'GET') {
      return new Response(null, { status: 405 });
    }
    const known = sessions.get(request.headers.get('mcp-session-id') ?? '');
    if (known) {
      return known.handleRequest(request);
    }
    const server = new McpServer({ name: 'reports', version: '1.0.0' });
    server.registerTool('report', { description: 'Build the yearly report' }, (extra) => {
      const notify = (sent: ProgressToken, step: number) => extra.sendNotification({
        method: 'notifications/progress', params: progressParams(sent, step),
      });
      return tool.run({ token: extra._meta?.progressToken, notify, signal: extra.signal });
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (sessionId) => {
        sessions.set(sessionId, transport);
      },
    });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
  return { http: createServer(toNodeHandler({ fetch: answer })), running: tool.running, runs: tool.runs };
}

// A stateless server as the aiconnect-mcp-tools skill builds one: a new server and transport for each POST, no
// session, GET answered with 405. Left to its default, the transport answers each POST with an event stream that
// carries the call's progress before its result. With `enableJsonResponse` it answers in JSON once the result is
// ready and drops every notification of the call on the way.
function statelessReportServer({ json }: { json: boolean }): ReportServer {
  const tool = reportTool();
  const answer = async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    }
    const server = new McpServer({ name: 'reports', version: '1.0.0' });
    server.registerTool('report', { description: 'Build the yearly report' }, (extra) => {
      const notify = (sent: ProgressToken, step: number) => extra.sendNotification({
        method: 'notifications/progress', params: progressParams(sent, step),
      });
      return tool.run({ token: extra._meta?.progressToken, notify, signal: extra.signal });
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      ...(json && { enableJsonResponse: true }),
    });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
  return { http: createServer(toNodeHandler({ fetch: answer })), running: tool.running, runs: tool.runs };
}

async function listening(http: Server, context: { after: (fn: () => void) => void }): Promise<string> {
  http.listen(0, '127.0.0.1');
  context.after(() => {
    http.closeAllConnections();
    http.close();
  });
  await once(http, 'listening');
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
}

// The source, connected before the clock is mocked, so only the call's own limit runs on the mocked clock.
async function connectedSource(server: ReportServer, context: { after: (fn: () => void) => void }) {
  const source = new McpToolSource(await listening(server.http, context));
  await source.listTools();
  mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => mock.timers.reset());
  return source;
}

// Lets the requests and notifications in flight on real HTTP arrive.
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// Whether the call has settled, read without waiting for it.
function watched<T>(call: Promise<T>): { settled: () => boolean } {
  let settled = false;
  call.then(() => { settled = true; }, () => { settled = true; });
  return { settled: () => settled };
}

// The report runs for 3 minutes and sends its progress every 20 seconds, 9 times in all.
async function reportForThreeMinutes(running: RunningReport): Promise<void> {
  for (let step = 1; step <= 9; step += 1) {
    mock.timers.tick(20 * SECOND);
    await running.progress(step);
    await settle();
  }
}

const SERVERS = [['2026-07-28', modernReportServer], ['2025-11-25', legacyReportServer]] as const;

for (const [revision, reportServer] of SERVERS) {
  test(`a tool of a ${revision} server that sends progress every 20 seconds runs for 3 minutes`, async (context) => {
    const server = reportServer();
    const source = await connectedSource(server, context);
    const call = source.callTool('report', {});
    const running = await server.running;
    await reportForThreeMinutes(running);
    running.finish('The yearly report is ready.');
    assert.equal(await call, 'The yearly report is ready.');
    assert.equal(server.runs(), 1);
  });

  test(`a tool of a ${revision} server silent for 60 seconds reads as interrupted, is cancelled and runs once`,
    async (context) => {
      const server = reportServer();
      const source = await connectedSource(server, context);
      const call = source.callTool('report', {});
      const running = await server.running;
      const cancelled = once(running.signal, 'abort');
      mock.timers.tick(60 * SECOND);
      assert.equal(await call, INTERRUPTED);
      await cancelled;
      assert.equal(server.runs(), 1, 'the call is not sent again');
    });
}

test('a stateless server built as the skill says streams its progress, so its tool runs for 3 minutes',
  async (context) => {
    const server = statelessReportServer({ json: false });
    const source = await connectedSource(server, context);
    const call = source.callTool('report', {});
    const running = await server.running;
    await reportForThreeMinutes(running);
    running.finish('The yearly report is ready.');
    assert.equal(await call, 'The yearly report is ready.');
    assert.equal(server.runs(), 1);
  });

test('a stateless server that answers in JSON drops its progress, so its tool reads as interrupted at 60 seconds',
  async (context) => {
    const server = statelessReportServer({ json: true });
    const source = await connectedSource(server, context);
    const call = source.callTool('report', {});
    const running = await server.running;
    mock.timers.tick(20 * SECOND);
    await running.progress(1);
    await settle();
    mock.timers.tick(40 * SECOND);
    assert.equal(await call, INTERRUPTED, 'the progress at 20 seconds never restarted the 60 seconds');
    running.finish('The yearly report is ready.');
  });

test('the 60 seconds start again at each progress, so a tool that goes silent after it ends 60 seconds later',
  async (context) => {
    const server = modernReportServer();
    const source = await connectedSource(server, context);
    const call = source.callTool('report', {});
    const progress = watched(call);
    const running = await server.running;
    mock.timers.tick(50 * SECOND);
    await running.progress(1);
    await settle();
    mock.timers.tick(59 * SECOND);
    await settle();
    assert.equal(progress.settled(), false, 'the call is still open 109 seconds in');
    mock.timers.tick(SECOND);
    assert.equal(await call, INTERRUPTED);
  });

// A session that asks for the report, then answers with the text the tool returned, keeping each request it got.
function reportingSession(): ProviderSession & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    providerId: 'test',
    model: 'test',
    requests,
    chat: async (request: ChatRequest): Promise<ChatResponse> => {
      requests.push(request);
      if (requests.length === 1) {
        const toolCalls = [{ id: 'r1', name: 'report', arguments: {} }];
        return { message: { role: 'assistant', content: '', toolCalls }, finishReason: 'tool_calls', model: 'test' };
      }
      return { message: { role: 'assistant', content: 'Your report is ready.' }, finishReason: 'stop', model: 'test' };
    },
  };
}

test('the progress token and the progress messages never reach the model', async (context) => {
  const server = modernReportServer();
  const source = new McpToolSource(await listening(server.http, context));
  const session = reportingSession();
  const messages = [{ role: 'user' as const, content: 'Build my yearly report' }];
  const answer = runConversation({ session, tools: source, messages });
  const running = await server.running;
  await running.progress(1);
  await running.progress(2);
  running.finish('The yearly report is ready.');
  await answer;
  const sent = JSON.stringify(session.requests.at(-1)?.messages);
  assert.match(sent, /The yearly report is ready\./);
  assert.doesNotMatch(sent, /Step \d of 9/);
  assert.doesNotMatch(sent, /progressToken/);
});

// A server of the 2025 revisions with sessions that, once restarted, answers 404 to the session the client holds and
// never answers the new handshake, as a server still starting does. It offers no event stream: its GET answers 405.
function restartedServerWithSlowHandshake() {
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  let restarted = false;
  let runs = 0;
  const handshake = Promise.withResolvers<void>();
  const http = createServer(async (request, response) => {
    const id = request.headers['mcp-session-id'];
    const known = typeof id === 'string' ? sessions.get(id) : undefined;
    if (request.method === 'GET') {
      response.writeHead(405).end();
    } else if (known) {
      await known.handleRequest(request, response);
    } else if (id !== undefined) {
      response.writeHead(404).end();
    } else if (restarted) {
      handshake.resolve();
    } else {
      const server = new McpServer({ name: 'shop', version: '1.0.0' });
      server.registerTool('place_order', { description: 'Place the order' }, async () => {
        runs += 1;
        return { content: [{ type: 'text', text: 'Ordered' }] };
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        enableJsonResponse: true,
        onsessioninitialized: (sessionId) => {
          sessions.set(sessionId, transport);
        },
      });
      await server.connect(transport);
      await transport.handleRequest(request, response);
    }
  });
  const restart = () => {
    restarted = true;
    sessions.clear();
  };
  return { http, restart, handshake: handshake.promise, runs: () => runs };
}

test('a new handshake that times out after the session ended stays an error, since the tool never ran',
  async (context) => {
    const server = restartedServerWithSlowHandshake();
    const source = new McpToolSource(await listening(server.http, context));
    await source.listTools();
    server.restart();
    mock.timers.enable({ apis: ['setTimeout'] });
    context.after(() => mock.timers.reset());
    const call = source.callTool('place_order', {});
    await server.handshake;
    await settle();
    mock.timers.tick(60 * SECOND);
    await assert.rejects(call, (error: Error) => !error.message.includes('interrupted'));
    assert.equal(server.runs(), 0, 'the order never reached the tool');
  });
