// For first-timers: the unwritten rules regulars already know. Shown until "Got it", once per phone.
import { useEffect, useState } from 'preact/hooks';
import { getSetting, setSetting } from '../../storage/db';
import { announce } from '../../ui/announce';

export function FirstTimeCard({ firstTimer }: { firstTimer: boolean }) {
  const [seen, setSeen] = useState(true); // hidden until storage says otherwise, so it never flashes
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void getSetting('firstTimeTipsSeen').then((s) => setSeen(!!s));
  }, []);
  // Someone who said it's their first time sees the tips straight away; everyone else can open them.
  useEffect(() => setOpen(firstTimer), [firstTimer]);
  if (seen) return null;

  async function gotIt() {
    await setSetting('firstTimeTipsSeen', true);
    setSeen(true);
    announce('Tips hidden.');
    setTimeout(() => document.querySelector<HTMLElement>('#today-heading')?.focus(), 0);
  }

  return (
    <section class="card stack first-time" aria-labelledby="first-time-heading">
      <h3 id="first-time-heading">
        <button type="button" class="row-toggle" aria-expanded={open} aria-controls="first-time-tips" onClick={() => setOpen((o) => !o)}>
          New here? What regulars know
          <span class="row-chevron" aria-hidden="true">
            {open ? '▴' : '▾'}
          </span>
        </button>
      </h3>
      {open && (
        <ol id="first-time-tips" class="stack tips">
          <li>The hallway between sessions is half the point. Chatting there is normal, not rude.</li>
          <li>You don’t have to go to everything. Skipping a slot to rest is common.</li>
          <li>Lunch is the easiest time to meet someone. “Mind if I sit here?” works.</li>
          <li>Slipping out of a talk partway through is fine. Go quietly.</li>
          <li>Most people feel like they don’t know anyone. Saying hi helps them too.</li>
        </ol>
      )}
      <div class="actions">
        <button type="button" class="button quiet" onClick={() => void gotIt()}>
          Got it, hide this
        </button>
      </div>
    </section>
  );
}
