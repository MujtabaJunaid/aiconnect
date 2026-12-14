// A tool's result as the model reads it. A result that holds images reaches a model that reads them with its images
// drawn again in the page, as the visitor's own images are (attachments/imagePrep.ts), and the images of every tool
// result share one budget per request, so a conversation that calls an image tool many times stays within what a
// provider takes. A model that reads no images, an image past the budget and an image the page cannot draw get a
// stand in: a JSON description of the image, its media type and size, with its data left out.

import { inlineData } from './chatContent.ts';
import { MAX_READ_BYTES } from './attachments/attachmentPolicy.ts';
import { preparedImage } from './attachments/imagePrep.ts';
import type { ChatMessage, ContentPart, ImagePart, TextPart, ToolMessage, ToolResultPart } from './types.ts';

// The images of the tool results one request carries, and the bytes they hold together.
export const TOOL_IMAGE_LIMITS = { images: 20, bytes: 4 * 1024 * 1024 };

// Stands in for the bytes of an image, a sound or a binary resource the model does not receive.
export const NOT_INCLUDED = 'not included';

// The size in bytes of what a base64 string encodes, read from its length, so the data is never decoded.
export function decodedSize(base64: string): number {
  const padding = base64.length - base64.replace(/=+$/, '').length;
  return Math.floor((base64.length * 3) / 4) - padding;
}

// A text as it sits in a JSON document: the value it holds when it is a JSON object or list, so the answer guard
// reads its fields as it reads a result in JSON, and the text itself otherwise.
export function textValue(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : text;
  } catch {
    return text;
  }
}

// The bytes of an image given as a `data:` URL. An image given by its address weighs nothing in the request.
function imageBytes(part: ImagePart): number {
  const inline = inlineData(part.url);
  return inline ? decodedSize(inline.data) : 0;
}

// Whether an image is given by an https address, which the providers that take one fetch themselves.
function isAddress(part: ImagePart): boolean {
  return part.url.startsWith('https://');
}

// What the model reads of an image it does not receive: its media type and size, or its address. Any other URL,
// such as a `data:` URL whose media type cannot be read, is left out with its data.
function imageDescription(part: ImagePart): Record<string, unknown> {
  const inline = inlineData(part.url);
  if (inline) {
    return { type: 'image', mimeType: inline.mediaType, size: decodedSize(inline.data), data: NOT_INCLUDED };
  }
  return isAddress(part) ? { type: 'image', url: part.url, data: NOT_INCLUDED } : { type: 'image', data: NOT_INCLUDED };
}

function standInPart(part: ImagePart): TextPart {
  return { type: 'text', text: JSON.stringify(imageDescription(part)) };
}

// The images of a tool result, none for a result in text.
function imagesOf(content: string | ToolResultPart[]): ImagePart[] {
  return typeof content === 'string' ? [] : content.filter((part): part is ImagePart => part.type === 'image');
}

export function hasImages(content: string | ToolResultPart[]): boolean {
  return imagesOf(content).length > 0;
}

// The text of a tool result's parts, one block to a line, as the SDK's own tool loop reads an MCP result
// (mcpToolResult.ts). Each block is an item of its own: run together, `42` and `17` would reach the model as `4217`.
export function toolResultText(parts: ContentPart[]): string {
  return parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
}

/**
 * The text a model that reads no images gets for a tool result: the result itself when it holds text only, and
 * otherwise one JSON document whose `content` lists each part, a text as its value and an image as its media type
 * and size with its data left out. The conversation gives it to `onToolResult`, and a wallet gives it to an
 * account whose model reads no images.
 */
export function toolResultStandIn(content: string | ToolResultPart[]): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!hasImages(content)) {
    return toolResultText(content);
  }
  const described = content.map((part) => (part.type === 'text' ? textValue(part.text) : imageDescription(part)));
  return JSON.stringify({ content: described });
}

