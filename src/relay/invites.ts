// The invite as it travels between two phones (inside an encrypted pair message). Untrusted on arrival.
import { RANDOM_ID } from '../model/ids';
import type { InviteKind, MeetingSpot } from '../model/types';
import { cleanText } from '../model/text';
import { cleanSpot } from '../schedule/spot';
import { decodeDoodle, encodeDoodle, isPromptKey } from '../schedule/doodle';

export const LIMITS_INVITE = { place: 80, note: 140, title: 300 } as const;
export const INVITE_KINDS: readonly InviteKind[] = ['meal', 'break-together', 'sit-together', 'walk-over', 'arrive-together', 'catch-up'];
const ID = RANDOM_ID;
const SESSION_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_LENGTH_MS = 6 * 60 * 60 * 1000;
const EARLIEST = Date.UTC(2024, 0, 1);

export interface WireInvite {
  id: string;
  kind: InviteKind;
  start: number;
  end: number;
  place?: string;
  spot?: MeetingSpot;
  note?: string;
  sessionId?: string;
  sessionTitle?: string;
  /** Encoded doodle strokes. */
  /** What to draw: a prompt key. */
  prompt?: string;
  doodle?: string;
}

const time = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > EARLIEST ? v : null);

export function parseWireInvite(v: unknown): WireInvite | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !ID.test(o.id)) return null;
  if (!INVITE_KINDS.includes(o.kind as InviteKind)) return null;
  const start = time(o.start);
  const end = time(o.end);
  if (start === null || end === null || end <= start || end - start > MAX_LENGTH_MS) return null;
  const out: WireInvite = { id: o.id, kind: o.kind as InviteKind, start, end };
  const place = cleanText(o.place, LIMITS_INVITE.place);
  if (place) out.place = place;
  const spot = cleanSpot(o.spot);
  if (spot) out.spot = spot;
  const note = cleanText(o.note, LIMITS_INVITE.note);
  if (note) out.note = note;
  if (typeof o.sessionId === 'string' && SESSION_ID.test(o.sessionId)) out.sessionId = o.sessionId;
  const sessionTitle = cleanText(o.sessionTitle, LIMITS_INVITE.title);
  if (sessionTitle) out.sessionTitle = sessionTitle;
  // Checked byte by byte, then re-encoded, so only a well-formed doodle is ever stored.
  const doodle = decodeDoodle(o.doodle);
  if (doodle) out.doodle = encodeDoodle(doodle);
  if (isPromptKey(o.prompt)) out.prompt = o.prompt;
  return out;
}

/** What the person who sent an invite can change afterwards: the place, the spot in the room and the note. */
export interface InviteChange {
  id: string;
  place?: string;
  spot?: MeetingSpot;
  note?: string;
}

/** An invite change on arrival: untrusted, so checked and size-limited like the invite itself. Empty fields clear. */
export function parseInviteChange(v: unknown): InviteChange | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !ID.test(o.id)) return null;
  const out: InviteChange = { id: o.id };
  const place = cleanText(o.place, LIMITS_INVITE.place);
  if (place) out.place = place;
  const spot = cleanSpot(o.spot);
  if (spot) out.spot = spot;
  const note = cleanText(o.note, LIMITS_INVITE.note);
  if (note) out.note = note;
  return out;
}
