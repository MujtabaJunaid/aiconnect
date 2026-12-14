// The images of tool results through the conversation loop: drawn again for a model that reads them, kept within
// the budget of a request, and given as their stand in to a connection or a model that takes none.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { takesToolImages } from './connectionState.ts';
import type { ConnectionState } from './connectionState.ts';
import { runConversation } from './toolLoop.ts';
import { TOOL_IMAGE_LIMITS, toolResultsForModel, toolResultStandIn } from './toolResults.ts';
import type {
  ChatMessage, ChatRequest, ChatResponse, ImagePart, ProviderSession, ToolCallOptions, ToolMessage, ToolResultPart,
  ToolSource,
} from './types.ts';

// An image the played browser decodes: its bytes say its width and height, as `4000x2000`.
const imageOf = (width: number, height: number, type = 'image/png'): ImagePart => ({
  type: 'image', url: `data:${type};base64,${btoa(`${width}x${height}`)}`,
});

// The browser's drawing as the page uses it, played: a bitmap of the size its bytes say, refused for bytes that are
// no image, and a canvas that writes WebP holding the size it was drawn at.
class PlayedFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    });
  }
}

const played = {
  FileReader: PlayedFileReader,
  createImageBitmap: async (blob: Blob) => {
    const size = /^(\d+)x(\d+)$/.exec(await blob.text());
    if (!size) {
      throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    }
    return { width: Number(size[1]), height: Number(size[2]), close: () => undefined };
  },
  document: {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => undefined, fillRect: () => undefined }),
      toBlob(done: (blob: Blob) => void, type: string) {
        done(new Blob([`${this.width}x${this.height}`], { type }));
      },
    }),
  },
};

const scope = globalThis as Record<string, unknown>;
before(() => Object.assign(scope, played));
after(() => Object.keys(played).forEach((name) => delete scope[name]));

const SEARCH = { id: 'call_1', name: 'cover', arguments: { title: 'Piranesi' } };

function scriptedSession(): ProviderSession & { requests: ChatRequest[] } {
  const replies: ChatResponse['message'][] = [
    { role: 'assistant', content: '', toolCalls: [SEARCH] },
    { role: 'assistant', content: 'A blue cover.' },
  ];
  const requests: ChatRequest[] = [];
  return {
    providerId: 'test', model: 'test', requests,
    chat: async (request) => {
      requests.push(request);
      return { message: replies.shift()!, finishReason: 'stop', model: 'test' };
    },
  };
}

// A tool that answers with the parts given, and records the options of each call.
function coverTool(parts: ToolResultPart[]): ToolSource & { calls: (ToolCallOptions | undefined)[] } {
  const calls: (ToolCallOptions | undefined)[] = [];
  return {
    calls,
    listTools: async () => [{ name: 'cover', description: 'A book cover', inputSchema: { type: 'object' } }],
    callTool: async (_name, _args, options) => {
      calls.push(options);
      return parts;
    },
  };
}

const COVER_PARTS: ToolResultPart[] = [{ type: 'text', text: '{"title":"Piranesi"}' }, imageOf(4000, 2000)];

test('a tool\'s image reaches a model that reads images, drawn again at 1568 pixels on its long side', async () => {
  const session = scriptedSession();
  const tools = coverTool(COVER_PARTS);
  const results: string[] = [];
  const added = await runConversation({
    session, tools, toolImages: true, messages: [{ role: 'user', content: 'The cover of Piranesi?' }],
    onToolResult: (_call, result) => results.push(result),
  });
  assert.equal(tools.calls[0]?.images, true);
  const drawn = { type: 'image', url: `data:image/webp;base64,${btoa('1568x784')}` };
  assert.deepEqual(session.requests[1].messages.at(-1), {
    role: 'tool', toolCallId: 'call_1', name: 'cover', content: [COVER_PARTS[0], drawn],
  });
  assert.deepEqual(JSON.parse(results[0]), { content: [
    { title: 'Piranesi' }, { type: 'image', mimeType: 'image/webp', size: 8, data: 'not included' },
  ] });
  assert.equal(added.at(-1)?.content, 'A blue cover.');
});

