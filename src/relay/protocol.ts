// One-way connecting through the relay (F01 QR, F02 six-digit code, F03 link).
//
//  A shows a code: an "intro" with a fresh nonce, a P-256 public key and its own mailbox. A keeps the private key.
//  B reads it, sees A's profile and taps "Send request":
//    B makes a nonce, a key pair and a mailbox for this connection, and sends a "hello" to A's intro mailbox:
//    B's public key in the clear, then B's own code sealed with a key from ECDH(B's private key, A's public key).
//    Only A can open it: not people who saw A's code, and not the relay. B is now "pending-sent".
//  A's phone finds the hello, opens it, and shows a request (pending-received). Nothing is sent back yet.
//  If A approves: A makes its own mailbox for this connection and sends "accept" to B's mailbox,
//    encrypted with the pair secret (ECDH of the two keys, bound to both codes). Both are now "connected".
//  If A ignores or declines, nothing is sent. B is never told (quiet by default).
//
//  Six-digit codes (F02) work the same way, but the code itself never carries anyone's card. A puts only its
//  intro's key and mailbox, plus a CPace value, behind the code. B reads the code, does its half of CPace, and sends
//  its hello sealed with the CPace key: only someone who had the code can open it, and the relay has nothing it can
//  crack offline. A's card goes back with A's yes, sealed with the pair secret.

import { RANDOM_ID, randomId } from '../model/ids';
import type { Connection, Intro, SharedProfile } from '../model/types';
// The CPace maths (and @noble) loads only when a six-digit code is used: see cpaceMaths below.
import { ELEMENT_CHARS, isElementText, newSid } from './cpaceText';
import { parseInviteChange, parseWireInvite, type InviteChange, type WireInvite } from './invites';
import { decodeDoodle, encodeDoodle } from '../schedule/doodle';
import { decodeCode, encodeCode, profileFromWire, profileToWire, type ConnectPayload } from '../connect/payload';
import { helloSecret, isPublicKeyText, newPairKey, pairSecret, PUBLIC_KEY_CHARS } from '../connect/pairing';
import { ADDRESS, isInHome, newAddress, splitAddress, type Home } from './address';
import { codeKey, mailboxKey, open, seal } from './crypto';
import { RelayError, type Transport } from './transport';

/** One-way codes last a little under a day, leaving room for phone clocks that disagree. */
export const INTRO_TTL_MS = 20 * 60 * 60 * 1000;
/** Keep intros a while after they expire so late requests can still be read. */
export const INTRO_KEEP_MS = 48 * 60 * 60 * 1000;
const MESSAGE_TTL_S = 24 * 60 * 60;
/** Allowance for phone clocks that disagree when checking an intro's own expiry. */
const CLOCK_SKEW_MS = 10 * 60 * 1000;
/** Most new requests taken in one sync, and most waiting at once; more are dropped quietly (flood guard). */
export const MAX_NEW_REQUESTS_PER_SYNC = 10;
export const MAX_PENDING_REQUESTS = 30;

/** The relay's timestamp is not trusted: keep it between a day ago and now. */
export function clampSentAt(created: number, now: number): number {
  if (!Number.isFinite(created)) return now;
  return Math.min(now, Math.max(now - (MESSAGE_TTL_S * 1000 + 60 * 60 * 1000), created));
}
const ID = RANDOM_ID;
const SESSION_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_SHARED_SESSIONS = 300;

/** A fresh mailbox address in this device's home (registered with the relay before it's shown or used). */
export const newBox = (home: Home): string => newAddress(home);

/**
 * A new one-way code. `exportable` is for browsers that can't store a CryptoKey: the private key is then kept
 * as JWK (see canStoreCryptoKeys in storage).
 */
export async function newIntro(home: Home, now = Date.now(), { exportable = false } = {}): Promise<Intro> {
  const key = await newPairKey(exportable);
  const privateJwk = exportable ? await crypto.subtle.exportKey('jwk', key.privateKey) : undefined;
  return {
    ...(privateJwk ? { privateJwk } : {}),
    nonce: randomId(),
    publicKey: key.publicKey,
    privateKey: key.privateKey,
    mailboxId: newBox(home),
    createdAt: now,
    expiresAt: now + INTRO_TTL_MS,
  };
}

/** An intro we can still use: made with a key pair (older ones, from before keys existed, can't open requests). */
export function hasKeys(i: Intro): i is Intro & { publicKey: string; privateKey: CryptoKey } {
  return !!i.publicKey && !!i.privateKey;
}

