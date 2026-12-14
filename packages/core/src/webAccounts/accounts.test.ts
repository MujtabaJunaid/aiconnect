import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HttpFetch } from './openAiCompatibleSession.ts';
import { openRouterAccount } from './openRouterAccount.ts';
import { tensorPassAccount } from './tensorPassAccount.ts';
import { WebAccountStore } from './webAccountStore.ts';
import type { WebCredential } from './webAccountStore.ts';

interface Call {
  url: string;
  headers: Headers;
  body: string;
}

function played(answer: (call: Call) => Response): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      const call = { url, headers: new Headers(init.headers), body: String(init.body) };
      calls.push(call);
      return answer(call);
    },
  };
}

const form = (call: Call) => Object.fromEntries(new URLSearchParams(call.body));
const chatStream = () => new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n');
const AUTHORIZE = { redirectUri: 'https://shop.example/books', state: 's1', challenge: 'c'.repeat(43) };

test('OpenRouter\'s sign in carries the callback and the challenge, and its code becomes a key', async () => {
  const { fetch, calls } = played(() => Response.json({ key: 'sk-or-v1-abc' }));
  const account = openRouterAccount('openrouter/auto', { fetch });
  const url = new URL(account.authorizeUrl(AUTHORIZE));
  assert.equal(`${url.origin}${url.pathname}`, 'https://openrouter.ai/auth');
  assert.equal(url.searchParams.get('callback_url'), AUTHORIZE.redirectUri);
  assert.equal(url.searchParams.get('code_challenge'), AUTHORIZE.challenge);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('key_label'), 'shop.example');
  assert.equal(url.searchParams.get('expiration'), '30-days');
  const credential = await account.exchange({ code: 'code-1', verifier: 'v-1', redirectUri: AUTHORIZE.redirectUri });
  assert.deepEqual(credential, { account: 'openrouter', key: 'sk-or-v1-abc' });
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/auth/keys');
  assert.deepEqual(JSON.parse(calls[0].body), { code: 'code-1', code_verifier: 'v-1', code_challenge_method: 'S256' });
});

test('an OpenRouter code it refuses fails the exchange with its message', async () => {
  const { fetch } = played(() => Response.json({ error: { message: 'Invalid code' } }, { status: 400 }));
  await assert.rejects(openRouterAccount('m', { fetch }).exchange({ code: 'x', verifier: 'v', redirectUri: 'r' }), {
    message: 'Invalid code',
  });
});

test('an OpenRouter key\'s page is named by the SHA-256 of the key, which its sign out leaves active', async () => {
  const { fetch, calls } = played(() => Response.json({}));
  const account = openRouterAccount('m', { fetch });
  // The SHA-256 of `abc` in lowercase hexadecimal, from FIPS 180-2's test vectors.
  assert.equal(await account.keyPage?.({ account: 'openrouter', key: 'abc' }),
    'https://openrouter.ai/keys/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  await account.revoke({ account: 'openrouter', key: 'abc' });
  assert.equal(calls.length, 0);
});

// OpenRouter's catalog entry of a model, as https://openrouter.ai/api/v1/models/{author}/{slug}/endpoints gives it.
const catalogEntry = (id: string, inputModalities: string[]) => Response.json({
  data: { id, architecture: { modality: `${inputModalities.join('+')}->text`, input_modalities: inputModalities } },
});

test('an OpenRouter model reads what OpenRouter\'s catalog lists as its input modalities', async () => {
  const { fetch, calls } = played((call) => (call.url.includes('gpt-4o-mini')
    ? catalogEntry('openai/gpt-4o-mini', ['text', 'image', 'file'])
    : catalogEntry('meta-llama/llama-3.3-70b-instruct:free', ['text'])));
  assert.deepEqual(await openRouterAccount('openai/gpt-4o-mini', { fetch }).reads?.(), { image: true, pdf: true });
  assert.deepEqual(await openRouterAccount('meta-llama/llama-3.3-70b-instruct:free', { fetch }).reads?.(),
    { image: false, pdf: false });
  assert.deepEqual(calls.map((call) => call.url), [
    'https://openrouter.ai/api/v1/models/openai/gpt-4o-mini/endpoints',
    'https://openrouter.ai/api/v1/models/meta-llama/llama-3.3-70b-instruct%3Afree/endpoints',
  ]);
  assert.equal(calls[0].headers.has('authorization'), false);
});

test('a model OpenRouter\'s catalog does not list leaves what it reads unknown', async () => {
  const { fetch } = played(() => Response.json({ error: { message: 'Not Found', code: 404 } }, { status: 404 }));
  await assert.rejects(openRouterAccount('nobody/nothing', { fetch }).reads!(), { message: 'Not Found' });
});

const PLAN = { gateway: 'https://gateway.test', siteKey: 'tpk_site', level: 'smart' as const };

test('TensorPass\'s sign in names the site key and trades the code with its verifier and address', async () => {
  const tokens = { access_token: 'tpp-1', refresh_token: 'tpr-1', expires_in: 900 };
  const { fetch, calls } = played(() => Response.json(tokens));
  const account = tensorPassAccount({ ...PLAN, fetch });
  const url = new URL(account.authorizeUrl(AUTHORIZE));
  assert.equal(`${url.origin}${url.pathname}`, 'https://gateway.test/signin');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: 'code', client_id: 'tpk_site', redirect_uri: AUTHORIZE.redirectUri,
    code_challenge: AUTHORIZE.challenge, code_challenge_method: 'S256', state: 's1',
  });
  const before = Date.now();
  const credential = await account.exchange({ code: 'code-1', verifier: 'v-1', redirectUri: AUTHORIZE.redirectUri });
  assert.equal(credential.account, 'tensorpass');
  assert.ok(credential.account === 'tensorpass' && credential.expiresAt >= before + 900_000);
  assert.equal(calls[0].url, 'https://gateway.test/oauth/token');
  assert.deepEqual(form(calls[0]), {
    client_id: 'tpk_site', grant_type: 'authorization_code', code: 'code-1', code_verifier: 'v-1',
    redirect_uri: AUTHORIZE.redirectUri,
  });
});

