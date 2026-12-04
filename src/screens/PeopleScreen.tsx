import { sharedTags } from '../model/tags';
import { DemoText } from '../ui/DemoText';
import type { Connection, Tag } from '../model/types';
import { useScreenHeading } from '../ui/useScreenHeading';
import { useEffect } from 'preact/hooks';

interface Props {
  connections: Connection[];
  myTags: Tag[];
  onConnect: () => void;
  /** Go to Today and hold up the Open to meet drawing for the session on now or next. */
  onOpenToMeet?: () => void;
  onOpen: (id: string) => void;
  /** Coming back from a person's page: focus goes back to their row, not the top of the list. */
  returnTo?: string | null;
  onReturned?: () => void;
  /** Present only when a relay is configured. */
}

export function PeopleScreen({ connections, myTags, onConnect, onOpen, onOpenToMeet, returnTo, onReturned }: Props) {
  const heading = useScreenHeading<HTMLHeadingElement>();
  useEffect(() => {
    if (!returnTo) return;
    document.getElementById(`person-${returnTo}`)?.focus();
    onReturned?.(); // only this once: opening People later starts at the top again
  }, []);
  const newest = (a: Connection, b: Connection) => (b.connectedAt ?? b.requestedAt ?? 0) - (a.connectedAt ?? a.requestedAt ?? 0);
  // Demo people sit in the same list as everyone else (no separate section or label).
  const real = connections.filter((c) => c.state === 'connected').sort((a, b) => Number(a.demo) - Number(b.demo) || newest(a, b));
  const requests = connections.filter((c) => c.state === 'pending-received').sort(newest);
  const waiting = connections.filter((c) => c.state === 'pending-sent').sort(newest);

  const row = (c: Connection) => {
    const shared = sharedTags(myTags, c.profile.tags ?? []);
    const line = [c.profile.role, c.profile.company, c.profile.city].filter(Boolean).join(' · ');
    return (
      <li key={c.id}>
        <button type="button" id={`person-${c.id}`} class="person-row" onClick={() => onOpen(c.id)}>
          <span class="person-name" dir="auto">
            <DemoText text={c.profile.displayName} />
          </span>
          {line && <span class="muted">{line}</span>}
          <span class="person-shared">
            {shared.length === 0 ? 'Nothing in common on paper yet' : `${shared.length} ${shared.length === 1 ? 'thing' : 'things'} in common`}
          </span>
        </button>
      </li>
    );
  };

  return (
    <section class="stack" aria-labelledby="people-heading">
      <h2 id="people-heading" ref={heading} tabIndex={-1}>
        People
      </h2>

      <div class="actions">
        <button type="button" class="button" onClick={onConnect}>
          Connect
        </button>
      </div>

      {requests.length > 0 && (
        <section aria-labelledby="requests" class="stack">
          <h3 id="requests" class="section-label">Want to connect ({requests.length})</h3>
          <p class="hint">Say yes when you’re ready. If you don’t, they’re never told.</p>
          <ul class="people">{requests.map(row)}</ul>
        </section>
      )}

      {real.length === 0 ? (
        <div class="card stack empty-state">
          <p class="lede">Nobody yet. Let’s find someone!</p>
          <p>Meet someone, swap codes, and they show up here with the topics you share.</p>
          {onOpenToMeet && (
            <div class="actions">
              <button type="button" class="button secondary" onClick={onOpenToMeet}>
                Open to meet at your next session
              </button>
            </div>
          )}
        </div>
      ) : (
        <section aria-labelledby="your-people" class="stack">
          <h3 id="your-people" class="section-label">Your people ({real.length})</h3>
          <ul class="people">{real.map(row)}</ul>
        </section>
      )}

      {waiting.length > 0 && (
        <section aria-labelledby="waiting" class="stack">
          <h3 id="waiting" class="section-label">Requests you’ve sent ({waiting.length})</h3>
          <ul class="people">{waiting.map(row)}</ul>
        </section>
      )}

    </section>
  );
}