export function introPayload(profile: SharedProfile, intro: Intro): ConnectPayload {
  if (!hasKeys(intro)) throw new Error('intro-without-key');
  return { mode: 'r', nonce: intro.nonce, publicKey: intro.publicKey, mailboxId: intro.mailboxId, expiresAt: intro.expiresAt, profile };
}

const HELLO_VERSION = 2;

/** A new connection waiting on a yes (either way round), with the defaults every request starts with. */
const pendingConnection = (c: Omit<Connection, 'id' | 'via' | 'scheduleSharing' | 'sharedSessionIds' | 'demo'>): Connection => ({
  id: randomId(),
  via: 'request',
  scheduleSharing: false,
  sharedSessionIds: [],
  demo: false,
  ...c,
});

/** B: send a request to the person whose one-way code we read. Returns our pending connection. */
export async function sendRequest(t: Transport, home: Home, theirs: ConnectPayload, me: SharedProfile, now = Date.now()): Promise<Connection> {
  if (theirs.mode !== 'r' || !theirs.mailboxId) throw new Error('not-a-request-code');
  const nonce = randomId();
  const key = await newPairKey();
  const box = newBox(home);
  await t.register(home, [splitAddress(box).box]);
  const mine = { mode: 'r' as const, nonce, publicKey: key.publicKey, mailboxId: box, expiresAt: now + INTRO_TTL_MS, profile: me };
  const myCode = await encodeCode(mine);
  const hs = await helloSecret(key.privateKey, theirs, key.publicKey, theirs.publicKey);
  const sealed = await seal(await mailboxKey(hs, 'hello', theirs.mailboxId), { t: 'hello', v: HELLO_VERSION, code: myCode }, theirs.mailboxId);
  // Our public key goes first, in the clear: A needs it to work out the key that opens the rest.
  await t.send(theirs.mailboxId, key.publicKey + sealed, MESSAGE_TTL_S);
  return pendingConnection({
    profile: theirs.profile,
    state: 'pending-sent',
    requestedAt: now,
    myMailboxId: box,
    theirNonce: theirs.nonce,
    // The private key is used once, here, and then dropped: later messages use the pair secret.
    sharedSecret: await pairSecret(key.privateKey, mine, theirs),
  });
}

/**
 * A: open a hello that arrived in an intro mailbox. Null if it isn't a valid request.
 * `sentAt` is when the relay received it: the sender's code inside is checked against that time, so a request
 * still waiting on the relay (up to a day) isn't dropped just because the code inside has since expired.
 */
export async function openHello(intro: Intro, ct: string, now = Date.now(), sentAt = now): Promise<Connection | null> {
  if (!hasKeys(intro) || ct.length <= PUBLIC_KEY_CHARS) return null;
  // The code says it works until expiresAt: refuse requests sent after that (kept intros are only for late mail).
  if (sentAt > intro.expiresAt + CLOCK_SKEW_MS) return null;
  const senderKey = ct.slice(0, PUBLIC_KEY_CHARS);
  if (!isPublicKeyText(senderKey)) return null;
  let hs: string;
  try {
    hs = await helloSecret(intro.privateKey, intro, senderKey, senderKey);
  } catch {
    return null; // not a valid public key
  }
  const msg = (await open(await mailboxKey(hs, 'hello', intro.mailboxId), ct.slice(PUBLIC_KEY_CHARS), intro.mailboxId)) as {
    t?: unknown;
    v?: unknown;
    code?: unknown;
  } | null;
  if (!msg || msg.t !== 'hello' || msg.v !== HELLO_VERSION || typeof msg.code !== 'string') return null;
  let theirs: ConnectPayload;
  try {
    theirs = await decodeCode(msg.code, Math.min(sentAt, now));
  } catch {
    return null;
  }
  // The key inside must be the one the hello was sealed with, so nobody can wrap someone else's code.
  if (theirs.mode !== 'r' || !theirs.mailboxId || theirs.nonce === intro.nonce || theirs.publicKey !== senderKey) return null;
  if (theirs.mailboxId === intro.mailboxId) return null; // pointing us at our own mailbox: refuse
  return pendingConnection({
    profile: theirs.profile,
    state: 'pending-received',
    requestedAt: now,
    mailboxId: theirs.mailboxId,
    theirNonce: theirs.nonce,
    sharedSecret: await pairSecret(intro.privateKey, intro, theirs),
  });
}

