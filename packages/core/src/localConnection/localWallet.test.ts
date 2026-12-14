// The wallet over the app's socket: an event of a kind the page does not know leaves its request waiting for the
// result, and a closed socket still ends it. On a socket whose app declared `liveness: 1`, a request fails 60
// seconds after the app's last event, an app that sends `alive` every 15 seconds keeps a request that waits for
// minutes, and the page that wakes gives each request its whole window again (requestLiveness.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalWallet } from './localWallet.ts';

// A wallet whose socket is always open, what it sent, the id of the request it sent last and how often it closed
// the socket.
function openWallet() {
  const sent: { request?: { id: string }; cancel?: string }[] = [];
  let closes = 0;
  const wallet = new LocalWallet({
    open: async () => true,
    send: (message) => {
      sent.push(message);
      return true;
    },
    close: () => {
      closes += 1;
    },
  });
  const lastId = () => sent.findLast((message) => message.request)?.request?.id ?? '';
  return { wallet, sent, lastId, closes: () => closes };
}

// A wallet on a socket whose app declared the liveness events, with the chat it sent and whether it settled.
async function chatOnLiveSocket() {
  const opened = openWallet();
  opened.wallet.connected(true);
  const events: unknown[] = [];
  let settled = false;
  const answer = opened.wallet.provider.request('chat', {}, (event) => events.push(event));
  answer.then(() => undefined, () => undefined).finally(() => {
    settled = true;
  });
  await new Promise(setImmediate);
  const id = opened.lastId();
  const event = (kind: string, more: object = {}) => opened.wallet.receive({ event: { id, kind, ...more } });
  return { ...opened, id, answer, events, event, settled: async () => {
    await new Promise(setImmediate);
    return settled;
  } };
}

// Whether the request settled by the time the queued work ran.
async function stateOf(answer: Promise<unknown>): Promise<string> {
  const state = answer.then(() => 'resolved', () => 'rejected');
  return Promise.race([state, new Promise<string>((done) => setTimeout(() => done('pending'), 20))]);
}

test('an event of a kind the page does not know leaves the request waiting for its result', async () => {
  const { wallet, lastId } = openWallet();
  const answer = wallet.provider.request('chat', {});
  await new Promise((done) => setTimeout(done, 0));
  wallet.receive({ event: { id: lastId(), kind: 'usage', tokens: 12 } });
  wallet.receive({ event: { id: lastId(), kind: 'result', result: { text: 'Hi!' } } });
  // Read through stateOf, so a request left waiting fails the test instead of hanging the run.
  assert.equal(await stateOf(answer), 'resolved');
  assert.deepEqual(await answer, { text: 'Hi!' });
});

test('a closed socket ends a request that got an event of a kind the page does not know', async () => {
  const { wallet, lastId } = openWallet();
  const answer = wallet.provider.request('chat', {});
  await new Promise((done) => setTimeout(done, 0));
  wallet.receive({ event: { id: lastId(), kind: 'usage', tokens: 12 } });
  wallet.disconnected();
  assert.equal(await stateOf(answer), 'rejected');
  await assert.rejects(answer, { code: 'wallet_stopped' });
});

test('a request whose app sent alive and then stopped fails 60 seconds after its last event', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { answer, event, settled, sent, id, closes } = await chatOnLiveSocket();
  event('alive');
  t.mock.timers.tick(30_000);
  event('alive');
  t.mock.timers.tick(59_999);
  assert.equal(await settled(), false);
  t.mock.timers.tick(1);
  await assert.rejects(answer, { status: 503, reason: 'interrupted', code: 'wallet_stopped' });
  assert.deepEqual(sent.at(-1), { cancel: id });
  // No event of any request came in that last window, so the socket closes for the next request to scan again.
  assert.equal(closes(), 1);
});

test('an app that sends alive every 15 seconds while it thinks for 3 minutes keeps the request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { answer, event, settled, events } = await chatOnLiveSocket();
  event('alive');
  for (let second = 15; second <= 180; second += 15) {
    t.mock.timers.tick(15_000);
    event('alive');
  }
  assert.equal(await settled(), false);
  event('start', { providerName: 'Claude', model: 'claude-sonnet-4-5' });
  event('text', { delta: 'Piranesi.' });
  event('result', { result: { text: 'Piranesi.' } });
  assert.deepEqual(await answer, { text: 'Piranesi.' });
  // The site's listener receives the answer's events and none of the keepalives.
  assert.deepEqual(events.map((one) => (one as { kind: string }).kind), ['start', 'text']);
});

test('a page that wakes gives each request its whole window again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { wallet, answer, event, settled, closes } = await chatOnLiveSocket();
  t.mock.timers.tick(9_000);
  wallet.awake();
  t.mock.timers.tick(9_000);
  assert.equal(await settled(), false);
  event('alive');
  t.mock.timers.tick(50_000);
  wallet.awake();
  t.mock.timers.tick(59_999);
  assert.equal(await settled(), false);
  t.mock.timers.tick(1);
  await assert.rejects(answer, { code: 'wallet_stopped' });
  assert.equal(closes(), 1);
});

test('a request on a socket whose app declared no liveness waits in silence for its result', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { wallet, lastId } = openWallet();
  wallet.connected(false);
  const answer = wallet.provider.request('chat', {});
  await new Promise(setImmediate);
  t.mock.timers.tick(30 * 60_000);
  wallet.receive({ event: { id: lastId(), kind: 'result', result: { text: 'Hi!' } } });
  assert.deepEqual(await answer, { text: 'Hi!' });
});
