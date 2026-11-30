// Connect: one screen for every way to connect. "Show mine" has your QR code and six-digit code; "Use theirs"
// scans their QR code, takes their six-digit code, or a link they sent. Either way one of you sends a request
// and the other says yes (nothing is shared before that).
import { useState } from 'preact/hooks';
import type { ConnectPayload } from '../../connect/payload';
import type { Profile } from '../../model/types';
import type { Transport } from '../../relay/transport';
import { CloseButton } from '../../ui/CloseButton';
import { useScreenHeading } from '../../ui/useScreenHeading';
import { ShowMine } from './ShowMine';
import { UseTheirs } from './UseTheirs';

export type ConnectTab = 'show' | 'use';

interface Props {
  profile: Profile;
  relay: Transport;
  initialTab?: ConnectTab;
  /** A scanned or pasted code: show who it is before sending the request. */
  onFound: (theirs: ConnectPayload) => void;
  /** A six-digit code sent the request straight away. */
  onSent: (connectionId: string) => void;
  onClose: () => void;
}

export function ConnectHub({ profile, relay, initialTab = 'show', onFound, onSent, onClose }: Props) {
  const heading = useScreenHeading<HTMLHeadingElement>();
  const [tab, setTab] = useState<ConnectTab>(initialTab);
  return (
    <section class="stack" aria-labelledby="connect-heading">
      <CloseButton onClick={onClose} />
      <h2 id="connect-heading" ref={heading} tabIndex={-1}>
        Connect
      </h2>
      <div class="segmented" role="group" aria-label="Whose code">
        <button type="button" aria-pressed={tab === 'show'} onClick={() => setTab('show')}>
          Show mine
        </button>
        <button type="button" aria-pressed={tab === 'use'} onClick={() => setTab('use')}>
          Use theirs
        </button>
      </div>
      {tab === 'show' ? <ShowMine profile={profile} relay={relay} /> : <UseTheirs relay={relay} profile={profile} onFound={onFound} onSent={onSent} />}
      <div class="actions">
        <button type="button" class="button quiet" onClick={onClose}>
          Not now
        </button>
      </div>
    </section>
  );
}
