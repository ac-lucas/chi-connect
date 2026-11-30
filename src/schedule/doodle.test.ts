import { describe, expect, it } from 'vitest';
import { toBase64Url } from '../model/ids';
import { parseWireInvite } from '../relay/invites';
import { randomId } from '../model/ids';
import { countPoints, decodeDoodle, doodleColor, doodlePath, doodleRecipe, DOODLE_LIMITS, encodeDoodle, generateDoodle, isPromptKey, pickPrompt, PROMPTS, rememberPrompt, RETIRED_PROMPT_KEYS, SHAPE_NAMES, thin, type Doodle } from './doodle';

const sample: Doodle = [
  [
    [10, 20],
    [30, 40],
    [255, 0],
  ],
  [[128, 128]],
];
const raw = (bytes: number[]) => toBase64Url(new Uint8Array(bytes));

describe('doodle encoding', () => {
  it('round-trips and stays small', () => {
    const e = encodeDoodle(sample);
    expect(decodeDoodle(e)).toEqual(sample);
    const g = generateDoodle('x');
    expect(decodeDoodle(encodeDoodle(g))).toEqual(g);
    expect(encodeDoodle(g).length).toBeLessThan(DOODLE_LIMITS.encoded);
  });

  it('refuses anything malformed', () => {
    for (const bad of [undefined, null, 42, {}, [], '', '***', 'a'.repeat(DOODLE_LIMITS.encoded + 1)]) expect(decodeDoodle(bad)).toBeNull();
    expect(decodeDoodle(raw([0]))).toBeNull(); // no strokes
    expect(decodeDoodle(raw([DOODLE_LIMITS.strokes + 1, ...Array(DOODLE_LIMITS.strokes + 1).fill(0)]))).toBeNull(); // too many strokes
    expect(decodeDoodle(raw([1, 0]))).toBeNull(); // empty stroke
    expect(decodeDoodle(raw([1, 2, 1, 1]))).toBeNull(); // says 2 points, has 1
    expect(decodeDoodle(raw([1, 1, 5, 5, 9]))).toBeNull(); // trailing byte
    expect(decodeDoodle(raw([2, 1, 5, 5]))).toBeNull(); // missing second stroke
    // Over the total point budget, even though each stroke is within its own limit.
    const big: number[] = [3];
    for (let s = 0; s < 3; s++) big.push(250, ...Array(500).fill(7));
    expect(decodeDoodle(raw(big))).toBeNull();
  });

  it('draws as numbers only, never text', () => {
    expect(doodlePath(sample)).toMatch(/^[MQLl0-9. -]+$/);
  });

  it('makes the same scribble from the same seed and different ones otherwise', () => {
    expect(generateDoodle('a')).toEqual(generateDoodle('a'));
    expect(generateDoodle('a')).not.toEqual(generateDoodle('b'));
    for (const [x, y] of generateDoodle('c')[0]!) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(255);
    }
    expect(doodleColor('same')).toEqual(doodleColor('same'));
  });

  it('makes many different drawings, each within the limits a hand-drawn one must meet', () => {
    const recipes = new Set<string>();
    const n = 400;
    for (let i = 0; i < n; i++) {
      const seed = `seed-${i}`;
      const { layout, shapes } = doodleRecipe(seed);
      recipes.add(`${layout}:${shapes.join('+')}`);
      expect(new Set(shapes).size).toBe(shapes.length); // no shape twice in one drawing
      const d = generateDoodle(seed);
      expect(d.length).toBeGreaterThan(1);
      expect(d.length).toBeLessThanOrEqual(DOODLE_LIMITS.strokes);
      expect(countPoints(d)).toBeLessThanOrEqual(DOODLE_LIMITS.points);
      expect(decodeDoodle(encodeDoodle(d))).toEqual(d);
    }
    // Nearly every seed gets its own combination of shapes and layout.
    expect(recipes.size).toBeGreaterThan(n * 0.95);
    // And every shape turns up.
    const used = new Set([...Array(n).keys()].flatMap((i) => doodleRecipe(`seed-${i}`).shapes));
    expect(used.size).toBe(SHAPE_NAMES.length);
  });

  it('thins slow strokes but keeps where they end', () => {
    const slow: [number, number][] = Array.from({ length: 50 }, (_, i) => [i, 0]);
    const t = thin(slow, 5);
    expect(t.length).toBeLessThan(15);
    expect(t[0]).toEqual([0, 0]);
    expect(t[t.length - 1]).toEqual([49, 0]);
  });

  it('prefers prompts you haven’t drawn, then the one drawn longest ago', () => {
    const keys = Object.keys(PROMPTS);
    expect(keys.length).toBeGreaterThan(5);
    const allButTwo = keys.slice(0, -2);
    for (let i = 0; i < 30; i++) expect(keys.slice(-2)).toContain(pickPrompt(undefined, allButTwo));
    // Everything drawn: the oldest comes back, but never the one already on screen.
    expect(pickPrompt(undefined, keys)).toBe(keys[0]);
    expect(pickPrompt(keys[0] as never, keys)).toBe(keys[1]);
    // Remembering moves a prompt to newest, drops repeats and retired keys.
    expect(rememberPrompt(['coffee', 'bag', 'shoes'], 'bag')).toEqual(['shoes', 'bag']);
    expect(rememberPrompt(['bag'], 'not-a-prompt')).toEqual(['bag']);
    expect(rememberPrompt(keys, 'bag').length).toBe(keys.length);
  });

  it('picks known prompts, and a different one when shuffling', () => {
    const k = pickPrompt();
    expect(isPromptKey(k)).toBe(true);
    for (let i = 0; i < 20; i++) expect(pickPrompt(k)).not.toBe(k);
    expect(isPromptKey('toString')).toBe(false);
    expect(isPromptKey('__proto__')).toBe(false);
    expect(Object.keys(PROMPTS).length).toBeGreaterThanOrEqual(5);
    // Retired keys are never reused, and an invite carrying one is treated as having no prompt.
    for (const k of RETIRED_PROMPT_KEYS) {
      expect(isPromptKey(k)).toBe(false);
      expect(Object.keys(PROMPTS)).not.toContain(k);
    }
  });
});

