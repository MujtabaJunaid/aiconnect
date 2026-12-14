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
