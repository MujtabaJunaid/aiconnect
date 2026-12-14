// The wallet a page in an Android browser reaches through the TensorPass app on the same phone. It behaves as
// `window.aiwallet` does, with `host: 'local'`, and speaks the same window protocol as the wallet's page script
// (src/page/inpage.ts of AI Wallet): it sends `request`, `cancel`, `frame`, `finish` and `listening` messages
// without their `source`, and the app's bridge answers with `event` and `notice` messages. A chat streams who
// answers, then its text, before its result; a dictation streams its words. When the socket closes, each
// request still waiting is answered as the wallet's bridge answers it when the wallet stops. On a channel whose
// app declares `liveness: 1`, the app also sends `alive` events, which no site's listener receives, and a request
// whose app falls silent fails in the same way (requestLiveness.ts).

import { isFailureCode } from '../failures.ts';
import { WalletRequestError } from '../walletProvider.ts';
import type { ChatEvent, WalletProvider, WalletRefusal } from '../walletProvider.ts';
import type { DictationEvent, DictationRequest, DictationSession } from '../dictation.ts';
import type { WalletLink } from '../types.ts';
import { toBase64 } from './frameCipher.ts';
import { RequestLiveness } from './requestLiveness.ts';

type RequestEvent = ChatEvent | DictationEvent;

// What the app's bridge sends about a request: streamed events, then its result or its error.
type PageEvent =
  | { id: string; kind: 'result'; result: unknown }
  | { id: string; kind: 'error'; message: string; status: number; reason?: WalletRefusal; code?: string }
  | ({ id: string } & ChatEvent)
  | ({ id: string } & Exclude<DictationEvent, { kind: 'error' }>);

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  onEvent?: (event: RequestEvent) => void;
}

interface Outgoing {
  id: string;
  method: string;
  params?: unknown;
  onEvent?: (event: RequestEvent) => void;
  signal?: AbortSignal;
}

// The bridge's own words and status for a wallet that stopped before it answered.
const APP_STOPPED = 'TensorPass stopped before the end';
const APP_STOPPED_STATUS = 503;
const STREAMED = new Set<string>(['start', 'text', 'partial', 'final']);

const stopped = () => new WalletRequestError(APP_STOPPED, APP_STOPPED_STATUS, 'interrupted', 'wallet_stopped');

// The socket the wallet writes to. A request opens one when none is open; what follows a request goes on the
// open socket alone, since a closed socket already ended the request.
export interface WalletLine {
  open(): Promise<boolean>;
  // False when no socket is open.
  send(message: object): boolean;
  // Closes the socket once the messages already sent have left, so the next request tries the app's ports again.
  close(): void;
}

export class LocalWallet {
  readonly provider: WalletProvider;
  private readonly line: WalletLine;
  private readonly waiting = new Map<string, Waiting>();
  private readonly linkListeners = new Set<(link: WalletLink) => void>();
  private readonly liveness = new RequestLiveness((id, quiet) => this.expire(id, quiet));
  // Whether the app of the open socket declared the liveness events in its ready frame.
  private watched = false;

  constructor(line: WalletLine) {
    this.line = line;
    this.provider = Object.freeze({
      isAIWallet: true,
      host: 'local',
      request: (method: string, params?: unknown, onEvent?: (event: ChatEvent) => void, signal?: AbortSignal) =>
        this.send({ id: crypto.randomUUID(), method, params, onEvent: onEvent as Outgoing['onEvent'], signal }),
      onLink: (listener: (link: WalletLink) => void) => this.onLink(listener),
      dictate: (request: DictationRequest, onEvent: (event: DictationEvent) => void, signal?: AbortSignal) =>
        this.dictate(request, onEvent, signal),
    } satisfies WalletProvider);
  }

  /** A message the app sent: an event of a request, or a notice of the site's new link. */
  receive(message: unknown): void {
    const { event, notice } = (message ?? {}) as { event?: PageEvent; notice?: { kind?: string; link?: WalletLink } };
    if (notice?.kind === 'link' && notice.link) {
      const { link } = notice;
      this.linkListeners.forEach((listener) => listener(link));
    } else if (typeof event?.id === 'string') {
      this.settle(event);
    }
  }

