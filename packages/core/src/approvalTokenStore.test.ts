// The store a verifier spends token ids in: a token cannot be taken twice, not even by calls that arrive together,
// and an id is forgotten once its token can no longer be used.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryApprovalTokenStore } from './approvalTokenStore.ts';

test('an id can be taken once, and ids do not block one another', async () => {
  const store = new MemoryApprovalTokenStore();
  const expiry = Date.now() + 60_000;
  assert.equal(await store.consume('one', expiry), true);
  assert.equal(await store.consume('one', expiry), false);
  assert.equal(await store.consume('two', expiry), true);
  assert.equal(store.size, 2);
  store.dispose();
});

test('concurrent takes of one id let exactly one through', async () => {
  const store = new MemoryApprovalTokenStore();
  const attempts = Array.from({ length: 32 }, () => store.consume('same', Date.now() + 60_000));
  const results = await Promise.all(attempts);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(store.size, 1);
  store.dispose();
});

test('an id is available again once its token has expired', async () => {
  const store = new MemoryApprovalTokenStore();
  assert.equal(await store.consume('short', Date.now() - 1), true);
  store.prune();
  assert.equal(store.size, 0);
  assert.equal(await store.consume('short', Date.now() + 60_000), true);
  store.dispose();
});

test('the timer forgets an id when its token expires', async () => {
  const store = new MemoryApprovalTokenStore();
  await store.consume('brief', Date.now() + 15);
  assert.equal(store.size, 1);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(store.size, 0);
  store.dispose();
});

test('an expiry beyond a timer\'s range is held just the same', async () => {
  const store = new MemoryApprovalTokenStore();
  const far = Date.now() + 3_600_000_000;
  assert.equal(await store.consume('far', far), true);
  assert.equal(await store.consume('far', far), false);
  assert.equal(store.size, 1);
  store.dispose();
});

test('dispose empties the store for a shutdown or a test teardown', async () => {
  const store = new MemoryApprovalTokenStore();
  await store.consume('one', Date.now() + 60_000);
  store.dispose();
  assert.equal(store.size, 0);
  assert.equal(await store.consume('one', Date.now() + 60_000), true);
  store.dispose();
});

test('an injected clock, and not the wall clock, drives the cleanup timers', async () => {
  let clock = 1000;
  const store = new MemoryApprovalTokenStore({ now: () => clock });
  assert.equal(await store.consume('one', clock + 50), true);
  // The token is already in the past for Date.now, but still in the future for the store's clock.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(store.size, 1);
  clock += 51;
  store.prune();
  assert.equal(store.size, 0);
  store.dispose();
});
