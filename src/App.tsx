import { lazy, Suspense } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConnectPayload } from './connect/payload';
import { relayFromEnv } from './relay/transport';
import { createProfile, draftFromProfile, emptyDraft, updateProfile, type ProfileDraft } from './model/profile';
import type { Profile } from './model/types';
import type { ConnectTab } from './screens/connect/ConnectHub';
import { RequestScreen } from './screens/RequestScreen';
import { MeScreen } from './screens/MeScreen';
import { Intro } from './screens/Intro';
import { PeopleScreen } from './screens/PeopleScreen';
import { ProfileEditor } from './screens/ProfileEditor';
import { TodayScreen } from './screens/TodayScreen';
import { AddSessionsScreen } from './screens/AddSessionsScreen';
import { InviteScreen, type InviteDraft } from './screens/InviteScreen';
import { CatchUpScreen } from './screens/CatchUpScreen';
import { RecapScreen } from './screens/RecapScreen';
import { getProfile, getSetting, listConnections, requestPersistentStorage, saveProfile, seedDemoOnce, seedDemoScheduleOnce, setSetting } from './storage/db';
import { useProgram } from './app/useProgram';
import { useRelaySync } from './app/useRelaySync';
import { PersonById } from './screens/PersonById';
import { useLive } from './ui/useLive';
import { demoScheduleItems } from './schedule/starter';
import { announce } from './ui/announce';
import { Announcer } from './ui/Announcer';
import { mayLeave, setLeaveGuard } from './ui/leaveGuard';

type Tab = 'today' | 'people' | 'me';
type Screen =
  | { kind: 'tabs' }
  /** Making your profile, opened when something needs it (connecting, inviting, saying yes). */
  | { kind: 'setup'; reason: string }
  | { kind: 'edit' }
  /** Connect: the one screen for QR codes, six-digit codes and links. `code` came in through a link. */
  | { kind: 'connect'; code?: string; from?: 'today'; tab?: ConnectTab }
  | { kind: 'sessions'; day: number }
  | { kind: 'invite'; draft: InviteDraft }
  | { kind: 'catchup' }
  | { kind: 'recap' }
  | { kind: 'request'; theirs: ConnectPayload }
  | { kind: 'person'; id: string; justConnected?: boolean };

// The two screens that draw and read QR codes load on demand: the QR libraries are about 40% of the app's
// JavaScript and most opens never need them. They're still precached, so they work offline.
const ConnectScreen = lazy(() => import('./screens/ConnectScreen').then((m) => ({ default: m.ConnectScreen })));
const ConnectHub = lazy(() => import('./screens/connect/ConnectHub').then((m) => ({ default: m.ConnectHub })));

/** Page titles per screen (WCAG 2.4.2), so tabs, history and screen readers say where you are. */
const SCREEN_TITLES: Record<Exclude<Screen['kind'], 'tabs'>, string> = {
  setup: 'Set up',
  edit: 'Edit profile',
  connect: 'Connect',
  sessions: 'Add sessions',
  invite: 'Invite someone',
  catchup: 'Catch up later',
  recap: 'Your week',
  request: 'Connect',
  person: 'Person',
};
const TAB_TITLES: Record<Tab, string> = { today: 'Today', people: 'People', me: 'You' };

/** The relay for this build, or null (then one-way connecting is hidden). */
const relay = relayFromEnv();

const TABS: { id: Tab; label: string; glyph: string }[] = [
  { id: 'today', label: 'Today', glyph: '◷' },
  { id: 'people', label: 'People', glyph: '◎' },
  { id: 'me', label: 'You', glyph: '◉' },
];

/** Read a connect code from the page link (#c=...) and remove it from the address bar. */
function takeCodeFromLink(): string | undefined {
  if (!location.hash.startsWith('#c=')) return undefined;
  const code = location.hash.slice(3);
  history.replaceState(null, '', location.pathname + location.search);
  return code || undefined;
}

