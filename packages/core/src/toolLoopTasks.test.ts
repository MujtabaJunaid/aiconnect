// The conversation loop and the calls an earlier run left without a result (toolLoop.ts, toolLoopCalls.ts): the loop
// passes the model's call id on every call; a conversation whose last answer holds calls with no result asks the
// source's `resume` for each; a call the source holds passes the approval gate, as any call does, and gets its result
// from the source, running no tool, and a declined one has its task cancelled; a call the source holds nothing for,
// and every call of a source without `resume`, gets the interrupted result with no card and no run.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationApproval } from './approval/approvalGate.ts';
import { createApprovalMemory } from './approval/approvalMemory.ts';
import { runConversation } from './toolLoop.ts';
import type {
  AssistantMessage, ChatMessage, ChatRequest, ProviderSession, ToolCall, ToolCallOptions, ToolResumeOptions,
  ToolSource,
} from './types.ts';

const INTERRUPTED = 'Tool error: This action was interrupted. Its outcome is unknown; check before doing it again.';
const ORDER = { name: 'place_order', description: 'Places an order', inputSchema: { type: 'object' } };
const CALL: ToolCall = { id: 'c1', name: 'place_order', arguments: { sku: 'A1' } };

// A session that gives its answers in turn, then 'Done.', and keeps every request.
function sessionAnswering(...answers: AssistantMessage[]) {
  const requests: ChatRequest[] = [];
  const session: ProviderSession = {
    providerId: 'p',
    model: 'm',
    chat: async (request) => {
      requests.push(request);
      const message: AssistantMessage = answers[requests.length - 1] ?? { role: 'assistant', content: 'Done.' };
      return { message, finishReason: message.toolCalls?.length ? 'toolCalls' : 'stop', model: 'm' };
    },
  };
  return { session, requests };
}

// A source that keeps what each call and each resume received, and that holds the calls of `held` with no `resume`
// at all when `held` is left out.
function shop(held?: string[]) {
  const calls: ToolCallOptions[] = [];
  const resumed: [string, string, ToolResumeOptions][] = [];
  const tools: ToolSource = {
    listTools: async () => [ORDER],
    callTool: async (_name, _args, options = {}) => {
      calls.push(options);
      return 'Order placed';
    },
    ...(held && {
      resume: (name: string, callId: string, options: ToolResumeOptions = {}) => {
        resumed.push([name, callId, options]);
        return held.includes(callId) ? Promise.resolve('Order 7 placed') : null;
      },
    }),
  };
  return { tools, calls, resumed };
}

// The visitor's cards, each answered `answer`.
function cards(answer: 'approve' | 'decline') {
  const shown: unknown[] = [];
  const approval: ConversationApproval = { policy: { mode: 'ask' }, memory: createApprovalMemory(),
    ask: async (request) => {
      shown.push(request);
      return answer;
    } };
  return { approval, shown };
}

// What an earlier page left: the question and the answer whose call has no result.
const left: ChatMessage[] = [
  { role: 'user', content: 'Order A1' }, { role: 'assistant', content: '', toolCalls: [CALL] },
];

const toolResults = (request: ChatRequest) => request.messages.filter(({ role }) => role === 'tool')
  .map(({ content }) => String(content));

test('every call carries the model\'s call id', async () => {
  const { tools, calls } = shop();
  const { session } = sessionAnswering({ role: 'assistant', content: '', toolCalls: [CALL] });
  await runConversation({ session, tools, messages: [{ role: 'user', content: 'Order A1' }] });
  assert.deepEqual(calls.map(({ callId }) => callId), ['c1']);
});

test('a call left without a result passes the gate, and the source resumes it without running the tool', async () => {
  const { tools, calls, resumed } = shop(['c1']);
  const { approval, shown } = cards('approve');
  const { session, requests } = sessionAnswering({ role: 'assistant', content: 'Order 7 is placed.' });
  const added = await runConversation({ session, tools, approval, messages: left });
  assert.equal(shown.length, 1, 'the resumed call shows its card');
  assert.deepEqual(resumed.map(([name, callId]) => [name, callId]), [['place_order', 'c1']]);
  assert.deepEqual(calls, []);
  assert.match(toolResults(requests[0])[0], /Order 7 placed/);
  assert.deepEqual(added.map(({ role }) => role), ['tool', 'assistant']);
});

test('a resumed call the visitor declines has its task cancelled with a Stop and reads the refusal', async () => {
  const { tools, calls, resumed } = shop(['c1']);
  const { approval } = cards('decline');
  const { session, requests } = sessionAnswering({ role: 'assistant', content: 'I left the order.' });
  await runConversation({ session, tools, approval, messages: left });
  assert.deepEqual(calls, []);
  const reason: unknown = resumed[0][2].signal?.reason;
  assert.equal(reason instanceof DOMException && reason.name, 'AbortError');
  assert.doesNotMatch(toolResults(requests[0])[0], /Order 7 placed/);
});

test('a call the source holds nothing for gets the interrupted result, with no card and no run', async () => {
  const { tools, calls, resumed } = shop([]);
  const { approval, shown } = cards('approve');
  const { session, requests } = sessionAnswering({ role: 'assistant', content: 'I will check order A1.' });
  await runConversation({ session, tools, approval, messages: left });
  assert.deepEqual({ asked: resumed.length, runs: calls.length, cards: shown.length }, { asked: 1, runs: 0, cards: 0 });
  assert.deepEqual(toolResults(requests[0]), [INTERRUPTED]);
});

test('a source without resume leaves the call to the interrupted result, with no card and no run', async () => {
  const { tools, calls } = shop();
  const { approval, shown } = cards('approve');
  const { session, requests } = sessionAnswering({ role: 'assistant', content: 'I will check order A1.' });
  await runConversation({ session, tools, approval, messages: left });
  assert.deepEqual({ runs: calls.length, cards: shown.length }, { runs: 0, cards: 0 });
  assert.deepEqual(toolResults(requests[0]), [INTERRUPTED]);
});
