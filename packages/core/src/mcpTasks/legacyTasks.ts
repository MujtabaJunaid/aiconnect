// A tool call to a server of the 2025-11-25 revision that runs tools as tasks (taskShapes.ts): the server says so in
// its `tasks.requests.tools.call` capability, and each tool whether it may (`optional`) or must (`required`) run as one
// in `execution.taskSupport`. The client asks for a task with the call's `task` field, and the server answers with the
// task in place of the result. The result then comes through `tasks/result`, one request the server answers once the
// task ended. That request is not bound by the client's 60 seconds, since the task works on with no word sent: it
// lasts as long as the server keeps the task, from the moment the client received it. An error of `tasks/result` is
// the tool's failure only when the task failed: the client reads the task once, and a task the server no longer knows,
// as a server with sessions forgets the tasks of a session that ended, leaves the outcome unknown. The visitor's Stop
// sends `tasks/cancel`.

import { ProtocolError } from '@modelcontextprotocol/client';
import type { Client, RequestOptions, StandardSchemaV1 } from '@modelcontextprotocol/client';
import { createdLegacyTask, isCallToolResult, readTask, stoppedByVisitor } from './taskShapes.ts';
import type { CallOutcome, TaskState, ToolCallParams } from './taskShapes.ts';

// The longest delay a timer of the browser or Node takes, about 24.8 days. A task kept with no time to live is
// awaited that long, which the visitor's Stop or the page's end comes well before.
const LONGEST_WAIT_MS = 2_147_483_647;

// A result the client takes as the server sent it, the task or the tool's own result, which the functions of
// taskShapes.ts then read.
const ANY_RESULT: StandardSchemaV1<unknown, Record<string, unknown>> = {
  '~standard': {
    version: 1,
    vendor: 'aiconnect',
    validate: (value) => (typeof value === 'object' && value !== null
      ? { value: value as Record<string, unknown> }
      : { issues: [{ message: 'Expected an object' }] }),
  },
};

// Whether the server runs `tool` as a task when the client asks: its capability, and the tool's own support.
export function runsAsTask(client: Client, support: string | undefined): boolean {
  const tasks = client.getServerCapabilities()?.tasks as { requests?: { tools?: { call?: unknown } } } | undefined;
  return tasks?.requests?.tools?.call !== undefined && (support === 'optional' || support === 'required');
}

function cancelLegacyTask(client: Client, taskId: string): void {
  client.request({ method: 'tasks/cancel', params: { taskId } }, ANY_RESULT).catch(() => {});
}

// What an error of `tasks/result` means: the failure of a task the server says failed, or an unknown outcome.
async function failureOf(client: Client, taskId: string, error: ProtocolError): Promise<CallOutcome> {
  try {
    const task = readTask(await client.request({ method: 'tasks/get', params: { taskId } }, ANY_RESULT));
    return task?.status === 'failed' ? { error: error.message } : null;
  } catch {
    return null;
  }
}

// The result of the task, as `tasks/result` gives it, or the outcome of a task that failed or that the server no
// longer knows. A wait that ends with no answer leaves the outcome unknown (null), since the task may have acted. The
// visitor's Stop cancels the task, and a page that leaves stops waiting.
export async function legacyResult(client: Client, task: TaskState,
  signal: AbortSignal | undefined): Promise<CallOutcome> {
  try {
    const timeout = task.ttlMs === null ? LONGEST_WAIT_MS : Math.min(LONGEST_WAIT_MS, task.ttlMs);
    const options: RequestOptions = { signal, timeout };
    const result = await client.request({ method: 'tasks/result', params: { taskId: task.taskId } }, ANY_RESULT,
      options);
    return isCallToolResult(result) ? { result } : null;
  } catch (error) {
    if (signal?.aborted) {
      if (stoppedByVisitor(signal)) {
        cancelLegacyTask(client, task.taskId);
      }
      throw error;
    }
    return error instanceof ProtocolError ? failureOf(client, task.taskId, error) : null;
  }
}

// Sends the call with a request for a task. The server answers with the task, or with the result at once.
export async function startTask(client: Client, params: ToolCallParams,
  options: RequestOptions): Promise<{ task: TaskState } | CallOutcome> {
  const answer = await client.request({ method: 'tools/call', params: { ...params, task: {} } }, ANY_RESULT, options);
  const task = createdLegacyTask(answer);
  if (task) {
    return { task };
  }
  return isCallToolResult(answer) ? { result: answer } : null;
}
