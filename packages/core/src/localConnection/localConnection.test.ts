// The local connection to the TensorPass app on Android against a played app: the hand over, the scan of the
// ports and the proofs it checks, protocol 1 with its probe during the transition, the sealed frames, the time
// limits of an app that declares liveness, and the page's freeze, resume and reload.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletRequestError } from '../walletProvider.ts';
import type { ChatEvent } from '../walletProvider.ts';
import {
  createPageKeys, deriveConnectionKeys, fromBase64url, openFrame, randomBytes, sealFrame, signHello, toBase64url,
} from './frameCipher.ts';
import type { ConnectionKeys } from './frameCipher.ts';
import type { PermissionQuery } from './localAccess.ts';
import { LOCAL_PORTS } from './localPorts.ts';
import { LocalConnection, localConnection } from './localConnection.ts';
import { SESSION_LIFETIME_MS } from './localSession.ts';
import { PROBE_WAIT_MS } from './protocolOneTransition.ts';
import { FIRST_EVENT_WAIT_MS } from './requestLiveness.ts';

const PAGE = 'https://shop.example/books?q=sea&lang=fr#top';
const INTENT = /^intent:\/\/tensorpass\.app\/open\?url=([^&]+)&session=([\w-]+)&key=([\w-]+)#Intent;scheme=https;package=app\.tensorpass\.aiwallet;end$/;

// `greet` is the app. `protocol1` is the app of protocol 1, the TensorPass app 0.2.2, whose hello proves nothing
// and which answers the page's probe. `squat` is another app holding the port that greets with a key of its own,
// `squat1` one that does so in protocol 1, `bare` one that greets in protocol 2 with no proof, `relay` one that
// passes on the hello the app makes on the next port, `replay` one that sends a hello the app made for another
// socket, and `stall` one that takes the connection and never answers it.
type PortPlay = 'refuse' | 'greet' | 'protocol1' | 'squat' | 'squat1' | 'bare' | 'relay' | 'replay' | 'stall';

// The plays where the app itself answers on the socket.
const APP_PLAYS: readonly PortPlay[] = ['greet', 'protocol1'];

// A socket the test plays the app's side of: it opens, greets or refuses, and records what the page sends.
class PlayedSocket extends EventTarget {
  readonly url: string;
  readonly play: PortPlay;
  readonly sent: string[] = [];
  closed = false;
  private readonly waiters: (() => void)[] = [];

  constructor(url: string, play: PortPlay) {
    super();
    this.url = url;
    this.play = play;
  }

  send(text: string): void {
    this.sent.push(text);
    this.waiters.splice(0).forEach((wake) => wake());
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.dispatchEvent(new Event('close'));
    }
  }

  deliver(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  sentCount(count: number): Promise<void> {
    return this.sent.length >= count ? Promise.resolve() : new Promise((wake) => this.waiters.push(wake))
      .then(() => this.sentCount(count));
  }
}

// The app's side: its key pair, the session it read from the intent address, and its sockets by port.
class PlayedApp {
  readonly sockets: PlayedSocket[] = [];
  plays: Partial<Record<number, PortPlay>> = { [LOCAL_PORTS[0]]: 'greet' };
  // Whether the app of protocol 2 declares the liveness events in its ready frame.
  liveness = false;
  private keys = createPageKeys();
  private connectionKeys: Promise<ConnectionKeys> | null = null;
  private sentSeq = 0;
  private readSeq = 0;
  private readonly socketWaiters: (() => void)[] = [];

  handedOver(address: string): void {
    const [, , session, pageKey] = INTENT.exec(address) ?? [];
    this.connectionKeys = this.keys.then(({ keys }) => deriveConnectionKeys(
      keys.privateKey, fromBase64url(pageKey), fromBase64url(session),
    ));
  }

  openSocket = (url: string): WebSocket => {
    const socket = new PlayedSocket(url, this.plays[Number(new URL(url).port)] ?? 'refuse');
    this.sockets.push(socket);
    this.socketWaiters.splice(0).forEach((wake) => wake());
    setImmediate(() => void this.play(socket));
    return socket as unknown as WebSocket;
  };

