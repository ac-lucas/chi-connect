// Random IDs. Uses crypto.getRandomValues, which also works on plain-http LAN dev servers
// (crypto.randomUUID needs a secure context).

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

import { toBase64Url } from '../connect/base64url';

export { toBase64Url };

/** What a randomId() looks like: 22 base64url characters. */
export const RANDOM_ID = /^[A-Za-z0-9_-]{22}$/;

/** 128-bit random ID, base64url (22 characters). */
export function randomId(): string {
  return toBase64Url(randomBytes(16));
}
