import { describe, expect, it } from 'vitest';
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
