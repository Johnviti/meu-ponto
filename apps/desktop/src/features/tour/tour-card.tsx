import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { useSession } from '@/hooks/use-session';
import { VIEWS } from '@/lib/views';
import { useStartTour } from './tour-provider';

export function TourCard() {
  const { roles } = useSession().session;
  const start = useStartTour();
  return (
    <Card data-tour="settings-tour">
      <CardTitle>Conhecer o aplicativo</CardTitle>
      <p className="text-[13px] text-muted">
        Um tour pelas telas de verdade, sem risco de registrar nada.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {VIEWS.filter((v) => !v.role || roles.includes(v.role)).map(({ key, label }) => (
          <Button key={key} variant="outline" onClick={() => start(key)}>
            <Compass className="size-4" aria-hidden /> Tour de {label}
          </Button>
        ))}
      </div>
    </Card>
  );
}
