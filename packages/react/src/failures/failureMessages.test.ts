// The failure texts a module shows the visitor: each code in each language, worded for the visitor's wallet, the
// TensorPass app on the phone or an account on the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WALLET_FAILURE_CODES, WalletRequestError } from '@tensorpass/aiconnect';
import type { WalletFailureCode } from '@tensorpass/aiconnect';
import { builtInMessages, refusalStep } from '../messages.ts';
import { builtInFailureMessages, failureText } from './failureMessages.ts';

const en = builtInFailureMessages.en;
const failure = (code: WalletFailureCode, status = 403) => new WalletRequestError('technical words', status, undefined,
  code);

// The failures an account signed in on the page can meet, which name no wallet.
const WEB_CODES: WalletFailureCode[] = [
  'plan_inactive', 'plan_budget_spent', 'plan_level_not_included', 'account_signed_out', 'account_no_credit',
  'account_limit', 'conversation_too_long', 'provider_down', 'provider_unreachable', 'model_unavailable',
  'provider_refused',
  'answer_interrupted', 'site_busy', 'site_not_connected', 'site_tools_failed', 'dictation_unavailable',
  'tool_images_unsupported',
];

test('every language words every failure, with its placeholders only and no status or technical word', () => {
  for (const [locale, messages] of Object.entries(builtInFailureMessages)) {
    const lines = [...WALLET_FAILURE_CODES.map((code) => messages.codes[code]), ...Object.values(messages.local),
      ...Object.values(messages.web), messages.generic];
    for (const line of lines) {
      assert.ok(line, `${locale} misses a line`);
      assert.doesNotMatch(line!, /\{(?!account\}|wallet\})|\b\d{3}\b|error|undefined|_/i, `${locale}: ${line}`);
    }
  }
});

test('a failure names the visitor\'s wallet, and the phone and an account on the page have their own words', () => {
  const context = { account: 'TensorPass', messages: en };
  assert.equal(failureText(failure('wallet_locked'), { ...context, host: 'extension' }),
    'AI Wallet is locked. Unlock it, then try again.');
  assert.equal(failureText(failure('wallet_locked'), { ...context, host: 'app' }),
    'TensorPass is locked. Unlock it, then try again.');
  assert.equal(failureText(failure('plan_inactive', 402), { ...context, host: 'local' }),
    'Your TensorPass plan is not active. Choose a plan in TensorPass to keep using it.');
  assert.match(failureText(failure('approval_needed'), { ...context, host: 'local' }),
    /Tap the TensorPass notification/);
  assert.match(failureText(failure('wallet_stopped', 503), { ...context, host: 'local' }),
    /stopped answering on this phone/);
  for (const [locale, messages] of Object.entries(builtInFailureMessages)) {
    for (const code of WEB_CODES) {
      const line = failureText(failure(code), { account: 'OpenRouter', host: null, messages });
      assert.doesNotMatch(line, /AI Wallet|\{wallet\}/, `${locale} ${code}: ${line}`);
    }
  }
});

test('an OpenRouter account with no credit left reads where to add credit, in every language', () => {
  for (const [locale, messages] of Object.entries(builtInFailureMessages)) {
    const line = failureText(failure('account_no_credit', 402), { account: 'OpenRouter', host: null, messages });
    assert.match(line, /https:\/\/openrouter\.ai\/settings\/credits/, `${locale}: ${line}`);
  }
});

test('a failure without a code gets the general line, and an older wallet\'s is read from its status', () => {
  const context = { account: 'ChatGPT', host: 'extension' as const, messages: en };
  assert.equal(failureText(new Error('network down'), context), 'Something went wrong. Try again in a moment.');
  assert.equal(failureText(new WalletRequestError('AI Wallet is locked', 403), context), en.generic);
  assert.match(failureText(new WalletRequestError('ChatGPT answered 429', 429), context),
    /^ChatGPT has reached its usage limit for now\. Try again later, or choose another account in AI Wallet\.$/);
  assert.equal(failureText(Object.assign(new Error('Claude answered 503'), { status: 503 }), { ...context,
    account: 'Claude' }), 'Claude is not answering right now. Try again in a moment.');
});

test('the connect window names the wallet in its steps and words a failure from its code', () => {
  const declined = refusalStep({ message: 'x', reason: 'declined' }, builtInMessages.fr,
    { account: '', host: 'local', messages: builtInFailureMessages.fr });
  assert.equal(declined.text, 'Pour utiliser votre IA ici, connectez à nouveau et approuvez le site dans TensorPass.');
  const locked = refusalStep({ message: 'AI Wallet is locked.', code: 'wallet_locked' }, builtInMessages.en,
    { account: '', host: 'extension', messages: en });
  assert.deepEqual(locked, { title: 'AI Wallet could not connect', text: 'AI Wallet is locked. Unlock it, then try '
    + 'again.', action: 'Try again' });
});
