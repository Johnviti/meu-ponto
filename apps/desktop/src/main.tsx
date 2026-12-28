import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/figtree';
import './styles/globals.css';
import './styles/time-card.css';
import { App } from '@/app/app';
import { ErrorBoundary } from '@/app/error-boundary';

async function start() {
  // Em produção esta condição é constante falsa e o mock nem entra no pacote.
  if (import.meta.env.DEV && !('meuPonto' in window)) {
    const { createMockApi } = await import('@/lib/mock-api');
    (window as Window).meuPonto = createMockApi();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void start();
