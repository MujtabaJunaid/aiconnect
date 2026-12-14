// A streamed HTTP answer read as server sent events, each event's data parsed as JSON, until the OpenAI
// style `[DONE]`. eventsource-parser reads the events as the server sent events standard does: lines end in
// LF, CRLF or a lone CR, and an event is its `data:` lines before a blank line, joined with a line feed. The
// event being read and the whole stream each have a longest length, and the provider's stream is stopped as
// soon as the reading ends, whether it finished, failed or was left by its reader.

import { createParser } from 'eventsource-parser';

// The most the parser holds of an event not yet ended, its line still being written included, in characters.
// An event of a chat is a few kilobytes at most.
const MAX_EVENT_LENGTH = 1_048_576;
// The most a whole stream carries, in characters.
const MAX_STREAM_LENGTH = 67_108_864;
const DONE = '[DONE]';

// Reads the chunks of a stream into the data of the events they end, each trimmed. The parser calls back as it
// reads, so the data of each chunk is kept for the generator to give. A CR that ends a chunk waits for the next
// one, which may start with the LF of a CRLF; a CR that ends the whole stream ends its line.
function eventReader() {
  let ended: string[] = [];
  let overflowed = false;
  let length = 0;
  let heldReturn = false;
  const parser = createParser({
    maxBufferSize: MAX_EVENT_LENGTH,
    onEvent: (event) => ended.push(event.data.trim()),
    onError: (error) => {
      overflowed ||= error.type === 'max-buffer-size-exceeded';
    },
  });
  const read = (chunk: string): string[] => {
    length += chunk.length;
    if (length > MAX_STREAM_LENGTH) {
      throw new Error('The provider sent more than a stream may carry');
    }
    parser.feed(chunk);
    heldReturn = chunk.endsWith('\r');
    if (overflowed) {
      throw new Error('The provider sent an event longer than a stream may carry');
    }
    const data = ended;
    ended = [];
    return data;
  };
  return { read, end: () => (heldReturn ? read('\n') : []) };
}

// Yields each event's JSON from a response's body, and returns whether the stream ended on `[DONE]`: a body that
// closes without it gave no finish signal of its own.
export async function* serverSentEvents(
  body: ReadableStream<Uint8Array<ArrayBuffer>> | null,
): AsyncGenerator<Record<string, unknown>, boolean> {
  if (!body) {
    return false;
  }
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const events = eventReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      for (const data of done ? events.end() : events.read(value)) {
        if (data === DONE) {
          return true;
        }
        if (data) {
          yield JSON.parse(data) as Record<string, unknown>;
        }
      }
      if (done) {
        return false;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
