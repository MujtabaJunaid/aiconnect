// Reads a message's content the same way in every translation: as parts, as plain text, a `data:`
// URL as its media type and base64 data, and an attached text file as its text. Text files are read as UTF-8,
// the encoding the providers read them in, so a media type's parameters are dropped when they declare UTF-8 or
// no charset. A type that declares another charset keeps its parameters, and no text type matches it: such a
// file is refused, where decoding its bytes as UTF-8 would garble its accents.

import type { ContentPart, FilePart } from './types.ts';

export interface InlineData {
  mediaType: string;
  data: string;
}

// The media type and its parameters, then the base64 data.
const DATA_URL = /^data:([^;,][^,]*);base64,(.*)$/is;

// The files a model reads as text. A PDF is the one other file type the chat format carries.
const TEXT_FILE_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);

export const PDF_TYPE = 'application/pdf';

export function contentParts(content: string | ContentPart[]): ContentPart[] {
  if (typeof content !== 'string') {
    return content;
  }
  return content ? [{ type: 'text', text: content }] : [];
}

// The text the visitor typed, without the attached files.
export function textOf(content: string | ContentPart[]): string {
  return contentParts(content)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
}

// The site's instructions given as several text blocks, each a paragraph of its own, as the AI SDK's Google provider
// joins them for a model that takes no system instruction. Joined with nothing, two instructions read as one sentence.
export function instructionsText(parts: ContentPart[]): string {
  return parts.flatMap((part) => (part.type === 'text' && part.text ? [part.text] : [])).join('\n\n');
}

// Whether a charset label names UTF-8, among the labels TextDecoder knows, such as `utf8`.
function isUtf8(label: string): boolean {
  try {
    return new TextDecoder(label).encoding === 'utf-8';
  } catch {
    return false;
  }
}

// A media type in lower case, without its parameters when its charset, if any, is UTF-8.
function readableType(mediaType: string): string {
  const [type, ...parameters] = mediaType.toLowerCase().split(';').map((part) => part.trim());
  const charset = parameters.find((parameter) => parameter.startsWith('charset='))?.slice('charset='.length);
  return charset === undefined || isUtf8(charset.replaceAll('"', '')) ? type : mediaType.toLowerCase();
}

// The media type and data of a base64 `data:` URL, or null for any other URL.
export function inlineData(url: string): InlineData | null {
  const match = DATA_URL.exec(url);
  return match ? { mediaType: readableType(match[1]), data: match[2] } : null;
}

export function dataUrl({ mediaType, data }: InlineData): string {
  return `data:${mediaType};base64,${data}`;
}

export function isTextFile(mediaType: string): boolean {
  return TEXT_FILE_TYPES.has(readableType(mediaType));
}

export function decodeBase64Text(data: string): string {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Text(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

// The text of an attached text file, or null for a PDF.
export function fileText(part: FilePart): string | null {
  const inline = inlineData(part.url);
  return inline && isTextFile(inline.mediaType) ? decodeBase64Text(inline.data) : null;
}

// The text of each text file attached to the content.
export function attachedText(content: string | ContentPart[]): string[] {
  return contentParts(content).flatMap((part) => {
    const text = part.type === 'file' ? fileText(part) : null;
    return text === null ? [] : [text];
  });
}
