// A failed tool's result as the model reads it: the failure's words after one fixed prefix. The chat format has no
// flag for a failed result, so without the prefix the model reads the failure as the tool's answer. The
// conversation loop, McpToolSource, and the Anthropic and Gemini protocols write it, and the modules read it to show
// that a tool failed.

const PREFIX = 'Tool error: ';

export function toolError(message: string): string {
  return `${PREFIX}${message}`;
}

export function isToolError(result: string): boolean {
  return result.startsWith(PREFIX);
}

// The result of a tool call whose answer never came, the words of the React package's kept conversation (#508): the
// tool may have acted, so the model checks before doing it again. The core keeps it to itself: McpToolSource gives it
// to a call that went silent or whose task it lost, and the conversation loop to a resumed call no source waits for.
export const INTERRUPTED = toolError(
  'This action was interrupted. Its outcome is unknown; check before doing it again.',
);
