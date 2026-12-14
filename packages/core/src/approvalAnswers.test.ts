// Every answer a card can receive, read fail closed (approval/approvalPolicy.ts readApprovalAnswer). Only the answers
// a card offers run its call: `approve` and `approveKind` on a card of the mode, `verify` on a passkey's factor step,
// and a text code on a code's factor step. Every other value declines it, as `decline` does: any other type, an
// unknown or miscased text, an answer of the other step, `approveKind` on a card that offers no such button, and an
// `ask` that throws or rejects. A declined factor card never reaches the site's check of the factor.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationApproval } from './approval/approvalGate.ts';
import { DECLINED } from './approval/approvalGate.ts';
import { createApprovalMemory } from './approval/approvalMemory.ts';
import type { ApprovalPolicy, ApprovalRequest } from './approval/approvalPolicy.ts';
import type { VerifyRequest } from './approval/secondFactor.ts';
import { runConversation } from './toolLoop.ts';
import type { ChatMessage, ChatRequest, ProviderSession, ToolCall, ToolSource } from './types.ts';

type Card = 'mode' | 'rule' | 'passkey' | 'code';

const ORDER: ToolCall = { id: 'o1', name: 'place_order', arguments: { title: 'Piranesi' } };
const CODE = '123456';

// The policy that shows each kind of card for the order.
function policyOf(card: Card, checked: VerifyRequest[]): ApprovalPolicy {
  if (card === 'mode') {
    return { mode: 'ask' };
  }
  if (card === 'rule') {
    return { mode: 'trust', rules: [{ tool: 'place_order', effect: 'ask' }] };
  }
  const verifyAction = async (request: VerifyRequest) => {
    checked.push(request);
    return 'token';
  };
  return { mode: 'trust', rules: [{ tool: 'place_order', effect: 'verify' }], factor: card, verifyAction };
}

function playedSession() {
  const requests: ChatRequest[] = [];
  const replies: ChatMessage[] = [
    { role: 'assistant', content: '', toolCalls: [ORDER] },
    { role: 'assistant', content: 'Done.' },
  ];
  const session: ProviderSession = {
    providerId: 'test', model: 'test',
    chat: async (request) => {
      requests.push(request);
      const message = replies.shift() as ChatMessage & { role: 'assistant' };
      return { message, finishReason: message.toolCalls?.length ? 'toolCalls' : 'stop', model: 'm' };
    },
  };
  return { session, requests };
}

function bookshop() {
  const ran: string[] = [];
  const tools: ToolSource = {
    listTools: async () => [{ name: 'place_order', description: 'Order a book', inputSchema: {} }],
    callTool: async (name) => {
      ran.push(name);
      return `${name} done`;
    },
  };
  return { tools, ran };
}

// One card answered by `answer`, which returns what the site's `ask` returns, or throws as it throws.
async function answerCard(card: Card, answer: () => unknown) {
  const { tools, ran } = bookshop();
  const { session, requests } = playedSession();
  const checked: VerifyRequest[] = [];
  const cards: ApprovalRequest[] = [];
  const updates: string[] = [];
  const approval: ConversationApproval = {
    policy: policyOf(card, checked),
    memory: createApprovalMemory(),
    ask: ((request: ApprovalRequest) => {
      cards.push(request);
      return answer();
    }) as ConversationApproval['ask'],
    onUpdate: (_call, update) => updates.push(update.status),
  };
  await runConversation({ session, tools, messages: [{ role: 'user', content: 'Order it' }], approval });
  return { ran, cards, updates, checked, read: requests[1].messages.at(-1)?.content, memory: approval.memory! };
}

const resolves = (value: unknown) => () => Promise.resolve(value);

const RUNS: { card: Card; label: string; answer: () => unknown }[] = [
  { card: 'mode', label: '\'approve\'', answer: resolves('approve') },
  { card: 'mode', label: '\'approveKind\'', answer: resolves('approveKind') },
  { card: 'passkey', label: '\'verify\'', answer: resolves('verify') },
  { card: 'code', label: '{ code: \'123456\' }', answer: resolves({ code: CODE }) },
];