test('a model that reads no images gets each tool image as its stand in, and the tool is told', async () => {
  const session = scriptedSession();
  const tools = coverTool(COVER_PARTS);
  await runConversation({ session, tools, messages: [{ role: 'user', content: 'The cover of Piranesi?' }] });
  assert.equal(tools.calls[0]?.images, false);
  const result = session.requests[1].messages.at(-1) as ToolMessage;
  assert.equal(typeof result.content, 'string');
  assert.deepEqual(JSON.parse(result.content as string), { content: [
    { title: 'Piranesi' }, { type: 'image', mimeType: 'image/png', size: 9, data: 'not included' },
  ] });
});

test('an image the page cannot draw reaches the model as its stand in', async () => {
  const session = scriptedSession();
  const broken: ImagePart = { type: 'image', url: `data:image/png;base64,${btoa('no image here')}` };
  await runConversation({
    session, tools: coverTool([broken, imageOf(800, 600)]), toolImages: true,
    messages: [{ role: 'user', content: 'The cover?' }],
  });
  const result = session.requests[1].messages.at(-1) as ToolMessage;
  assert.deepEqual(result.content, [
    { type: 'text', text: '{"type":"image","mimeType":"image/png","size":13,"data":"not included"}' },
    { type: 'image', url: `data:image/webp;base64,${btoa('800x600')}` },
  ]);
});

const toolMessage = (id: string, content: ToolResultPart[]): ToolMessage => (
  { role: 'tool', toolCallId: id, name: 'cover', content }
);

test('the newest tool images fit within 20 images a request, and the older ones get their stand in', () => {
  const messages: ChatMessage[] = Array.from({ length: 22 }, (_, index) => toolMessage(`call_${index}`, [
    { type: 'text', text: `Cover ${index}` }, imageOf(100 + index, 100),
  ]));
  const fitted = toolResultsForModel(messages, true) as ToolMessage[];
  assert.equal(fitted.filter((message) => typeof message.content !== 'string').length, TOOL_IMAGE_LIMITS.images);
  assert.deepEqual(fitted[0].content, toolResultStandIn(messages[0].content as ToolResultPart[]));
  assert.equal(typeof fitted[1].content, 'string');
  assert.deepEqual(fitted[2], messages[2]);
  assert.deepEqual(fitted[21], messages[21]);
});

test('tool images past 4 MB in a request give way from the oldest, image by image', () => {
  const heavy = (mark: string): ImagePart => ({
    type: 'image', url: `data:image/webp;base64,${mark}${'A'.repeat((1.5 * 1024 * 1024 * 4) / 3 - 1)}`,
  });
  const [first, second, third] = [heavy('B'), heavy('C'), heavy('D')];
  const messages: ChatMessage[] = [
    { role: 'user', content: 'Three covers' },
    toolMessage('call_1', [first, second]),
    toolMessage('call_2', [{ type: 'text', text: 'The third' }, third]),
  ];
  const fitted = toolResultsForModel(messages, true) as ToolMessage[];
  const [described] = fitted[1].content as ToolResultPart[];
  assert.deepEqual(fitted[1].content, [described, second]);
  assert.deepEqual(JSON.parse((described as { text: string }).text), {
    type: 'image', mimeType: 'image/webp', size: 1.5 * 1024 * 1024, data: 'not included',
  });
  assert.deepEqual(fitted[2], messages[2]);
});

