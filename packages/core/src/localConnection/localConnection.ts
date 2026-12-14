// The tab's connection to the TensorPass app on an Android phone, for Chrome and the other Chromium browsers
// whose pages the app's wallet cannot reach otherwise (LOCAL_CONNECTION.md of the app). Use TensorPass hands
// the tab's new session to the app through an intent address; the app listens on the phone's loopback and
// sends the visitor back. When the tab becomes visible again, and when a page of a tab holding a session
// loads, the page tries the app's ports and, once the app proves itself on one (localChannel.ts), announces
// the wallet over that socket as a wallet announces itself, so the SDK uses it as it uses `window.aiwallet`.
// A session the app no longer keeps is forgotten (localSession.ts).
//
// Chrome freezes a tab hidden for a minute, which fails the page's sockets, and gives the tab back visible
// before it resumes it, so a socket opened as it becomes visible fails as well. The page drops its socket as
// it freezes and tries the app's ports once resumed. A page that resumes or becomes visible again also gives each
// waiting request its whole time limit again (requestLiveness.ts), since a hidden or frozen page receives the
// app's messages late.
// Whether the browser lets the site reach the loopback at all is the visitor's answer to Chrome's prompt
// (localAccess.ts), which the connect step reads before it hands the page over.

import type { WalletProvider } from '../walletProvider.ts';
import { LocalAccessWatch } from './localAccess.ts';
import type { PermissionQuery } from './localAccess.ts';
import { openChannel } from './localChannel.ts';
import type { ChannelOpener, LocalChannel, SocketFactory } from './localChannel.ts';
import { handOverAddress, SessionStore } from './localSession.ts';
import { LocalWallet } from './localWallet.ts';

// What the connection needs from the browser, injected so the tests play the app's socket.
export interface LocalEnvironment {
  storage: Storage;
  openSocket: SocketFactory;
  now: () => number;
  permissions?: PermissionQuery;
}

export class LocalConnection {
  private readonly env: LocalEnvironment;
  private readonly sessions: SessionStore;
  private readonly wallet: LocalWallet;
  private readonly opener: ChannelOpener;
  private channel: LocalChannel | null = null;
  private opening: Promise<LocalChannel | null> | null = null;
  private watched: EventTarget | null = null;
  private frozen = false;
  // Whether the browser lets this site reach the app's ports.
  readonly access: LocalAccessWatch;
  // The session a Use TensorPass tap handed over and the app has not answered yet. Another tap hands it again,
  // so the app holds one session for the tab however often the visitor taps.
  private awaitingApp: string | null = null;
  // The hand over being made, which a tap that overlaps it shares.
  private handing: Promise<string> | null = null;

  constructor(env: LocalEnvironment) {
    this.env = env;
    this.access = new LocalAccessWatch(env.permissions);
    this.opener = { openSocket: env.openSocket, whenGranted: (listener) => this.access.whenGranted(listener) };
    this.sessions = new SessionStore(env.storage);
    this.wallet = new LocalWallet({
      open: async () => (await this.open()) !== null,
      send: (message) => this.sendOnChannel(message),
      close: () => this.channel?.end(),
    });
  }

  get provider(): WalletProvider {
    return this.wallet.provider;
  }

  /** The wallet over the app's socket, once the app proves this tab's session; null without either. */
  async connect(): Promise<WalletProvider | null> {
    return (await this.open()) ? this.wallet.provider : null;
  }

  /**
   * Makes the tab's new session and returns the address that hands it, with the page, to the app. A tap while
   * that session still waits for the app hands the same session again.
   */
  async handOver(pageUrl: string): Promise<string> {
    if (this.handing) {
      return this.handing;
    }
    const handing = this.beginHandOver(pageUrl);
    this.handing = handing;
    try {
      return await handing;
    } finally {
      if (this.handing === handing) {
        this.handing = null;
      }
    }
  }

  private async beginHandOver(pageUrl: string): Promise<string> {
    const held = this.channel ? null : await this.sessions.load();
    if (held && held.id === this.awaitingApp) {
      return handOverAddress(pageUrl, held);
    }
    this.channel?.close();
    const session = await this.sessions.create(this.env.now());
    this.awaitingApp = session.id;
    return handOverAddress(pageUrl, session);
  }

  /**
   * Connects when the page becomes visible or resumes and once now, and answers a page's request for its
   * wallet while connected. A tab without a session does nothing on any.
   */
  watch(page: Window): void {
    if (this.watched) {
      return;
    }
    this.watched = page;
    page.document.addEventListener('visibilitychange', () => {
      if (page.document.visibilityState === 'visible' && !this.frozen) {
        this.wallet.awake();
        void this.connect();
      }
    });
    page.document.addEventListener('freeze', () => {
      this.frozen = true;
      this.channel?.close();
    });
    page.document.addEventListener('resume', () => {
      this.frozen = false;
      this.wallet.awake();
      void this.connect();
    });
    page.addEventListener('aiwallet:request', () => {
      if (this.channel) {
        this.announce();
      }
    });
    void this.connect();
  }

  private open(): Promise<LocalChannel | null> {
    if (this.channel) {
      return Promise.resolve(this.channel);
    }
    this.opening ??= this.scan().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async scan(): Promise<LocalChannel | null> {
    const session = await this.sessions.load();
    if (!session) {
      return null;
    }
    const channel = await openChannel(session, {
      onMessage: (message) => this.wallet.receive(message),
      onClose: (closed) => this.closed(closed),
    }, this.opener);
    if (!channel) {
      // Sockets a freeze failed say nothing of the app. Otherwise the app declined or ended the session it was
      // handed, so the next tap hands a new one.
      if (!this.frozen) {
        this.awaitingApp = null;
        this.sessions.forgetEnded(this.env.now());
      }
      return null;
    }
    this.channel = channel;
    this.awaitingApp = null;
    this.sessions.markAlive(this.env.now());
    this.wallet.connected(channel.liveness);
    this.announce();
    return channel;
  }

  private closed(channel: LocalChannel): void {
    if (this.channel !== channel) {
      return;
    }
    this.channel = null;
    this.sessions.markAlive(this.env.now());
    this.wallet.disconnected();
  }

  private sendOnChannel(message: object): boolean {
    this.channel?.send(message);
    return this.channel !== null;
  }

  private announce(): void {
    this.watched?.dispatchEvent(new CustomEvent('aiwallet:announce', { detail: this.wallet.provider }));
  }
}

let tabConnection: LocalConnection | null = null;

// Reading `sessionStorage` itself throws where the browser blocks storage. A server render has none.
function tabStorage(page: Window | undefined): Storage | null {
  try {
    return page?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The connection of this tab, or null where a page cannot hold one: on a server, in a page whose browser blocks
 * storage, or in a page without WebCrypto, which browsers give secure pages only.
 */
export function localConnection(): LocalConnection | null {
  if (tabConnection) {
    return tabConnection;
  }
  const page = (globalThis as { window?: Window }).window;
  const storage = tabStorage(page);
  if (!page || !storage || !page.crypto?.subtle || typeof WebSocket !== 'function') {
    return null;
  }
  tabConnection = new LocalConnection({
    storage,
    openSocket: (url) => new WebSocket(url),
    now: () => Date.now(),
    permissions: page.navigator.permissions,
  });
  return tabConnection;
}
