import { useState } from 'react';
import { LogOut, Power } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Select } from '@/components/ui/field';
import { LoadError, Loading } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { TourCard } from '@/features/tour/tour-card';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { useSession } from '@/hooks/use-session';
import { useSyncState } from '@/hooks/use-sync-state';
import { plural } from '@/lib/format';
import { useSettings } from './use-settings';

const REMINDER_OPTIONS = [0, 5, 10, 15, 30];

export function SettingsPage() {
  const { tracksTime } = useSession().session;
  const { query, busy, error, update } = useSettings();
  const settings = query.data;

  if (!settings)
    return query.error ? (
      <LoadError error={query.error} onRetry={() => void query.reload()} />
    ) : (
      <Loading />
    );

  // Mantém na lista um valor gravado que não seja uma das opções padrão.
  const reminders = [...new Set([...REMINDER_OPTIONS, settings.reminderMinutes])].sort(
    (a, b) => a - b,
  );

  return (
    <div className="grid items-start gap-4 min-[1060px]:grid-cols-2">
      <div className="space-y-4">
        <Card data-tour="settings-app">
          <CardTitle>Aplicativo</CardTitle>
          {error && (
            <Alert tone="danger" live>
              {error.message}
            </Alert>
          )}
          <div className="divide-y divide-line">
            <Switch
              label="Iniciar com o Windows"
              hint="Abre o Meu Ponto Certo quando você entra no computador."
              checked={settings.startWithWindows}
              disabled={busy}
              onChange={(startWithWindows) => void update({ startWithWindows })}
            />
            <Switch
              label="Continuar na bandeja ao fechar"
              hint={
                tracksTime
                  ? 'Fechar a janela mantém os lembretes e a sincronização funcionando.'
                  : 'Fechar a janela deixa o aplicativo pronto para abrir na hora.'
              }
              checked={settings.closeToTray}
              disabled={busy}
              onChange={(closeToTray) => void update({ closeToTray })}
            />
            {tracksTime && (
              <Switch
                label="Notificações"
                hint="Lembretes de marcação e de cartão para assinar."
                checked={settings.notificationsEnabled}
                disabled={busy}
                onChange={(notificationsEnabled) => void update({ notificationsEnabled })}
              />
            )}
          </div>
          {tracksTime && (
            <Field label="Antecedência dos lembretes" className="mt-3 max-w-56">
              {(props) => (
                <Select
                  {...props}
                  value={settings.reminderMinutes}
                  disabled={busy || !settings.notificationsEnabled}
                  onChange={(event) => void update({ reminderMinutes: Number(event.target.value) })}
                >
                  {reminders.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes === 0 ? 'Na hora prevista' : `${minutes} minutos antes`}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </Card>
        <TourCard />
      </div>
      <AccountCard />
    </div>
  );
}

const loadVersion = () => window.meuPonto.app.getVersion();

function AccountCard() {
  const { session, setSession } = useSession();
  const { user, tracksTime } = session;
  const version = useQuery(loadVersion);
  const unsent = useSyncState()?.pendingCount ?? 0;
  const { busy, error, run, clearError } = useAction();
  const [confirm, setConfirm] = useState<'logout' | 'quit' | null>(null);
  const close = () => {
    setConfirm(null);
    clearError();
  };

  const logout = async () => {
    const result = await run(() => window.meuPonto.auth.logout());
    if (result.ok) setSession(null);
  };

  return (
    <Card>
      <CardTitle>Conta</CardTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[13px]">
        {[
          ['Nome', user.name],
          ['Usuário', user.username],
          ['Matrícula', user.registration],
          ['Cargo', user.jobTitle],
          ['Setor', user.department],
          ['Computador', session.deviceStatus === 'primary' ? 'Principal' : 'Secundário'],
          ['Versão do aplicativo', version.data ?? (version.error ? 'Indisponível' : '...')],
        ].map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
        <Button variant="outline" onClick={() => setConfirm('logout')}>
          <LogOut className="size-4" aria-hidden /> Sair da conta
        </Button>
        <Button variant="dangerOutline" onClick={() => setConfirm('quit')}>
          <Power className="size-4" aria-hidden /> Encerrar o aplicativo
        </Button>
      </div>

      {confirm === 'logout' && (
        <ConfirmDialog
          title="Sair da conta?"
          confirmLabel="Sair da conta"
          busy={busy}
          error={error}
          onClose={close}
          onConfirm={() => void logout()}
        >
          {tracksTime && (
            <p>
              Suas marcações continuam neste computador. O que ainda não foi enviado será
              sincronizado quando você entrar de novo.
            </p>
          )}
          <p className="text-muted">Para entrar novamente é preciso ter internet.</p>
        </ConfirmDialog>
      )}
      {confirm === 'quit' && (
        <ConfirmDialog
          title="Encerrar o aplicativo?"
          confirmLabel="Encerrar"
          busy={busy}
          error={error}
          onClose={close}
          onConfirm={() => void run(() => window.meuPonto.app.quit())}
        >
          <p>
            {tracksTime
              ? 'Os lembretes e a sincronização param até você abrir o Meu Ponto Certo novamente.'
              : 'Ele sai também da bandeja, até você abrir o Meu Ponto Certo novamente.'}
          </p>
          {unsent > 0 && (
            <Alert tone="warning">
              {plural(
                unsent,
                'registro ainda não foi enviado',
                'registros ainda não foram enviados',
              )}
              . Continua tudo guardado neste computador: abra o Meu Ponto Certo com internet para
              sincronizar.
            </Alert>
          )}
        </ConfirmDialog>
      )}
    </Card>
  );
}