const DECLINES: { card: Card; label: string; answer: () => unknown }[] = [
  { card: 'mode', label: '\'decline\'', answer: resolves('decline') },
  { card: 'mode', label: 'false', answer: resolves(false) },
  { card: 'mode', label: 'true', answer: resolves(true) },
  { card: 'mode', label: 'null', answer: resolves(null) },
  { card: 'mode', label: 'undefined', answer: resolves(undefined) },
  { card: 'mode', label: 'an empty text', answer: resolves('') },
  { card: 'mode', label: '0', answer: resolves(0) },
  { card: 'mode', label: '1', answer: resolves(1) },
  { card: 'mode', label: 'NaN', answer: resolves(Number.NaN) },
  { card: 'mode', label: '\'deny\'', answer: resolves('deny') },
  { card: 'mode', label: '\'reject\'', answer: resolves('reject') },
  { card: 'mode', label: '\'cancel\'', answer: resolves('cancel') },
  { card: 'mode', label: '\'yes\'', answer: resolves('yes') },
  { card: 'mode', label: '\'Approve\'', answer: resolves('Approve') },
  { card: 'mode', label: '\'APPROVE\'', answer: resolves('APPROVE') },
  { card: 'mode', label: '\' approve\'', answer: resolves(' approve') },
  { card: 'mode', label: '\'approve \'', answer: resolves('approve ') },
  { card: 'mode', label: '\'verify\' on a card of the mode', answer: resolves('verify') },
  { card: 'mode', label: 'a code on a card of the mode', answer: resolves({ code: CODE }) },
  { card: 'mode', label: '[\'approve\']', answer: resolves(['approve']) },
  { card: 'mode', label: '{ answer: \'approve\' }', answer: resolves({ answer: 'approve' }) },
  { card: 'mode', label: 'a String object', answer: resolves(new String('approve')) },
  { card: 'mode', label: 'an object whose text is approve', answer: resolves({ toString: () => 'approve' }) },
  { card: 'mode', label: 'a symbol', answer: resolves(Symbol('approve')) },
  { card: 'mode', label: 'a function', answer: resolves(() => 'approve') },
  { card: 'mode', label: 'an ask that rejects', answer: () => Promise.reject(new Error('dialog closed')) },
  { card: 'mode', label: 'an ask that throws', answer: () => { throw new Error('no dialog'); } },
  { card: 'mode', label: 'an ask that returns no promise', answer: () => undefined },
  { card: 'rule', label: '\'approveKind\' on a card that does not offer it', answer: resolves('approveKind') },
  { card: 'passkey', label: '\'approve\' at the factor\'s step', answer: resolves('approve') },
  { card: 'passkey', label: '\'approveKind\' at the factor\'s step', answer: resolves('approveKind') },
  { card: 'passkey', label: '\'Verify\'', answer: resolves('Verify') },
  { card: 'passkey', label: 'a code on a passkey\'s step', answer: resolves({ code: CODE }) },
  { card: 'passkey', label: 'undefined at the factor\'s step', answer: resolves(undefined) },
  { card: 'passkey', label: 'a factor card that rejects', answer: () => Promise.reject(new Error('closed')) },
  { card: 'code', label: '\'verify\' on a code\'s step', answer: resolves('verify') },
  { card: 'code', label: 'a code that is a number', answer: resolves({ code: 123456 }) },
  { card: 'code', label: 'a code that is null', answer: resolves({ code: null }) },
  { card: 'code', label: 'a code in a list', answer: resolves({ code: [CODE] }) },
  { card: 'code', label: 'an empty object', answer: resolves({}) },
  { card: 'code', label: '{ pin }', answer: resolves({ pin: CODE }) },
  { card: 'code', label: 'the code as bare text', answer: resolves(CODE) },
];

test('the four answers a card offers run its call', async () => {
  for (const { card, label, answer } of RUNS) {
    const { ran, updates, checked, read } = await answerCard(card, answer);
    assert.deepEqual(ran, ['place_order'], label);
    assert.deepEqual(updates, ['approved'], label);
    assert.equal(read, 'place_order done', label);
    assert.equal(checked.length, card === 'passkey' || card === 'code' ? 1 : 0, label);
  }
});

test('every other answer declines the call, checks no factor and remembers no kind', async () => {
  assert.ok(DECLINES.length >= 12);
  for (const { card, label, answer } of DECLINES) {
    const { ran, cards, updates, checked, read, memory } = await answerCard(card, answer);
    assert.equal(cards.length, 1, label);
    assert.deepEqual(ran, [], label);
    assert.deepEqual(updates, ['declined'], label);
    assert.equal(read, DECLINED, label);
    assert.deepEqual(checked, [], label);
    assert.equal(memory.approvedKinds.size, 0, label);
  }
});

test('the code the factor checks is the text the card counted', async () => {
  const { checked } = await answerCard('code', resolves({ code: CODE, extra: 'kept out' }));
  assert.equal(checked[0].code, CODE);
});

test('an ask that rejects once the visitor stopped ends the conversation with Stop\'s reason', async () => {
  const { tools, ran } = bookshop();
  const { session } = playedSession();
  const stop = new AbortController();
  const approval: ConversationApproval = {
    policy: { mode: 'ask' },
    ask: () => {
      stop.abort(new DOMException('Stopped', 'AbortError'));
      return Promise.reject(new Error('dialog closed'));
    },
  };
  await assert.rejects(runConversation({
    session, tools, messages: [{ role: 'user', content: 'Order it' }], approval, signal: stop.signal,
  }), { name: 'AbortError' });
  assert.deepEqual(ran, []);
});
