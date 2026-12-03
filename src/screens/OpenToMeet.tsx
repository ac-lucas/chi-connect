// Open to meet: at a session or at lunch, hold up the drawing that belongs to it. Everyone else who's open to meeting
// someone new there holds up the same one, so you can spot each other across the room and go say hi. Nothing is
// sent anywhere: every phone makes the drawing from the session's public ID (or the day, for lunch). Connecting
// still needs both people to add each other (scan or code), as always.
import { describeGenerated, doodleColor, generateDoodle } from '../schedule/doodle';
import { DoodleReplay } from './DoodleCard';
import { HoldUpButton, HoldUpDialog } from './HoldUpDialog';

/** The shared seed for a session (its program ID, or its own ID for a session typed by hand), or `lunch:<day>`. */
export const openSeed = (sessionKey: string) => `drawbridge-open-v1:${sessionKey}`;

export function OpenToMeetView({ sessionKey, title, onConnect, onClose }: { sessionKey: string; title: string; onConnect?: () => void; onClose: () => void }) {
  const seed = openSeed(sessionKey);
  const c = doodleColor(seed);
  const where = sessionKey.startsWith('lunch:') ? 'lunch' : 'this session';
  const shows = describeGenerated(seed);
  return (
    <HoldUpDialog
      bg={c.bg}
      fg={c.fg}
      lead={<>Anyone open to meet at {where} is holding up this same drawing. Spot one? Go say hi.</>}
      srHint={`Others open to meeting someone at ${where} show this same drawing, so sighted people can spot you and come over.`}
      onClose={onClose}
      art={<DoodleReplay items={[{ doodle: generateDoodle(seed), label: `The open-to-meet drawing for ${title}: ${shows}` }]} fg={c.fg} bg={c.bg} />}
      title="Open to meet"
      actions={
        onConnect && (
          <HoldUpButton fg={c.fg} onClick={onConnect}>
            Found someone? Connect!
          </HoldUpButton>
        )
      }
    >
      {/* In words too, so it can be said out loud ("look for a star and a moon") or read by a screen reader. */}
      <p class="findme-picked">{shows[0]!.toUpperCase() + shows.slice(1)}</p>
    </HoldUpDialog>
  );
}
