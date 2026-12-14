// Unit tests of the Gemini `generateContent` request as the wallet reads it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletRequestError } from '../walletProvider.ts';
import { geminiContents } from './geminiContents.ts';

const URL_GENERATE = new URL('https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent');
const QUESTION = [{ role: 'user', parts: [{ text: 'Find me a book' }] }];

test('a nullable enum keeps null among its values, so the null its type allows passes', () => {
  const { request } = geminiContents.read({
    contents: QUESTION,
    tools: [{ functionDeclarations: [{
      name: 'search',
      parameters: {
        type: 'OBJECT',
        properties: {
          size: { type: 'STRING', nullable: true, enum: ['S', 'M'] },
          genre: { type: 'STRING', enum: ['novel', 'poetry'] },
        },
      },
    }] }],
  }, URL_GENERATE);
  const properties = request.tools?.[0].inputSchema.properties as Record<string, unknown>;
  assert.deepEqual(properties.size, { type: ['string', 'null'], enum: ['S', 'M', null] });
  assert.deepEqual(properties.genre, { type: 'string', enum: ['novel', 'poetry'] });
});

test('the int64 bounds Google\'s Gen AI SDK writes as strings become the integers JSON Schema takes', () => {
  const { request } = geminiContents.read({
    contents: QUESTION,
    tools: [{ functionDeclarations: [{
      name: 'search',
      parameters: {
        type: 'OBJECT',
        minProperties: '1',
        maxProperties: '2',
        properties: {
          moods: { type: 'ARRAY', items: { type: 'STRING', minLength: '3' }, minItems: '1', maxItems: '3' },
          title: { type: 'STRING', minLength: '2', maxLength: '80' },
          pages: { type: 'INTEGER', minimum: 1 },
        },
      },
    }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: { type: 'ARRAY', items: { type: 'STRING' }, maxItems: '5' },
    },
  }, URL_GENERATE);
  const schema = request.tools?.[0].inputSchema as Record<string, unknown>;
  assert.equal(schema.minProperties, 1);
  assert.equal(schema.maxProperties, 2);
  const properties = schema.properties as Record<string, unknown>;
  assert.deepEqual(properties.moods, {
    type: 'array', items: { type: 'string', minLength: 3 }, minItems: 1, maxItems: 3,
  });
  assert.deepEqual(properties.title, { type: 'string', minLength: 2, maxLength: 80 });
  assert.deepEqual(properties.pages, { type: 'integer', minimum: 1 });
  const format = request.options?.responseFormat;
  assert.deepEqual(format?.schema, { type: 'array', items: { type: 'string' }, maxItems: 5 });
});

test('allowedFunctionNames offers the model only the functions it names', () => {
  const tools = [{ functionDeclarations: [{ name: 'search' }, { name: 'reserve' }, { name: 'cancel' }] }];
  const read = (functionCallingConfig: Record<string, unknown>) => geminiContents.read(
    { contents: QUESTION, tools, toolConfig: { functionCallingConfig } },
    URL_GENERATE,
  ).request;

  const several = read({ mode: 'ANY', allowedFunctionNames: ['search', 'reserve'] });
  assert.deepEqual(several.tools?.map((tool) => tool.name), ['search', 'reserve']);
  assert.equal(several.options?.toolChoice, 'required');

  const one = read({ mode: 'ANY', allowedFunctionNames: ['cancel'] });
  assert.deepEqual(one.tools?.map((tool) => tool.name), ['cancel']);
  assert.deepEqual(one.options?.toolChoice, { name: 'cancel' });

  const all = read({ mode: 'AUTO' });
  assert.deepEqual(all.tools?.map((tool) => tool.name), ['search', 'reserve', 'cancel']);
});

test('an allowed function name the request does not declare is refused with a 400 that names it', () => {
  const tools = [{ functionDeclarations: [{ name: 'search' }] }];
  for (const mode of ['ANY', 'AUTO']) {
    const toolConfig = { functionCallingConfig: { mode, allowedFunctionNames: ['reserve'] } };
    assert.throws(() => geminiContents.read({ contents: QUESTION, tools, toolConfig }, URL_GENERATE), {
      status: 400, message: 'The allowed tools name reserve, which the request does not declare',
    });
  }
});

test('a request for logprobs is refused with a 400, since the answer would come back without them', () => {
  const generationConfig = { responseLogprobs: true, logprobs: 3 };
  assert.throws(() => geminiContents.read({ contents: QUESTION, generationConfig }, URL_GENERATE), {
    status: 400, message: 'AI Wallet does not take logprobs: its answers carry no token likelihoods',
  });
  const read = geminiContents.read({ contents: QUESTION, generationConfig: { responseLogprobs: false } }, URL_GENERATE);
  assert.deepEqual(read.request.messages, [{ role: 'user', content: 'Find me a book' }]);
});

test('an enum answer is refused with a 400, since the model would answer in free text without its schema', () => {
  const generationConfig = (responseMimeType?: string) => ({
    responseMimeType, responseSchema: { type: 'STRING', enum: ['positive', 'negative', 'neutral'] },
  });
  const read = (mimeType?: string) => geminiContents.read(
    { contents: QUESTION, generationConfig: generationConfig(mimeType) }, URL_GENERATE,
  ).request.options?.responseFormat;
  assert.throws(() => read('text/x.enum'), {
    status: 400,
    message: 'AI Wallet does not take answers of type text/x.enum; ask for application/json with a schema instead',
  });
  assert.deepEqual(read('application/json'), {
    type: 'json', schema: { type: 'string', enum: ['positive', 'negative', 'neutral'] },
  });
  assert.equal(read('text/plain'), undefined);
});

test('a cache stored by Google is refused, since the model would answer without its contents', () => {
  const cached = { contents: QUESTION, cachedContent: 'cachedContents/abc' };
  assert.throws(() => geminiContents.read(cached, URL_GENERATE), {
    status: 400, message: 'AI Wallet does not take the field cachedContent',
  });
});

test('a setting of generationConfig no list holds is refused with a 400 naming it, and an ignored one passes', () => {
  const read = (generationConfig: Record<string, unknown>) => geminiContents.read(
    { contents: QUESTION, generationConfig }, URL_GENERATE,
  ).request.options;
  assert.throws(() => read({ logprobs: 3 }), {
    status: 400, message: 'AI Wallet does not take the field generationConfig.logprobs',
  });
  assert.throws(() => read({ speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } }), {
    status: 400, message: 'AI Wallet does not take the field generationConfig.speechConfig',
  });
  const options = read({ temperature: 0.4, seed: 7, topK: 40, thinkingConfig: { thinkingBudget: 1024 } });
  assert.equal(options?.temperature, 0.4);
});

test('a function response carries the images of its parts after its response, and refuses a file there', () => {
  const contents = [
    ...QUESTION,
    { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'cover', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'cover', response: { title: 'Dune' } } }] },
  ];
  const tools = [{ functionDeclarations: [{ name: 'cover' }] }];
  const answered = geminiContents.read({ contents, tools }, URL_GENERATE).request;
  assert.deepEqual(answered.messages.at(-1), {
    role: 'tool', toolCallId: 'c1', name: 'cover', content: '{"title":"Dune"}',
  });
  const responseWith = (parts: unknown[]) => ({
    role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'cover', response: {}, parts } }],
  });
  contents[2] = responseWith([{ inlineData: { mimeType: 'image/png', data: 'iVBO', displayName: 'cover.png' } }]);
  assert.deepEqual(geminiContents.read({ contents, tools }, URL_GENERATE).request.messages.at(-1), {
    role: 'tool', toolCallId: 'c1', name: 'cover',
    content: [{ type: 'text', text: '{}' }, { type: 'image', url: 'data:image/png;base64,iVBO' }],
  });
  contents[2] = responseWith([{ inlineData: { mimeType: 'application/pdf', data: 'JVBERi0' } }]);
  assert.throws(() => geminiContents.read({ contents, tools }, URL_GENERATE), {
    status: 400, message: 'AI Wallet does not take files inside tool results',
  });
});

