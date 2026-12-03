// On-device storage (IndexedDB via idb). Nothing in here is sent anywhere.
import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { importPrivateJwk } from '../connect/pairing';
import { newHome, type Home } from '../relay/address';
import { ALL_STORES, changed } from './changes';
// Bundled, not loaded on demand: a separately loaded file can go missing right after an update.
import { DEMO_CONNECTIONS, DEMO_NOTES } from '../data/demo';
import type { CatchUpItem, Connection, FollowUp, Intro, Invite, Note, Profile, ScheduleItem } from '../model/types';

/** Typed key/value settings. Add new keys here. */
export interface Settings {
  /** Energy picked per day, by day key (YYYY-MM-DD). */
  energyDays: import('../schedule/energy').EnergyDays;
  persistRequested: boolean;
  demoSeeded: boolean;
  demoScheduleSeeded: boolean;
  /** This device's home on the relay (its secret token stays here). */
  relayHome: Home;
  /** Relay message IDs handled last sync, acked on the next one. */
  relayAcks: string[];
  /** One-way connect codes we've shown recently. */
  intros: Intro[];
  /** Requests turned down (or people removed) recently, by their code's nonce, so a resent copy stays gone. */
  declinedRequests: { nonce: string; until: number }[];
  /** Day 1 of the sample program (local midnight), fixed the first time the app is opened. */
  sampleAnchor: number;
  /** Auto-break suggestions the person skipped (keys from planDay). */
  skippedBreaks: string[];
  /** The last program downloaded from the feed, in the app's small shape. */
  programFeed: import('../program/transform').FeedProgram;
  /** When the feed was last asked about (so reloads don't poll faster than once a minute). */
  feedCheckedAt: number;
  /** A revision that was downloaded but couldn't be used (not downloaded again). */
  feedUnusable: { edition: string; revision: number };
  /** F18: no nudges or suggestions at all. */
  quietMode: boolean;
  /** F18: nudges snoozed until this time. */
  snoozeUntil: number;
  /** Small flags by key, kept short: dismissed cards (wildcard:<day>, talk:<session>, nudge:<session>, clash:<ids>),
   * hidden hold-up prompts (shapeprompt:<invite>) and nudges already shown (seen:<key>, for the daily cap). */
  dismissed: string[];
  /** Doodle prompts this person has drawn, oldest first, so new invites prefer ones they haven't. */
  usedPrompts: string[];
  /** The first-run lunch invite from a demo person has been sent (once per phone). */
  welcomeInviteSent: boolean;
  /** The energy choices have been explained once; after that they show as a word and an icon. */
  energyExplained: boolean;
  /** The first-run intro slides have been seen (or skipped). */
  introSeen: boolean;
  /** The one-time tip about swiping day cards has been shown. */
  swipeHintSeen: boolean;
}

interface DrawbridgeSchema extends DBSchema {
  profile: { key: 'me'; value: Profile };
  settings: { key: string; value: unknown };
  connections: { key: string; value: Connection; indexes: { byState: string } };
  notes: { key: string; value: Note; indexes: { byConnection: string } };
  followUps: { key: string; value: FollowUp; indexes: { byConnection: string } };
  schedule: { key: string; value: ScheduleItem; indexes: { byStart: number } };
  invites: { key: string; value: Invite };
  catchUp: { key: string; value: CatchUpItem };
}

/** 1: first release. 2: US spellings in stored data (see upgradeToUsSpelling). */
const VERSION = 2;
let dbName = 'drawbridge';
let dbPromise: Promise<IDBPDatabase<DrawbridgeSchema>> | null = null;

/** Set while everything is being deleted: nothing may open the database again until the page reloads. */
let wiping = false;

