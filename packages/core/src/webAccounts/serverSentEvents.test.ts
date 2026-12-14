// The server sent events reader: the line endings, the events of several data lines and the limits it keeps.

import assert from 'node:assert/strict';
import test from 'node:test';
import { serverSentEvents } from './serverSentEvents.ts';

// A response whose body arrives in the given chunks.
function streamOf(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body);
}

async function eventsOf(...chunks: string[]): Promise<Record<string, unknown>[]> {
  const events: Record<string, unknown>[] = [];
  for await (const event of serverSentEvents(streamOf(...chunks).body)) {
    events.push(event);
  }
  return events;
}

test('events end at a blank line, and [DONE] ends the stream', async () => {
  const text = 'data: {"a":1}\n\ndata: {"a":2}\n\ndata: [DONE]\n\ndata: {"a":3}\n\n';
  assert.deepEqual(await eventsOf(text), [{ a: 1 }, { a: 2 }]);
});

test('lines end in LF, CRLF or a lone CR', async () => {
  const expected = [{ a: 1 }, { a: 2 }];
  assert.deepEqual(await eventsOf('data: {"a":1}\n\ndata: {"a":2}\n\n'), expected);
  assert.deepEqual(await eventsOf('data: {"a":1}\r\n\r\ndata: {"a":2}\r\n\r\n'), expected);
  assert.deepEqual(await eventsOf('data: {"a":1}\r\rdata: {"a":2}\r\r'), expected);
});

test('a CRLF cut between two chunks is one line ending', async () => {
  assert.deepEqual(await eventsOf('data: {"a":1}\r', '\n\r', '\ndata: {"a":2}\r\n\r\n'), [{ a: 1 }, { a: 2 }]);
});

test('an event of several data lines is read as one, joined with a line feed', async () => {
  assert.deepEqual(await eventsOf('data: {"a":\ndata: 1}\n\n'), [{ a: 1 }]);
});

test('a line cut in the middle between chunks is read whole', async () => {
  assert.deepEqual(await eventsOf('da', 'ta: {"a"', ':1}\n', '\n'), [{ a: 1 }]);
});

test('comments, other fields and a data line without a space are handled', async () => {
  assert.deepEqual(await eventsOf(': keep alive\n\nevent: message\nid: 7\ndata:{"a":1}\n\n'), [{ a: 1 }]);
});

test('an event the stream ends before its blank line is not given', async () => {
  assert.deepEqual(await eventsOf('data: {"a":1}\n\ndata: {"a":2}'), [{ a: 1 }]);
});

test('a line longer than the limit stops the stream', async () => {
  await assert.rejects(eventsOf(`data: ${'x'.repeat(1_048_577)}`), /longer than a stream may carry/);
});

test('data that is not JSON stops the stream', async () => {
  await assert.rejects(eventsOf('data: not json\n\n'), SyntaxError);
});

test('a stream longer than the limit stops, though each of its events is short', async () => {
  const event = `data: {"a":"${'x'.repeat(1_000_000)}"}\n\n`;
  await assert.rejects(eventsOf(...Array.from({ length: 68 }, () => event)), /more than a stream may carry/);
});

test('an event of many data lines longer than the limit stops the stream', async () => {
  const line = `data: ${'x'.repeat(100_000)}\n`;
  await assert.rejects(eventsOf(...Array.from({ length: 11 }, () => line)), /longer than a stream may carry/);
});
