// The conversation of every chat, kept for the rest of the tab's visit: the turns the module shows, the transcript
// the model reads, whether the module was open and the web account that answered, in the tab's sessionStorage. A page
// that loads again, such as the next page of a site whose every link loads a new page, takes the conversation back
// where it stopped. The browser keeps sessionStorage with the tab: a tab the visitor reopens, or a browser that
// restores its last session, gets it back. New chat, signing out of a web account and a wallet that stops connecting
// a page it connected forget it (useKeptConversation.ts).
//
// The key is `aiconnect:chat:<variant>:<hash>`, the hash taken over the chat's instructions. Both are stable from page
// to page and need nothing from the site. The variant (`inline`, `panel`, `popup`, `page`, or `hook` for `useAiChat`
// in the site's own interface) keeps a popup and an inline chat of one page apart. The instructions keep two chats of
// one variant apart, such as a shop's assistant and its returns desk, and a site whose chat on the next page has the
// same instructions finds the same conversation there. The record names the AI account that answered it, and a page
// connected through another account forgets it (`belongsTo`). Two chats of one page under one key would each write
// over the other's conversation, so the second one keeps none and is reported in the console (`claimConversation`).
//
// It keeps what the conversation needs to go on, in a size that leaves the tab's storage to the rest of the page,
// whose web account sign in waits in the same storage. Each turn is kept with its exchange, the messages it added to
// the transcript, which the chat knows from where each turn's messages begin (`RunningConversation.starts`): a turn
// that added none, as a question the guard stopped or an answer stopped before the model asked for a tool, keeps an
// empty one. The files the visitor attached and the images the tools returned give way to notes, since one photo
// would fill the storage; their chips keep their name and size. A turn that failed stays out, and an answer still
// streaming when the page left is kept as stopped. A call the page left before its result came reads back with the
// interrupted result (interruptedCalls.ts), unless the chat's tool source can resume it: the calls of the last answer
// then read back waiting for their result. Past `SAVED_CONVERSATION_LIMIT` characters the oldest turns give way with
// their exchanges. A conversation that does not read back, or that another version of this format wrote, is dropped.

import { toolResultsForModel } from '@tensorpass/aiconnect';
import type { ChatMessage, WebAccountId } from '@tensorpass/aiconnect';
import type { PreparedAttachment } from '@tensorpass/aiconnect/attachments';
import { withInterruptedResults } from './interruptedCalls.ts';
import { withoutAttachments } from './transcriptBudget.ts';
import type { ChatTurn } from './useAiChat.ts';

export const CONVERSATION_FORMAT = 2;

// About 2 MB in the UTF-16 the browser stores, under half of the 5 MB a browser gives a site's sessionStorage.
export const SAVED_CONVERSATION_LIMIT = 1_000_000;

const KEY_PREFIX = 'aiconnect:chat:';

export interface SavedConversation {
  turns: ChatTurn[];
  // The messages each turn added to the transcript, turn by turn, after the instructions: the page that takes the
  // conversation back gives its own.
  exchanges: ChatMessage[][];
  open: boolean;
  // The web account that answered the conversation, or null for the wallet. A page connected to another one
  // forgets the conversation in place of sending it to that account.
  account: WebAccountId | null;
}

interface StoredConversation extends SavedConversation {
  format: number;
}

// What a conversation holds as it runs: its turns, its transcript from the instructions on, where each turn's
// messages begin in that transcript, turn by turn, and whether an answer is still streaming.
export interface RunningConversation {
  turns: ChatTurn[];
  transcript: ChatMessage[];
  starts: number[];
  busy: boolean;
}

function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

// The tab's storage, or null where there is no page, and where the browser blocks it: reading `sessionStorage`
// throws there. Read from the page's window, since Node has a `sessionStorage` of its own, which every visitor of a
// server render would share.
export function tabStorage(): Storage | null {
  return attempt(() => (globalThis as { window?: Window }).window?.sessionStorage ?? null);
}

