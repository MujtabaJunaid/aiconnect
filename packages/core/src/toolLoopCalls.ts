// The calls the conversation loop runs (toolLoop.ts): a call the model asked for once it passed the approval gate, a
// call the visitor allowed anyway after the Auto classifier blocked it, and a call an earlier run left without a
// result, whose result the source gives through `resume` without running the tool. A tool's result is kept as the
// model reads it, with its images drawn again when the model reads them and their stand in otherwise.

import { noteApproval } from './approval/approvalMemory.ts';
import { INTERRUPTED, toolError } from './toolError.ts';
import type { ConversationRun } from './toolLoop.ts';
import { drawnToolResult, hasImages, toolResultStandIn } from './toolResults.ts';
import type { ChatMessage, ToolCall, ToolMessage, ToolResultPart, ToolSource } from './types.ts';
import { untilStopped } from './untilStopped.ts';

// Added to the id of a blocked call the visitor allowed anyway, for the second time it reaches the model.
const ALLOWED_SUFFIX = '_allowed';

// The tool's result as the conversation keeps it: its images drawn again when the model reads them, and their stand
// in otherwise. A result whose images none could be drawn reads as the stand in of the whole result, one JSON
// document, as for a model that reads no images.
async function keptResult(result: string | ToolResultPart[], images: boolean): Promise<string | ToolResultPart[]> {
  const drawn = images ? await drawnToolResult(result) : result;
  return images && hasImages(drawn) ? drawn : toolResultStandIn(result);
}

// How a call runs: with the approval token of a call the visitor's factor confirmed, or as the wait for the result of
// a call an earlier run left without one (`resumed`), which the source's `resume` already started.
interface CallRun {
  approvalToken?: string;
  resumed?: Promise<string | ToolResultPart[]>;
}

// A call an earlier run left without a result, which the source holds: the wait for its result, and the controller
// that stops that wait with the visitor's Stop, which cancels its task, should the visitor decline the call.
export interface ResumedWait {
  waited: Promise<string | ToolResultPart[]>;
  decline: AbortController;
}

// Asks the source for each call an earlier run left without a result. A call the source holds nothing for gets null,
// at once, and no request was sent.
export function resumeWaiting(tools: ToolSource, calls: ToolCall[], run: ConversationRun):
  Map<string, ResumedWait | null> {
  const images = run.options.toolImages === true;
  return new Map(calls.map((call) => {
    const decline = new AbortController();
    const signal = run.signal ? AbortSignal.any([run.signal, decline.signal]) : decline.signal;
    const waited = tools.resume?.(call.name, call.id, { signal, images }) ?? null;
    waited?.catch(() => {});
    return [call.id, waited && { waited, decline }];
  }));
}

// The interrupted result of a call, which the model reads as an action whose outcome is unknown.
export function interruptedResultOf(call: ToolCall): ToolMessage {
  return { role: 'tool', toolCallId: call.id, name: call.name, content: INTERRUPTED };
}

// The calls of the conversation's last answer that have no result: the messages end with that answer and the results
// it has.
export function waitingCalls(messages: ChatMessage[]): ToolCall[] {
  const last = messages.findLastIndex((message) => message.role !== 'tool');
  const answer = messages[last];
  if (answer?.role !== 'assistant' || !answer.toolCalls?.length) {
    return [];
  }
  const results = messages.slice(last + 1);
  const answered = new Set(results.map((message) => (message.role === 'tool' ? message.toolCallId : '')));
  return answer.toolCalls.filter((call) => !answered.has(call.id));
}

// Runs one call with the run's signal and the call's id, under which a source that runs it as a task records the task.
// A failing tool answers the model with a tool error, while a stopped run ends the conversation, so Stop does not wait
// for a tool that hangs.
export async function runToolCall(tools: ToolSource, call: ToolCall, run: ConversationRun,
  { approvalToken, resumed }: CallRun = {}): Promise<ToolMessage> {
  const { options: hooks, signal } = run;
  const images = hooks.toolImages === true;
  hooks.onToolCall?.(call);
  let content: string | ToolResultPart[];
  try {
    const callOptions = { signal, images, callId: call.id, ...(approvalToken ? { approvalToken } : {}) };
    const result = await untilStopped(resumed ?? tools.callTool(call.name, call.arguments, callOptions), signal);
    content = await untilStopped(keptResult(result, images), signal);
  } catch (error) {
    signal?.throwIfAborted();
    content = toolError(error instanceof Error ? error.message : String(error));
  }
  hooks.onToolResult?.(call, toolResultStandIn(content));
  return { role: 'tool', toolCallId: call.id, name: call.name, content };
}

// The call a safety check blocked and the visitor allowed anyway, run once with the arguments the visitor saw. The
// conversation already holds the block under the call's id, so the run adds the call again under an id of its own,
// which providers require to be unique, while the interface's hooks see the call it showed.
export async function runAllowedCall(run: ConversationRun, tools: ToolSource, call: ToolCall): Promise<void> {
  const sent = { ...call, id: `${call.id}${ALLOWED_SUFFIX}` };
  run.added.push({ role: 'assistant', content: '', toolCalls: [sent] });
  run.watch?.toolCalled();
  const result = await runToolCall(tools, call, run);
  run.options.guard?.remember([result]);
  run.added.push({ ...result, toolCallId: sent.id });
  if (run.approvalMemory) {
    noteApproval(run.approvalMemory);
  }
}