test('a renewal the gateway limits keeps the credential and says the account is limited', async () => {
  const { fetch } = played((call) => (call.url.endsWith('/oauth/token')
    ? Response.json({ error: { message: 'slow down' } }, { status: 429 })
    : chatStream()));
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000 });
  const session = tensorPassAccount({ ...PLAN, fetch }).session(store, () => assert.fail('signed out'));
  await assert.rejects(session.chat({ messages: [{ role: 'user', content: 'Hello' }] }), {
    status: 429, code: 'account_limit', message: 'TensorPass: slow down',
  });
  assert.equal(store.read()?.account === 'tensorpass' && store.read()?.refreshToken, 'tpr-1');
});

test('a renewal the page cannot send keeps the credential and says the gateway could not be reached', async () => {
  const fetch: HttpFetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000 });
  const session = tensorPassAccount({ ...PLAN, fetch }).session(store, () => assert.fail('signed out'));
  await assert.rejects(session.chat({ messages: [{ role: 'user', content: 'Hello' }] }), {
    status: 502, code: 'provider_unreachable', message: 'TensorPass: Failed to fetch',
  });
  assert.equal(store.read()?.account === 'tensorpass' && store.read()?.refreshToken, 'tpr-1');
});

test('a TensorPass token near its end is renewed before the chat, which asks for the plan\'s level', async () => {
  const { fetch, calls } = played((call) => (call.url.endsWith('/oauth/token')
    ? Response.json({ access_token: 'tpp-2', refresh_token: 'tpr-2', expires_in: 900 })
    : chatStream()));
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000 });
  const session = tensorPassAccount({ ...PLAN, fetch }).session(store, () => assert.fail('signed out'));
  const response = await session.chat({ messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(response.message.content, 'Hi');
  assert.deepEqual(form(calls[0]), { client_id: 'tpk_site', grant_type: 'refresh_token', refresh_token: 'tpr-1' });
  assert.equal(calls[1].url, 'https://gateway.test/v1/chat/completions');
  assert.equal(calls[1].headers.get('authorization'), 'Bearer tpp-2');
  assert.equal(JSON.parse(calls[1].body).model, 'smart');
  assert.equal(store.read()?.account === 'tensorpass' && store.read()?.refreshToken, 'tpr-2');
});

