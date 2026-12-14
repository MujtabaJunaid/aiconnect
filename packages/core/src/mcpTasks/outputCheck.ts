// The check of a tool's result against the `outputSchema` its catalog gives, for the results that do not come
// through `Client.callTool`: a task's result, and an answer on the task channel (taskChannel.ts). The MCP client
// checks an ordinary call's result with its JSON Schema validator, so `McpToolSource` gives the client one validator
// and checks these results with the same one, under the client's rules and in its words: a tool with an output schema
// that returns no structured content, or structured content the schema refuses, fails with a `ProtocolError`, and a
// result marked as an error is not checked.

import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/client';
import type { CallToolResult, jsonSchemaValidator, Tool } from '@modelcontextprotocol/client';

export class OutputCheck {
  private readonly validator: jsonSchemaValidator;
  private readonly schemas = new Map<string, Tool['outputSchema']>();

  constructor(validator: jsonSchemaValidator) {
    this.validator = validator;
  }

  // The output schemas of the catalog just read, which replace the ones before.
  remember(tools: Tool[]): void {
    this.schemas.clear();
    for (const tool of tools) {
      this.schemas.set(tool.name, tool.outputSchema);
    }
  }

  // Throws as `Client.callTool` does when the result of the tool `name` does not hold to its output schema.
  check(name: string, result: CallToolResult): void {
    const schema = this.schemas.get(name);
    if (!schema || result.isError) {
      return;
    }
    if (result.structuredContent === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidRequest,
        `Tool ${name} has an output schema but did not return structured content`);
    }
    const checked = this.validator.getValidator(schema)(result.structuredContent);
    if (!checked.valid) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams,
        `Structured content does not match the tool's output schema: ${checked.errorMessage}`);
    }
  }
}