test('an older wallet\'s link, or a model whose reading is unknown, takes no tool images', () => {
  const session = scriptedSession();
  const connected = (link: Partial<ConnectionState & { status: 'connected' }>): ConnectionState => (
    { status: 'connected', providerName: 'Claude', session, ...link }
  );
  assert.equal(takesToolImages(connected({ reads: { image: true, pdf: true } })), false);
  assert.equal(takesToolImages(connected({ toolImages: true })), false);
  assert.equal(takesToolImages(connected({ toolImages: true, reads: { image: false, pdf: true } })), false);
  assert.equal(takesToolImages(connected({ toolImages: true, reads: { image: true, pdf: false } })), true);
  assert.equal(takesToolImages({ status: 'disconnected' }), false);
  const kept = [toolMessage('call_1', COVER_PARTS)];
  const older = toolResultsForModel(kept, takesToolImages(connected({ reads: { image: true, pdf: true } })));
  assert.equal(typeof older[0].content, 'string');
});

test('a result whose images the page could not draw reads as the stand in of the whole result', async () => {
  const session = scriptedSession();
  const broken: ImagePart = { type: 'image', url: `data:image/png;base64,${btoa('no image here')}` };
  await runConversation({
    session, tools: coverTool([{ type: 'text', text: '{"url":"https://books.example/piranesi"}' }, broken]),
    toolImages: true, messages: [{ role: 'user', content: 'The cover?' }],
  });
  const result = session.requests[1].messages.at(-1) as ToolMessage;
  assert.deepEqual(JSON.parse(result.content as string), { content: [
    { url: 'https://books.example/piranesi' }, { type: 'image', mimeType: 'image/png', size: 13, data: 'not included' },
  ] });
});

test('a tool image whose URL is no readable data: URL and no https address stays out of the request', async () => {
  const session = scriptedSession();
  const unreadable: ImagePart = { type: 'image', url: `data:,x;base64,${'A'.repeat(4000)}` };
  const script: ImagePart = { type: 'image', url: 'javascript:alert(1)' };
  await runConversation({
    session, tools: coverTool([unreadable, script, imageOf(800, 600)]), toolImages: true,
    messages: [{ role: 'user', content: 'The cover?' }],
  });
  const result = session.requests[1].messages.at(-1) as ToolMessage;
  assert.deepEqual(result.content, [
    { type: 'text', text: '{"type":"image","data":"not included"}' },
    { type: 'text', text: '{"type":"image","data":"not included"}' },
    { type: 'image', url: `data:image/webp;base64,${btoa('800x600')}` },
  ]);
  const fitted = toolResultsForModel([toolMessage('call_1', [unreadable, imageOf(800, 600)])], true);
  assert.deepEqual((fitted[0] as ToolMessage).content, [
    { type: 'text', text: '{"type":"image","data":"not included"}' }, imageOf(800, 600),
  ]);
  assert.equal(toolResultStandIn([script]), '{"content":[{"type":"image","data":"not included"}]}');
});

test('a cached cover counts each time a tool returns it, keeping the newest occurrences', async () => {
  const cover: ImagePart = { type: 'image', url: 'https://example.org/cover.png' };
  const session = scriptedSession();
  const tools = coverTool(Array.from({ length: TOOL_IMAGE_LIMITS.images + 1 }, () => cover));
  await runConversation({
    session, tools, toolImages: true, messages: [{ role: 'user', content: 'Show the covers' }],
  });
  const result = session.requests[1].messages.at(-1) as ToolMessage;
  const parts = result.content as ToolResultPart[];
  assert.equal(parts.filter((part) => part.type === 'image').length, TOOL_IMAGE_LIMITS.images);
  assert.equal(parts[0].type, 'text');
  assert.deepEqual(parts.slice(1), Array.from({ length: TOOL_IMAGE_LIMITS.images }, () => cover));
});

test('the same image in separate tool messages costs its bytes each time', () => {
  const image: ImagePart = {
    type: 'image', url: 'data:image/webp;base64,' + 'A'.repeat(TOOL_IMAGE_LIMITS.bytes / 2),
  };
  const messages = ['first', 'second', 'third'].map((id) => toolMessage(id, [image]));
  const [oldest, ...newer] = toolResultsForModel(messages, true) as ToolMessage[];
  assert.equal(typeof oldest.content, 'string');
  assert.deepEqual(newer, messages.slice(1));
});
