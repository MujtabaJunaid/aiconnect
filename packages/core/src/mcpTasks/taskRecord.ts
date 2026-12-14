// The tasks an `McpToolSource` started, by the id of the model's call, so a page that loads again finds the task of a
// call whose result never came (`resume`). Each entry holds the task id alone, under a key that names the server and
// the call: `aiconnect:mcp-task:<server address>:<call id>`. The record lives in the tab's sessionStorage, where the
// chat keeps its conversation, so it lasts as long as that conversation and no other site reads it. A page with no
// such storage, as a background worker or a server render, keeps it in memory for the page's life. An entry goes once
// its task ended.

const KEY_PREFIX = 'aiconnect:mcp-task:';

function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

// The tab's storage, read from the page's window, or null where there is none or the browser blocks it.
function tabStorage(): Storage | null {
  return attempt(() => (globalThis as { window?: Window }).window?.sessionStorage ?? null);
}

export class TaskRecord {
  private readonly server: string;
  private readonly memory = new Map<string, string>();

  constructor(server: string) {
    this.server = server;
  }

  private key(callId: string): string {
    return `${KEY_PREFIX}${this.server}:${callId}`;
  }

  get(callId: string): string | null {
    const key = this.key(callId);
    return attempt(() => tabStorage()?.getItem(key) ?? null) ?? this.memory.get(key) ?? null;
  }

  set(callId: string, taskId: string): void {
    const key = this.key(callId);
    this.memory.set(key, taskId);
    attempt(() => tabStorage()?.setItem(key, taskId));
  }

  delete(callId: string): void {
    const key = this.key(callId);
    this.memory.delete(key);
    attempt(() => tabStorage()?.removeItem(key));
  }
}
