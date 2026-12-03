import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CloseButton } from '../ui/CloseButton';
import { PLACES } from '../data/places';
import { LIMITS_INVITE } from '../relay/invites';
import { cleanText } from '../model/text';
import type { Connection, Invite, InviteKind, MeetingSpot } from '../model/types';
import { timeRange, timeRangeSpoken } from '../program/program';
import { addPeopleToInvite, deliverInvite, KIND_INFO, sendInvite } from '../schedule/invites';
import type { Transport } from '../relay/transport';
import { getSetting, listConnections, setSetting } from '../storage/db';
import { announce } from '../ui/announce';
import { useScreenHeading } from '../ui/useScreenHeading';
import { useLive } from '../ui/useLive';
import { SpotPicker } from './SpotPicker';
import { DoodlePad, promptText } from './DoodleCard';
import { pickPrompt, rememberPrompt, skippedDoodle } from '../schedule/doodle';

export interface InviteDraft {
  /** Kinds offered: break kinds for a gap, side-by-side kinds for a session. */
  kinds: InviteKind[];
  start: number;
  end: number;
  sessionId?: string;
  sessionTitle?: string;
  /** For sessions, the room. */
  room?: string;
  /** People to tick to start with (for example, connections who saved the same session). */
  preselect?: string[];
  /** Inviting more people to a meetup you already sent: its ID, and who already has it. */
  addTo?: string;
  already?: string[];
}

interface Props {
  me: string;
  draft: InviteDraft;
  relay: Transport | null;
  /** After sending: the invite's ID, so the day can point it out. */
  onSent: (inviteId: string) => void;
  onCancel: () => void;
}

const ARRIVE_EARLY_MS = 5 * 60_000;
/** An invite starts at least this far from now, so it reaches people before it begins. */
const MIN_LEAD_MS = 2 * 60_000;

/** Read out as each person's yes comes in (a simulated one arrives after a moment). */
const saidYes = (who: { profile: { displayName: string } }) => announce(`${who.profile.displayName} said yes.`);

