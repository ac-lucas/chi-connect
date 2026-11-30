// Open to meet: at a session, hold up the drawing that belongs to that session. Everyone else who's open to meeting
// someone new there holds up the same one, so you can spot each other across the room and go say hi. Nothing is
// sent anywhere: every phone makes the drawing from the session's public ID. Connecting still needs both people
// to add each other (scan or code), as always.
import { doodleColor, generateDoodle } from '../schedule/doodle';
import { DoodleReplay } from './DoodleCard';
import { HoldUpDialog } from './ShapeCard';

/** The shared seed for a session (its program ID, or its own ID for a session typed by hand). */
export const openSeed = (sessionKey: string) => `drawbridge-open-v1:${sessionKey}`;

export function OpenToMeetView({ sessionKey, title, onConnect, onClose }: { sessionKey: string; title: string; onConnect?: () => void; onClose: () => void }) {
  const seed = openSeed(sessionKey);
  const c = doodleColor(seed);
  return (
    <HoldUpDialog
      bg={c.bg}
      fg={c.fg}
      lead={<>Anyone open to meet at this session is holding up this same drawing. Spot one? Go say hi.</>}
      srHint="Others open to meeting someone at this session show this same drawing, so sighted people can spot you and come over."
      onClose={onClose}
      art={<DoodleReplay items={[{ doodle: generateDoodle(seed), label: `The open-to-meet drawing for ${title}` }]} fg={c.fg} bg={c.bg} />}
      actions={
        onConnect && (
          <button type="button" class="findme-small" style={{ color: c.fg, borderColor: c.fg }} onClick={onConnect}>
            Found someone? Connect
          </button>
        )
      }
    >
      <h2 id="findme-word" class="findme-word doodle-title">
        Open to meet
      </h2>
    </HoldUpDialog>
  );
}