function db(): Promise<IDBPDatabase<DrawbridgeSchema>> {
  if (wiping) return Promise.reject(new Error('wiping'));
  if (dbPromise) return dbPromise;
  const opening: Promise<IDBPDatabase<DrawbridgeSchema>> = openDB<DrawbridgeSchema>(dbName, VERSION, {
    // Step through versions, so a later VERSION bump adds to an existing database instead of failing.
    upgrade(d, oldVersion, _newVersion, tx) {
      // A failure here mustn't leave the app unable to open its storage: log it and carry on with what moved.
      if (oldVersion === 1) return void upgradeToUsSpelling(d, tx).catch((e) => console.warn('Storage upgrade incomplete', e));
      if (oldVersion >= 1) return;
      d.createObjectStore('profile');
      d.createObjectStore('settings');
      d.createObjectStore('connections', { keyPath: 'id' }).createIndex('byState', 'state');
      d.createObjectStore('notes', { keyPath: 'id' }).createIndex('byConnection', 'connectionId');
      d.createObjectStore('followUps', { keyPath: 'id' }).createIndex('byConnection', 'connectionId');
      d.createObjectStore('schedule', { keyPath: 'id' }).createIndex('byStart', 'start');
      d.createObjectStore('invites', { keyPath: 'id' });
      d.createObjectStore('catchUp', { keyPath: 'programSessionId' });
    },
    // Another tab (or a wipe) needs the database: close THIS connection, and open afresh on next use.
    blocking() {
      void opening.then((d) => d.close());
      if (dbPromise === opening) dbPromise = null;
    },
    // The browser closed this connection (it can, under storage pressure): open again on next use.
    terminated() {
      if (dbPromise === opening) dbPromise = null;
    },
  });
  dbPromise = opening;
  // A failed open isn't cached: the next call tries again.
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  return opening;
}

type AnyRecord = Record<string, unknown>;

/** Version 1 stored a few British spellings; move them to the US ones in place. */
function usRecord<T>(value: T): T {
  const o = value as AnyRecord | null;
  if (!o || typeof o !== 'object') return value;
  if ('programmeSessionId' in o) {
    o.programSessionId = o.programmeSessionId;
    delete o.programmeSessionId;
  }
  if (o.status === 'cancelled') o.status = 'canceled';
  const spot = o.meetingSpot as AnyRecord | undefined;
  if (spot?.side === 'centre') spot.side = 'center';
  return value;
}
const usTags = (tags: unknown) =>
  Array.isArray(tags) ? tags.map((t: AnyRecord) => (t && t.key === 'ageing' ? { ...t, key: 'aging', label: 'Aging' } : t)) : tags;

/**
 * Version 1 to 2, run once inside the upgrade transaction: rename stored fields and values to US spelling, move
 * the Catch up later list to its new key, and move the cached program to its new settings key. Nothing is lost.
 */
async function upgradeToUsSpelling(
  d: IDBPDatabase<DrawbridgeSchema>,
  tx: IDBPTransaction<DrawbridgeSchema, StoreNames<DrawbridgeSchema>[], 'versionchange'>,
): Promise<void> {
  // Catch up later is keyed by the renamed field: read it, make the store again with the new key, put it back.
  const catchUp = (await tx.objectStore('catchUp').getAll()).map(usRecord);
  d.deleteObjectStore('catchUp');
  const fresh = d.createObjectStore('catchUp', { keyPath: 'programSessionId' });
  for (const item of catchUp) await fresh.put(item);

  for (const name of ['schedule', 'invites'] as const) {
    let cursor = await tx.objectStore(name).openCursor();
    while (cursor) {
      await cursor.update(usRecord(cursor.value));
      cursor = await cursor.continue();
    }
  }
  let conn = await tx.objectStore('connections').openCursor();
  while (conn) {
    const c = conn.value;
    await conn.update({ ...c, profile: { ...c.profile, tags: usTags(c.profile.tags) as typeof c.profile.tags } });
    conn = await conn.continue();
  }
  const profile = tx.objectStore('profile');
  const me = await profile.get('me');
  if (me) await profile.put({ ...me, tags: usTags(me.tags) as typeof me.tags }, 'me');

  const settings = tx.objectStore('settings');
  const feed = await settings.get('programmeFeed');
  if (feed !== undefined) {
    await settings.put(feed, 'programFeed');
    await settings.delete('programmeFeed');
  }
}

