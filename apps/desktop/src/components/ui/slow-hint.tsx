import { useEffect, useState } from 'react';

const SLOW_MS = 5_000;

/** Um servidor em plano gratuito dorme quando ninguém usa; sem explicação a espera parece defeito. */
export function SlowHint() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <p role="status" className="text-center text-[13px] text-muted empty:hidden">
      {slow && 'O servidor está sendo acordado. Isso pode levar cerca de um minuto.'}
    </p>
  );
}
