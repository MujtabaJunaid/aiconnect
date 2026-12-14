// The vocabulary of tool approval: the modes a site picks from, the rules it writes for its own tools, the decision
// the conversation takes for each call, and what the visitor answers on a card. The modes follow Claude Code's
// permission modes (https://code.claude.com/docs/en/permission-modes.md): Ask shows a card for each call that is not
// read only, Auto lets a classifier on the visitor's own account settle each call nothing else settled, and Trust
// runs every call a rule does not stop.

import type { ToolCall, ToolDefinition } from '../types.ts';
import { checkSecondFactor } from './secondFactor.ts';
import type { CosignTicket, SecondFactorKind, SecondFactorPolicy } from './secondFactor.ts';

export type ApprovalMode = 'ask' | 'auto' | 'trust';

// What a rule does with the calls it matches. `ask`, `verify` and `cosign` hold a call back in every mode, Trust and
// Auto included, and `deny` refuses the call in every mode. A rule may ask for both `verify` and `cosign` on one call.
export type ApprovalEffect =
  | 'allow'
  | 'ask'
  | 'deny'
  | 'verify'
  | 'cosign'
  | readonly ['verify', 'cosign']
  | readonly ['cosign', 'verify'];

export interface ApprovalRule {
  // The tool's name, a name where `*` stands for any characters such as `delete_*`, or a regular expression.
  tool: string | RegExp;
  // The rule matches only the calls whose arguments this returns true for, such as an order above 100 euros. A
  // predicate that throws matches for `ask` and `deny` and does not match for `allow`, so a mistake in it asks more.
  when?: (args: Record<string, unknown>) => boolean;
  effect: ApprovalEffect;
}

// A policy whose rules use `verify` or `cosign` carries the site's side of those checks (secondFactor.ts).
export interface ApprovalPolicy extends SecondFactorPolicy {
  // Ask when the site leaves it out.
  mode?: ApprovalMode;
  // The site's rules, read in order: the first one that matches a call settles it.
  rules?: ApprovalRule[];
  // How long a card waits for the visitor before the call counts as declined, 10 minutes when left out. A number of
  // milliseconds above 0, or Infinity for a card that waits until the visitor answers or stops.
  timeoutMs?: number;
}

// What a site passes as `approval`: a mode alone, or a whole policy.
export type ApprovalSetting = ApprovalMode | ApprovalPolicy;

// Why a decision was taken, for the card and for the tests: a rule of the site, a kind of call the visitor approved
// for the conversation, the tool's read only annotation, that annotation contradicted by the model for this call
// (readOnlyClaim.ts), the mode, or a tool the model was not offered.
export type ApprovalReason = 'rule' | 'kind' | 'readOnly' | 'readOnlyClaim' | 'mode' | 'notOffered';

// What the conversation does with one call: run it, show a card, ask the classifier, refuse it, or require a second
// factor, a second person, or both.
export interface ApprovalDecision {
  verdict: 'run' | 'ask' | 'classify' | 'deny' | 'verify' | 'cosign' | 'verifyAndCosign';
  reason: ApprovalReason;
}

// The visitor's answer on a card. `approveKind` approves this call and every later call of the same tool for the
// rest of the conversation. On a card at the factor's step, `verify` confirms with a passkey and `{ code }` carries
// the code the visitor typed.
export type ApprovalAnswer = 'approve' | 'decline' | 'approveKind' | 'verify' | { code: string };

// A call that waits for the visitor's answer.
export interface ApprovalRequest {
  call: ToolCall;
  // The tool as the site's source listed it, with its title and annotations.
  tool: ToolDefinition;
  // `rule` when a rule of the site asks for this tool, which a kind approved for the conversation does not skip,
  // so the card offers no `approveKind`, and `readOnlyClaim` for a call the model said changes data although its tool
  // is labelled read only, which offers none either.
  reason: 'rule' | 'mode' | 'readOnlyClaim';
  // True when Auto switched to Ask after too many blocks.
  fellBack: boolean;
  // `verify` for a card at the factor's step, which offers the factor in place of Approve.
  step?: 'approve' | 'verify';
  factor?: SecondFactorKind;
  signal?: AbortSignal;
}

