// The Gemini `generateContent` protocol, as Google's Gen AI SDK and the Vercel AI SDK's `google()`
// models speak it. The path says whether to stream (`:streamGenerateContent`). Streamed answers go
// as plain data events of the same response shape; the last one carries the tool calls, the
// finish reason and the token counts. Gemini may leave tool call ids out: calls then get one in
// order, and each result answers the first open call of its name. A function response carries its images in its
// `parts`, and one with an `error` reads as a failed tool's result. A failure once the stream began is one more data
// event holding the error in Google's shape.
// HONOURED lists the top level fields the reader takes into the request, and IGNORED the fields it leaves out: those
// that change neither the shape nor the content of the answer, and `safetySettings`, which tunes Google's filters with
// a setting the wallet's chat format has no place for. The settings inside `generationConfig` have their own two
// lists, GENERATION_HONOURED with checks of their values, and GENERATION_IGNORED for `seed`, `topK`, the penalties and
// `thinkingConfig`, which the model answers without. Any other field, at the top level or inside `generationConfig`,
// gets a 400 that names it, a field Google adds later too, until someone adds it to one of the lists.

import { instructionsText, textOf } from '../chatContent.ts';
import type {
  ChatMessage, ChatResponse, ContentPart, FinishReason, JsonSchema, ToolCall, ToolDefinition, ToolResultPart, Usage,
} from '../types.ts';
import { toolError } from '../toolError.ts';
import { WalletRequestError } from '../walletProvider.ts';
import type { EventWriter } from './eventStream.ts';
import type { WalletAnswer } from './walletAnswer.ts';
import {
  allowedToolUse, EMPTY_PARAMETERS, filePart, LOGPROBS, objectList, refuseUnlistedFields, toolResultContent,
  unsupported, userContent,
} from './wireProtocol.ts';
import type { AnswerContext, RequestFields, ToolMode, ToolUse, WireProtocol, WireRequest } from './wireProtocol.ts';

interface WirePart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string; displayName?: string };
  fileData?: { mimeType?: string; fileUri: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response?: Record<string, unknown>; parts?: unknown[] };
}

interface WireContent {
  role?: string;
  parts?: WirePart[];
}

interface FunctionDeclaration {
  name: string;
  description?: string;
  parameters?: JsonSchema;
  parametersJsonSchema?: JsonSchema;
}

interface WireTool {
  functionDeclarations?: FunctionDeclaration[];
}

interface GenerateBody {
  contents?: WireContent[];
  systemInstruction?: string | WireContent;
  tools?: WireTool | WireTool[];
  toolConfig?: { functionCallingConfig?: { mode?: string; allowedFunctionNames?: string[] } };
  generationConfig?: {
    maxOutputTokens?: number;
    temperature?: number;
    topP?: number;
    responseLogprobs?: boolean;
    stopSequences?: string[];
    candidateCount?: number;
    responseMimeType?: string;
    responseSchema?: JsonSchema;
    responseJsonSchema?: JsonSchema;
    responseModalities?: string[];
  };
}

// The conversation being read, with the tool calls still waiting for their result.
interface Reading {
  messages: ChatMessage[];
  open: ToolCall[];
  calls: number;
}

const FINISH_REASONS: Record<FinishReason, string> = {
  stop: 'STOP',
  toolCalls: 'STOP',
  length: 'MAX_TOKENS',
  contentFilter: 'SAFETY',
};

const TEXT_MODALITIES = new Set(['TEXT', 'MODALITY_UNSPECIFIED']);

// The fields of the generateContent reference (https://ai.google.dev/api/generate-content) the reader takes. The model
// is named by the path.
const HONOURED = new Set(['contents', 'systemInstruction', 'tools', 'toolConfig', 'generationConfig']);

// The first ones label the request, pick its service tier or say whether Google logs it. `safetySettings` sets how
// strictly Google's filters block an answer: the account's own filters apply.
const IGNORED = new Set(['labels', 'serviceTier', 'store', 'safetySettings']);

const FIELDS: RequestFields = { honoured: HONOURED, ignored: IGNORED };

// The settings of `generationConfig` the reader takes, the answer's type and count with checks of their values.
const GENERATION_HONOURED = new Set([
  'maxOutputTokens', 'temperature', 'topP', 'stopSequences', 'responseLogprobs', 'candidateCount', 'responseMimeType',
  'responseSchema', 'responseJsonSchema', 'responseModalities',
]);

