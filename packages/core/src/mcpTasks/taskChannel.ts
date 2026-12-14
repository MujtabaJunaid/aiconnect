// The requests of the tasks extension (taskShapes.ts) to a server of the 2026-07-28 revision, sent on a Streamable
// HTTP transport of their own. The MCP client reads a `tools/call` answered with `resultType: "task"` as a result it
// cannot consume, and it gives the notifications of a subscription only to handlers of methods it knows, so the tool
// calls that may become tasks and the subscriptions that follow them go through this channel, and `tasks/get` and
// `tasks/cancel` go with them in the same framing. Each request is one POST in
// the revision's stateless framing: the `_meta` envelope names the protocol version, the client and its capabilities,
// the tasks extension among them, and the transport derives the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`
// headers from it. The answer comes as JSON or on the request's event stream, whose notifications, a call's progress
// or a subscription's task states, reach the request that opened that stream.

import {
  CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, isJSONRPCErrorResponse, isJSONRPCNotification,
  isJSONRPCResultResponse, PROTOCOL_VERSION_META_KEY, StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { JSONRPCMessage, JSONRPCNotification } from '@modelcontextprotocol/client';
import type { McpFetch } from '../mcpToolSource.ts';
import { TASKS_EXTENSION } from './taskShapes.ts';

// What one request hears: the notifications on its event stream, and the stream's end before its answer, as when the
// server closes a subscription or the network drops it.
export interface ChannelRequestOptions {
  // The request's id, from `newId`, for a request whose notifications name it, as a subscription's do.
  id?: string;
  signal?: AbortSignal;
  onNotification?: (notification: JSONRPCNotification) => void;
  onStreamEnd?: () => void;
}

// Who the client is, as the envelope of each request says.
export interface ChannelIdentity {
  url: URL;
  fetch: McpFetch | undefined;
  protocolVersion: string;
  clientInfo: { name: string; version: string };
}

interface Pending {
  settle: (outcome: { result: Record<string, unknown> } | { error: Error }) => void;
  onNotification?: (notification: JSONRPCNotification) => void;
}

export class TaskChannel {
  private readonly transport: StreamableHTTPClientTransport;
  private readonly identity: ChannelIdentity;
  private readonly pending = new Map<string, Pending>();
  private started: Promise<void> | null = null;
  private count = 0;

  constructor(identity: ChannelIdentity) {
    this.identity = identity;
    this.transport = new StreamableHTTPClientTransport(identity.url, { fetch: identity.fetch });
    this.transport.onmessage = (message) => this.receive(message);
  }

  private start(): Promise<void> {
    this.started ??= this.transport.start();
    return this.started;
  }

  // A notification reaches every request whose stream is open: each one keeps the notifications that name it, a
  // progress token of its own or its subscription's id.
  private receive(message: JSONRPCMessage): void {
    if (isJSONRPCNotification(message)) {
      for (const pending of this.pending.values()) {
        pending.onNotification?.(message);
      }
      return;
    }
    const id = isJSONRPCResultResponse(message) || isJSONRPCErrorResponse(message) ? String(message.id) : '';
    const pending = this.pending.get(id);
    if (!pending) {
      return;
    }
    if (isJSONRPCErrorResponse(message)) {
      pending.settle({ error: new Error(message.error.message) });
    } else if (isJSONRPCResultResponse(message)) {
      pending.settle({ result: message.result as Record<string, unknown> });
    }
  }

  private envelope(): Record<string, unknown> {
    const { protocolVersion, clientInfo } = this.identity;
    return {
      [PROTOCOL_VERSION_META_KEY]: protocolVersion,
      [CLIENT_INFO_META_KEY]: clientInfo,
      [CLIENT_CAPABILITIES_META_KEY]: { extensions: { [TASKS_EXTENSION]: {} } },
    };
  }

  // A request id of the channel's own: a string, so it never meets the ids the MCP client numbers.
  newId(): string {
    this.count += 1;
    return `task:${this.count}`;
  }

  // Sends `method` with `params` and gives its result. Aborting `signal` cancels the request's POST and its stream.
  async request(method: string, params: Record<string, unknown>,
    { id = this.newId(), signal, onNotification, onStreamEnd }: ChannelRequestOptions = {},
  ): Promise<Record<string, unknown>> {
    signal?.throwIfAborted();
    await this.start();
    const meta = { ...(params._meta as Record<string, unknown> | undefined), ...this.envelope() };
    const message = { jsonrpc: '2.0' as const, id, method, params: { ...params, _meta: meta } };
    let settle: Pending['settle'] = () => {};
    const answered = new Promise<Record<string, unknown>>((resolve, reject) => {
      settle = (outcome) => ('error' in outcome ? reject(outcome.error) : resolve(outcome.result));
    });
    const ended = () => this.pending.delete(id);
    this.pending.set(id, {
      onNotification,
      settle: (outcome) => {
        ended();
        settle(outcome);
      },
    });
    const abort = () => settle({ error: signal?.reason });
    signal?.addEventListener('abort', abort, { once: true });
    const streamEnd = () => {
      if (this.pending.has(id)) {
        onStreamEnd?.();
      }
    };
    this.transport.send(message, { requestSignal: signal, onRequestStreamEnd: streamEnd })
      .catch((error: unknown) => settle({ error: error as Error }));
    try {
      return await answered;
    } finally {
      ended();
      signal?.removeEventListener('abort', abort);
    }
  }

  // Sends a notification about the channel's own request, as `notifications/cancelled` for a subscription it closes.
  async notify(method: string, params: Record<string, unknown>): Promise<void> {
    await this.start();
    await this.transport.send({ jsonrpc: '2.0', method, params: { ...params, _meta: this.envelope() } });
  }

  close(): Promise<void> {
    return this.transport.close();
  }
}