  /** The last socket the app answered on, else the last socket the page opened. */
  get socket(): PlayedSocket {
    return this.sockets.findLast((socket) => APP_PLAYS.includes(socket.play)) ?? this.sockets[this.sockets.length - 1];
  }

  socketCount(count: number): Promise<void> {
    return this.sockets.length >= count ? Promise.resolve()
      : new Promise<void>((wake) => this.socketWaiters.push(wake)).then(() => this.socketCount(count));
  }

  /** The message of the page's next frame, checked to follow the last one. */
  async read(): Promise<unknown> {
    await this.socket.sentCount(this.readSeq + 1);
    const frame = await openFrame((await this.connectionKeys!).frame, this.socket.sent[this.readSeq]);
    assert.equal(frame.seq, ++this.readSeq);
    return frame.message;
  }

  async reply(message: unknown, seq = ++this.sentSeq): Promise<void> {
    this.socket.deliver(await sealFrame((await this.connectionKeys!).frame, { seq, message }));
  }

  private async play(socket: PlayedSocket): Promise<void> {
    const { play } = socket;
    if (play === 'refuse') {
      socket.dispatchEvent(new Event('error'));
      socket.close();
      return;
    }
    if (play === 'stall') {
      return;
    }
    socket.dispatchEvent(new Event('open'));
    socket.deliver(JSON.stringify(await this.helloOf(socket.url, play)));
    if (APP_PLAYS.includes(play)) {
      this.sentSeq = 0;
      this.readSeq = 0;
    }
    if (play === 'greet') {
      assert.deepEqual(await this.read(), { ready: true });
      await this.reply(this.liveness ? { ready: true, liveness: 1 } : { ready: true });
    }
    if (play === 'protocol1') {
      const { request } = await this.read() as { request: { id: string; method: string } };
      assert.equal(request.method, 'status');
      await this.reply({ event: { id: request.id, kind: 'result', result: { connected: true } } });
    }
  }

  private async helloOf(url: string, play: PortPlay): Promise<object> {
    const { searchParams, port } = new URL(url);
    const challenge = fromBase64url(searchParams.get('challenge') ?? '');
    const key = toBase64url((await this.keys).keys.publicKey);
    const { hello } = await this.connectionKeys!;
    switch (play) {
      case 'protocol1':
        return { type: 'hello', key, version: 1 };
      case 'squat':
        return { type: 'hello', key: toBase64url((await createPageKeys()).keys.publicKey), version: 2,
          proof: toBase64url(randomBytes(32)) };
      case 'squat1':
        return { type: 'hello', key: toBase64url((await createPageKeys()).keys.publicKey), version: 1 };
      case 'bare':
        return { type: 'hello', key, version: 2 };
      case 'relay':
        return { type: 'hello', key, version: 2, proof: await signHello(hello, challenge, Number(port) + 1) };
      case 'replay':
        return { type: 'hello', key, version: 2, proof: await signHello(hello, randomBytes(16), Number(port)) };
      default:
        return { type: 'hello', key, version: 2, proof: await signHello(hello, challenge, Number(port)) };
    }
  }
}

// The Permissions API of a browser whose answer for the loopback the test sets and changes.
function playedPermission(state: string) {
  const status = Object.assign(new EventTarget(), { state });
  const permissions: PermissionQuery = { query: async () => status };
  const change = (next: string) => {
    status.state = next;
    status.dispatchEvent(new Event('change'));
  };
  return { permissions, change };
}

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

function setup(now = () => 1_000, permissions?: PermissionQuery) {
  const app = new PlayedApp();
  const storage = memoryStorage();
  const connection = new LocalConnection({ storage, openSocket: app.openSocket, now, permissions });
  return { app, storage, connection };
}

async function handedOver(now?: () => number, permissions?: PermissionQuery) {
  const context = setup(now, permissions);
  context.app.handedOver(await context.connection.handOver(PAGE));
  return context;
}

test('a second Use TensorPass before the app connects reuses the session, and a later tap starts another', async () => {
  const { app, connection } = setup();
  const [first, second] = await Promise.all([connection.handOver(PAGE), connection.handOver(PAGE)]);
  assert.equal(second, first);
  assert.equal(await connection.handOver(PAGE), first);
  app.handedOver(first);
  await connection.connect();
  const third = await connection.handOver(PAGE);
  assert.notEqual(third, first);
  assert.match(third, INTENT);
});

