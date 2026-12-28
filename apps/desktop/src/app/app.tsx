import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { LoadError, Loading } from '@/components/ui/states';
import { ToastProvider } from '@/components/ui/toast';
import { LoginPage } from '@/features/auth/login-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { HistoryPage } from '@/features/history/history-page';
import { PrintPage } from '@/features/reports/print-page';
import { ReportPage } from '@/features/reports/report-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { SyncPage } from '@/features/sync/sync-page';
import { DashboardProvider } from '@/hooks/use-dashboard';
import { SessionProvider, useSessionQuery } from '@/hooks/use-session';
import { Layout } from './layout';

export function App() {
  return (
    <HashRouter>
      <Routes>
        {/* Janela oculta que gera o PDF: sem layout e sem depender do restante do aplicativo. */}
        <Route path="/imprimir/cartao/:reference" element={<PrintPage />} />
        <Route
          path="*"
          element={
            <SessionProvider>
              <ToastProvider>
                <Main />
              </ToastProvider>
            </SessionProvider>
          }
        />
      </Routes>
    </HashRouter>
  );
}

function Main() {
  const { data, error, reload } = useSessionQuery();
  const navigate = useNavigate();

  // Fica acima do login: a rota pedida pela notificação abre assim que o colaborador entrar.
  useEffect(
    () =>
      window.meuPonto.events.onNavigate((path) => {
        if (path.startsWith('/')) void navigate(path);
      }),
    [navigate],
  );

  if (!data)
    return (
      <div className="mx-auto max-w-lg pt-24">
        {error ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />}
      </div>
    );
  if (!data.session) return <LoginPage />;
  return (
    // Trocar de colaborador descarta tudo que estava carregado.
    <DashboardProvider key={data.session.user.id}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="historico" element={<HistoryPage />} />
          <Route path="cartoes" element={<ReportsPage />} />
          <Route path="cartoes/:reference" element={<ReportPage />} />
          <Route path="sincronizacao" element={<SyncPage />} />
          <Route path="preferencias" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </DashboardProvider>
  );
}