/** Tests only: switch to a fresh database name. */
export async function resetDatabaseForTests(name: string): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
  keyStorage = null;
  wiping = false;
  dbName = name;
  await deleteDB(name);
}

// Profile
export async function getProfile(): Promise<Profile | null> {
  return (await (await db()).get('profile', 'me')) ?? null;
}
export async function saveProfile(p: Profile): Promise<void> {
  await (await db()).put('profile', p, 'me');
  changed('profile');
}

// Settings
export async function getSetting<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined> {
  return (await (await db()).get('settings', key)) as Settings[K] | undefined;
}
export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  await (await db()).put('settings', value, key);
  changed('settings');
}
/** For bookkeeping no screen shows (when the feed was last checked): written without making open screens reload. */
export async function setSettingQuietly<K extends 'feedCheckedAt'>(key: K, value: Settings[K]): Promise<void> {
  await (await db()).put('settings', value, key);
}

// Connections
export async function listConnections(): Promise<Connection[]> {
  return (await db()).getAll('connections');
}
export async function getConnection(id: string): Promise<Connection | null> {
  return (await (await db()).get('connections', id)) ?? null;
}
export async function putConnection(c: Connection): Promise<void> {
  await (await db()).put('connections', c);
  changed('connections');
}
/**
 * Change some fields of a connection, reading the current record inside the same transaction. Use this rather
 * than putConnection({ ...copy }): a copy held by a screen can be stale and would write over newer fields.
 */
export async function updateConnection(id: string, patch: Partial<Connection> | ((c: Connection) => Partial<Connection>)): Promise<Connection | null> {
  const tx = (await db()).transaction('connections', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) {
    await tx.done;
    return null;
  }
  const next = { ...current, ...(typeof patch === 'function' ? patch(current) : patch), id };
  await tx.store.put(next);
  await tx.done;
  changed('connections');
  return next;
}

/**
 * Remove a connection and everything kept about them on this device: notes, follow-ups, invites from them (and
 * the meetups in your day that came from those), and their place in invites you sent.
 */
export async function removeConnection(id: string): Promise<void> {
  const tx = (await db()).transaction(['connections', 'notes', 'followUps', 'invites', 'schedule'], 'readwrite');
  await tx.objectStore('connections').delete(id);
  for (const store of ['notes', 'followUps'] as const) {
    const s = tx.objectStore(store);
    for (const key of await s.index('byConnection').getAllKeys(id)) await s.delete(key);
  }
  const invites = tx.objectStore('invites');
  const schedule = tx.objectStore('schedule');
  for (const inv of await invites.getAll()) {
    const fromThem = !inv.outgoing && inv.fromConnectionId === id;
    const toThem = inv.outgoing && inv.recipientIds.includes(id);
    if (!fromThem && !toThem) continue;
    const recipientIds = inv.recipientIds.filter((r) => r !== id);
    if (fromThem || recipientIds.length === 0) {
      await invites.delete(inv.id);
      await schedule.delete(`inv-${inv.id}`);
    } else {
      await invites.put({ ...inv, recipientIds, acceptedIds: inv.acceptedIds.filter((r) => r !== id) });
    }
  }
  await tx.done;
  changed('connections', 'notes', 'followUps', 'invites', 'schedule');
}

// Notes
export async function listNotes(connectionId: string): Promise<Note[]> {
  return (await db()).getAllFromIndex('notes', 'byConnection', connectionId);
}
export async function putNote(n: Note): Promise<void> {
  await (await db()).put('notes', n);
  changed('notes');
}

export async function listAllNotes(): Promise<Note[]> {
  return (await db()).getAll('notes');
}
export async function deleteNote(id: string): Promise<void> {
  await (await db()).delete('notes', id);
  changed('notes');
}

// Follow-ups (F09)
export async function listFollowUps(connectionId?: string): Promise<FollowUp[]> {
  const d = await db();
  const all = connectionId ? await d.getAllFromIndex('followUps', 'byConnection', connectionId) : await d.getAll('followUps');
  return all.sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? Infinity) - (b.due ?? Infinity));
}
export async function putFollowUp(f: FollowUp): Promise<void> {
  await (await db()).put('followUps', f);
  changed('followUps');
}
export async function deleteFollowUp(id: string): Promise<void> {
  await (await db()).delete('followUps', id);
  changed('followUps');
}

