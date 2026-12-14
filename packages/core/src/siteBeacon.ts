// What a site with a site key tells TensorPass for Explore, the TensorPass app's suggestions of sites: `load`
// once the page built its client, and `connect` once a visitor connected an AI account, which ranks the site
// among the others. Each is sent once a page load at most, with `navigator.sendBeacon`, and carries the key and
// the event alone. The page's origin is a header any client can write, so `load` only asks TensorPass to look:
// TensorPass reads the site itself and lists it once its home page holds the key, or once its
// `/.well-known/tensorpass-site.txt` holds the line `tensorpass-key=<key>`, and counts visitors only then. It
// counts a visitor once a day through a hash of the key and the address under a salt of the day, which it
// deletes the next day. A site without a site key sends nothing.

import { PLAN_GATEWAY } from './webAccounts/tensorPassAccount.ts';

export type SiteEvent = 'load' | 'connect';

export interface SiteBeaconOptions {
  siteKey?: string;
  planGateway?: string;
}

// The browser's way to send a small body that outlives the page, `navigator.sendBeacon` where it exists.
export type SendBeacon = (address: string, body: string) => boolean;

function browserBeacon(): SendBeacon | null {
  if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
    return null;
  }
  return (address, body) => navigator.sendBeacon(address, body);
}

// The events this page load announced, as `<key> <event>`. The module runs once a document, so every client
// the page builds, a client rebuilt when a component mounts again included, shares this record, and a page
// that carries two site keys announces each key once.
const announced = new Set<string>();

// The function that announces an event of the site's page, once a page load for each key. It does nothing
// without a site key or where the browser cannot send a beacon.
export function siteBeacon(
  options: SiteBeaconOptions, send: SendBeacon | null = browserBeacon(),
): (event: SiteEvent) => void {
  const address = `${options.planGateway ?? PLAN_GATEWAY}/_plan/explore/seen`;
  return (event) => {
    const once = `${options.siteKey} ${event}`;
    if (!options.siteKey || !send || announced.has(once)) {
      return;
    }
    announced.add(once);
    send(address, JSON.stringify({ key: options.siteKey, event }));
  };
}
