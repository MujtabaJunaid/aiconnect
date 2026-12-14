// The wallet over the app's socket: an event of a kind the page does not know leaves its request waiting for the
// result, and a closed socket still ends it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalWallet } from './localWallet.ts';

// A wallet whose socket is always open, and the id of the request it sent last.
function openWallet(): { wallet: LocalWallet; lastId: () => string } {
  const sent: { request?: { id: string } }[] = [];
  const wallet = new LocalWallet({
    open: async () => true,
    send: (message) => {
      sent.push(message);
      return true;
    },
  });
  const lastId = () => sent.findLast((message) => message.request)?.request?.id ?? '';
  return { wallet, lastId };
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