// Schedule
export async function listSchedule(from: number, to: number): Promise<ScheduleItem[]> {
  return (await db()).getAllFromIndex('schedule', 'byStart', IDBKeyRange.bound(from, to, false, true));
}
export async function putScheduleItem(item: ScheduleItem): Promise<void> {
  await (await db()).put('schedule', item);
  changed('schedule');
}
export async function deleteScheduleItem(id: string): Promise<void> {
  await (await db()).delete('schedule', id);
  changed('schedule');
}

// The device's relay home
/** This device's home on the relay, made the first time it's needed. */
export async function getHome(): Promise<Home> {
  const held = await getSetting('relayHome');
  if (held) return held;
  const home = await newHome();
  await updateSetting('relayHome', (current) => current ?? home); // two tabs at once: the first one wins
  return (await getSetting('relayHome'))!;
}

// One-way codes we've shown

let keyStorage: Promise<boolean> | null = null;

/**
 * Whether this browser can keep a CryptoKey in IndexedDB (expected in current browsers; verify per device).
 * Checked once by storing and reading back a throwaway key. If not, intro keys are saved as JWK instead.
 */
export function canStoreCryptoKeys(): Promise<boolean> {
  keyStorage ??= (async () => {
    try {
      const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const d = await db();
      await d.put('settings', kp.privateKey, 'keyProbe');
      const back = (await d.get('settings', 'keyProbe')) as CryptoKey | undefined;
      await d.delete('settings', 'keyProbe');
      return !!back && typeof back === 'object' && 'algorithm' in back && back.type === 'private';
    } catch {
      return false;
    }
  })();
  return keyStorage;
}

export async function getIntros(): Promise<Intro[]> {
  const saved = (await getSetting('intros')) ?? [];
  const out: Intro[] = [];
  for (const i of saved) {
    if (i.privateKey || !i.privateJwk) {
      out.push(i);
      continue;
    }
    try {
      out.push({ ...i, privateKey: await importPrivateJwk(i.privateJwk) });
    } catch {
      // A damaged key can't open requests: leave this intro out.
    }
  }
  return out;
}

/**
 * Drop intros whose time is up (their private keys go with them). Judged on the stored record, where a key may
 * be held as a CryptoKey or, on browsers that can't store one, as JWK. One transaction, so a code being made at
 * the same moment can't be lost.
 */
export async function pruneIntros(keepUntil: (i: Intro) => number, now = Date.now(), shareUntil?: (expiresAt: number) => number): Promise<void> {
  await updateSetting('intros', (saved = []) => {
    let changedAny = false;
    const kept = saved
      .filter((i) => !!i.publicKey && (!!i.privateKey || !!i.privateJwk) && keepUntil(i) > now)
      .map((i) => {
        // A six-digit code's secret goes once no late request with that code can arrive.
        const shares = shareUntil && i.codeShares?.filter((sh) => shareUntil(sh.expiresAt) > now);
        if (!shares || shares.length === i.codeShares!.length) return i;
        changedAny = true;
        return { ...i, codeShares: shares.length ? shares : undefined };
      });
    return kept.length === saved.length && !changedAny ? saved : kept; // nothing expired: no write
  });
}

/** Drop one six-digit code's secret once a request made with it has arrived: it's single use. */
export async function dropCodeShare(nonce: string, sid: string): Promise<void> {
  await updateSetting('intros', (saved = []) =>
    saved.map((i) => (i.nonce === nonce && i.codeShares?.some((sh) => sh.sid === sid) ? { ...i, codeShares: i.codeShares.filter((sh) => sh.sid !== sid) } : i)),
  );
}

/** How long a turned-down request is remembered: longer than any code it came from can still deliver. */
const DECLINED_KEEP_MS = 4 * 24 * 60 * 60 * 1000;