describe('doodles in invites from another phone', () => {
  const base = () => ({ id: randomId(), kind: 'meal', start: Date.now() + 3_600_000, end: Date.now() + 7_200_000 });
  it('keeps a valid doodle and prompt', () => {
    const w = parseWireInvite({ ...base(), doodle: encodeDoodle(sample), prompt: 'shoes' });
    expect(w?.doodle && decodeDoodle(w.doodle)).toEqual(sample);
    expect(w?.prompt).toBe('shoes');
  });
  it('drops a bad doodle or unknown prompt but keeps the invite', () => {
    const w = parseWireInvite({ ...base(), doodle: raw([1, 3, 1]), prompt: 'coffee' }); // a retired prompt
    expect(w).not.toBeNull();
    expect(w?.doodle).toBeUndefined();
    expect(w?.prompt).toBeUndefined();
  });
});

describe('picked drawings', () => {
  it('are recognized after a trip through the wire format, and named', async () => {
    const { pickedDoodle, pickedName, encodeDoodle, decodeDoodle, makeForMe, PICKED_KEYS, SHAPE_NAMES, DOODLE_LIMITS, countPoints } = await import('./doodle');
    for (const k of PICKED_KEYS) {
      for (const s of SHAPE_NAMES) {
        const d = pickedDoodle(k, s);
        expect(d.length).toBeGreaterThan(0);
        expect(d.length).toBeLessThanOrEqual(DOODLE_LIMITS.strokes);
        expect(countPoints(d)).toBeLessThanOrEqual(DOODLE_LIMITS.points);
        expect(pickedName(decodeDoodle(encodeDoodle(d)))).toMatch(/ and /);
      }
    }
    expect(pickedName(pickedDoodle('bridge', 'star'))).toBe('a bridge and a star');
    expect(pickedName(makeForMe())).not.toBeNull();
  });

  it('never claims a hand drawing', async () => {
    const { pickedName } = await import('./doodle');
    expect(pickedName([[[10, 10], [200, 200]]])).toBeNull();
    expect(pickedName([])).toBeNull();
  });
});
