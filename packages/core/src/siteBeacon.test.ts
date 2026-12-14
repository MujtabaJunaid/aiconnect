import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteBeacon } from './siteBeacon.ts';

// The record of what a page load announced lives for the whole test process, so each test uses its own keys.
function recorder(): { sent: [string, string][]; send: (address: string, body: string) => boolean } {
  const sent: [string, string][] = [];
  return { sent, send: (address, body) => sent.push([address, body]) > 0 };
}

test('a site with a site key announces each event once to the plan gateway, and one without sends nothing', () => {
  const { sent, send } = recorder();
  const announce = siteBeacon({ siteKey: 'tpk_site', planGateway: 'https://plan.test' }, send);
  announce('load');
  announce('connect');
  announce('connect');
  assert.deepEqual(sent, [
    ['https://plan.test/_plan/explore/seen', '{"key":"tpk_site","event":"load"}'],
    ['https://plan.test/_plan/explore/seen', '{"key":"tpk_site","event":"connect"}'],
  ]);

  const quiet = recorder();
  siteBeacon({}, quiet.send)('load');
  siteBeacon({ siteKey: 'tpk_quiet' }, null)('load');
  assert.deepEqual(quiet.sent, []);
});

test('every client of one page load shares the record, so a second client or a remount sends no second beacon', () => {
  const { sent, send } = recorder();
  const first = siteBeacon({ siteKey: 'tpk_shop', planGateway: 'https://plan.test' }, send);
  first('load');
  const remounted = siteBeacon({ siteKey: 'tpk_shop', planGateway: 'https://plan.test' }, send);
  remounted('load');
  remounted('connect');
  first('connect');
  siteBeacon({ siteKey: 'tpk_blog', planGateway: 'https://plan.test' }, send)('load');
  assert.deepEqual(sent.map(([, body]) => body), [
    '{"key":"tpk_shop","event":"load"}',
    '{"key":"tpk_shop","event":"connect"}',
    '{"key":"tpk_blog","event":"load"}',
  ]);
});
