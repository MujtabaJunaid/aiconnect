// The page's side of protocol 1 of the local connection, kept for the transition to protocol 2 that the owner
// decided on 14 December 2026. The TensorPass app for Android 0.2.2 on Google Play speaks protocol 1, and phones
// take the app's update over days, so the page still takes its hello, `{ "type": "hello", "key", "version": 1 }`,
// for the wallet as it did before protocol 2: the frame key derives from the hello's key, the socket is ready at
// once and the page's first sealed frame is its first message, with no ready frame either way. That hello proves
// nothing, so the scan keeps the ports that answer it only as fallbacks, and takes any port whose app proves the
// session with a hello of protocol 2 instead. When no port does, the page sends the first fallback a sealed
// `status` request, which the app 0.2.2 answers at once. Another app that greets with a key of its own cannot seal
// that answer, since it lacks the page's public key, so the page closes a channel that seals nothing within 10
// seconds and probes the next fallback. This file, the `unproven` phase of LocalChannel with its probe and the
// lines that call them are removed in the first release after 28 December 2026.

import type { LocalChannel } from './localChannel.ts';

const PROTOCOL_ONE = 1;
// The wait for the app's sealed answer to the probe. The app answers `status` with the site's link and no unlock
// wait, and it already allows 10 seconds for a socket's head and for the ready frame (HEAD_TIMEOUT_MS and
// HOLD_WAIT_MS of the app). The owner approved this limit with the request liveness on 14 December 2026.
export const PROBE_WAIT_MS = 10_000;

/** Whether a parsed hello is a hello of protocol 1. */
export function isProtocolOneHello(hello: { version?: unknown }): boolean {
  return hello.version === PROTOCOL_ONE;
}

// Whether the app of a channel of protocol 1 seals an answer to a `status` request within the probe's wait. The
// wallet skips that answer once the scan takes the channel, since it never sent the probe's id.
async function answersProbe(channel: LocalChannel): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), PROBE_WAIT_MS);
  });
  const probe = channel.probeUnproven({ request: { id: crypto.randomUUID(), method: 'status' } });
  try {
    return await Promise.race([probe, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The channels of the scan whose app said a hello of protocol 1, in the order of their ports, which the scan takes
 * only when no app proves itself on another port.
 */
export class ProtocolOneFallback {
  private channels: LocalChannel[] = [];

  /** Keeps a channel of protocol 1 until the scan ends. */
  offer(channel: LocalChannel): void {
    this.channels.push(channel);
  }

  /** Closes the channels kept, once an app proved itself on another port. */
  drop(): void {
    this.channels.splice(0).forEach((channel) => channel.close());
  }

  /**
   * The first channel kept whose app seals an answer to the probe, taken for the wallet, or null when none does.
   * Each channel that fails the probe closes before the next is probed, and the channels after the one taken close.
   */
  async take(): Promise<LocalChannel | null> {
    const channels = this.channels.splice(0);
    for (const [index, channel] of channels.entries()) {
      if (await answersProbe(channel) && channel.takeUnproven()) {
        channels.slice(index + 1).forEach((other) => other.close());
        return channel;
      }
      channel.close();
    }
    return null;
  }
}
