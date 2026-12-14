// The second factor and the second person in the hook (U9): a card at the factor's step takes a code, checks it while
// it shows no buttons, and runs the call with the site's token; a wrong code leaves the call declined with the site's
// reason; an answer the step did not offer declines the call with no check; a call handed to a second person keeps
// its card with the ticket, which the chat follows once rendered, so the card shows the second person's approval with
// the result, a refusal, the visitor's withdrawal or the expiry.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatRequest, ChatResponse, CosignOutcome, CosignTicket, ProviderSession, ToolCall, ToolCallOptions,
  ToolSource } from '@tensorpass/aiconnect';
import type { ApprovalPolicy } from '@tensorpass/aiconnect/approval';
import type { ChatTurn } from './useAiChat.ts';
import { cells, connect, runCleanups, useAiChat } from './chatHook.testing.ts';

// Loaded after the hook's stand-ins, as useAiChat.ts loads it: a static import would link it to React itself.
const { followTicket } = await import('./cosignWatch.ts');

const REFUND: ToolCall = { id: 'r1', name: 'refund_order', arguments: { order: 7 } };
const DELETE: ToolCall = { id: 'd1', name: 'delete_order', arguments: { order: 7 } };

// A session that asks for `call` at the first question, then answers in text.
function callingSession(call: ToolCall) {
  const requests: ChatRequest[] = [];
  const session: ProviderSession = {
    providerId: 'aiwallet', model: 'm',
    chat: async (request): Promise<ChatResponse> => {
      requests.push(request);
      if (requests.length === 1) {
        const message = { role: 'assistant' as const, content: '', toolCalls: [call] };
        return { message, finishReason: 'toolCalls', model: 'm' };
      }
      request.onText?.('Done.');
      return { message: { role: 'assistant', content: 'Done.' }, finishReason: 'stop', model: 'm' };
    },
  };
  return { session, requests };
}

function shop() {
  const ran: { name: string; token?: string }[] = [];
  const tools: ToolSource = {
    listTools: async () => [
      { name: 'refund_order', title: 'Refund an order', description: 'Refund', inputSchema: {} },
      { name: 'delete_order', title: 'Delete an order', description: 'Delete', inputSchema: {} },
    ],
    callTool: async (name, _args, options?: ToolCallOptions) => {
      ran.push({ name, token: options?.approvalToken });
      return `${name} done`;
    },
  };
  return { tools, ran };
}

const turns = () => cells.values[5] as ChatTurn[];

async function until(ready: () => boolean) {
  for (let tries = 0; tries < 500 && !ready(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

// Starts the hook's next render, as React does after a state change.
function nextRender() {
  runCleanups();
  cells.cursor = 0;
  cells.effects = [];
}

// Runs the effects of the render that just ended.
function runEffects() {
  for (const effect of cells.effects.splice(0)) {
    const cleanup = effect();
    if (typeof cleanup === 'function') {
      cells.cleanups.push(cleanup as () => void);
    }
  }
}

const codeSite = (): Pick<ApprovalPolicy, 'factor' | 'verifyAction'> => ({
  factor: 'code',
  verifyAction: async ({ code, call }) => {
    if (code !== '123456') {
      throw new Error('That code is not right.');
    }
    return `token-for-${call.id}`;
  },
});

test('a card at the factor\'s step checks the code with no buttons, then runs the call with the token', async () => {
  const { tools, ran } = shop();
  connect(callingSession(REFUND).session);
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const site = codeSite();
  const verifyAction: ApprovalPolicy['verifyAction'] = async (request) => {
    await held;
    return site.verifyAction!(request);
  };
  const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool: 'refund_order', effect: 'verify' }], factor: 'code',
    verifyAction };
  const chat = useAiChat({ system: 'You run a shop.', tools, approval: policy });
  const sent = chat.send('Refund order 7');
  await until(() => Boolean(turns().at(-1)?.tools[0]?.decide));
  const waiting = turns()[0].tools[0];
  assert.equal(waiting.approval?.step, 'verify');
  assert.equal(waiting.approval?.factor, 'code');
  waiting.decide?.({ code: '123456' });
  assert.equal(turns()[0].tools[0].approval?.checking, true);
  assert.equal(turns()[0].tools[0].decide, undefined);
  release();
  await sent;
  assert.equal(turns()[0].tools[0].approval?.status, 'approved');
  assert.equal(turns()[0].tools[0].approval?.checking, undefined);
  assert.deepEqual(ran, [{ name: 'refund_order', token: 'token-for-r1' }]);
});

test('a wrong code leaves the call declined with the site\'s reason, and runs nothing', async () => {
  const { tools, ran } = shop();
  connect(callingSession(REFUND).session);
  const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool: 'refund_order', effect: 'verify' }], ...codeSite() };
  const chat = useAiChat({ system: 'You run a shop.', tools, approval: policy });
  const sent = chat.send('Refund order 7');
  await until(() => Boolean(turns().at(-1)?.tools[0]?.decide));
  turns()[0].tools[0].decide?.({ code: '000000' });
  await sent;
  const { approval } = turns()[0].tools[0];
  assert.equal(approval?.status, 'declined');
  assert.equal(approval?.reason, 'That code is not right.');
  assert.deepEqual(ran, []);
});