/** A: approve a request. Sends "accept" to B and returns the connected connection. */
export async function approveRequest(t: Transport, home: Home, c: Connection, me?: SharedProfile, now = Date.now()): Promise<Connection> {
  if (c.state !== 'pending-received' || !c.mailboxId || !c.sharedSecret) throw new Error('not-pending');
  if (c.sendCard && !me) throw new Error('card-needed');
  const box = newBox(home);
  await t.register(home, [splitAddress(box).box]);
  // A request sent by six-digit code came without our card: it goes with the yes, under the pair's key.
  const msg = c.sendCard && me ? { t: 'accept', v: 1, mailbox: box, card: profileToWire(me) } : { t: 'accept', v: 1, mailbox: box };
  const ct = await seal(await mailboxKey(c.sharedSecret, 'msg', c.mailboxId), msg, c.mailboxId);
  await t.send(c.mailboxId, ct, MESSAGE_TTL_S);
  return { ...c, state: 'connected', connectedAt: now, myMailboxId: box, sendCard: undefined };
}

/**
 * Messages between connected (or pending-sent) pairs, after the hello. Invites go to connected pairs only.
 * There is deliberately no "no" reply: declining or ignoring an invite sends nothing (quiet by default).
 */
export type PairMessage =
  | { t: 'accept'; v: 1; mailbox: string; card?: SharedProfile }
  | { t: 'invite'; v: 1; invite: WireInvite }
  /** Yes, with the guest's doodle (the sender holds it up to be found). */
  | { t: 'yes'; v: 1; id: string; doodle?: string }
  | { t: 'cancel'; v: 1; id: string }
  /** The sender changed the place, spot or note of an invite (fields left out are cleared). */
  | { t: 'update'; v: 1; change: InviteChange }
  /** F14: the program session IDs someone saved, sent only if they chose to share with this person. Empty = stopped sharing. */
  | { t: 'sessions'; v: 1; ids: string[] };

/** Send a message to a connection's mailbox, sealed with the pair's key. */
export async function sendPairMessage(t: Transport, c: Connection, msg: PairMessage, ttlSeconds = MESSAGE_TTL_S): Promise<void> {
  if (c.state !== 'connected' || !c.mailboxId || !c.sharedSecret) throw new Error('not-connected');
  const ttl = Math.max(60, Math.min(MESSAGE_TTL_S, Math.round(ttlSeconds)));
  const ct = await seal(await mailboxKey(c.sharedSecret, 'msg', c.mailboxId), msg, c.mailboxId);
  await t.send(c.mailboxId, ct, ttl);
}

/** Decrypt a message to one of our pair mailboxes. Null if it doesn't open (wrong key, tampered or junk). */
async function openPair(c: Connection, ct: string): Promise<unknown> {
  if (!c.sharedSecret || !c.myMailboxId) return null;
  return open(await mailboxKey(c.sharedSecret, 'msg', c.myMailboxId), ct, c.myMailboxId);
}

function parsePairMessage(value: unknown): PairMessage | null {
  const msg = value as Record<string, unknown> | null;
  if (!msg || typeof msg !== 'object' || msg.v !== 1) return null;
  if (msg.t === 'accept' && typeof msg.mailbox === 'string' && ADDRESS.test(msg.mailbox)) {
    const card = msg.card === undefined ? null : profileFromWire(msg.card);
    return card ? { t: 'accept', v: 1, mailbox: msg.mailbox, card } : { t: 'accept', v: 1, mailbox: msg.mailbox };
  }
  if (msg.t === 'invite') {
    const invite = parseWireInvite(msg.invite);
    return invite ? { t: 'invite', v: 1, invite } : null;
  }
  if (msg.t === 'yes' && typeof msg.id === 'string' && ID.test(msg.id)) {
    const d = decodeDoodle(msg.doodle);
    return d ? { t: 'yes', v: 1, id: msg.id, doodle: encodeDoodle(d) } : { t: 'yes', v: 1, id: msg.id };
  }
  if (msg.t === 'cancel' && typeof msg.id === 'string' && ID.test(msg.id)) return { t: 'cancel', v: 1, id: msg.id };
  if (msg.t === 'update') {
    const change = parseInviteChange(msg.change);
    return change ? { t: 'update', v: 1, change } : null;
  }
  if (msg.t === 'sessions' && Array.isArray(msg.ids) && msg.ids.length <= MAX_SHARED_SESSIONS) {
    const ids = [...new Set(msg.ids.filter((x): x is string => typeof x === 'string' && SESSION_ID.test(x)))];
    return { t: 'sessions', v: 1, ids };
  }
  return null;
}

