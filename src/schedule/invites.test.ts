import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomId } from '../model/ids';
import type { Connection } from '../model/types';
import { parseInviteChange, parseWireInvite } from '../relay/invites';
import { getInvite, listAllSchedule, putConnection, resetDatabaseForTests } from '../storage/db';
import { decodeDoodle, encodeDoodle, generateDoodle } from './doodle';
import { acceptInvite, addPeopleToInvite, cancelInvite, declineInvite, handleInviteMessage, pendingIncoming, sendInvite } from './invites';
import { describeSpot } from './spot';

const H = 3_600_000;
let n = 0;
beforeEach(async () => {
  await resetDatabaseForTests(`inv-${n++}`);
});

const conn = (name: string, demo = false): Connection => ({
  id: randomId(),
  profile: { displayName: name },
  state: 'connected',
  scheduleSharing: false,
  sharedSessionIds: [],
  demo,
  via: demo ? 'demo' : 'face-to-face',
});

const wire = (over: Record<string, unknown> = {}) => ({ id: randomId(), kind: 'meal', start: Date.now() + H, end: Date.now() + 2 * H, place: 'Lunch hall', ...over });

describe('parseWireInvite', () => {
  it('keeps valid invites and cleans text', () => {
    const w = parseWireInvite(wire({ note: 'See you‮ there', spot: { row: 'back', side: 'left', evil: 1 } }));
    expect(w?.note).toBe('See you there');
    expect(w?.spot).toEqual({ row: 'back', side: 'left' });
  });
  it('drops malformed invites', () => {
    for (const bad of [null, 'x', wire({ id: 'short' }), wire({ kind: 'party' }), wire({ end: Date.now() }), wire({ start: 'soon' }), wire({ end: Date.now() + 9 * H })]) {
      expect(parseWireInvite(bad)).toBeNull();
    }
  });
});

describe('receiving invites', () => {
  it('stores a new invite under the connection’s own name, ignores repeats and past ones', async () => {
    const sam = conn('Sam');
    const w = parseWireInvite(wire())!;
    expect(await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now())).toBe('new');
    expect(await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now())).toBeNull();
    const past = parseWireInvite(wire({ start: Date.now() - H, end: Date.now() + H }))!;
    expect(await handleInviteMessage(sam, { t: 'invite', v: 1, invite: past }, Date.now())).toBeNull();
    const [got] = await pendingIncoming();
    expect(got?.senderName).toBe('Sam');
    expect(got?.fromConnectionId).toBe(sam.id);
  });

  it('only the sender can change an invite, and the change is checked', async () => {
    const sam = conn('Sam');
    const eve = conn('Eve');
    const w = parseWireInvite(wire())!;
    await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now());
    const change = parseInviteChange({ id: w.id, place: 'Courtyard', spot: { row: 'back', side: 'left' }, note: 'x'.repeat(500) })!;
    expect(change.note?.length).toBeLessThanOrEqual(140);
    expect(parseInviteChange({ id: 'not an id' })).toBeNull();
    expect(await handleInviteMessage(eve, { t: 'update', v: 1, change }, Date.now())).toBeNull();
    expect((await getInvite(w.id))?.place).toBe('Lunch hall');
    expect(await handleInviteMessage(sam, { t: 'update', v: 1, change }, Date.now())).toBe('changed');
    const got = await getInvite(w.id);
    expect(got?.place).toBe('Courtyard');
    expect(describeSpot(got?.meetingSpot)).toBeTruthy();
  });

  it('only the sender can cancel an invite', async () => {
    const sam = conn('Sam');
    const eve = conn('Eve');
    const w = parseWireInvite(wire())!;
    await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now());
    expect(await handleInviteMessage(eve, { t: 'cancel', v: 1, id: w.id }, Date.now())).toBeNull();
    expect((await getInvite(w.id))?.status).toBe('pending');
    expect(await handleInviteMessage(sam, { t: 'cancel', v: 1, id: w.id }, Date.now())).toBe('changed');
    expect(await pendingIncoming()).toEqual([]);
  });

  it("declining keeps no details, a repeat delivery can't bring it back, and expired ones disappear quietly", async () => {
    const sam = conn('Sam');
    await putConnection(sam);
    const w = parseWireInvite(wire())!;
    await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now());
    await declineInvite((await getInvite(w.id))!);
    const tomb = (await getInvite(w.id))!;
    expect(tomb.status).toBe('declined');
    expect([tomb.place, tomb.note, tomb.meetingSpot]).toEqual([undefined, undefined, undefined]);
    expect(await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now())).toBeNull(); // replayed
    expect(await handleInviteMessage(sam, { t: 'cancel', v: 1, id: w.id }, Date.now())).toBeNull(); // tombstone stays as is
    expect(await pendingIncoming()).toEqual([]);
    await pendingIncoming(w.start + 1); // its time has come: the tombstone goes too
    expect(await getInvite(w.id)).toBeNull();
    const soon = parseWireInvite(wire({ start: Date.now() + 1000, end: Date.now() + H }))!;
    await handleInviteMessage(sam, { t: 'invite', v: 1, invite: soon }, Date.now());
    expect(await pendingIncoming(Date.now() + 2000)).toEqual([]);
  });
});