test('a function response with an error reads as a failed tool\'s result, as Gemini reads its error key', () => {
  const resultOf = (functionResponse: Record<string, unknown>) => geminiContents.read({
    contents: [
      ...QUESTION,
      { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'cover', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'cover', ...functionResponse } }] },
    ],
  }, URL_GENERATE).request.messages.at(-1)?.content;
  assert.equal(resultOf({ response: { name: 'cover', error: 'No such cover' } }),
    'Tool error: {"name":"cover","error":"No such cover"}');
  // Google's Gen AI SDK sends an MCP tool's failed result as the error.
  const failure = { error: { content: [{ type: 'text', text: 'No such cover' }], isError: true } };
  assert.equal(resultOf({ response: failure }), `Tool error: ${JSON.stringify(failure)}`);
  for (const error of [null, '', false]) {
    assert.equal(resultOf({ response: { title: 'Dune', error } }), JSON.stringify({ title: 'Dune', error }));
  }
  const image = { inlineData: { mimeType: 'image/png', data: 'iVBO' } };
  assert.deepEqual(resultOf({ response: { error: 'Blurred' }, parts: [image] }), [
    { type: 'text', text: 'Tool error: {"error":"Blurred"}' }, { type: 'image', url: 'data:image/png;base64,iVBO' },
  ]);
});

