import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { firstAndLast, plural } from '@/lib/format';
import type { Member } from './form';
import type { Issued } from './initial-password';

export function ResetPasswordDialog(props: {
  person: Member;
  onIssued: (issued: Issued) => void;
  onClose: () => void;
}) {
  const { person, onIssued, onClose } = props;
  const { busy, error, run } = useAction();
  const reset = async () => {
    const result = await run(() => window.meuPonto.management.resetPassword({ userId: person.id }));
    if (result.ok) onIssued({ ...result.data, name: person.name });
  };
  return (
    <ConfirmDialog
      title="Gerar nova senha?"
      confirmLabel="Gerar senha"
      busy={busy}
      error={error}
      onConfirm={() => void reset()}
      onClose={onClose}
    >
      <p>
        A senha atual de <strong>{firstAndLast(person.name)}</strong> deixa de valer, e os acessos
        abertos são encerrados. A nova aparece aqui uma vez só.
      </p>
      <p className="text-[13px] text-muted">
        Use quando a pessoa esquecer a senha. Ela cria outra ao entrar.
      </p>
    </ConfirmDialog>
  );
}

export function StatusDialog(props: {
  person: Member;
  people: Member[];
  onDone: () => void;
  onClose: () => void;
}) {
  const { person, people, onDone, onClose } = props;
  const { busy, error, run } = useAction();
  const toast = useToast();
  const active = person.status === 'active';
  const team = people.filter((p) => p.managerId === person.id && p.status === 'active').length;
  const save = async () => {
    const result = await run(() =>
      window.meuPonto.management.setStatus({
        userId: person.id,
        status: active ? 'inactive' : 'active',
      }),
    );
    if (!result.ok) return;
    toast.success(`Conta de ${firstAndLast(person.name)} ${active ? 'desativada' : 'reativada'}.`);
    onDone();
  };
  return (
    <ConfirmDialog
      title={active ? 'Desativar conta?' : 'Reativar conta?'}
      confirmLabel={active ? 'Desativar' : 'Reativar'}
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      {active ? (
        <>
          <p>
            <strong>{firstAndLast(person.name)}</strong> não poderá mais entrar nem enviar
            marcações. O histórico e os cartões continuam guardados.
          </p>
          {team > 0 && (
            <p>
              {plural(team, 'pessoa responde', 'pessoas respondem')} a essa conta: enquanto o gestor
              não mudar, só o RH decide os pedidos.
            </p>
          )}
        </>
      ) : (
        <p>
          <strong>{firstAndLast(person.name)}</strong> volta a entrar com a senha que já tinha.
        </p>
      )}
    </ConfirmDialog>
  );
}