export function InviteScreen({ me, draft, relay, onSent, onCancel }: Props) {
  const heading = useScreenHeading<HTMLHeadingElement>();
  const all = useLive(listConnections, ['connections']);
  const adding = !!draft.addTo;
  const people = useMemo(
    () => (all ?? []).filter((c) => c.state === 'connected' && !draft.already?.includes(c.id)).sort((a, b) => Number(a.demo) - Number(b.demo)),
    [all],
  );
  const [kind, setKind] = useState<InviteKind>(draft.kinds[0]!);
  const [chosen, setChosen] = useState<Set<string>>(new Set(draft.preselect ?? []));
  const [confirmAll, setConfirmAll] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmAll) confirmBtn.current?.focus();
  }, [confirmAll]);
  // Changing who's invited asks again.
  useEffect(() => setConfirmAll(false), [chosen]);
  const [placeId, setPlaceId] = useState<string>(draft.room ? 'room' : (PLACES[0]?.id ?? 'own'));
  const [ownPlace, setOwnPlace] = useState('');
  const [spot, setSpot] = useState<MeetingSpot | undefined>(undefined);
  /** The meeting spot is optional and tucked away: the drawings do the finding. */
  const [spotOpen, setSpotOpen] = useState(false);
  useEffect(() => {
    // The button that opened it is gone: move focus to the first choice, not lost on the page.
    if (spotOpen) document.querySelector<HTMLInputElement>('.spot-picker input')?.focus();
  }, [spotOpen]);
  const [note, setNote] = useState('');
  const [prompt, setPrompt] = useState(() => pickPrompt());
  /** Prompts drawn before (this phone only), so a new invite starts with one not drawn yet. */
  const used = useRef<string[]>([]);
  /** Once someone draws or shuffles, the prompt on screen is theirs: loading the history mustn't change it. */
  const touched = useRef(false);
  useEffect(() => {
    void getSetting('usedPrompts').then((u) => {
      used.current = u ?? [];
      if (!touched.current) setPrompt(pickPrompt(undefined, used.current));
    });
  }, []);
  const [doodle, setDoodle] = useState<string | null>(null);
  /** Changing the prompt clears the pad, so it remounts. */
  const [padKey, setPadKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** After a partial failure: the invite that was made, and who it didn't reach (a retry sends only to them). */
  const [made, setMade] = useState<{ invite: Invite; failed: Connection[] } | null>(null);


  const isSession = !!draft.sessionId;
  // Arriving together means meeting just before the session starts.
  const plannedStart = kind === 'arrive-together' ? draft.start - ARRIVE_EARLY_MS : draft.start;
  const end = kind === 'arrive-together' ? draft.start : draft.end;
  // Something already under way (sitting together at a running session) is met from a couple of minutes from now;
  // recipients drop invites whose start has passed, so never send one that starts in the past.
  const start = Math.max(plannedStart, Math.ceil((Date.now() + MIN_LEAD_MS) / 60_000) * 60_000);
  const tooLate = end <= start;
  // What the screen shows: the real time, never a range that ends before it starts.
  const shownStart = tooLate ? plannedStart : start;
  const sittingTogether = isSession && kind === 'sit-together';
  const place = sittingTogether
    ? draft.room // the picker is hidden for this: never send a place the screen didn't show
    : placeId === 'room'
      ? draft.room
      : placeId === 'own'
        ? cleanText(ownPlace, LIMITS_INVITE.place) || undefined
        : PLACES.find((p) => p.id === placeId)?.name;

  const toggle = (id: string) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function send(e: Event) {
    e.preventDefault();
    if (sending) return; // a double tap must not send twice
    if (made) return retry();
    if (tooLate) {
      setProblem('That time has already passed. Pick another break or session.');
      return;
    }
    if (chosen.size === 0) {
      setProblem('Pick at least one person.');
      return;
    }
    if (chosen.size === people.length && people.length > 1 && !confirmAll) {
      setConfirmAll(true);
      return;
    }
    setSending(true);
    setProblem(null);
    const recipients = people.filter((p) => chosen.has(p.id));
    try {
      if (draft.addTo) {
        const added = await addPeopleToInvite(relay, draft.addTo, recipients, saidYes);
        if (!added) {
          setProblem('That meetup has been called off.');
          return;
        }
        if (added.failed.length) return partly(added);
        announce(`Invited ${recipients.length === 1 ? recipients[0]!.profile.displayName : `${recipients.length} more people`}.`);
        onSent(draft.addTo);
        return;
      }
      const result = await sendInvite(
        relay,
        me,
        recipients,
        {
          kind,
          start,
          end,
          place,
          spot,
          note: cleanText(note, LIMITS_INVITE.note) || undefined,
          sessionId: draft.sessionId,
          sessionTitle: draft.sessionTitle,
          prompt,
          doodle: doodle ?? skippedDoodle(), // skipped: a picked one, so they still have something to hold up
        },
        saidYes,
      );
      void setSetting('usedPrompts', rememberPrompt(used.current, prompt)).catch(() => {});
      if (result.failed.length) return partly(result);
      announce(`Invite sent to ${recipients.length === 1 ? recipients[0]!.profile.displayName : `${recipients.length} people`}. It’s in your day.`);
      onSent(result.invite.id);
    } catch {
      setProblem('That didn’t save. Try again in a moment.');
    } finally {
      setSending(false);
    }
  }

  function partly(result: { invite: Invite; failed: Connection[] }) {
    setMade(result);
    setProblem(`Sent, but it didn’t reach ${result.failed.map((f) => f.profile.displayName).join(', ')}. You might be offline. Try again to send it just to them.`);
  }

  async function retry() {
    if (!made) return;
    setSending(true);
    try {
      const failed = await deliverInvite(relay, made.invite, made.failed, saidYes);
      if (failed.length) return partly({ invite: made.invite, failed });
      announce('Sent to everyone now.');
      onSent(made.invite.id);
    } finally {
      setSending(false);
    }
  }

  return (
    <form class="stack" onSubmit={send} aria-labelledby="invite-heading" noValidate>
      <CloseButton onClick={onCancel} label="Close without sending" />
      <div>
        <h2 id="invite-heading" ref={heading} tabIndex={-1}>
          {adding ? 'Invite more people' : 'Invite someone'}
        </h2>
        <p class="muted">
          <span aria-hidden="true">{timeRange(shownStart, end)}</span>
          <span class="visually-hidden">{timeRangeSpoken(shownStart, end)}</span>
          {draft.sessionTitle && ` · ${draft.sessionTitle}`}
        </p>
      </div>

      {adding && <p>They join you at {draft.sessionTitle ?? 'the session'}, draw their own and hold up yours.</p>}

      {!adding && draft.kinds.length > 1 && (
        <fieldset>
          <legend>What kind?</legend>
          {draft.kinds.map((k) => (
            <label key={k} class="check">
              <input type="radio" name="invite-kind" checked={kind === k} onChange={() => setKind(k)} />
              <span>
                <strong>{KIND_INFO[k].label}</strong>: {KIND_INFO[k].line({ sessionTitle: draft.sessionTitle, place })}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {!adding && draft.kinds.length === 1 && <p>{KIND_INFO[kind].line({ sessionTitle: draft.sessionTitle, place })}</p>}

      <fieldset class="stack">
        <legend>Who?</legend>
        {people.length === 0 ? (
          <p class="muted">{adding ? 'Everyone you’re connected with already has this one.' : 'Nobody to invite yet. Connect with someone first.'}</p>
        ) : (
          <>
            <div class="actions select-all">
              <button type="button" class="button quiet" onClick={() => setChosen(chosen.size === people.length ? new Set() : new Set(people.map((p) => p.id)))}>
                {chosen.size === people.length ? 'Clear' : `Everyone (${people.length})`}
              </button>
            </div>
            {people.map((p) => (
              <label key={p.id} class="check">
                <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
                <span>
                  {p.profile.displayName}
                </span>
              </label>
            ))}
          </>
        )}
      </fieldset>

      {adding ? null : !isSession || kind !== 'sit-together' ? (
        <fieldset class="stack">
          <legend>Where?</legend>
          {draft.room && (
            <label class="check">
              <input type="radio" name="place" checked={placeId === 'room'} onChange={() => setPlaceId('room')} />
              {draft.room}
            </label>
          )}
          {PLACES.map((p) => (
            <label key={p.id} class="check">
              <input type="radio" name="place" checked={placeId === p.id} onChange={() => setPlaceId(p.id)} />
              <span>
                {p.name}
                {p.stepFree && (
                  <>
                    {' '}
                    <span aria-hidden="true" title="Step-free">
                      ♿
                    </span>
                    <span class="visually-hidden">, step-free</span>
                  </>
                )}
              </span>
            </label>
          ))}
          <label class="check">
            <input type="radio" name="place" checked={placeId === 'own'} onChange={() => setPlaceId('own')} />
            Somewhere else
          </label>
          {placeId === 'own' && (
            <div class="field">
              <label for="own-place">Where?</label>
              <input id="own-place" type="text" maxLength={LIMITS_INVITE.place} value={ownPlace} onInput={(e) => setOwnPlace(e.currentTarget.value)} />
            </div>
          )}
        </fieldset>
      ) : (
        <p class="muted">In {draft.room ?? 'the session room'}.</p>
      )}

      {!adding && (
        <>
          {spotOpen ? (
            <SpotPicker value={spot} onChange={setSpot} />
          ) : (
            <div class="actions">
              <button type="button" class="button quiet" aria-expanded="false" onClick={() => setSpotOpen(true)}>
                Pick a spot in the room
              </button>
            </div>
          )}

          <div class="field">
            <label for="invite-note">A note (optional)</label>
            <input id="invite-note" type="text" maxLength={LIMITS_INVITE.note} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
          </div>

          <fieldset class="stack">
            <legend>Your drawing</legend>
            <p class="hint">Everyone draws the same prompt. At the meetup they hold up yours and you hold up theirs: look for your own. Skip it and one is made for you.</p>
            <DoodlePad
              key={padKey}
              prompt={promptText(prompt)}
              onChange={(d) => {
                touched.current = true;
                setDoodle(d);
              }}
            />
            <div class="actions">
              <button
                type="button"
                class="button quiet"
                onClick={() => {
                  touched.current = true;
                  setPrompt((p) => pickPrompt(p, used.current));
                  setDoodle(null);
                  setPadKey((k) => k + 1);
                }}
              >
                Different prompt
              </button>
            </div>
          </fieldset>
        </>
      )}

      {problem && (
        <p class="error" role="alert">
          {problem}
        </p>
      )}
      {tooLate && !problem && (
        <p class="error">That’s just about over, so there’s no time left to meet. Pick a later break or session.</p>
      )}

      {/* Everyone you know: one check, as its own question with its own answers. */}
      {confirmAll && !sending ? (
        <div class="card stack confirm-card" role="group" aria-labelledby="confirm-all-q">
          <p id="confirm-all-q" class="lede">
            Send this to all {people.length} of your people?
          </p>
          <div class="actions">
            <button type="submit" class="button" ref={confirmBtn}>
              Yes, send to all {people.length}
            </button>
            <button type="button" class="button secondary" onClick={() => setConfirmAll(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : (
      <div class="actions">
        <button type="submit" class="button" disabled={sending || people.length === 0 || tooLate}>
          {sending ? 'Sending…' : made ? `Try again for ${made.failed.length === 1 ? made.failed[0]!.profile.displayName : `${made.failed.length} people`}` : 'Send'}
        </button>
        <button type="button" class="button secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      )}
    </form>
  );
}
