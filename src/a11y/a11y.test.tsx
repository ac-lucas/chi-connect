// @vitest-environment jsdom
// Automated accessibility check (axe-core, WCAG 2.0 to 2.2, A and AA rules) on the app as someone first sees it,
// plus the screens one tap away. Catches missing labels, names, roles and structure. It can't judge color contrast
// in this test browser or replace trying it with a screen reader.
import 'fake-indexeddb/auto';
import axe from 'axe-core';
import { render } from 'preact';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function violations() {
  const r = await axe.run(document.body, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } }, // not computable here
  });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
}

async function click(text: string) {
  const b = [...document.querySelectorAll<HTMLElement>('button')].find((x) => x.textContent?.trim().endsWith(text));
  if (!b) throw new Error(`no button "${text}"`);
  b.click();
  await wait(300);
}

describe('accessibility (axe)', () => {
  beforeAll(async () => {
    // No network in tests: the program feed fails and the small built-in program is used.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    window.scrollTo = () => {};
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    document.documentElement.lang = 'en';
    document.title = 'Drawbridge';
    document.body.innerHTML = '<div id="app"></div>';
    // A small program already downloaded, so the app opens on a real day.
    const { setSetting } = await import('../storage/db');
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const at = (h: number) => day.getTime() + h * 3_600_000;
    const session = (id: string, title: string, h: number, topics: string[]) => ({ id, title, start: at(h), end: at(h + 1.5), room: 'Room 1', format: 'papers' as const, topics });
    await setSetting('programFeed', {
      name: 'Test program',
      edition: 'test',
      revision: 1,
      credit: 'Test data',
      sessions: [session('s1', 'Accessibility in Everyday Life', 9, ['accessibility']), session('s2', 'Haptics', 11, ['haptics']), session('s3', 'Games', 14, ['games'])],
    });
    const { App } = await import('../App');
    render(<App />, document.getElementById('app')!);
    await wait(1500);
  }, 20_000);
  afterAll(() => vi.unstubAllGlobals());

  it('the intro, on first open', async () => {
    expect(document.querySelector('main')?.textContent).toContain('1 of 5');
    expect(await violations()).toEqual([]);
    await click('Next');
    await click('Next');
    await click('Next');
    await click('Next');
    expect(await violations()).toEqual([]); // the last slide, with its two choices
    await click('Look around first');
  });

  it('Today', async () => {
    expect(document.querySelector('main')?.textContent).toContain('energy');
    expect(await violations()).toEqual([]);
  });

  it('People', async () => {
    await click('People');
    expect(await violations()).toEqual([]);
  });

  it('You', async () => {
    await click('You');
    expect(await violations()).toEqual([]);
  });

  it('would catch a problem (the check itself works)', async () => {
    const bad = document.createElement('button');
    document.body.append(bad); // a button with no name
    expect((await violations()).some((v) => v.startsWith('button-name'))).toBe(true);
    bad.remove();
  });
});
