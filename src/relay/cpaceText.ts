// The small, dependency-free parts of CPace (cpace.ts): format checks and session IDs. Kept apart so the relay
// protocol can check a message's shape without loading the curve maths, which only six-digit codes need.
import { toBase64Url } from '../connect/base64url';

/** A ristretto255 element is 32 bytes: 43 characters in base64url. */
export const ELEMENT_CHARS = 43;
const ELEMENT = /^[A-Za-z0-9_-]{43}$/;

export const isElementText = (s: unknown): s is string => typeof s === 'string' && ELEMENT.test(s);

/** A fresh, public session ID (16 random bytes). */
export const newSid = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)));

export interface CpaceShare {
  /** This side's secret scalar (base64url of 32 little-endian bytes). Keep it only as long as it's needed. */
  y: string;
  /** This side's public element, sent through the relay. */
  Y: string;
}
