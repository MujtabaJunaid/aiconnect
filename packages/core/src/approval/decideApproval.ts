// The decision order of tool approval, the same in every mode, as a pure function. A tool the model was not offered
// is refused. The site's rules come next, and the first one that matches settles the call, so `deny` holds even in
// Trust and `ask` shows a card even in Auto. A kind of call the visitor approved for the conversation runs next, then
// a tool its server annotated `readOnlyHint`, and the mode settles what is left. A stronger effect, such as a second
// factor, takes its place in `EFFECT_VERDICTS` and keeps this order.

import type { ToolCall, ToolDefinition } from '../types.ts';
import type {
  ApprovalDecision, ApprovalEffect, ApprovalMode, ApprovalPolicy, ApprovalRule,
} from './approvalPolicy.ts';

export interface ApprovalQuestion {
  call: ToolCall;
  // The definition of the tool the model was offered under the call's name, or undefined when it was offered none.
  tool: ToolDefinition | undefined;
  policy: ApprovalPolicy;
  // The tools the visitor approved for the rest of the conversation.
  approvedKinds: ReadonlySet<string>;
}

type SingleEffect = Extract<ApprovalEffect, string>;

const EFFECT_VERDICTS: Record<SingleEffect, ApprovalDecision['verdict']> = {
  allow: 'run',
  ask: 'ask',
  deny: 'deny',
  verify: 'verify',
  cosign: 'cosign',
};

function verdictOfEffect(effect: ApprovalEffect): ApprovalDecision['verdict'] {
  return typeof effect === 'string' ? EFFECT_VERDICTS[effect] : 'verifyAndCosign';
}

const MODE_VERDICTS: Record<ApprovalMode, ApprovalDecision['verdict']> = {
  ask: 'ask',
  auto: 'classify',
  trust: 'run',
};

const escaped = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

// Whether a rule's `tool` names this tool: the name itself, a name with `*` for any characters, or a pattern.
export function namesTool(pattern: string | RegExp, name: string): boolean {
  // A pattern with the global or sticky flag keeps its position between tests, so it is read without them.
  if (pattern instanceof RegExp) {
    return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, '')).test(name);
  }
  if (!pattern.includes('*')) {
    return pattern === name;
  }
  return new RegExp(`^${pattern.split('*').map(escaped).join('.*')}$`).test(name);
}

// A `when` that throws matches the rules that hold a call back and misses the rule that lets it through.
function argumentsMatch(rule: ApprovalRule, args: Record<string, unknown>): boolean {
  if (!rule.when) {
    return true;
  }
  try {
    return rule.when(args) === true;
  } catch {
    return rule.effect !== 'allow';
  }
}

export function matchingRule(rules: ApprovalRule[] | undefined, call: ToolCall): ApprovalRule | undefined {
  return rules?.find((rule) => namesTool(rule.tool, call.name) && argumentsMatch(rule, call.arguments));
}

export function decideApproval({ call, tool, policy, approvedKinds }: ApprovalQuestion): ApprovalDecision {
  if (!tool) {
    return { verdict: 'deny', reason: 'notOffered' };
  }
  const rule = matchingRule(policy.rules, call);
  if (rule) {
    return { verdict: verdictOfEffect(rule.effect), reason: 'rule' };
  }
  if (approvedKinds.has(call.name)) {
    return { verdict: 'run', reason: 'kind' };
  }
  if (tool.annotations?.readOnlyHint === true) {
    return { verdict: 'run', reason: 'readOnly' };
  }
  return { verdict: MODE_VERDICTS[policy.mode ?? 'ask'], reason: 'mode' };
}