export interface SyncStore {
  intros(): Promise<Intro[]>;
  connections(): Promise<Connection[]>;
  put(c: Connection): Promise<void>;
  /** Change some fields of a stored connection (read fresh, so newer fields aren't overwritten). */
  patch?(id: string, p: Partial<Connection>): Promise<unknown>;
  /** Invites and replies from a connected pair. `sentAt` is when the relay received it. */
  onPairMessage?(c: Connection, msg: Exclude<PairMessage, { t: 'accept' }>, sentAt: number): Promise<void>;
  /** Message IDs handled last sync, to ack on this one (kept on the phone, so closing the app loses nothing). */
  acks(): Promise<string[]>;
  setAcks(ids: string[]): Promise<void>;
  /** Nonces of requests turned down here: a resent copy is cleared, not shown again. */
  declined?(): Promise<string[]>;
  /** A six-digit code's secret has been used: drop it (each code is good for one request). */
  usedCodeShare?(introNonce: string, sid: string): Promise<void>;
}

export interface SyncResult {
  newRequests: Connection[];
  accepted: Connection[];
  /** Invite messages handled. */
  messages: number;
  /** The relay held some messages back (reply size cap): sync again soon. */
  more: boolean;
}

/**
 * One relay call: ack what was handled last time, keep only the mailboxes still in use (the relay drops the
 * rest, with their mail), and fetch what's new. What's handled now is acked on the next call.
 */
export async function syncOnce(t: Transport, home: Home, store: SyncStore, now = Date.now()): Promise<SyncResult> {
  const intros = (await store.intros()).filter((i) => hasKeys(i) && i.expiresAt + INTRO_KEEP_MS > now && isInHome(i.mailboxId, home));
  const conns = await store.connections();
  const owned = conns.filter((c) => !c.demo && isInHome(c.myMailboxId, home));
  const result: SyncResult = { newRequests: [], accepted: [], messages: 0, more: false };
  const keep = [...intros.map((i) => splitAddress(i.mailboxId).box), ...owned.map((c) => splitAddress(c.myMailboxId!).box)];
  const pendingAcks = await store.acks();
  if (keep.length === 0 && pendingAcks.length === 0) return result;

  // Every sync also (re)registers the mailboxes in use. A mailbox registered just as another sync was on its way
  // with an older `keep` list gets dropped by that sync; this puts it back. (The relay counts these against its
  // per-home cap twice, so a phone with very many mailboxes sends only its codes' ones.)
  const add = keep.length <= 400 ? keep : intros.map((i) => splitAddress(i.mailboxId).box);
  const reply = await t.sync(home, { keep, ack: pendingAcks, add });
  result.more = reply.more;
  const handled: string[] = [];
  const knownNonces = new Set([...conns.map((c) => c.theirNonce).filter(Boolean), ...((await store.declined?.()) ?? [])]);
  let waiting = conns.filter((c) => c.state === 'pending-received').length;

  for (const intro of intros) {
    for (const m of reply.messages[splitAddress(intro.mailboxId).box] ?? []) {
      // Over this sync's share: leave it on the relay for the next sync (it isn't lost).
      if (result.newRequests.length >= MAX_NEW_REQUESTS_PER_SYNC) continue;
      // Too many waiting already: turned away quietly (cleared), so a flood can't pile up on this phone.
      const full = waiting >= MAX_PENDING_REQUESTS;
      try {
        const sentAt = clampSentAt(m.created, now);
        let usedSid: string | null = null;
        const pending = full ? null : m.ct.startsWith(CODE_HELLO) ? await openCodeHello(intro, m.ct, now, sentAt, (sid) => (usedSid = sid)) : await openHello(intro, m.ct, now, sentAt);
        if (usedSid && store.usedCodeShare) await store.usedCodeShare(intro.nonce, usedSid);
        if (pending && !knownNonces.has(pending.theirNonce)) {
          knownNonces.add(pending.theirNonce);
          await store.put(pending);
          result.newRequests.push(pending);
          waiting += 1;
        }
      } catch {
        continue; // storage trouble: leave it on the relay and try again next sync
      }
      handled.push(m.id); // handled, repeated, junk, or over the limit: clear it either way
    }
  }

  for (const c of owned) {
    for (const m of reply.messages[splitAddress(c.myMailboxId!).box] ?? []) {
      const sentAt = clampSentAt(m.created, now);
      const opened = await openPair(c, m.ct);
      if (opened === null) {
        // Doesn't open with our key: junk, or meant for someone else. Clear it, or it would come back on every
        // sync until it expires (mailbox addresses are in codes, so anyone can post to one).
        handled.push(m.id);
        continue;
      }
      const msg = parsePairMessage(opened);
      try {
        if (msg?.t === 'accept') {
          if (c.state === 'pending-sent') {
            // By six-digit code, their card only arrives now. A request that should have had one and didn't stays put.
            const card = c.awaitingCard ? msg.card : undefined;
            if (c.awaitingCard && !card) {
              handled.push(m.id);
              continue;
            }
            const change: Partial<Connection> = { state: 'connected', connectedAt: now, mailboxId: msg.mailbox, ...(card ? { profile: card, awaitingCard: false } : {}) };
            const done: Connection = { ...c, ...change };
            if (store.patch) await store.patch(c.id, change);
            else await store.put(done);
            result.accepted.push(done);
          }
          handled.push(m.id);
        } else if (msg && c.state === 'connected' && store.onPairMessage) {
          await store.onPairMessage(c, msg, sentAt);
          result.messages += 1;
          handled.push(m.id);
        }
      } catch {
        // One message failing (storage trouble) must not stop the others being handled and cleared.
      }
      // Anything else that opened is left alone: it may be a newer message type, and it expires on its own.
    }
  }

  await store.setAcks(handled);
  return result;
}

