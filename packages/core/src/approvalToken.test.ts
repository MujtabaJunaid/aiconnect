// The one time approval token: the round trip, the canonical hash of its arguments, and every refusal a tool's
// endpoint must make before a write.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  ApprovalTokenError, hashArguments, issueApprovalToken, MemoryApprovalTokenStore, verifyApprovalToken,
} from './approvalToken.ts';
import type {
  ApprovalClaims, ApprovalRefusal, ApprovalTarget, ApprovalTokenKey, ApprovalTokenStore, ApprovalVerifierOptions,
} from './approvalToken.ts';

const KEY = 'a key only the site server holds';
const OTHER_KEY = 'the key another site holds';
const NOW = 1_800_000_000_000;

const target = (over: Partial<ApprovalTarget> = {}): ApprovalTarget => ({
  toolName: 'place_order',
  arguments: { isbn: '9780141036144', quantity: 2 },
  visitorId: 'visitor-42',
  ...over,
});
const claims = (over: Partial<ApprovalClaims> = {}): ApprovalClaims => ({
  ...target(), expiresAt: NOW + 60_000, ...over,
});
const verifier = (over: Partial<ApprovalVerifierOptions> = {}): ApprovalVerifierOptions => ({
  key: KEY, store: new MemoryApprovalTokenStore(), now: () => NOW, ...over,
});
const refuses = async (reason: ApprovalRefusal, work: Promise<unknown>): Promise<void> => {
  await assert.rejects(work, (error: unknown) => error instanceof ApprovalTokenError && error.reason === reason);
};

// A payload signed as the issuer signs it, for the cases a site's own issuer would never write.
const JTI = 'A'.repeat(22);
const signed = (payload: unknown, key: ApprovalTokenKey = KEY): string => {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `v1.${data}.${createHmac('sha256', key).update(`v1.${data}`).digest('base64url')}`;
};
// The older signing scheme, over the payload alone, which must no longer be accepted.
const signedOverData = (payload: unknown): string => {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `v1.${data}.${createHmac('sha256', KEY).update(data).digest('base64url')}`;
};

test('a token issued after a check verifies once and binds the call it approved', async () => {
  const token = issueApprovalToken(claims(), KEY);
  const options = verifier();
  const approved = await verifyApprovalToken(token, target(), options);
  assert.deepEqual(approved, {
    toolName: 'place_order',
    argumentsHash: hashArguments(target().arguments),
    visitorId: 'visitor-42',
    expiresAt: NOW + 60_000,
  });
  await refuses('replayed', verifyApprovalToken(token, target(), options));
});

test('the arguments hash reads object keys in any order at every depth, but keeps array order', async () => {
  const first = { customer: { id: '7', tiers: ['gold', 'new'] }, items: [{ sku: 'a', quantity: 1 }] };
  const reordered = { items: [{ quantity: 1, sku: 'a' }], customer: { tiers: ['gold', 'new'], id: '7' } };
  assert.equal(hashArguments(first), hashArguments(reordered));
  const token = issueApprovalToken(claims({ arguments: first }), KEY);
  const approved = await verifyApprovalToken(token, target({ arguments: reordered }), verifier());
  assert.equal(approved.toolName, 'place_order');
  const reorderedArray = { ...first, customer: { id: '7', tiers: ['new', 'gold'] } };
  await refuses('arguments', verifyApprovalToken(token, target({ arguments: reorderedArray }), verifier()));
  const changed = { ...first, items: [{ sku: 'b', quantity: 1 }] };
  await refuses('arguments', verifyApprovalToken(token, target({ arguments: changed }), verifier()));
});

test('a token signed with another key, or with a changed payload, is refused', async () => {
  const token = issueApprovalToken(claims(), KEY);
  await refuses('signature', verifyApprovalToken(token, target(), verifier({ key: OTHER_KEY })));
  const [prefix, data, signature] = token.split('.');
  const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  await refuses('signature', verifyApprovalToken(`${prefix}.${data}.${flipped}`, target(), verifier()));
  // A truncated signature is no longer canonical base64url, so it is malformed before any key is used.
  await refuses('malformed', verifyApprovalToken(`${prefix}.${data}.${signature.slice(0, -1)}`, target(), verifier()));
  // A changed payload keeps the old signature instead of being signed again with the site's key.
  const changedData = Buffer.from(JSON.stringify({ v: 1, tool: 'place_order', args: hashArguments(target().arguments),
    visitor: 'visitor-42', exp: NOW + 120_000 })).toString('base64url');
  await refuses('signature', verifyApprovalToken(`${prefix}.${changedData}.${signature}`, target(), verifier()));
});

test('a token that is not a whole signed payload is refused before its bindings are read', async () => {
  for (const token of ['', 'v1', 'v1.data', 'v1.data.sig.more', 'v2.data.sig', 'v1.data.sig=']) {
    await refuses('malformed', verifyApprovalToken(token, target(), verifier()));
  }
  // Well formed base64url with a signature that is not 32 bytes is a bad signature, not a broken token.
  await refuses('signature', verifyApprovalToken('v1.data.sig', target(), verifier()));
  const valid = { v: 1, tool: 'place_order', args: hashArguments(target().arguments), visitor: 'visitor-42',
    exp: NOW + 60_000, jti: JTI };
  for (const payload of [
    { ...valid, v: 2 },
    { ...valid, tool: '' },
    { ...valid, args: 'not-a-hash' },
    { ...valid, visitor: '' },
    { ...valid, exp: 'later' },
    { ...valid, jti: '' },
    { ...valid, jti: 'short' },
    { ...valid, jti: 'not/base64!' },
    { ...valid, jti: undefined },
    { ...valid, extra: 1 },
  ]) {
    await refuses('malformed', verifyApprovalToken(signed(payload), target(), verifier()));
  }
});