// `seed`, `topK`, the penalties and `thinkingConfig` tune the sampling and the thinking of the model, which answers on
// its account's defaults and on the thinking effort the visitor set in the wallet. `mediaResolution` sets how many
// tokens an image costs, `enableEnhancedCivicAnswers` asks Google's models for fuller answers on elections, and the
// routing settings pick the model on Google's side, as the path's model does.
const GENERATION_IGNORED = new Set([
  'seed', 'topK', 'presencePenalty', 'frequencyPenalty', 'thinkingConfig', 'mediaResolution',
  'enableEnhancedCivicAnswers', 'routingConfig', 'modelSelectionConfig',
]);

const GENERATION_FIELDS: RequestFields = { honoured: GENERATION_HONOURED, ignored: GENERATION_IGNORED };

const TOOL_MODES: Record<string, ToolMode> = { AUTO: 'auto', NONE: 'none', ANY: 'required', VALIDATED: 'auto' };

const GOOGLE_STATUSES: Record<number, string> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  429: 'RESOURCE_EXHAUSTED',
  503: 'UNAVAILABLE',
};

// The bounds Gemini's schema holds as int64, which its JSON, and so the types of Google's Gen AI SDK, write as
// strings, such as `minItems: '1'`. JSON Schema takes them as integers only.
const INT64_BOUNDS = ['minItems', 'maxItems', 'minLength', 'maxLength', 'minProperties', 'maxProperties'];

// Gemini's OpenAPI style schema as JSON Schema: lower case types, `nullable` as a null type, int64 bounds
// as numbers, and no `propertyOrdering`, which other providers refuse. A nullable enum lists null among its
// values too, since JSON Schema checks `enum` apart from `type` and would refuse the null the type allows.
function jsonSchemaOf(schema: JsonSchema): JsonSchema {
  const converted: JsonSchema = { ...schema };
  delete converted.propertyOrdering;
  delete converted.nullable;
  for (const key of INT64_BOUNDS) {
    if (typeof schema[key] === 'string' && /^\d+$/.test(schema[key])) {
      converted[key] = Number(schema[key]);
    }
  }
  if (typeof schema.type === 'string') {
    const type = schema.type.toLowerCase();
    converted.type = schema.nullable ? [type, 'null'] : type;
  }
  if (schema.nullable && Array.isArray(schema.enum) && !schema.enum.includes(null)) {
    converted.enum = [...schema.enum, null];
  }
  if (schema.properties) {
    const properties = Object.entries(schema.properties as Record<string, JsonSchema>);
    converted.properties = Object.fromEntries(properties.map(([name, value]) => [name, jsonSchemaOf(value)]));
  }
  if (schema.items) {
    converted.items = jsonSchemaOf(schema.items as JsonSchema);
  }
  if (Array.isArray(schema.anyOf)) {
    converted.anyOf = (schema.anyOf as JsonSchema[]).map(jsonSchemaOf);
  }
  return converted;
}

// An image, or a PDF or a text file given inline. A file Gemini fetches by its address is an image.
function mediaPart(mimeType: string | undefined, url: string, name?: string): ContentPart {
  if (mimeType?.startsWith('image/')) {
    return { type: 'image', url };
  }
  if (url.startsWith('data:')) {
    return filePart(url, name);
  }
  throw unsupported(`${mimeType ?? 'untyped'} files`);
}

function partOf(part: WirePart): ContentPart {
  if (typeof part.text === 'string') {
    return { type: 'text', text: part.text };
  }
  if (part.inlineData) {
    const { mimeType, data, displayName } = part.inlineData;
    return mediaPart(mimeType, `data:${mimeType};base64,${data}`, displayName);
  }
  if (part.fileData) {
    return mediaPart(part.fileData.mimeType, part.fileData.fileUri);
  }
  throw unsupported(`the ${Object.keys(part).join(', ')} part`);
}

function readModel(reading: Reading, parts: WirePart[]): void {
  const toolCalls: ToolCall[] = parts.filter((part) => part.functionCall).map((part) => {
    const { id, name, args } = part.functionCall!;
    reading.calls += 1;
    return { id: id ?? `call_${reading.calls}`, name, arguments: args ?? {} };
  });
  reading.open.push(...toolCalls);
  const content = textOf(parts.filter((part) => !part.functionCall).map(partOf));
  reading.messages.push({ role: 'assistant', content, ...(toolCalls.length ? { toolCalls } : {}) });
}