/** Remember a request that was turned down (or a person removed), so a resent copy of it doesn't come back. */
export async function rememberDeclined(nonce: string, now = Date.now()): Promise<void> {
  await updateSetting('declinedRequests', (saved = []) => [...saved.filter((d) => d.until > now && d.nonce !== nonce), { nonce, until: now + DECLINED_KEEP_MS }].slice(-200));
}

export async function declinedNonces(now = Date.now()): Promise<string[]> {
  return ((await getSetting('declinedRequests')) ?? []).filter((d) => d.until > now).map((d) => d.nonce);
}

export async function saveIntros(intros: Intro[]): Promise<void> {
  // An intro with a JWK copy is stored without its CryptoKey, so saving works where keys can't be stored.
  await setSetting(
    'intros',
    intros.map((i) => (i.privateJwk ? { ...i, privateKey: undefined } : i)),
  );
}

/** Put the ready-made demo schedule in place, once ever. Removing any of it sticks. */
export async function seedDemoScheduleOnce(items: ScheduleItem[]): Promise<boolean> {
  if (!items.length) return false;
  const tx = (await db()).transaction(['settings', 'schedule'], 'readwrite');
  if (await tx.objectStore('settings').get('demoScheduleSeeded')) {
    await tx.done;
    return false;
  }
  for (const item of items) await tx.objectStore('schedule').put(item);
  await tx.objectStore('settings').put(true, 'demoScheduleSeeded');
  await tx.done;
  changed('schedule', 'settings');
  return true;
}

/** Demo people are named "… (demo)". Phones seeded before that get the new names once, invites included. */
async function labelDemoPeople(): Promise<void> {
  const names = new Map(DEMO_CONNECTIONS.map((c) => [c.id, c.profile.displayName]));
  const tx = (await db()).transaction(['connections', 'invites'], 'readwrite');
  let touched = false;
  const renamed = new Map<string, string>();
  for (const c of await tx.objectStore('connections').getAll()) {
    const name = c.demo ? names.get(c.id) : undefined;
    if (name && c.profile.displayName !== name) {
      renamed.set(c.profile.displayName, name);
      await tx.objectStore('connections').put({ ...c, profile: { ...c.profile, displayName: name } });
      touched = true;
    }
  }
  if (renamed.size) {
    for (const i of await tx.objectStore('invites').getAll()) {
      const name = renamed.get(i.senderName);
      if (name && !i.outgoing) await tx.objectStore('invites').put({ ...i, senderName: name });
    }
  }
  await tx.done;
  if (touched) changed('connections', 'invites');
}

/** Add the demo connections once. Removing them later is respected: they are not re-added. */
export async function seedDemoOnce(now = Date.now()): Promise<void> {
  if (await getSetting('demoSeeded')) return labelDemoPeople();
  const tx = (await db()).transaction(['connections', 'notes', 'settings'], 'readwrite');
  for (const c of DEMO_CONNECTIONS) await tx.objectStore('connections').put({ ...c, connectedAt: now });
  for (const n of DEMO_NOTES) await tx.objectStore('notes').put({ ...n, createdAt: now });
  await tx.objectStore('settings').put(true, 'demoSeeded');
  await tx.done;
  changed('connections', 'notes', 'settings');
}

// Catch up later (F23)
export async function listCatchUp(): Promise<CatchUpItem[]> {
  return (await (await db()).getAll('catchUp')).sort((a, b) => a.start - b.start);
}
export async function putCatchUp(c: CatchUpItem): Promise<void> {
  await (await db()).put('catchUp', c);
  changed('catchUp');
}
export async function deleteCatchUp(programSessionId: string): Promise<void> {
  await (await db()).delete('catchUp', programSessionId);
  changed('catchUp');
}

/** Read and change one setting inside a single transaction, so two quick changes can't lose one of them. */
async function updateSetting<K extends keyof Settings>(key: K, fn: (current: Settings[K] | undefined) => Settings[K]): Promise<void> {
  const tx = (await db()).transaction('settings', 'readwrite');
  const current = (await tx.store.get(key)) as Settings[K] | undefined;
  const next = fn(current);
  if (next !== current) await tx.store.put(next, key); // returning the same value means "no change": no write
  await tx.done;
  if (next !== current) changed('settings');
}

