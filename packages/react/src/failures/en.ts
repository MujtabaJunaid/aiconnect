// The English words of each failure (failureMessages.ts).

import type { FailureMessages } from './failureMessages.ts';

export const enFailures: FailureMessages = {
  codes: {
    plan_inactive: 'Your TensorPass plan is not active. Choose a plan in {wallet} to keep using it.',
    plan_budget_spent: 'Your TensorPass plan has used its budget for this month. Move up to a larger plan in '
      + '{wallet}, or wait for next month.',
    plan_level_not_included: 'Your TensorPass plan does not include this level of intelligence. Pick another level '
      + 'in {wallet}, or move up to a larger plan.',
    account_signed_out: '{account} signed you out. Sign in to {account} again in {wallet}, then try again.',
    account_key_invalid: 'Your {account} API key was refused. Replace it in {wallet}, then try again.',
    account_no_credit: 'Your {account} account has no credit left. Add credit with {account}, or choose another '
      + 'account in {wallet}.',
    account_limit: '{account} has reached its usage limit for now. Try again later, or choose another account in '
      + '{wallet}.',
    conversation_too_long: 'This conversation is longer than {account} can read. Start a new conversation, or send '
      + 'fewer files.',
    provider_down: '{account} is not answering right now. Try again in a moment.',
    provider_unreachable: '{account} could not be reached. Check your internet connection, then try again.',
    model_unavailable: '{account} does not offer this model. Choose another model for this site in {wallet}.',
    provider_refused: '{account} could not answer this question. Try again, or choose another account in {wallet}.',
    answer_interrupted: 'The answer stopped before the end. Ask again to get the whole answer.',
    site_busy: 'This site is asking too many questions at once. Wait a moment, then try again.',
    site_daily_limit: 'This site has used the AI it may use today. Raise its daily limit in {wallet}\'s settings, or '
      + 'try again tomorrow.',
    site_dictation_limit: 'This site has used its minutes of dictation for today. Type your question, or raise the '
      + 'limit in {wallet}\'s settings.',
    wallet_locked: '{wallet} is locked. Unlock it, then try again.',
    wallet_not_set_up: '{wallet} is not set up yet. Open {wallet} to set it up, then try again.',
    no_account: '{wallet} has no AI account yet. Add one in {wallet}, then try again.',
    account_removed: 'The account that was answering was removed from {wallet}. Ask again to answer with another '
      + 'account.',
    site_not_connected: 'This site is not connected to your AI yet. Connect it, then try again.',
    approval_needed: '{wallet} needs your approval for this site. Click Connect your AI to approve it.',
    site_declined: 'You declined this site in {wallet}. Connect again to approve it.',
    wallet_window_closed: 'The {wallet} window closed before the end. Connect again to finish.',
    wallet_stopped: '{wallet} stopped before the end. Try again.',
    answer_stopped: 'The answer was stopped in {wallet}. Ask again when you are ready.',
    wallet_updated: '{wallet} was updated. Reload this page to keep using it.',
    wallet_error: '{wallet} could not answer. Try again in a moment.',
    dictation_unavailable: '{account} cannot take dictation. Type your question, or choose an account with '
      + 'dictation in {wallet}.',
    site_tools_failed: 'This site\'s tools are not responding. Try again in a moment.',
    tool_images_unsupported: '{account} cannot see the images this site\'s tools returned. In {wallet}, choose a '
      + 'model that reads images, then try again.',
  },
  local: {
    approval_needed: 'TensorPass needs your approval for this site. Tap the TensorPass notification to approve it.',
    wallet_window_closed: 'TensorPass closed before the end. Tap Use TensorPass again to finish.',
    wallet_stopped: 'TensorPass stopped answering on this phone. Open TensorPass, then try again.',
  },
  web: {
    plan_inactive: 'Your TensorPass plan is not active. Choose a plan to keep using it.',
    plan_budget_spent: 'Your TensorPass plan has used its budget for this month. Move up to a larger plan, or wait '
      + 'for next month.',
    plan_level_not_included: 'Your TensorPass plan does not include this level of intelligence. Move up to a larger '
      + 'plan to use it.',
    account_signed_out: '{account} signed you out. Connect your AI again to sign in.',
    account_no_credit: 'Your {account} account has no credit left. Add credit at '
      + 'https://openrouter.ai/settings/credits, or sign out to connect another account.',
    account_limit: '{account} has reached its usage limit for now. Try again later.',
    model_unavailable: '{account} does not offer the model this site uses. Connect another account, or try again '
      + 'later.',
    provider_refused: '{account} could not answer this question. Try again in a moment.',
    dictation_unavailable: '{account} cannot take dictation. Type your question instead.',
    tool_images_unsupported: '{account} cannot see the images this site\'s tools returned. Ask a question that '
      + 'needs no images.',
  },
  generic: 'Something went wrong. Try again in a moment.',
};
