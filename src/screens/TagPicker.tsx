import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { COMMUNITY_TAGS } from '../data/tags';
import { knownTag, resolveTag, searchKnownTags } from '../model/tags';
import { LIMITS } from '../model/text';
import type { Tag } from '../model/types';
import { keepingFocus } from '../ui/focus';
import { announce } from '../ui/announce';

interface Props {
  value: Tag[];
  onChange: (tags: Tag[]) => void;
}

export function TagPicker({ value, onChange }: Props) {
  const [query, setQuery] = useState('');
  const selected = new Set(value.map((t) => t.key));
  const full = value.length >= LIMITS.tags;
  // No counting up front: people just pick. Going past the limit shows a note instead of adding.
  const [tooMany, setTooMany] = useState<'here' | 'topics' | null>(null);
  /** Which list the last pick came from, so the note shows next to it. */
  const from = useRef<'here' | 'topics'>('topics');
  const matches = useMemo(() => searchKnownTags(query), [query]);
  const typed = resolveTag(query);
  const canAddTyped = typed && !selected.has(typed.key) && !matches.some((m) => m.id === typed.key);
  // While typing, say how many topics match (after a pause, so it isn't read out on every key).
  useEffect(() => {
    if (!query.trim()) return;
    const t = setTimeout(() => announce(matches.length ? `${matches.length} matching topic${matches.length === 1 ? '' : 's'}.` : canAddTyped ? 'No matches. You can add it as your own topic.' : 'No matches.'), 700);
    return () => clearTimeout(t);
  }, [query]);

  function add(tag: Tag, source: 'here' | 'topics' = 'topics') {
    from.current = source;
    if (selected.has(tag.key)) return;
    if (full) {
      setTooMany(from.current);
      announce(`Please pick ${LIMITS.tags} at most. Remove one to add another.`);
      return;
    }
    setTooMany(null);
    onChange([...value, tag]);
    announce(`Added ${tag.label}.`);
  }
  function remove(tag: Tag) {
    setTooMany(null);
    onChange(value.filter((t) => t.key !== tag.key));
    announce(`Removed ${tag.label}.`);
  }
  function toggle(tag: Tag, source: 'here' | 'topics' = 'topics') {
    if (selected.has(tag.key)) remove(tag);
    else add(tag, source);
  }

  return (
    <fieldset class="stack">
      <legend>Topics you’re into</legend>
      <p class="hint" id="tags-hint">
        Pick your top {LIMITS.tags}! When you connect with someone, the ones you share light up.
      </p>

      <div class="stack">
        <h3 id="here-as">You’re here as</h3>
        <ul class="chips" aria-labelledby="here-as">
          {COMMUNITY_TAGS.map((t) => {
            const on = selected.has(t.id);
            return (
              <li key={t.id}>
                <button type="button" class="chip" aria-pressed={on} onClick={() => toggle(knownTag(t), 'here')}>
                  {on && <span aria-hidden="true">✓</span>}
                  <span>{t.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {tooMany === 'here' && <p class="warning">Please pick {LIMITS.tags} at most. Remove one to add another.</p>}
      </div>

      <div>
        <h3 id="my-topics">Your picks</h3>

        {value.length === 0 ? (
          <p class="muted">None yet.</p>
        ) : (
          <ul class="chips" aria-labelledby="my-topics">
            {value.map((t) => (
              <li key={t.key}>
                <button type="button" class="chip selected" onClick={() => void keepingFocus(() => remove(t))} aria-label={`Remove ${t.label}`}>
                  <span>{t.label}</span>
                  <span class="x" aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div class="field topic-search">
        <label for="tag-search">Find or add a topic</label>
        <input
          id="tag-search"
          type="search"
          value={query}
          autocomplete="off"
          aria-describedby="tags-hint"
          maxLength={LIMITS.tagLabel}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              // Add exactly what was typed: a known topic (or alias) if it matches one, otherwise a custom topic.
              // Never fall back to the first suggestion, which can be a different topic (or anything, on an empty box).
              if (!typed) return;
              if (selected.has(typed.key)) {
                announce(`${typed.label} is already one of your topics.`);
              } else if (!full) {
                add(typed);
                setQuery('');
              } else add(typed); // announces the limit and keeps the text
            }
          }}
        />
      </div>

      {canAddTyped && typed && (
        <button
          type="button"
          class="button secondary"
          onClick={() => {
            add(typed);
            setQuery('');
          }}
        >
          Add “{typed.label}” as your own topic
        </button>
      )}

      <ul class="chips" aria-label={query ? 'Matching topics' : 'Suggested topics'}>
        {matches.map((t) => {
          const on = selected.has(t.id);
          return (
            <li key={t.id}>
              <button type="button" class="chip" aria-pressed={on} onClick={() => toggle(knownTag(t))}>
                {on && <span aria-hidden="true">✓</span>}
                <span>{t.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {tooMany === 'topics' && <p class="warning">Please pick {LIMITS.tags} at most. Remove one to add another.</p>}
      {matches.length === 0 && !canAddTyped && <p class="muted">No matches.</p>}
    </fieldset>
  );
}
