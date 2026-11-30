import { sharedTags } from '../model/tags';
import type { Tag } from '../model/types';

/** Shared-interest highlight (F06). Uses your own topics on this device, even ones you chose not to share. */
export function SharedTopics({ mine, theirs, name, lightUp = false }: { mine: Tag[]; theirs: Tag[] | undefined; name: string; lightUp?: boolean }) {
  const shared = sharedTags(mine, theirs ?? []);
  if (shared.length === 0) {
    return <p class="muted">No topics in common on paper. Plenty to ask about, then.</p>;
  }
  return (
    <div class="shared stack">
      <p class="shared-lead">
        <span aria-hidden="true">✦ </span>
        You and {name} have {shared.length === 1 ? 'this' : `these ${shared.length}`} in common:
      </p>
      <ul class={`chips${lightUp ? ' light-up' : ''}`} aria-label={`What you share with ${name}`}>
        {shared.map((t, i) => (
          <li key={t.key} class="chip selected static" style={{ '--i': i }}>
            <span aria-hidden="true">✓</span> {t.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
