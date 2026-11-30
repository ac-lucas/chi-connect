// The meetup doodle (F27): whoever sends an invite draws a quick doodle (or lets the app make one), and everyone who
// says yes holds the same doodle up to find each other. It travels inside the encrypted invite as a few hundred
// bytes of stroke points. Untrusted on arrival: decodeDoodle checks every byte.
import { fromBase64Url, toBase64Url } from '../connect/base64url';
import { CARD_COLORS } from './colors';

/** A point on a 256 x 256 grid. */
export type Point = readonly [number, number];
/** One or more strokes; each stroke is one or more points. */
export type Doodle = readonly (readonly Point[])[];

export const DOODLE_LIMITS = {
  strokes: 24,
  /** Points in one stroke (stored as one byte). */
  strokePoints: 255,
  /** Points in the whole doodle. */
  points: 600,
  /** Encoded length: 1 + 24 + 1200 bytes at most, as base64url. */
  encoded: 1700,
} as const;

const GRID = 255;
const clampByte = (n: number) => Math.max(0, Math.min(GRID, Math.round(n)));

/** Bytes: [stroke count] then, per stroke, [point count, x1, y1, x2, y2, …]. */
export function encodeDoodle(d: Doodle): string {
  const bytes: number[] = [d.length];
  for (const s of d) {
    bytes.push(s.length);
    for (const [x, y] of s) bytes.push(clampByte(x), clampByte(y));
  }
  return toBase64Url(new Uint8Array(bytes));
}

/** A doodle from another phone, or null if anything about it is off. */
export function decodeDoodle(v: unknown): Doodle | null {
  if (typeof v !== 'string' || v.length === 0 || v.length > DOODLE_LIMITS.encoded) return null;
  let b: Uint8Array;
  try {
    b = fromBase64Url(v);
  } catch {
    return null;
  }
  const strokes = b[0] ?? 0;
  if (strokes < 1 || strokes > DOODLE_LIMITS.strokes) return null;
  const out: Point[][] = [];
  let i = 1;
  let total = 0;
  for (let s = 0; s < strokes; s++) {
    const n = b[i++];
    if (n === undefined || n < 1) return null;
    total += n;
    if (total > DOODLE_LIMITS.points || i + n * 2 > b.length) return null;
    const pts: Point[] = [];
    for (let p = 0; p < n; p++, i += 2) pts.push([b[i]!, b[i + 1]!]);
    out.push(pts);
  }
  return i === b.length ? out : null; // no trailing bytes
}

/** Drop points closer than `min` to the last kept one, so a slow stroke doesn't use up the budget. */
export function thin(points: readonly Point[], min = 3): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) out.push(p);
  }
  const end = points[points.length - 1];
  if (end && out[out.length - 1] !== end && out.length > 1) out[out.length - 1] = end; // keep where the stroke stopped
  return out;
}

export const countPoints = (d: Doodle) => d.reduce((n, s) => n + s.length, 0);

/** Small, fast, seeded random numbers (not for security: only to draw the same scribble on every phone). */
function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shapes on a -1..1 box, as one or more strokes. Simple enough to say out loud: "mine's the house and the bolt". */
type Local = [number, number][];
const TAU = Math.PI * 2;
const curve = (n: number, f: (t: number) => [number, number]): Local => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const poly = (...pts: [number, number][]): Local => pts;