function answeredCall(reading: Reading, response: NonNullable<WirePart['functionResponse']>): ToolCall {
  const index = reading.open.findIndex((call) => (response.id ? call.id === response.id : call.name === response.name));
  if (index < 0) {
    throw new WalletRequestError(`A function response answers ${response.name}, which no open call made`, 400);
  }
  return reading.open.splice(index, 1)[0];
}

// A function response as a tool result: its response as JSON, then the images of its `parts`, which hold media
// only (`FunctionResponsePart` in @google/genai). A file there is refused. A response with an `error`, which Gemini
// reads as the call's failure and the Vercel AI SDK's google() models send for a tool that threw, leads with the
// tool error's prefix, as the Anthropic protocol reads `is_error`.
function functionResult(response: NonNullable<WirePart['functionResponse']>): string | ToolResultPart[] {
  const json = JSON.stringify(response.response ?? {});
  const text = response.response?.error ? toolError(json) : json;
  const media = objectList(response.parts, 'parts').map((part) => partOf(part as WirePart));
  return media.length ? toolResultContent([{ type: 'text', text }, ...media]) : text;
}

function readUser(reading: Reading, parts: WirePart[]): void {
  for (const part of parts.filter((candidate) => candidate.functionResponse)) {
    const response = part.functionResponse!;
    const content = functionResult(response);
    const call = answeredCall(reading, response);
    reading.messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content });
  }
  const rest = parts.filter((part) => !part.functionResponse).map(partOf);
  if (rest.length) {
    reading.messages.push({ role: 'user', content: userContent(rest) });
  }
}

// Consecutive model contents are one answer: a chat of Google's Gen AI SDK keeps a streamed answer in its history as
// one content per chunk, so their parts are read as one assistant message rather than one message per piece of text.
// The contents are copied, so the app's body stays as it sent it.
function turns(contents: WireContent[]): WireContent[] {
  const merged: WireContent[] = [];
  for (const content of contents) {
    const last = merged.at(-1);
    if (last?.role === 'model' && content.role === 'model') {
      last.parts = [...objectList(last.parts, 'parts'), ...objectList(content.parts, 'parts')];
    } else {
      merged.push({ ...content });
    }
  }
  return merged;
}

// Thought parts hold the provider's own reasoning, which another account cannot read.
function readMessages(body: GenerateBody): ChatMessage[] {
  const reading: Reading = { messages: [], open: [], calls: 0 };
  const system = typeof body.systemInstruction === 'string'
    ? body.systemInstruction
    : instructionsText(objectList(body.systemInstruction?.parts, 'parts').map(partOf));
  if (system) {
    reading.messages.push({ role: 'system', content: system });
  }
  for (const content of turns(objectList(body.contents, 'contents'))) {
    const parts = objectList(content.parts, 'parts').filter((part) => !part.thought);
    if (content.role === 'model') {
      readModel(reading, parts);
    } else {
      readUser(reading, parts);
    }
  }
  return reading.messages;
}

function readTools(tools: GenerateBody['tools']): ToolDefinition[] | undefined {
  if (!tools) {
    return undefined;
  }
  return objectList([tools].flat(), 'tools').flatMap((tool) => {
    if (!tool.functionDeclarations) {
      throw unsupported(`the ${Object.keys(tool).join(', ')} tool`);
    }
    const declarations = objectList(tool.functionDeclarations, 'functionDeclarations');
    return declarations.map(({ name, description = '', parameters, parametersJsonSchema }) => ({
      name,
      description,
      inputSchema: parametersJsonSchema ?? (parameters ? jsonSchemaOf(parameters) : EMPTY_PARAMETERS),
    }));
  });
}

// `allowedFunctionNames` names the functions the model may call, in the calling mode.
function readToolUse(body: GenerateBody): ToolUse {
  const tools = readTools(body.tools);
  const calling = body.toolConfig?.functionCallingConfig;
  const mode = calling?.mode ? TOOL_MODES[calling.mode] : undefined;
  const names = calling?.allowedFunctionNames ?? [];
  return names.length ? allowedToolUse(tools, mode, names) : { tools, toolChoice: mode };
}

// The types of answer the wallet asks every account for: text, and JSON with or without a schema. Gemini also
// answers with one value of an enum (text/x.enum), which no other protocol asks for. Without its schema the model
// would answer in free text and the app could not tell, so it is refused; the same enum in a JSON schema is taken.
const ANSWER_TYPES = new Set(['text/plain', 'application/json']);