// How a call that did not simply run was settled, as the interface shows it. `approved` also covers a blocked call
// the visitor allowed anyway and a call the visitor's factor confirmed, and `reason` holds the classifier's words for
// a block. A call handed to a second person is `cosigning` until it is `cosigned` and ran, `refused`, `withdrawn` by
// the visitor or `expired`.
export type ApprovalStatus =
  | 'pending' | 'approved' | 'declined' | 'blocked' | 'expired' | 'cosigning' | 'cosigned' | 'refused' | 'withdrawn';

export interface ApprovalUpdate {
  status: ApprovalStatus;
  reason?: string;
  // The request the site holds for the second person, while it waits and once it is settled.
  ticket?: CosignTicket;
  // The result of a call the second person approved, as the site's server ran it.
  result?: string;
}

export const DEFAULT_APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

// The answer a factor's step takes: `verify` for a passkey, and a `{ code }` whose code is text for a typed code.
function factorAnswer(factor: SecondFactorKind | undefined, answer: unknown): ApprovalAnswer {
  if (factor === 'passkey') {
    return answer === 'verify' ? 'verify' : 'decline';
  }
  const code = factor === 'code' && typeof answer === 'object' && answer !== null
    ? (answer as { code?: unknown }).code
    : undefined;
  return typeof code === 'string' ? { code } : 'decline';
}

// The answer a card counts, read fail closed as Hermes reads its approval prompt (`.get(choice, "deny")`): `approve`,
// `approveKind` on a card that offers it, and at the factor's step the answer its factor expects. A site that draws
// its own card or writes its `ask` in JavaScript can answer anything, so every other value counts as `decline`:
// `false`, `undefined`, an empty or unknown text such as `'deny'`, `approveKind` on a card with no such button, and an
// answer of the other step. A code is read once, so the factor checks the code that was counted.
export function readApprovalAnswer(card: Pick<ApprovalRequest, 'reason' | 'step' | 'factor'>,
  answer: unknown): ApprovalAnswer {
  if (card.step === 'verify') {
    return factorAnswer(card.factor, answer);
  }
  if (answer === 'approve') {
    return 'approve';
  }
  return answer === 'approveKind' && card.reason === 'mode' ? 'approveKind' : 'decline';
}

const MODES: readonly string[] = ['ask', 'auto', 'trust'];
const SINGLE_EFFECTS: readonly unknown[] = ['allow', 'ask', 'deny', 'verify', 'cosign'];

// Whether a rule's effect is one the decision order knows: a single effect, or verify and cosign together.
function knownEffect(effect: unknown): boolean {
  if (Array.isArray(effect)) {
    return effect.length === 2 && effect.includes('verify') && effect.includes('cosign');
  }
  return SINGLE_EFFECTS.includes(effect);
}

// Refuses a mode or a rule's effect the decision order does not know, such as 'cosing', so a typo of the site cannot
// settle a call as no effect would.
function checkVocabulary({ mode, rules = [] }: ApprovalPolicy): void {
  if (mode !== undefined && !MODES.includes(mode)) {
    throw new TypeError(`An approval mode is 'ask', 'auto' or 'trust', not ${JSON.stringify(mode)}`);
  }
  for (const rule of rules) {
    if (!knownEffect(rule.effect)) {
      throw new TypeError(`The rule for ${String(rule.tool)} has the effect ${JSON.stringify(rule.effect)}, which is `
        + 'not \'allow\', \'ask\', \'deny\', \'verify\', \'cosign\' or [\'verify\', \'cosign\']');
    }
  }
}

// Refuses a policy whose delay no card can keep, such as 0, a negative number or NaN, a mode or an effect the decision
// order does not know, or a second factor or cosign that could not run, where the site sets it.
export function checkApprovalPolicy(policy: ApprovalPolicy): ApprovalPolicy {
  checkVocabulary(policy);
  const { timeoutMs } = policy;
  if (timeoutMs !== undefined && !(timeoutMs > 0)) {
    throw new RangeError(`An approval card's timeoutMs must be above 0, or Infinity, and was ${String(timeoutMs)}`);
  }
  checkSecondFactor(policy);
  return policy;
}

export function approvalPolicyOf(setting: ApprovalSetting): ApprovalPolicy {
  return checkApprovalPolicy(typeof setting === 'string' ? { mode: setting } : setting);
}