const SHAPES: Record<string, (r: () => number) => Local[]> = {
  circle: () => [curve(36, (t) => [Math.cos(t * TAU), Math.sin(t * TAU)])],
  square: () => [poly([-0.85, -0.85], [0.85, -0.85], [0.85, 0.85], [-0.85, 0.85], [-0.85, -0.85])],
  triangle: () => [poly([0, -0.95], [0.95, 0.8], [-0.95, 0.8], [0, -0.95])],
  diamond: () => [poly([0, -1], [0.7, 0], [0, 1], [-0.7, 0], [0, -1])],
  star: () => [curve(10, (t) => {
    const a = t * TAU - Math.PI / 2;
    const rr = Math.round(t * 10) % 2 ? 0.42 : 1;
    return [Math.cos(a) * rr, Math.sin(a) * rr];
  })],
  spiral: () => [curve(44, (t) => [t * Math.cos(t * 2 * TAU), t * Math.sin(t * 2 * TAU)])],
  zigzag: () => [poly([-1, 0.35], [-0.6, -0.35], [-0.2, 0.35], [0.2, -0.35], [0.6, 0.35], [1, -0.35])],
  wave: () => [curve(32, (t) => [-1 + 2 * t, 0.4 * Math.sin(t * 2 * TAU)])],
  plus: () => [poly([0, -0.9], [0, 0.9]), poly([-0.9, 0], [0.9, 0])],
  heart: () => [curve(40, (t) => {
    const a = t * TAU;
    return [(16 * Math.sin(a) ** 3) / 17, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17];
  })],
  cloud: () => [curve(48, (t) => {
    const a = t * TAU;
    const rr = 0.8 + 0.2 * Math.abs(Math.sin(a * 3.5));
    return [Math.cos(a) * rr, Math.sin(a) * rr * 0.62];
  })],
  bolt: () => [poly([0.25, -1], [-0.45, 0.1], [0.05, 0.1], [-0.25, 1], [0.5, -0.15], [0, -0.15], [0.25, -1])],
  arrow: () => [poly([-1, 0], [0.95, 0]), poly([0.45, -0.45], [0.95, 0], [0.45, 0.45])],
  flower: () => [curve(72, (t) => {
    const a = t * Math.PI;
    const rr = Math.cos(5 * a);
    return [rr * Math.cos(a), rr * Math.sin(a)];
  })],
  dots: () => [[[-0.6, 0]], [[0, 0]], [[0.6, 0]]],
  loop: (r) => {
    const f = 1 + Math.floor(r() * 2);
    const ph = r() * TAU;
    return [curve(48, (t) => [Math.sin(f * t * TAU * 0.9 + ph), Math.sin((f + 1) * t * TAU * 0.9)])];
  },
  house: () => [poly([-0.9, -0.05], [0, -0.95], [0.9, -0.05]), poly([-0.65, -0.05], [-0.65, 0.9], [0.65, 0.9], [0.65, -0.05])],
  sun: () => [
    curve(24, (t) => [0.45 * Math.cos(t * TAU), 0.45 * Math.sin(t * TAU)]),
    ...Array.from({ length: 8 }, (_, i): Local => {
      const a = (i / 8) * TAU;
      return [[0.65 * Math.cos(a), 0.65 * Math.sin(a)], [0.95 * Math.cos(a), 0.95 * Math.sin(a)]];
    }),
  ],
  smile: () => [curve(20, (t) => [Math.cos(Math.PI * (0.15 + 0.7 * t)) * 0.8, 0.15 + Math.sin(Math.PI * (0.15 + 0.7 * t)) * 0.55]), [[-0.35, -0.35]], [[0.35, -0.35]]],
  moon: () => [[
    ...curve(24, (t): [number, number] => [Math.cos(Math.PI * (0.3 + 1.4 * t)), Math.sin(Math.PI * (0.3 + 1.4 * t))]),
    ...curve(20, (t): [number, number] => {
      const a = 1.586 + t * (TAU - 3.172);
      return [0.6 + 0.809 * Math.cos(a), -0.809 * Math.sin(a)];
    }),
  ]],
  leaf: () => [
    [...curve(20, (t): [number, number] => [-1 + 2 * t, -0.45 * Math.sin(Math.PI * t)]), ...curve(20, (t): [number, number] => [1 - 2 * t, 0.45 * Math.sin(Math.PI * t)])],
    poly([-0.8, 0], [0.8, 0]),
  ],
  drop: () => [curve(40, (t) => {
    const a = t * TAU;
    return [0.85 * Math.sin(a) * Math.sin(a / 2), -Math.cos(a)];
  })],
  mountains: () => [poly([-1, 0.6], [-0.45, -0.45], [0, 0.15], [0.45, -0.75], [1, 0.6], [-1, 0.6])],
  target: () => [curve(32, (t) => [Math.cos(t * TAU), Math.sin(t * TAU)]), curve(20, (t) => [0.45 * Math.cos(t * TAU), 0.45 * Math.sin(t * TAU)]), [[0, 0]]],
  infinity: () => [curve(48, (t) => {
    const a = t * TAU;
    const d = 1 + Math.sin(a) ** 2;
    return [Math.cos(a) / d, (Math.sin(a) * Math.cos(a)) / d];
  })],
};
export const SHAPE_NAMES = Object.keys(SHAPES);