test('a session no app greeted is not handed again: the next Use TensorPass starts another', async () => {
  const { app, connection } = setup();
  app.plays = {};
  const first = await connection.handOver(PAGE);
  assert.equal(await connection.connect(), null);
  const second = await connection.handOver(PAGE);
  assert.notEqual(second, first);
  assert.match(second, INTENT);
});

test('Use TensorPass makes the tab\'s session and the intent address of the app, with no fallback', async () => {
  const { connection, storage } = setup();
  const address = await connection.handOver(PAGE);
  const [, url, session, key] = INTENT.exec(address) ?? [];
  assert.equal(decodeURIComponent(url), PAGE);
  assert.equal(fromBase64url(session).length, 16);
  assert.equal(fromBase64url(key).length, 65);
  assert.doesNotMatch(address, /fallback/i);
  const stored = JSON.parse(storage.getItem('tensorpass.localConnection')!);
  assert.deepEqual([stored.id, stored.key, stored.jwk.crv], [session, key, 'P-256']);
});

test('a tab without a session opens no socket', async () => {
  const { app, connection } = setup();
  assert.equal(await connection.connect(), null);
  assert.equal(app.sockets.length, 0);
});

test('the page tries the ports in order, each with a challenge of its own, and keeps the first app of protocol 2',
  async () => {
    const { app, connection, storage } = await handedOver();
    app.plays = { [LOCAL_PORTS[0]]: 'refuse', [LOCAL_PORTS[1]]: 'protocol1', [LOCAL_PORTS[2]]: 'greet' };
    const wallet = await connection.connect();
    assert.equal(wallet?.host, 'local');
    assert.equal(wallet?.isAIWallet, true);
    const session = JSON.parse(storage.getItem('tensorpass.localConnection')!).id;
    const urls = app.sockets.map((socket) => new URL(socket.url));
    assert.deepEqual(urls.map((url) => `${url.origin}${url.pathname}?session=${url.searchParams.get('session')}`),
      LOCAL_PORTS.slice(0, 3).map((port) => `ws://127.0.0.1:${port}/tensorpass?session=${session}`));
    const challenges = urls.map((url) => fromBase64url(url.searchParams.get('challenge')!));
    assert.deepEqual(challenges.map((challenge) => challenge.length), [16, 16, 16]);
    assert.equal(new Set(challenges.map((challenge) => toBase64url(challenge))).size, 3);
    // The hello of protocol 1 on the second port proves nothing, so the app that proves the session wins.
    assert.equal(app.sockets[1].closed, true);
    assert.deepEqual(app.sockets[1].sent, []);
  });

test('another app greeting on the first port is not taken for the app, which the page finds on the next', async () => {
  const { app, connection } = await handedOver();
  app.plays = { [LOCAL_PORTS[0]]: 'squat', [LOCAL_PORTS[1]]: 'greet' };
  const wallet = (await connection.connect())!;
  assert.equal(app.sockets[0].closed, true);
  assert.deepEqual(app.sockets[0].sent, []);
  assert.equal(new URL(app.socket.url).port, String(LOCAL_PORTS[1]));
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'result', result: { connected: true } } });
  assert.deepEqual(await status, { connected: true });
});

test('a hello the app made on another port or for another socket, or with no proof, does not prove the app',
  async () => {
    const { app, connection } = await handedOver();
    app.plays = {
      [LOCAL_PORTS[0]]: 'relay', [LOCAL_PORTS[1]]: 'replay', [LOCAL_PORTS[2]]: 'bare', [LOCAL_PORTS[3]]: 'greet',
    };
    assert.equal((await connection.connect())?.host, 'local');
    assert.deepEqual(app.sockets.map((socket) => socket.closed), [true, true, true, false]);
    assert.deepEqual(app.sockets.slice(0, 3).map((socket) => socket.sent), [[], [], []]);
  });

