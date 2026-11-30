// Made-up demo people carry "(demo)" after their names. It's said in full, but shown lighter, so long titles
// ("Break together with Mina Okafor (demo)") lead with the name.
import { Fragment } from 'preact';

const DEMO = / \(demo\)/g;

export function DemoText({ text }: { text: string }) {
  if (!text.includes(' (demo)')) return <>{text}</>;
  const parts = text.split(DEMO);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p}
          {i < parts.length - 1 && <span class="demo-tag"> (demo)</span>}
        </Fragment>
      ))}
    </>
  );
}