test('a refresh token the gateway refuses signs the visitor out, and sign out revokes the refresh token', async () => {
  const { fetch, calls } = played((call) => (call.url.endsWith('/oauth/token')
    ? Response.json({ error: 'invalid_grant' }, { status: 400 })
    : Response.json({ error: { message: 'This plan token is not valid.' } }, { status: 401 })));
  const store = new WebAccountStore(null);
  const held = {
    account: 'tensorpass' as const, accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000,
  };
  store.save(held);
  let signedOut = 0;
  const account = tensorPassAccount({ ...PLAN, fetch });
  await assert.rejects(account.session(store, () => (signedOut += 1)).chat({ messages: [] }), { status: 401 });
  assert.ok(signedOut >= 1);
  await account.revoke(held);
  assert.equal(calls.at(-1)?.url, 'https://gateway.test/oauth/revoke');
  assert.deepEqual(form(calls.at(-1)!), { client_id: 'tpk_site', token: 'tpr-1' });
});

test('a refresh token another tab spent while the renewal was on its way keeps the visitor signed in', async () => {
  const store = new WebAccountStore(null);
  const { fetch, calls } = played((call) => {
    if (call.url.endsWith('/oauth/token')) {
      // Another tab, or a sign in in another tab, saved a newer credential, and the gateway refuses tpr-1.
      store.save({ account: 'tensorpass', accessToken: 'tpp-2', refreshToken: 'tpr-2',
        expiresAt: Date.now() + 900_000 });
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return chatStream();
  });
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000 });
  const session = tensorPassAccount({ ...PLAN, fetch }).session(store, () => assert.fail('signed out'));
  const response = await session.chat({ messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(response.message.content, 'Hi');
  assert.equal(form(calls[0]).refresh_token, 'tpr-1');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].headers.get('authorization'), 'Bearer tpp-2');
  assert.equal(store.read()?.account === 'tensorpass' && store.read()?.refreshToken, 'tpr-2');
});

test('a refused refresh token that is still the one stored signs the visitor out of it', async () => {
  const { fetch } = played(() => Response.json({ error: 'invalid_grant' }, { status: 400 }));
  const store = new WebAccountStore(null);
  const held = {
    account: 'tensorpass' as const, accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000,
  };
  store.save(held);
  const refused: WebCredential[] = [];
  const access = tensorPassAccount({ ...PLAN, fetch }).plan!(store, (credential) => refused.push(credential));
  await assert.rejects(access.subscription());
  assert.deepEqual(refused, [held]);
});

test('a renewal that lands after a sign in in another tab keeps the newer credential', async () => {
  const store = new WebAccountStore(null);
  const newer = {
    account: 'tensorpass' as const, accessToken: 'tpp-9', refreshToken: 'tpr-9', expiresAt: Date.now() + 900_000,
  };
  const { fetch, calls } = played((call) => {
    if (call.url.endsWith('/oauth/token')) {
      // A sign in in another tab saves without the renewal's lock, while tpr-1 is on its way.
      store.save(newer);
      return Response.json({ access_token: 'tpp-2', refresh_token: 'tpr-2', expires_in: 900 });
    }
    return chatStream();
  });
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 10_000 });
  const session = tensorPassAccount({ ...PLAN, fetch }).session(store, () => assert.fail('signed out'));
  await session.chat({ messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(calls[1].headers.get('authorization'), 'Bearer tpp-9');
  assert.deepEqual(store.read(), newer);
});

test('a TensorPass account without a plan reads the plans and the billing page with its web token', async () => {
  const plans = [{ id: 'pro', name: 'Pro', levels: ['quick', 'smart'], price: { amount: 2000, currency: 'usd' } }];
  const gateway = played((call) => {
    if (call.url.endsWith('/v1/chat/completions')) {
      const error = { type: 'plan_error', code: 'plan_inactive', message: 'This plan has no active subscription.' };
      return Response.json({ error }, { status: 402 });
    }
    if (call.url.endsWith('/_plan/web/subscription')) {
      return Response.json({ status: 'none', plan: null, levels: [], plans });
    }
    return JSON.parse(call.body).plan === 'pro'
      ? Response.json({ url: 'https://gateway.test/billing?ticket=t&view=subscribe&plan=pro&from=site' })
      : Response.json({ error: { code: 'plan_unknown', message: 'No such plan.' } }, { status: 400 });
  });
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000 });
  const account = tensorPassAccount({ gateway: 'https://gateway.test', siteKey: 'tpk_site', level: 'quick',
    fetch: gateway.fetch });
  await assert.rejects(account.session(store, () => undefined).chat({ messages: [{ role: 'user', content: 'Hey' }] }),
    { status: 402, code: 'plan_inactive' });
  const access = account.plan!(store, () => undefined);
  assert.deepEqual((await access.subscription()).plans, plans);
  assert.match(await access.billingPage('pro'), /view=subscribe&plan=pro/);
  await assert.rejects(access.billingPage('gold'), { status: 400, code: 'provider_refused' });
  assert.ok(gateway.calls.every((call) => call.headers.get('authorization') === 'Bearer tpp-1'));
});

