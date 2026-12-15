import { Suspense, lazy, useState, type ComponentType } from 'react';
import type { TenkaDivision } from '../../types/hero';

// The card keeps its image if an optional opening cannot be downloaded.
const imageOnly = { default: () => null };
const openings = {
  games: lazy<ComponentType>(() => import('../../games/GamesOpening').catch(() => imageOnly)),
  multimidia: lazy<ComponentType>(() => import('../../multimedia/StudiosOpening').catch(() => imageOnly)),
  desenvolvimento: lazy<ComponentType>(() => import('../../tech/TechOpening').catch(() => imageOnly)),
};

function InnovationPreview() {
  const [ready, setReady] = useState(false);

  return (
    <iframe
      title="Prévia da Innovation Week"
      src="/innovation-week?showroom=1"
      aria-hidden="true"
      tabIndex={-1}
      className={ready
        ? 'pointer-events-none absolute inset-0 h-full w-full border-0 opacity-100 transition-opacity motion-reduce:transition-none'
        : 'pointer-events-none absolute inset-0 h-full w-full border-0 opacity-0'}
      onLoad={(event) => {
        // A route error or a deployment still serving the previous app never
        // covers the fallback image.
        setReady(event.currentTarget.contentDocument?.documentElement?.dataset.tenkaShowroom === 'ready');
      }}
    />
  );
}

export default function HeroLivePreview({ division }: { division: TenkaDivision }) {
  if (division === 'innovation') return <InnovationPreview />;

  const Opening = openings[division];
  return (
    <Suspense fallback={null}>
      <Opening />
    </Suspense>
  );
}
