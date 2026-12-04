// Edit an invite you sent: the place, the spot in the room and the note. Everyone you invited gets the change.
// The time and who's invited stay as they are (call it off and send a new one for those).
import { useRef, useState } from 'preact/hooks';
import type { Invite, MeetingSpot } from '../../model/types';
import { LIMITS_INVITE } from '../../relay/invites';
import type { Transport } from '../../relay/transport';
import { updateInvite } from '../../schedule/invites';
import { announce } from '../../ui/announce';
import { SpotPicker } from '../SpotPicker';

export function EditInvite({ inv, title, relay }: { inv: Invite; title: string; relay: Transport | null }) {
  const [editing, setEditing] = useState(false);
  const [place, setPlace] = useState(inv.place ?? '');
  const [spot, setSpot] = useState<MeetingSpot | undefined>(inv.meetingSpot);
  const [note, setNote] = useState(inv.note ?? '');
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // At a session, the place is the session's room: only the spot and note change.
  const atSession = inv.kind === 'sit-together' || inv.kind === 'walk-over';
  const id = `edit-${inv.id}`;

  const close = () => {
    setEditing(false);
    setTimeout(() => opener.current?.focus(), 0);
  };

  if (!editing) {
    return (
      <button
        type="button"
        ref={opener}
        class="button secondary"
        aria-label={`Edit invite for ${title}`}
        onClick={() => {
          setPlace(inv.place ?? '');
          setSpot(inv.meetingSpot);
          setNote(inv.note ?? '');
          setEditing(true);
        }}
      >
        Edit invite
      </button>
    );
  }

  return (
    <form
      class="card stack edit-invite"
      aria-label={`Edit invite for ${title}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
          const failed = await updateInvite(relay, inv, {
            place: atSession ? inv.place : place.trim() || undefined,
            spot,
            note: note.trim() || undefined,
          });
          announce(failed.length ? `Saved. Couldn’t reach ${failed.length === 1 ? 'one person' : `${failed.length} people`} yet.` : 'Saved. Everyone invited gets the change.');
          close();
        } finally {
          setBusy(false);
        }
      }}
    >
      {!atSession && (
        <div class="field">
          <label for={`${id}-place`}>Where</label>
          <input id={`${id}-place`} type="text" maxLength={LIMITS_INVITE.place} value={place} onInput={(e) => setPlace(e.currentTarget.value)} />
        </div>
      )}
      <SpotPicker value={spot} onChange={setSpot} />
      <div class="field">
        <label for={`${id}-note`}>Note (optional)</label>
        <input id={`${id}-note`} type="text" maxLength={LIMITS_INVITE.note} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </div>
      <p class="hint">The time and who’s invited stay the same.</p>
      <div class="actions">
        <button type="submit" class="button" disabled={busy}>
          Save changes
        </button>
        <button type="button" class="button secondary" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}