// The transition to protocol 2 decided on 14 December 2026, until the first release after 28 December 2026.
test('the app of protocol 1 is taken once no port proves the session, and its frames carry no ready frame',
  async () => {
    const { app, connection } = await handedOver();
    app.plays = { [LOCAL_PORTS[0]]: 'refuse', [LOCAL_PORTS[1]]: 'protocol1' };
    const wallet = (await connection.connect())!;
    assert.equal(wallet.host, 'local');
    assert.equal(app.sockets.length, LOCAL_PORTS.length);
    assert.equal(new URL(app.socket.url).port, String(LOCAL_PORTS[1]));
    assert.equal(app.socket.closed, false);
    const status = wallet.request('status');
    const { request } = await app.read() as { request: { id: string } };
    await app.reply({ event: { id: request.id, kind: 'result', result: { connected: true } } });
    assert.deepEqual(await status, { connected: true });
  });

// Whether a promise settled once the work queued so far ran.
async function settledYet(answer: Promise<unknown>): Promise<boolean> {
  let settled = false;
  answer.then(() => undefined, () => undefined).finally(() => {
    settled = true;
  });
  await new Promise(setImmediate);
  return settled;
}

test('another app that greets in protocol 1 and seals nothing fails the probe in 10 seconds, and the app is taken',
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { app, connection } = await handedOver();
    app.plays = { [LOCAL_PORTS[0]]: 'squat1', [LOCAL_PORTS[2]]: 'protocol1' };
    const connecting = connection.connect();
    await app.socketCount(LOCAL_PORTS.length);
    const squatter = app.sockets[0];
    // The scan ended with no app of protocol 2, so the page probes the first port of protocol 1.
    await squatter.sentCount(1);
    t.mock.timers.tick(PROBE_WAIT_MS - 1);
    assert.equal(await settledYet(connecting), false);
    assert.equal(squatter.closed, false);
    t.mock.timers.tick(1);
    const wallet = (await connecting)!;
    assert.equal(squatter.closed, true);
    assert.equal(new URL(app.socket.url).port, String(LOCAL_PORTS[2]));
    const status = wallet.request('status');
    const { request } = await app.read() as { request: { id: string } };
    await app.reply({ event: { id: request.id, kind: 'result', result: { connected: true } } });
    assert.deepEqual(await status, { connected: true });
  });

test('an app that declares liveness and stays silent on a chat fails it after 10 seconds, and its socket closes',
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { app, connection } = await handedOver();
    app.liveness = true;
    const wallet = (await connection.connect())!;
    const chat = wallet.request('chat', { messages: [] });
    const { request } = await app.read() as { request: { id: string } };
    t.mock.timers.tick(FIRST_EVENT_WAIT_MS - 1);
    assert.equal(await settledYet(chat), false);
    t.mock.timers.tick(1);
    await assert.rejects(chat, (error: WalletRequestError) => error.status === 503 && error.reason === 'interrupted'
      && error.code === 'wallet_stopped');
    assert.deepEqual(await app.read(), { cancel: request.id });
    assert.equal(app.socket.closed, true);
  });

test('the app of protocol 1, and an app of protocol 2 that declares no liveness, keep a chat through 3 silent minutes',
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const play of ['protocol1', 'greet'] as const) {
      const { app, connection } = await handedOver();
      app.plays = { [LOCAL_PORTS[0]]: play };
      const wallet = (await connection.connect())!;
      const chat = wallet.request('chat', { messages: [] });
      const { request } = await app.read() as { request: { id: string } };
      t.mock.timers.tick(3 * 60_000);
      assert.equal(await settledYet(chat), false);
      await app.reply({ event: { id: request.id, kind: 'result', result: { text: 'Piranesi.' } } });
      assert.deepEqual(await chat, { text: 'Piranesi.' });
      assert.equal(app.socket.closed, false);
    }
  });

test('a port that takes the connection and never answers costs 5 seconds once the browser allows the loopback',
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { permissions } = playedPermission('granted');
    const { app, connection } = await handedOver(undefined, permissions);
    app.plays = { [LOCAL_PORTS[0]]: 'stall', [LOCAL_PORTS[1]]: 'greet' };
    const connecting = connection.connect();
    await app.socketCount(1);
    await new Promise(setImmediate);
    t.mock.timers.tick(5_000);
    assert.equal((await connecting)?.host, 'local');
    assert.equal(new URL(app.socket.url).port, String(LOCAL_PORTS[1]));
  });