  /**
   * A new socket to the app, whose app declared the liveness events or not: a page that listens for its link says
   * so again.
   */
  connected(liveness: boolean): void {
    this.watched = liveness;
    if (this.linkListeners.size > 0) {
      this.line.send({ listening: true });
    }
  }

  /** The socket closed: no answer reaches the requests still waiting. */
  disconnected(): void {
    this.watched = false;
    this.liveness.stopAll();
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    waiting.forEach((entry) => entry.reject(stopped()));
  }

  /** The page resumed or became visible again: each request waits its whole window again. */
  awake(): void {
    this.liveness.restart();
  }

  // The app was silent for the request's window: the request fails as when the app stops, and the app hears that
  // the page dropped it. A socket that carried no event of any request in that window is closed too.
  private expire(id: string, quiet: boolean): void {
    const entry = this.waiting.get(id);
    if (!entry) {
      return;
    }
    this.waiting.delete(id);
    entry.reject(stopped());
    this.line.send({ cancel: id });
    if (quiet) {
      this.line.close();
    }
  }

  private settle({ id, ...reply }: PageEvent): void {
    this.liveness.heard(id);
    const entry = this.waiting.get(id);
    if (!entry) {
      return;
    }
    if (STREAMED.has(reply.kind)) {
      entry.onEvent?.(reply as RequestEvent);
      return;
    }
    // Only a result or an error ends the request. An event of a kind this page does not know, such as one a newer
    // app adds, is skipped: had it ended the request, the request would wait forever, since no later result and
    // no closed socket would reach it.
    if (reply.kind === 'result') {
      this.end(id);
      entry.resolve(reply.result);
    } else if (reply.kind === 'error') {
      this.end(id);
      const code = isFailureCode(reply.code) ? reply.code : undefined;
      entry.reject(new WalletRequestError(reply.message, reply.status, reply.reason, code));
    }
  }

  private end(id: string): void {
    this.waiting.delete(id);
    this.liveness.stop(id);
  }

  private send({ id, method, params, onEvent, signal }: Outgoing): Promise<unknown> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    const cancel = () => {
      this.waiting.get(id)?.reject(signal?.reason);
      this.end(id);
      this.line.send({ cancel: id });
    };
    signal?.addEventListener('abort', cancel, { once: true });
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, onEvent });
      void this.line.open().then((open) => {
        // A request cancelled while the socket opened is not sent.
        if (!this.waiting.has(id)) {
          return;
        }
        if (!open || !this.line.send({ request: { id, method, params } })) {
          this.waiting.delete(id);
          reject(stopped());
        } else if (this.watched) {
          this.liveness.start(id);
        }
      });
    }).finally(() => signal?.removeEventListener('abort', cancel));
  }

  // A dictation: the request opens it, the frames follow it, and the end of the recording asks for the
  // transcript. A failure before the end reaches the listener at once, so the page stops recording.
  private dictate(
    request: DictationRequest, onEvent: (event: DictationEvent) => void, signal?: AbortSignal,
  ): DictationSession {
    const id = crypto.randomUUID();
    const transcript = this.send({
      id, method: 'dictate', params: request, onEvent: onEvent as Outgoing['onEvent'], signal,
    });
    transcript.catch((error: unknown) => {
      if (!signal?.aborted) {
        const status = (error as { status?: unknown }).status;
        onEvent({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
          ...(typeof status === 'number' ? { status } : {}),
        });
      }
    });
    return {
      sendFrame: (pcm) => {
        this.line.send({ frame: id, pcm: toBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)) });
      },
      finish: () => {
        this.line.send({ finish: id });
        return transcript.then((result) => (result as { text: string }).text);
      },
    };
  }

  private onLink(listener: (link: WalletLink) => void): () => void {
    this.linkListeners.add(listener);
    this.line.send({ listening: true });
    return () => this.linkListeners.delete(listener);
  }
}