describe('retention', () => {
  it('deletes the meeting spot and note once the meetup has ended', async () => {
    const sam = conn('Sam');
    await putConnection(sam);
    const w = parseWireInvite(wire({ spot: { row: 'front', side: 'left' }, note: 'by the door' }))!;
    await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now());
    await acceptInvite(null, { ...(await getInvite(w.id))!, simulated: true });
    expect((await getInvite(w.id))!.meetingSpot).toBeTruthy();
    await pendingIncoming(w.end + 1);
    const after = (await getInvite(w.id))!;
    expect(after.meetingSpot).toBeUndefined();
    expect(after.note).toBeUndefined();
    expect(after.status).toBe('accepted'); // still counts for your own recap
  });

  it('refuses invites dated far in the future', async () => {
    const sam = conn('Sam');
    await putConnection(sam);
    const far = Date.now() + 60 * 24 * H;
    const w = parseWireInvite(wire({ start: far, end: far + H }))!;
    expect(await handleInviteMessage(sam, { t: 'invite', v: 1, invite: w }, Date.now())).toBeNull();
  });
});

describe('sending and answering', () => {
  it('counts a yes only from someone who was invited', async () => {
    const sam = conn('Sam', true);
    const eve = conn('Eve');
    await putConnection(sam);
    const { invite } = await sendInvite(null, 'Ana', [sam], { kind: 'break-together', start: Date.now() + H, end: Date.now() + 2 * H }, () => {});
    expect(await handleInviteMessage(eve, { t: 'yes', v: 1, id: invite.id }, Date.now())).toBeNull();
    // Sam is a demo person, so their yes is simulated; a real yes from Sam would also count:
    expect(await handleInviteMessage(sam, { t: 'yes', v: 1, id: invite.id }, Date.now())).toBe('changed');
    expect((await getInvite(invite.id))?.acceptedIds).toEqual([sam.id]);
    expect((await listAllSchedule()).some((s) => s.inviteId === invite.id)).toBe(true);
    await cancelInvite(null, (await getInvite(invite.id))!);
    expect((await listAllSchedule()).some((s) => s.inviteId === invite.id)).toBe(false);
  });

  it('a yes carries the guest’s doodle; saying yes keeps my own; both go when the meetup ends', async () => {
    const sam = conn('Sam');
    await putConnection(sam);
    const { invite } = await sendInvite(null, 'Ana', [sam], { kind: 'meal', start: Date.now() + H, end: Date.now() + 2 * H, prompt: 'snack', doodle: encodeDoodle(generateDoodle('ana')) }, () => {});
    const theirs = encodeDoodle(generateDoodle('sam'));
    await handleInviteMessage(sam, { t: 'yes', v: 1, id: invite.id, doodle: theirs }, Date.now());
    const got = await getInvite(invite.id);
    expect(got?.guestDoodles?.[sam.id]).toBe(theirs);
    expect(got?.prompt).toBe('snack');

    // The other side: an incoming invite I say yes to (simulated, so no relay needed).
    const mina = conn('Mina', true);
    await putConnection(mina);
    const mine = encodeDoodle(generateDoodle('me'));
    const w = wire({ start: Date.now() + 60_000, end: Date.now() + 120_000, doodle: encodeDoodle(generateDoodle('mina')), prompt: 'shoes' });
    await handleInviteMessage(mina, { t: 'invite', v: 1, invite: parseWireInvite(w)! }, Date.now());
    await acceptInvite(null, (await getInvite(w.id as string))!, mine);
    expect((await getInvite(w.id as string))?.myDoodle).toBe(mine);

    await pendingIncoming(Date.now() + 3 * H); // after both meetups end
    for (const id of [invite.id, w.id as string]) {
      const after = await getInvite(id);
      expect(after?.doodle).toBeUndefined();
      expect(after?.myDoodle).toBeUndefined();
      expect(after?.guestDoodles).toBeUndefined();
    }
  });

  it('a demo person who says yes “draws” one', async () => {
    const mina = conn('Mina', true);
    await putConnection(mina);
    // Catch only the simulated reply's delay (the database needs real timers), then run it straight away.
    const real = globalThis.setTimeout;
    const later: (() => void)[] = [];
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if ((ms ?? 0) >= 2000) {
        later.push(fn);
        return 0;
      }
      return real(fn, ms);
    }) as typeof setTimeout);
    try {
      const { invite } = await sendInvite(null, 'Ana', [mina], { kind: 'meal', start: Date.now() + H, end: Date.now() + 2 * H }, () => {});
      spy.mockRestore();
      later.forEach((f) => f());
      await vi.waitFor(async () => expect((await getInvite(invite.id))?.acceptedIds).toEqual([mina.id]));
      expect(decodeDoodle((await getInvite(invite.id))?.guestDoodles?.[mina.id])).not.toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('invites more people to the same meetup, adding only new ones', async () => {
    const a = conn('A', true);
    const b = conn('B', true);
    const { invite } = await sendInvite(null, 'Ana', [a], { kind: 'sit-together', start: Date.now() + H, end: Date.now() + 2 * H, sessionId: 'p1' }, () => {});
    const added = await addPeopleToInvite(null, invite.id, [a, b], () => {});
    expect(added?.invite.id).toBe(invite.id);
    expect((await getInvite(invite.id))?.recipientIds).toEqual([a.id, b.id]);
    expect((await listAllSchedule()).filter((s) => s.inviteId === invite.id)).toHaveLength(1);
    await cancelInvite(null, (await getInvite(invite.id))!);
    expect(await addPeopleToInvite(null, invite.id, [conn('C', true)], () => {})).toBeNull();
  });

  it('reports a failure for real people when there is no relay', async () => {
    const real = conn('Real');
    const { failed } = await sendInvite(null, 'Ana', [real], { kind: 'meal', start: Date.now() + H, end: Date.now() + 2 * H }, () => {});
    expect(failed.map((f) => f.profile.displayName)).toEqual(['Real']);
  });

  it('saying yes to a simulated invite puts it in the day with the place filled in', async () => {
    const mina = conn('Mina', true);
    await putConnection(mina);
    const w = parseWireInvite(wire())!;
    await handleInviteMessage(mina, { t: 'invite', v: 1, invite: w }, Date.now());
    await acceptInvite(null, (await getInvite(w.id))!);
    const item = (await listAllSchedule()).find((s) => s.inviteId === w.id);
    expect(item?.place).toBe('Lunch hall');
    expect(item?.title).toBe('Lunch with Mina');
  });
});

describe('spots', () => {
  it('describes spots in plain words', () => {
    expect(describeSpot({ row: 'back', side: 'left', aisleSeat: true })).toBe('Back left, aisle seat');
    expect(describeSpot({ row: 'middle', side: 'center' })).toBe('Middle center');
    expect(describeSpot({ byDoor: true })).toBe('By the door');
    expect(describeSpot(undefined)).toBe('');
  });
});
