// Demo connections so someone trying the app alone can see everything. Fictional people.
// Always shown with a "Demo" label. Topics overlap with common picks so shared-topic highlights appear.
// Their saved sessions are fixed and overlap the demo schedule (src/data/demoSchedule.ts), so "also going" and
// talk-about-the-talk show up.
import { resolveTag } from '../model/tags';
import type { Connection, Note, Tag } from '../model/types';

const tags = (...names: string[]): Tag[] => names.map((n) => resolveTag(n)!).filter(Boolean);

export const DEMO_CONNECTIONS: Connection[] = [
  {
    id: 'demo-mina',
    profile: {
      displayName: 'Mina Okafor (demo)',
      role: 'PhD student',
      company: 'Lagos Design Lab',
      city: 'Lagos',
      tags: tags('Student', 'First time here', 'Accessibility', 'Haptics', 'VR', 'Design methods'),
    },
    state: 'connected',
    via: 'demo',
    scheduleSharing: false,
    sharedSessionIds: ['s224941', 's224926', 's225154'], // Tue, Thu, Fri sessions in the demo schedule
    demo: true,
  },
  {
    id: 'demo-tomas',
    profile: {
      displayName: 'Tomás Reyes (demo)',
      role: 'Interaction designer',
      company: 'Studio Marea',
      city: 'Valparaíso',
      tags: tags('Industry', 'Here solo', 'Tangible interfaces', 'Fabrication', 'Creativity', 'Sustainability'),
    },
    state: 'connected',
    via: 'demo',
    scheduleSharing: false,
    sharedSessionIds: ['s214933', 's225156', 's215056'], // the keynotes and Wednesday's visualisation session
    demo: true,
  },
  {
    id: 'demo-yuki',
    profile: {
      displayName: 'Yuki Tanaka (田中 由紀) (demo)',
      role: 'UX researcher',
      company: 'Kansai Lab',
      city: 'Osaka',
      tags: tags('Industry', 'UX research', 'AI and interaction', 'Eye tracking', 'Visualization', 'Slow tech'),
    },
    state: 'connected',
    via: 'demo',
    scheduleSharing: false,
    sharedSessionIds: [], // Yuki doesn't share their sessions: shows what that looks like
    demo: true,
  },
];

/**
 * The demo person who never answers invites, so a tester sees what a "no" looks like from the sender's side:
 * nothing at all (declining tells no one). Labeled Simulated like every other demo reply.
 */
export const DEMO_NEVER_ANSWERS = 'demo-yuki';

export const DEMO_NOTES: Omit<Note, 'createdAt'>[] = [
  { id: 'demo-note-mina', connectionId: 'demo-mina', text: 'Building a haptic map for blind travelers. Wants feedback on the study design.', chips: ['Same topic'] },
  { id: 'demo-note-tomas', connectionId: 'demo-tomas', text: 'Makes furniture that doubles as an interface. Ask about the clay prototypes.', chips: [] },
];