// The chat a conversation is kept for: its form, or `hook` for `useAiChat` in the site's own interface.
export type ChatVariant = 'inline' | 'panel' | 'popup' | 'page' | 'hook';

export interface ChatIdentity {
  variant: ChatVariant;
  system: string;
}

// A 53 bit hash of `text` in base 36 (cyrb53): short, and the same in every browser. It names a record and guards
// nothing, since the record also names the account it belongs to.
function textHash(text: string): string {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36);
}

// The key a chat keeps its conversation under in the tab's storage, as the header describes.
export function conversationKey({ variant, system }: ChatIdentity): string {
  return `${KEY_PREFIX}${variant}:${textHash(system)}`;
}

// A file the visitor attached without its data: its chip keeps the name, the size and the kind. `source`, the PDF
// a question asked again reads, goes too.
function fileWithoutData({ name, size, kind, part, bytes }: PreparedAttachment): PreparedAttachment {
  return { name, size, kind, bytes, part: { ...part, url: '' } };
}

function turnWithoutFiles(turn: ChatTurn): ChatTurn {
  return turn.attachments ? { ...turn, attachments: turn.attachments.map(fileWithoutData) } : turn;
}

// The conversation as it is kept: each turn with its exchange, the failed ones left out with theirs, which hold no
// message, an answer still streaming flagged as stopped, and the files and the tools' images as notes.
export function keptConversation({ turns, transcript, starts, busy }: RunningConversation):
  Pick<SavedConversation, 'turns' | 'exchanges'> {
  const ended = busy && turns.length > 0 ? turns.with(-1, { ...turns.at(-1)!, stopped: true }) : turns;
  const messages = toolResultsForModel(transcript, false)
    .map((message) => (message.role === 'user' ? withoutAttachments(message) : message));
  const kept = ended.map((turn, index) => ({ turn, exchange: messages.slice(starts[index], starts[index + 1]) }))
    .filter(({ turn }) => !turn.failed);
  return { turns: kept.map(({ turn }) => turnWithoutFiles(turn)), exchanges: kept.map(({ exchange }) => exchange) };
}

// The serialized pieces of one list of the stored record, and the characters they take once joined by commas.
class JoinedList {
  readonly pieces: string[] = [];
  length = 0;

  // The characters the list takes once `pieces` more join it.
  lengthWith(pieces: string[]): number {
    const added = pieces.reduce((sum, piece) => sum + piece.length + 1, 0);
    return this.length + added - (this.pieces.length === 0 && pieces.length > 0 ? 1 : 0);
  }

  add(pieces: string[]): void {
    this.length = this.lengthWith(pieces);
    this.pieces.push(...pieces);
  }
}

// The record as JSON, written from its serialized turns and exchanges, newest first, as JSON.stringify writes it.
function joined(head: Omit<StoredConversation, 'turns' | 'exchanges'>, turns: string[], exchanges: string[]) {
  const fields = JSON.stringify(head).slice(0, -1);
  return `${fields},"turns":[${turns.toReversed().join(',')}],"exchanges":[${exchanges.toReversed().join(',')}]}`;
}

// The conversation as stored, with as many of its newest turns as fit `limit`, each with its exchange. Each turn and
// message is serialized once, and none past the first turn that does not fit, so a long conversation costs the size
// it keeps. Null when the record does not fit even empty of them.
export function storedText(conversation: SavedConversation, limit = SAVED_CONVERSATION_LIMIT): string | null {
  const { turns, exchanges, open, account } = conversation;
  const head = { format: CONVERSATION_FORMAT, account, open };
  const base = joined(head, [], []).length;
  const keptTurns = new JoinedList();
  const keptExchanges = new JoinedList();
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turnText = [JSON.stringify(turns[index])];
    const exchangeText = [`[${exchanges[index].map((message) => JSON.stringify(message)).join(',')}]`];
    if (base + keptTurns.lengthWith(turnText) + keptExchanges.lengthWith(exchangeText) > limit) {
      break;
    }
    keptTurns.add(turnText);
    keptExchanges.add(exchangeText);
  }
  return base > limit ? null : joined(head, keptTurns.pieces, keptExchanges.pieces);
}

