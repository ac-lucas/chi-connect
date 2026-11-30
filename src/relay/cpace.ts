// CPace over ristretto255 with SHA-512: a balanced password-authenticated key exchange (PAKE), following the
// structure of draft-irtf-cfrg-cpace (not checked against its test vectors: verify before claiming interop).
//
// Why it's here: a six-digit code has only a million values, so anything encrypted with a key made from the code
// alone can be cracked offline by whoever runs the relay. With CPace, both phones put a one-time value on the relay
// (Y = y·G, where G is made from the code), and only someone who knew the code when they took part ends up with the
// same key. Watching the relay gives nothing to crack; a relay that interferes gets one guess per code, then it's
// burned. Group maths comes from @noble/curves (audited); this file only arranges it.
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { fromBase64Url, toBase64Url } from '../connect/base64url';

const enc = new TextEncoder();
const Point = ristretto255.Point;
const DSI = enc.encode('CPaceRistretto255');
const DSI_ISK = enc.encode('CPaceRistretto255_ISK');
/** A ristretto255 element is 32 bytes: 43 characters in base64url. */
export const ELEMENT_CHARS = 43;
const ELEMENT = /^[A-Za-z0-9_-]{43}$/;

/** Length-prefixed concatenation (the draft's lv_cat): each part's length as LEB128, then the part. */
function lv(...parts: Uint8Array[]): Uint8Array {
  const out: number[] = [];
  for (const p of parts) {
    if (p.length > 4096) throw new Error('too-long');
    let n = p.length;
    do {
      const byte = n & 0x7f;
      n >>>= 7;
      out.push(n ? byte | 0x80 : byte);
    } while (n);
    out.push(...p);
  }
  return new Uint8Array(out);
}

/** The generator for this code and session: nobody can work out y from Y without knowing the code. */
function generator(code: string, sid: Uint8Array, ci: string) {
  return ristretto255_hasher.deriveToCurve!(sha512(lv(DSI, enc.encode(code), new Uint8Array(0), enc.encode(ci), sid)));
}

function randomScalar(): bigint {
  // 64 random bytes reduced mod the group order: no bias worth speaking of.
  const b = crypto.getRandomValues(new Uint8Array(64));
  let n = 0n;
  for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]!);
  return Point.Fn.create(n) || 1n;
}

export interface CpaceShare {
  /** This side's secret scalar (base64url of 32 little-endian bytes). Keep it only as long as it's needed. */
  y: string;
  /** This side's public element, sent through the relay. */
  Y: string;
}

const scalarToB64 = (n: bigint) => {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number((n >> BigInt(8 * i)) & 0xffn);
  return toBase64Url(out);
};
const scalarFromB64 = (s: string) => {
  const b = fromBase64Url(s);
  if (b.length !== 32) throw new Error('bad-scalar');
  let n = 0n;
  for (let i = 31; i >= 0; i--) n = (n << 8n) | BigInt(b[i]!);
  const k = Point.Fn.create(n);
  if (k === 0n) throw new Error('bad-scalar');
  return k;
};

/** Start one side: a fresh secret and the public value to send. `ci` names the purpose so keys never cross over. */
export function cpaceStart(code: string, sid: string, ci: string): CpaceShare {
  const y = randomScalar();
  const Y = generator(code, fromBase64Url(sid), ci).multiply(y);
  return { y: scalarToB64(y), Y: toBase64Url(Y.toBytes()) };
}

export const isElementText = (s: unknown): s is string => typeof s === 'string' && ELEMENT.test(s);

/**
 * The shared key (base64url, 256 bits) from my secret and their public value. Throws on anything that isn't a
 * valid, non-identity element, so a crafted value can't force a known key. `initiator` and `responder` are the two
 * public values in a fixed order, so both sides hash the same transcript.
 */
export function cpaceFinish(mine: CpaceShare, theirY: string, sid: string, initiator: string, responder: string): string {
  if (!isElementText(theirY) || !isElementText(initiator) || !isElementText(responder)) throw new Error('bad-element');
  const P = Point.fromBytes(fromBase64Url(theirY)); // canonical decoding only; throws otherwise
  if (P.is0()) throw new Error('bad-element');
  const K = P.multiply(scalarFromB64(mine.y));
  if (K.is0()) throw new Error('bad-element');
  const transcript = new Uint8Array([...lv(fromBase64Url(initiator), new Uint8Array(0)), ...lv(fromBase64Url(responder), new Uint8Array(0))]);
  const isk = sha512(new Uint8Array([...lv(DSI_ISK, fromBase64Url(sid), K.toBytes()), ...transcript]));
  return toBase64Url(isk.slice(0, 32));
}

/** A fresh, public session ID (16 random bytes). */
export const newSid = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