test('an image or audio answer is refused with a 400, since the wallet answers in text only', () => {
  for (const modality of ['IMAGE', 'AUDIO']) {
    const generationConfig = { responseModalities: ['TEXT', modality] };
    assert.throws(() => geminiContents.read({ contents: QUESTION, generationConfig }, URL_GENERATE), {
      status: 400, message: `AI Wallet does not take answers in ${modality.toLowerCase()}; ask for TEXT only`,
    });
  }
  const generationConfig = { responseModalities: ['TEXT'] };
  const read = geminiContents.read({ contents: QUESTION, generationConfig }, URL_GENERATE).request;
  assert.deepEqual(read.messages, [{ role: 'user', content: 'Find me a book' }]);
});

test('an error has Google\'s shape and status, and a stream reports it as an event of the same shape', () => {
  const error = new WalletRequestError('Overloaded', 503);
  const shape = { error: { code: 503, message: 'Overloaded', status: 'UNAVAILABLE' } };
  assert.deepEqual(geminiContents.error(error), shape);
  assert.deepEqual(geminiContents.streamError?.(error), { data: shape });
  const unknown = new WalletRequestError('The answer stopped', 502);
  assert.deepEqual(geminiContents.streamError?.(unknown), {
    data: { error: { code: 502, message: 'The answer stopped', status: 'INTERNAL' } },
  });
});

test('the parts of the system instruction reach the model as paragraphs, so instructions do not run together', () => {
  const { request } = geminiContents.read({
    systemInstruction: { parts: [{ text: 'Answer in French.' }, { text: 'Keep it under 20 words.' }] },
    contents: QUESTION,
  }, URL_GENERATE);
  assert.deepEqual(request.messages[0], { role: 'system', content: 'Answer in French.\n\nKeep it under 20 words.' });
});

test('consecutive model contents are one answer, as a chat keeps a streamed answer in one content per chunk', () => {
  const { request } = geminiContents.read({
    contents: [
      ...QUESTION,
      { role: 'model', parts: [{ text: 'Let me ' }] },
      { role: 'model', parts: [{ text: 'look.' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search', args: { genre: 'novel' } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search', response: { title: 'Dune' } } }] },
      { role: 'model', parts: [{ text: 'Dune.' }] },
      { role: 'model', parts: [{ text: '' }] },
    ],
  }, URL_GENERATE);
  assert.deepEqual(request.messages, [
    { role: 'user', content: 'Find me a book' },
    {
      role: 'assistant',
      content: 'Let me look.',
      toolCalls: [{ id: 'call_1', name: 'search', arguments: { genre: 'novel' } }],
    },
    { role: 'tool', toolCallId: 'call_1', name: 'search', content: '{"title":"Dune"}' },
    { role: 'assistant', content: 'Dune.' },
  ]);
});
