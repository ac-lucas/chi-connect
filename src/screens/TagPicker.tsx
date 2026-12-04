import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { COMMUNITY_TAGS } from '../data/tags';
import { customTag, isCommunityTag, knownTag, normalizeTagText, resolveTag, searchKnownTags } from '../model/tags';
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
  // "You're here as" tags don't count: the limit is on topics.
  const topics = value.filter((t) => !isCommunityTag(t));
  const full = topics.length >= LIMITS.tags;
  // No counting up front: people just pick. Going past the limit shows a note right where they tapped.
  /** The topic tapped when the list was full ('typed' for one typed in), so the note shows next to it. */
  const [tooMany, setTooMany] = useState<string | null>(null);
  const matches = useMemo(() => searchKnownTags(query), [query]);
  const typed = resolveTag(query);
  const canAddTyped = typed && !selected.has(typed.key) && !matches.some((m) => m.id === typed.key);
  // While typing, say how many topics match (after a pause, so it isn't read out on every key).
  useEffect(() => {
    if (!query.trim()) return;
    const t = setTimeout(() => announce(matches.length ? `${matches.length} matching topic${matches.length === 1 ? '' : 's'}.` : canAddTyped ? 'No matches. You can add it as your own topic.' : 'No matches.'), 700);
    return () => clearTimeout(t);
  }, [query]);

  function add(tag: Tag, at: string = tag.key) {
    if (selected.has(tag.key)) return;
    if (full && !isCommunityTag(tag)) {
      setTooMany(at);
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
  function toggle(tag: Tag) {
    if (selected.has(tag.key)) remove(tag);
    else add(tag);
  }
  const warning = <p class="warning">Please pick {LIMITS.tags} at most. Remove one to add another.</p>;

  return (
    <>
    <fieldset class="stack">
      <legend id="here-as">You’re here as</legend>
      <ul class="chips" aria-labelledby="here-as">
        {COMMUNITY_TAGS.map((t) => {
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
    </fieldset>

    <fieldset class="stack">
      <legend>Topics you’re into</legend>
      <p class="hint" id="tags-hint">
        Pick your top {LIMITS.tags}! When you connect with someone, the ones you share light up.
      </p>

      <div>
        <h3 id="my-topics">Your picks</h3>

        {topics.length === 0 ? (
          <p class="muted">None yet.</p>
        ) : (
          <ul class="chips" aria-labelledby="my-topics">
            {topics.map((t) => (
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
              // Another name for a topic you already have: keep what they typed as their own topic.
              const own = selected.has(typed.key) && normalizeTagText(query) !== normalizeTagText(typed.label) ? customTag(query) : null;
              if (own && !selected.has(own.key) && !full) {
                add(own);
                setQuery('');
              } else if (selected.has(typed.key)) {
                announce(`${typed.label} is already one of your topics.`);
              } else if (!full) {
                add(typed);
                setQuery('');
              } else add(typed, 'typed'); // shows the limit by the box and keeps the text
            }
          }}
        />
      </div>

      {tooMany === 'typed' && warning}
      {canAddTyped && typed && (
        <button
          type="button"
          class="button secondary"
          onClick={() => {
            if (full) return add(typed, 'typed');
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
            <Fragment key={t.id}>
              <li>
                <button type="button" class="chip" aria-pressed={on} onClick={() => toggle(knownTag(t))}>
                  {on && <span aria-hidden="true">✓</span>}
                  <span>{t.label}</span>
                </button>
              </li>
              {/* Right under the topic that was tapped, so it's in view however far down the list it is. */}
              {tooMany === t.id && <li class="chip-note">{warning}</li>}
            </Fragment>
          );
        })}
      </ul>
      {matches.length === 0 && !canAddTyped && <p class="muted">No matches.</p>}
    </fieldset>
    </>
  );
}