test('a plan call or a code exchange the page cannot send says the gateway could not be reached', async () => {
  const fetch: HttpFetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000 });
  const account = tensorPassAccount({ ...PLAN, fetch });
  const access = account.plan!(store, () => assert.fail('signed out'));
  const unreachable = { status: 502, code: 'provider_unreachable', message: 'TensorPass: Failed to fetch' };
  await assert.rejects(access.subscription(), unreachable);
  await assert.rejects(access.billingPage('pro'), unreachable);
  await assert.rejects(account.exchange({ code: 'x', verifier: 'v', redirectUri: 'r' }), unreachable);
});

test('a code exchange the page stopped keeps its abort', async () => {
  const stop = new AbortController();
  const fetch: HttpFetch = async () => {
    stop.abort();
    throw new DOMException('The operation was aborted.', 'AbortError');
  };
  await assert.rejects(tensorPassAccount({ ...PLAN, fetch }).exchange({
    code: 'x', verifier: 'v', redirectUri: 'r', signal: stop.signal,
  }), { name: 'AbortError' });
});

test('a plan reply with no status or no list of plans fails with provider_down', async () => {
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000 });
  for (const body of ['null', '{}', '{"status":"none","plans":null}', '{"plans":[]}']) {
    const fetch = played(() => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const access = tensorPassAccount({ ...PLAN, fetch: fetch.fetch }).plan!(store, () => undefined);
    await assert.rejects(access.subscription(), {
      name: 'WalletRequestError', status: 502, code: 'provider_down', message: 'TensorPass: the plan sent no plans',
    });
  }
});

test('a plan reply whose body is not a JSON object fails with a wallet error', async () => {
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000 });
  const planOf = (answer: () => Response) =>
    tensorPassAccount({ ...PLAN, fetch: played(answer).fetch }).plan!(store, () => undefined);
  for (const body of ['null', '42', '"down"', '[]']) {
    const failed = planOf(() => new Response(body, { status: 500, headers: { 'Content-Type': 'application/json' } }));
    await assert.rejects(failed.subscription(),
      { name: 'WalletRequestError', status: 500, code: 'provider_down', message: 'TensorPass: the plan answered 500' });
    const empty = planOf(() => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await assert.rejects(empty.billingPage('pro'),
      { status: 502, code: 'provider_down', message: 'TensorPass: the plan sent no billing page' });
  }
});

test('a developer\'s devId goes with the sign in and in a header on every call to the gateway', async () => {
  const devId = 'CkGjwUJL7S9F2FYyvFnh1ShgznwmoafdqD2BXZMzNnca';
  const gateway = played((call) => (call.url.endsWith('/_plan/web/subscription')
    ? Response.json({ status: 'none', plan: null, levels: [], plans: [] })
    : chatStream()));
  const store = new WebAccountStore(null);
  store.save({ account: 'tensorpass', accessToken: 'tpp-1', refreshToken: 'tpr-1', expiresAt: Date.now() + 600_000 });
  const account = tensorPassAccount({ ...PLAN, devId, fetch: gateway.fetch });
  assert.equal(new URL(account.authorizeUrl(AUTHORIZE)).searchParams.get('dev_id'), devId);
  await account.session(store, () => undefined).chat({ messages: [{ role: 'user', content: 'Hey' }] });
  await account.plan!(store, () => undefined).subscription();
  assert.deepEqual(gateway.calls.map((call) => call.headers.get('x-tensorpass-dev-id')), [devId, devId]);
  const without = tensorPassAccount({ ...PLAN, fetch: gateway.fetch });
  assert.equal(new URL(without.authorizeUrl(AUTHORIZE)).searchParams.has('dev_id'), false);
});