test('while Chrome asks the visitor, the first socket waits, and the limit starts once the visitor allows',
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { permissions, change } = playedPermission('prompt');
    const { app, connection } = await handedOver(undefined, permissions);
    app.plays = { [LOCAL_PORTS[0]]: 'stall', [LOCAL_PORTS[1]]: 'greet' };
    const connecting = connection.connect();
    await app.socketCount(1);
    await new Promise(setImmediate);
    t.mock.timers.tick(60_000);
    await new Promise(setImmediate);
    assert.deepEqual([app.sockets.length, app.socket.closed], [1, false]);
    change('granted');
    t.mock.timers.tick(5_000);
    assert.equal((await connecting)?.host, 'local');
    assert.equal(app.sockets.length, 2);
  });

test('a request and a streamed chat travel in sealed frames numbered from 1', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string; method: string } };
  assert.equal(request.method, 'status');
  await app.reply({ event: { id: request.id, kind: 'result', result: { connected: true, providerName: 'Claude' } } });
  assert.deepEqual(await status, { connected: true, providerName: 'Claude' });

  const events: ChatEvent[] = [];
  const params = { messages: [{ role: 'user', content: 'A book about the sea?' }] };
  const chat = wallet.request('chat', params, (event) => events.push(event));
  const asked = (await app.read() as { request: { id: string; params: unknown } }).request;
  assert.deepEqual(asked.params, params);
  await app.reply({ event: { id: asked.id, kind: 'start', providerName: 'Claude', model: 'sonnet' } });
  await app.reply({ event: { id: asked.id, kind: 'text', delta: 'The Old Man ' } });
  await app.reply({ event: { id: asked.id, kind: 'text', delta: 'and the Sea' } });
  await app.reply({ event: { id: asked.id, kind: 'result', result: { text: 'The Old Man and the Sea' } } });
  assert.deepEqual(await chat, { text: 'The Old Man and the Sea' });
  assert.deepEqual(events.map((event) => event.kind === 'text' ? event.delta : event.kind),
    ['start', 'The Old Man ', 'and the Sea']);
});

test('an error answer keeps its status, reason and code, and a link notice reaches the listeners', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const linked = new Promise((resolve) => wallet.onLink(resolve));
  assert.deepEqual(await app.read(), { listening: true });
  const connect = wallet.request('connect');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'error', message: 'Declined', status: 403, reason: 'declined' } });
  await assert.rejects(connect, (error: WalletRequestError) => error.status === 403 && error.reason === 'declined');
  const chat = wallet.request('chat', { messages: [] });
  const { request: asked } = await app.read() as { request: { id: string } };
  const inactive = { message: 'Your TensorPass plan is not active.', status: 402, code: 'plan_inactive' };
  await app.reply({ event: { id: asked.id, kind: 'error', ...inactive } });
  await assert.rejects(chat, (error: WalletRequestError) => error.status === 402 && error.code === 'plan_inactive');
  await app.reply({ notice: { kind: 'link', link: { connected: true, providerName: 'Gemini' } } });
  assert.deepEqual(await linked, { connected: true, providerName: 'Gemini' });
});

test('an aborted request sends its cancel, and a dictation sends its frames and its end', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const controller = new AbortController();
  const chat = wallet.request('chat', { messages: [] }, undefined, controller.signal);
  const { request } = await app.read() as { request: { id: string } };
  controller.abort(new Error('stopped'));
  await assert.rejects(chat, /stopped/);
  assert.deepEqual(await app.read(), { cancel: request.id });

  const session = wallet.dictate!({ language: 'fr-FR' }, () => undefined);
  const dictation = (await app.read() as { request: { id: string; method: string } }).request;
  assert.equal(dictation.method, 'dictate');
  session.sendFrame(Int16Array.from([1, -1]));
  assert.deepEqual(await app.read(), { frame: dictation.id, pcm: 'AQD//w==' });
  const transcript = session.finish();
  assert.deepEqual(await app.read(), { finish: dictation.id });
  await app.reply({ event: { id: dictation.id, kind: 'result', result: { text: 'bonjour' } } });
  assert.equal(await transcript, 'bonjour');
});