// The single check of a request's fields: the generation settings the wallet cannot honour, each refused with a 400
// where the answer would come back without what it asks, then the fields no list holds. The checks of a value come
// first, since their message says what to ask instead.
function refuseUntakenConfig(raw: Record<string, unknown>): void {
  const generation = (raw as GenerateBody).generationConfig ?? {};
  if (generation.responseLogprobs) {
    throw unsupported(LOGPROBS);
  }
  if ((generation.candidateCount ?? 1) > 1) {
    throw unsupported('several candidates per request');
  }
  // The wallet answers in text: an image or audio answer would come back as text, without its data.
  const media = generation.responseModalities?.find((modality) => !TEXT_MODALITIES.has(modality));
  if (media) {
    throw unsupported(`answers in ${media.toLowerCase()}; ask for TEXT only`);
  }
  const mimeType = generation.responseMimeType;
  if (mimeType && !ANSWER_TYPES.has(mimeType)) {
    throw unsupported(`answers of type ${mimeType}; ask for application/json with a schema instead`);
  }
  refuseUnlistedFields(raw, FIELDS);
  refuseUnlistedFields(generation as Record<string, unknown>, GENERATION_FIELDS, 'generationConfig');
}

function read(raw: Record<string, unknown>, url: URL): WireRequest {
  refuseUntakenConfig(raw);
  const body = raw as GenerateBody;
  const generation = body.generationConfig ?? {};
  const { responseJsonSchema, responseSchema } = generation;
  const schema = responseJsonSchema ?? (responseSchema ? jsonSchemaOf(responseSchema) : undefined);
  const json = generation.responseMimeType === 'application/json';
  const { tools, toolChoice } = readToolUse(body);
  return {
    request: {
      messages: readMessages(body),
      tools,
      options: {
        maxTokens: generation.maxOutputTokens,
        temperature: generation.temperature,
        topP: generation.topP,
        stop: generation.stopSequences,
        toolChoice,
        responseFormat: json ? { type: 'json', schema } : undefined,
      },
    },
    stream: /:streamGenerateContent$/i.test(url.pathname),
  };
}

function usageMetadata(usage: Usage | undefined) {
  if (!usage) {
    return undefined;
  }
  return {
    promptTokenCount: usage.inputTokens,
    candidatesTokenCount: usage.outputTokens,
    totalTokenCount: usage.inputTokens + usage.outputTokens,
    cachedContentTokenCount: usage.cachedInputTokens,
  };
}

function callParts(calls: ToolCall[] = []): WirePart[] {
  return calls.map((call) => ({ functionCall: { id: call.id, name: call.name, args: call.arguments } }));
}

function chunk(context: AnswerContext, model: string, parts: WirePart[], response?: ChatResponse) {
  const finish = response ? { finishReason: FINISH_REASONS[response.finishReason] } : {};
  return {
    candidates: [{ content: { role: 'model', parts }, index: 0, ...finish }],
    usageMetadata: usageMetadata(response?.usage),
    modelVersion: model,
    responseId: context.id,
  };
}

// The last event never has empty parts: Google's Gen AI SDK takes a chunk with no part for an invalid answer, and a
// chat of that SDK then keeps an empty turn in its history in place of the whole answer streamed before it.
async function stream(answer: WalletAnswer, write: EventWriter, context: AnswerContext): Promise<void> {
  const { model } = await answer.started;
  for await (const text of answer.texts()) {
    write.send(chunk(context, model, [{ text }]));
  }
  const response = await answer.result;
  const calls = callParts(response.message.toolCalls);
  write.send(chunk(context, response.model, calls.length ? calls : [{ text: '' }], response));
}

function body(response: ChatResponse, context: AnswerContext) {
  const { content, toolCalls } = response.message;
  const parts = [...(content ? [{ text: content }] : []), ...callParts(toolCalls)];
  return chunk(context, response.model, parts, response);
}

function errorBody(error: WalletRequestError) {
  return { error: { code: error.status, message: error.message, status: GOOGLE_STATUSES[error.status] ?? 'INTERNAL' } };
}

// A failure once the stream began is one more event of it, in the error's own shape, which Google's Gen AI SDK
// raises as the error of its status. Without it the stream broke, and the SDK had neither status nor message.
export const geminiContents: WireProtocol = {
  read, stream, body, error: errorBody,
  streamError: (error) => ({ data: errorBody(error) }),
};