test('a signature over the payload without its version prefix is refused', async () => {
  const payload = { v: 1, tool: 'place_order', args: hashArguments(target().arguments), visitor: 'visitor-42',
    exp: NOW + 60_000, jti: JTI };
  await refuses('signature', verifyApprovalToken(signedOverData(payload), target(), verifier()));
});

test('oversized or non-base64url segments are malformed before the key is used', async () => {
  const [, data, signature] = issueApprovalToken(claims(), KEY).split('.');
  await refuses('malformed', verifyApprovalToken(`v1.${'!'.repeat(10)}.${signature}`, target(), verifier()));
  await refuses('malformed', verifyApprovalToken(`v1.${data}.!!!`, target(), verifier()));
  await refuses('malformed', verifyApprovalToken(`v1.${'A'.repeat(9000)}.${signature}`, target(), verifier()));
  await refuses('malformed', verifyApprovalToken(`v1.${data}.${'A'.repeat(9000)}`, target(), verifier()));
});

test('a token for another tool, other arguments or another visitor is refused and not spent', async () => {
  const token = issueApprovalToken(claims(), KEY);
  const options = verifier();
  await refuses('tool', verifyApprovalToken(token, target({ toolName: 'delete_account' }), options));
  await refuses('visitor', verifyApprovalToken(token, target({ visitorId: 'visitor-7' }), options));
  await refuses('arguments', verifyApprovalToken(token, target({ arguments: { isbn: 'x', quantity: 2 } }), options));
  assert.equal((await verifyApprovalToken(token, target(), options)).visitorId, 'visitor-42');
});

test('a token is good just before its expiry and refused at and after it', async () => {
  const expiry = NOW + 1000;
  const token = issueApprovalToken(claims({ expiresAt: expiry }), KEY);
  const approved = await verifyApprovalToken(token, target(), verifier({ now: () => expiry - 1 }));
  assert.equal(approved.expiresAt, expiry);
  await refuses('expired', verifyApprovalToken(token, target(), verifier({ now: () => expiry })));
  await refuses('expired', verifyApprovalToken(token, target(), verifier({ now: () => expiry + 1 })));
  const alreadyGone = issueApprovalToken(claims({ expiresAt: NOW }), KEY);
  await refuses('expired', verifyApprovalToken(alreadyGone, target(), verifier()));
});

test('one token cannot be spent by two verifiers that share a store', async () => {
  const store = new MemoryApprovalTokenStore();
  const token = issueApprovalToken(claims(), KEY);
  await verifyApprovalToken(token, target(), verifier({ store }));
  await refuses('replayed', verifyApprovalToken(token, target(), verifier({ store })));
});

test('two identical calls approved in the same millisecond give independently spendable tokens', async () => {
  const first = issueApprovalToken(claims(), KEY);
  const second = issueApprovalToken(claims(), KEY);
  assert.notEqual(first, second);
  assert.notEqual(first.split('.')[1], second.split('.')[1]);
  const options = verifier();
  const one = await verifyApprovalToken(first, target(), options);
  const two = await verifyApprovalToken(second, target(), options);
  assert.equal(one.visitorId, two.visitorId);
  await refuses('replayed', verifyApprovalToken(first, target(), options));
  await refuses('replayed', verifyApprovalToken(second, target(), options));
});

test('the replay store is given the token\'s signed jti as its id', async () => {
  const taken: string[] = [];
  const store: ApprovalTokenStore = {
    consume: async (id) => {
      taken.push(id);
      return taken.length === 1;
    },
  };
  const token = issueApprovalToken(claims(), KEY);
  await verifyApprovalToken(token, target(), verifier({ store }));
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { jti: string };
  assert.equal(taken.length, 1);
  assert.equal(taken[0], payload.jti);
});

test('a synthetic clock ages the verifier and its store together', async () => {
  let clock = NOW;
  const store = new MemoryApprovalTokenStore({ now: () => clock });
  const options = verifier({ now: () => clock, store });
  const token = issueApprovalToken(claims({ expiresAt: NOW + 100 }), KEY);
  assert.equal((await verifyApprovalToken(token, target(), options)).visitorId, 'visitor-42');
  clock += 101;
  store.prune();
  assert.equal(store.size, 0);
  await refuses('expired', verifyApprovalToken(token, target(), options));
});

test('issuing refuses an empty key, an unbound claim or arguments JSON cannot carry', () => {
  assert.throws(() => issueApprovalToken(claims(), ''), /key/);
  assert.throws(() => issueApprovalToken(claims({ toolName: '' }), KEY), /tool/);
  assert.throws(() => issueApprovalToken(claims({ visitorId: '' }), KEY), /visitor/);
  assert.throws(() => issueApprovalToken(claims({ expiresAt: 0 }), KEY), /expiry/);
  assert.throws(() => issueApprovalToken(claims({ arguments: { at: new Date() } }), KEY));
  assert.throws(() => issueApprovalToken(claims({ arguments: { quantity: Number.NaN } }), KEY));
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.throws(() => hashArguments(circular));
  const sparse: number[] = new Array(3);
  sparse[0] = 1;
  sparse[2] = 3;
  assert.throws(() => hashArguments(sparse), /value JSON cannot carry/);
  assert.throws(() => hashArguments([1, undefined, 3]), /value JSON cannot carry/);
  assert.throws(() => issueApprovalToken(claims({ arguments: sparse }), KEY));
  assert.equal(typeof hashArguments([1, 2, 3]), 'string');
});