// The image drawn again at the size models read, or its stand in when the page cannot draw it, or when it is larger
// than the largest file the page reads. An image given by its https address stays as it is, for the providers that
// fetch it, and an image given by any other URL gets its stand in.
async function drawnPart(part: ImagePart): Promise<ToolResultPart> {
  const inline = inlineData(part.url);
  if (!inline) {
    return isAddress(part) ? part : standInPart(part);
  }
  if (decodedSize(inline.data) > MAX_READ_BYTES) {
    return standInPart(part);
  }
  try {
    const bytes = Uint8Array.from(atob(inline.data), (character) => character.charCodeAt(0));
    return await preparedImage(new Blob([bytes], { type: inline.mediaType }), 'a tool image');
  } catch {
    return standInPart(part);
  }
}

// A tool's result with its images drawn again, each at 1568 pixels on its long side at most and without its
// metadata. A page without a canvas, outside a browser, draws none, and gives each image's stand in.
export async function drawnToolResult(content: string | ToolResultPart[]): Promise<string | ToolResultPart[]> {
  if (typeof content === 'string') {
    return content;
  }
  return Promise.all(content.map((part) => (part.type === 'image' ? drawnPart(part) : part)));
}

// Whether a model may receive an image: one given as a readable `data:` URL or by its https address.
function sendable(part: ImagePart): boolean {
  return inlineData(part.url) !== null || isAddress(part);
}

// Where an image sits in a request: the index of its tool message and its index among that message's parts. The
// budget counts images by place, since a tool may return one cached image object several times and each occurrence
// reaches the provider as an image of its own, with its own bytes.
function placeOf(messageIndex: number, partIndex: number): string {
  return `${messageIndex}:${partIndex}`;
}

// The images of the tool results a model may receive, each with its place, oldest first.
function sendableImages(messages: ChatMessage[]): { image: ImagePart; place: string }[] {
  return messages.flatMap((message, messageIndex) => {
    if (message.role !== 'tool' || typeof message.content === 'string') {
      return [];
    }
    return message.content.flatMap((part, partIndex) =>
      part.type === 'image' && sendable(part) ? [{ image: part, place: placeOf(messageIndex, partIndex) }] : []);
  });
}

// The places of the tool result images kept, newest first: the newest images fit until the next one would pass a
// limit, and every older one gets its stand in, so the model reads the images of the last tools it called. An image
// given by any other URL is never kept.
function keptImages(messages: ChatMessage[]): Set<string> {
  const kept = new Set<string>();
  let bytes = 0;
  for (const { image, place } of sendableImages(messages).reverse()) {
    bytes += imageBytes(image);
    if (kept.size === TOOL_IMAGE_LIMITS.images || bytes > TOOL_IMAGE_LIMITS.bytes) {
      break;
    }
    kept.add(place);
  }
  return kept;
}

// A tool message, at its index in the request, with the images that did not fit as their stand in. One that keeps
// none reads as the stand in of a model that reads no images.
function fitted(message: ToolMessage, messageIndex: number, kept: Set<string>): ToolMessage {
  if (typeof message.content === 'string' || !hasImages(message.content)) {
    return message;
  }
  const content = message.content.map((part, partIndex) =>
    part.type !== 'image' || kept.has(placeOf(messageIndex, partIndex)) ? part : standInPart(part));
  return { ...message, content: hasImages(content) ? content : toolResultStandIn(message.content) };
}

/**
 * The messages with each tool result as the model of the request reads it. With `images`, the images of the
 * newest results are kept, 20 images and 4 MB at most, and the older ones get their stand in. Without it, every
 * result that holds images reads as its stand in, so a wallet or a model that takes no images never receives one.
 */
export function toolResultsForModel(messages: ChatMessage[], images: boolean): ChatMessage[] {
  if (!messages.some((message) => message.role === 'tool' && hasImages(message.content))) {
    return messages;
  }
  const kept = images ? keptImages(messages) : new Set<string>();
  return messages.map((message, index) => (message.role === 'tool' ? fitted(message, index, kept) : message));
}