test('an answer the factor\'s step did not offer settles the card declined at once, and checks no factor', async () => {
  const { tools, ran } = shop();
  connect(callingSession(REFUND).session);
  const checked: string[] = [];
  const site = codeSite();
  const verifyAction: ApprovalPolicy['verifyAction'] = async (request) => {
    checked.push(request.call.id);
    return site.verifyAction!(request);
  };
  const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool: 'refund_order', effect: 'verify' }], factor: 'code',
    verifyAction };
  const chat = useAiChat({ system: 'You run a shop.', tools, approval: policy });
  const sent = chat.send('Refund order 7');
  await until(() => Boolean(turns().at(-1)?.tools[0]?.decide));
  turns()[0].tools[0].decide?.('approve');
  assert.equal(turns()[0].tools[0].approval?.checking, undefined);
  await sent;
  assert.equal(turns()[0].tools[0].approval?.status, 'declined');
  assert.deepEqual(checked, []);
  assert.deepEqual(ran, []);
});

// A site whose second person decides when the test says, and which notes each withdrawal.
function cosignSite() {
  const withdrawn: string[] = [];
  let decide: (outcome: CosignOutcome) => void = () => undefined;
  const policy: ApprovalPolicy = {
    mode: 'trust', rules: [{ tool: 'delete_order', effect: 'cosign' }],
    requestCosign: async () => ({ id: 'c1', approver: 'Dana' }),
    cosignOutcome: (_ticket, signal) => new Promise((resolve) => {
      decide = resolve;
      signal.addEventListener('abort', () => resolve({ status: 'expired' }), { once: true });
    }),
    withdrawCosign: async (ticket) => {
      withdrawn.push(ticket.id);
    },
  };
  return { policy, withdrawn, decide: (outcome: CosignOutcome) => decide(outcome) };
}

test('a call handed to a second person keeps its card, and shows the approval with the result once rendered',
  async () => {
    const { tools, ran } = shop();
    const site = cosignSite();
    connect(callingSession(DELETE).session);
    const chat = useAiChat({ system: 'You run a shop.', tools, approval: site.policy });
    await chat.send('Delete order 7');
    const { approval } = turns()[0].tools[0];
    assert.equal(approval?.status, 'cosigning');
    const asked = { id: approval?.ticket?.id, approver: approval?.ticket?.approver };
    assert.deepEqual(asked, { id: 'c1', approver: 'Dana' });
    nextRender();
    useAiChat({ system: 'You run a shop.', tools, approval: site.policy });
    runEffects();
    assert.equal(typeof turns()[0].tools[0].withdraw, 'function');
    site.decide({ status: 'approved', result: 'Order 7 was deleted.' });
    await until(() => turns()[0].tools[0].approval?.status === 'cosigned');
    assert.equal(turns()[0].tools[0].approval?.result, 'Order 7 was deleted.');
    assert.equal(turns()[0].tools[0].withdraw, undefined);
    assert.deepEqual(ran, []);
    runCleanups();
  });

test('the visitor withdraws a request, and the site hears it', async () => {
  const { tools } = shop();
  const site = cosignSite();
  connect(callingSession(DELETE).session);
  await useAiChat({ system: 'You run a shop.', tools, approval: site.policy }).send('Delete order 7');
  nextRender();
  useAiChat({ system: 'You run a shop.', tools, approval: site.policy });
  runEffects();
  turns()[0].tools[0].withdraw?.();
  await until(() => turns()[0].tools[0].approval?.status === 'withdrawn');
  assert.deepEqual(site.withdrawn, ['c1']);
  runCleanups();
});

test('a ticket settles as refused, or expires at its time when the second person never answers', async (context) => {
  const ticket = (expiresAt: number): CosignTicket => ({ id: 'c9', approver: 'Dana', expiresAt });
  const turnOf = (expiresAt: number): ChatTurn[] => [{ question: 'Delete', answer: '', tools: [{
    call: DELETE, result: null, approval: { status: 'cosigning', ticket: ticket(expiresAt) },
  }] }];
  const run = (expiresAt: number, outcome: Promise<CosignOutcome>) => {
    let state = turnOf(expiresAt);
    const setTurns = (change: ChatTurn[] | ((current: ChatTurn[]) => ChatTurn[])) => {
      state = typeof change === 'function' ? change(state) : change;
    };
    followTicket({ ticket: ticket(expiresAt), policy: { cosignOutcome: () => outcome }, setTurns,
      controller: new AbortController() });
    return () => state[0].tools[0].approval?.status;
  };

  const refused = run(Date.now() + 60_000, Promise.resolve({ status: 'refused' }));
  await until(() => refused() === 'refused');
  assert.equal(refused(), 'refused');

  assert.equal(run(Date.now() - 1, new Promise(() => undefined))(), 'expired');

  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000 });
  const later = run(1_000 + 30 * 24 * 60 * 60_000, new Promise(() => undefined));
  context.mock.timers.tick(2_147_483_647);
  assert.equal(later(), 'cosigning');
  context.mock.timers.tick(30 * 24 * 60 * 60_000 - 2_147_483_647);
  assert.equal(later(), 'expired');
});
