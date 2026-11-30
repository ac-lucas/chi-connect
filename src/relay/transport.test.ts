import { afterEach, describe, expect, it, vi } from 'vitest';
import { timeoutSignal } from '../util/stream';
import { RelayError, RelayTransport } from './transport';

describe('timeoutSignal', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses AbortSignal.timeout where it exists', () => {
    expect(timeoutSignal(1000)).toBeInstanceOf(AbortSignal);
  });

  it('falls back to AbortController where AbortSignal.timeout is missing', async () => {
    vi.useFakeTimers();
    const Original = AbortSignal;
    vi.stubGlobal('AbortSignal', Object.assign(function () {}, { prototype: Original.prototype }));
    const s = timeoutSignal(50)!;
    expect(s.aborted).toBe(false);
    vi.advanceTimersByTime(60);
    expect(s.aborted).toBe(true);
    vi.useRealTimers();
  });

  it('gives no signal at all where neither exists', () => {
    vi.stubGlobal('AbortSignal', undefined);
    vi.stubGlobal('AbortController', undefined);
    expect(timeoutSignal(50)).toBeUndefined();
  });
});

describe('RelayTransport replies', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
  const relay = () => new RelayTransport('https://relay.example');
  const problem = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof RelayError ? e.problem : `other: ${String(e)}`));

  it('maps a busy or broken relay by status, even when the body is an HTML error page', async () => {
    reply(429, '<html>Too many</html>');
    expect(await problem(relay().redeemCode('123456'))).toBe('slow-down');
    reply(502, '<html>Bad gateway</html>');
    expect(await problem(relay().redeemCode('123456'))).toBe('server');
  });

  it('treats a null or malformed body as a refusal, never a crash', async () => {
    reply(200, 'null');
    expect(await problem(relay().redeemCode('123456'))).toBe('rejected');
    reply(201, '[1,2]');
    expect(await problem(relay().createCode('123456', 'abc'))).toBe('rejected');
    reply(200, 'not json');
    expect(await problem(relay().redeemCode('123456'))).toBe('server');
  });

  it('reads a good reply', async () => {
    reply(200, JSON.stringify({ ct: 'abc' }));
    expect(await relay().redeemCode('123456')).toBe('abc');
    reply(404, '{}');
    expect(await relay().redeemCode('123456')).toBeNull();
    reply(409, '{}');
    expect(await problem(relay().createCode('123456', 'abc'))).toBe('taken');
  });
});
