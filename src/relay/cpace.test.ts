import { sha512 } from '@noble/hashes/sha2.js';
import { describe, expect, it, vi } from 'vitest';
import { fromBase64Url, toBase64Url } from '../connect/base64url';
import { cpaceFinish, cpaceStart, newSid } from './cpace';

describe('CPace', () => {
  it('gives both sides the same key when they used the same code', () => {
    const sid = newSid();
    const a = cpaceStart('482913', sid, 'test');
    const b = cpaceStart('482913', sid, 'test');
    expect(cpaceFinish(a, b.Y, sid, a.Y, b.Y)).toBe(cpaceFinish(b, a.Y, sid, a.Y, b.Y));
  });

  it('gives different keys for a wrong code, another session or another purpose', () => {
    const sid = newSid();
    const a = cpaceStart('482913', sid, 'test');
    const key = (b: ReturnType<typeof cpaceStart>, s = sid) => [cpaceFinish(a, b.Y, s, a.Y, b.Y), cpaceFinish(b, a.Y, s, a.Y, b.Y)];
    const [k1, k2] = key(cpaceStart('482914', sid, 'test'));
    expect(k1).not.toBe(k2);
    const other = newSid();
    const [k3, k4] = key(cpaceStart('482913', other, 'test'));
    expect(k3).not.toBe(k4);
    const [k5, k6] = key(cpaceStart('482913', sid, 'other'));
    expect(k5).not.toBe(k6);
  });

  it('refuses junk and the identity element', () => {
    const sid = newSid();
    const a = cpaceStart('000000', sid, 'test');
    expect(() => cpaceFinish(a, 'A'.repeat(43), sid, a.Y, 'A'.repeat(43))).toThrow();
    expect(() => cpaceFinish(a, 'not-an-element', sid, a.Y, a.Y)).toThrow();
    const zero = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'; // all-zero bytes: the identity
    expect(() => cpaceFinish(a, zero, sid, a.Y, zero)).toThrow();
  });

  it('makes a fresh value every time', () => {
    const sid = newSid();
    expect(cpaceStart('111111', sid, 't').Y).not.toBe(cpaceStart('111111', sid, 't').Y);
  });
});

// Test vectors from draft-irtf-cfrg-cpace, appendix B.3 (ristretto255, SHA-512). The draft's CI is raw bytes; as
// text it's "\x0bA_initiator\x0bB_responder", which encodes back to the same bytes. Its ISK uses associated data
// ("ADa", "ADb") that we don't send, so the ISK check uses the draft's formula with empty associated data.
describe('CPace test vectors', () => {
  const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));
  const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const b64 = (b: Uint8Array) => toBase64Url(b);
  const ci = new TextDecoder().decode(hex('0b415f696e69746961746f720b425f726573706f6e646572'));
  const sid = b64(hex('7e4b4791d6a8ef019b936c79fb7f2c57'));
  const ya = hex('da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08');
  const yb = hex('d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d');
  const Ya = 'd6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b9157';
  const Yb = '3ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f7258';
  const K = '80b69a8a76457ab6a4d7f887a4bf6b55a2f80ac19c333f917a05fc9887c8b40f';

  /** Run cpaceStart with a fixed secret instead of a random one. */
  function startWith(secret: Uint8Array) {
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation((a) => {
      const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      b.fill(0);
      b.set(secret);
      return a;
    });
    try {
      return cpaceStart('Password', sid, ci);
    } finally {
      spy.mockRestore();
    }
  }

  it('makes the draft’s Ya and Yb from ya and yb (so the generator matches)', () => {
    expect(toHex(fromBase64Url(startWith(ya).Y))).toBe(Ya);
    expect(toHex(fromBase64Url(startWith(yb).Y))).toBe(Yb);
  });

  it('gets the draft’s ISK formula, with K from the draft', () => {
    const enc = new TextEncoder();
    const lv = (...parts: Uint8Array[]) => parts.flatMap((p) => [p.length, ...p]); // all parts here are < 128 bytes
    const ref = sha512(new Uint8Array([...lv(enc.encode('CPaceRistretto255_ISK'), fromBase64Url(sid), hex(K)), ...lv(hex(Ya), new Uint8Array(0)), ...lv(hex(Yb), new Uint8Array(0))]));
    const A = b64(hex(Ya));
    const B = b64(hex(Yb));
    expect(cpaceFinish({ y: b64(ya), Y: A }, B, sid, A, B)).toBe(b64(ref.slice(0, 32)));
    expect(cpaceFinish({ y: b64(yb), Y: B }, A, sid, A, B)).toBe(b64(ref.slice(0, 32)));
  });

  it('rejects the draft’s invalid points and accepts its valid one', () => {
    const me = { y: b64(hex('7cd0e075fa7955ba52c02759a6c90dbbfc10e6d40aea8d283e407d88cf538a05')), Y: b64(hex(Ya)) };
    for (const bad of ['2b3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c', '00'.repeat(32), 'ff'.repeat(32)]) {
      expect(() => cpaceFinish(me, b64(hex(bad)), sid, me.Y, b64(hex(bad)))).toThrow();
    }
    const ok = b64(hex('2c3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c'));
    expect(() => cpaceFinish(me, ok, sid, me.Y, ok)).not.toThrow();
  });
});