/** Remember a dismissed suggestion. */
export async function dismiss(key: string): Promise<void> {
  await updateSetting('dismissed', (list) => (list?.includes(key) ? list : [...(list ?? []), key].slice(-300)));
}

// Invites
export async function listInvites(): Promise<Invite[]> {
  return (await db()).getAll('invites');
}
export async function getInvite(id: string): Promise<Invite | null> {
  return (await (await db()).get('invites', id)) ?? null;
}
export async function putInvite(i: Invite): Promise<void> {
  await (await db()).put('invites', i);
  changed('invites');
}
export async function deleteInvite(id: string): Promise<void> {
  await (await db()).delete('invites', id);
  changed('invites');
}
/** The schedule entry for an invite we sent or accepted, if any. */
/** The day a preview program starts on (its first day is moved here). */
export async function getPreviewAnchor(now = Date.now()): Promise<number> {
  const saved = await getSetting('sampleAnchor');
  if (saved) return saved;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  await setSetting('sampleAnchor', d.getTime());
  return d.getTime();
}

export async function listAllSchedule(): Promise<ScheduleItem[]> {
  return (await db()).getAllFromIndex('schedule', 'byStart');
}

/** Drop saved sessions from the sample program once a real program is in use. */
/**
 * Keep saved sessions in step with the program: a session that moved, changed room or was renamed is updated
 * in your day. Returns how many changed.
 */
export async function syncSavedSessions(sessions: { id: string; start: number; end: number; title: string; room?: string }[]): Promise<number> {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const tx = (await db()).transaction('schedule', 'readwrite');
  let n = 0;
  for (const item of await tx.store.getAll()) {
    if (item.type !== 'session' || !item.programSessionId) continue;
    const s = byId.get(item.programSessionId);
    if (!s) continue;
    if (s.start !== item.start || s.end !== item.end || s.title !== item.title || s.room !== item.place) {
      await tx.store.put({ ...item, start: s.start, end: s.end, title: s.title, place: s.room });
      n++;
    }
  }
  await tx.done;
  if (n) changed('schedule');
  return n;
}

/** Remove sessions saved from a program that has been replaced by another edition (their IDs mean nothing now). */
export async function removeProgramSessions(): Promise<number> {
  const tx = (await db()).transaction('schedule', 'readwrite');
  let n = 0;
  for (const item of await tx.store.getAll()) {
    if (item.type === 'session' && item.programSessionId) {
      await tx.store.delete(item.id);
      n++;
    }
  }
  await tx.done;
  if (n) changed('schedule');
  return n;
}

export async function skipBreak(key: string): Promise<void> {
  await updateSetting('skippedBreaks', (list) => (list?.includes(key) ? list : [...(list ?? []), key].slice(-500)));
}

/**
 * Delete everything this app keeps on this device. Other open tabs are asked to let go first (see `blocking`);
 * if one still holds on, this gives up after a few seconds rather than waiting forever.
 */
export async function wipeEverything(): Promise<void> {
  if (dbPromise) {
    try {
      (await dbPromise).close();
    } catch {
      // never opened: nothing to close
    }
  }
  dbPromise = null;
  keyStorage = null;
  wiping = true; // syncs or refreshes still running can't reopen it and write data back
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('blocked')), 5000);
    deleteDB(dbName, { blocked: () => {} }).then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  }).catch((e) => {
    wiping = false; // didn't work: let the app carry on
    throw e;
  });
  changed(...ALL_STORES);
  try {
    sessionStorage.clear();
  } catch {
    // storage blocked: nothing kept there anyway
  }
}

/**
 * Ask the browser to keep our data when storage runs low. Support and behavior differ by browser (verify);
 * the answer is not shown to anyone, and refusal is fine.
 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if ((await getSetting('persistRequested')) || !navigator.storage?.persist) return;
    await navigator.storage.persist();
    await setSetting('persistRequested', true);
  } catch {
    // Not available here. Data still saves, it just may be cleared under storage pressure.
  }
}
