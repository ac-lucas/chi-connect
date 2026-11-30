import { describe, expect, it, vi } from 'vitest';
import { readCapped, readTextCapped } from './stream';

/** A body that arrives in chunks and has no Content-Length, like a streamed reply. */
function chunked(parts: number[], onCancel = () => {}) {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < parts.length) c.enqueue(new Uint8Array(parts[i++]!).fill(97));
      else c.close();
    },
    cancel: onCancel,
  });
}

describe('size-capped reads', () => {
  it('reads a body under the limit', async () => {
    expect(await readCapped(chunked([3, 4]), 10)).toHaveLength(7);
    expect(await readTextCapped(new Response('hello'), 10)).toBe('hello');
  });

  it('refuses a Content-Length over the limit without reading', async () => {
    const res = new Response('x'.repeat(20), { headers: { 'Content-Length': '20' } });
    await expect(readTextCapped(res, 10)).rejects.toThrow('too-large');
  });

  it('stops a stream with no length once it passes the limit, and cancels it', async () => {
    const cancel = vi.fn();
    await expect(readCapped(chunked([6, 6, 6], cancel), 10)).rejects.toThrow('too-large');
    expect(cancel).toHaveBeenCalled();
    await expect(readTextCapped(new Response(chunked([6, 6])), 10)).rejects.toThrow('too-large');
  });
});