/** Where the shapes go: one big with a small one beside or above it, two side by side, or three. [x, y, scale]. */
const LAYOUTS: [number, number, number][][] = [
  [[-0.12, 0.05, 0.72], [0.68, -0.62, 0.26]],
  [[-0.5, 0, 0.44], [0.5, 0, 0.44]],
  [[0, -0.48, 0.42], [0, 0.5, 0.42]],
  [[-0.52, -0.42, 0.36], [0.52, -0.42, 0.36], [0, 0.48, 0.36]],
  [[0, 0.14, 0.6], [0, -0.78, 0.2]],
  [[0, -0.62, 0.3], [0, 0, 0.3], [0, 0.62, 0.3]],
  [[-0.55, -0.55, 0.33], [0, 0, 0.33], [0.55, 0.55, 0.33]],
];

/** Add points along each segment so the hand wobble looks drawn, not jagged. */
function densify(line: Local, step = 0.12): Local {
  const out: Local = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    out.push(a);
    const b = line[i + 1];
    if (!b) break;
    const n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
    for (let k = 1; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Which shapes and layout a seed makes (the same on every phone). Exposed for tests. */
export function doodleRecipe(seed: string): { layout: number; shapes: string[] } {
  const r = seeded(`drawbridge-doodle-v2:${seed}`);
  const layout = Math.floor(r() * LAYOUTS.length);
  const pool = [...SHAPE_NAMES];
  const shapes: string[] = [];
  for (let i = 0; i < LAYOUTS[layout]!.length; i++) shapes.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
  return { layout, shapes };
}

/**
 * A drawing made from a seed: two or three simple shapes (out of 25) in one of seven layouts, each a little tilted
 * and wobbly so it reads as hand-drawn. Thousands of combinations that are easy to tell apart at a glance. Used
 * for Open to meet, connecting face to face, and invites without a drawing (seeded by the invite ID, so everyone in
 * the meetup sees the same one). Someone who skips drawing gets a picked one instead (makeForMe).
 */
export function generateDoodle(seed: string): Doodle {
  const { layout, shapes } = doodleRecipe(seed);
  const r = seeded(`drawbridge-doodle-v2-hand:${seed}`);
  const out: Point[][] = [];
  shapes.forEach((name, i) => {
    const [cx, cy, scale] = LAYOUTS[layout]![i]!;
    const s = scale * (0.92 + r() * 0.16);
    const tilt = (r() - 0.5) * 0.6;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    for (const line of SHAPES[name]!(r)) {
      const pts = (line.length > 1 ? densify(line) : line).map(([x, y]): Point => {
        const jx = line.length > 1 ? (r() - 0.5) * 0.06 : 0;
        const jy = line.length > 1 ? (r() - 0.5) * 0.06 : 0;
        const rx = (x + jx) * cos - (y + jy) * sin;
        const ry = (x + jx) * sin + (y + jy) * cos;
        return [clampByte(128 + (cx + rx * s) * 105), clampByte(128 + (cy + ry * s) * 105)];
      });
      const kept = pts.length > 1 ? thin(pts, 2) : pts;
      if (kept.length) out.push(kept.slice(0, DOODLE_LIMITS.strokePoints));
    }
  });
  return out.slice(0, DOODLE_LIMITS.strokes);
}

// "Make one for me": a little Pittsburgh drawing (bridges, rivers, inclines, pierogies) with a small shape beside
// it. Each pair is drawn the same way every time, so any phone can recognize one from its strokes alone and say
// what it is ("a bridge and a star") with nothing extra sent. 10 drawings × 25 shapes = 250 to tell apart.
const arc = (n: number, x0: number, x1: number, base: number, rise: number): Local => curve(n, (t) => [x0 + (x1 - x0) * t, base - rise * Math.sin(Math.PI * t)]);

const dinoRight = (): Local[] => [
      curve(28, (t) => [-1 + 1.4 * t, 0.35 - 0.05 * t - 0.6 * Math.sin(Math.PI * t)]),
      poly([-0.45, 0.3], [0.4, 0.3]),
      poly([0.22, 0.05], [0.68, -0.68]),
      poly([0.4, 0.3], [0.86, -0.6]),
      curve(14, (t) => [0.8 + 0.13 * Math.cos(t * TAU), -0.74 + 0.1 * Math.sin(t * TAU)]),
      ...[-0.3, -0.05, 0.15, 0.35].map((x): Local => [[x, 0.3], [x, 0.75]]),
    ];

const PICKED: Record<string, { name: string; draw: () => Local[] }> = {
  bridge: {
    name: 'a bridge',
    // A truss arch (Pittsburgh's yellow bridges) over three lines of river, so it reads as a bridge, not a dome.
    draw: () => {
      const y = (x: number) => 0.15 - 0.8 * Math.sin((Math.PI * (x + 0.85)) / 1.7);
      const river = (at: number, w: number) => curve(18, (t) => [-w + 2 * w * t, at + 0.05 * Math.sin(t * 3 * TAU)]);
      return [
        poly([-1, 0.15], [1, 0.15]),
        arc(28, -0.85, 0.85, 0.15, 0.8),
        poly([-0.85, 0.15], [-0.55, y(-0.55)], [-0.3, 0.15], [0, y(0)], [0.3, 0.15], [0.55, y(0.55)], [0.85, 0.15]),
        river(0.45, 0.9),
        river(0.65, 0.7),
        river(0.85, 0.5),
      ];
    },
  },
  incline: {
    name: 'an incline car',
    draw: () => [poly([-1, 0.85], [1, -0.75]), poly([-0.3, 0.29], [-0.3, -0.16], [0.3, -0.64], [0.3, -0.19], [-0.3, 0.29]), poly([-0.15, 0.05], [0.15, -0.19])],
  },
  rivers: {
    name: 'three rivers',
    draw: () => [
      curve(20, (t) => [-1 + t, -0.8 + 0.9 * t + 0.1 * Math.sin(t * TAU)]),
      curve(20, (t) => [1 - t, -0.8 + 0.9 * t + 0.1 * Math.sin(t * TAU)]),
      curve(14, (t) => [0.08 * Math.sin(t * TAU), 0.1 + 0.9 * t]),
    ],
  },
  pierogi: {
    name: 'a pierogi',
    draw: () => [
      [...arc(24, -0.9, 0.9, 0.3, 0.75), [-0.9, 0.3]],
      ...[1, 2, 3, 4, 5].map((i): Local => {
        const t = i / 6;
        const x = -0.9 + 1.8 * t;
        const yy = 0.3 - 0.75 * Math.sin(Math.PI * t);
        return [[x * 0.92, yy + 0.1], [x * 0.92, yy + 0.25]];
      }),
    ],
  },
  skyline: {
    name: 'a skyline',
    draw: () => [
      poly([-1, 0.8], [-1, 0.1], [-0.7, 0.1], [-0.7, -0.3], [-0.45, -0.3], [-0.45, -0.75], [-0.25, -0.95], [-0.05, -0.75], [-0.05, 0], [0.2, 0], [0.2, -0.5], [0.5, -0.5], [0.5, 0.25], [0.75, 0.25], [0.75, -0.2], [1, -0.2], [1, 0.8]),
      poly([-1, 0.8], [1, 0.8]),
    ],
  },
  sandwich: {
    name: 'a sandwich with fries in it',
    draw: () => [
      [...arc(20, -0.9, 0.9, -0.2, 0.55), [-0.9, -0.2]],
      [...arc(20, -0.9, 0.9, 0.45, -0.3), [-0.9, 0.45]],
      ...[-0.6, -0.3, 0, 0.3, 0.6].map((x, i): Local => [[x - 0.05 + i * 0.02, -0.1], [x + 0.05, 0.35]]),
    ],
  },
  fountain: {
    name: 'the Point fountain',
    draw: () => [
      curve(24, (t) => [0.9 * Math.cos(t * TAU), 0.75 + 0.14 * Math.sin(t * TAU)]),
      poly([0, 0.68], [0, -0.95]),
      curve(14, (t) => [-0.62 * t, -0.95 + 1.05 * t * t]),
      curve(14, (t) => [0.62 * t, -0.95 + 1.05 * t * t]),
      [[-0.68, 0.3]],
      [[0.68, 0.3]],
      [[-0.45, 0.5]],
      [[0.45, 0.5]],
    ],
  },
  trolley: {
    name: 'a trolley',
    draw: () => [
      poly([-0.9, 0.45], [-0.9, -0.35], [0.9, -0.35], [0.9, 0.45], [-0.9, 0.45]),
      poly([-0.7, -0.15], [-0.7, 0.15], [-0.25, 0.15], [-0.25, -0.15], [-0.7, -0.15]),
      poly([0.25, -0.15], [0.25, 0.15], [0.7, 0.15], [0.7, -0.15], [0.25, -0.15]),
      poly([0, -0.35], [0, -0.85]),
      poly([-1, 0.8], [1, 0.8]),
      curve(14, (t) => [-0.5 + 0.12 * Math.cos(t * TAU), 0.6 + 0.12 * Math.sin(t * TAU)]),
      curve(14, (t) => [0.5 + 0.12 * Math.cos(t * TAU), 0.6 + 0.12 * Math.sin(t * TAU)]),
    ],
  },
  dino: {
    name: 'a dinosaur',
    // Faces left, so its head stays clear of the small shape in the top right.
    draw: () => dinoRight().map((line) => line.map(([x, y]): [number, number] => [-x, y])),
  },
  pickle: {
    name: 'a pickle',
    draw: () => [curve(40, (t) => [0.95 * Math.cos(t * TAU), 0.38 * Math.sin(t * TAU) + 0.05 * Math.sin(3 * t * TAU)]), [[-0.4, -0.05]], [[0, 0.08]], [[0.4, -0.05]]],
  },
};
export const PICKED_KEYS = Object.keys(PICKED);

/** How to say each small shape out loud. */
const SHAPE_SAY: Record<string, string> = {
  circle: 'a circle', square: 'a square', triangle: 'a triangle', diamond: 'a diamond', star: 'a star', spiral: 'a spiral',
  zigzag: 'a zigzag', wave: 'a wave', plus: 'a plus sign', heart: 'a heart', cloud: 'a cloud', bolt: 'a lightning bolt',
  arrow: 'an arrow', flower: 'a flower', dots: 'three dots', loop: 'a loop', house: 'a house', sun: 'a sun', smile: 'a smile',
  moon: 'a moon', leaf: 'a leaf', drop: 'a drop', mountains: 'mountains', target: 'a target', infinity: 'an infinity sign',
};

/** One picked drawing, the same bytes every time for the same pair (so it can be recognized). */
export function pickedDoodle(key: string, shape: string): Doodle {
  const art = PICKED[key];
  const small = SHAPES[shape];
  if (!art || !small) return [];
  const r = seeded(`drawbridge-picked-v1:${key}:${shape}`);
  const out: Point[][] = [];
  const place = (lines: Local[], cx: number, cy: number, scale: number) => {
    const tilt = (r() - 0.5) * 0.3;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    for (const line of lines) {
      const pts = (line.length > 1 ? densify(line) : line).map(([x, y]): Point => {
        const jx = line.length > 1 ? (r() - 0.5) * 0.05 : 0;
        const jy = line.length > 1 ? (r() - 0.5) * 0.05 : 0;
        const rx = (x + jx) * cos - (y + jy) * sin;
        const ry = (x + jx) * sin + (y + jy) * cos;
        return [clampByte(128 + (cx + rx * scale) * 105), clampByte(128 + (cy + ry * scale) * 105)];
      });
      const kept = pts.length > 1 ? thin(pts, 2) : pts;
      if (kept.length) out.push(kept.slice(0, DOODLE_LIMITS.strokePoints));
    }
  };
  place(art.draw(), -0.1, 0.12, 0.72);
  place(small(r), 0.7, -0.68, 0.24);
  return out.slice(0, DOODLE_LIMITS.strokes);
}

/** A fresh picked drawing for "Make one for me" and for anyone who skips drawing. */
export function makeForMe(): Doodle {
  const [a, b] = crypto.getRandomValues(new Uint32Array(2));
  return pickedDoodle(PICKED_KEYS[a! % PICKED_KEYS.length]!, SHAPE_NAMES[b! % SHAPE_NAMES.length]!);
}

let pickedIndex: Map<string, string> | null = null;
/** "a bridge and a star" if this is one of the app's picked drawings, else null (someone drew it). */
export function pickedName(d: Doodle | null | undefined): string | null {
  if (!d || !d.length) return null;
  if (!pickedIndex) {
    pickedIndex = new Map();
    for (const k of PICKED_KEYS) for (const s of SHAPE_NAMES) pickedIndex.set(encodeDoodle(pickedDoodle(k, s)), `${PICKED[k]!.name} and ${SHAPE_SAY[s] ?? `a ${s}`}`);
  }
  return pickedIndex.get(encodeDoodle(d)) ?? null;
}

/**
 * An SVG path for the doodle, smoothed through the midpoints of each stroke. Built only from numbers, never from
 * text, so it can't carry anything but a drawing. A single tap becomes a dot (round line caps draw it).
 */
export function doodlePath(d: Doodle): string {
  const parts: string[] = [];
  for (const s of d) {
    const [x0, y0] = s[0]!;
    if (s.length === 1) {
      parts.push(`M${x0} ${y0}l0.01 0`);
      continue;
    }
    let path = `M${x0} ${y0}`;
    for (let i = 1; i < s.length - 1; i++) {
      const [x, y] = s[i]!;
      const [nx, ny] = s[i + 1]!;
      path += `Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
    }
    const [lx, ly] = s[s.length - 1]!;
    path += `L${lx} ${ly}`;
    parts.push(path);
  }
  return parts.join('');
}

/** A sent drawing, or (if there's none or it doesn't decode) one made from `seed`, the same on every phone. */
export const doodleOr = (encoded: string | undefined, seed: string): Doodle => (encoded && decodeDoodle(encoded)) || generateDoodle(seed);

/** The card color for a meetup (the same on every phone), from the colors already checked for contrast. */
export function doodleColor(inviteId: string): (typeof CARD_COLORS)[number] {
  const r = seeded(`drawbridge-doodle-color-v1:${inviteId}`);
  return CARD_COLORS[Math.floor(r() * CARD_COLORS.length)]!;
}

/**
 * What everyone in a meetup draws. About the person, quick, no skill needed, and something to talk about once you
 * meet. Placeholder wording: to be checked with testers. Keys travel in invites, so never reuse a key for a
 * different prompt (retire it instead).
 */
export const PROMPTS = {
  bag: 'one thing in your bag',
  weather: 'your mood as weather',
  snack: 'your go-to snack',
  shoes: 'your shoes',
  home: 'something from home',
  dinner: 'your ideal dinner tonight',
  hobby: 'what you do on a day off',
  talent: 'your hidden talent',
  place: 'a place you love',
  superpower: 'a superpower you’d pick',
  kid: 'what you wanted to be as a kid',
  season: 'your favorite season',
  smell: 'a smell you love',
  gift: 'the best gift you’ve ever gotten',
  emoji: 'your favorite emoji',
  outfit: 'your favorite outfit',
  bottle: 'your water bottle',
  sleep: 'your sleeping position',
  fruit: 'your favorite fruit',
} as const;
/**
 * Keys that were used once and removed (Nov 23, 2026). Never give them to a new prompt: an invite sent with one
 * would show the wrong prompt. An invite carrying one now just has no prompt ("anything at all").
 */
export const RETIRED_PROMPT_KEYS = ['coffee', 'breakfast', 'view', 'journey', 'plant', 'pet', 'song', 'talk', 'hand'] as const;
export type PromptKey = keyof typeof PROMPTS;
export const PROMPT_KEYS = Object.keys(PROMPTS) as PromptKey[];
export const isPromptKey = (v: unknown): v is PromptKey => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PROMPTS, v);

/**
 * A prompt to draw: one you haven't drawn yet if there is one (`used` is oldest first, kept on this phone only),
 * else the one you drew longest ago. Never `not` (the one on screen, when shuffling).
 */
export function pickPrompt(not?: PromptKey, used: readonly string[] = []): PromptKey {
  const fresh = PROMPT_KEYS.filter((k) => k !== not && !used.includes(k));
  if (fresh.length) return fresh[crypto.getRandomValues(new Uint32Array(1))[0]! % fresh.length]!;
  return used.find((k): k is PromptKey => isPromptKey(k) && k !== not) ?? PROMPT_KEYS.find((k) => k !== not)!;
}

/** Note that a prompt was drawn: moved to the end (newest), no repeats, only prompts that still exist. */
export function rememberPrompt(used: readonly string[], key: string | undefined): string[] {
  if (!isPromptKey(key)) return [...used];
  return [...used.filter((k) => k !== key && isPromptKey(k)), key].slice(-PROMPT_KEYS.length);
}

/**
 * "Mina's coffee order"-style names are hard to make read well for every prompt, so "Mina's drawing", plus the
 * prompt when there is one ("Mina's drawing for “your shoes”") so a screen reader says what it's a drawing of.
 */
export const drawingOf = (name: string, prompt?: string) => (prompt ? `${name}’s drawing for “${prompt}”` : `${name}’s drawing`);

/** A drawing for someone who skips drawing, ready to send: a picked one, made fresh, sent like a real one. */
export const skippedDoodle = (): string => encodeDoodle(makeForMe());

/** Words for a list: "a star", "a star and a moon", "a star, a moon and a wave". */
const sayList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''));

/** What a drawing made from `seed` shows, in words ("a star and a moon"), for screen readers and for telling someone. */
export const describeGenerated = (seed: string): string => sayList(doodleRecipe(seed).shapes.map((n) => SHAPE_SAY[n] ?? `a ${n}`));

/**
 * The drawing two people check when connecting face to face: made from a seed both phones share, so both show the
 * same one. `word` names it ("Blue: star and moon") so it can be read out and compared without looking.
 */
export function matchDrawing(seed: string): { doodle: Doodle; color: (typeof CARD_COLORS)[number]; word: string } {
  const s = `drawbridge-connect-v2:${seed}`;
  const names = doodleRecipe(s).shapes;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]!;
  const color = doodleColor(s);
  return { doodle: generateDoodle(s), color, word: `${color.name}: ${list}` };
}
