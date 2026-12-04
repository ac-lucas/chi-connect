import { COMMUNITY_TAGS, KNOWN_TAGS, type KnownTag } from '../data/tags';
import { cleanText, LIMITS } from './text';
import type { Tag } from './types';

/** Lower-case, fold compatibility forms, turn punctuation into spaces. Keeps letters in any script. */
export function normalizeTagText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** Topics and community tags: both resolve from typed or received labels the same way. */
const ALL_TAGS = [...KNOWN_TAGS, ...COMMUNITY_TAGS];
const index = new Map<string, KnownTag>();
for (const t of ALL_TAGS) {
  for (const name of [t.label, t.id, ...t.aliases]) index.set(normalizeTagText(name), t);
}

const byId = new Map(ALL_TAGS.map((t) => [t.id, t]));

/** Look up a known topic or community tag by its ID (used when decoding a connect code). */
export function knownTagById(id: string): Tag | null {
  const t = byId.get(id);
  return t ? knownTag(t) : null;
}

export function knownTag(t: KnownTag): Tag {
  return { key: t.id, label: t.label };
}

/** Turn typed text into a tag: a known topic if it matches one (or an alias), otherwise a custom tag. */
export function resolveTag(text: string): Tag | null {
  // A known topic is found from the whole text, so a long known label is never cut into a custom one.
  const known = index.get(normalizeTagText(cleanText(text, LIMITS.tagLabel * 2)));
  if (known) return knownTag(known);
  const label = cleanText(text, LIMITS.tagLabel);
  const norm = normalizeTagText(label);
  if (!norm) return null;
  return { key: `x:${norm}`, label };
}

/** Typed text as your own topic, even when it's another name for a known one ("assistive technology"). */
export function customTag(text: string): Tag | null {
  const label = cleanText(text, LIMITS.tagLabel);
  const norm = normalizeTagText(label);
  return norm ? { key: `x:${norm}`, label } : null;
}

/** At most 12 topics and the "You're here as" tags, in their order. */
export function capTags(tags: readonly Tag[]): Tag[] {
  let topics = 0;
  return tags.filter((t) => isCommunityTag(t) || ++topics <= LIMITS.tags).slice(0, LIMITS.allTags);
}

/** A "You're here as" tag (Student, Here solo…), as opposed to a topic. */
export const isCommunityTag = (t: Tag) => COMMUNITY_TAGS.some((c) => c.id === t.key);

/** Known topics whose label or aliases contain the query. Empty query returns all. */
export function searchKnownTags(query: string): KnownTag[] {
  const q = normalizeTagText(query);
  if (!q) return [...KNOWN_TAGS];
  return KNOWN_TAGS.filter((t) => [t.label, ...t.aliases].some((n) => normalizeTagText(n).includes(q)));
}

/** Tags both people have, matched on the canonical key. Order follows `mine`. */
export function sharedTags(mine: readonly Tag[], theirs: readonly Tag[]): Tag[] {
  const keys = new Set(theirs.map((t) => t.key));
  return mine.filter((t) => keys.has(t.key));
}

/** Clean an untrusted tag list: re-resolve each label, drop duplicates and cut to the limit. */
export function cleanTags(input: unknown): Tag[] {
  if (!Array.isArray(input)) return [];
  const out: Tag[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const label = typeof item === 'string' ? item : (item as { label?: unknown } | null)?.label;
    if (typeof label !== 'string') continue;
    const tag = resolveTag(label);
    if (!tag || seen.has(tag.key)) continue;
    seen.add(tag.key);
    out.push(tag);
    if (out.length >= LIMITS.allTags * 2) break;
  }
  return capTags(out);
}