export function App() {
  // undefined = still loading, null = first run
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('today');
  const [screen, setScreenState] = useState<Screen>({ kind: 'tabs' });
  // The day shown on Today, kept here so coming back from another screen (an invite, adding sessions) lands on it.
  const [todayDay, setTodayDay] = useState<number | null>(null);
  // Something just added (an invite you sent): Today points it out once.
  const [highlight, setHighlight] = useState<string | null>(null);
  /** The person page last opened from People, so closing it puts focus back on their row. */
  const [lastPerson, setLastPerson] = useState<string | null>(null);
  const [pendingCode, setPendingCode] = useState<string | undefined>(takeCodeFromLink);
  const [loadError, setLoadError] = useState(false);
  const { program, failed: programFailed } = useProgram();
  // Kept current by storage change notices: new connections, accepts and removals show up by themselves.
  const connections = useLive(listConnections, ['connections']) ?? [];
  useRelaySync(relay, !!profile);
  /** What to do once the profile exists, when setup was opened by something that needs it. */
  const afterSetup = useRef<(() => void) | null>(null);
  /** An invite someone was saying yes to when setup opened: Today reopens its drawing. */
  const [resumeYes, setResumeYes] = useState<string | null>(null);
  /** The intro slides: shown on a first open with no profile, and from the You tab. */
  const [intro, setIntro] = useState(false);
  /** Opened from You ("How Drawbridge works"): closing it goes back there, not to Today. */
  const introFromMe = useRef(false);
  /** From People's empty state: open Today's Open to meet for the session on now or next. */
  const [openToMeetNext, setOpenToMeetNext] = useState(false);
  function closeIntro() {
    setIntro(false);
    void setSetting('introSeen', true).catch(() => {});
    window.scrollTo(0, 0);
  }

  // Trying the app on the preview program: start with the ready-made demo schedule, once. No profile needed:
  // people can look around, plan a day and set their energy before they say who they are.
  useEffect(() => {
    if (profile === undefined || program?.shiftedFrom === undefined) return;
    void seedDemoScheduleOnce(demoScheduleItems(program)).catch(() => {});
  }, [program, profile === undefined]);

  useEffect(() => {
    getProfile()
      .then(async (p) => {
        await seedDemoOnce().catch(() => {});
        // First open: the intro, unless they came in through someone's code link (they're mid-connect).
        if (!p && !(await getSetting('introSeen').catch(() => true)) && !pendingCode) setIntro(true);
        setProfile(p);
      })
      .catch(() => setLoadError(true));
    const onHash = () => {
      const code = takeCodeFromLink();
      if (code) setPendingCode(code);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);


  // A code from a link opens the connect screen, after setup if there's no profile to connect with yet.
  useEffect(() => {
    if (profile === undefined || !pendingCode) return;
    const code = pendingCode;
    setPendingCode(undefined);
    withProfile('To connect, they need to know who you are.', () => setScreen({ kind: 'connect', code }));
  }, [profile, pendingCode]);

  // Browser and phone Back close the open screen instead of leaving the app. Each screen opened from the tabs adds
  // one history entry; moving from one screen to another replaces it, so Back always returns to the tabs. The
  // entry holds only a marker, never the screen's content (which can include other people's profiles and keys):
  // browsers may keep session history on disk to restore tabs (verify per browser). No URL changes, no routing.
  function setScreen(s: Screen) {
    const depth: number = history.state?.drawbridgeDepth ?? 0;
    if (s.kind === 'tabs') {
      setLeaveGuard(null); // closing on purpose (Save, Cancel, Close): don't ask about unsaved changes
      if (depth > 0) history.go(-depth); // the popstate that follows sets the tabs too
      setScreenState(s);
      return;
    }
    if (depth === 0) history.pushState({ drawbridgeDepth: 1 }, '');
    setScreenState(s);
    window.scrollTo(0, 0); // a new screen starts at its top, not wherever the last one was scrolled to
  }
  useEffect(() => {
    // Reloaded while a screen was open: that screen is gone, so drop its marker.
    if (history.state?.drawbridgeDepth) history.replaceState(null, '');
    const onPop = (e: PopStateEvent) => {
      // Back to the tabs entry: close the screen. Forward onto a screen's entry: its content isn't kept, so go
      // straight back to the tabs.
      if (e.state?.drawbridgeDepth) history.back();
      else if (!mayLeave()) history.pushState({ drawbridgeDepth: 1 }, ''); // unsaved changes, and they chose to stay
      else {
        setLeaveGuard(null);
        setScreenState({ kind: 'tabs' });
      }
    };
    window.addEventListener('popstate', onPop);
    // Escape closes an open screen too, the same way Back does. Something that handled it first (a full-screen
    // card, a field that clears) wins: it calls preventDefault, or the key lands in a field that has text.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !history.state?.drawbridgeDepth) return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t.value) return;
      history.back();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  async function handleCreate(d: ProfileDraft) {
    const p = createProfile(d);
    await saveProfile(p); // the only step that has to work
    void requestPersistentStorage();
    setProfile(p);
    announce(`You’re set up, ${p.displayName}.`);
    const then = afterSetup.current;
    afterSetup.current = null;
    if (then) then();
    else setScreen({ kind: 'tabs' });
  }

  /**
   * Run `then` now if there's a profile; otherwise open setup first (with a close button) and run it after.
   * Connecting, inviting and answering invites need it, since other people see your name.
   */
  function withProfile(reason: string, then: () => void) {
    if (profile) return then();
    afterSetup.current = then;
    setScreen({ kind: 'setup', reason });
  }

  async function handleUpdate(d: ProfileDraft) {
    if (!profile) return;
    const p = updateProfile(profile, d);
    await saveProfile(p);
    setProfile(p);
    setScreen({ kind: 'tabs' });
    announce('Profile saved.');
  }

  const goTab = (t: Tab) => {
    setTab(t);
    setScreen({ kind: 'tabs' });
    window.scrollTo(0, 0);
  };
  /** Where Today was scrolled when Connect was opened from it, so closing Connect puts you back there. */
  const todayScroll = useRef(0);
  const backFrom = (from: 'today' | undefined) => {
    if (from !== 'today') return goTab('people');
    goTab('today');
    const y = todayScroll.current;
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
  };

  let body;
  if (intro && !loadError) {
    body = (
      <Intro
        hasProfile={!!profile}
        onExplore={() => {
          closeIntro();
          goTab(introFromMe.current ? 'me' : 'today');
          introFromMe.current = false;
        }}
        onMakeProfile={() => {
          closeIntro();
          setScreen({ kind: 'setup', reason: '' });
        }}
      />
    );
  } else if (loadError) {
    body = (
      <div class="card stack" role="alert">
        <p class="lede">This browser won’t let Drawbridge store anything.</p>
        <p>Private browsing can block storage. Try a regular window.</p>
      </div>
    );
  } else if (profile === undefined) {
    body = <p class="muted" role="status">Loading…</p>;
  } else if (screen.kind === 'setup') {
    body = (
      <ProfileEditor
        mode="create"
        initial={emptyDraft()}
        reason={screen.reason}
        onSave={handleCreate}
        onCancel={() => {
          afterSetup.current = null;
          setScreen({ kind: 'tabs' });
        }}
      />
    );
  } else if (profile === null && screen.kind === 'tabs' && tab !== 'today') {
    body = (
      <div class="card stack">
        <h2>{tab === 'people' ? 'Your people' : 'You'}</h2>
        <p class="lede">{tab === 'people' ? 'Set up your profile to connect with people.' : 'Set up your profile when you’re ready.'}</p>
        <p>Only your name is required.</p>
        <div class="actions">
          <button type="button" class="button" onClick={() => withProfile('People see your name when you connect.', () => setScreen({ kind: 'tabs' }))}>
            Set up your profile
          </button>
        </div>
      </div>
    );
  } else if (profile === null && screen.kind !== 'tabs' && screen.kind !== 'sessions') {
    // Every other screen needs a profile; setup is the way in.
    body = <p class="muted" role="status">Loading…</p>;
  } else if (profile && screen.kind === 'edit') {
    body = (
      <ProfileEditor mode="edit" initial={draftFromProfile(profile)} onSave={handleUpdate} onCancel={() => setScreen({ kind: 'tabs' })} />
    );
  } else if (profile && screen.kind === 'connect' && relay && !screen.code) {
    body = (
      <ConnectHub
        profile={profile}
        relay={relay}
        initialTab={screen.tab}
        onFound={(theirs) => setScreen({ kind: 'request', theirs })}
        onSent={(id) => {
          setTab('people');
          setScreen({ kind: 'person', id });
        }}
        onClose={() => backFrom(screen.from)}
      />
    );
  } else if (profile && screen.kind === 'connect') {
    // A code that came in through a link, or a build with no relay: both phones scan each other.
    body = (
      <ConnectScreen
        profile={profile}
        relay={relay}
        initialCode={screen.code}
        onOneWayCode={relay ? (theirs) => setScreen({ kind: 'request', theirs }) : undefined}
        onCancel={() => backFrom(screen.from)}
        onConnected={(id) => {
          setTab('people');
          setScreen({ kind: 'person', id, justConnected: true });
        }}
      />
    );
  } else if (profile && screen.kind === 'request' && relay) {
    body = (
      <RequestScreen
        profile={profile}
        theirs={screen.theirs}
        relay={relay}
        onCancel={() => goTab('people')}
        onSent={(id) => {
          setTab('people');
          setScreen({ kind: 'person', id });
        }}
      />
    );
  } else if (profile && screen.kind === 'person') {
    body = (
      <PersonById
        id={screen.id}
        myTags={profile.tags}
        justConnected={screen.justConnected}
        relay={relay}
        program={program}
        onBack={() => goTab('people')}
        onRemoved={() => goTab('people')}
      />
    );
  } else if (profile && screen.kind === 'catchup') {
    body = <CatchUpScreen onBack={() => goTab('me')} />;
  } else if (profile && screen.kind === 'recap' && program) {
    body = <RecapScreen program={program} onBack={() => goTab('me')} />;
  } else if (profile && screen.kind === 'invite') {
    body = (
      <InviteScreen
        me={profile.displayName}
        draft={screen.draft}
        relay={relay}
        onSent={(id) => {
          setHighlight(id);
          goTab('today');
        }}
        onCancel={() => backFrom('today')}
      />
    );
  } else if (screen.kind === 'sessions' && program) {
    body = <AddSessionsScreen program={program} initialDay={screen.day} onDone={() => backFrom('today')} />;
  } else if (tab === 'today') {
    body = program ? (
      <TodayScreen
        openToMeetNext={openToMeetNext}
        onOpenToMeetShown={() => setOpenToMeetNext(false)}
        name={profile?.displayName ?? ''}
        program={program}
        relay={relay}
        myTopics={(profile?.tags ?? []).map((t) => t.key)}
        needsProfile={!profile}
        onYesNeedsProfile={(id) => withProfile('To say yes, they need to know who you are.', () => {
          setScreen({ kind: 'tabs' });
          setResumeYes(id);
        })}
        resumeYes={resumeYes}
        onResumed={() => setResumeYes(null)}
        onConnect={() => {
          todayScroll.current = window.scrollY;
          withProfile('To connect, they need to know who you are.', () => setScreen({ kind: 'connect', from: 'today' }));
        }}
        day={todayDay}
        onDayChange={setTodayDay}
        highlight={highlight}
        onHighlightShown={() => setHighlight(null)}
        onRecap={() => setScreen({ kind: 'recap' })}
        onAddSessions={(day) => {
          todayScroll.current = window.scrollY;
          setScreen({ kind: 'sessions', day });
        }}
        onInvite={(draft) => {
          todayScroll.current = window.scrollY;
          withProfile('People you invite see your name.', () => setScreen({ kind: 'invite', draft }));
        }}
      />
    ) : (
      programFailed ? (
        <div class="card stack" role="status">
          <p class="lede">The program hasn’t loaded yet.</p>
          <p>Drawbridge needs a connection the first time, to download it. It’ll try again when you come back to the app.</p>
        </div>
      ) : (
        <p class="muted">Loading the program…</p>
      )
    );
  } else if (profile && tab === 'people') {
    body = (
      <PeopleScreen
        connections={connections}
        myTags={profile.tags}
        onConnect={() => setScreen({ kind: 'connect' })}
        onOpen={(id) => {
          setLastPerson(id);
          setScreen({ kind: 'person', id });
        }}
        returnTo={lastPerson}
        onReturned={() => setLastPerson(null)}
        onOpenToMeet={() => {
          goTab('today');
          setOpenToMeetNext(true);
        }}
      />
    );
  } else if (profile) {
    body = (
      <MeScreen
        profile={profile}
        onIntro={() => {
          introFromMe.current = true;
          setIntro(true);
          window.scrollTo(0, 0);
        }}
        onEdit={() => setScreen({ kind: 'edit' })}
        onCatchUp={() => setScreen({ kind: 'catchup' })}
        onRecap={() => setScreen({ kind: 'recap' })}
        program={program}
      />
    );
  }

  const pageTitle = profile === undefined ? '' : intro ? 'Welcome' : screen.kind === 'tabs' ? TAB_TITLES[tab] : SCREEN_TITLES[screen.kind];
  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} · Drawbridge` : 'Drawbridge';
  }, [pageTitle]);

  const showTabs = profile !== undefined && !loadError && !intro && (screen.kind === 'tabs' || screen.kind === 'person' || screen.kind === 'catchup' || screen.kind === 'recap');
  const requestCount = connections.filter((c) => c.state === 'pending-received').length;

  return (
    <>
      <a class="skip-link" href="#main">
        Skip to content
      </a>
      <header class="app-header">
        <h1 class="app-name">Drawbridge</h1>
      </header>
      <main id="main" tabIndex={-1} class={showTabs ? undefined : 'no-tabs'}>
        <Suspense fallback={<p class="muted" role="status">Loading…</p>}>{body}</Suspense>
      </main>
      {showTabs && (
        <nav class="tabbar" aria-label="Main">
          <ul>
            {TABS.map((t) => (
              <li key={t.id}>
                <button type="button" aria-current={tab === t.id ? 'page' : undefined} onClick={() => goTab(t.id)}>
                  <span class="glyph" aria-hidden="true">
                    {t.glyph}
                  </span>
                  {t.label}
                  {t.id === 'people' && requestCount > 0 && (
                    <span class="tab-count">
                      {requestCount}
                      <span class="visually-hidden"> {requestCount === 1 ? 'request' : 'requests'}</span>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <Announcer />
    </>
  );
}
