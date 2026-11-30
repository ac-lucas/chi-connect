// CPace over ristretto255 with SHA-512: a balanced password-authenticated key exchange (PAKE), following
// draft-irtf-cfrg-cpace (its ristretto255 test vectors for the generator, Y, K and ISK pass in cpace.test.ts).
//
// Why it's here: a six-digit code has only a million values, so anything encrypted with a key made from the code
// alone can be cracked offline. With CPace, both phones put a one-time value on the relay (Y = y·G, where G is made
// from the code), and only someone who knew the code when they took part ends up with the same key. Copying what's
// on the relay gives nothing to crack. Limit: the relay is told the six digits to look the code up, so whoever runs
// it could take part in the exchange itself and stand in the middle of that one request. Group maths comes from
// @noble/curves (audited); this file only arranges it.
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToNumberLE, numberToBytesLE } from '@noble/curves/utils.js';
import { fromBase64Url, toBase64Url } from '../connect/base64url';
import { isElementText, type CpaceShare } from './cpaceText';

export { ELEMENT_CHARS, isElementText, newSid, type CpaceShare } from './cpaceText';

const enc = new TextEncoder();
const Point = ristretto255.Point;
const DSI = enc.encode('CPaceRistretto255');
const DSI_ISK = enc.encode('CPaceRistretto255_ISK');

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

/** SHA-512 reads 128-byte blocks; the draft pads the code out to fill the first one. */
const HASH_BLOCK = 128;

/** The generator for this code and session: nobody can work out y from Y without knowing the code. */
function generator(code: string, sid: Uint8Array, ci: string) {
  const prs = enc.encode(code);
  const pad = Math.max(0, HASH_BLOCK - 1 - lv(prs).length - lv(DSI).length);
  return ristretto255_hasher.deriveToCurve!(sha512(lv(DSI, prs, new Uint8Array(pad), enc.encode(ci), sid)));
}

function randomScalar(): bigint {
  // 64 random bytes reduced mod the group order: no bias worth speaking of.
  return Point.Fn.create(bytesToNumberLE(crypto.getRandomValues(new Uint8Array(64)))) || 1n;
}


const scalarToB64 = (n: bigint) => toBase64Url(numberToBytesLE(n, 32));
const scalarFromB64 = (s: string) => {
  const b = fromBase64Url(s);
  if (b.length !== 32) throw new Error('bad-scalar');
  const k = Point.Fn.create(bytesToNumberLE(b));
  if (k === 0n) throw new Error('bad-scalar');
  return k;
};

/** Start one side: a fresh secret and the public value to send. `ci` names the purpose so keys never cross over. */
export function cpaceStart(code: string, sid: string, ci: string): CpaceShare {
  const y = randomScalar();
  const Y = generator(code, fromBase64Url(sid), ci).multiply(y);
  return { y: scalarToB64(y), Y: toBase64Url(Y.toBytes()) };
}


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

