// The time limits of the requests the page sends the TensorPass app over the local connection, applied only on a
// channel whose app declares them in its sealed ready frame with `liveness: 1` (localChannel.ts). The app sends
// `{ id, kind: 'alive' }` once it accepts a request and every 15 seconds until it sends the request's result or
// error, also while the visitor unlocks the wallet or answers its approval window. A request fails when no event
// of it comes within 10 seconds of leaving, or when 60 seconds pass after its last event. The page sets no total
// limit: the wallet ends a call to the provider after 30 minutes, and a total here would cut a visitor who answers
// the wallet's window late. The owner approved this design of the request liveness on 14 December 2026.

// The wait for the first event of a request. The app already allows 10 seconds for a socket's head and for the
// ready frame (HEAD_TIMEOUT_MS and HOLD_WAIT_MS of the app), and it sends `alive` as soon as it accepts a request.
export const FIRST_EVENT_WAIT_MS = 10_000;
// The silence allowed after an event of a request: four of the app's keepalives, sent every 15 seconds as the
// HTML standard advises for a server sent event stream
// (https://html.spec.whatwg.org/multipage/server-sent-events.html), so a busy WebView on a slow phone does not trip
// it. The MCP TypeScript SDK uses the same 60 seconds as its default request timeout, and MCP lets progress reset a
// timeout while a maximum stays enforced, which the wallet's 30 minutes provide
// (https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle#timeouts).
export const REQUEST_SILENCE_MS = 60_000;

interface RequestWindow {
  timer: ReturnType<typeof setTimeout>;
  // Whether an event of the request came, after which the silence limit applies in place of the first wait.
  heard: boolean;
  // The count of events of every request when the window started.
  mark: number;
}

// What the wallet does with a request whose window ended. `quiet` says that no event of any request came during
// that window, so the socket itself is silent.
export type Expired = (id: string, quiet: boolean) => void;

export class RequestLiveness {
  private readonly windows = new Map<string, RequestWindow>();
  private readonly expired: Expired;
  // The events of every request the app sent, counted to tell a silent socket from a silent request.
  private events = 0;

  constructor(expired: Expired) {
    this.expired = expired;
  }

  /** The request left: the app has 10 seconds to send its first event. */
  start(id: string): void {
    this.open(id, false);
  }

  /** An event of a request arrived, of any kind: its silence limit starts again. */
  heard(id: string): void {
    this.events += 1;
    if (this.windows.has(id)) {
      this.open(id, true);
    }
  }

  /**
   * Starts every window again. A frozen page receives nothing, so on `resume` and when the page becomes visible
   * again the messages the app sent meanwhile may still be on their way.
   */
  restart(): void {
    [...this.windows].forEach(([id, { heard }]) => this.open(id, heard));
  }

  /** The request ended: its result, its error, its abort or the socket's close reached it. */
  stop(id: string): void {
    clearTimeout(this.windows.get(id)?.timer);
    this.windows.delete(id);
  }

  stopAll(): void {
    [...this.windows.keys()].forEach((id) => this.stop(id));
  }

  private open(id: string, heard: boolean): void {
    clearTimeout(this.windows.get(id)?.timer);
    const mark = this.events;
    const timer = setTimeout(() => {
      this.windows.delete(id);
      this.expired(id, this.events === mark);
    }, heard ? REQUEST_SILENCE_MS : FIRST_EVENT_WAIT_MS);
    this.windows.set(id, { timer, heard, mark });
  }
}
