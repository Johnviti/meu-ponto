import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { useSession } from '@/hooks/use-session';
import { viewsFor } from '@/lib/views';
import { tourOf } from './steps';
import { useStartTour } from './tour-provider';

export function TourCard() {
  const { session } = useSession();
  const start = useStartTour();
  const views = viewsFor(session).filter((v) => tourOf(v.key, session.tracksTime).length > 0);
  if (views.length === 0) return null;
  return (
    <Card data-tour="settings-tour">
      <CardTitle>Conhecer o aplicativo</CardTitle>
      <p className="text-[13px] text-muted">
        Um tour pelas telas de verdade, sem risco de registrar nada.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {views.map(({ key, label }) => (
          <Button key={key} variant="outline" onClick={() => start(key)}>
            <Compass className="size-4" aria-hidden /> Tour de {label}
          </Button>
        ))}
      </div>
    </Card>
  );
}
