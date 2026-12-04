import { useEffect, useRef, useState } from 'preact/hooks';
import { toSharedProfile } from '../model/profile';
import type { Profile } from '../model/types';
import type { Program } from '../program/types';
import { getSetting, listCatchUp, setSetting, wipeEverything } from '../storage/db';
import { announce } from '../ui/announce';
import { useScreenHeading } from '../ui/useScreenHeading';
import { useLive } from '../ui/useLive';
import { ProfileCard } from './ProfileCard';
import { ProgramNote } from './ProgramNote';

interface Props {
  profile: Profile;
  onEdit: () => void;
  onCatchUp: () => void;
  onRecap: () => void;
  /** Open the intro slides again. */
  onIntro: () => void;
  /** For the program data credit, which lives at the end of this screen. */
  program?: Program | null;
}

export function MeScreen({ profile, onEdit, onCatchUp, onRecap, onIntro, program }: Props) {
  const heading = useScreenHeading<HTMLHeadingElement>();
  const live = useLive(
    async () => ({ quiet: !!(await getSetting('quietMode')), snoozeUntil: (await getSetting('snoozeUntil')) ?? 0, catchUp: (await listCatchUp()).length }),
    ['settings', 'catchUp'],
  );
  const { quiet, snoozeUntil, catchUp } = live ?? { quiet: false, snoozeUntil: 0, catchUp: 0 };
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [wipeFailed, setWipeFailed] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const wipeOpener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmWipe) confirmRef.current?.focus();
  }, [confirmWipe]);

  async function wipe() {
    setWiping(true);
    setWipeFailed(false);
    try {
      await wipeEverything();
      announce('Everything is deleted. Starting fresh.');
      location.reload();
    } catch {
      setWiping(false);
      setWipeFailed(true);
      announce('Couldn’t delete everything. Close Drawbridge in other tabs or windows, then try again.');
    }
  }

  async function toggleQuiet(on: boolean) {
    await setSetting('quietMode', on);
    announce(on ? 'Paused. Suggestions stop and invites wait.' : 'Back on. Any invites that waited are on Today.');
  }
  async function unsnooze() {
    await setSetting('snoozeUntil', 0);
    announce('Suggestions are back on.');
  }

  const snoozed = snoozeUntil > Date.now();

  return (
    <section class="stack" aria-labelledby="me-heading">
      <h2 id="me-heading" ref={heading} tabIndex={-1}>
        You
      </h2>
      <section class="stack" aria-labelledby="me-preview">
        <h3 id="me-preview" class="section-label">What people see when you connect</h3>
        <ProfileCard profile={toSharedProfile(profile)} compact />
        <div class="actions">
          <button type="button" class="button secondary" onClick={onEdit}>
            Edit profile
          </button>
        </div>
      </section>

      {/* Settings-style list: full-width rows, each one a place to go. */}
      <nav aria-label="More">
        <ul class="list-rows">
          <li>
            <button type="button" onClick={onRecap}>
              <span>Your week and follow-ups</span>
              <span class="chev" aria-hidden="true">›</span>
            </button>
          </li>
          <li>
            <button type="button" onClick={onCatchUp}>
              <span>Catch up later{catchUp ? ` (${catchUp})` : ''}</span>
              <span class="chev" aria-hidden="true">›</span>
            </button>
          </li>
          <li>
            <button type="button" onClick={onIntro}>
              <span>How Drawbridge works</span>
              <span class="chev" aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </nav>

      <section class="stack" aria-labelledby="me-suggestions">
        <h3 id="me-suggestions" class="section-label">Pause</h3>
        <label class="check">
          <input type="checkbox" checked={quiet} onChange={(e) => void toggleQuiet(e.currentTarget.checked)} />
          <span>Pause suggestions and invites. Invites wait until you turn this off.</span>
        </label>
        {snoozed && (
          <p>
            Snoozed until {new Date(snoozeUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.{' '}
            <button type="button" class="button quiet inline" onClick={() => void unsnooze()}>
              Turn back on
            </button>
          </p>
        )}
      </section>

      <section class="stack" aria-labelledby="me-data">
        <h3 id="me-data" class="section-label">Your data</h3>
        <p class="hint">Stored only on this device. No account, no sign-in.</p>
        {confirmWipe ? (
          <div class="card stack" role="group" aria-labelledby="wipe-q">
            <p id="wipe-q">
              Delete your profile, people, notes, follow-ups, day plan and invites from this device? This can’t be undone.
              Nobody is told. Anything waiting for you on the relay is encrypted and deletes itself within a day.
            </p>
            {wipeFailed && (
              <p class="error">Couldn’t delete everything. Close Drawbridge in other tabs or windows, then try again.</p>
            )}
            <div class="actions">
              <button type="button" class="button danger" ref={confirmRef} onClick={() => void wipe()} disabled={wiping}>
                {wiping ? 'Deleting…' : 'Delete everything'}
              </button>
              <button
                type="button"
                class="button secondary"
                onClick={() => {
                  setConfirmWipe(false);
                  setTimeout(() => wipeOpener.current?.focus(), 0);
                }}
              >
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <div class="actions">
            <button type="button" class="button danger-text" ref={wipeOpener} onClick={() => setConfirmWipe(true)}>
              Delete everything on this device
            </button>
          </div>
        )}
      </section>

      {program && <ProgramNote program={program} />}
    </section>
  );
}