test('a frame out of order closes the socket and ends the waiting request as a stopped wallet', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string } };
  // The app's ready frame was its frame 1 and the next is 2.
  await app.reply({ event: { id: request.id, kind: 'text', delta: 'x' } }, 3);
  await assert.rejects(status, (error: WalletRequestError) => error.status === 503 && error.reason === 'interrupted');
  assert.equal(app.socket.closed, true);
});

test('a tampered frame closes the socket', async () => {
  const { app, connection } = await handedOver();
  const wallet = (await connection.connect())!;
  const status = wallet.request('status');
  await app.read();
  app.socket.deliver('AAECAwQFBgcICQoLFQBjZ-5416XiJKOJ1OXn8X6da05cKrA1-ojiVbyeydQQjrFraL3SES0ybszz69mkVNpOskVf3j');
  await assert.rejects(status, WalletRequestError);
  assert.equal(app.socket.closed, true);
});

test('after a reload the page connects again with the session its tab kept', async () => {
  const { app, connection, storage } = await handedOver();
  await connection.connect();
  app.socket.close();
  const reloaded = new LocalConnection({ storage, openSocket: app.openSocket, now: () => 2_000 });
  const wallet = (await reloaded.connect())!;
  const status = wallet.request('status');
  const { request } = await app.read() as { request: { id: string } };
  await app.reply({ event: { id: request.id, kind: 'result', result: { connected: false } } });
  assert.deepEqual(await status, { connected: false });
  assert.equal(app.sockets.length, 2);
});

test('a session no app answered for 5 minutes is forgotten, and a younger one is kept', async () => {
  let now = 1_000;
  const { app, connection, storage } = await handedOver(() => now);
  app.plays = {};
  now += SESSION_LIFETIME_MS;
  assert.equal(await connection.connect(), null);
  assert.notEqual(storage.getItem('tensorpass.localConnection'), null);
  now += 1;
  assert.equal(await connection.connect(), null);
  assert.equal(storage.getItem('tensorpass.localConnection'), null);
});

test('the page connects when it becomes visible and announces the wallet as wallets announce themselves', async () => {
  const { app, connection } = await handedOver();
  app.plays = {};
  const page = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
  });
  connection.watch(page as unknown as Window);
  // The scan watch starts on load finds no app yet.
  assert.equal(await connection.connect(), null);
  app.plays = { [LOCAL_PORTS[0]]: 'greet' };
  const announced = new Promise((resolve) => page.addEventListener('aiwallet:announce', (event) => {
    resolve((event as CustomEvent).detail);
  }));
  page.document.visibilityState = 'visible';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(await announced, connection.provider);
});

test('a tab Chrome froze drops its socket, opens none while frozen, and connects again once resumed', async () => {
  const { app, connection } = await handedOver();
  const page = Object.assign(new EventTarget(), {
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  });
  connection.watch(page as unknown as Window);
  await connection.connect();
  const first = app.socket;
  page.document.visibilityState = 'hidden';
  page.document.dispatchEvent(new Event('visibilitychange'));
  page.document.dispatchEvent(new Event('freeze'));
  assert.equal(first.closed, true);
  // Chrome gives the tab back visible before it resumes it, as Chrome 155 does on Android.
  page.document.visibilityState = 'visible';
  page.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(app.sockets.length, 1);
  const announced = new Promise((resolve) => page.addEventListener('aiwallet:announce', (event) => {
    resolve((event as CustomEvent).detail);
  }));
  page.document.dispatchEvent(new Event('resume'));
  assert.equal(await announced, connection.provider);
  assert.equal(app.sockets.length, 2);
  assert.equal(app.socket.closed, false);
});

test('a page whose browser blocks storage holds no connection', (t) => {
  // Chrome with the site's cookies blocked, and a sandboxed iframe, throw as the page reads its storage.
  const page = Object.assign(new EventTarget(), { crypto: globalThis.crypto, navigator: {} });
  Object.defineProperty(page, 'sessionStorage', {
    get: () => {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    },
  });
  Object.defineProperty(globalThis, 'window', { value: page, configurable: true, writable: true });
  t.after(() => delete (globalThis as Record<string, unknown>).window);
  assert.equal(localConnection(), null);
});
