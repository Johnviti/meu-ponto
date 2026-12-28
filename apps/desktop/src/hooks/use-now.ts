import { useEffect, useState } from 'react';

/** Instante atual, atualizado na virada de cada segundo. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          setNow(new Date());
          schedule();
        },
        1000 - (Date.now() % 1000),
      );
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}
