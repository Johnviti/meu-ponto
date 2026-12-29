import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { LoadError, Loading } from '@/components/ui/states';
import { ToastProvider } from '@/components/ui/toast';
import { LoginPage } from '@/features/auth/login-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { HistoryPage } from '@/features/history/history-page';
import { ManagedPrintPage, PrintPage } from '@/features/reports/print-page';
import { TeamPrintPage } from '@/features/reports/team-print-page';
import { ReportPage } from '@/features/reports/report-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { SyncPage } from '@/features/sync/sync-page';
import { AdjustmentsPage } from '@/features/management/adjustments-page';
import { CalendarPage } from '@/features/management/calendar-page';
import { CardsPage } from '@/features/management/cards-page';
import { CompanyPage } from '@/features/management/company-page';
import { OverviewPage } from '@/features/management/overview-page';
import { PersonPage } from '@/features/management/person-page';
import { StaffPage } from '@/features/management/staff-page';
import { SuspiciousPage } from '@/features/management/suspicious-page';
import { DashboardProvider } from '@/hooks/use-dashboard';
import { PendingProvider } from '@/hooks/use-pending';
import { SessionProvider, useSessionQuery } from '@/hooks/use-session';
import { SetupProvider } from '@/hooks/use-setup';
import { viewsFor } from '@/lib/views';
import { Layout } from './layout';

export function App() {
  return (
    <HashRouter>
      <Routes>
        {/* Janela oculta que gera o PDF: sem layout e sem depender do restante do aplicativo. */}
        <Route path="/imprimir/cartao/:reference" element={<PrintPage />} />
        <Route path="/imprimir/:scope/periodo/:reference" element={<TeamPrintPage />} />
        <Route path="/imprimir/:scope/:userId/:reference" element={<ManagedPrintPage />} />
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
  const { user, roles, tracksTime } = data.session;
  const home = viewsFor(data.session)[0].pages[0].to;
  // Quem não bate ponto tem as preferências dentro de cada visão de gestão.
  const settings = !tracksTime && <Route path="preferencias" element={<SettingsPage />} />;
  return (
    // Trocar de colaborador descarta tudo que estava carregado.
    <DashboardProvider key={user.id}>
      <PendingProvider enabled={roles.length > 0}>
        <SetupProvider>
          <Routes>
            <Route element={<Layout />}>
              {tracksTime && (
                <>
                  <Route index element={<DashboardPage />} />
                  <Route path="historico" element={<HistoryPage />} />
                  <Route path="cartoes" element={<ReportsPage />} />
                  <Route path="cartoes/:reference" element={<ReportPage />} />
                  <Route path="sincronizacao" element={<SyncPage />} />
                </>
              )}
              {(tracksTime || home === '/preferencias') && (
                <Route path="preferencias" element={<SettingsPage />} />
              )}
              {/* Sem o papel a rota não existe; se ele for retirado, a tela volta para o início. */}
              {roles.includes('manager') && (
                <Route path="equipe">
                  <Route index element={<OverviewPage scope="team" />} />
                  <Route path="solicitacoes" element={<AdjustmentsPage scope="team" />} />
                  <Route path="cartoes" element={<CardsPage scope="team" />} />
                  <Route path="pessoas/:userId" element={<PersonPage scope="team" />} />
                  {settings}
                </Route>
              )}
              {roles.includes('hr') && (
                <Route path="rh">
                  <Route index element={<OverviewPage scope="hr" />} />
                  <Route path="solicitacoes" element={<AdjustmentsPage scope="hr" />} />
                  <Route path="cartoes" element={<CardsPage scope="hr" />} />
                  <Route path="conferencia" element={<SuspiciousPage />} />
                  <Route path="acessos" element={<StaffPage />} />
                  <Route path="calendario" element={<CalendarPage />} />
                  <Route path="empresa" element={<CompanyPage />} />
                  <Route path="pessoas/:userId" element={<PersonPage scope="hr" />} />
                  {settings}
                </Route>
              )}
              <Route path="*" element={<Navigate to={home} replace />} />
            </Route>
          </Routes>
        </SetupProvider>
      </PendingProvider>
    </DashboardProvider>
  );
}
