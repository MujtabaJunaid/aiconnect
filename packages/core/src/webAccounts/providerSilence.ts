// The time limit of a web account's chat call, which the page sends to the provider itself: the call ends once
// the provider sends no byte for 5 minutes, from the call's start to its headers and between the chunks of its
// body. Every byte counts, a keepalive comment or a reasoning chunk as much as text, so a model that thinks for
// minutes keeps its answer while its provider streams. The call has no total limit. The owner approved this
// limit with the request liveness on 14 December 2026.

// The silence allowed between two bytes of the provider. The Anthropic SDKs fail a started stream after 5 minutes
// with no data (https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript), Claude Code's event
// watchdog uses 300 seconds (https://code.claude.com/docs/en/network-config), and the same design gives AI Wallet's
// connectors this limit, so a site's web account and the wallet stop a silent provider alike.
export const PROVIDER_SILENCE_MS = 300_000;

// The chunks of a response's body.
type Bytes = Uint8Array<ArrayBuffer>;

export class ProviderSilence {
  // Aborts the fetch while it waits for the headers, with the caller's own signal.
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private bodies: TransformStreamDefaultController<Bytes>[] = [];

  constructor(signal?: AbortSignal) {
    this.signal = signal ? AbortSignal.any([signal, this.controller.signal]) : this.controller.signal;
  }

  /** Whether the provider stayed silent for the whole limit. */
  get expired(): boolean {
    return this.controller.signal.aborted;
  }

  /** The call was sent, or the provider sent its headers or a chunk: the limit starts again. */
  heard(): void {
    clearTimeout(this.timer);
    if (!this.expired) {
      this.timer = setTimeout(() => this.expire(), PROVIDER_SILENCE_MS);
    }
  }

  /** The response's body, each chunk of which restarts the limit, and which fails once the limit expires. */
  watch(body: ReadableStream<Bytes>): ReadableStream<Bytes> {
    return body.pipeThrough(new TransformStream<Bytes, Bytes>({
      start: (controller) => {
        this.bodies.push(controller);
      },
      transform: (chunk, controller) => {
        this.heard();
        controller.enqueue(chunk);
      },
    }));
  }

  /** The call ended: no limit runs after it. */
  end(): void {
    clearTimeout(this.timer);
  }

  // A fetch honours its signal while it waits for the headers. A body is failed through its own stream, so the
  // reader stops whether or not the fetch that made the response follows its signal once the headers came.
  private expire(): void {
    const silent = new DOMException(`The provider sent no byte for ${PROVIDER_SILENCE_MS / 1_000} seconds`,
      'TimeoutError');
    this.controller.abort(silent);
    this.bodies.forEach((body) => body.error(silent));
  }
}