export function forgetSaved(key: string, storage: Storage | null = tabStorage()): void {
  attempt(() => storage?.removeItem(key));
}

// The keys the chats of the page keep their conversation under.
const claimed = new Set<string>();

// Claims `key` for one chat of the page and returns its release, or null when another chat of the page holds it.
// Two chats of one page under one key, the same form with the same instructions, would each write its own
// conversation over the other's, so the second one keeps none and is reported in the console.
export function claimConversation(key: string): (() => void) | null {
  if (claimed.has(key)) {
    console.error('Two chats of this page have the same form and the same instructions, so only the first keeps its '
      + 'conversation from page to page. Give each chat of a page its own instructions.');
    return null;
  }
  claimed.add(key);
  return () => claimed.delete(key);
}

const ROLES = new Set<unknown>(['user', 'assistant', 'tool']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isTurn = (value: unknown): boolean => isRecord(value) && typeof value.question === 'string'
  && typeof value.answer === 'string' && Array.isArray(value.tools);

const isMessage = (value: unknown): boolean => isRecord(value) && ROLES.has(value.role);

const isExchange = (value: unknown): boolean => Array.isArray(value) && value.every(isMessage);

function isStored(value: unknown): value is StoredConversation {
  return isRecord(value) && value.format === CONVERSATION_FORMAT && typeof value.open === 'boolean'
    && (value.account === null || typeof value.account === 'string')
    && Array.isArray(value.turns) && value.turns.every(isTurn)
    && Array.isArray(value.exchanges) && value.exchanges.length === value.turns.length
    && value.exchanges.every(isExchange);
}

// The conversation kept under `key`, or null. One that does not read back is forgotten. A call kept without its result
// reads back with the interrupted result, so the model checks before doing it again, except the calls of the last
// answer when `leavesWaiting` says the chat's tool source can resume them.
export function readConversation(key: string, storage: Storage | null = tabStorage(),
  leavesWaiting = false): SavedConversation | null {
  const text = attempt(() => storage?.getItem(key) ?? null);
  if (!text) {
    return null;
  }
  const stored: unknown = attempt(() => JSON.parse(text));
  if (!isStored(stored)) {
    forgetSaved(key, storage);
    return null;
  }
  const { turns, exchanges, open, account } = stored;
  const last = exchanges.length - 1;
  const completed = exchanges.map(
    (exchange, index) => withInterruptedResults(exchange, leavesWaiting && index === last),
  );
  return { turns, exchanges: completed, open, account };
}

// Whether the conversation may go on with `account` answering: the account that answered it, or any account for a
// conversation with no turn yet.
export function belongsTo(saved: SavedConversation, account: WebAccountId | null): boolean {
  return saved.account === account || saved.turns.length === 0;
}

// Keeps the conversation under `key`. An empty conversation of a closed module leaves nothing behind. A storage that
// refuses the write, as a full one does, keeps nothing either, rather than an earlier conversation the next page
// would take back without its last exchanges.
export function writeConversation(key: string, conversation: SavedConversation,
  storage: Storage | null = tabStorage()): void {
  const empty = conversation.turns.length === 0;
  const text = empty && !conversation.open ? null : storedText(conversation);
  const written = text !== null && attempt(() => {
    storage?.setItem(key, text);
    return true;
  }) === true;
  if (!written) {
    attempt(() => storage?.removeItem(key));
  }
}

// Keeps whether the module is open beside the conversation kept under `key`.
export function keepOpen(key: string, open: boolean, storage: Storage | null = tabStorage()): void {
  const saved = readConversation(key, storage) ?? { turns: [], exchanges: [], open: false, account: null };
  writeConversation(key, { ...saved, open }, storage);
}

// Whether a module opens again on the page that took its conversation back: the visitor left it open, and it does not
// cover that page, as the panel and the popup on a phone, and the full page mode anywhere, would.
export function reopens(key: string, covers: boolean, storage: Storage | null = tabStorage()): boolean {
  return !covers && readConversation(key, storage)?.open === true;
}