// Six-digit codes (F02)

const CODE_AAD = 'drawbridge-code';
/**
 * A hello sent with a six-digit code starts with this, then the sender's CPace value, then the sealed hello. It has
 * to be a base64url character (the relay accepts nothing else), and a normal hello never starts with it: those
 * start with a P-256 key, which is always "B".
 */
const CODE_HELLO = '_';
const CODE_HELLO_VERSION = 3;
/** The code works for 2 minutes; allow a little for clocks and a slow send. */
export const CODE_GRACE_MS = 5 * 60 * 1000;

function randomSixDigits(): string {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < 4_294_000_000) return String(buf[0]! % 1_000_000).padStart(6, '0');
  }
}

/** What CPace is bound to: the intro's nonce, key and mailbox. A relay that swaps any of them breaks the key. */
/** Loaded on first use, so the curve library stays out of the first download. */
const cpaceMaths = () => import('./cpace');
const cpaceContext = (i: { nonce: string; publicKey: string; mailboxId: string }) => `drawbridge-code-v1|${i.nonce}|${i.publicKey}|${i.mailboxId}`;

/** What B learns from a six-digit code: where to send a request, and A's half of CPace. No card. */
export interface CodeSlot {
  code: string;
  sid: string;
  Y: string;
  nonce: string;
  publicKey: string;
  mailboxId: string;
  expiresAt: number;
}

/**
 * A: put a fresh six-digit code in front of this intro. Returns the code and the CPace share to keep on the intro
 * (the caller saves it), so a request sent with the code can be opened later.
 */
export async function createSixDigitCode(
  t: Transport,
  intro: Intro,
): Promise<{ code: string; expiresAt: number; share: { sid: string; y: string; Y: string; expiresAt: number } }> {
  if (!hasKeys(intro)) throw new Error('intro-without-key');
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomSixDigits();
    const sid = newSid();
    const mine = (await cpaceMaths()).cpaceStart(code, sid, cpaceContext({ nonce: intro.nonce, publicKey: intro.publicKey, mailboxId: intro.mailboxId }));
    const slot = { t: 'code', v: 2, sid, Y: mine.Y, n: intro.nonce, k: intro.publicKey, b: intro.mailboxId, x: intro.expiresAt };
    // Sealed with a key from the code only to keep it from casual view; nothing in it is personal or secret.
    const ct = await seal(await codeKey(code), slot, CODE_AAD);
    try {
      const made = await t.createCode(code, ct);
      return { code, ...made, share: { sid, y: mine.y, Y: mine.Y, expiresAt: made.expiresAt } };
    } catch (e) {
      if (!(e instanceof RelayError && e.problem === 'taken')) throw e;
    }
  }
  throw new Error('busy');
}

/** B: swap a six-digit code for where to send the request. Null if wrong, used or expired. */
export async function redeemSixDigitCode(t: Transport, code: string, now = Date.now()): Promise<CodeSlot | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const ct = await t.redeemCode(code);
  if (!ct) return null;
  const m = (await open(await codeKey(code), ct, CODE_AAD)) as Record<string, unknown> | null;
  if (!m || m.t !== 'code' || m.v !== 2) return null;
  if (typeof m.sid !== 'string' || !RANDOM_ID.test(m.sid) || !isElementText(m.Y)) return null;
  if (typeof m.n !== 'string' || !ID.test(m.n) || !isPublicKeyText(m.k) || typeof m.b !== 'string' || !ADDRESS.test(m.b)) return null;
  if (typeof m.x !== 'number' || !Number.isFinite(m.x) || m.x < now) return null;
  return { code, sid: m.sid, Y: m.Y, nonce: m.n, publicKey: m.k, mailboxId: m.b, expiresAt: m.x };
}

/**
 * B: send a request to whoever made the code. Our card goes inside the hello, sealed with the CPace key. We don't
 * have their card yet: it arrives with their yes, so the connection shows the code until then.
 */
export async function sendCodeRequest(t: Transport, home: Home, slot: CodeSlot, me: SharedProfile, now = Date.now()): Promise<Connection> {
  const { cpaceStart, cpaceFinish } = await cpaceMaths();
  const mineCpace = cpaceStart(slot.code, slot.sid, cpaceContext(slot));
  const isk = cpaceFinish(mineCpace, slot.Y, slot.sid, slot.Y, mineCpace.Y);
  const nonce = randomId();
  const key = await newPairKey();
  const box = newBox(home);
  await t.register(home, [splitAddress(box).box]);
  const mine = { mode: 'r' as const, nonce, publicKey: key.publicKey, mailboxId: box, expiresAt: now + INTRO_TTL_MS, profile: me };
  const sealed = await seal(await mailboxKey(isk, 'hello', slot.mailboxId), { t: 'hello', v: CODE_HELLO_VERSION, code: await encodeCode(mine) }, slot.mailboxId);
  await t.send(slot.mailboxId, CODE_HELLO + mineCpace.Y + sealed, MESSAGE_TTL_S);
  return pendingConnection({
    profile: { displayName: `Code ${slot.code.slice(0, 3)} ${slot.code.slice(3)}` },
    awaitingCard: true,
    state: 'pending-sent',
    requestedAt: now,
    myMailboxId: box,
    theirNonce: slot.nonce,
    sharedSecret: await pairSecret(key.privateKey, mine, { nonce: slot.nonce, publicKey: slot.publicKey }),
  });
}

/** A: open a hello sent with one of this intro's six-digit codes. Null if it isn't one, or doesn't open. */
export async function openCodeHello(intro: Intro, ct: string, now = Date.now(), sentAt = now, used?: (sid: string) => void): Promise<Connection | null> {
  if (!hasKeys(intro) || !ct.startsWith(CODE_HELLO) || !intro.codeShares?.length) return null;
  const theirY = ct.slice(1, 1 + ELEMENT_CHARS);
  if (!isElementText(theirY)) return null;
  const body = ct.slice(1 + ELEMENT_CHARS);
  const { cpaceFinish } = await cpaceMaths();
  for (const share of intro.codeShares) {
    if (sentAt > share.expiresAt + CODE_GRACE_MS) continue;
    let isk: string;
    try {
      isk = cpaceFinish(share, theirY, share.sid, share.Y, theirY);
    } catch {
      return null; // not a valid element: junk
    }
    const msg = (await open(await mailboxKey(isk, 'hello', intro.mailboxId), body, intro.mailboxId)) as { t?: unknown; v?: unknown; code?: unknown } | null;
    if (!msg || msg.t !== 'hello' || msg.v !== CODE_HELLO_VERSION || typeof msg.code !== 'string') continue;
    let theirs: ConnectPayload;
    try {
      theirs = await decodeCode(msg.code, Math.min(sentAt, now));
    } catch {
      return null;
    }
    if (theirs.mode !== 'r' || !theirs.mailboxId || theirs.nonce === intro.nonce || theirs.mailboxId === intro.mailboxId) return null;
    used?.(share.sid);
    return pendingConnection({
      profile: theirs.profile,
      state: 'pending-received',
      requestedAt: now,
      mailboxId: theirs.mailboxId,
      theirNonce: theirs.nonce,
      sharedSecret: await pairSecret(intro.privateKey, intro, theirs),
      sendCard: true,
    });
  }
  return null;
}
